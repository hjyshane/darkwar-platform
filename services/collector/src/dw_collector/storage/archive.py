"""Move journal history past the retention window to another drive.

`prune` deletes; this copies first, reads the copy back, and only then
deletes. One file per capture day (`journal-2026-12-09.db`), for two reasons:
the archive drive is a USB hard disk, where one ever-growing file means random
writes into ever-larger indexes, and a finished day is then never written again.
Each file has the journal's own schema, so the journal's tools open it.

Unlike `prune` this is built to run beside the collector: short batches, each
its own transaction, instead of one delete that holds the write lock.
"""

from __future__ import annotations

import sqlite3
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from pathlib import Path

from dw_collector.request_log import REQUEST_PAIR_WINDOW
from dw_collector.storage.journal import _SCHEMA, BUSY_TIMEOUT_SECONDS

BATCH_ROWS = 500


@dataclass
class ArchiveReport:
    """`held_back` means what it means in `PruneReport`: old enough to go, kept
    because a row of theirs has not reached the cloud."""

    observations: int = 0
    normalized_rows: int = 0
    requests: int = 0
    delivered_outbox: int = 0
    held_back: int = 0
    finished: bool = True
    days: set[str] = field(default_factory=set)


class ArchiveMismatchError(RuntimeError):
    """The copy read back differently from the journal; nothing was deleted."""


def archive_file(archive_dir: Path, day: str) -> Path:
    return archive_dir / f"journal-{date.fromisoformat(day).isoformat()}.db"


class _Mover:
    def __init__(self, db: Path, archive_dir: Path) -> None:
        self.archive_dir = archive_dir
        self.day: str | None = None
        # mode=rw: a mistyped path must fail, not become an empty journal.
        self.conn = sqlite3.connect(
            f"{db.resolve().as_uri()}?mode=rw",
            uri=True,
            timeout=BUSY_TIMEOUT_SECONDS,
            isolation_level=None,
        )
        self.conn.execute("pragma foreign_keys=on")
        self.conn.execute("create temp table batch (id text primary key) without rowid")

    def close(self) -> None:
        self.conn.close()

    def attach(self, day: str) -> None:
        if self.day == day:
            return
        if self.day is not None:
            self.conn.execute("detach arc")
            self.day = None
        path = archive_file(self.archive_dir, day)
        created = sqlite3.connect(path)
        try:
            created.executescript(_SCHEMA)
        finally:
            created.close()
        self.conn.execute("attach ? as arc", (str(path),))
        # The journal's copy is deleted on the strength of this one, so it has
        # to be on the platters, not in a cache a pulled cable would empty.
        self.conn.execute("pragma arc.synchronous=full")
        self.day = day

    def fill_batch(self, ids: list[str]) -> None:
        self.conn.execute("delete from temp.batch")
        self.conn.executemany("insert into temp.batch values (?)", [(i,) for i in ids])

    def count(self, sql: str) -> int:
        return int(self.conn.execute(sql).fetchone()[0])

    def in_transaction(self, begin: str, work: Callable[[], None]) -> None:
        self.conn.execute(begin)
        try:
            work()
            self.conn.execute("commit")
        except BaseException:
            self.conn.execute("rollback")
            raise


_RAW = (
    "observation_id, collector_id, source_command, captured_at,"
    " collected_from_server_id, payload_json, created_at"
)
_ROW = "observation_id, target_table, idempotency_key, row_json, created_at"
_REQUEST = (
    "observation_id, collector_id, source_command, captured_at,"
    " collected_from_server_id, request_id, payload_json, created_at"
)
_IN_BATCH = "observation_id in (select id from temp.batch)"


def _move_observations(m: _Mover, day: str, ids: list[str], report: ArchiveReport) -> None:
    m.attach(day)
    m.fill_batch(ids)

    def copy() -> None:
        m.conn.execute(
            f"insert or ignore into arc.raw_observations ({_RAW})"
            f" select {_RAW} from main.raw_observations where {_IN_BATCH}"
        )
        # An upsert, because the same row can be archived twice: a run cut off
        # between copy and delete, or an old capture replayed since. No `id`:
        # it numbers one journal file and means nothing in another.
        m.conn.execute(
            f"insert into arc.normalized_rows ({_ROW})"
            f" select {_ROW} from main.normalized_rows where {_IN_BATCH}"
            " on conflict (idempotency_key) do update set"
            " observation_id = excluded.observation_id, row_json = excluded.row_json,"
            " created_at = excluded.created_at"
        )

    m.in_transaction("begin", copy)

    def delete() -> None:
        # Asked again under the write lock: a reparse since the batch was
        # picked may have queued one of these rows a second time.
        requeued = m.conn.execute(
            "delete from temp.batch where id in ("
            " select n.observation_id from main.normalized_rows n"
            " join main.sync_outbox o on o.idempotency_key = n.idempotency_key"
            f" where n.{_IN_BATCH} and +o.status <> 'sent')"
        ).rowcount
        missing = m.count(
            f"select count(*) from main.raw_observations s where s.{_IN_BATCH}"
            " and not exists (select 1 from arc.raw_observations a"
            " where a.observation_id = s.observation_id and a.payload_json = s.payload_json)"
        ) + m.count(
            f"select count(*) from main.normalized_rows s where s.{_IN_BATCH}"
            " and not exists (select 1 from arc.normalized_rows a"
            " where a.idempotency_key = s.idempotency_key and a.row_json = s.row_json)"
        )
        if missing:
            raise ArchiveMismatchError(f"{missing} rows of {day} are not in the archive as written")
        # The delivered queue entry goes in the SAME transaction as its row.
        # `record` treats a missing row as new and inserts a queue entry for
        # it; an old entry still there fails that insert on its unique key, and
        # it took ingest down on 2026-12-23. `+status` keeps the planner off
        # sync_outbox_pending_idx, where 'sent' is nearly the whole table.
        outbox = m.conn.execute(
            "delete from main.sync_outbox where +status = 'sent' and idempotency_key in"
            f" (select idempotency_key from main.normalized_rows where {_IN_BATCH})"
        ).rowcount
        rows = m.conn.execute(f"delete from main.normalized_rows where {_IN_BATCH}").rowcount
        raw = m.conn.execute(f"delete from main.raw_observations where {_IN_BATCH}").rowcount
        report.delivered_outbox += outbox
        report.normalized_rows += rows
        report.observations += raw
        report.held_back += requeued

    m.in_transaction("begin immediate", delete)
    report.days.add(day)


def _copy_requests(m: _Mover, day: str, ids: list[str]) -> None:
    m.attach(day)
    m.fill_batch(ids)

    def copy() -> None:
        m.conn.execute(
            f"insert or ignore into arc.request_observations ({_REQUEST})"
            f" select {_REQUEST} from main.request_observations where {_IN_BATCH}"
        )

    m.in_transaction("begin", copy)
    # Checked outside the delete's transaction, unlike rows: a request is
    # never rewritten once recorded.
    missing = m.count(
        f"select count(*) from main.request_observations s where s.{_IN_BATCH}"
        " and not exists (select 1 from arc.request_observations a"
        " where a.observation_id = s.observation_id and a.payload_json = s.payload_json)"
    )
    if missing:
        raise ArchiveMismatchError(f"{missing} requests of {day} are not in the archive as written")


def _move_requests(m: _Mover, day: str, ids: list[str], report: ArchiveReport) -> None:
    _copy_requests(m, day, ids)

    def delete() -> None:
        report.requests += m.conn.execute(
            f"delete from main.request_observations where {_IN_BATCH}"
        ).rowcount

    m.in_transaction("begin immediate", delete)
    report.days.add(day)


def archive_journal(
    db: Path,
    archive_dir: Path,
    *,
    older_than: datetime,
    max_seconds: float | None = None,
    batch_rows: int = BATCH_ROWS,
    pause: Callable[[float], None] = time.sleep,
) -> ArchiveReport:
    """Copy observations captured before `older_than` to `archive_dir`, then drop them.

    Each table is walked in the order it was written and the walk ends at the
    first batch with nothing old in it, so a daily run reads a day and not the
    whole journal. An old capture replayed yesterday sits behind newer rows and
    waits until those age out too.

    The directory must exist. It is not created, because on Windows a missing
    directory is what an unplugged drive looks like.
    """
    if not archive_dir.is_dir():
        raise FileNotFoundError(f"archive directory {archive_dir} is not there (drive unplugged?)")
    cutoff = older_than.astimezone(UTC).isoformat()
    # A response that stays must still find the request before it.
    request_cutoff = (older_than.astimezone(UTC) - REQUEST_PAIR_WINDOW).isoformat()
    started = time.monotonic()
    report = ArchiveReport()

    def out_of_time() -> bool:
        if max_seconds is None or time.monotonic() - started < max_seconds:
            return False
        report.finished = False
        return True

    m = _Mover(db, archive_dir)
    try:
        for table, move, before in (
            ("raw_observations", _move_observations, cutoff),
            ("request_observations", _move_requests, request_cutoff),
        ):
            last = -1
            while not out_of_time():
                batch = m.conn.execute(
                    f"select rowid, observation_id, captured_at from main.{table}"
                    " where rowid > ? order by rowid limit ?",
                    (last, batch_rows),
                ).fetchall()
                old = [(oid, at) for _, oid, at in batch if at < before]
                if not old:
                    break
                last = batch[-1][0]
                if table == "raw_observations":
                    m.fill_batch([oid for oid, _ in old])
                    held = {
                        r[0]
                        for r in m.conn.execute(
                            "select distinct n.observation_id from main.normalized_rows n"
                            " join main.sync_outbox o on o.idempotency_key = n.idempotency_key"
                            f" where n.{_IN_BATCH} and +o.status <> 'sent'"
                        )
                    }
                    report.held_back += len(held)
                    old = [(oid, at) for oid, at in old if oid not in held]
                else:
                    # Asked just before midnight, answered after: `renormalize`
                    # pairs the two inside one file, so the response's day gets
                    # a copy of the request as well.
                    late: dict[str, list[str]] = {}
                    for oid, at in old:
                        answered_by = (datetime.fromisoformat(at) + REQUEST_PAIR_WINDOW).isoformat()
                        if answered_by[:10] != at[:10]:
                            late.setdefault(answered_by[:10], []).append(oid)
                    for day in sorted(late):
                        _copy_requests(m, day, late[day])
                by_day: dict[str, list[str]] = {}
                for oid, at in old:
                    by_day.setdefault(at[:10], []).append(oid)
                for day in sorted(by_day):
                    move(m, day, by_day[day], report)
                # Lets ingest and sync in between batches; a writer that takes
                # the lock again at once can starve the ones already waiting.
                pause(0.05)

        # Delivered queue entries with no row behind them (payload samples).
        last = -1
        while not out_of_time():
            entries = m.conn.execute(
                "select id, created_at, status from main.sync_outbox"
                " where id > ? order by id limit ?",
                (last, batch_rows * 10),
            ).fetchall()
            if not any(at < cutoff for _, at, _ in entries):
                break
            first, last = entries[0][0], entries[-1][0]
            if any(at < cutoff and status == "sent" for _, at, status in entries):
                report.delivered_outbox += m.conn.execute(
                    "delete from main.sync_outbox where id between ? and ?"
                    " and +status = 'sent' and created_at < ?"
                    " and not exists (select 1 from main.normalized_rows n"
                    " where n.idempotency_key = sync_outbox.idempotency_key)",
                    (first, last, cutoff),
                ).rowcount
            pause(0.05)
    finally:
        m.close()
    return report
