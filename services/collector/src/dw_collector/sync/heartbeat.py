"""Collector health reporting (FR-COL-007, §18.1).

Two writes per beat: the append-only `collector_heartbeats` history and a
summary on `collectors` that the dashboard reads. Status is derived from
what the journal can actually see — packet age and outbox depth — rather
than asserted, so a collector that has quietly stopped decoding reports
`degraded` instead of a cheerful `healthy`.

The heartbeat table is in the realtime publication, so an operator sees
the change without polling.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx

from dw_collector.storage.journal import Journal, OutboxTally

# §18.4 alert thresholds live with the rule that computes the status.
SILENT_AFTER = timedelta(minutes=15)
BACKLOG_ROWS = 500


@dataclass(frozen=True)
class Health:
    status: str
    outbox_depth: int
    dead_letters: int
    last_packet_at: datetime | None
    # What the queue holds, for the admin panel: see Journal.outbox_detail.
    queue: dict[str, Any] = field(default_factory=dict)


def assess(
    journal: Journal,
    *,
    last_packet_at: datetime | None,
    now: datetime | None = None,
    tally: OutboxTally | None = None,
) -> Health:
    """`tally` is for the heartbeat loop: without one, every call counts the whole outbox."""
    current = now or datetime.now(tz=UTC)
    counts = journal.outbox_counts() if tally is None else tally.counts()
    pending = counts.get("pending", 0)
    dead = counts.get("dead_letter", 0)

    if dead:
        # Dead letters mean rows will never reach the cloud without an
        # operator; that outranks a merely deep queue.
        status = "sync_backlog"
    elif pending > BACKLOG_ROWS:
        status = "sync_backlog"
    elif last_packet_at is None:
        status = "offline"
    elif current - last_packet_at > SILENT_AFTER:
        status = "degraded"
    else:
        status = "healthy"

    return Health(
        status=status,
        outbox_depth=pending,
        dead_letters=dead,
        last_packet_at=last_packet_at,
        queue=journal.outbox_detail(counts=counts),
    )


def report(
    client: httpx.Client,
    collector_id: str,
    health: Health,
    *,
    version: str,
    now: datetime | None = None,
    automation: dict[str, Any] | None = None,
    disk: dict[str, int] | None = None,
) -> None:
    """`automation`: automation_state.stopped, `disk`: disk_space.low; each is
    left out while nothing is wrong."""
    current = (now or datetime.now(tz=UTC)).isoformat()
    body = {
        "collector_id": collector_id,
        "status": health.status,
        "version": version,
        "last_packet_at": health.last_packet_at.isoformat() if health.last_packet_at else None,
        "outbox_depth": health.outbox_depth,
        "details": {
            "dead_letters": health.dead_letters,
            "queue": health.queue,
            **({"automation": automation} if automation else {}),
            **({"disk": disk} if disk else {}),
        },
        "reported_at": current,
    }
    resp = client.post("/rest/v1/collector_heartbeats", json=body)
    resp.raise_for_status()

    summary = {
        "status": health.status,
        "version": version,
        # SENT, AND THEN OVERWRITTEN by a trigger with the database's own `now()`
        # (0135). Do not remove it: the trigger fires only when this field
        # actually moved, so this is what tells the database a beat happened
        # rather than a rename. The value itself is discarded, which is the
        # point — `sync_status` compares this column against server time, and
        # this machine's clock drifting made a fresh beat look a minute old.
        #
        # `reported_at` on the history row above is deliberately NOT stamped: it
        # is what this collector thought the time was, and a history that cannot
        # show a skewed clock cannot diagnose one.
        "last_heartbeat_at": current,
        "last_packet_at": body["last_packet_at"],
        "outbox_depth": health.outbox_depth,
    }
    resp = client.patch(
        "/rest/v1/collectors",
        params={"collector_id": f"eq.{collector_id}"},
        json=summary,
    )
    resp.raise_for_status()
