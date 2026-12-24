"""Whom an alliance faces in the Alliance Duel, and when the kill day is (0423).

``hero.event.info.get`` serves several activities; the duel is ``70005``. It comes
whenever an account opens the duel screen, and names both alliances with their
servers (``vsAllianceInfo``) and the kill day's hours (``fightStartTime``,
``fightEndTime``): 2026-12-26 02:00 to 12-27 02:00 UTC on the captures of
2026-12-21 to 12-23.

ONE ROW PER SIDE, so "whom does 580 face" is a filter on ``server_id`` and nobody
has to know which side the reading account was on. The payload does not say, and
the capture's own server label is a guess until the account's next login.

A pairing is one row however often it is read: the response also carries the
reader's own score, which changes with every read, so the key is the pairing and
its hours and not the whole payload. An alliance's name and tag are kept as first
seen and are not in the key: a rename is not a new opponent.

A response without two alliances on two servers (no duel this week, or not drawn
yet) says nothing and writes nothing.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from dw_collector.models import NormalizedRow, Observation, entry_idempotency_key, stable_uuid
from dw_collector.registry import register

PARSER_VERSION = "1.0.0"

DUEL_ACTIVITY = "70005"


class _Side(BaseModel):
    model_config = ConfigDict(extra="allow")

    alliance_id: str = Field(alias="allianceId", min_length=1)
    server_id: int = Field(alias="serverId", gt=0)
    code: str | None = Field(default=None, alias="abbr")
    name: str | None = Field(default=None, alias="alName")


class _Event(BaseModel):
    model_config = ConfigDict(extra="allow")

    fight_start_ms: int | None = Field(default=None, alias="fightStartTime")
    fight_end_ms: int | None = Field(default=None, alias="fightEndTime")
    sides: list[_Side] | None = Field(default=None, alias="vsAllianceInfo")


class _Payload(BaseModel):
    model_config = ConfigDict(extra="allow")

    activity_id: str | int | None = Field(default=None, alias="activityId")


class _Duel(_Payload):
    events: list[_Event] | None = Field(default=None, alias="eventList")


def _at(milliseconds: int) -> str:
    return datetime.fromtimestamp(milliseconds / 1000, tz=UTC).isoformat()


@register("hero.event.info.get")
def normalize(observation: Observation) -> list[NormalizedRow]:
    # Other activities share the command and are nobody's opponent; their shape
    # is not this parser's to judge.
    if str(_Payload.model_validate(observation.payload).activity_id) != DUEL_ACTIVITY:
        return []
    duel = _Duel.model_validate(observation.payload)
    rows: dict[str, NormalizedRow] = {}
    for event in duel.events or []:
        sides = event.sides or []
        if len(sides) != 2 or sides[0].server_id == sides[1].server_id:
            continue
        if not event.fight_start_ms or not event.fight_end_ms:
            continue
        for ours, theirs in (sides, sides[::-1]):
            fact: dict[str, Any] = {
                "fightStartTime": event.fight_start_ms,
                "fightEndTime": event.fight_end_ms,
                "allianceId": ours.alliance_id,
                "serverId": ours.server_id,
                "vsAllianceId": theirs.alliance_id,
                "vsServerId": theirs.server_id,
            }
            starts_at = _at(event.fight_start_ms)
            key = entry_idempotency_key(
                observation, f"duel_matchup:{ours.alliance_id}", starts_at, fact
            )
            rows[key] = NormalizedRow(
                target_table="duel_matchups",
                idempotency_key=key,
                row={
                    "observation_id": str(observation.observation_id),
                    "source_command": observation.source_command,
                    "parser_version": PARSER_VERSION,
                    "captured_at": observation.captured_at.isoformat(),
                    "collector_id": str(observation.collector_id),
                    "collected_from_server_id": observation.collected_from_server_id,
                    "raw": fact,
                    "snapshot_id": str(stable_uuid(key)),
                    "server_id": ours.server_id,
                    "alliance_external_id": ours.alliance_id,
                    "alliance_code": ours.code or None,
                    "alliance_name": ours.name or None,
                    "opponent_server_id": theirs.server_id,
                    "opponent_external_id": theirs.alliance_id,
                    "opponent_code": theirs.code or None,
                    "opponent_name": theirs.name or None,
                    "fight_starts_at": starts_at,
                    "fight_ends_at": _at(event.fight_end_ms),
                },
                entity_refs={},
            )
    return list(rows.values())
