"""The monthly pass a world march shows → player_pass_sightings (0391).

Not registered: `push.world.march.new` and `push.world.march.world.get.new`
belong to world_trucks, which calls `sighting_rows` for every march object
either push carries, trucks or not.

Since 2026-10-13 the game sends `monthCardEndTime` as 0 for every player but
the account's own. What it still sends is the cosmetics the pass comes with:
a march carries its owner's avatar frame (`headSkinId`, `headSkinET`) and the
vehicle it is driven in (`skinId`, `skinExpireTime`). The pass frame (20002)
and the pass vehicle (40016) expire exactly when the pass does
(fields.PASS_FRAME_SKIN_ID), so either one seen is the pass's end date. On
2026-12-11 the iPhone journal showed 24 of CBFW's 91 with a running pass this
way, 16 by frame and 14 by vehicle.

One row per collector, owner, evidence and end date: the key hashes those
raw values alone, under one namespace for both pushes, so the hundreds of
times a day a march is redrawn add nothing, and a renewal (a later end date)
is a new row. The insert trigger carries the newest into player_month_cards.
"""

from __future__ import annotations

from typing import Any

from dw_collector.fields import pass_frame_expires_at, pass_vehicle_expires_at
from dw_collector.models import NormalizedRow, Observation, entry_idempotency_key, stable_uuid

PARSER_VERSION = "1.0.0"

#: Both pushes key a sighting here, so one seen by both is one row.
_KEY_COMMAND = "push.world.march.new"

#: (evidence, the march's id key, its expiry key, reader)
_EVIDENCE = (
    ("frame", "headSkinId", "headSkinET", pass_frame_expires_at),
    ("vehicle", "skinId", "skinExpireTime", pass_vehicle_expires_at),
)


def march_owner(march: dict[str, Any]) -> str | None:
    """The march's owner uid as text, or None; march_speeds reads it too."""
    value = march.get("ownerUid")
    if isinstance(value, bool) or value in (None, "", 0):
        return None
    text = str(value)
    # The last six digits are the owner's server: the subject's, not ours.
    return text if text.isdigit() and len(text) > 6 else None


def sighting_rows(observation: Observation, march: object) -> list[NormalizedRow]:
    """The pass this march shows its owner holds: up to one row per evidence."""
    if not isinstance(march, dict):
        return []
    owner = march_owner(march)
    if owner is None:
        return []
    game_uid, server_id = int(owner), int(owner[-6:])
    name = march.get("ownerName")
    rows: list[NormalizedRow] = []
    for evidence, id_key, expiry_key, read in _EVIDENCE:
        expires_at = read(march)
        if expires_at is None:
            continue
        raw = {"ownerUid": owner, id_key: march.get(id_key), expiry_key: march.get(expiry_key)}
        key = entry_idempotency_key(
            observation, f"pass:{evidence}:{game_uid}", "any", raw, key_command=_KEY_COMMAND
        )
        rows.append(
            NormalizedRow(
                target_table="player_pass_sightings",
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
                    "evidence": evidence,
                    "expires_at": expires_at,
                },
                entity_refs={
                    "player": {
                        "game_uid": game_uid,
                        "server_id": server_id,
                        "name": name if isinstance(name, str) else None,
                    }
                },
            )
        )
    return rows
