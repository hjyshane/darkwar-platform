"""Keep the account's game open: start it, and start it again after a reset.

A dead client is what stopped every chore on the morning of 2026-12-23: the
emulator sat on its home screen from 04:15 to 09:15 and each run could only
report a screen it did not know.
"""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime, timedelta

from dw_collector.ui_worker.adb import AdbClient
from dw_collector.ui_worker.planner import day_start

PACKAGE = "com.readygo.dark.gp"
STOPPING = "push.server.tostop"
#: The reset's own traffic first: rewards and events take a while to turn over.
AFTER_RESET = timedelta(minutes=5)
#: How long servers stay down is not in the push, so the game is tried this
#: often until a login gets through.
RETRY = timedelta(minutes=30)
#: ...and no longer than this. A login is only seen while capture runs; without
#: it the game would be restarted all day for nothing.
GIVE_UP = timedelta(hours=8)
#: The map out of reach for this long: the servers are down, or the game hangs.
LOST_FOR = timedelta(minutes=20)


def why_restart(
    now: datetime,
    *,
    running: bool,
    login_at: datetime | None,
    stopped_at: datetime | None,
    tried_at: datetime | None,
    lost_since: datetime | None = None,
) -> str | None:
    """Why the game should be started (again) now, or None to leave it be."""
    if tried_at is not None and now - tried_at < RETRY:
        return None
    if not running:
        return "the game is not running"
    if lost_since is not None and now - lost_since >= LOST_FOR:
        return "the map has been out of reach"
    if (
        stopped_at is not None
        and RETRY <= now - stopped_at <= GIVE_UP
        and (login_at is None or login_at < stopped_at)
    ):
        return "server maintenance"
    reset = day_start(now)
    seen = login_at is not None and login_at >= reset
    # Once a day, for the same reason.
    tried = tried_at is not None and tried_at >= reset + AFTER_RESET
    if now - reset >= AFTER_RESET and not seen and not tried:
        return "daily reset"
    return None


def last_server_stop(conn: sqlite3.Connection, server: int, since_rowid: int) -> datetime | None:
    row = conn.execute(
        "select json_extract(payload_json, '$.time') from raw_observations where rowid > ?"
        " and source_command = ? and collected_from_server_id = ? order by rowid desc limit 1",
        (since_rowid, STOPPING, server),
    ).fetchone()
    if row is None or not isinstance(row[0], int | float):
        return None
    return datetime.fromtimestamp(row[0] / 1000, tz=UTC)


def restart(client: AdbClient) -> None:
    client.force_stop(PACKAGE)
    client.launch(PACKAGE)
