"""Payload samples (0392): which values leave the machine, how many, and when.

The policy is the point of this file. A sample that should not have gone up is
a privacy leak no later fix takes back, so every exclusion has a test of its
own, and the mail rule is tested on both of the places mail arrives.
"""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from typer.testing import CliRunner

from dw_collector import samples
from dw_collector.cli import app
from dw_collector.models import NormalizedRow, Observation
from dw_collector.pipeline import observe
from dw_collector.request_log import request_observation
from dw_collector.storage.journal import Journal
from tests.conftest import load_observation

COLLECTOR = uuid.UUID("00000000-0000-4000-8000-00000000c391")
NOW = datetime(2026, 12, 11, 1, 45, 30, tzinfo=UTC)
# No parser will ever claim this name, so the tests outlive the next promotion.
UNKNOWN = "dw.test.unknown"


def response(command: str, payload: dict[str, Any], *, at: datetime = NOW) -> Observation:
    return Observation(
        observation_id=uuid.uuid4(),
        collector_id=COLLECTOR,
        source_command=command,
        captured_at=at,
        collected_from_server_id=580,
        payload=payload,
    )


def request(command: str, payload: dict[str, Any], *, at: datetime = NOW) -> Observation:
    return request_observation(
        observation_id=uuid.uuid4(),
        collector_id=COLLECTOR,
        command=command,
        payload=payload,
        captured_at=at,
        collected_from_server_id=580,
    )


def queued(journal: Journal) -> list[dict[str, Any]]:
    rows = journal.conn.execute(
        "select payload_json from sync_outbox"
        " where event_type = 'snapshot.command_payload_samples' order by id"
    ).fetchall()
    return [json.loads(r[0])["row"] for r in rows]


def record(journal: Journal, observation: Observation) -> None:
    journal.record(observation, observe(observation))


SYSTEM_MAIL = {"type": 13, "fromUser": "", "fromName": "", "title": "{}", "contentsLocal": "{}"}
ALLIANCE_MAIL = {"type": 45, "fromUser": "13279744220", "fromName": "[CBFW]R4", "title": "DUEL"}
PLAYER_MAIL = {"type": 1, "fromUser": "13279744221", "fromName": "Someone", "title": "hi"}


# --- what is never sampled ------------------------------------------------------


def test_login_account_and_payment_commands_are_never_sampled() -> None:
    for command in (
        "login.init",
        "account.get.all.server",
        "pay.ptGold",
        "player.pay.tag.info",
        "get.recharge.info",
        "push.sig.token.refresh",
        "report.login.addr",
        "check.device.change",
    ):
        assert samples.excluded(command), command
        assert samples.sample_row(response(command, {"x": 1})) is None


def test_names_are_matched_by_word_not_by_letters() -> None:
    # `pay` must not catch a replay, nor `order` a border.
    for command in ("get.replay.info", "world.border.info", "push.al.sign", "rank.get"):
        assert not samples.excluded(command), command


def test_chat_is_never_sampled_in_either_direction() -> None:
    for command in ("al.msg", "chat.room.send", "push.chat", "push.share.msg", "chat.stat"):
        assert samples.excluded(command), command
    typed = request("chat.room.send", {"_id": 7, "msg": "see you at 14:00", "roomId": "r1"})
    assert samples.sample_row(typed) is None


def test_mail_commands_other_than_the_push_and_the_inbox_are_left_out() -> None:
    for command in ("mail.read.status.betch", "get.del.mail.list", "mail.save"):
        assert samples.excluded(command), command
    assert not samples.excluded("push.mail")
    assert not samples.excluded("chat.get.system.mails")


# --- mail -------------------------------------------------------------------------


def test_pushed_mail_keeps_system_and_alliance_mail_only() -> None:
    assert samples.sample_payload(response("push.mail", SYSTEM_MAIL)) == SYSTEM_MAIL
    assert samples.sample_payload(response("push.mail", ALLIANCE_MAIL)) == ALLIANCE_MAIL
    assert samples.sample_payload(response("push.mail", PLAYER_MAIL)) is None


def test_an_inbox_page_withholds_personal_mail_and_says_how_many() -> None:
    page = {"_id": 135, "type": 7, "msg": [SYSTEM_MAIL, PLAYER_MAIL, ALLIANCE_MAIL]}
    kept = samples.sample_payload(response("chat.get.system.mails", page))
    assert kept is not None
    assert kept["msg"] == [SYSTEM_MAIL, ALLIANCE_MAIL]
    assert kept["_withheld"] == 1
    # Nothing withheld, nothing added.
    clean = {"_id": 135, "type": 7, "msg": [SYSTEM_MAIL]}
    assert samples.sample_payload(response("chat.get.system.mails", clean)) == clean


# --- the row ------------------------------------------------------------------------


def test_the_row_names_its_source_and_its_bucket() -> None:
    observation = response("rank.get", {"_id": 3, "type": 18, "selfRank": 4})
    row = samples.sample_row(observation)
    assert row is not None
    assert row.target_table == "command_payload_samples"
    assert row.row["bucket"] == "18"
    assert row.row["direction"] == "inbound"
    assert row.row["observation_id"] == str(observation.observation_id)
    assert row.row["payload"] == {"_id": 3, "type": 18, "selfRank": 4}
    assert samples.bucket({"type": True}) == ""
    assert samples.bucket({}) == ""
    assert samples.bucket({"type": "x" * 40}) == ""


def test_the_key_hashes_the_raw_payload_not_what_was_kept() -> None:
    page = {"_id": 135, "type": 7, "msg": [SYSTEM_MAIL, PLAYER_MAIL]}
    first = samples.sample_row(response("chat.get.system.mails", page))
    again = samples.sample_row(response("chat.get.system.mails", dict(page)))
    other = samples.sample_row(response("chat.get.system.mails", {**page, "_id": 136}))
    assert first is not None and again is not None and other is not None
    assert first.idempotency_key == again.idempotency_key
    assert first.idempotency_key != other.idempotency_key


def test_bytes_become_base64_text_and_oversize_payloads_stay_home() -> None:
    row = samples.sample_row(response(UNKNOWN, {"blob": b"\x01\x02"}))
    assert row is not None
    assert row.row["payload"] == {"blob": "b64:AQI="}
    huge = {"text": "x" * (samples.MAX_SAMPLE_BYTES + 1)}
    assert samples.sample_row(response(UNKNOWN, huge)) is None


def test_only_observations_that_produced_nothing_qualify() -> None:
    discovery = NormalizedRow(target_table="schema_observations", idempotency_key="k", row={})
    snapshot = NormalizedRow(target_table="siege_scores", idempotency_key="k2", row={})
    assert samples.wants_sample([])
    assert samples.wants_sample([discovery])
    assert not samples.wants_sample([discovery, snapshot])


# --- the journal --------------------------------------------------------------------


def test_an_unknown_command_is_sampled_once_and_a_replay_adds_nothing(journal: Journal) -> None:
    observation = response(UNKNOWN, {"_id": 1, "warHis": [{"startTime": 1765166400}]})
    record(journal, observation)
    record(journal, observation)
    rows = queued(journal)
    assert len(rows) == 1
    assert rows[0]["source_command"] == UNKNOWN
    assert rows[0]["payload"]["warHis"][0]["startTime"] == 1765166400


def test_a_known_command_is_sampled_only_when_its_parser_skipped_it(journal: Journal) -> None:
    # rank.get board 17 is the siege ranking (0383); board 18 is not parsed.
    board_18 = response("rank.get", {"_id": 2, "type": 18, "selfRank": 4, "rankList": []})
    record(journal, board_18)
    assert [r["bucket"] for r in queued(journal)] == ["18"]


def test_five_a_day_per_command_and_type_then_the_next_day(journal: Journal) -> None:
    for n in range(7):
        record(journal, response(UNKNOWN, {"_id": n, "type": 1}))
    record(journal, response(UNKNOWN, {"_id": 50, "type": 2}))
    tomorrow = NOW + timedelta(days=1)
    record(journal, response(UNKNOWN, {"_id": 60, "type": 1}, at=tomorrow))
    buckets = [r["bucket"] for r in queued(journal)]
    assert buckets.count("1") == 6  # five today, one tomorrow
    assert buckets.count("2") == 1


def test_requests_are_sampled_masked(journal: Journal) -> None:
    asked = request(
        UNKNOWN,
        {"_id": 9, "_sig": "c0ffee-session-signature", "flag": 1765166400000, "targetUid": "1"},
    )
    assert journal.record_request(asked)
    assert not journal.record_request(asked)  # the same request again
    rows = queued(journal)
    assert len(rows) == 1
    assert rows[0]["direction"] == "outbound"
    assert rows[0]["payload"]["flag"] == 1765166400000
    assert rows[0]["payload"]["_sig"] == "<masked:str>"
    assert rows[0]["payload"]["targetUid"] == "<masked:str>"
    assert "c0ffee" not in json.dumps(rows)


def test_a_chat_request_is_journaled_but_not_sampled(journal: Journal) -> None:
    assert journal.record_request(request("al.msg", {"_id": 4, "msg": "rally at 14", "post": 0}))
    assert queued(journal) == []


# --- backfill ------------------------------------------------------------------------


def _forget_samples(journal: Journal) -> None:
    """The journal as it was before sampling existed."""
    with journal.conn:
        journal.conn.execute(
            "delete from sync_outbox where event_type = 'snapshot.command_payload_samples'"
        )
        journal.conn.execute("delete from payload_samples_taken")


def test_backfill_follows_the_same_rules_and_cap(journal: Journal) -> None:
    for n in range(7):
        record(journal, response(UNKNOWN, {"_id": n}))
    record(journal, response("push.mail", PLAYER_MAIL))
    record(journal, response("push.mail", SYSTEM_MAIL))
    record(journal, response("login.init", {"user": {"uid": "1"}}))
    journal.record_request(request(UNKNOWN, {"_id": 1, "_sig": "s"}))
    journal.record_request(request("chat.room.send", {"_id": 2, "msg": "hi"}))
    _forget_samples(journal)

    assert journal.backfill_samples(since=NOW - timedelta(days=1)) == (6, 1)
    commands = sorted(r["source_command"] for r in queued(journal))
    assert commands == [UNKNOWN] * 6 + ["push.mail"]  # five responses, one request
    # The personal mail and the login stayed home; a second run adds nothing.
    assert journal.backfill_samples(since=NOW - timedelta(days=1)) == (0, 0)


def test_backfill_skips_what_produced_rows_and_what_is_too_old(journal: Journal) -> None:
    record(journal, response("rank.get", {"_id": 1, "type": 18}, at=NOW - timedelta(days=40)))
    record(journal, response(UNKNOWN, {"_id": 2}))
    _forget_samples(journal)
    assert journal.backfill_samples(since=NOW - timedelta(days=30)) == (1, 0)
    assert [r["source_command"] for r in queued(journal)] == [UNKNOWN]


def test_backfill_shares_the_live_counter(journal: Journal) -> None:
    for n in range(3):
        record(journal, response(UNKNOWN, {"_id": n}))
    _forget_samples(journal)
    for n in range(3, 6):
        record(journal, response(UNKNOWN, {"_id": n}))  # live: 3 of 5 used
    assert journal.backfill_samples(since=NOW - timedelta(days=1)) == (2, 0)
    assert len(queued(journal)) == 5


def test_the_cli_reports_what_it_queued(tmp_path: Path) -> None:
    path = tmp_path / "journal.db"
    journal = Journal(path)
    journal.init_db()
    record(journal, response(UNKNOWN, {"_id": 1}, at=datetime.now(tz=UTC)))
    _forget_samples(journal)
    journal.close()

    result = CliRunner().invoke(app, ["sample-backfill", "--db", str(path), "--days", "2"])
    assert result.exit_code == 0, result.output
    assert "queued responses=1 requests=0" in result.output


# --- review fixes (#755) ----------------------------------------------------------


def test_the_login_reply_is_never_sampled_whatever_its_name_says() -> None:
    """`init` has no login word in it, and its parser strips what a raw
    sample would carry (linked accounts, mail addresses, purchases)."""
    for command in ("init", "login", "account.login.new"):
        assert samples.excluded(command), command


def test_backfill_does_not_take_a_deduplicated_parsed_payload_for_unparsed(
    journal: Journal,
) -> None:
    """The same parsed payload under a second observation id keeps no rows of
    its own (insert-or-ignore on the key): no row attached is not proof the
    parser made nothing of it. A replayed capture does exactly this."""
    first = load_observation("al.rank/cbfw_roster_v1.json")
    again = first.model_copy(update={"observation_id": uuid.uuid4()})
    record(journal, first)
    record(journal, again)
    attached = journal.conn.execute(
        "select count(*) from normalized_rows where observation_id = ?",
        (str(again.observation_id),),
    ).fetchone()[0]
    assert attached == 0  # the trap: it looks unparsed
    record(journal, response(UNKNOWN, {"_id": 1}))
    _forget_samples(journal)

    assert journal.backfill_samples(since=NOW - timedelta(days=400)) == (1, 0)
    assert [r["source_command"] for r in queued(journal)] == [UNKNOWN]


def test_backfill_survives_another_process_committing_mid_scan(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """dw-sync marks rows sent while backfill runs. A scan cursor held across
    the writes pins a WAL snapshot, and the next write after the other
    commit fails with "database is locked" (this test fails that way on the
    first version of backfill)."""
    path = tmp_path / "journal.db"
    journal = Journal(path, busy_timeout=1)
    journal.init_db()
    for n in range(4):
        record(journal, response(UNKNOWN, {"_id": n, "type": n}))
    _forget_samples(journal)

    other = sqlite3.connect(path, timeout=1)
    real = samples.excluded

    def with_a_commit_elsewhere(command: str) -> bool:
        # Between rows, never inside the journal's own write.
        if not journal.conn.in_transaction:
            other.execute(
                "insert into ingested_captures values (?, 'now', 0)", (str(uuid.uuid4()),)
            )
            other.commit()
        return real(command)

    monkeypatch.setattr(samples, "excluded", with_a_commit_elsewhere)
    try:
        assert journal.backfill_samples(since=NOW - timedelta(days=1)) == (4, 0)
    finally:
        other.close()
        journal.close()


def test_backfill_reads_in_batches(journal: Journal, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(Journal, "_BACKFILL_BATCH", 2)
    for n in range(5):
        record(journal, response(UNKNOWN, {"_id": n, "type": n}))
    _forget_samples(journal)
    assert journal.backfill_samples(since=NOW - timedelta(days=1)) == (5, 0)
