"""Collector health is derived from the journal, not asserted (FR-COL-007)."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest

from dw_collector.normalize import al_rank
from dw_collector.storage.journal import _TALLY_SQL, Journal, OutboxTally
from dw_collector.sync.heartbeat import assess, report
from tests.conftest import load_observation

NOW = datetime(2026, 7, 28, 12, tzinfo=UTC)
COLLECTOR = "00000000-0000-4000-8000-00000000c777"


def test_healthy_when_packets_are_recent_and_outbox_is_shallow(journal: Journal) -> None:
    health = assess(journal, last_packet_at=NOW - timedelta(minutes=1), now=NOW)
    assert health.status == "healthy"
    assert health.outbox_depth == 0


def test_silence_degrades_before_anyone_asks(journal: Journal) -> None:
    health = assess(journal, last_packet_at=NOW - timedelta(hours=2), now=NOW)
    assert health.status == "degraded"


def test_no_packet_ever_is_offline(journal: Journal) -> None:
    assert assess(journal, last_packet_at=None, now=NOW).status == "offline"


def test_dead_letters_outrank_a_recent_packet(journal: Journal) -> None:
    observation = load_observation("al.rank/roster_nulls_v1.json")
    journal.record(observation, al_rank.normalize(observation))
    ids = [item.id for item in journal.pending_outbox()]
    journal.mark_failed(ids, "boom", max_attempts=1, base_backoff=1.0, max_backoff=1.0)

    health = assess(journal, last_packet_at=NOW - timedelta(seconds=5), now=NOW)
    assert health.status == "sync_backlog"
    assert health.dead_letters == 3


def test_report_writes_history_and_summary(journal: Journal) -> None:
    calls: list[tuple[str, str, dict[str, Any]]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.method, request.url.path, json.loads(request.content)))
        return httpx.Response(201, json=[])

    client = httpx.Client(base_url="http://fake.local", transport=httpx.MockTransport(handler))
    health = assess(journal, last_packet_at=NOW - timedelta(minutes=1), now=NOW)
    report(client, COLLECTOR, health, version="1.0.0", now=NOW)

    assert [c[0] for c in calls] == ["POST", "PATCH"]
    beat = calls[0][2]
    assert calls[0][1] == "/rest/v1/collector_heartbeats"
    assert beat["collector_id"] == COLLECTOR
    assert beat["status"] == "healthy"
    assert beat["details"]["dead_letters"] == 0
    # The queue detail rides along for the admin panel; an empty journal has nothing in it.
    assert beat["details"]["queue"] == {
        "sent": 0,
        "oldest_pending_at": None,
        "pending_by_event": {},
        "dead_by_error": {},
    }
    # The summary the dashboard reads mirrors the beat.
    assert calls[1][1] == "/rest/v1/collectors"
    assert calls[1][2]["status"] == "healthy"
    assert calls[1][2]["last_heartbeat_at"] == NOW.isoformat()


def test_proof_of_life_is_the_last_row_written(journal: Journal) -> None:
    """`_last_packet_at` reads the newest ROW, not `max(captured_at)`.

    The max was a full scan of an unindexed column on the journal's biggest
    table, every heartbeat — a third of a core once the table passed a few
    million rows. Rowid order is also the more honest claim: a replay writes
    OLD captured_at values, and what the heartbeat asserts is that the
    journal is still being written now.
    """
    from dw_collector.sync.__main__ import _last_packet_at

    def observe(observation_id: str, captured_at: datetime) -> None:
        journal.conn.execute(
            "insert into raw_observations values (?, ?, ?, ?, ?, ?, ?)",
            (
                observation_id,
                COLLECTOR,
                "server.rank",
                captured_at.isoformat(),
                580,
                "{}",
                NOW.isoformat(),
            ),
        )

    assert _last_packet_at(journal) is None
    observe("11111111-1111-4111-8111-111111111101", NOW)
    # A replay: written later, captured earlier.
    observe("11111111-1111-4111-8111-111111111102", NOW - timedelta(days=30))
    journal.conn.commit()

    assert _last_packet_at(journal) == NOW - timedelta(days=30)


def test_the_queue_detail_says_what_is_waiting_and_why_rows_died(journal: Journal) -> None:
    observation = load_observation("al.rank/roster_nulls_v1.json")
    journal.record(observation, al_rank.normalize(observation))
    ids = [item.id for item in journal.pending_outbox()]
    journal.mark_failed(
        ids[:1], "The read operation timed out", max_attempts=1, base_backoff=1.0, max_backoff=1.0
    )

    detail = journal.outbox_detail()

    assert sum(detail["pending_by_event"].values()) == len(ids) - 1
    assert all(name.startswith("snapshot.") for name in detail["pending_by_event"])
    assert detail["dead_by_error"] == {"The read operation timed out": 1}
    assert detail["oldest_pending_at"] is not None


def test_the_beat_carries_the_queue_detail(journal: Journal) -> None:
    observation = load_observation("al.rank/roster_nulls_v1.json")
    journal.record(observation, al_rank.normalize(observation))

    health = assess(journal, last_packet_at=NOW - timedelta(minutes=1), now=NOW)

    assert health.outbox_depth == sum(health.queue["pending_by_event"].values()) > 0


def _queue(journal: Journal, name: str, status: str = "pending") -> None:
    journal.conn.execute(
        "insert into sync_outbox (event_type, entity_key, payload_json, idempotency_key,"
        " created_at, next_attempt_at, status) values ('snapshot.x', ?, '{}', ?, ?, ?, ?)",
        (name, name, NOW.isoformat(), NOW.isoformat(), status),
    )
    journal.conn.commit()


def test_the_tally_follows_the_outbox(journal: Journal) -> None:
    tally = OutboxTally(journal)
    assert tally.counts() == journal.outbox_counts() == {}

    for name, status in (("a", "sent"), ("b", "pending"), ("c", "dead_letter")):
        _queue(journal, name, status)
    assert tally.counts() == journal.outbox_counts()

    # Nothing new, new rows, a delivery, and a sent row put back in the queue.
    assert tally.counts() == journal.outbox_counts()
    _queue(journal, "d")
    _queue(journal, "e")
    assert tally.counts() == journal.outbox_counts() == {"pending": 3, "dead_letter": 1, "sent": 1}
    journal.conn.execute("update sync_outbox set status = 'sent' where idempotency_key <> 'c'")
    assert tally.counts() == journal.outbox_counts() == {"dead_letter": 1, "sent": 4}
    journal.conn.execute("update sync_outbox set status = 'pending' where idempotency_key = 'a'")
    assert tally.counts() == journal.outbox_counts()


def test_archived_rows_stay_in_the_sent_total(journal: Journal) -> None:
    for name in ("a", "b", "c"):
        _queue(journal, name, "sent")
    tally = OutboxTally(journal)
    assert tally.counts() == {"sent": 3}

    journal.conn.execute("delete from sync_outbox where idempotency_key in ('a', 'b')")
    _queue(journal, "d", "sent")

    assert tally.counts() == {"sent": 4}


def test_the_tally_starts_over_when_the_newest_rows_are_gone(journal: Journal) -> None:
    for name in ("a", "b", "c"):
        _queue(journal, name, "sent")
    tally = OutboxTally(journal)
    tally.counts()

    journal.conn.execute("delete from sync_outbox where idempotency_key in ('b', 'c')")

    assert tally.counts() == {"sent": 1}


def test_a_beat_never_scans_the_outbox(journal: Journal) -> None:
    """Six million sent rows made two scans per beat 590 MB of reads."""
    _queue(journal, "a", "sent")
    tally = OutboxTally(journal)
    statements: list[str] = []
    journal.conn.set_trace_callback(statements.append)
    assess(journal, last_packet_at=NOW, now=NOW, tally=tally)

    # The first count goes through an index, not the table with its payloads.
    plan = [row[3] for row in journal.conn.execute("explain query plan " + statements[0])]
    assert "COVERING INDEX" in plan[0], plan

    statements.clear()
    health = assess(journal, last_packet_at=NOW, now=NOW, tally=tally)
    journal.conn.set_trace_callback(None)

    assert health.queue["sent"] == 1
    assert len(statements) == 4
    for statement in statements:
        sql, args = (_TALLY_SQL, {"top": 1}) if "max(id)" in statement else (statement, {})
        plan = [row[3] for row in journal.conn.execute("explain query plan " + sql, args)]
        assert not [step for step in plan if step.startswith("SCAN sync_outbox")], plan


def test_heartbeat_loop_beats_on_its_own_and_survives_failures(tmp_path: Path) -> None:
    import threading

    from dw_collector.sync.__main__ import heartbeat_loop

    db = tmp_path / "j.db"
    Journal(db).init_db()
    beats: list[str] = []
    stop = threading.Event()

    def handler(request: httpx.Request) -> httpx.Response:
        beats.append(request.method)
        if len(beats) == 1:
            raise httpx.ReadTimeout("The read operation timed out", request=request)
        if len(beats) >= 4:
            stop.set()
        return httpx.Response(201, json=[])

    client = httpx.Client(base_url="http://fake.local", transport=httpx.MockTransport(handler))
    thread = threading.Thread(target=heartbeat_loop, args=(db, client, "cid", 0.01, stop))
    thread.start()
    thread.join(timeout=5)

    assert not thread.is_alive()
    assert len(beats) >= 4


def test_the_beat_carries_a_nearly_full_disk_and_nothing_otherwise(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import threading

    from dw_collector import disk_space
    from dw_collector.sync.__main__ import heartbeat_loop

    db = tmp_path / "j.db"
    Journal(db).init_db()
    low = {"free_bytes": 5, "total_bytes": 100}
    answers = [low, None]
    asked: list[Path] = []

    def fake_low(folder: Path) -> dict[str, int] | None:
        asked.append(folder)
        return answers[min(len(asked), len(answers)) - 1]

    monkeypatch.setattr(disk_space, "low", fake_low)
    details: list[dict[str, Any]] = []
    stop = threading.Event()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            details.append(json.loads(request.content)["details"])
            if len(details) == 2:
                stop.set()
        return httpx.Response(201, json=[])

    client = httpx.Client(base_url="http://fake.local", transport=httpx.MockTransport(handler))
    thread = threading.Thread(target=heartbeat_loop, args=(db, client, "cid", 0.01, stop))
    thread.start()
    thread.join(timeout=5)

    assert not thread.is_alive()
    assert asked[0] == tmp_path
    assert details[0]["disk"] == low
    assert "disk" not in details[1]
