"""The times an alliance chose for its weekly events -> alliance_event_times.

Five events happen at the alliance's own hour, and the game tells every
logged-in member when:

  zombie_siege  monster.siege.activity.info    `siegeST`, the siege's start
  bio_mutant    get.alliance.boss.activity.info.new   two battles a day,
                `battleStartTime`..`battleEndTime` and `battle2StartTime`..
  black_gold    dragon.activity.info           one entry per team in `teamArr`
                (teamIndex 1 = A, 2 = B), `timeInfo` prep / battleOpenTime / end
  alliance_war  get.declare.war.info           the season's weekly war between two
                alliances, whatever the season calls it (Furnace Fury, Soulstone
                Scramble). It comes with every login, before the war as well as
                after it, and names no event: the database titles it by season.
  city_war      alliance.declare.war.get       every declaration of war on a city
                the server knows of: `st`, when the attack opens, and `et`, twelve
                hours later. One row per declaration; the slot is the city's id.

Verified against what the alliance set on 2026-10-08 (server time, UTC-2): the
siege at 11:30 (13:30 UTC), Frankie (bio_mutant) at 00:30 and 13:00, Black Gold
team A on 10/11 at 19:00 and team B at 10:00 (21:05 and 12:05 UTC; the battle
opens five minutes after the preparation hour). The server's own three Black
Gold slots (`get.dragon.battle.times`) are the same for everyone and are not
read: the teams in `teamArr` are the alliance's choice.

The siege, Frankie and war payloads say nothing about WHICH alliance; the
collector's account is the only link, so the database resolves it from the
account that was logged in on the same server (0249, 0429). One collector reads
several servers, so the siege's and Frankie's key takes the server too: two
alliances that picked the same hour are two rows. A war also carries `avoidWarInfo`, the hours
the alliance refuses to fight, stamped to the millisecond when it set them. That
stamp tells alliances apart, so 0420 falls back on it when the login response
itself was not captured. Black Gold's payload names both alliances,
and our own is the one in every team's matchup (black_gold_activity). A city
declaration names the alliance that DECLARED (`aId`), never the one that holds
the city, and the list has every alliance's. The row carries that id and no
alliance reference: a reference would have the sync create an alliance for each
stranger, on a server the response does not give. 0421 looks the id up instead,
and only our own alliances' declarations reach a board.

Times are epoch ms. One row per distinct time: the key hashes the event, slot
and instants, so every login that sees the same pick is one row, and a moved
event is a new row. A war is one row per reading (normalize_war says why).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from dw_collector.models import NormalizedRow, Observation, entry_idempotency_key, stable_uuid
from dw_collector.registry import register

PARSER_VERSION = "1.1.0"
KEY_COMMAND = "alliance.event.time"

# An event further from the capture than this is not one the response meant to
# announce, whatever the number says.
_HORIZON = timedelta(days=14)


def _ms(value: Any) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int) or value <= 0:
        return None
    return value


def _at(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=UTC).isoformat()


def time_row(
    observation: Observation,
    event_key: str,
    slot: int,
    starts_ms: int | None,
    ends_ms: int | None = None,
    prep_ms: int | None = None,
    *,
    alliance: dict[str, Any] | None = None,
    alliance_external_id: str | None = None,
    extra: dict[str, Any] | None = None,
) -> list[NormalizedRow]:
    """One row, or none when the start is missing, absurd or far from now.
    `extra` goes into `raw`, and so into the key. `alliance` also makes the sync
    find or create that alliance; `alliance_external_id` only names it."""
    if starts_ms is None:
        return []
    captured = observation.captured_at
    if abs(datetime.fromtimestamp(starts_ms / 1000, tz=UTC) - captured) > _HORIZON:
        return []
    if ends_ms is not None and ends_ms <= starts_ms:
        ends_ms = None
    raw = {"event": event_key, "slot": slot, "start": starts_ms, "end": ends_ms, "prep": prep_ms}
    if extra is not None:
        raw |= extra
    if alliance is not None:
        alliance_external_id = alliance.get("external_id")
    key = entry_idempotency_key(
        observation, f"time:{event_key}:{slot}", str(starts_ms), raw, key_command=KEY_COMMAND
    )
    return [
        NormalizedRow(
            target_table="alliance_event_times",
            idempotency_key=key,
            row={
                "observation_id": str(observation.observation_id),
                "source_command": observation.source_command,
                "parser_version": PARSER_VERSION,
                "captured_at": captured.isoformat(),
                "collector_id": str(observation.collector_id),
                "collected_from_server_id": observation.collected_from_server_id,
                "raw": raw,
                "snapshot_id": str(stable_uuid(key)),
                "event_key": event_key,
                "slot": slot,
                "prep_at": None if prep_ms is None else _at(prep_ms),
                "starts_at": _at(starts_ms),
                "ends_at": None if ends_ms is None else _at(ends_ms),
                "alliance_external_id": alliance_external_id,
            },
            entity_refs={} if alliance is None else {"alliance": alliance},
        )
    ]


@register("monster.siege.activity.info")
def normalize_siege(observation: Observation) -> list[NormalizedRow]:
    payload = observation.payload
    return time_row(
        observation,
        "zombie_siege",
        1,
        _ms(payload.get("siegeST")),
        _ms(payload.get("siegeET")),
        extra={"server": observation.collected_from_server_id},
    )


@register("get.alliance.boss.activity.info.new")
def normalize_boss(observation: Observation) -> list[NormalizedRow]:
    info = observation.payload.get("bossInfo")
    if not isinstance(info, dict):
        return []
    server = {"server": observation.collected_from_server_id}
    return time_row(
        observation,
        "bio_mutant",
        1,
        _ms(info.get("battleStartTime")),
        _ms(info.get("battleEndTime")),
        extra=server,
    ) + time_row(
        observation,
        "bio_mutant",
        2,
        _ms(info.get("battle2StartTime")),
        _ms(info.get("battle2EndTime")),
        extra=server,
    )


@register("get.declare.war.info")
def normalize_war(observation: Observation) -> list[NormalizedRow]:
    """The season's alliance war, coming or just fought.

    The key takes the capture's instant too, so every reading is a row: one whose
    alliance could not be told must not swallow the next, ten minutes later, that
    has its login beside it. A replayed observation still makes the same key.
    """
    payload = observation.payload
    avoid = payload.get("avoidWarInfo")
    stamp = _ms(avoid.get("updateAvoidTime")) if isinstance(avoid, dict) else None
    seen = observation.captured_at.astimezone(UTC).isoformat()
    return time_row(
        observation,
        "alliance_war",
        1,
        _ms(payload.get("startTime")),
        _ms(payload.get("endTime")),
        _ms(payload.get("readyTime")),
        extra={"avoid_set_at": stamp, "seen_at": seen},
    )


def _city(value: Any) -> int | None:
    """A city id: digits in a string, as the game sends it."""
    if not isinstance(value, str) or not (value.isascii() and value.isdigit()):
        return None
    return int(value) or None


@register("alliance.declare.war.get")
def normalize_city_wars(observation: Observation) -> list[NormalizedRow]:
    """Each declaration of war on a city, whoever declared it.

    The game's id for the declaration (`uuid`) goes into the key: the same city
    declared on again is a new row, the same declaration seen at the next login
    is not.
    """
    infos = observation.payload.get("infos")
    out: list[NormalizedRow] = []
    for info in infos if isinstance(infos, list) else []:
        if not isinstance(info, dict):
            continue
        city = _city(info.get("content"))
        declarer = info.get("aId")
        if city is None or not isinstance(declarer, str) or not declarer:
            continue
        uuid = info.get("uuid")
        out.extend(
            time_row(
                observation,
                "city_war",
                city,
                _ms(info.get("st")),
                _ms(info.get("et")),
                alliance_external_id=declarer,
                extra={
                    "declaration": None if uuid is None else str(uuid),
                    "alliance": declarer,
                    "tag": info.get("alAbbr"),
                    "name": info.get("alName"),
                    "note": info.get("anno"),
                    "state": info.get("state"),
                    "type": info.get("type"),
                },
            )
        )
    return out


def black_gold_rows(
    observation: Observation,
    teams: list[dict[str, Any]],
    alliance: dict[str, Any],
) -> list[NormalizedRow]:
    """Our teams' battles from `teamArr`: slot is the team (1 = A, 2 = B)."""
    out: list[NormalizedRow] = []
    for team in teams:
        info = team.get("timeInfo")
        index = team.get("teamIndex")
        if not isinstance(info, dict) or isinstance(index, bool) or not isinstance(index, int):
            continue
        out.extend(
            time_row(
                observation,
                "black_gold",
                index,
                _ms(info.get("battleOpenTime")),
                _ms(info.get("endTime")),
                _ms(info.get("prepTime")),
                alliance=alliance,
            )
        )
    return out
