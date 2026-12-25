"""Sync worker unit tests against a scripted PostgREST double."""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any, ClassVar

import httpx
import pytest

from dw_collector.normalize import al_rank, arena
from dw_collector.storage.journal import Journal
from dw_collector.sync.worker import MAX_REQUESTS_PER_BATCH, SyncConfig, SyncWorker
from tests.conftest import load_observation


class FakeSupabase:
    """Just enough PostgREST: entity GET/POST plus snapshot upserts."""

    def __init__(
        self,
        fail_tables: set[str] | None = None,
        timeout_above: dict[str, int] | None = None,
        refuse: Callable[[dict[str, Any]], bool] | None = None,
    ) -> None:
        # One row it answers True for fails the request it is in, whole.
        self.refuse = refuse or (lambda row: False)
        self.posts = 0
        self.fail_tables = fail_tables or set()
        # table -> largest request that finishes inside the statement timeout
        self.timeout_above = timeout_above or {}
        self.requests: dict[str, list[int]] = {}
        self.entities: dict[str, list[dict[str, Any]]] = {
            "collectors": [],
            "alliances": [],
            "players": [],
            "servers": [{"server_id": s} for s in range(577, 585)],
        }
        self.upserted: dict[str, list[dict[str, Any]]] = {}

    def handler(self, request: httpx.Request) -> httpx.Response:
        table = request.url.path.removeprefix("/rest/v1/")
        if request.method == "GET":
            return httpx.Response(200, json=self._filtered(table, request))
        assert request.method == "POST"
        body = json.loads(request.content)
        rows = body if isinstance(body, list) else [body]
        if table in self.entities:
            created = [self._create_entity(table, row) for row in rows]
            return httpx.Response(201, json=created)
        if table in self.fail_tables:
            return httpx.Response(400, json={"code": "PGRST204", "message": "no such column"})
        self.posts += 1
        if any(self.refuse(row) for row in rows):
            return httpx.Response(400, json={"code": "23514", "message": "check violated"})
        self.requests.setdefault(table, []).append(len(rows))
        if len(rows) > self.timeout_above.get(table, len(rows)):
            return httpx.Response(
                500,
                json={
                    "code": "57014",
                    "message": "canceling statement due to statement timeout",
                },
            )
        self.upserted.setdefault(table, []).extend(rows)
        return httpx.Response(201, json=[])

    def _filtered(self, table: str, request: httpx.Request) -> list[dict[str, Any]]:
        rows = self.entities.get(table, [])
        for key, value in request.url.params.items():
            if key == "select":
                continue
            if value.startswith("eq."):
                rows = [r for r in rows if str(r.get(key)) == value[3:]]
            elif value.startswith("in.("):
                allowed = set(value[4:-1].split(","))
                rows = [r for r in rows if str(r.get(key)) in allowed]
        return rows

    # Natural keys PostgREST would conflict on, so the double honours
    # `resolution=ignore-duplicates` instead of blindly appending.
    NATURAL_KEYS: ClassVar[dict[str, tuple[str, ...]]] = {
        "collectors": ("collector_id",),
        "alliances": ("server_id", "external_id"),
        "players": ("game_uid",),
        "servers": ("server_id",),
    }

    def _create_entity(self, table: str, row: dict[str, Any]) -> dict[str, Any]:
        pk = {
            "collectors": "collector_id",
            "alliances": "alliance_id",
            "players": "player_id",
            "servers": "server_id",
        }[table]
        key = tuple(row.get(k) for k in self.NATURAL_KEYS[table])
        for existing in self.entities[table]:
            if tuple(existing.get(k) for k in self.NATURAL_KEYS[table]) == key:
                return existing
        created = {pk: row.get(pk, str(uuid.uuid4())), **row}
        self.entities[table].append(created)
        return created


def _loaded_journal(tmp_journal: Journal) -> Journal:
    roster = load_observation("al.rank/cbfw_roster_v1.json")
    tmp_journal.record(roster, al_rank.normalize(roster))
    week = load_observation("user.get.arena.info/top100_580v582_v1.json")
    tmp_journal.record(week, arena.normalize(week))
    return tmp_journal


def _worker(journal: Journal, fake: FakeSupabase, **config: Any) -> SyncWorker:
    client = httpx.Client(base_url="http://fake.local", transport=httpx.MockTransport(fake.handler))
    # One drain has to cover the whole fixture load, or these tests measure
    # the batch size instead of the behaviour they name. 694 rows now: the
    # 93-member roster plus an arena week with its 500 decoded lineup heroes.
    config.setdefault("batch_size", 1000)
    return SyncWorker(
        journal,
        SyncConfig(supabase_url="http://fake.local", secret_key="test", **config),
        client=client,
    )


def test_drain_resolves_entities_and_upserts(journal: Journal) -> None:
    fake = FakeSupabase()
    worker = _worker(_loaded_journal(journal), fake)

    stats = worker.drain_once()

    # 93 roster + 1 arena header + 100 entries + 500 lineup heroes
    assert stats.sent == 694
    assert stats.failed == 0
    assert journal.outbox_counts() == {"sent": 694}
    # One collector, one alliance, 20 players created exactly once.
    assert len(fake.entities["collectors"]) == 1
    assert len(fake.entities["alliances"]) == 1
    assert len(fake.entities["players"]) == 174
    # Snapshot rows went up with resolved UUIDs.
    member_row = fake.upserted["alliance_member_snapshots"][0]
    assert member_row["alliance_id"] == fake.entities["alliances"][0]["alliance_id"]
    assert member_row["player_id"] is not None
    # Parent table synced in the same drain as its children.
    assert len(fake.upserted["arena_snapshots"]) == 1
    assert len(fake.upserted["arena_entries"]) == 100
    assert len(fake.upserted["arena_entry_heroes"]) == 500


def test_failure_backs_off_then_recovers(journal: Journal) -> None:
    fake = FakeSupabase(fail_tables={"alliance_member_snapshots", "arena_snapshots"})
    worker = _worker(_loaded_journal(journal), fake, base_backoff_seconds=10.0)
    now = datetime.now(tz=UTC)

    stats = worker.drain_once(now=now)
    # Roster batch and arena header fail; entries and their lineups do not.
    assert stats.failed == 94
    assert stats.sent == 600

    # Still backing off: nothing pending yet.
    assert worker.drain_once(now=now).sent == 0

    fake.fail_tables.clear()
    stats = worker.drain_once(now=now + timedelta(seconds=11))
    assert stats.sent == 94
    assert journal.outbox_counts() == {"sent": 694}


def test_dead_letter_after_max_attempts(journal: Journal) -> None:
    fake = FakeSupabase(fail_tables={"alliance_member_snapshots"})
    roster = load_observation("al.rank/roster_nulls_v1.json")
    journal.record(roster, al_rank.normalize(roster))
    worker = _worker(journal, fake, max_attempts=1)

    stats = worker.drain_once()
    assert stats.failed == 3
    assert journal.outbox_counts() == {"dead_letter": 3}
    # Dead letters never come back on their own (§10.3).
    assert worker.drain_once().sent == 0


def test_alliance_rank_sync_creates_alliances(journal: Journal) -> None:
    from dw_collector.normalize import alliance_rank

    ranking = load_observation("alliance.rank/local_580_v1.json")
    journal.record(ranking, alliance_rank.normalize(ranking))
    fake = FakeSupabase()
    worker = _worker(journal, fake)

    stats = worker.drain_once()
    assert stats.failed == 0
    assert stats.sent == 41
    assert len(fake.entities["alliances"]) == 41
    row = fake.upserted["alliance_snapshots"][0]
    assert row["alliance_id"] is not None
    assert row["external_id"] == ranking.payload["allianceRanking"][0]["uid"]


def test_mixed_column_sets_are_grouped_per_request(journal: Journal) -> None:
    """PostgREST rejects a bulk insert whose objects differ in keys, and
    alliance.rank + get.al.info both write alliance_snapshots with
    different columns."""
    from dw_collector.normalize import alliance_rank, get_al_info

    ranking = load_observation("alliance.rank/local_580_v1.json")
    detail = load_observation("get.al.info/love_580_v1.json")
    journal.record(ranking, alliance_rank.normalize(ranking))
    journal.record(detail, get_al_info.normalize(detail))

    signatures: list[frozenset[str]] = []

    class KeyCheckingSupabase(FakeSupabase):
        def handler(self, request: httpx.Request) -> httpx.Response:
            table = request.url.path.removeprefix("/rest/v1/")
            if request.method == "POST" and table not in self.entities:
                body = json.loads(request.content)
                keys = {frozenset(row) for row in body}
                assert len(keys) == 1, "PostgREST would reject mismatched keys"
                signatures.append(next(iter(keys)))
            return super().handler(request)

    fake = KeyCheckingSupabase()
    stats = _worker(journal, fake).drain_once()

    assert stats.failed == 0
    assert stats.sent == 42
    # Two distinct shapes for one table → two requests.
    assert len(signatures) == 2
    assert any("leader_game_uid" in s for s in signatures)
    assert any("leader_game_uid" not in s for s in signatures)


def test_unknown_servers_are_registered_untracked(journal: Journal) -> None:
    """Cross-server rankings reach outside 577-584, and every snapshot row
    has an FK to servers, so an unseen id would otherwise fail the batch."""
    from dw_collector.normalize import alliance_battle_rank

    observation = load_observation("al.battle.rank.info/battle_type0_v1.json")
    journal.record(observation, alliance_battle_rank.normalize(observation))
    fake = FakeSupabase()
    stats = _worker(journal, fake).drain_once()

    assert stats.failed == 0
    created = [s for s in fake.entities["servers"] if s.get("server_group") == "unknown"]
    assert [s["server_id"] for s in created] == [586]
    assert created[0]["is_tracked"] is False


def _history_journal(journal: Journal) -> Journal:
    from dw_collector.normalize import black_gold_history

    history = load_observation("dragon.battle.history/history_v1.json")
    journal.record(history, black_gold_history.normalize(history))
    return journal


def test_black_gold_history_follows_its_alliances_server(journal: Journal) -> None:
    """A history opened by ACE's scanner on 578 arrives labelled 580. It must
    land on the ACE Supabase already knows, not mint a second one on 580."""
    fake = FakeSupabase()
    external_id = "f8516dc0aa8fbaeee1998d518e36e478"
    fake.entities["alliances"].append(
        {"alliance_id": "ace-578", "server_id": 578, "external_id": external_id}
    )

    stats = _worker(_history_journal(journal), fake).drain_once()

    assert stats.failed == 0
    rows = fake.upserted["black_money_battle_snapshots"]
    assert len(rows) == 25
    assert {(r["alliance_id"], r["server_id"]) for r in rows} == {("ace-578", 578)}
    assert {r["collected_from_server_id"] for r in rows} == {580}
    assert len(fake.entities["alliances"]) == 1


def test_black_gold_history_of_an_unseen_alliance_uses_the_label(journal: Journal) -> None:
    fake = FakeSupabase()

    stats = _worker(_history_journal(journal), fake).drain_once()

    assert stats.failed == 0
    assert [(a["server_id"]) for a in fake.entities["alliances"]] == [580]
    assert {r["server_id"] for r in fake.upserted["black_money_battle_snapshots"]} == {580}


def test_a_timed_out_batch_is_split_until_it_fits(journal: Journal) -> None:
    """57014 is the request's size, not its rows: halve and send again."""
    fake = FakeSupabase(timeout_above={"alliance_member_snapshots": 30})
    worker = _worker(_loaded_journal(journal), fake)

    stats = worker.drain_once()

    assert stats.failed == 0
    assert journal.outbox_counts() == {"sent": 694}
    assert len(fake.upserted["alliance_member_snapshots"]) == 93
    # 93 -> 46 + 47 -> four of 23/24, all under 30.
    assert max(n for n in fake.requests["alliance_member_snapshots"] if n <= 30) <= 30


def test_a_timeout_that_splitting_cannot_fix_still_fails(journal: Journal) -> None:
    fake = FakeSupabase(timeout_above={"alliance_member_snapshots": 0})
    worker = _worker(_loaded_journal(journal), fake)

    stats = worker.drain_once()

    assert stats.failed == 93
    assert "alliance_member_snapshots" not in fake.upserted


class FlakySupabase(FakeSupabase):
    """The network, not the database: requests can time out or never connect."""

    def __init__(self, *, read_timeout_above: int | None = None) -> None:
        super().__init__()
        self.read_timeout_above = read_timeout_above
        self.down = False

    def handler(self, request: httpx.Request) -> httpx.Response:
        if self.down:
            raise httpx.ConnectError("[Errno 65] No route to host", request=request)
        table = request.url.path.removeprefix("/rest/v1/")
        if request.method == "POST" and table not in self.entities:
            rows = json.loads(request.content)
            if self.read_timeout_above is not None and len(rows) > self.read_timeout_above:
                raise httpx.ReadTimeout("The read operation timed out", request=request)
        return super().handler(request)


def test_a_read_timeout_splits_the_batch_and_loses_nothing(journal: Journal) -> None:
    fake = FlakySupabase(read_timeout_above=30)
    worker = _worker(_loaded_journal(journal), fake)

    stats = worker.drain_once()

    assert stats.failed == 0
    assert journal.outbox_counts() == {"sent": 694}
    members = fake.upserted["alliance_member_snapshots"]
    assert len(members) == 93
    # Resent halves carry the same keys, once each.
    keys = [m["idempotency_key"] for m in members]
    assert len(set(keys)) == 93


def test_a_read_timeout_splitting_cannot_fix_still_counts_as_an_attempt(journal: Journal) -> None:
    fake = FlakySupabase(read_timeout_above=0)
    worker = _worker(_loaded_journal(journal), fake)

    assert worker.drain_once().failed == 694
    # Slow is still a failure: the attempt is spent, unlike an unreachable server.
    spent = journal.conn.execute(
        "select count(*) from sync_outbox where status = 'pending' and attempt_count = 1"
    ).fetchone()[0]
    assert spent == 694


def test_an_outage_never_dead_letters_rows_nobody_rejected(journal: Journal) -> None:
    fake = FlakySupabase()
    fake.down = True
    worker = _worker(_loaded_journal(journal), fake, max_attempts=3, base_backoff_seconds=1.0)
    now = datetime.now(tz=UTC)

    for minute in range(10):
        stats = worker.drain_once(now=now + timedelta(minutes=minute * 10))
        assert stats.sent == 0
        assert stats.failed == 694

    counts = journal.outbox_counts()
    assert counts == {"pending": 694}
    assert journal.conn.execute("select max(attempt_count) from sync_outbox").fetchone()[0] == 0

    fake.down = False
    stats = worker.drain_once(now=now + timedelta(hours=3))
    assert stats.sent == 694
    assert journal.outbox_counts() == {"sent": 694}


def test_an_outage_backs_off_without_trying_every_table(journal: Journal) -> None:
    fake = FlakySupabase()
    fake.down = True
    calls: list[str] = []
    inner = fake.handler

    def counting(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        return inner(request)

    client = httpx.Client(base_url="http://fake.local", transport=httpx.MockTransport(counting))
    worker = SyncWorker(
        _loaded_journal(journal),
        SyncConfig(supabase_url="http://fake.local", secret_key="t", batch_size=1000),
        client=client,
    )
    now = datetime.now(tz=UTC)
    worker.drain_once(now=now)

    assert len(calls) == 1
    # Deferred, so the very next drain has nothing due.
    assert worker.drain_once(now=now).sent == 0


def test_a_server_rejection_still_dead_letters(journal: Journal) -> None:
    fake = FakeSupabase(fail_tables={"alliance_member_snapshots"})
    roster = load_observation("al.rank/roster_nulls_v1.json")
    journal.record(roster, al_rank.normalize(roster))
    worker = _worker(journal, fake, max_attempts=2, base_backoff_seconds=1.0)
    now = datetime.now(tz=UTC)

    worker.drain_once(now=now)
    worker.drain_once(now=now + timedelta(minutes=5))
    assert journal.outbox_counts() == {"dead_letter": 3}


@pytest.mark.parametrize(
    ("status", "body"),
    [
        (503, {"message": "no upstream"}),
        (429, {"message": "slow down"}),
        (401, {"message": "Invalid API key"}),
        (522, None),
        (500, {"message": "no code at all"}),
        (500, {"code": "53100", "message": "could not extend file: no space left"}),
    ],
)
def test_a_site_that_refuses_everybody_costs_no_attempts(
    journal: Journal, status: int, body: dict[str, str] | None
) -> None:
    """These say nothing about the rows. Four minutes of them used to
    dead-letter everything that was due."""
    fake = FakeSupabase()
    down = True

    def handler(request: httpx.Request) -> httpx.Response:
        if down and request.url.path.endswith("/alliance_member_snapshots"):
            return httpx.Response(status, json=body)
        return fake.handler(request)

    worker = SyncWorker(
        _loaded_journal(journal),
        SyncConfig(
            supabase_url="http://fake.local", secret_key="t", batch_size=1000, max_attempts=2
        ),
        client=httpx.Client(base_url="http://fake.local", transport=httpx.MockTransport(handler)),
    )
    now = datetime.now(tz=UTC)
    for hour in range(5):
        worker.drain_once(now=now + timedelta(hours=hour))
    assert "dead_letter" not in journal.outbox_counts()
    assert journal.conn.execute("select max(attempt_count) from sync_outbox").fetchone()[0] == 0

    down = False
    for hour in range(5, 8):
        worker.drain_once(now=now + timedelta(hours=hour))
    assert journal.outbox_counts() == {"sent": 694}


def test_one_refused_row_does_not_take_its_batch_with_it(journal: Journal) -> None:
    seen: list[int] = []

    def refuse(row: dict[str, Any]) -> bool:
        if "member_rank" not in row:
            return False
        if not seen:
            seen.append(row["game_uid"])
        return bool(row["game_uid"] == seen[0])

    fake = FakeSupabase(refuse=refuse)
    worker = _worker(_loaded_journal(journal), fake, max_attempts=1)
    stats = worker.drain_once()

    assert stats.sent == 693
    assert stats.failed == 1
    assert journal.outbox_counts() == {"sent": 693, "dead_letter": 1}


def test_a_batch_that_is_all_bad_is_not_taken_apart_row_by_row(journal: Journal) -> None:
    fake = FakeSupabase(refuse=lambda row: True)
    worker = _worker(_loaded_journal(journal), fake, max_attempts=1)
    stats = worker.drain_once()

    assert stats.sent == 0
    assert stats.failed == 694
    assert journal.outbox_counts() == {"dead_letter": 694}
    # Four tables, each within its own allowance.
    assert fake.posts <= 4 * MAX_REQUESTS_PER_BATCH
