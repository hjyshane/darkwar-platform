"""domain.al.his / domain.al.war.result → furnace_fury_wars (0388).

The Furnace Fury battles — the Soul Stone war on the dashboard — as the game
lists them after the fact. Two screens, one entry shape:

- `domain.al.his` (`warHis`): the viewing alliance's own battles this season,
  newest first, its own side first in `vsInfo`.
- `domain.al.war.result` (`array`): the season group's recent battles, every
  alliance's, ten to a page, the winner first.

Each entry: `readyTime`/`startTime`/`endTime` (epoch MILLISECONDS, UTC), `t`
(when the battle was decided: the knockout, or a few seconds past the end),
`ko` (1 on a knockout, absent otherwise), `seasonChangeScore` (the season
points the FIRST side gained or lost — its sign follows `vsInfo[0]`, so the
two screens disagree about it), and `vsInfo`,
two sides of {allianceId, abbr, alName, serverId, isAtk (1 attacker,
2 defender), isWin, fightMember, alScore, crashtc (centres it destroyed),
placeAssemble (season points it took), allianceSeasonScore, changeRank}.

Checked against the game on 2026-12-11 (`log/2026-12.md`): CBFW's 12-08
battle in `warHis` starts 04:00 UTC, was decided at 04:34:12 by ESH's third
centre, and lists 50 CBFW fighters — the member board read at 04:34:48 that
day held exactly those 50 members with the same scores. The first battle of
the season (12-01 13:00 UTC) went the full hour with no fighters on either
side. `createtc` and `occupy` are kept in `raw`, not typed: what they count is
not settled.

One row per SIDE per battle, so "this alliance's battles" is a plain filter
and `server_id` is that alliance's own server. Both screens key a side in one
namespace over the fields they agree on, so a battle read from both is one
row per side.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from dw_collector.models import NormalizedRow, Observation, entry_idempotency_key, stable_uuid
from dw_collector.normalize.furnace_fury import game_day
from dw_collector.registry import register

PARSER_VERSION = "1.0.0"

# One key namespace for both screens (models.entry_idempotency_key).
_KEY_COMMAND = "domain.al.war"
# The battle fields both screens report alike. Not `seasonChangeScore` (its
# sign follows whichever side is listed first) and not `t`: the 12-08 battle's
# is 04:34:12.624 in the history and .619 in the results list.
_SHARED_BATTLE_KEYS = ("readyTime", "startTime", "endTime", "ko")
# Below this an epoch is in seconds, not milliseconds (2001-09-09 in ms).
_MIN_EPOCH_MS = 10**12


def _instant(ms: int) -> datetime:
    return datetime.fromtimestamp(ms / 1000, tz=UTC)


def _epoch_ms(value: int) -> int:
    if value < _MIN_EPOCH_MS:
        msg = f"expected an epoch in milliseconds, got {value!r}"
        raise ValueError(msg)
    return value


class _Side(BaseModel):
    model_config = ConfigDict(extra="allow")

    alliance_id: str = Field(alias="allianceId", min_length=1)
    abbr: str | None = None
    name: str | None = Field(default=None, alias="alName")
    server_id: int | None = Field(default=None, alias="serverId")
    is_atk: int | None = Field(default=None, alias="isAtk")
    is_win: int | None = Field(default=None, alias="isWin")
    fighters: int | None = Field(default=None, alias="fightMember")
    war_score: int | None = Field(default=None, alias="alScore")
    centres_destroyed: int | None = Field(default=None, alias="crashtc")
    season_points: int | None = Field(default=None, alias="placeAssemble")
    season_score: int | None = Field(default=None, alias="allianceSeasonScore")
    rank_change: int | None = Field(default=None, alias="changeRank")


class _Battle(BaseModel):
    model_config = ConfigDict(extra="allow")

    ready_time: int = Field(alias="readyTime")
    start_time: int = Field(alias="startTime")
    end_time: int = Field(alias="endTime")
    decided: int | None = Field(default=None, alias="t")
    ko: int | None = None
    sides: list[_Side] = Field(alias="vsInfo", min_length=2, max_length=2)

    @field_validator("ready_time", "start_time", "end_time")
    @classmethod
    def _milliseconds(cls, value: int) -> int:
        return _epoch_ms(value)

    @field_validator("decided")
    @classmethod
    def _decided_milliseconds(cls, value: int | None) -> int | None:
        return None if value is None else _epoch_ms(value)


class _History(BaseModel):
    model_config = ConfigDict(extra="allow")

    battles: list[_Battle] = Field(default_factory=list, alias="warHis")


class _Results(BaseModel):
    model_config = ConfigDict(extra="allow")

    battles: list[_Battle] = Field(default_factory=list, alias="array")


def _flag(value: int | None, yes: int) -> bool | None:
    return None if value is None else value == yes


def _side_row(
    observation: Observation,
    battle: _Battle,
    raw_battle: dict[str, Any],
    index: int,
) -> NormalizedRow:
    side, opponent = battle.sides[index], battle.sides[1 - index]
    raw_sides: list[dict[str, Any]] = raw_battle["vsInfo"]
    started_at = _instant(battle.start_time)
    key = entry_idempotency_key(
        observation,
        f"furnace-war:{side.alliance_id}",
        started_at.isoformat(),
        {
            "battle": {k: raw_battle.get(k) for k in _SHARED_BATTLE_KEYS},
            "side": raw_sides[index],
            "opponent": raw_sides[1 - index],
        },
        key_command=_KEY_COMMAND,
    )
    server_id = side.server_id or observation.collected_from_server_id
    return NormalizedRow(
        target_table="furnace_fury_wars",
        idempotency_key=key,
        row={
            "observation_id": str(observation.observation_id),
            "source_command": observation.source_command,
            "parser_version": PARSER_VERSION,
            "captured_at": observation.captured_at.isoformat(),
            "collector_id": str(observation.collector_id),
            "collected_from_server_id": observation.collected_from_server_id,
            "raw": raw_battle,
            "snapshot_id": str(stable_uuid(key)),
            "server_id": server_id,
            "alliance_external_id": side.alliance_id,
            "opponent_external_id": opponent.alliance_id,
            "opponent_server_id": opponent.server_id,
            "held_on": game_day(started_at).isoformat(),
            "ready_at": _instant(battle.ready_time).isoformat(),
            "started_at": started_at.isoformat(),
            "ended_at": _instant(battle.end_time).isoformat(),
            "decided_at": None if battle.decided is None else _instant(battle.decided).isoformat(),
            "knockout": battle.ko == 1,
            "attacker": None if side.is_atk not in (1, 2) else side.is_atk == 1,
            "won": _flag(side.is_win, 1),
            "fighters": side.fighters,
            "war_score": side.war_score,
            "centres_destroyed": side.centres_destroyed,
            "season_points": side.season_points,
            "season_score": side.season_score,
            "rank_change": side.rank_change,
        },
        entity_refs={
            "alliance": {
                "server_id": server_id,
                "external_id": side.alliance_id,
                "name": side.name,
                "code": side.abbr,
            },
        },
    )


def _rows(
    observation: Observation, battles: list[_Battle], raw_battles: list[dict[str, Any]]
) -> list[NormalizedRow]:
    rows: list[NormalizedRow] = []
    for battle, raw_battle in zip(battles, raw_battles, strict=True):
        rows.extend(_side_row(observation, battle, raw_battle, index) for index in (0, 1))
    return rows


@register("domain.al.his")
def normalize_history(observation: Observation) -> list[NormalizedRow]:
    payload = _History.model_validate(observation.payload)
    return _rows(observation, payload.battles, observation.payload.get("warHis") or [])


@register("domain.al.war.result")
def normalize_results(observation: Observation) -> list[NormalizedRow]:
    payload = _Results.model_validate(observation.payload)
    return _rows(observation, payload.battles, observation.payload.get("array") or [])
