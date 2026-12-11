"""A response that does not say what it answers, paired with its request.

`domain.al.war.member.score.his` returns a member board with no battle in it;
the request's `flag` names the battle. Every producer pairs through
request_log.with_request, so these cover the rule itself and each path that
calls it: the pcap ingest loop, the live session, backfill and renormalize.
"""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

from typer.testing import CliRunner

from dw_collector.capture.session import CaptureSession
from dw_collector.cli import app
from dw_collector.ingest import _ingest_capture
from dw_collector.models import Observation
from dw_collector.request_log import paired_request, request_observation, with_request
from dw_collector.storage.journal import Journal
from tests.conftest import load_observation
from tests.test_capture_session import COLLECTOR, envelope, segment
from tests.test_protocol import _pcapng, _tcp_packet, frame

COMMAND = "domain.al.war.member.score.his"
BOARD = "domain.al.war.member.score.his/board_v1.json"
FLAG = 1796702400000  # 2026-12-08 04:00 UTC
runner = CliRunner()


def board() -> Observation:
    """The fixture's response with its request taken off, as a producer sees it."""
    return load_observation(BOARD).model_copy(update={"request": None})


def journal_request(
    journal: Journal, *, at: datetime, request_id: int, command: str = COMMAND
) -> None:
    alliance = board().payload["alInfo"]["allianceId"]
    journal.record_request(
        request_observation(
            observation_id=uuid.uuid4(),
            collector_id=COLLECTOR,
            command=command,
            payload={"_id": request_id, "allianceId": alliance, "flag": FLAG},
            captured_at=at,
            collected_from_server_id=580,
        )
    )


# --- the rule ---------------------------------------------------------------


def test_the_request_with_the_echoed_id_is_attached(journal: Journal) -> None:
    response = board()
    journal_request(journal, at=response.captured_at - timedelta(milliseconds=43), request_id=211)
    journal_request(journal, at=response.captured_at - timedelta(seconds=2), request_id=209)

    paired = with_request(journal.conn, response)

    assert paired.request is not None
    assert paired.request["_id"] == 211
    assert paired.request["flag"] == FLAG


def test_no_request_inside_the_window_is_no_request(journal: Journal) -> None:
    """The id counter restarts with each login: an old request with the same
    id is another session's."""
    response = board()
    journal_request(journal, at=response.captured_at - timedelta(minutes=5), request_id=211)
    journal_request(journal, at=response.captured_at + timedelta(seconds=1), request_id=211)
    journal_request(journal, at=response.captured_at, request_id=212)
    journal_request(journal, at=response.captured_at, request_id=211, command="domain.al.his")

    assert paired_request(journal.conn, response) is None
    assert with_request(journal.conn, response).request is None


def test_a_command_that_does_not_want_one_passes_through(journal: Journal) -> None:
    day = load_observation("al.fight.act.member.score/board_2026-12-08_v1.json")
    journal_request(journal, at=day.captured_at, request_id=day.payload["_id"])

    assert with_request(journal.conn, day) is day


def test_a_journal_older_than_request_logging_pairs_nothing() -> None:
    conn = sqlite3.connect(":memory:")
    assert paired_request(conn, board()) is None


# --- the producers ----------------------------------------------------------


def _scores(journal: Journal) -> list[dict[str, object]]:
    rows = journal.conn.execute(
        "select row_json from normalized_rows where target_table = 'furnace_fury_scores'"
    ).fetchall()
    return [json.loads(r[0])["row"] for r in rows]


def test_the_ingest_loop_pairs_a_response_with_the_request_before_it(
    tmp_path: Path, journal: Journal
) -> None:
    members = board().payload["memberScores"][:2]
    alliance = board().payload["alInfo"]
    packets = [
        _tcp_packet(
            frame(
                envelope(COMMAND, {"_id": 211, "allianceId": alliance["allianceId"], "flag": FLAG})
            ),
            sport=50000,
            dport=8680,
            seq=1,
        ),
        _tcp_packet(
            frame(envelope(COMMAND, {"_id": 211, "alInfo": alliance, "memberScores": members})),
            sport=8680,
            dport=50000,
            seq=1,
        ),
    ]
    pcap = tmp_path / "cap.pcapng"
    pcap.write_bytes(_pcapng(packets))

    result = _ingest_capture(
        journal,
        pcap,
        collector_id=COLLECTOR,
        collected_from_server=580,
        port=8680,
        discover_only=False,
        fallback=datetime(2026, 12, 11, 1, 45, tzinfo=UTC),
    )

    assert (result.requests, result.events) == (1, 1)
    rows = _scores(journal)
    assert len(rows) == 2
    # Dated by the battle the request named, not the day it was read.
    assert {r["held_on"] for r in rows} == {"2026-12-08"}


def test_the_live_session_pairs_too(journal: Journal) -> None:
    members = board().payload["memberScores"][:3]
    alliance = board().payload["alInfo"]
    session = CaptureSession(journal, collector_id=COLLECTOR, collected_from_server_id=580)
    now = datetime(2026, 12, 11, 1, 45, 32, tzinfo=UTC)

    session.feed(
        segment(
            frame(
                envelope(COMMAND, {"_id": 7, "allianceId": alliance["allianceId"], "flag": FLAG})
            ),
            sport=50000,
            dport=8680,
        ),
        now=now,
    )
    session.feed(
        segment(frame(envelope(COMMAND, {"_id": 7, "alInfo": alliance, "memberScores": members}))),
        now=now + timedelta(milliseconds=40),
    )

    assert {r["held_on"] for r in _scores(journal)} == {"2026-12-08"}
    assert len(_scores(journal)) == 3


def test_backfill_pairs_a_board_journalled_before_its_parser(tmp_path: Path) -> None:
    """The case this PR has to recover: boards read on 12-11 sit in the
    journal as raw observations with no rows, their requests beside them."""
    path = tmp_path / "live.db"
    journal = Journal(path)
    journal.init_db()
    response = board()
    journal_request(journal, at=response.captured_at - timedelta(milliseconds=43), request_id=211)
    journal.record(response, [])
    journal.close()

    result = runner.invoke(
        app,
        ["backfill", "--command", COMMAND, "--db", str(path), "--table", "furnace_fury_scores"],
    )

    assert result.exit_code == 0, result.output
    assert "new-rows=50" in result.output
    journal = Journal(path)
    try:
        assert {r["held_on"] for r in _scores(journal)} == {"2026-12-08"}
    finally:
        journal.close()


def test_renormalize_pairs_from_the_source_journal(tmp_path: Path) -> None:
    source_path = tmp_path / "old.db"
    source = Journal(source_path)
    source.init_db()
    response = board()
    journal_request(source, at=response.captured_at - timedelta(milliseconds=43), request_id=211)
    source.record(response, [])
    source.close()
    target = tmp_path / "new.db"

    result = runner.invoke(app, ["renormalize", "--source", str(source_path), "--db", str(target)])

    assert result.exit_code == 0, result.output
    journal = Journal(target)
    try:
        assert len(_scores(journal)) == 50
    finally:
        journal.close()
