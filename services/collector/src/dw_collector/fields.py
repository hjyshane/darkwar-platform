"""Decoders for fields that appear across several responses.

Shared so a unit trap is handled once. The monthly pass is the current
example: six confirmed responses carry `monthCardEndTime`, it is in seconds
while `headSkinET` sitting beside it is in milliseconds, and -1 means "no
pass" rather than a date in 1969.

Since 2026-10-13 03:48 UTC the game sends `monthCardEndTime` as 0 for every
player but the account's own, so the pass is read from what it puts on a
player instead (0391): the avatar frame and the march vehicle that come with
it and expire with it.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any

# Below this, a value cannot be a plausible expiry: it is a sentinel (-1, 0)
# or a millisecond value that leaked in. 2020-01-01 in epoch seconds.
_MIN_PLAUSIBLE_EPOCH_SECONDS = 1_577_836_800
# Above this it is milliseconds, not seconds. 2100-01-01 in epoch seconds.
_MAX_PLAUSIBLE_EPOCH_SECONDS = 4_102_444_800


def month_card_expires_at(value: object) -> str | None:
    """`monthCardEndTime` → ISO timestamp, or None when there is no pass.

    Returns None for the -1 and 0 sentinels, and for anything outside a
    plausible range rather than inventing a date from a value we do not
    understand.
    """
    if not isinstance(value, int) or isinstance(value, bool):
        return None
    if not _MIN_PLAUSIBLE_EPOCH_SECONDS <= value <= _MAX_PLAUSIBLE_EPOCH_SECONDS:
        return None
    return datetime.fromtimestamp(value, tz=UTC).isoformat()


#: The avatar frame "Monthly Pass Exclusive" (decoration 20002, image
#: Common_playerbg_golloes; item 222031 is in the pass's items) and the march
#: vehicle "Revenge" (decoration 40016, a 30-day skin). Both expire when the
#: pass does: in the 2026-08 roster fixture all 17 members wearing the frame
#: had `headSkinET` == `monthCardEndTime` * 1000, and the owner's own frame,
#: vehicle and pass (`golloesMonthCard.endTime` in init) all end 2026-12-23
#: 02:00 UTC. A player shows them only while wearing or driving them, so
#: their absence says nothing.
PASS_FRAME_SKIN_ID = 20002
PASS_VEHICLE_SKIN_ID = 40016

_MIN_PLAUSIBLE_EPOCH_MS = _MIN_PLAUSIBLE_EPOCH_SECONDS * 1000
_MAX_PLAUSIBLE_EPOCH_MS = _MAX_PLAUSIBLE_EPOCH_SECONDS * 1000


def skin_expires_at(value: object) -> str | None:
    """A skin's expiry (`headSkinET`, `skinExpireTime`: MILLISECONDS) → ISO
    timestamp, or None for 0/-1 ("does not expire" or "none") and anything
    outside a plausible range."""
    if not isinstance(value, int) or isinstance(value, bool):
        return None
    if not _MIN_PLAUSIBLE_EPOCH_MS <= value <= _MAX_PLAUSIBLE_EPOCH_MS:
        return None
    return datetime.fromtimestamp(value / 1000, tz=UTC).isoformat()


def _is_skin(value: object, skin_id: int) -> bool:
    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        return value == skin_id
    return isinstance(value, str) and value == str(skin_id)


def pass_frame_expires_at(entry: Mapping[str, Any]) -> str | None:
    """When the pass ends, read from the pass frame the entry wears; None when
    it wears another frame (which says nothing about a pass)."""
    if not _is_skin(entry.get("headSkinId"), PASS_FRAME_SKIN_ID):
        return None
    return skin_expires_at(entry.get("headSkinET"))


def pass_vehicle_expires_at(entry: Mapping[str, Any]) -> str | None:
    """When the pass ends, read from the pass vehicle a march drives; None for
    any other vehicle."""
    if not _is_skin(entry.get("skinId"), PASS_VEHICLE_SKIN_ID):
        return None
    return skin_expires_at(entry.get("skinExpireTime"))


def pass_expires_at(entry: Mapping[str, Any]) -> str | None:
    """The pass end a player entry shows: `monthCardEndTime` when the game
    sends a real one, else the pass frame's expiry."""
    return month_card_expires_at(entry.get("monthCardEndTime")) or pass_frame_expires_at(entry)
