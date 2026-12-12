"""Marches aimed at a player's city - attacks, scouts, rallies → world_attack_marches (0397).

Not registered: `push.world.march.new` and `push.world.march.world.get.new`
belong to world_trucks, which calls `attack_rows` for every march object
either push carries, as it does march_speeds and pass_sightings.

WHY. Owner, 2026-12-12: on the Saturday kill day, tell a member in Discord
when an enemy is hitting their base in the hive. Every march the map draws
names its target by the world object's own id (`targetUuid`), and a city
tile carries the same id (world_city_snapshots raw "100"), so a march can be
tied to the base it hits without guessing from coordinates.

WHAT EACH KIND IS, read from the 2026-12-05 kill day (02:00-02:00 UTC), when
WKD of server 585 hit 29 CBFW members. All 462 marches of the three kinds
below that day named a city we had on the map; none named anything else.

* type 0, target 11: an ATTACK on the city. 391 that day, every one with an
  army. It is first seen a median 6 s before it lands (max 39 s): enemies
  teleport next to the hive, so this says "being hit now", not "coming".
* type 4, target 17: a SCOUT. 68, every one with armyWeight 0, the leg from
  the scout's city straight to the target's tile.
* type 1, target 12: a RALLY on the city, seen while it gathers (status 6)
  with `endTime` the moment it sets off - 180 s ahead each time. The one
  kind that comes with a warning.

The meanings are inferred from those properties, not from a labelled screen.
Other (type, target) pairs - gathering, reinforcing, joining our own
rallies, trucks - are not kept.

WHAT IS KEPT. One row per march, its FIRST sighting: the key hashes only what
a march keeps for life (its uuid, owner, target and kind), so a rally redrawn
from gathering to marching to fighting stays one row and `captured_at` is
when we first saw it. Owner and alliance are kept whoever they are: the
parser does not know whose side a march is on. The detector in the database
decides that, from our rosters.

`server_id` is the TARGET's server: the subject is the city being hit.
"""

from __future__ import annotations

from datetime import UTC, datetime

from dw_collector.models import NormalizedRow, Observation, entry_idempotency_key, stable_uuid
from dw_collector.normalize.pass_sightings import march_owner

PARSER_VERSION = "1.0.0"

#: Both pushes key a march here, so one march seen by both is one row.
_KEY_COMMAND = "push.world.march.new"

#: (type, target) → what the march does to the city it names.
KINDS: dict[tuple[int, int], str] = {
    (0, 11): "attack",
    (4, 17): "scout",
    (1, 12): "rally",
}

#: What the key hashes: fields a march keeps from its first sighting to its last.
_KEY_FIELDS = ("uuid", "ownerUid", "targetUuid", "type", "target")

_RAW_KEYS = (
    "uuid",
    "ownerUid",
    "ownerName",
    "allianceAbbr",
    "allianceName",
    "originServer",
    "type",
    "target",
    "status",
    "inBattle",
    "armyWeight",
    "startPos",
    "targetPos",
    "targetServer",
    "targetUuid",
    "server",
    "startTime",
    "endTime",
    "plunderRes",
)


def _int(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return None


def _positive(value: object) -> int | None:
    number = _int(value)
    return number if number is not None and number > 0 else None


def _text(value: object) -> str | None:
    return value if isinstance(value, str) and value.strip() else None


def _instant(ms: object) -> str | None:
    number = _positive(ms)
    return datetime.fromtimestamp(number / 1000, UTC).isoformat() if number is not None else None


def attack_rows(observation: Observation, march: object) -> list[NormalizedRow]:
    """The march, if it is aimed at a city: none, or one row."""
    if not isinstance(march, dict):
        return []
    march_type, target = _int(march.get("type")), _int(march.get("target"))
    if march_type is None or target is None:
        return []
    kind = KINDS.get((march_type, target))
    owner = march_owner(march)
    uuid = _positive(march.get("uuid"))
    target_uuid = _positive(march.get("targetUuid"))
    # The city's server; the map's when the march does not say.
    server_id = _positive(march.get("targetServer")) or _positive(march.get("server"))
    if kind is None or owner is None or uuid is None or target_uuid is None or server_id is None:
        return []

    key = entry_idempotency_key(
        observation,
        f"city_attack:{uuid}",
        "any",
        {k: march.get(k) for k in _KEY_FIELDS},
        key_command=_KEY_COMMAND,
    )
    army = _int(march.get("armyWeight"))
    in_battle = march.get("inBattle")
    return [
        NormalizedRow(
            target_table="world_attack_marches",
            idempotency_key=key,
            row={
                "snapshot_id": str(stable_uuid(key)),
                "observation_id": str(observation.observation_id),
                "source_command": observation.source_command,
                "parser_version": PARSER_VERSION,
                "captured_at": observation.captured_at.isoformat(),
                "collector_id": str(observation.collector_id),
                "collected_from_server_id": observation.collected_from_server_id,
                "raw": {k: march.get(k) for k in _RAW_KEYS},
                "server_id": server_id,
                "kind": kind,
                "march_uuid": str(uuid),
                "march_type": march_type,
                "march_target": target,
                "march_status": _int(march.get("status")),
                "owner_game_uid": int(owner),
                "owner_name": _text(march.get("ownerName")),
                "owner_alliance_code": _text(march.get("allianceAbbr")),
                "owner_alliance_name": _text(march.get("allianceName")),
                # The server the owner came from; the uid's suffix when unsaid.
                "owner_server_id": _positive(march.get("originServer")) or int(owner[-6:]),
                "target_uuid": target_uuid,
                "target_pos": _positive(march.get("targetPos")),
                "from_pos": _positive(march.get("startPos")),
                "army_weight": army if army is not None and army >= 0 else None,
                "in_battle": in_battle if isinstance(in_battle, bool) else None,
                "started_at": _instant(march.get("startTime")),
                "ends_at": _instant(march.get("endTime")),
            },
        )
    ]
