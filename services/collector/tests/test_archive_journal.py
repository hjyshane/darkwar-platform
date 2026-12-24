"""Moving old journal history to another drive: copied, checked, then deleted."""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from typer.testing import CliRunner

from dw_collector.cli import app
from dw_collector.normalize import al_rank
from dw_collector.storage import archive
from dw_collector.storage.archive import ArchiveMismatchError, archive_file, archive_journal
from dw_collector.storage.journal import Journal
from tests.conftest import load_observation

NOW = datetime(2026, 12, 24, 6, tzinfo=UTC)
CUTOFF = NOW - timedelta(days=14)
OLD = datetime(2026, 12, 9, 5, tzinfo=UTC)


def _load(journal: Journal, captured_at: datetime, *, sent: bool = True) -> str:
    observation = load_observation("al.rank/cbfw_roster_v1.json")
    aged = observation.model_copy(update={"captured_at": captured_at})
    journal.record(aged, al_rank.normalize(aged))
    if sent:
        journal.mark_sent([item.id for item in journal.pending_outbox(limit=500)])
    return str(aged.observation_id)


def _count(conn: sqlite3.Connection, table: str) -> int:
    return int(conn.execute(f"select count(*) from {table}").fetchone()[0])


@pytest.fixture
def drive(tmp_path: Path) -> Path:
    path = tmp_path / "drive"
    path.mkdir()
    return path


def test_old_history_moves_to_its_days_file(journal: Journal, drive: Path) -> None:
    _load(journal, OLD)
    before = journal.conn.execute(
        "select idempotency_key, row_json from normalized_rows order by 1"
    ).fetchall()

    report = archive_journal(journal.path, drive, older_than=CUTOFF)

    assert (report.observations, report.normalized_rows, report.days) == (1, 93, {"2026-12-09"})
    assert report.finished
    for table in ("raw_observations", "normalized_rows", "sync_outbox"):
        assert _count(journal.conn, table) == 0
    with JournalReader(archive_file(drive, "2026-12-09")) as kept:
        assert _count(kept, "raw_observations") == 1
        assert (
            kept.execute("select idempotency_key, row_json from normalized_rows order by 1")
        ).fetchall() == before


class JournalReader:
    def __init__(self, path: Path) -> None:
        assert path.is_file()
        self.conn = sqlite3.connect(path)

    def __enter__(self) -> sqlite3.Connection:
        return self.conn

    def __exit__(self, *_: object) -> None:
        self.conn.close()


def test_recent_and_undelivered_history_stays(journal: Journal, drive: Path) -> None:
    _load(journal, OLD, sent=False)
    report = archive_journal(journal.path, drive, older_than=CUTOFF)
    assert (report.observations, report.held_back) == (0, 1)
    assert _count(journal.conn, "normalized_rows") == 93

    journal.mark_sent([item.id for item in journal.pending_outbox(limit=500)])
    assert archive_journal(journal.path, drive, older_than=OLD).observations == 0
    assert archive_journal(journal.path, drive, older_than=CUTOFF).observations == 1


def test_replaying_an_archived_capture_is_not_an_error(journal: Journal, drive: Path) -> None:
    """A queue entry left behind its row makes `record` fail on the entry's
    unique key, which stopped ingest on 2026-12-23. And the replay can then be
    archived again, over the copy already there."""
    _load(journal, OLD)
    archive_journal(journal.path, drive, older_than=CUTOFF)
    _load(journal, OLD)

    assert archive_journal(journal.path, drive, older_than=CUTOFF).normalized_rows == 93
    with JournalReader(archive_file(drive, "2026-12-09")) as kept:
        assert _count(kept, "normalized_rows") == 93


def test_a_copy_that_reads_back_wrong_deletes_nothing(journal: Journal, drive: Path) -> None:
    oid = _load(journal, OLD)
    path = archive_file(drive, "2026-12-09")
    damaged = Journal(path)
    damaged.init_db()
    damaged.conn.execute(
        "insert into raw_observations values (?, 'c', 'al.rank', ?, 577, '{}', '')",
        (oid, OLD.isoformat()),
    )
    damaged.conn.commit()
    damaged.close()

    with pytest.raises(ArchiveMismatchError):
        archive_journal(journal.path, drive, older_than=CUTOFF)

    assert _count(journal.conn, "raw_observations") == 1
    assert _count(journal.conn, "normalized_rows") == 93
    assert _count(journal.conn, "sync_outbox") == 93


def test_requests_move_and_the_time_limit_is_reported(journal: Journal, drive: Path) -> None:
    for oid, at in (("old", OLD), ("new", NOW)):
        journal.conn.execute(
            "insert into request_observations values (?, 'c', 'x', ?, 577, 1, '{}', '')",
            (oid, at.isoformat()),
        )
    journal.conn.commit()

    stopped = archive_journal(journal.path, drive, older_than=CUTOFF, max_seconds=0)
    assert not stopped.finished
    assert stopped.requests == 0

    assert archive_journal(journal.path, drive, older_than=CUTOFF).requests == 1
    left = journal.conn.execute("select observation_id from request_observations").fetchall()
    assert left == [("new",)]


def _insert_request(journal: Journal, oid: str, at: datetime) -> None:
    journal.conn.execute(
        "insert into request_observations values (?, 'c', 'x', ?, 577, 1, '{}', '')",
        (oid, at.isoformat()),
    )
    journal.conn.commit()


def test_a_request_stays_with_the_response_after_midnight(journal: Journal, drive: Path) -> None:
    midnight = datetime(2026, 12, 9, tzinfo=UTC)
    _insert_request(journal, "noon", midnight - timedelta(hours=12))
    _insert_request(journal, "late", midnight - timedelta(seconds=5))
    _insert_bare(journal, "answer", midnight + timedelta(seconds=5))

    assert archive_journal(journal.path, drive, older_than=CUTOFF).requests == 2

    for day, expected in (("2026-12-08", ["late", "noon"]), ("2026-12-09", ["late"])):
        with JournalReader(archive_file(drive, day)) as kept:
            found = kept.execute("select observation_id from request_observations order by 1")
            assert [r[0] for r in found] == expected


def test_a_request_waits_for_a_response_that_stays(journal: Journal, drive: Path) -> None:
    _insert_request(journal, "asked", CUTOFF - timedelta(seconds=5))
    _insert_bare(journal, "answer", CUTOFF + timedelta(seconds=5))

    assert archive_journal(journal.path, drive, older_than=CUTOFF).requests == 0
    later = CUTOFF + timedelta(days=1)
    assert archive_journal(journal.path, drive, older_than=later).requests == 1


def test_small_batches_walk_every_day(journal: Journal, drive: Path) -> None:
    for days in range(5):
        _insert_bare(journal, f"o{days}", OLD - timedelta(days=days))
    _insert_bare(journal, "recent", NOW)

    report = archive_journal(journal.path, drive, older_than=CUTOFF, batch_rows=2)

    assert report.observations == 5
    assert len(list(drive.glob("journal-*.db"))) == 5
    assert _count(journal.conn, "raw_observations") == 1


def _insert_bare(journal: Journal, oid: str, at: datetime) -> None:
    journal.conn.execute(
        "insert into raw_observations values (?, 'c', 'x', ?, 577, '{}', '')",
        (oid, at.isoformat()),
    )
    journal.conn.commit()


def test_a_missing_drive_or_journal_fails_and_creates_nothing(
    journal: Journal, drive: Path, tmp_path: Path
) -> None:
    _load(journal, datetime.now(tz=UTC) - timedelta(days=90))
    gone = tmp_path / "unplugged"
    args = ["archive-journal", "--archive-dir", str(gone), "--db", str(journal.path)]
    assert CliRunner().invoke(app, args).exit_code == 1
    assert not gone.exists()
    assert _count(journal.conn, "raw_observations") == 1

    typo = tmp_path / "typo.db"
    args = ["archive-journal", "--archive-dir", str(drive), "--db", str(typo)]
    assert CliRunner().invoke(app, args).exit_code == 1
    assert not typo.exists()

    args = ["archive-journal", "--archive-dir", str(drive), "--db", str(journal.path)]
    result = CliRunner().invoke(app, args)
    assert result.exit_code == 0, result.output
    assert "moved: 1 observations, 93 rows" in result.output


def test_batches_are_small_enough_to_share_the_write_lock() -> None:
    assert archive.BATCH_ROWS <= 1000
