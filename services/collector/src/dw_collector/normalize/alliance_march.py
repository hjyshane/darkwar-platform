"""push.alliance.march.create / push.alliance.march.refresh → alliance_march_snapshots.

An alliance rally and every march joining it, pushed to each member whose
screen shows the rally as it forms and as it fills. Promoted 2026-12-10 for
the Zombie Siege simulator (0385), which needs each member's squads and how
fast they march, and had them only from a file an officer imported.

WHAT A MARCH CARRIES. `leaderMarch` and each of `members` is one march:
owner (`ownerUid`, `ownerName`, `abbr`), where it goes (`startId` →
`targetPos`, map point ids), when (`startTime` → `endTime`, ms), what it is
(`target` 6 = joining a rally; 7, 104, 96 = the rally's own target kinds) and
`armyBytes`: a protobuf whose field 2 is the arena-format army (five heroes
with stars, levels and powers) and whose field 1 is the march's meta, with
the battle units in 1 (troops x per-troop factor) and the per-troop factor in
8. Over 2026-11 and 12 the factor was the squad's strength: the analysis
behind 0385 fitted squad CP ~ e^8.30 * factor^1.82 against arena powers, and
the simulator applies that fit, not this parser.

A MARCH IS REWRITTEN AS IT GOES. A member joining is pushed with `status` 1
(marching): its own city in `startId`, its start and arrival times. Once it
arrives the same march is pushed with `status` 7: `startId` becomes the
leader's city, `startTime` the arrival and `endTime` 0. Only the status-1
state is a journey, so only it says where the member lives and how fast they
march (seconds per tile: 0.81-0.86 for nearly everyone, 1,000 legs). The
leader's march keeps its own city in `startId` throughout.

ONE ROW PER STATE, NOT PER PUSH. A rally is re-pushed every time anybody joins
— 12,420 refreshes over six weeks — and repeats every march unchanged. The key
hashes the raw march entry under one namespace for both commands, so a march
is stored once per state it was seen in (marching, arrived), however often it
was repeated.

`server_id` is the server the rally is on (`server`), where the march's owner
plays: a player who migrated keeps another server's suffix in their uid
(CLAUDE.md: the subject's server, not the observation's).
"""

from __future__ import annotations

import base64
import binascii
from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from dw_collector.battle_report import parse as parse_message
from dw_collector.fields import month_card_expires_at
from dw_collector.models import NormalizedRow, Observation, entry_idempotency_key, stable_uuid
from dw_collector.protocol.army import Army, ArmyDecodeError, decode_army
from dw_collector.registry import register

PARSER_VERSION = "1.0.1"

KEY_NAMESPACE = "push.alliance.march"
_UID_SERVER_SUFFIX = 6
_BLOB_PREFIX = "b64:"
# armyBytes: 1 = the march's meta, 2 = the army. In the meta, 1 = battle units
# and 8 = the per-troop factor.
_META, _ARMY = 1, 2
_META_UNITS, _META_FACTOR = 1, 8


class _Lineup(BaseModel):
    """What `armyBytes` decodes to."""

    units: int | None
    factor: float | None
    army: Army

    model_config = ConfigDict(arbitrary_types_allowed=True)


def _first(message: list[tuple[int, Any]], number: int) -> Any:
    return next((value for field, value in message if field == number), None)


def as_blob_text(value: str | bytes) -> str:
    """`armyBytes` as the journal stores it. Straight off the wire (live
    capture, pcap ingest) SFS type 10 decodes to bytes; read back from the
    journal it is `b64:` text (`models.json_default`). Both must parse, key
    and store identically, or live rally pushes are rejected and lost."""
    if isinstance(value, bytes):
        return _BLOB_PREFIX + base64.b64encode(value).decode("ascii")
    return value


def decode_march_army(blob: str) -> _Lineup | None:
    """The lineup in a march's `armyBytes`; None for an empty one. Raises
    ValueError for bytes that are not the shape described above."""
    if not blob:
        return None
    if not blob.startswith(_BLOB_PREFIX):
        msg = f"armyBytes does not start with {_BLOB_PREFIX!r}"
        raise ValueError(msg)
    try:
        raw = base64.b64decode(blob[len(_BLOB_PREFIX) :], validate=True)
    except (binascii.Error, ValueError) as exc:
        msg = f"armyBytes is not valid base64: {exc}"
        raise ValueError(msg) from exc
    top = parse_message(raw)
    if top is None:
        msg = "armyBytes is not a protobuf message"
        raise ValueError(msg)
    army_bytes = _first(top, _ARMY)
    if not isinstance(army_bytes, bytes):
        msg = "armyBytes has no army (field 2)"
        raise ValueError(msg)
    meta_bytes = _first(top, _META)
    meta = parse_message(meta_bytes) if isinstance(meta_bytes, bytes) else None
    try:
        army = decode_army(base64.b64encode(army_bytes).decode())
    except ArmyDecodeError as exc:
        msg = f"armyBytes army does not decode: {exc}"
        raise ValueError(msg) from exc
    units = _first(meta, _META_UNITS) if meta else None
    factor = _first(meta, _META_FACTOR) if meta else None
    return _Lineup(
        units=units if isinstance(units, int) else None,
        factor=factor if isinstance(factor, float) and factor > 0 else None,
        army=army,
    )


class _March(BaseModel):
    model_config = ConfigDict(extra="allow")

    uuid: int
    owner_uid: str = Field(alias="ownerUid")
    owner_name: str | None = Field(default=None, alias="ownerName")
    abbr: str | None = None
    lineup: _Lineup | None = Field(default=None, alias="armyBytes")
    start_id: int | None = Field(default=None, alias="startId")
    target_pos: int | None = Field(default=None, alias="targetPos")
    start_time: int | None = Field(default=None, alias="startTime")
    end_time: int | None = Field(default=None, alias="endTime")
    status: int | None = None
    target: int | None = None
    month_card_end: int | None = Field(default=None, alias="monthCardEndTime")

    @field_validator("owner_uid", mode="before")
    @classmethod
    def _numeric_uid(cls, value: Any) -> str:
        text = str(value) if isinstance(value, int) else value
        if not isinstance(text, str) or not text.isdigit():
            msg = f"ownerUid must be numeric, got {value!r}"
            raise ValueError(msg)
        return text

    @field_validator("lineup", mode="before")
    @classmethod
    def _decode(cls, value: Any) -> _Lineup | None:
        if value is None:
            return None
        if not isinstance(value, str | bytes):
            msg = f"armyBytes must be bytes or b64: text, got {type(value).__name__}"
            raise ValueError(msg)
        return decode_march_army(as_blob_text(value))


class _Rally(BaseModel):
    model_config = ConfigDict(extra="allow")

    uuid: int
    server: int | None = None
    leader: _March | None = Field(default=None, alias="leaderMarch")
    members: list[_March] | None = None


def _instant(ms: int | None) -> str | None:
    if ms is None or ms <= 0:
        return None
    return datetime.fromtimestamp(ms / 1000, UTC).isoformat()


def _position(point: int | None) -> int | None:
    return point if point is not None and point > 0 else None


def _heroes(army: Army) -> list[dict[str, Any]]:
    return [
        {"hero_id": unit.hero_id, "star": unit.star, "level": unit.level, "power": unit.power}
        for unit in army.units
    ]


@register("push.alliance.march.create")
def normalize_create(observation: Observation) -> list[NormalizedRow]:
    return _normalize(observation)


@register("push.alliance.march.refresh")
def normalize_refresh(observation: Observation) -> list[NormalizedRow]:
    return _normalize(observation)


def _normalize(observation: Observation) -> list[NormalizedRow]:
    rally = _Rally.model_validate(observation.payload)
    raw_leader = observation.payload.get("leaderMarch")
    raw_members = observation.payload.get("members") or []
    marches: list[tuple[_March, dict[str, Any], bool]] = []
    if rally.leader is not None and isinstance(raw_leader, dict):
        marches.append((rally.leader, raw_leader, True))
    marches += [(m, raw, False) for m, raw in zip(rally.members or [], raw_members, strict=True)]

    rows: list[NormalizedRow] = []
    for march, wire_march, is_leader in marches:
        # Stored and keyed in the journal's form, whichever form it came in
        # (the key would agree anyway: payload_hash encodes bytes the same way).
        raw_march = dict(wire_march)
        if isinstance(raw_march.get("armyBytes"), bytes):
            raw_march["armyBytes"] = as_blob_text(raw_march["armyBytes"])
        # A march with no lineup says nothing the simulator can use.
        if march.lineup is None or not march.lineup.army.units:
            continue
        game_uid = int(march.owner_uid)
        server_id = rally.server
        if server_id is None:
            server_id = (
                int(march.owner_uid[-_UID_SERVER_SUFFIX:])
                if len(march.owner_uid) > _UID_SERVER_SUFFIX
                else observation.collected_from_server_id
            )
        key = entry_idempotency_key(
            observation,
            f"alliance_march:{march.uuid}",
            "",
            raw_march,
            key_command=KEY_NAMESPACE,
        )
        rows.append(
            NormalizedRow(
                target_table="alliance_march_snapshots",
                idempotency_key=key,
                row={
                    "observation_id": str(observation.observation_id),
                    "source_command": observation.source_command,
                    "parser_version": PARSER_VERSION,
                    "captured_at": observation.captured_at.isoformat(),
                    "collector_id": str(observation.collector_id),
                    "collected_from_server_id": observation.collected_from_server_id,
                    "raw": raw_march,
                    "snapshot_id": str(stable_uuid(key)),
                    "server_id": server_id,
                    "game_uid": game_uid,
                    "player_name": march.owner_name,
                    "alliance_tag": march.abbr or None,
                    # Text: 19-digit ids, past what a JSON reader keeps exactly.
                    "rally_uuid": str(rally.uuid),
                    "march_uuid": str(march.uuid),
                    "is_leader": is_leader,
                    "march_target": march.target,
                    "march_status": march.status,
                    "from_pos": _position(march.start_id),
                    "to_pos": _position(march.target_pos),
                    "started_at": _instant(march.start_time),
                    "arrives_at": _instant(march.end_time),
                    "units": march.lineup.units,
                    "troop_factor": march.lineup.factor,
                    "heroes": _heroes(march.lineup.army),
                    # Seconds, not milliseconds like the times beside it (1.0.1; 1.0.0
                    # read it as milliseconds - 0390 corrects the stored rows).
                    "month_card_until": month_card_expires_at(march.month_card_end),
                },
                entity_refs={
                    "player": {
                        "game_uid": game_uid,
                        "server_id": server_id,
                        "name": march.owner_name,
                    },
                },
            )
        )
    return rows
