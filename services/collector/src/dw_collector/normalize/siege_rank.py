"""rank.get, board type 17 -> siege_scores (Zombie Siege personal board, 0383).

`rank.get` is one command behind several boards; the response says which in
`type`. Type 17 is the Zombie Siege personal ranking: every player on the
server who scored in the siege, with `score` and `rank`. Matched to the game on
2026-12-10: the account's own row read 514,833 (rank 91) at 16:11 UTC and
962,379 (rank 23) at 16:23, exactly the event screen's numbers, and the board
held 402 players, every CBFW member among them. The 2026-11-05 siege left
type-17 boards of 89, 187 and 350 players as it went on.

The board is the WHOLE server's, not one alliance's: players of other
alliances are kept, as `kill.rank` keeps them. Membership is decided at read
time from the roster (CLAUDE.md), never from this board.

NOT stored here: type 18 (the siege's alliance board: `selfRank`/`selfScore`
and a `rankList`) and type 14 (an unknown board without `score`). An unknown
type is skipped rather than stored under a guessed meaning, as
`rank.get.by.range` does.

The type is read off the raw payload BEFORE anything is validated. Ingest and
live capture both drop an observation whose normalizer raises a
ValidationError, so holding a type-14 board (340 entries, none with `score`)
to the siege schema would have lost the read from the journal, where every
`rank.get` was kept before this parser existed.

The board is only captured when somebody opens it. Every read also leaves one
row in siege_score_reads, so the page can say when the board was last saved —
the member rows dedupe on an unchanged entry and cannot say that.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from dw_collector.models import NormalizedRow, Observation, entry_idempotency_key, stable_uuid
from dw_collector.registry import register

PARSER_VERSION = "1.0.0"

SIEGE_PERSONAL_BOARD = 17

_UID_SERVER_SUFFIX = 6
# The game day turns over at 02:00 UTC (midnight server time, UTC-2).
_DAY_TURNS = timedelta(hours=2)


class _Entry(BaseModel):
    model_config = ConfigDict(extra="allow")

    uid: str
    name: str | None = None
    score: int = Field(ge=0)
    rank: int | None = Field(default=None, gt=0)
    # The server the player is on now. A player who migrated in keeps their
    # home server in the uid, so this wins when present (kill.rank, arena).
    server_id: int | None = Field(default=None, alias="serverId")

    @field_validator("uid")
    @classmethod
    def _numeric_uid(cls, value: str) -> str:
        if not value.isdigit():
            msg = f"uid must be a numeric string, got {value!r}"
            raise ValueError(msg)
        return value


class _Payload(BaseModel):
    model_config = ConfigDict(extra="allow")

    board_type: int = Field(alias="type")
    entries: list[_Entry] = Field(default_factory=list, alias="rankArr")


def _game_day(captured_at: datetime) -> date:
    return (captured_at.astimezone(UTC) - _DAY_TURNS).date()


def _entry_server(entry: _Entry, observation: Observation) -> int:
    if entry.server_id is not None:
        return entry.server_id
    if len(entry.uid) > _UID_SERVER_SUFFIX:
        return int(entry.uid[-_UID_SERVER_SUFFIX:])
    return observation.collected_from_server_id


@register("rank.get")
def normalize(observation: Observation) -> list[NormalizedRow]:
    board_type = observation.payload.get("type")
    if type(board_type) is not int or board_type != SIEGE_PERSONAL_BOARD:
        return []
    payload = _Payload.model_validate(observation.payload)
    raw_entries: list[dict[str, Any]] = observation.payload.get("rankArr") or []
    held_on = _game_day(observation.captured_at)

    rows: list[NormalizedRow] = []
    for entry, raw_entry in zip(payload.entries, raw_entries, strict=True):
        game_uid = int(entry.uid)
        server_id = _entry_server(entry, observation)
        # The key hashes the raw entry, so a re-read with the same score and
        # place is one row and a read after the score moved is a new one.
        key = entry_idempotency_key(
            observation,
            f"siege_score:{game_uid}",
            held_on.isoformat(),
            raw_entry,
        )
        rows.append(
            NormalizedRow(
                target_table="siege_scores",
                idempotency_key=key,
                row={
                    "observation_id": str(observation.observation_id),
                    "source_command": observation.source_command,
                    "parser_version": PARSER_VERSION,
                    "captured_at": observation.captured_at.isoformat(),
                    "collector_id": str(observation.collector_id),
                    "collected_from_server_id": observation.collected_from_server_id,
                    "raw": raw_entry,
                    "snapshot_id": str(stable_uuid(key)),
                    "server_id": server_id,
                    "game_uid": game_uid,
                    "held_on": held_on.isoformat(),
                    "rank": entry.rank,
                    "score": entry.score,
                },
                entity_refs={
                    "player": {"game_uid": game_uid, "server_id": server_id, "name": entry.name},
                },
            )
        )
    if rows:
        rows.append(_read_row(observation, payload, held_on))
    return rows


def _read_row(observation: Observation, payload: _Payload, held_on: date) -> NormalizedRow:
    """One row per READ of the board (as boss_damage_reads, 0288).

    The key hashes the whole payload and the read's instant: the same
    observation replayed is one row, and two reads never are.
    """
    key = entry_idempotency_key(
        observation,
        "siege_score_read",
        observation.captured_at.isoformat(),
        dict(observation.payload),
    )
    return NormalizedRow(
        target_table="siege_score_reads",
        idempotency_key=key,
        row={
            "observation_id": str(observation.observation_id),
            "source_command": observation.source_command,
            "parser_version": PARSER_VERSION,
            "captured_at": observation.captured_at.isoformat(),
            "collector_id": str(observation.collector_id),
            "collected_from_server_id": observation.collected_from_server_id,
            "raw": {},
            "snapshot_id": str(stable_uuid(key)),
            "held_on": held_on.isoformat(),
            "entries": len(payload.entries),
            "top_score": max(entry.score for entry in payload.entries),
        },
        entity_refs={},
    )
