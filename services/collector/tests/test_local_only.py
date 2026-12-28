"""Rows nothing in the cloud reads stay in the journal: never queued, never pruned
while they are the only copy, and moved whole by the archive."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

from typer.testing import CliRunner

from dw_collector import pipeline
from dw_collector.cli import app
from dw_collector.storage.archive import archive_file, archive_journal
from dw_collector.storage.journal import LOCAL_ONLY_TABLES, Journal
from tests.conftest import load_observation

REPORT = "get.fight.report.detail/opened_report_580_v1.json"
ARENA = "user.get.arena.info/top100_580v582_v1.json"
OLD = datetime(2026, 1, 5, 5, tzinfo=UTC)
CUTOFF = OLD + timedelta(days=14)


def _record(journal: Journal, name: str) -> None:
    observation = load_observation(name).model_copy(update={"captured_at": OLD})
    result = journal.record(observation, pipeline.process(observation))
    assert result.rows_inserted > 0


def _tables(journal: Journal, sql: str) -> dict[str, int]:
    return dict(journal.conn.execute(sql).fetchall())


def _stored(journal: Journal) -> dict[str, int]:
    return _tables(
        journal, "select target_table, count(*) from normalized_rows group by target_table"
    )


def test_a_battle_report_is_stored_and_not_queued(journal: Journal) -> None:
    _record(journal, REPORT)

    assert _stored(journal) == {"battle_report_ingests": 1}
    assert journal.outbox_counts() == {}


def test_reading_it_again_does_not_queue_it_either(journal: Journal) -> None:
    observation = load_observation(REPORT)
    journal.record(observation, pipeline.process(observation))
    again = journal.record(observation, pipeline.process(observation))

    assert (again.rows_inserted, again.rows_duplicate) == (0, 1)
    assert journal.outbox_counts() == {}


def test_what_stands_beside_a_local_row_is_still_queued(journal: Journal) -> None:
    _record(journal, ARENA)

    stored = _stored(journal)
    queued = _tables(
        journal, "select substr(event_type, 10), count(*) from sync_outbox group by event_type"
    )
    assert stored["activity_facts"] == stored["arena_entries"] > 0
    assert queued == {k: n for k, n in stored.items() if k not in LOCAL_ONLY_TABLES}


def test_prune_keeps_the_only_copy_of_a_report(journal: Journal) -> None:
    _record(journal, REPORT)

    report = journal.prune(older_than=CUTOFF, confirm=True)

    assert (report.observations, report.held_back, report.only_copy) == (0, 0, 1)
    assert _stored(journal) == {"battle_report_ingests": 1}


def test_prune_still_takes_facts_with_the_board_they_came_from(journal: Journal) -> None:
    """A fact is made from its snapshot, which the cloud has: no reason to stay."""
    _record(journal, ARENA)
    journal.mark_sent([item.id for item in journal.pending_outbox(limit=1000)])

    report = journal.prune(older_than=CUTOFF, confirm=True)

    assert (report.observations, report.only_copy) == (1, 0)
    assert _stored(journal) == {}


def test_prune_journal_says_why_it_kept_them(journal: Journal) -> None:
    _record(journal, REPORT)

    result = CliRunner().invoke(
        app, ["prune-journal", "--db", str(journal.path), "--keep-days", "14"]
    )

    assert result.exit_code == 0, result.output
    assert "kept: 1 observations hold a battle report" in result.output
    assert "held back" not in result.output


def test_the_archive_moves_a_report_nobody_uploaded(journal: Journal, tmp_path: Path) -> None:
    _record(journal, REPORT)
    drive = tmp_path / "drive"
    drive.mkdir()

    report = archive_journal(journal.path, drive, older_than=CUTOFF)

    assert (report.observations, report.normalized_rows, report.held_back) == (1, 1, 0)
    assert _stored(journal) == {}
    kept = Journal(archive_file(drive, "2026-01-05"))
    try:
        assert _stored(kept) == {"battle_report_ingests": 1}
    finally:
        kept.close()
