"""When each routine is next due, kept in SQLite so a restart does not reset it.

A routine that keeps failing is switched off (and stays off across restarts)
rather than retried forever: repeated taps on a screen the code no longer
understands are how automation spends things it should not. A person turns it
back on with `enable`.
"""

from __future__ import annotations

import sqlite3
from datetime import datetime
from pathlib import Path

MAX_FAILURES = 3
#: Entries of the log that are kept.
LOG_KEEPS = 1000
BACKOFF_SECONDS = 300.0
#: Before the name of a job that was taken out of the queue.
LEFT_OUT = "_left_out_"


class Schedule:
    def __init__(self, path: Path | str) -> None:
        self._db = sqlite3.connect(str(path))
        self._db.execute(
            "create table if not exists routine_state("
            "name text primary key, ready_at real not null default 0,"
            " failures integer not null default 0, disabled integer not null default 0,"
            " detail text not null default '')"
        )
        self._db.execute(
            "create table if not exists last_run("
            "name text primary key, at real not null, ok integer not null, detail text not null)"
        )
        # The same again and again is one entry: `times` of it, the last `at`.
        self._db.execute(
            "create table if not exists run_log("
            "id integer primary key, name text not null, at real not null, ok integer not null,"
            " detail text not null, times integer not null default 1)"
        )
        self._db.execute(
            "create table if not exists running(name text primary key, since real not null)"
        )
        self._db.commit()

    def close(self) -> None:
        self._db.close()

    def _row(self, name: str) -> tuple[float, int, int]:
        row = self._db.execute(
            "select ready_at, failures, disabled from routine_state where name=?", (name,)
        ).fetchone()
        return row if row is not None else (0.0, 0, 0)

    def is_due(self, name: str, now: float) -> bool:
        ready_at, _, disabled = self._row(name)
        return not disabled and now >= ready_at

    def ready_at(self, name: str) -> float:
        """Epoch seconds; 0 for a name never recorded."""
        return self._row(name)[0]

    def is_disabled(self, name: str) -> bool:
        return bool(self._row(name)[2])

    def failures(self, name: str) -> int:
        return self._row(name)[1]

    def _put(self, name: str, ready_at: float, failures: int, disabled: int, detail: str) -> None:
        self._db.execute(
            "insert into routine_state(name, ready_at, failures, disabled, detail)"
            " values(?,?,?,?,?) on conflict(name) do update set ready_at=excluded.ready_at,"
            " failures=excluded.failures, disabled=excluded.disabled, detail=excluded.detail",
            (name, ready_at, failures, disabled, detail),
        )
        self._db.commit()

    def succeeded(self, name: str, now: float, next_in: float) -> None:
        self._put(name, now + next_in, 0, 0, "")

    def failed(self, name: str, now: float, detail: str) -> bool:
        """Record a failure. True when this one switched the routine off."""
        _, failures, _ = self._row(name)
        failures += 1
        disable = failures >= MAX_FAILURES
        self._put(name, now + BACKOFF_SECONDS * 2 ** (failures - 1), failures, int(disable), detail)
        return disable

    def make_due(self, name: str) -> None:
        """Due from now on. One that failures switched off stays off."""
        self._db.execute("update routine_state set ready_at = 0 where name = ?", (name,))
        self._db.commit()

    def leave_out(self, name: str, until: float) -> None:
        """A person took it out of the queue: not before `until`, 0 to undo that.

        Kept apart from when it is due, which a run that is on just now sets anew.
        """
        self._put(f"{LEFT_OUT}{name}", until, 0, 0, "")

    def back_at(self, name: str) -> datetime:
        """Until when it is left out, by this PC's clock; long ago if it is not."""
        at = self.ready_at(f"{LEFT_OUT}{name}")
        return datetime.fromtimestamp(at) if at > 0 else datetime.min

    def forget(self) -> None:
        """Everything is due and nothing has failed, as on the first run.

        But for the emulator's restarts: they are the PC's, not the account's.
        """
        self._db.execute("delete from routine_state where name not glob '_emulator_*'")
        self._db.execute("delete from last_run")
        self._db.execute("delete from run_log")
        self._db.commit()

    def enable(self, name: str) -> None:
        self._put(name, 0.0, 0, 0, "")

    def record(self, name: str, now: float, *, ok: bool, detail: str) -> None:
        """What the last run did, for a person to read; nothing is decided by it."""
        self._db.execute(
            "insert or replace into last_run values (?, ?, ?, ?)", (name, now, int(ok), detail)
        )
        before = self._db.execute(
            "select id, ok, detail, times from run_log where name=? order by id desc limit 1",
            (name,),
        ).fetchone()
        times = 1
        if before is not None and before[1:3] == (int(ok), detail):
            times += before[3]
            self._db.execute("delete from run_log where id=?", (before[0],))
        self._db.execute(
            "insert into run_log(id, name, at, ok, detail, times)"
            " values((select coalesce(max(id), 0) + 1 from run_log), ?, ?, ?, ?, ?)",
            (name, now, int(ok), detail, times),
        )
        self._db.execute(
            # By count: folding leaves gaps between the numbers.
            "delete from run_log where id not in (select id from run_log order by id desc limit ?)",
            (LOG_KEEPS,),
        )
        self._db.execute("delete from running where name=?", (name,))
        self._db.commit()

    def started(self, name: str, now: float) -> None:
        """Also only for a person to read. `record` or `nothing_runs` ends it; after
        a killed run it stays, so it is to be believed only while the screen is taken."""
        self._db.execute("insert or replace into running values (?, ?)", (name, now))
        self._db.commit()

    def nothing_runs(self) -> None:
        self._db.execute("delete from running")
        self._db.commit()

    def last_runs(self) -> dict[str, tuple[float, bool, str]]:
        rows = self._db.execute("select name, at, ok, detail from last_run").fetchall()
        return {name: (at, bool(ok), detail) for name, at, ok, detail in rows}

    def snapshot(self) -> dict[str, dict[str, object]]:
        rows = self._db.execute(
            "select name, ready_at, failures, disabled, detail from routine_state order by name"
        ).fetchall()
        return {
            n: {"ready_at": r, "failures": f, "disabled": bool(d), "detail": t}
            for n, r, f, d, t in rows
        }
