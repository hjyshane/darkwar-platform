"""SQLite edge journal — not a miniature of the cloud schema (§10.2).

Three tables: raw observations, normalized rows, and the sync outbox.
`record()` commits all three in ONE transaction (FR-COL-004): a crash at any
point leaves either the whole observation or nothing. Duplicate replays are
absorbed here by the idempotency_key uniqueness, before sync ever runs.
"""

from __future__ import annotations

import json
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from dw_collector import pipeline, samples
from dw_collector.discovery import fingerprint, payload_shape
from dw_collector.models import NormalizedRow, Observation, json_default
from dw_collector.request_log import with_request

# Reports nothing can decode yet. This journal and its archive hold the only copy.
_ONLY_COPY_TABLE = "battle_report_ingests"
# Rows no screen, function or view reads (0459): written here, never queued for
# the cloud. To upload one again, take it off this list, drop its rule in
# `internal.retention_rules()`, and send the history from the journals.
LOCAL_ONLY_TABLES = frozenset({_ONLY_COPY_TABLE, "activity_facts"})

_SCHEMA = """
create table if not exists raw_observations (
  observation_id text primary key,
  collector_id text not null,
  source_command text not null,
  captured_at text not null,
  collected_from_server_id integer not null,
  payload_json text not null,
  created_at text not null
);

create table if not exists normalized_rows (
  id integer primary key autoincrement,
  observation_id text not null references raw_observations (observation_id),
  target_table text not null,
  idempotency_key text not null unique,
  row_json text not null,
  created_at text not null
);

-- Field set pinned by spec §10.2.
create table if not exists sync_outbox (
  id integer primary key autoincrement,
  event_type text not null,
  entity_key text not null,
  payload_json text not null,
  idempotency_key text not null unique,
  created_at text not null,
  attempt_count integer not null default 0,
  next_attempt_at text not null,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'dead_letter')),
  last_error text
);

create index if not exists sync_outbox_pending_idx
  on sync_outbox (status, next_attempt_at);

-- `desktop.localread.search` folds every world_city_snapshots sighting ever
-- recorded (Task 3b): without this, that query is a full SCAN of
-- normalized_rows plus a TEMP B-TREE sort. `target_table` alone gets SQLite
-- to SEARCH the index instead of scanning even though world_city_snapshots
-- is most of the table (poor selectivity, but still cheaper than a scan);
-- trailing `id` lets `_SELECT`'s `order by n.id` come out of the index
-- already sorted, so SQLite drops the sort step entirely. Costs every
-- `record()` insert one more B-tree page write, always an append at the end
-- of its `target_table` bucket since `id` is autoincrement — cheap per row,
-- paid on the production collector's write path forever for a benefit only
-- the desktop reader uses today.
--
-- THIS IS NOT FREE THE FIRST TIME. `init_db()` runs this `executescript` on
-- every collector process start, and `create index if not exists` still has
-- to build the index the first time it sees an existing journal that
-- predates it. That build is synchronous, and this table grows ~0.92 GB/day
-- (see `prune()`'s docstring) — on an already-large journal, that first
-- start can pause for real time with nothing printed. IT IS NOT A HANG.
create index if not exists normalized_rows_target_table_idx
  on normalized_rows (target_table, id);

-- `pragma foreign_keys=on` makes EVERY delete from raw_observations check
-- normalized_rows for surviving children, and without an index on the
-- foreign key column that check is a full scan of the child table PER
-- DELETED PARENT ROW. Invisible on the write path — inserts add children
-- after their parent — and invisible in tests, whose journals hold dozens
-- of rows; on the production journal it turned prune's second delete
-- (5.9M parents times a 13.5M-row scan each) into a job that would outlive the
-- machine. The same first-build warning as the index above applies, and
-- harder: this one's first build reads all of normalized_rows.
create index if not exists normalized_rows_observation_idx
  on normalized_rows (observation_id);

-- The client's own requests, masked (request_log.mask_request) before they
-- get here. A separate table rather than a direction column on
-- raw_observations: that table is what prune, renormalize, the sync outbox
-- and every desktop projection read, and a request is none of their business.
-- (A capped few do reach the outbox as payload samples since 0392, masked.)
-- `request_id` is the payload's `_id`, which the matching response echoes.
create table if not exists request_observations (
  observation_id text primary key,
  collector_id text not null,
  source_command text not null,
  captured_at text not null,
  collected_from_server_id integer not null,
  request_id integer,
  payload_json text not null,
  created_at text not null
);

create index if not exists request_observations_command_idx
  on request_observations (source_command, captured_at);

-- (command, shape) pairs already queued for the cloud. A request shape is sent
-- once, when first seen here, so the outbox does not grow with traffic.
create table if not exists request_shapes_seen (
  source_command text not null,
  fingerprint text not null,
  primary key (source_command, fingerprint)
);

-- Payload samples already queued for the cloud, per UTC day (samples.py, 0392).
-- The cap is per collector: each journal counts its own.
create table if not exists payload_samples_taken (
  day text not null,
  direction text not null,
  source_command text not null,
  bucket text not null,
  taken integer not null,
  primary key (day, direction, source_command, bucket)
);

-- Which capture files ingest-dir has already read. Re-reading one is safe
-- (idempotency_key hashes the raw payload, so a replay updates rather than
-- duplicates) but it is wasted work, and on a ring buffer of 288 files it
-- would be most of the work.
create table if not exists ingested_captures (
  name text primary key,
  ingested_at text not null,
  events integer not null
);
"""


@dataclass(frozen=True)
class RecordResult:
    raw_inserted: bool
    rows_inserted: int
    rows_duplicate: int


@dataclass(frozen=True)
class PruneReport:
    """What a prune removed, or would remove when only counting.

    `held_back` is the one to watch. It counts observations old enough to go
    that stayed because their rows never reached the cloud, so a number that
    climbs run after run means the outbox has stopped draining — visible here
    before it is visible anywhere else.

    `only_copy` counts the old ones that stay because the cloud never gets
    them (`LOCAL_ONLY_TABLES`). It grows by design.
    """

    delivered_outbox: int
    observations: int
    normalized_rows: int
    held_back: int
    only_copy: int = 0


@dataclass(frozen=True)
class OutboxItem:
    id: int
    event_type: str
    entity_key: str
    payload: NormalizedRow
    idempotency_key: str
    attempt_count: int


def _now_iso() -> str:
    return datetime.now(tz=UTC).isoformat()


#: How long a write waits for another connection's lock before SQLite gives
#: up with "database is locked". Read at connect time, not bound as a default
#: argument, so a test can shorten it for the whole process.
#:
#: The journal has more than one writer by design — ingest-dir writes rows,
#: dw-sync marks them sent, prune-journal deletes — and WAL lets readers past
#: a writer but never a second writer. Python's own default here is FIVE
#: SECONDS, and that is what killed ingest on 2026-11-19: seven minutes behind
#: under a map sweep, with dw-sync draining 1,000-row batches into the same
#: file, one write waited five seconds, raised, and took the process with it
#: for sixteen hours. A minute is far past any transaction those writers hold
#: in normal running, and a lock that outlasts it is the caller's to retry
#: (`is_locked`), not a reason to die.
BUSY_TIMEOUT_SECONDS = 60.0


def is_locked(exc: BaseException) -> bool:
    """True when `exc` is SQLite saying another connection holds the lock.

    That is the one database error that says nothing about the data: the
    same write succeeds once the other writer commits, so the caller should
    retry it, and must not record the work as done. Everything else — a full
    disk, a malformed file, a missing table — is not this, and is not
    retried here.

    The extended code where SQLite set one (SQLITE_BUSY_SNAPSHOT is BUSY
    too); the message where it did not, which is the case for an error a
    test constructs by hand.
    """
    if not isinstance(exc, sqlite3.OperationalError):
        return False
    code = getattr(exc, "sqlite_errorcode", None)
    if isinstance(code, int):
        return code & 0xFF in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED)
    text = str(exc)
    return "database is locked" in text or "database table is locked" in text


class Journal:
    def __init__(
        self,
        path: Path,
        *,
        single_writer_thread: bool = False,
        busy_timeout: float | None = None,
    ) -> None:
        """`single_writer_thread` opts out of sqlite3's own thread check.

        Only dw-capture sets it, and only because its writes all happen on
        SegmentPump's one worker thread — the sniffer never touches the
        journal. The check exists to catch concurrent use, and there is
        none here; what there is, is a connection opened on the thread that
        starts the process and used on the thread that does the work.

        Left off by default so that anything which grows a second writer
        gets the loud error rather than a corrupt database.

        `busy_timeout` is seconds, `BUSY_TIMEOUT_SECONDS` when not given.
        sqlite3's `timeout` IS SQLite's busy timeout (`pragma busy_timeout`
        reads it back in milliseconds), so this is the one place it is set.
        """
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(
            path,
            timeout=BUSY_TIMEOUT_SECONDS if busy_timeout is None else busy_timeout,
            check_same_thread=not single_writer_thread,
        )
        self.conn.execute("pragma journal_mode=wal")
        self.conn.execute("pragma foreign_keys=on")

    def init_db(self) -> None:
        with self.conn:
            self.conn.executescript(_SCHEMA)

    def close(self) -> None:
        self.conn.close()

    def record(self, observation: Observation, rows: list[NormalizedRow]) -> RecordResult:
        """Write raw + normalized + outbox atomically; replays are no-ops."""
        now = _now_iso()
        with self.conn:  # one transaction — commit on success, rollback on any error
            cur = self.conn.execute(
                "insert or ignore into raw_observations values (?, ?, ?, ?, ?, ?, ?)",
                (
                    str(observation.observation_id),
                    str(observation.collector_id),
                    observation.source_command,
                    observation.captured_at.isoformat(),
                    observation.collected_from_server_id,
                    json.dumps(observation.payload, sort_keys=True, default=json_default),
                    now,
                ),
            )
            raw_inserted = cur.rowcount == 1
            inserted = 0
            duplicate = 0
            for row in rows:
                cur = self.conn.execute(
                    "insert or ignore into normalized_rows"
                    " (observation_id, target_table, idempotency_key, row_json, created_at)"
                    " values (?, ?, ?, ?, ?)",
                    (
                        str(observation.observation_id),
                        row.target_table,
                        row.idempotency_key,
                        row.model_dump_json(),
                        now,
                    ),
                )
                if cur.rowcount == 1 and row.target_table in LOCAL_ONLY_TABLES:
                    inserted += 1
                elif cur.rowcount == 1:
                    # `prune` drops normalized_rows by the packet's age and
                    # delivered outbox entries by their own, so an old packet
                    # read again can find its entry still here. It is queued or
                    # already sent: leave it, and do not send it twice. Only
                    # that conflict; anything else is still an error.
                    queued = self.conn.execute(
                        "insert into sync_outbox"
                        " (event_type, entity_key, payload_json, idempotency_key,"
                        "  created_at, next_attempt_at)"
                        " values (?, ?, ?, ?, ?, ?)"
                        " on conflict (idempotency_key) do nothing",
                        (
                            f"snapshot.{row.target_table}",
                            row.idempotency_key,
                            row.model_dump_json(),
                            row.idempotency_key,
                            now,
                            now,
                        ),
                    )
                    if queued.rowcount == 1:
                        inserted += 1
                    else:
                        duplicate += 1
                else:
                    duplicate += 1
            # Only the first sighting: a replay or renormalize of an old
            # observation must not spend today's samples on yesterday's traffic.
            if raw_inserted and samples.wants_sample(rows):
                self._queue_sample(observation)
        return RecordResult(raw_inserted, inserted, duplicate)

    def record_request(self, observation: Observation) -> bool:
        """Store one MASKED client request; False when it was already there.

        The caller masks. This refuses an inbound observation so a response
        can never land in the table the catalog reads requests from.
        """
        if observation.direction != "outbound":
            msg = "record_request takes an outbound observation"
            raise ValueError(msg)
        request_id = observation.payload.get("_id")
        with self.conn:
            cur = self.conn.execute(
                "insert or ignore into request_observations values (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    str(observation.observation_id),
                    str(observation.collector_id),
                    observation.source_command,
                    observation.captured_at.isoformat(),
                    observation.collected_from_server_id,
                    request_id if isinstance(request_id, int) else None,
                    json.dumps(observation.payload, sort_keys=True, default=json_default),
                    _now_iso(),
                ),
            )
            stored = cur.rowcount == 1
            if stored:
                self._queue_request_shape(observation)
                self._queue_sample(observation)
        return stored

    def _queue_request_shape(self, observation: Observation) -> None:
        """First sighting of a (command, shape) goes to the outbox as a
        `command_request_shapes` row. Inside record_request's transaction."""
        shape = payload_shape(observation.payload)
        print_ = fingerprint(shape)
        fresh = self.conn.execute(
            "insert or ignore into request_shapes_seen values (?, ?)",
            (observation.source_command, print_),
        )
        if fresh.rowcount != 1:
            return
        seen_at = observation.captured_at.isoformat()
        row = NormalizedRow(
            target_table="command_request_shapes",
            idempotency_key=f"reqshape:{observation.source_command}:{print_}",
            conflict_target="source_command,fingerprint",
            row={
                "collector_id": str(observation.collector_id),
                "source_command": observation.source_command,
                "fingerprint": print_,
                "sample": shape,
                "first_seen_at": seen_at,
                "last_seen_at": seen_at,
            },
        )
        now = _now_iso()
        self.conn.execute(
            "insert or ignore into sync_outbox"
            " (event_type, entity_key, payload_json, idempotency_key, created_at, next_attempt_at)"
            " values (?, ?, ?, ?, ?, ?)",
            (
                f"snapshot.{row.target_table}",
                row.idempotency_key,
                row.model_dump_json(),
                row.idempotency_key,
                now,
                now,
            ),
        )

    def _queue_sample(self, observation: Observation) -> bool:
        """Queue one payload sample unless policy or today's cap says no.

        Runs inside the caller's transaction. The counter moves only when the
        outbox row is new, so the same payload seen twice spends one slot.
        """
        row = samples.sample_row(observation)
        if row is None:
            return False
        key = (
            observation.captured_at.astimezone(UTC).date().isoformat(),
            observation.direction,
            observation.source_command,
            str(row.row["bucket"]),
        )
        taken = self.conn.execute(
            "select taken from payload_samples_taken"
            " where day = ? and direction = ? and source_command = ? and bucket = ?",
            key,
        ).fetchone()
        if taken is not None and taken[0] >= samples.DAILY_CAP:
            return False
        now = _now_iso()
        cur = self.conn.execute(
            "insert or ignore into sync_outbox"
            " (event_type, entity_key, payload_json, idempotency_key, created_at, next_attempt_at)"
            " values (?, ?, ?, ?, ?, ?)",
            (
                f"snapshot.{row.target_table}",
                row.idempotency_key,
                row.model_dump_json(),
                row.idempotency_key,
                now,
                now,
            ),
        )
        if cur.rowcount != 1:
            return False
        self.conn.execute(
            "insert into payload_samples_taken values (?, ?, ?, ?, 1)"
            " on conflict (day, direction, source_command, bucket)"
            " do update set taken = taken + 1",
            key,
        )
        return True

    def backfill_samples(self, *, since: datetime) -> tuple[int, int]:
        """Queue samples for traffic journaled before sampling existed.

        Same policy and same daily cap as the live path, which shares the
        counter — running this twice, or after the collector has already
        sampled today, adds nothing. Returns (responses, requests) queued.

        A response qualifies when TODAY'S PARSERS make nothing of it but a
        discovery row — the live path's own test (`samples.wants_sample` on
        the parser's output). Having no normalized row attached is not that:
        the same payload journaled under a second observation id keeps its
        rows on the first (insert-or-ignore on the key), and the second looks
        unparsed. A capture replayed through another path does exactly this,
        and taking it at its word would upload a parsed login reply raw. So
        the missing rows only pick candidates, and the parser decides.

        BATCHED, and nothing read is held across a write. The collector and
        dw-sync write this journal while backfill runs; a SELECT cursor left
        open pins a WAL snapshot, and the first write after another process
        commits fails with "database is locked" that no busy timeout resolves.
        Each batch is fetched whole before any of it is written, and each
        sample is its own `begin immediate` transaction.
        """
        # Eligibility is the parsers' output, so they must be registered —
        # an unregistered command would look unknown and every payload of it
        # would qualify.
        import dw_collector.normalize  # noqa: F401

        cutoff = since.isoformat()
        return (
            self._backfill_from("raw_observations", "inbound", cutoff),
            self._backfill_from("request_observations", "outbound", cutoff),
        )

    _BACKFILL_BATCH = 500

    def _backfill_from(self, table: str, direction: str, cutoff: str) -> int:
        # Responses: nothing but a discovery row ATTACHED — necessary, not
        # sufficient (see backfill_samples). Cheap, and it skips the bulk.
        candidates = (
            " and not exists (select 1 from normalized_rows n"
            "   where n.observation_id = t.observation_id"
            "     and n.target_table <> 'schema_observations')"
            if direction == "inbound"
            else ""
        )
        # Walked in rowid order: neither table has an index on captured_at,
        # and a keyset over rowid makes each batch a range read.
        scan = (
            "select t.rowid, t.observation_id, t.source_command, t.captured_at,"
            "       json_extract(t.payload_json, '$.type')"
            f"  from {table} t"
            " where t.rowid > ? and t.captured_at >= ?" + candidates + " order by t.rowid limit ?"
        )
        queued = 0
        # Per (day, command, type): slots already used, and payloads looked at
        # without a sample coming of it (parsed after all, withheld mail,
        # oversize, a repeat). The second bounds the work on a bucket that
        # never yields one.
        used: dict[tuple[str, str, str], int] = {}
        misses: dict[tuple[str, str, str], int] = {}
        last = 0
        while True:
            batch = self.conn.execute(scan, (last, cutoff, self._BACKFILL_BATCH)).fetchall()
            if not batch:
                return queued
            last = batch[-1][0]
            for _, oid, command, captured, kind in batch:
                if samples.excluded(command):
                    continue
                when = datetime.fromisoformat(captured)
                day = when.astimezone(UTC).date().isoformat()
                key = (day, command, "" if kind is None else str(kind))
                if key not in used:
                    used[key] = int(
                        self.conn.execute(
                            "select coalesce(sum(taken), 0) from payload_samples_taken"
                            " where day = ? and direction = ? and source_command = ?"
                            "   and bucket = ?",
                            (day, direction, command, key[2]),
                        ).fetchall()[0][0]
                    )
                if used[key] >= samples.DAILY_CAP or misses.get(key, 0) >= 4 * samples.DAILY_CAP:
                    continue
                found = self.conn.execute(
                    "select collector_id, collected_from_server_id, payload_json"
                    f" from {table} where observation_id = ?",
                    (oid,),
                ).fetchall()
                if not found:
                    continue
                collector_id, server_id, payload_json = found[0]
                observation = Observation(
                    observation_id=oid,
                    collector_id=collector_id,
                    source_command=command,
                    captured_at=when,
                    collected_from_server_id=server_id,
                    payload=json.loads(payload_json),
                    direction="inbound" if direction == "inbound" else "outbound",
                )
                if direction == "inbound" and not self._parses_to_nothing(observation):
                    misses[key] = misses.get(key, 0) + 1
                    continue
                if self._queue_sample_alone(observation):
                    queued += 1
                    used[key] += 1
                else:
                    misses[key] = misses.get(key, 0) + 1

    def _parses_to_nothing(self, observation: Observation) -> bool:
        """The live path's test, rerun: only a discovery row comes of it.

        A parser that now rejects the payload is not "nothing" — the live path
        never journals what its parser raises on, so this payload was parsed
        once, by something; leave it home.
        """
        try:
            rows = pipeline.observe(with_request(self.conn, observation))
        except (ValueError, TypeError, KeyError):
            return False
        return samples.wants_sample(rows)

    def _queue_sample_alone(self, observation: Observation) -> bool:
        """`_queue_sample` in a transaction of its own, write lock first, so
        the counter it reads cannot be from before another writer's commit."""
        self.conn.execute("begin immediate")
        try:
            queued = self._queue_sample(observation)
        except BaseException:
            self.conn.rollback()
            raise
        self.conn.commit()
        return queued

    #: Rows somebody is watching for, sent ahead of the rest of the queue.
    #:
    #: A position is read while somebody is panning the map and deciding
    #: where to march; a roster row is read tomorrow. Both are FIFO among
    #: themselves, so nothing is starved — this only decides which of two
    #: rows that are BOTH waiting goes first.
    #:
    #: It matters exactly when the queue is long. A steady state drains in
    #: one batch and the order is irrelevant; after an outage there were
    #: 288,471 rows waiting, and a sweep's positions sat behind every one of
    #: them. That is the case this exists for.
    EXPEDITED = ("snapshot.world_city_snapshots", "snapshot.season_building_snapshots")

    def pending_outbox(self, now: datetime | None = None, limit: int = 100) -> list[OutboxItem]:
        cutoff = (now or datetime.now(tz=UTC)).isoformat()
        cur = self.conn.execute(
            "select id, event_type, entity_key, payload_json, idempotency_key, attempt_count"
            " from sync_outbox"
            " where status = 'pending' and next_attempt_at <= ?"
            # `id` second, so each class stays in the order it was written.
            " order by case when event_type in (?, ?) then 0 else 1 end, id"
            " limit ?",
            (cutoff, *self.EXPEDITED, limit),
        )
        return [
            OutboxItem(
                id=r[0],
                event_type=r[1],
                entity_key=r[2],
                payload=NormalizedRow.model_validate_json(r[3]),
                idempotency_key=r[4],
                attempt_count=r[5],
            )
            for r in cur.fetchall()
        ]

    def mark_sent(self, ids: list[int]) -> None:
        with self.conn:
            self.conn.executemany(
                "update sync_outbox set status = 'sent', last_error = null where id = ?",
                [(i,) for i in ids],
            )

    def mark_failed(
        self,
        ids: list[int],
        error: str,
        *,
        max_attempts: int,
        base_backoff: float,
        max_backoff: float,
        now: datetime | None = None,
    ) -> None:
        """Exponential backoff; permanent failures move to dead_letter (§10.3)."""
        current = now or datetime.now(tz=UTC)
        with self.conn:
            for item_id in ids:
                row = self.conn.execute(
                    "select attempt_count from sync_outbox where id = ?", (item_id,)
                ).fetchone()
                if row is None:
                    continue
                attempts = int(row[0]) + 1
                if attempts >= max_attempts:
                    self.conn.execute(
                        "update sync_outbox set attempt_count = ?, status = 'dead_letter',"
                        " last_error = ? where id = ?",
                        (attempts, error, item_id),
                    )
                else:
                    delay = min(max_backoff, base_backoff * (2 ** (attempts - 1)))
                    self.conn.execute(
                        "update sync_outbox set attempt_count = ?, next_attempt_at = ?,"
                        " last_error = ? where id = ?",
                        (
                            attempts,
                            (current + timedelta(seconds=delay)).isoformat(),
                            error,
                            item_id,
                        ),
                    )

    def defer(
        self, ids: list[int], error: str, *, delay: float, now: datetime | None = None
    ) -> None:
        """Retry later WITHOUT spending an attempt.

        For failures that say nothing about the rows - the network is down, the
        server was never reached - so an outage longer than the backoff
        schedule cannot dead-letter rows nobody rejected.
        """
        current = now or datetime.now(tz=UTC)
        retry_at = (current + timedelta(seconds=delay)).isoformat()
        with self.conn:
            for item_id in ids:
                self.conn.execute(
                    "update sync_outbox set next_attempt_at = ?, last_error = ? where id = ?",
                    (retry_at, error, item_id),
                )

    def command_counts(self) -> list[tuple[str, int]]:
        """Observations per command, most frequent first."""
        cur = self.conn.execute(
            "select source_command, count(*) from raw_observations"
            " group by source_command order by count(*) desc, source_command"
        )
        return [(str(r[0]), int(r[1])) for r in cur.fetchall()]

    def ingested_captures(self) -> set[str]:
        """Capture file names already read by ingest-dir."""
        cur = self.conn.execute("select name from ingested_captures")
        return {str(row[0]) for row in cur.fetchall()}

    def mark_capture_ingested(self, name: str, events: int) -> None:
        with self.conn:
            self.conn.execute(
                "insert or replace into ingested_captures (name, ingested_at, events)"
                " values (?, ?, ?)",
                (name, _now_iso(), events),
            )

    def watermark(self) -> int:
        """Insert position to compare later arrivals against.

        A wall clock cannot answer this on Windows. `datetime.now()` there
        resolves to about 15.6ms, and six consecutive calls on the collector
        box return the same value — so "written after I tapped" compared on
        created_at silently means "written at least a tick after I tapped".
        rowid is exact, monotonic, and needs no clock at all.
        """
        cur = self.conn.execute("select coalesce(max(rowid), 0) from raw_observations")
        return int(cur.fetchone()[0])

    def commands_after(self, mark: int, since: datetime | None = None) -> set[str]:
        """Commands journalled after `mark` — the UI worker's proof that a
        tap opened the screen it meant to.

        `mark` is a rowid, not a clock: a wall clock cannot separate two rows
        written in the same 15.6ms Windows tick. It answers "written after I
        tapped".

        `since` answers a different question, and BOTH are needed once capture
        is not instantaneous. The dumpcap ring closes a file every 60s and the
        reader follows, so a packet the game sent a minute BEFORE the tap is
        written to the journal a minute AFTER it — and satisfies a rowid-only
        test. That is not theoretical: a board sweep reported eight alliances
        verified and had actually opened two, because each step was credited
        with the previous step's late-arriving response.

        So `since` filters on `captured_at`, which is when the packet was on
        the wire. A response captured before the tap cannot be the tap's.
        Left optional because a replay sets captured_at from its fixture,
        where wire time means nothing and rowid is the only honest ordering.
        """
        if since is None:
            cur = self.conn.execute(
                "select distinct source_command from raw_observations where rowid > ?",
                (mark,),
            )
        else:
            cur = self.conn.execute(
                "select distinct source_command from raw_observations "
                "where rowid > ? and captured_at >= ?",
                (mark, since.isoformat()),
            )
        return {str(r[0]) for r in cur.fetchall()}

    def payloads_after(
        self, mark: int, command: str, since: datetime | None = None
    ) -> list[tuple[datetime, str]]:
        """Like `commands_after`, but the payloads and in arrival order.

        `commands_after` answers "did this land"; this answers "and what did
        it say". The sweep needs the second: a pan proves nothing by
        existing, since the game reports a viewport at every zoom and returns
        no tiles at all at `viewLvl` 2. Where the camera ended up and at what
        zoom are both in the response.

        BOTH CLOCKS, for the same reason `commands_after` needs both. Capture
        is not instantaneous, so a pan the game sent before the swipe reaches
        the journal after it and satisfies a rowid-only test. Crediting a
        swipe with the previous swipe's late response is precisely how a
        measurement of "how far did that move" comes out wrong — and it is
        already on record here, as the board sweep that reported eight
        alliances verified having opened two.
        """
        if since is None:
            cur = self.conn.execute(
                "select captured_at, payload_json from raw_observations"
                " where rowid > ? and source_command = ? order by rowid",
                (mark, command),
            )
        else:
            cur = self.conn.execute(
                "select captured_at, payload_json from raw_observations"
                " where rowid > ? and source_command = ? and captured_at >= ?"
                " order by rowid",
                (mark, command, since.isoformat()),
            )
        return [(datetime.fromisoformat(str(r[0])), str(r[1])) for r in cur.fetchall()]

    def raw_payloads(self, command: str) -> list[tuple[datetime, str]]:
        """(observation time, payload JSON) for one command, oldest first.

        captured_at, not created_at: the question this serves is "what did
        our clock say when the data was observed", which for a replayed pcap
        is the packet's timestamp and not when the scan happened to run.
        """
        cur = self.conn.execute(
            "select captured_at, payload_json from raw_observations"
            " where source_command = ? order by captured_at",
            (command,),
        )
        return [(datetime.fromisoformat(str(r[0])), str(r[1])) for r in cur.fetchall()]

    def table_counts(self) -> list[tuple[str, int]]:
        """Normalized rows per target table, most frequent first."""
        cur = self.conn.execute(
            "select target_table, count(*) from normalized_rows"
            " group by target_table order by count(*) desc, target_table"
        )
        return [(str(r[0]), int(r[1])) for r in cur.fetchall()]

    def retry_outbox(self, *, dead_letters: bool = False, already_sent: bool = False) -> int:
        """Make the sync worker look at rows again; returns rows affected.

        Three real needs, none of which loses anything: clearing the backoff
        on pending rows so a recovered stack drains now, retrying dead letters
        after fixing what killed them (§10.3), and resending rows the journal
        already sent — which is what a `supabase db reset` requires, since the
        cloud forgot but the journal did not. The cloud-side unique key makes
        a redundant resend a no-op.
        """
        statuses = ["pending"]
        if dead_letters:
            statuses.append("dead_letter")
        if already_sent:
            statuses.append("sent")
        placeholders = ",".join("?" for _ in statuses)
        with self.conn:
            cur = self.conn.execute(
                "update sync_outbox set status = 'pending', attempt_count = 0,"
                f" next_attempt_at = ?, last_error = null where status in ({placeholders})",
                (_now_iso(), *statuses),
            )
        return int(cur.rowcount)

    def outbox_counts(self) -> dict[str, int]:
        cur = self.conn.execute("select status, count(*) from sync_outbox group by status")
        return dict(cur.fetchall())

    def outbox_detail(
        self, *, counts: dict[str, int] | None = None, top: int = 8
    ) -> dict[str, Any]:
        """What is waiting to be sent, for the dashboard's upload-queue panel.

        Counts by status, the age of the oldest row still pending, which kinds of row make
        up the queue and why the dead letters died. The queries here read only the pending
        or dead-letter slice through the `(status, next_attempt_at)` index. The counts are
        the exception: `outbox_counts` walks that whole index, sent rows included, so a
        caller that repeats passes its own (`OutboxTally`).
        """
        if counts is None:
            counts = self.outbox_counts()
        oldest = self.conn.execute(
            "select min(created_at) from sync_outbox where status = 'pending'"
        ).fetchone()[0]
        pending_by_event = self.conn.execute(
            "select event_type, count(*) from sync_outbox where status = 'pending'"
            " group by event_type order by 2 desc limit ?",
            (top,),
        ).fetchall()
        dead_by_error = self.conn.execute(
            "select substr(coalesce(last_error, '?'), 1, 80), count(*) from sync_outbox"
            " where status = 'dead_letter' group by 1 order by 2 desc limit ?",
            (top,),
        ).fetchall()
        return {
            "sent": counts.get("sent", 0),
            "oldest_pending_at": oldest,
            "pending_by_event": {str(k): int(v) for k, v in pending_by_event},
            "dead_by_error": {str(k): int(v) for k, v in dead_by_error},
        }

    def prune(self, *, older_than: datetime, confirm: bool = False) -> PruneReport:
        """Drop journal history the collector can no longer act on.

        Nothing shrinks this file today and it grows 0.92 GB a day, measured
        over 4.5 days. That is not urgent — 164 GB of disk is about half a
        year — but "not urgent" and "nobody is doing it" are different things,
        and the second one does not fix itself.

        WHAT AGE MEANS HERE. The raw payload's only remaining job once its
        rows are in Supabase is letting a FIXED parser be re-run over old
        traffic — `renormalize` reads this table, and that is how the 0025 and
        0029 parsers were applied to history. So the retention window is the
        answer to "how long might I take to notice a parser is wrong", and it
        is measured on `captured_at`, the wire clock, not on when the row
        happened to be written.

        WHAT IT REFUSES. An observation whose rows are still pending or dead
        lettered stays, however old it is. Deleting it would strand outbox
        entries whose source no longer exists — data that never reached the
        cloud and now cannot be rebuilt. Those come back in `held_back` rather
        than being silently skipped, because a number that keeps growing is
        how you find out the outbox has stopped draining.

        An undecoded battle report stays too, in `only_copy`: it is not in the
        cloud, so this would delete the only one. `archive-journal` moves them.

        COUNTS BY DEFAULT, deletes on `confirm`, which is the same shape
        0070's `retention_report()` chose for the cloud side. Seeing the
        number first has already changed the plan once.

        `delete` does not shrink the file — SQLite keeps the pages on a free
        list. `freelist_count` was 3 before the first manual prune, which is
        why VACUUM alone had reclaimed nothing. Vacuuming is the caller's
        call because it rewrites the whole file and wants the writers stopped.
        """
        cutoff = older_than.isoformat()
        # MATERIALIZED, NOT INLINED. The first shape of this function wove
        # `not in (subquery)` into every count and delete, and on a 47 GB
        # journal (7.8M observations, 13.5M rows) the planner re-ran the
        # subquery often enough that thirteen hours of CPU moved the WAL by
        # nothing — it had to be killed, and being one transaction, the kill
        # took the whole night's work with it. Temp tables pin the plan: the
        # held-back set is built once off the outbox's status index, the old
        # observations are classified in ONE pass over raw_observations, and
        # everything after probes those two small sets.
        #
        # Old, and still carrying work that never reached the cloud.
        self.conn.execute("drop table if exists temp._prune_held")
        self.conn.execute(
            """
            create temp table _prune_held as
              select distinct n.observation_id
                from sync_outbox o
                join normalized_rows n on n.idempotency_key = o.idempotency_key
               where o.status in ('pending', 'dead_letter')
            """
        )
        self.conn.execute("create unique index _prune_held_idx on _prune_held (observation_id)")
        self.conn.execute("drop table if exists temp._prune_old")
        self.conn.execute(
            """
            create temp table _prune_old as
              select observation_id,
                     case when observation_id in (select observation_id from _prune_held)
                          then 'undelivered'
                          when observation_id in (select observation_id from normalized_rows
                                                   where target_table = ?)
                          then 'only copy'
                          else 'no' end as held
                from raw_observations
               where captured_at < ?
            """,
            (_ONLY_COPY_TABLE, cutoff),
        )
        self.conn.execute("create index _prune_old_held_idx on _prune_old (held)")
        held = dict(self.conn.execute("select held, count(*) from _prune_old group by held"))
        doomed_sql = "select observation_id from _prune_old where held = 'no'"
        observations = self.conn.execute(f"select count(*) from ({doomed_sql})").fetchone()[0]
        rows = self.conn.execute(
            f"select count(*) from normalized_rows where observation_id in ({doomed_sql})"
        ).fetchone()[0]
        # Delivered queue entries, whether or not their observation is old
        # enough to go: the row is in Supabase, and this table is a queue
        # rather than a record. `retry-outbox --already-sent` loses its
        # shortcut for these, and `renormalize` rebuilds them from the raw
        # payload — which is why the raw payload is the thing kept longest.
        #
        # On its OWN clock. `created_at` here is when the row was written,
        # not when the packet was captured; on a live collector they differ
        # by seconds, and the right question for a delivered queue entry is
        # how long a resend might still be wanted rather than how old the
        # traffic was.
        delivered = self.conn.execute(
            "select count(*) from sync_outbox where status = 'sent' and created_at < ?",
            (cutoff,),
        ).fetchone()[0]

        report = PruneReport(
            delivered_outbox=delivered,
            observations=observations,
            normalized_rows=rows,
            held_back=held.get("undelivered", 0),
            only_copy=held.get("only copy", 0),
        )

        # Connection-scoped, so on the CLI they die with the process — but
        # the desktop sidecar prunes on a connection that lives for days, and
        # a parked seven-million-row temp table is not a reasonable souvenir.
        def _cleanup() -> None:
            self.conn.execute("drop table if exists temp._prune_old")
            self.conn.execute("drop table if exists temp._prune_held")

        if not confirm:
            _cleanup()
            return report

        # ONE TRANSACTION PER TABLE, not one for the lot. The doomed set is
        # frozen in the temp table, so the three deletes cannot disagree about
        # membership — and a prune interrupted after the first commit has
        # still pruned that table, instead of rolling thirteen hours back to
        # zero the way the single-transaction version did. The order is the
        # only constraint: normalized_rows first, it has the foreign key into
        # the table the next statement empties, and an interruption between
        # the two leaves raw observations without rows — which `renormalize`
        # rebuilds, unlike the reverse, which would strand rows whose source
        # is gone.
        with self.conn:
            self.conn.execute(f"delete from normalized_rows where observation_id in ({doomed_sql})")
        with self.conn:
            self.conn.execute(
                f"delete from raw_observations where observation_id in ({doomed_sql})"
            )
        with self.conn:
            self.conn.execute(
                "delete from sync_outbox where status = 'sent' and created_at < ?",
                (cutoff,),
            )
        # Requests have no outbox and nothing hangs off them, so age alone
        # decides; they are the catalog's evidence, kept as long as responses.
        with self.conn:
            self.conn.execute("delete from request_observations where captured_at < ?", (cutoff,))
        _cleanup()
        return report

    def vacuum(self) -> None:
        """Give the freed pages back to the filesystem.

        Separate from `prune` because it rewrites the entire database, wants
        the writers stopped, and took 45 seconds on a 5 GB journal. Runs
        outside a transaction; SQLite refuses it inside one.
        """
        self.conn.execute("vacuum")


# One statement, so the four numbers describe the same instant.
_TALLY_SQL = (
    "select (select count(*) from sync_outbox where id > :top),"
    " (select coalesce(max(id), 0) from sync_outbox),"
    " (select count(*) from sync_outbox where status = 'pending'),"
    " (select count(*) from sync_outbox where status = 'dead_letter')"
)


class OutboxTally:
    """`Journal.outbox_counts` for a caller that asks every few seconds.

    Counting by status walks the whole index, and nearly all of it is rows
    already sent: with 6.2 million of them one count read 295 MB, and the
    heartbeat did two per beat. This counts everything once, then adds only
    the rows written since (ids only grow) and looks up the few not sent yet.

    `sent` is what is left over, so a retry or a requeue is always right.
    Rows that `archive-journal` deletes meanwhile stay in it: it is the number
    sent, not the number still stored, and the admin panel's rate is the
    difference between two beats, which a deletion must not turn negative.
    """

    def __init__(self, journal: Journal) -> None:
        self._journal = journal
        self._total = 0
        self._top: int | None = None

    def counts(self) -> dict[str, int]:
        if self._top is None:
            self._start()
        added, newest, pending, dead = self._read()
        if newest < (self._top or 0):
            # The newest rows are gone, so this is not the journal we counted.
            self._start()
            added, newest, pending, dead = self._read()
        self._total += added
        self._top = newest
        found = {"pending": pending, "dead_letter": dead, "sent": self._total - pending - dead}
        return {status: count for status, count in found.items() if count}

    def _start(self) -> None:
        # Without a condition on `id`, SQLite counts through an index. `id > 0`
        # reads the table itself, payloads and all: 47 seconds against 6 on a cold cache.
        self._total, self._top = self._journal.conn.execute(
            "select count(*), coalesce(max(id), 0) from sync_outbox"
        ).fetchone()

    def _read(self) -> tuple[int, int, int, int]:
        row = self._journal.conn.execute(_TALLY_SQL, {"top": self._top}).fetchone()
        return row[0], row[1], row[2], row[3]
