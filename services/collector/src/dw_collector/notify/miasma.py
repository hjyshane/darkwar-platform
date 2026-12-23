"""When treasure spots may be posted: once before each Miasma Burst, once after.

Each burst clears the standing lanterns and drops new ones, so there are two
moments worth a message: shortly before, when the current ones are about to
go, and after, when the new ones have been seen. The map is swept hourly, and
posting every change it found was too much (2026-12-23).
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta

#: The Season 4 bursts, 00:15 / 09:15 / 17:15 on the server clock (UTC-2), as
#: UTC. The dashboard's `dayEvents.ts` holds the same three.
BURSTS_UTC = (time(2, 15), time(11, 15), time(19, 15))
#: How far before and after a burst its two windows open.
OFFSET = timedelta(minutes=30)
#: A list still growing is a sweep in progress; it waits this long to settle.
SETTLE = timedelta(minutes=5)
#: Somebody roaming the map keeps a list growing; this long after the first
#: look it is sent as it is.
SETTLE_AT_MOST = timedelta(minutes=15)


@dataclass(frozen=True)
class TreasureWindow:
    """One chance to post. `slot` goes in the key, so it is used once."""

    slot: str
    opens_at: datetime
    #: The one after a burst: it always posts, and only what was seen since it opened.
    is_after: bool

    def is_ready(self, seen: Collection[datetime], now: datetime) -> bool:
        """Whether a server's list is whole, from when each spot was last seen."""
        since_open = [at for at in seen if at >= self.opens_at]
        if not since_open:
            return not self.is_after
        return now - max(since_open) >= SETTLE or now - min(since_open) >= SETTLE_AT_MOST


def treasure_window(now: datetime) -> TreasureWindow | None:
    """The window open at this moment, or None in the half hour after a burst.

    The later window stays open until the next burst's earlier one. A sweep
    can be hours late, and every burst owes one message (2026-12-23).
    """
    today = now.astimezone(UTC).date()
    bursts = [
        datetime.combine(today + timedelta(days=day), clock, tzinfo=UTC)
        for day in (-1, 0, 1)
        for clock in BURSTS_UTC
    ]
    coming = next(burst for burst in bursts if burst > now)
    if now >= coming - OFFSET:
        return TreasureWindow(f"{coming:%Y%m%dT%H%M}-before", coming - OFFSET, is_after=False)
    past = max(burst for burst in bursts if burst <= now)
    if now >= past + OFFSET:
        return TreasureWindow(f"{past:%Y%m%dT%H%M}-after", past + OFFSET, is_after=True)
    return None
