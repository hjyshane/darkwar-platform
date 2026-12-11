"""How fast a squad walks, from the world marches the map draws → player_march_speeds (0394).

Not registered: `push.world.march.new` and `push.world.march.world.get.new`
belong to world_trucks, which calls `speed_rows` for every march object
either push carries, as it does pass_sightings.

WHY. The Zombie Siege simulator has to know how long a squad takes to walk
home and back out. On 2026-12-10 a reinforcement's own `speed` (tiles a
second) ran 0.47-1.18 across CBFW (median 0.71), and one player's squads
differed by about 2x, because squads differ in troops, heroes and vehicle.
The rally-join pace the simulator used until now hardly varies (0.80-0.89 s
a tile for all 91 members) and runs about twice as fast: a march leaving
home on its own is the slower one.

WHAT IS KEPT. Only a march on the move (`status` 1) of `type` 0 (a march of
the owner's own: reinforcing, gathering, attacking) or 1 (joining a rally).
Type 1 is kept for one reason: a rally join's `uuid` is the march the
alliance rally list names together with its five heroes
(alliance_march_snapshots.march_uuid, 0386), so through it a squad's
`ownerFormationUuid` gets its heroes, and every type-0 leg of that formation
gets a lineup. A rally join is NOT a speed to use for a reinforcement: it
walks about twice as fast.

A march walking home beaten walks at a flat 0.9 tiles a second whatever the
squad (12-10: 93 of 95 beaten returns), so `speed` of a leg TOWARD the
owner's city says nothing about the squad. The reader picks legs that leave
the owner's city; the parser cannot, because it does not know where that is.

One row per leg: the key hashes the leg's own raw values under one namespace
for both pushes, so a march redrawn hundreds of times while it walks is one
row.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from dw_collector.models import NormalizedRow, Observation, entry_idempotency_key, stable_uuid
from dw_collector.normalize.pass_sightings import march_owner

PARSER_VERSION = "1.0.0"

#: Both pushes key a leg here, so one leg seen by both is one row.
_KEY_COMMAND = "push.world.march.new"

#: type 0: the owner's own march; type 1: joining a rally.
_TYPES = (0, 1)
_MOVING = 1

_RAW_KEYS = (
    "uuid",
    "ownerUid",
    "ownerFormationUuid",
    "type",
    "status",
    "target",
    "speed",
    "startPos",
    "targetPos",
    "startTime",
)


def _int(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return None


def _pos(value: object) -> int | None:
    pos = _int(value)
    return pos if pos is not None and pos > 0 else None


def _id(value: object) -> str | None:
    number = _int(value)
    return str(number) if number is not None and number > 0 else None


def speed_rows(observation: Observation, march: object) -> list[NormalizedRow]:
    """The leg this march is walking and how fast: none, or one row."""
    if not isinstance(march, dict):
        return []
    march_type, status = _int(march.get("type")), _int(march.get("status"))
    if march_type not in _TYPES or status != _MOVING:
        return []
    owner = march_owner(march)
    uuid = _id(march.get("uuid"))
    speed = march.get("speed")
    if (
        owner is None
        or uuid is None
        or isinstance(speed, bool)
        or not isinstance(speed, int | float)
        or not speed > 0
    ):
        return []
    game_uid, server_id = int(owner), int(owner[-6:])
    started = _int(march.get("startTime"))
    raw: dict[str, Any] = {k: march.get(k) for k in _RAW_KEYS}
    key = entry_idempotency_key(
        observation, f"speed:{game_uid}:{uuid}", "any", raw, key_command=_KEY_COMMAND
    )
    name = march.get("ownerName")
    return [
        NormalizedRow(
            target_table="player_march_speeds",
            idempotency_key=key,
            row={
                "snapshot_id": str(stable_uuid(key)),
                "observation_id": str(observation.observation_id),
                "source_command": observation.source_command,
                "parser_version": PARSER_VERSION,
                "captured_at": observation.captured_at.isoformat(),
                "collector_id": str(observation.collector_id),
                "collected_from_server_id": observation.collected_from_server_id,
                "raw": raw,
                "server_id": server_id,
                "game_uid": game_uid,
                "march_uuid": uuid,
                "formation_uuid": _id(march.get("ownerFormationUuid")),
                "march_type": march_type,
                "march_status": status,
                "speed": float(speed),
                "from_pos": _pos(march.get("startPos")),
                "to_pos": _pos(march.get("targetPos")),
                "started_at": (
                    datetime.fromtimestamp(started / 1000, UTC).isoformat()
                    if started is not None and started > 0
                    else None
                ),
            },
            entity_refs={
                "player": {
                    "game_uid": game_uid,
                    "server_id": server_id,
                    "name": name if isinstance(name, str) else None,
                }
            },
        )
    ]
