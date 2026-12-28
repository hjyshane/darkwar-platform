"""dw-collector CLI: init-db, replay, sync, extract-fixture, scan-capture."""

from __future__ import annotations

import json
import os
import sqlite3
import time
import uuid
from collections.abc import Callable, Collection
from datetime import UTC, datetime, timedelta
from functools import partial
from pathlib import Path
from typing import Annotated, Any

import httpx
import typer
from pydantic import ValidationError

from dw_collector import disk_space, pipeline, registry
from dw_collector import normalize as _normalize  # noqa: F401  (registers normalizers)
from dw_collector.envfile import load_env_file
from dw_collector.ingest import ServerFollower, _ingest_capture, _ready_captures
from dw_collector.models import Observation
from dw_collector.protocol.pcapng import (
    GAME_PORTS,
    GamePorts,
    PcapError,
    StreamTable,
    prune_idle_streams,
    restore_streams,
    snapshot_streams,
)
from dw_collector.request_log import with_request
from dw_collector.storage.archive import archive_journal
from dw_collector.storage.capture_archive import MIN_KEEP_HOURS, archive_captures
from dw_collector.storage.journal import Journal, is_locked
from dw_collector.storage.table_backup import backup_tables, prune_backups
from dw_collector.sync.worker import DrainStats, SyncConfig, SyncWorker

app = typer.Typer(no_args_is_help=True)

# Each server listens on 8100 + its id. Left out, a reader takes every game
# port, so several BlueStacks instances on several servers in one capture all
# decode; given, it narrows to that one server's.
_PORT_OPTION = typer.Option(
    "--port",
    help="one server's game port (8100 + server id); default every game port, 8600-8899, "
    "but the ignored servers'",
)


def _game_ports(port: int | None) -> GamePorts:
    return GAME_PORTS if port is None else port


@app.callback()
def _bootstrap() -> None:
    """Load .env before a command resolves its options.

    Runs for every subcommand, so `SUPABASE_URL` and friends work from a
    file instead of only from the shell.
    """
    load_env_file()


_DB_OPTION = typer.Option("--db", help="SQLite path (default: $DW_SQLITE_PATH)")


def _db_path(db: Path | None) -> Path:
    path = db or Path(os.environ.get("DW_SQLITE_PATH", "./data/collector.db"))
    return path


def _open_journal(db: Path | None) -> Journal:
    journal = Journal(_db_path(db))
    journal.init_db()
    return journal


@app.command("init-db")
def init_db(db: Annotated[Path | None, _DB_OPTION] = None) -> None:
    """Create (or migrate) the local edge journal."""
    path = _db_path(db)
    _open_journal(db).close()
    typer.echo(f"journal ready at {path}")


@app.command()
def replay(
    fixture: Annotated[Path, typer.Option(exists=True, dir_okay=False)],
    db: Annotated[Path | None, _DB_OPTION] = None,
) -> None:
    """Feed one decoded fixture through the pipeline (S7).

    Writes raw + normalized + outbox in a single SQLite transaction
    (FR-COL-004). Replaying the same fixture is a no-op.
    """
    try:
        observation = Observation.model_validate(json.loads(fixture.read_text(encoding="utf-8")))
    except (json.JSONDecodeError, ValidationError) as exc:
        typer.echo(f"fixture is not a valid Observation: {exc}", err=True)
        raise typer.Exit(code=1) from exc

    try:
        rows = pipeline.process(observation)
    except pipeline.UnknownCommandError as exc:
        # FR-COL-003/008: unknown commands are discovery input, not crashes.
        typer.echo(
            f"no normalizer for {exc.command!r}"
            f" (known: {sorted(registry.known_commands())}); nothing recorded",
            err=True,
        )
        raise typer.Exit(code=1) from exc
    except ValidationError as exc:
        typer.echo(f"payload rejected by {observation.source_command} normalizer: {exc}", err=True)
        raise typer.Exit(code=1) from exc

    journal = _open_journal(db)
    try:
        result = journal.record(observation, rows)
    finally:
        journal.close()
    typer.echo(
        f"recorded raw={'new' if result.raw_inserted else 'duplicate'}"
        f" rows={result.rows_inserted} duplicates={result.rows_duplicate}"
    )


@app.command()
def renormalize(
    source: Annotated[Path, typer.Option(exists=True, dir_okay=False)],
    db: Annotated[Path | None, _DB_OPTION] = None,
) -> None:
    """Rebuild a journal's normalized rows from its raw observations.

    A journal holds what the parsers made of an observation ON THE DAY IT
    ARRIVED. Parsers improve — weekly donation only became a column in 0029,
    arena lineups only got decoded in 0025 — and until now nothing brought an
    old journal forward. A real one captured before both carried 135
    contribution rows and no lineups at all; the same raw observations
    through today's parsers give 1,615 and 3,998.

    That the raw payloads are kept and idempotency keys hash them rather than
    the normalized row (§11.2) is what makes this safe: the same observation
    reprocessed keeps its keys, so replaying into Supabase updates rather
    than duplicating. This command is the thing that design was for, and it
    was missing.

    Writes to a SEPARATE journal, never in place. The source is somebody's
    real capture history and a bug in a parser must not be able to eat it.
    """
    reader = sqlite3.connect(f"file:{source}?mode=ro", uri=True)
    journal = _open_journal(db)
    processed = unknown = rejected = 0
    known = set(registry.known_commands())
    try:
        rows_iter = reader.execute(
            "select observation_id, collector_id, source_command, captured_at,"
            " collected_from_server_id, payload_json from raw_observations"
        )
        for observation_id, collector_id, command, captured_at, server_id, payload in rows_iter:
            if command not in known:
                # Not a failure. Most of a capture is commands nobody has
                # written a parser for, and they stay in the raw table as
                # discovery input (FR-COL-003/008).
                unknown += 1
                continue
            try:
                observation = Observation(
                    observation_id=observation_id,
                    collector_id=collector_id,
                    source_command=command,
                    captured_at=captured_at,
                    collected_from_server_id=server_id,
                    payload=json.loads(payload),
                )
                # Paired from the SOURCE journal, where the requests are.
                observation = with_request(reader, observation)
                rows = pipeline.process(observation)
            except (json.JSONDecodeError, ValidationError, pipeline.UnknownCommandError):
                # One unparseable observation must not stop the other 1,983.
                rejected += 1
                continue
            journal.record(observation, rows)
            processed += 1
    finally:
        reader.close()
        journal.close()
    typer.echo(f"renormalized={processed} no-parser={unknown} rejected={rejected}")


@app.command()
def backfill(
    command: Annotated[str, typer.Option(help="only replay observations from this command")],
    db: Annotated[Path | None, _DB_OPTION] = None,
    table: Annotated[
        str | None,
        typer.Option(
            help="keep only rows for this table; everything else the replay found is discarded"
        ),
    ] = None,
    limit: Annotated[int | None, typer.Option(help="stop after this many observations")] = None,
) -> None:
    """Replay ONE command's observations through today's parsers, in place.

    For when a parser learns to emit a row it did not emit before and the
    history is already journalled. `world.get.new` gained a coverage row in
    0148; three weeks of pans were sitting in the journal with everything
    that row needs, so the map did not have to be swept again to know where
    it had already been looked at.

    WHY THIS AND NOT `renormalize`. That command rebuilds a WHOLE journal
    into a new one, which is right when a parser's output has changed and the
    old output must not be trusted. Here nothing existing changed — a table
    was added — and the live journal is 29 GB. Copying it to add one row per
    pan is not proportionate, and the copy would immediately be stale against
    a journal that is still being written.

    IN PLACE IS SAFE HERE, and only here, because `Journal.record` inserts or
    ignores on the idempotency key: rows that already exist are untouched, so
    the only possible effect is rows that did not exist appearing. That in
    turn depends on keys hashing the RAW payload rather than the normalized
    row (§11.2) — a parser version bump does not move them, which is what
    `test_key_survives_a_parser_version_bump` pins. If that ever stops being
    true this command starts duplicating history instead of completing it.

    Scoped to one command deliberately. "Replay everything in place" is a
    much larger promise and would need the separate-journal treatment.

    `--table` EXISTS BECAUSE THE FIRST RUN WITHOUT IT WAS A SURPRISE. A
    hundred `world.get.new` observations were expected to add a hundred
    coverage rows; they added 6,475. The oldest pans in the journal predate
    migration 0137, so they had never had city rows written at all, and the
    replay produced those too. That data is real and recovering it is
    legitimate — but it is a different decision from filling in coverage, an
    order of magnitude more rows, and it lands on a micro instance through
    the outbox. Naming the table keeps a backfill to the thing it was run
    for; recovering the rest stays available and deliberate.
    """
    journal = _open_journal(db)
    seen = written = rejected = 0
    try:
        if command not in set(registry.known_commands()):
            typer.echo(f"no parser registered for {command!r}", err=True)
            raise typer.Exit(code=1)
        sql = (
            "select observation_id, collector_id, source_command, captured_at,"
            " collected_from_server_id, payload_json from raw_observations"
            " where source_command = ? order by captured_at"
        )
        params: tuple[object, ...] = (command,)
        if limit is not None:
            sql += " limit ?"
            params = (command, limit)
        # The journal's own connection: this reads and writes the live file,
        # which is the point — see the docstring for why that is safe.
        for (
            observation_id,
            collector_id,
            cmd,
            captured_at,
            server_id,
            payload,
        ) in journal.conn.execute(sql, params).fetchall():
            seen += 1
            try:
                observation = Observation(
                    observation_id=observation_id,
                    collector_id=collector_id,
                    source_command=cmd,
                    captured_at=captured_at,
                    collected_from_server_id=server_id,
                    payload=json.loads(payload),
                )
                observation = with_request(journal.conn, observation)
                rows = pipeline.process(observation)
            except (json.JSONDecodeError, ValidationError, pipeline.UnknownCommandError):
                # One unreadable payload must not stop the rest, same as
                # renormalize.
                rejected += 1
                continue
            if table is not None:
                rows = [row for row in rows if row.target_table == table]
            written += journal.record(observation, rows).rows_inserted
    finally:
        journal.close()
    typer.echo(
        f"backfill command={command} table={table or 'all'}"
        f" observations={seen} new-rows={written} rejected={rejected}"
    )


@app.command("unnamed-heroes")
def unnamed_heroes(
    url: Annotated[str | None, typer.Option(envvar="SUPABASE_URL")] = None,
    secret_key: Annotated[str | None, typer.Option(envvar="SUPABASE_SECRET_KEY")] = None,
) -> None:
    """Hero ids seen in a lineup that the catalogue does not name.

    HERO NAMES ARE NOT ON THE WIRE. The server sends a localisation key
    (`"name": "483491"`) and the client resolves it from the APK, so somebody
    types every hero name into the admin page by hand. A hero the game adds is
    therefore invisible until a person notices the id and names it, and the
    only signal that one exists is a number appearing in an arena lineup.

    This is that signal, asked for on purpose. It was worked out twice by hand
    before it was written down, and both times the hand version got it wrong
    the same way: paging a sample of a 536,391-row table without an ORDER BY
    and reading "two distinct ids" off twenty thousand arbitrary rows. Asking
    the database for the ids it does NOT have is one request and cannot be
    fooled that way.

    Reads Supabase, not the journal, because the catalogue only exists there —
    so this answers after sync has run, not the moment a scan finishes.
    """
    if not url or not secret_key:
        typer.echo("SUPABASE_URL and SUPABASE_SECRET_KEY are required", err=True)
        raise typer.Exit(code=2)

    headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
    with httpx.Client(base_url=url.rstrip("/"), headers=headers, timeout=60.0) as client:
        known = client.get("/rest/v1/heroes", params={"select": "hero_id", "limit": 500})
        known.raise_for_status()
        ids = sorted(row["hero_id"] for row in known.json())
        if not ids:
            typer.echo("the hero catalogue is empty; nothing to compare against", err=True)
            raise typer.Exit(code=1)

        seen = client.get(
            "/rest/v1/arena_entry_heroes",
            params={
                "select": "hero_id,captured_at,star,hero_level",
                "hero_id": f"not.in.({','.join(str(i) for i in ids)})",
                # An ORDER BY the filter can descend. Ordering by hero_id
                # instead returned nothing at all against the same filter,
                # which is the shape of a statement timeout rather than an
                # empty answer — and it looked like good news.
                "order": "captured_at.desc",
                "limit": "1000",
            },
        )
        seen.raise_for_status()
        rows = seen.json()

    typer.echo(f"{len(ids)} heroes catalogued")
    if not rows:
        typer.echo("every hero id seen in a lineup is already named")
        return

    found: dict[int, dict[str, object]] = {}
    for row in rows:
        entry = found.setdefault(row["hero_id"], {"rows": 0, "newest": "", "star": 0, "level": 0})
        entry["rows"] = int(entry["rows"]) + 1  # type: ignore[call-overload]
        entry["newest"] = max(str(entry["newest"]), str(row.get("captured_at") or ""))
        entry["star"] = max(int(entry["star"]), int(row.get("star") or 0))  # type: ignore[call-overload]
        entry["level"] = max(int(entry["level"]), int(row.get("hero_level") or 0))  # type: ignore[call-overload]

    typer.echo(f"{len(found)} id(s) seen in a lineup and NOT in the catalogue:")
    for hero_id, entry in sorted(found.items()):
        typer.echo(
            f"  {hero_id:>6}  {entry['rows']:>4} rows  "
            f"newest {str(entry['newest'])[:16]}  "
            f"max star {entry['star']}  max level {entry['level']}"
        )
    typer.echo("")
    typer.echo("Add them on the admin page's Heroes tab; the name has to be typed.")


@app.command()
def sync(
    db: Annotated[Path | None, _DB_OPTION] = None,
    url: Annotated[str | None, typer.Option(envvar="SUPABASE_URL")] = None,
    secret_key: Annotated[str | None, typer.Option(envvar="SUPABASE_SECRET_KEY")] = None,
    batch_size: Annotated[
        int, typer.Option(envvar="DW_SYNC_BATCH_SIZE", help="rows per drain, across all tables")
    ] = SyncConfig.batch_size,
    until_empty: Annotated[
        bool, typer.Option(help="keep draining until nothing is pending or a drain sends nothing")
    ] = False,
) -> None:
    """Drain the outbox to Supabase once (S8).

    Once, by default: this is the operator's command, and a single drain is
    what you want when checking that credentials and the journal path are
    right. `--until-empty` is the other job — clearing a backlog without
    running the command three thousand times, which is what 288,471 pending
    rows at 100 per invocation actually asks for.
    """
    if not url or not secret_key:
        typer.echo("SUPABASE_URL and SUPABASE_SECRET_KEY are required", err=True)
        raise typer.Exit(code=1)
    path = _db_path(db)
    journal = _open_journal(db)
    total = DrainStats()
    try:
        worker = SyncWorker(
            journal, SyncConfig(supabase_url=url, secret_key=secret_key, batch_size=batch_size)
        )
        while True:
            stats = worker.drain_once()
            total.sent += stats.sent
            total.failed += stats.failed
            # `sent == 0` ends the loop as well as an empty outbox. Rows that
            # failed are rescheduled with a backoff, so they stay pending and
            # come back as the same batch — spinning on them would retry
            # faster than the backoff asks and never terminate.
            if not until_empty or stats.sent == 0:
                break
        counts = journal.outbox_counts()
    finally:
        journal.close()
    # The journal path is in the output because syncing the wrong one — a
    # fresh, empty journal in whichever checkout you happened to be in —
    # otherwise looks exactly like having nothing to send.
    typer.echo(f"journal={path}")
    typer.echo(f"sent={total.sent} failed={total.failed} outbox={counts}")


@app.command("prune-journal")
def prune_journal(
    db: Annotated[Path | None, _DB_OPTION] = None,
    keep_days: Annotated[
        int, typer.Option(help="keep observations captured within this many days")
    ] = 30,
    confirm: Annotated[bool, typer.Option(help="actually delete; otherwise only counts")] = False,
    vacuum: Annotated[
        bool, typer.Option(help="rewrite the file afterwards to give the pages back")
    ] = False,
) -> None:
    """Drop journal history the collector can no longer act on.

    Nothing else shrinks this file and it grows 0.92 GB a day. A first manual
    pass reclaimed 1.58 GB, which is under two days of growth — the point of
    having a command is that it can be run again without anybody rediscovering
    which tables are safe.

    Thirty days by default because the raw payload's remaining job is letting
    a fixed parser be re-run over old traffic, and a month is a plausible time
    to notice a parser is wrong. Shorten it if the disk gets tight; the cost
    is how far back a correction can reach, not how much of the dashboard
    works.

    Counts by default. `--confirm` deletes, `--vacuum` gives the space back —
    they are separate because deleting is quick and safe to do while the
    collector runs, and vacuuming rewrites the whole file and wants the
    writers stopped:

        schtasks /end /tn DarkWar-Ingest
        schtasks /end /tn DarkWar-Sync
        uv run --no-sync dw-collector prune-journal --db C:\\DW_data\\live.db --confirm --vacuum
    """
    cutoff = datetime.now(tz=UTC) - timedelta(days=keep_days)
    path = _db_path(db)
    journal = _open_journal(db)
    try:
        report = journal.prune(older_than=cutoff, confirm=confirm)
        if confirm and vacuum:
            journal.vacuum()
        counts = journal.outbox_counts()
    finally:
        journal.close()

    typer.echo(f"journal={path}")
    typer.echo(f"cutoff={cutoff.isoformat()} (keep {keep_days}d)")
    verb = "removed" if confirm else "would remove"
    typer.echo(f"{verb}: {report.observations} observations, {report.normalized_rows} rows")
    typer.echo(f"{verb}: {report.delivered_outbox} delivered outbox entries")
    if report.held_back:
        # Old enough to go, kept because their rows never reached Supabase.
        # Deleting them would strand outbox entries whose source is gone.
        typer.echo(
            f"held back: {report.held_back} observations still have undelivered rows"
            " — run sync before pruning again"
        )
    if report.only_copy:
        typer.echo(
            f"kept: {report.only_copy} observations hold a battle report that is stored"
            " nowhere else — archive-journal moves them"
        )
    typer.echo(f"outbox={counts}")
    if not confirm:
        typer.echo("nothing was deleted; pass --confirm")
    elif not vacuum:
        # The manual pass learned this the hard way: freelist_count was 3, so
        # vacuuming without deleting first had reclaimed nothing, and deleting
        # without vacuuming afterwards reclaims nothing either.
        typer.echo("the file is the same size until --vacuum; the pages are on the free list")


@app.command("archive-journal")
def archive_journal_command(
    archive_dir: Annotated[
        Path, typer.Option(help="existing directory on another drive; one file per capture day")
    ],
    db: Annotated[Path | None, _DB_OPTION] = None,
    keep_days: Annotated[
        int, typer.Option(min=1, help="keep observations captured within this many days")
    ] = 14,
    max_minutes: Annotated[
        float, typer.Option(help="stop after this long; the next run carries on")
    ] = 60,
) -> None:
    """Move old journal history to another drive, day by day.

    Copies, reads the copy back, then deletes, in short batches, so it runs
    beside the collector. The journal file does not shrink; the freed pages are
    reused, so run daily it stops growing. Exits 1 without deleting anything
    when the drive is missing or the copy does not match.
    """
    cutoff = datetime.now(tz=UTC) - timedelta(days=keep_days)
    path = _db_path(db)
    typer.echo(f"journal={path} archive={archive_dir} cutoff={cutoff.isoformat()}")
    try:
        report = archive_journal(path, archive_dir, older_than=cutoff, max_seconds=max_minutes * 60)
    except (OSError, RuntimeError, sqlite3.Error) as exc:
        # Batches already moved are safe in both places' terms: each was
        # copied before it was deleted. The next run starts where this ended.
        typer.echo(f"FAILED: {type(exc).__name__}: {exc}", err=True)
        raise typer.Exit(1) from exc
    typer.echo(
        f"moved: {report.observations} observations, {report.normalized_rows} rows,"
        f" {report.requests} requests, to {len(report.days)} day files"
    )
    typer.echo(f"removed: {report.delivered_outbox} delivered outbox entries")
    if report.held_back:
        typer.echo(f"held back: {report.held_back} observations still have undelivered rows")
    typer.echo("finished" if report.finished else "stopped at --max-minutes; more is left")


@app.command("archive-captures")
def archive_captures_command(
    directory: Annotated[Path, typer.Option("--dir", exists=True, file_okay=False)],
    archive_dir: Annotated[Path, typer.Option(help="existing directory on another drive")],
    db: Annotated[Path | None, _DB_OPTION] = None,
    keep_hours: Annotated[
        float, typer.Option(help="keep a day this long after it ended (at least 24)")
    ] = MIN_KEEP_HOURS,
    max_minutes: Annotated[
        float, typer.Option(help="start no further day after this long; the next run carries on")
    ] = 60,
) -> None:
    """Move raw captures that were read to another drive, one zip per UTC day.

    Zips, reads the zip back, then deletes, so it runs beside the collector. A
    file the journal has no record of reading stays. Exits 1 without deleting
    the day in hand when the drive is missing or the copy does not match.
    """
    path = _db_path(db)
    typer.echo(f"captures={directory} archive={archive_dir} journal={path}")
    try:
        report = archive_captures(
            path, directory, archive_dir, keep_hours=keep_hours, max_seconds=max_minutes * 60
        )
    except (OSError, RuntimeError, sqlite3.Error) as exc:
        typer.echo(f"FAILED: {type(exc).__name__}: {exc}", err=True)
        raise typer.Exit(1) from exc
    typer.echo(
        f"moved: {report.files} captures, {report.bytes / 1024**2:.0f} MB,"
        f" to {len(report.zips)} zip(s)"
    )
    if report.unread:
        typer.echo(f"kept: {report.unread} old captures that were never read")
    typer.echo("finished" if report.finished else "stopped at --max-minutes; more is left")


@app.command("backup-tables")
def backup_tables_command(
    target_dir: Annotated[Path, typer.Option(help="existing directory on another drive")],
    url: Annotated[str | None, typer.Option(envvar="SUPABASE_URL")] = None,
    secret_key: Annotated[str | None, typer.Option(envvar="SUPABASE_SECRET_KEY")] = None,
) -> None:
    """Copy what people typed in (roles, ranks, guides, settings) to another drive.

    One zip a day, read back. No sign-in keys, join codes, webhook addresses or
    messages. Exits 1 when anything is missing. Earlier backups stay until
    `prune-backups`.
    """
    if not url or not secret_key:
        typer.echo("SUPABASE_URL and SUPABASE_SECRET_KEY are required", err=True)
        raise typer.Exit(code=2)
    headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
    try:
        with httpx.Client(base_url=url.rstrip("/"), headers=headers, timeout=60.0) as client:
            report = backup_tables(client, target_dir)
    except (OSError, RuntimeError, ValueError, httpx.HTTPError) as exc:
        typer.echo(f"FAILED: {type(exc).__name__}: {exc}", err=True)
        raise typer.Exit(1) from exc
    typer.echo(
        f"saved {report.path}: {len(report.tables)} tables, {sum(report.tables.values())} rows,"
        f" {report.path.stat().st_size / 1024**2:.1f} MB"
    )


@app.command("prune-backups")
def prune_backups_command(
    target_dir: Annotated[Path, typer.Option(exists=True, file_okay=False)],
    keep: Annotated[int, typer.Option(min=1, help="how many backups stay")] = 8,
) -> None:
    """Delete all but the newest backups. Run it once the newest has been restored."""
    for name in prune_backups(target_dir, keep):
        typer.echo(f"removed {name}")


@app.command("journal-summary")
def journal_summary(db: Annotated[Path | None, _DB_OPTION] = None) -> None:
    """What the local journal holds: commands, target tables, outbox state."""
    path = _db_path(db)
    journal = _open_journal(db)
    try:
        commands = journal.command_counts()
        tables = journal.table_counts()
        outbox = journal.outbox_counts()
    finally:
        journal.close()

    typer.echo(f"journal={path}")
    typer.echo(f"outbox={outbox}")
    typer.echo(f"\nobservations by command ({len(commands)} distinct):")
    for command, count in commands:
        typer.echo(f"  {count:6d}  {command}")
    typer.echo("\nnormalized rows by table:")
    for table, count in tables:
        typer.echo(f"  {count:6d}  {table}")


@app.command("command-catalog")
def command_catalog(
    db: Annotated[Path | None, _DB_OPTION] = None,
    as_json: Annotated[bool, typer.Option("--json", help="Machine-readable output.")] = False,
    routines: Annotated[
        list[Path] | None,
        typer.Option("--routines", help="Directory of UI routines (repeatable)."),
    ] = None,
) -> None:
    """Every command seen, with request/response counts, parser, tables,
    screens that expect it and the capture-sweep verdict. Read-only."""
    from dw_collector import catalog

    journal = _open_journal(db)
    try:
        entries = catalog.build_catalog(
            journal.conn, routine_dirs=routines or catalog.routine_dirs_from_env()
        )
    finally:
        journal.close()
    if as_json:
        typer.echo(json.dumps(catalog.catalog_json(entries), ensure_ascii=False, indent=2))
        return
    typer.echo(f"{'resp':>7} {'req':>6} {'pair':>6}  parser  {'verdict':<10} command")
    for item in entries:
        typer.echo(
            f"{item.responses:7d} {item.requests:6d} {item.paired:6d}  "
            f"{'yes' if item.parser else '-':<6}  {item.verdict_status or '-':<10} {item.command}"
        )


@app.command("clock-skew")
def clock_skew(db: Annotated[Path | None, _DB_OPTION] = None) -> None:
    """Compare the game server's clock against ours, per observation.

    The collector timestamps everything from the local clock, so a machine
    whose clock drifts silently mislabels when data was seen. This makes
    that measurable instead of assumed: every `push.utc.time` the capture
    already journals carries the server's own wall clock.
    """
    from dw_collector.clock import SOURCE_COMMAND, server_time

    journal = _open_journal(db)
    try:
        samples = journal.raw_payloads(SOURCE_COMMAND)
    finally:
        journal.close()

    if not samples:
        typer.echo(
            f"no {SOURCE_COMMAND} observations yet — it arrives on login,"
            " so capture a game start to get one"
        )
        return

    typer.echo(f"{len(samples)} sample(s)  (server minus local; positive = server ahead)")
    skews = []
    for observed_at, payload_json in samples:
        payload = json.loads(payload_json)
        server = server_time(payload)
        if server is None:
            typer.echo(f"  {observed_at.isoformat()}  unreadable: {payload}")
            continue
        delta = (server - observed_at).total_seconds()
        skews.append(delta)
        typer.echo(
            f"  observed {observed_at.isoformat()}  server {server.isoformat()}  skew {delta:+.1f}s"
        )
    if skews:
        typer.echo(f"\nmedian skew {sorted(skews)[len(skews) // 2]:+.1f}s")


@app.command("retry-outbox")
def retry_outbox(
    db: Annotated[Path | None, _DB_OPTION] = None,
    dead_letters: Annotated[
        bool, typer.Option(help="also retry rows that gave up (§10.3)")
    ] = False,
    already_sent: Annotated[
        bool, typer.Option(help="also resend rows already sent, e.g. after supabase db reset")
    ] = False,
) -> None:
    """Queue rows for another sync attempt. Nothing is deleted or rewritten."""
    journal = _open_journal(db)
    try:
        affected = journal.retry_outbox(dead_letters=dead_letters, already_sent=already_sent)
        counts = journal.outbox_counts()
    finally:
        journal.close()
    typer.echo(f"queued={affected} outbox={counts}")


@app.command("sample-backfill")
def sample_backfill(
    db: Annotated[Path | None, _DB_OPTION] = None,
    days: Annotated[
        int, typer.Option(min=1, max=30, help="how far back; the cloud keeps 30 days (0392)")
    ] = 30,
) -> None:
    """Queue payload samples for traffic journaled before sampling (0392).

    Same rules and daily cap as live capture (samples.py); a second run adds
    nothing. The running dw-sync sends them, or run `sync` after.
    """
    since = datetime.now(tz=UTC) - timedelta(days=days)
    journal = _open_journal(db)
    try:
        responses, requests = journal.backfill_samples(since=since)
    finally:
        journal.close()
    typer.echo(f"queued responses={responses} requests={requests} since={since.date()}")


@app.command("extract-fixture")
def extract_fixture(
    pcap: Annotated[Path, typer.Option(exists=True, dir_okay=False)],
    command: Annotated[str, typer.Option()],
    out: Annotated[Path, typer.Option()],
    captured_at: Annotated[
        str | None,
        typer.Option(help="ISO timestamp; defaults to the packet's own capture time"),
    ] = None,
    collected_from_server: Annotated[int, typer.Option()] = 580,
    index: Annotated[int, typer.Option(help="nth matching inbound event")] = 0,
) -> None:
    """Decode one inbound response from a pcap into a SANITIZED fixture.

    Refuses commands without a registered sanitizer — unsanitized captures
    never become committable files. The pcap itself stays outside the repo;
    record its sha256 in protocol-fixtures/manifests/.
    """
    import hashlib
    import uuid
    from datetime import datetime

    from dw_collector.protocol.pcapng import iter_extension_events
    from dw_collector.sanitize import SANITIZERS

    sanitizer = SANITIZERS.get(command)
    if sanitizer is None:
        typer.echo(f"no sanitizer registered for {command!r}; refusing to write", err=True)
        raise typer.Exit(code=1)

    when: datetime | None = None
    if captured_at is not None:
        when = datetime.fromisoformat(captured_at)
        if when.tzinfo is None:
            typer.echo("--captured-at must include a timezone offset", err=True)
            raise typer.Exit(code=1)

    matches = [
        event
        for event in iter_extension_events(pcap)
        if event.direction == "inbound" and event.command == command
    ]
    if index >= len(matches):
        typer.echo(
            f"found {len(matches)} inbound {command!r} events; index {index} out of range", err=True
        )
        raise typer.Exit(code=1)

    when = when or matches[index].captured_at
    if when is None:
        typer.echo("the packet carries no timestamp; pass --captured-at", err=True)
        raise typer.Exit(code=1)

    pcap_sha = hashlib.sha256(pcap.read_bytes()).hexdigest()
    observation = Observation(
        observation_id=uuid.uuid5(uuid.NAMESPACE_URL, f"dw-fixture:{pcap_sha}:{command}:{index}"),
        collector_id=uuid.UUID("00000000-0000-4000-8000-00000000c777"),
        source_command=command,
        captured_at=when,
        collected_from_server_id=collected_from_server,
        payload=sanitizer(dict(matches[index].payload)),
    )
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(observation.model_dump_json(indent=2) + "\n", encoding="utf-8")
    typer.echo(f"wrote {out}  (source pcap sha256 {pcap_sha[:16]}…)")


@app.command("scan-capture")
def scan_capture(
    pcap: Annotated[Path, typer.Option(exists=True, dir_okay=False)],
    db: Annotated[Path | None, _DB_OPTION] = None,
    collected_from_server: Annotated[int, typer.Option()] = 580,
    port: Annotated[int | None, _PORT_OPTION] = None,
    discover_only: Annotated[
        bool, typer.Option(help="record unknown-command shapes but ingest nothing")
    ] = False,
) -> None:
    """Ingest every inbound response in a capture through the pipeline.

    Known commands become snapshot rows; unknown ones become
    schema_observations shape records (FR-COL-008) so the next parser has
    somewhere to start. Malformed payloads are counted, not fatal
    (FR-COL-003).
    """
    collector_id = uuid.UUID(
        os.environ.get("DW_COLLECTOR_ID", "00000000-0000-4000-8000-00000000c777")
    )
    # The packet's own timestamp, not the scan's. captured_at is meant to say
    # when the data was OBSERVED, and that was when the capture engine
    # recorded the packet — possibly days ago. Stamping "now" also made the
    # idempotency key depend on the scan date, so re-scanning one pcap on two
    # days produced two copies of the same history.
    fallback = datetime.now(tz=UTC)

    journal = _open_journal(db)
    try:
        result = _ingest_capture(
            journal,
            pcap,
            collector_id=collector_id,
            collected_from_server=collected_from_server,
            port=_game_ports(port),
            discover_only=discover_only,
            fallback=fallback,
        )
    finally:
        journal.close()

    typer.echo(
        f"ingested={result.ingested} discovered={result.discovered}"
        f" rejected={result.rejected} commands={len(result.commands)}"
    )


@app.command("survey")
def survey(
    out: Annotated[Path, typer.Option("--out", help="report file (markdown), outside the repo")],
    journal: Annotated[
        list[Path] | None,
        typer.Option("--journal", exists=True, dir_okay=False, help="journal to read; repeatable"),
    ] = None,
    pcap: Annotated[
        list[Path] | None,
        typer.Option("--pcap", exists=True, help="capture file or directory; repeatable"),
    ] = None,
    alliance_id: Annotated[
        str | None,
        typer.Option(help="judge leads against this alliance's roster (default: most-read)"),
    ] = None,
    samples_dir: Annotated[
        Path | None,
        typer.Option(help="also write the newest raw payloads per unparsed source here"),
    ] = None,
    samples_per_source: Annotated[int, typer.Option()] = 3,
    max_per_source: Annotated[
        int, typer.Option(help="decode at most this many payloads per source")
    ] = 2000,
    port: Annotated[int | None, _PORT_OPTION] = None,
) -> None:
    """Find what already-captured data could backfill, per member. Read only.

    Reads journals (opened read-only, never migrated) and captures (decoded,
    never ingested), and ranks every command and mail type without a parser
    by how many of our members' uids it carries. See survey.py.
    """
    from dw_collector.survey import (
        Survey,
        capture_files,
        iter_capture,
        iter_journal,
        render_report,
        write_samples,
    )

    journals = journal or []
    captures = capture_files(pcap or [])
    if not journals and not captures:
        raise typer.BadParameter("give at least one --journal or --pcap")

    found = Survey(
        max_per_source=max_per_source,
        samples_per_source=samples_per_source if samples_dir is not None else 0,
    )
    for path in journals:
        typer.echo(f"reading {path} ...")
        for command, captured_at, payload_json in iter_journal(path):
            found.add(command, captured_at, payload_json)
    for path in captures:
        typer.echo(f"decoding {path.name} ...")
        try:
            for command, captured_at, payload_json in iter_capture(path, _game_ports(port)):
                found.add(command, captured_at, payload_json)
        except PcapError as exc:
            typer.echo(f"{path.name}  skipped: {exc}", err=True)

    inputs = [str(p) for p in journals] + [p.name for p in captures]
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(render_report(found, inputs=inputs, alliance_id=alliance_id), encoding="utf-8")
    typer.echo(f"scanned={found.scanned} sources={len(found.sources)} report={out}")
    if samples_dir is not None:
        typer.echo(f"samples={write_samples(found, samples_dir)} in {samples_dir}")


@app.command("battle-report")
def battle_report(
    journal: Annotated[
        Path, typer.Option("--journal", exists=True, dir_okay=False, help="journal to read")
    ],
    start: Annotated[str, typer.Option("--from", help="UTC start, e.g. 2026-10-10T14:00:00")],
    end: Annotated[str, typer.Option("--to", help="UTC end, e.g. 2026-10-10T16:10:00")],
    out: Annotated[Path, typer.Option("--out", help="report file (markdown), outside the repo")],
    label: Annotated[str, typer.Option(help="title, e.g. 'Server Clash 10-10'")] = "",
    csv_out: Annotated[Path | None, typer.Option("--csv", help="per-fighter table")] = None,
    top: Annotated[int, typer.Option()] = 20,
) -> None:
    """Who hit whom in a time window: per fighter, per alliance. Read only.

    Works for any event that fights on the map -- clashes, Frankie, Black Gold,
    season events -- because a monster round differs from a PvP round only in
    having no player uid. See battle_report.py for what damage means.
    """
    from dw_collector.battle_report import build_report, render, write_csv

    report = build_report(journal, start, end)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(render(report, label=label, top=top), encoding="utf-8")
    if csv_out is not None:
        write_csv(report, csv_out)
    typer.echo(
        f"reports={report.reports_seen} rounds={report.rounds}"
        f" fighters={len(report.entities)} report={out}"
    )


def _discard_capture(pcap: Path, *, wanted: bool) -> None:
    """Unlink an ingested capture, tolerating whoever got there first.

    An unlink that fails is reported and NOT retried: the file's name is
    already in the done set, so every later poll skips it either way, and
    the failure mode is a stray file rather than a stalled loop.
    """
    if not wanted:
        return
    try:
        pcap.unlink()
    except OSError as exc:
        typer.echo(f"{pcap.name}  kept: {exc}", err=True)


#: A capture is kept at least this long however the flag is set: a day is what
#: the ring is meant to hold, and what a repair re-reads from.
_MIN_KEEP_HOURS = 24.0
#: How often the directory is swept and the disk looked at.
_UPKEEP_SECONDS = 3600.0


def _drop_old_captures(directory: Path, done: Collection[str], keep_hours: float) -> int:
    """Delete `cap_*.pcapng` that were read and are older than `keep_hours`.

    dumpcap's ring only removes files of its own run, so every restart leaves
    the previous run's behind for good. A file not in `done` is kept however
    old it is: it holds data nobody has read.
    """
    oldest = time.time() - max(keep_hours, _MIN_KEEP_HOURS) * 3600
    dropped = 0
    for path in directory.glob("cap_*.pcapng"):
        if path.name not in done:
            continue
        try:
            if path.stat().st_mtime >= oldest:
                continue
            path.unlink()
        except FileNotFoundError:
            continue  # dumpcap's own ring got there first
        except OSError as exc:
            typer.echo(f"{path.name}  kept: {exc}", err=True)
            continue
        dropped += 1
    return dropped


def _warn_low_disk(directory: Path) -> None:
    low = disk_space.low(directory)
    if low:
        free = low["free_bytes"] / 1024**3
        typer.echo(f"LOW DISK {free:.1f} GB free under {directory}", err=True)


@app.command("ingest-dir")
def ingest_dir(
    directory: Annotated[Path, typer.Option("--dir", exists=True, file_okay=False)],
    db: Annotated[Path | None, _DB_OPTION] = None,
    collected_from_server: Annotated[int, typer.Option()] = 580,
    port: Annotated[int | None, _PORT_OPTION] = None,
    min_age_seconds: Annotated[
        float, typer.Option(help="skip files touched more recently than this")
    ] = 30.0,
    interval_seconds: Annotated[
        float, typer.Option(help="0 runs once and exits; otherwise poll forever")
    ] = 0.0,
    delete_ingested: Annotated[
        bool,
        typer.Option(
            "--delete-ingested",
            help="unlink a capture file once its events are journalled",
        ),
    ] = False,
    follow_login_server: Annotated[
        bool,
        typer.Option(
            "--follow-login-server",
            help="label each TCP connection with the server its own `init` login "
            "named, so several accounts in one file each get theirs; "
            "--collected-from-server is only the start.",
        ),
    ] = False,
    drop_after_hours: Annotated[
        float,
        typer.Option(
            "--drop-after-hours",
            help="while polling, delete cap_*.pcapng already read and older than this "
            "(at least 24); 0 keeps every file",
        ),
    ] = 0.0,
) -> None:
    """Ingest pcapng files a capture engine leaves in a directory.

    The point is dumpcap rather than dw-capture as the packet source. Live
    capture keeps one reassembler for the life of the process, so a stream
    that wedges stays wedged and the collector goes quiet while still
    looking healthy. Reading files used to give every file a fresh
    reassembler to bound that failure to one file — and lost every response
    that dumpcap's 15-second rotation cut in two, since neither half decodes
    alone (2026-11-24: four consecutive files read apart gave 74 frames,
    read as one stream 165). Reassembly now carries across files, and the
    wedge is bounded instead by the reassembler's gap timeout on the packet
    clock and by dropping streams quiet for `STREAM_IDLE_SECONDS`. An
    unreadable file still resets everything: its bytes are gone, so what
    the table holds for them is garbage.

    Files already read are recorded in the journal, so restarting does not
    re-read the ring.

    A journal another process has locked (dw-sync, prune-journal) is waited
    out on the same file, logged as LOCKED, and never marked done over; see
    `_until_unlocked`. Any other database error exits non-zero with the file
    unmarked, for the scheduled task to restart.

    `--delete-ingested` exists because the ring assumption failed in
    practice: dumpcap's `-b files:` cap only deletes what DUMPCAP wrote in
    THIS run, so restarts leave the previous run's files behind forever, and
    the live directory reached 69,000 files. Every one of them was stat'd on
    every poll, which is where a third of a core went. The journal is the
    record; a capture file that is in it has no second job, and it carries
    the session signature besides.
    """
    collector_id = uuid.UUID(
        os.environ.get("DW_COLLECTOR_ID", "00000000-0000-4000-8000-00000000c777")
    )
    journal = _open_journal(db)
    try:
        # Read ONCE, then maintained in memory. This poll loop is the only
        # writer of ingested_captures for its directory, so re-fetching the
        # whole table every tick only ever re-read what this process itself
        # had just written — at 130,000 names, that query and the set built
        # from it were most of the loop's idle cost.
        done = _until_unlocked("journal", journal.ingested_captures)
        follower = ServerFollower(collected_from_server) if follow_login_server else None
        # One reassembly table for the run: a frame the rotation cut in two
        # completes in the next file. Pruned after every file, cleared when
        # a file could not be read (see the docstring).
        streams: StreamTable = {}

        def ingest_one(pcap: Path) -> None:
            # Every write in here is safe to repeat, which is what lets a
            # locked journal retry the whole file rather than skip it: the
            # observation ids are the file name plus the event's position,
            # the inserts are `or ignore`, and the mark comes last. The
            # reassembly table is the one thing a re-read would NOT repeat —
            # it has consumed the file's segments and would see only
            # retransmissions — so it goes back to where it was first.
            before = snapshot_streams(streams)
            try:
                _ingest_one(pcap)
            except BaseException:
                restore_streams(streams, before)
                raise

        def _ingest_one(pcap: Path) -> None:
            fallback = datetime.now(tz=UTC)
            try:
                result = _ingest_capture(
                    journal,
                    pcap,
                    collector_id=collector_id,
                    collected_from_server=collected_from_server,
                    port=_game_ports(port),
                    discover_only=False,
                    fallback=fallback,
                    follower=follower,
                    streams=streams,
                )
            except (sqlite3.Error, MemoryError):
                raise
            except Exception as exc:
                # One unreadable file must not stop the loop — a
                # collector that stops on the first bad capture is the
                # failure this command exists to escape. Marked done
                # rather than retried: a truncated file never becomes
                # valid, and retrying it every poll would lose
                # everything after it instead of just that window.
                #
                # NOT sqlite3 errors: those are raised above and must stay
                # there. A locked journal says nothing about the file, and
                # marking the file done over it is how a capture is lost for
                # good — see `_until_unlocked`.
                streams.clear()
                journal.mark_capture_ingested(pcap.name, 0)
                done.add(pcap.name)
                _discard_capture(pcap, wanted=delete_ingested)
                typer.echo(f"{pcap.name}  UNREADABLE {exc}", err=True)
                return
            journal.mark_capture_ingested(pcap.name, result.events)
            done.add(pcap.name)
            prune_idle_streams(streams)
            # Only after the mark is committed: a deleted-but-unmarked
            # file would be data lost, a marked-but-undeleted one is just
            # a file the next poll skips.
            _discard_capture(pcap, wanted=delete_ingested)
            typer.echo(
                f"{pcap.name}  ingested={result.ingested} discovered={result.discovered}"
                f" rejected={result.rejected} commands={len(result.commands)}"
            )

        upkeep_at = time.monotonic()
        while True:
            pending = [p for p in _ready_captures(directory, min_age_seconds) if p.name not in done]
            for pcap in pending:
                # In order, and not past a locked one: the next file waits
                # until this one is in, so the journal never has a hole
                # behind the point the loop has reached.
                _until_unlocked(pcap.name, partial(ingest_one, pcap))
            if interval_seconds <= 0:
                typer.echo(f"done: {len(pending)} file(s)")
                return
            if time.monotonic() >= upkeep_at:
                upkeep_at = time.monotonic() + _UPKEEP_SECONDS
                _warn_low_disk(directory)
                if drop_after_hours > 0:
                    dropped = _drop_old_captures(directory, done, drop_after_hours)
                    if dropped:
                        typer.echo(f"dropped {dropped} capture(s) already read")
            time.sleep(interval_seconds)
    finally:
        journal.close()


#: Wait between attempts at a journal write that found the database locked,
#: on top of the busy timeout every attempt has already spent waiting inside
#: SQLite. Doubles to the cap and stays there.
_LOCKED_RETRY_FIRST_SECONDS = 1.0
_LOCKED_RETRY_MAX_SECONDS = 30.0


def _until_unlocked[T](label: str, attempt: Callable[[], T]) -> T:
    """Run `attempt` until it gets past a locked journal; anything else raises.

    WHY RETRY RATHER THAN EXIT. On 2026-11-19 one `database is locked` came
    out of `Journal.record`, out of this loop, and out of the process, and
    the scheduled task never brought it back: ingest was down for sixteen
    hours while dumpcap's 24-hour ring kept rotating underneath it. The other
    writer was dw-sync draining 1,000-row batches, and a lock clears when its
    holder commits. Exiting turns seconds of contention into an outage as
    long as whatever is supposed to restart the process takes to notice.

    WHY UNBOUNDED. A lock that never clears is a stuck writer, and a
    restarted ingest would meet the same lock. Waiting here at least says so,
    every attempt, in the log the console tails.

    WHY ONLY LOCKS. A full disk or a malformed journal is not cured by
    waiting, and the file being read is not at fault either way — so the
    process exits non-zero, the file stays unmarked and on disk, and the
    next start reads it again. Never marked done over a database error.
    """
    tries = 0
    while True:
        try:
            return attempt()
        except sqlite3.OperationalError as exc:
            if not is_locked(exc):
                raise
            tries += 1
            delay = min(_LOCKED_RETRY_MAX_SECONDS, _LOCKED_RETRY_FIRST_SECONDS * 2 ** (tries - 1))
            typer.echo(
                f"{label}  LOCKED {exc} (attempt {tries}); not marked, retrying in {delay:g}s",
                err=True,
            )
            time.sleep(delay)


@app.command("game-names")
def game_names(
    bundles: Annotated[
        Path,
        typer.Option(
            "--bundles",
            envvar="DW_GAMEDATA_DIR",
            exists=True,
            file_okay=False,
            help="the AssetBundles folder copied off the device",
        ),
    ],
    language: Annotated[str, typer.Option(help="localisation folder name")] = "English",
    dry_run: Annotated[bool, typer.Option("--dry-run", help="print, write nothing")] = False,
    url: Annotated[str | None, typer.Option(envvar="SUPABASE_URL")] = None,
    secret_key: Annotated[str | None, typer.Option(envvar="SUPABASE_SECRET_KEY")] = None,
) -> None:
    """Name every event from the game client's own tables (0208).

    The server sends events as numbers; the client names them from its
    datatables. This reads those (docs/runbooks/game-data.md) and fills
    event_names. A name an officer typed is never overwritten. Needs the
    `gamedata` extra.
    """
    from dw_collector.gamedata import event_names, read_dir, upload

    names = event_names(read_dir(bundles), language)
    typer.echo(f"{len(names)} named events in the client's tables ({language})")
    if dry_run:
        for activity_id, event in sorted(names.items(), key=lambda item: int(item[0])):
            typer.echo(f"{activity_id:>10}  {event.category:<5}  {event.name}")
        return
    if not url or not secret_key:
        typer.echo("SUPABASE_URL and SUPABASE_SECRET_KEY are required", err=True)
        raise typer.Exit(code=2)
    headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
    with httpx.Client(base_url=url.rstrip("/"), headers=headers, timeout=60.0) as client:
        result = upload.plan(upload.fetch_existing(client), names)
        upload.upsert(client, result.to_write)
        upload.classify(client, result.to_classify)
    typer.echo(
        f"written={len(result.to_write)} unchanged={result.unchanged}"
        f" kept-officer-names={result.kept_human} classified={len(result.to_classify)}"
    )


@app.command("game-catalog")
def game_catalog(
    bundles: Annotated[
        list[Path],
        typer.Option(
            "--bundles",
            exists=True,
            file_okay=False,
            help="AssetBundles folders, base first; a later folder's tables win",
        ),
    ],
    dry_run: Annotated[bool, typer.Option("--dry-run", help="count, write nothing")] = False,
    url: Annotated[str | None, typer.Option(envvar="SUPABASE_URL")] = None,
    secret_key: Annotated[str | None, typer.Option(envvar="SUPABASE_SECRET_KEY")] = None,
) -> None:
    """Item and resource names and every upgrade cost, from the client (0209).

    Pass the base pack's bundles and then the downloaded patch bundles, in that
    order, so a patched table replaces the shipped one
    (docs/runbooks/game-data.md). Needs the `gamedata` extra.
    """
    from dw_collector.gamedata import read_dir, upload
    from dw_collector.gamedata.catalog import Catalog

    assets: dict[str, bytes] = {}
    for folder in bundles:
        assets.update(read_dir(folder))
    catalog = Catalog(assets)
    items, resources, steps = catalog.items(), catalog.resources(), list(catalog.steps())
    effects = catalog.effects()
    gear = catalog.hero_gear()
    tabs = catalog.research_tabs()
    heroes = catalog.hero_names()
    grades = catalog.hero_grades()
    pet_rarities = catalog.pet_rarities()
    pack_picks = catalog.pack_picks()
    kinds: dict[str, int] = {}
    for step in steps:
        kinds[step["kind"]] = kinds.get(step["kind"], 0) + 1
    # Items worth a counter when used (0311): the chip EXP cards.
    exp_cards = sum(1 for item in items if item.get("counter_value"))
    typer.echo(
        f"items={len(items)} resources={len(resources)} steps={len(steps)} {kinds}"
        f" heroes={len(heroes)} effects={len(effects)} gear={len(gear)} tabs={len(tabs)}"
        f" pack-picks={len(pack_picks)} exp-cards={exp_cards}"
    )
    if dry_run:
        return
    if not url or not secret_key:
        typer.echo("SUPABASE_URL and SUPABASE_SECRET_KEY are required", err=True)
        raise typer.Exit(code=2)
    headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
    with httpx.Client(base_url=url.rstrip("/"), headers=headers, timeout=120.0) as client:
        upload.upsert_rows(client, "game_items", items, "item_id")
        upload.upsert_rows(client, "game_resources", resources, "resource_id")
        upload.upsert_rows(client, "game_upgrade_steps", steps, "kind,subject_id,level")
        upload.upsert_rows(client, "game_effects", effects, "effect_id")
        upload.upsert_rows(client, "game_hero_gear", gear, "equip_id")
        upload.upsert_rows(client, "game_research_tabs", tabs, "tab_id")
        upload.upsert_rows(
            client, "game_pack_picks", pack_picks, "match_kind,match_value,item_id,qty"
        )
        named, kept = upload.fill_hero_names(client, heroes)
        graded = upload.set_hero_grades(client, grades)
        pets = upload.set_pet_rarities(client, pet_rarities)
    typer.echo(f"written; heroes named={named} kept-admin-names={kept} graded={graded} pets={pets}")


PACK_HELP = (
    "an install-time asset pack split; repeat for each. From game build 1.250.675:"
    " split_install_time_resources_1/2/3.apk and split_install_time_scripts.apk;"
    " before it: split_install_time_pack.apk"
)


def _echo_pack_counts(packs: list[Path], keep: Callable[[str], bool], what: str) -> None:
    """One line per pack with how many of the bundles a command needs it holds,
    so a split that was left out shows instead of a quietly smaller result."""
    from dw_collector.gamedata.bundles import count_bundles

    for pack, count in count_bundles(packs, keep).items():
        typer.echo(f"  {pack.name}: {count} {what}")


@app.command("game-icons")
def game_icons(
    bundles: Annotated[
        list[Path],
        typer.Option("--bundles", exists=True, file_okay=False, help="as for game-catalog"),
    ],
    packs: Annotated[
        list[Path],
        typer.Option("--pack", exists=True, dir_okay=False, help=PACK_HELP),
    ],
    dry_run: Annotated[bool, typer.Option("--dry-run", help="count, write nothing")] = False,
    url: Annotated[str | None, typer.Option(envvar="SUPABASE_URL")] = None,
    secret_key: Annotated[str | None, typer.Option(envvar="SUPABASE_SECRET_KEY")] = None,
) -> None:
    """Hero, weapon, gear and item icons from the asset pack, as small WebP
    rows in members-only tables (0232). Needs the `gamedata` extra."""
    from dw_collector.gamedata import read_dir, upload
    from dw_collector.gamedata.catalog import Catalog
    from dw_collector.gamedata.icons import extract, is_image_bundle

    assets: dict[str, bytes] = {}
    for folder in bundles:
        assets.update(read_dir(folder))
    refs = Catalog(assets).icon_refs()
    _echo_pack_counts(packs, is_image_bundle, "image bundles")
    icons = extract(packs, {r["icon_key"] for r in refs})
    drawn = [r for r in refs if r["icon_key"] in icons]
    kinds = {
        kind: f"{sum(1 for r in drawn if r['kind'] == kind)}/"
        f"{sum(1 for r in refs if r['kind'] == kind)}"
        for kind in sorted({r["kind"] for r in refs})
    }
    size = sum(len(i["image"]) for i in icons.values()) * 3 // 4
    typer.echo(f"icons={len(icons)} ({size // 1024} KB) refs drawn {kinds}")
    if dry_run:
        return
    if not url or not secret_key:
        typer.echo("SUPABASE_URL and SUPABASE_SECRET_KEY are required", err=True)
        raise typer.Exit(code=2)
    headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
    with httpx.Client(base_url=url.rstrip("/"), headers=headers, timeout=120.0) as client:
        upload.upsert_rows(client, "game_icons", list(icons.values()), "icon_key")
        upload.upsert_rows(client, "game_icon_refs", drawn, "kind,ref_id")
    typer.echo("written")


@app.command("game-towers")
def game_towers(
    packs: Annotated[
        list[Path],
        typer.Option("--pack", exists=True, dir_okay=False, help=PACK_HELP),
    ],
    dry_run: Annotated[bool, typer.Option("--dry-run", help="render, write nothing")] = False,
    url: Annotated[str | None, typer.Option(envvar="SUPABASE_URL")] = None,
    secret_key: Annotated[str | None, typer.Option(envvar="SUPABASE_SECRET_KEY")] = None,
) -> None:
    """The world map's HQ towers, rendered from the client's 3D models into
    members-only icon rows (0268). Needs the `gamedata` extra."""
    from dw_collector.gamedata import towers, upload

    _echo_pack_counts(packs, towers.is_datatable_bundle, "data-table bundles")
    _echo_pack_counts(packs, towers.is_tower_bundle, "tower model bundles")
    by_level = towers.level_tiers(towers.read_level_models(packs))
    if not by_level:
        typer.echo(
            "no HQ levels: building.bytes is in the data-table split"
            " (split_install_time_scripts.apk from 1.250.675); pass every split",
            err=True,
        )
        raise typer.Exit(code=2)
    try:
        pictures = towers.render_tiers(packs, set(by_level.values()))
    except LookupError as exc:
        typer.echo(f"{exc}; pass every split (docs/runbooks/game-data.md)", err=True)
        raise typer.Exit(code=2) from exc
    refs = [
        {"kind": "tower", "ref_id": str(level), "icon_key": pictures[tier]["icon_key"]}
        for level, tier in sorted(by_level.items())
        if tier in pictures
    ]
    size = sum(len(i["image"]) for i in pictures.values()) * 3 // 4
    typer.echo(f"tiers={len(pictures)} ({size // 1024} KB) levels={len(refs)}")
    if dry_run:
        return
    if not url or not secret_key:
        typer.echo("SUPABASE_URL and SUPABASE_SECRET_KEY are required", err=True)
        raise typer.Exit(code=2)
    headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
    with httpx.Client(base_url=url.rstrip("/"), headers=headers, timeout=120.0) as client:
        upload.upsert_rows(client, "game_icons", list(pictures.values()), "icon_key")
        upload.upsert_rows(client, "game_icon_refs", refs, "kind,ref_id")
    typer.echo("written")


@app.command("game-skins")
def game_skins(
    packs: Annotated[
        list[Path],
        typer.Option("--pack", exists=True, dir_okay=False, help=PACK_HELP),
    ],
    dry_run: Annotated[bool, typer.Option("--dry-run", help="count, write nothing")] = False,
    url: Annotated[str | None, typer.Option(envvar="SUPABASE_URL")] = None,
    secret_key: Annotated[str | None, typer.Option(envvar="SUPABASE_SECRET_KEY")] = None,
) -> None:
    """The skins a base wears on the world map: names, and pictures as
    members-only icon rows (0428). Needs the `gamedata` extra."""
    from dw_collector.gamedata import skins, upload
    from dw_collector.gamedata.icons import extract

    _echo_pack_counts(packs, skins.is_table_bundle, "data-table bundles")
    _echo_pack_counts(packs, skins.is_skin_icon_bundle, "item-icon bundles")
    try:
        catalogue = skins.base_skins(skins.read_tables(packs))
    except KeyError as exc:
        typer.echo(f"{exc.args[0]}; pass every split (docs/runbooks/game-data.md)", err=True)
        raise typer.Exit(code=2) from exc
    sprites = extract(
        packs,
        {skin["sprite"] for skin in catalogue},
        keep=skins.is_skin_icon_bundle,
        size=skins.SKIN_SIZE,
    )
    drawn = [skin for skin in catalogue if skin["sprite"] in sprites]
    typer.echo(f"skins={len(catalogue)} drawn={len(drawn)}")
    missing = [str(skin["skin_id"]) for skin in catalogue if skin["sprite"] not in sprites]
    if missing:
        typer.echo(f"no picture for {', '.join(missing)}", err=True)
    if not drawn:
        typer.echo("no skin pictures; pass every split (docs/runbooks/game-data.md)", err=True)
        raise typer.Exit(code=2)
    if dry_run:
        return
    if not url or not secret_key:
        typer.echo("SUPABASE_URL and SUPABASE_SECRET_KEY are required", err=True)
        raise typer.Exit(code=2)
    icons = [
        {**sprites[skin["sprite"]], "icon_key": skins.skin_icon_key(skin["skin_id"])}
        for skin in drawn
    ]
    refs = [
        {
            "kind": "skin",
            "ref_id": str(skin["skin_id"]),
            "icon_key": skins.skin_icon_key(skin["skin_id"]),
        }
        for skin in drawn
    ]
    names = [{k: skin[k] for k in ("skin_id", "name", "name_ko")} for skin in catalogue]
    headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
    with httpx.Client(base_url=url.rstrip("/"), headers=headers, timeout=120.0) as client:
        upload.upsert_rows(client, "game_base_skins", names, "skin_id")
        upload.upsert_rows(client, "game_icons", icons, "icon_key")
        upload.upsert_rows(client, "game_icon_refs", refs, "kind,ref_id")
    typer.echo("written")


@app.command("game-trucks")
def game_trucks(
    packs: Annotated[
        list[Path],
        typer.Option("--pack", exists=True, dir_okay=False, help=PACK_HELP),
    ],
    dry_run: Annotated[bool, typer.Option("--dry-run", help="count, write nothing")] = False,
    url: Annotated[str | None, typer.Option(envvar="SUPABASE_URL")] = None,
    secret_key: Annotated[str | None, typer.Option(envvar="SUPABASE_SECRET_KEY")] = None,
) -> None:
    """The truck sprites of the world map (five qualities, eight directions)
    as members-only icon rows (0268). Needs the `gamedata` extra."""
    from dw_collector.gamedata import trucks, upload
    from dw_collector.gamedata.icons import extract, is_image_bundle

    wanted = {name for _, _, name in trucks.truck_sprites()}
    _echo_pack_counts(packs, is_image_bundle, "image bundles")
    icons = extract(packs, wanted)
    refs = [
        {"kind": "truck", "ref_id": ref_id, "icon_key": name}
        for quality, direction, name in trucks.truck_sprites()
        if name in icons
        for ref_id in [trucks.truck_ref(quality, direction)]
    ]
    size = sum(len(i["image"]) for i in icons.values()) * 3 // 4
    typer.echo(f"sprites={len(icons)}/{len(wanted)} ({size // 1024} KB) refs={len(refs)}")
    if dry_run:
        return
    if not url or not secret_key:
        typer.echo("SUPABASE_URL and SUPABASE_SECRET_KEY are required", err=True)
        raise typer.Exit(code=2)
    headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
    with httpx.Client(base_url=url.rstrip("/"), headers=headers, timeout=120.0) as client:
        upload.upsert_rows(client, "game_icons", list(icons.values()), "icon_key")
        upload.upsert_rows(client, "game_icon_refs", refs, "kind,ref_id")
    typer.echo("written")


@app.command("game-values")
def game_values(
    bundles: Annotated[
        list[Path],
        typer.Option(
            "--bundles",
            exists=True,
            file_okay=False,
            help="AssetBundles folders, base first; a later folder's tables win",
        ),
    ],
    dry_run: Annotated[bool, typer.Option("--dry-run", help="count, write nothing")] = False,
    url: Annotated[str | None, typer.Option(envvar="SUPABASE_URL")] = None,
    secret_key: Annotated[str | None, typer.Option(envvar="SUPABASE_SECRET_KEY")] = None,
) -> None:
    """Item values in rubies, and pack names, for the pack report (0215).

    Game prices from the client, VIP Points at 0, and estimates back-solved
    from the packs the collector has synced. An officer's value is never
    overwritten. Needs the `gamedata` extra.
    """
    from dw_collector.gamedata import read_dir, upload
    from dw_collector.gamedata.values import estimate, game_prices, pack_from_row, pack_names

    if not url or not secret_key:
        typer.echo("SUPABASE_URL and SUPABASE_SECRET_KEY are required", err=True)
        raise typer.Exit(code=2)
    assets: dict[str, bytes] = {}
    for folder in bundles:
        assets.update(read_dir(folder))
    prices = game_prices(assets)
    headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
    with httpx.Client(base_url=url.rstrip("/"), headers=headers, timeout=120.0) as client:
        # Oldest first: a snapshot synced while this pages lands at the end.
        snapshots = upload.fetch_all(
            client,
            "shop_pack_snapshots",
            "pack_id,name_key,dollars,rubies,claimed_percent,items,captured_at",
            "captured_at,snapshot_id",
        )
        newest: dict[str, dict[str, Any]] = {}
        for row in snapshots:
            held = newest.get(row["pack_id"])
            if held is None or row["captured_at"] > held["captured_at"]:
                newest[row["pack_id"]] = row
        estimated = estimate(
            (pack_from_row(row) for row in newest.values()),
            game_prices(assets, vip_as_zero=False),
        )
        existing = upload.fetch_all(client, "game_item_values", "item_id,source", "item_id")
        officer = {row["item_id"] for row in existing if row["source"] == "officer"}
        # An estimate this run no longer makes must go, or it stays forever:
        # the rule tightened in 0216 and left Land Expansion at 7,625 rubies.
        stale = sorted(
            row["item_id"]
            for row in existing
            if row["source"] == "estimated" and row["item_id"] not in estimated
        )
        values = [
            {
                "item_id": item_id,
                "rubies": rubies,
                "source": "game",
                "note": "VIP Points count as 0" if rubies == 0 else None,
            }
            for item_id, rubies in prices.items()
            if item_id not in officer
        ] + [
            {"item_id": item_id, "rubies": rubies, "source": "estimated", "note": None}
            for item_id, rubies in estimated.items()
            if item_id not in officer
        ]
        names = pack_names(assets, (row["name_key"] for row in newest.values() if row["name_key"]))
        typer.echo(
            f"packs={len(newest)} game={len(prices)} estimated={len(estimated)}"
            f" kept-officer={len(officer)} stale-estimates={len(stale)} pack-names={len(names)}"
        )
        if dry_run:
            return
        upload.upsert_rows(client, "game_item_values", values, "item_id")
        for start in range(0, len(stale), 100):
            resp = client.delete(
                "/rest/v1/game_item_values",
                params={
                    "item_id": f"in.({','.join(stale[start : start + 100])})",
                    "source": "eq.estimated",
                },
            )
            resp.raise_for_status()
        upload.upsert_rows(client, "game_strings", names, "string_key")
    typer.echo("written")


@app.command("game-event-guide")
def game_event_guide(
    bundles: Annotated[
        list[Path],
        typer.Option("--bundles", exists=True, file_okay=False, help="as for game-catalog"),
    ],
    journal: Annotated[
        Path,
        typer.Option(
            "--journal",
            exists=True,
            dir_okay=False,
            help="the live journal: the newest hero-event captures are read from it",
        ),
    ],
    dry_run: Annotated[bool, typer.Option("--dry-run", help="count, write nothing")] = False,
    url: Annotated[str | None, typer.Option(envvar="SUPABASE_URL")] = None,
    secret_key: Annotated[str | None, typer.Option(envvar="SUPABASE_SECRET_KEY")] = None,
) -> None:
    """What scores in every event the journal has seen (0248, 0310).

    The themes and the calendar come from the journal's captures, what each id is
    and is worth from the client's `score` table. Nothing about any member is read.
    Each activity that scores also gets an unpublished event guide with one client
    point_table section per theme; officer sections and game_event_score_items are
    never touched. The dry-run line lists `scoreless` ids (nothing to import) and
    `unnamed` ids (run game-names first, or rename the guide). Needs the
    `gamedata` extra.
    """
    from dw_collector.gamedata import read_dir, upload
    from dw_collector.gamedata.event_guide import (
        build,
        dry_run_report,
        read_journal,
        write_guides,
    )

    assets: dict[str, bytes] = {}
    for folder in bundles:
        assets.update(read_dir(folder))
    guide = build(assets, read_journal(str(journal)))
    typer.echo(dry_run_report(guide))
    if dry_run:
        return
    if not url or not secret_key:
        typer.echo("SUPABASE_URL and SUPABASE_SECRET_KEY are required", err=True)
        raise typer.Exit(code=2)
    headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
    with httpx.Client(base_url=url.rstrip("/"), headers=headers, timeout=120.0) as client:
        upload.upsert_rows(client, "game_event_themes", guide.themes, "activity_id,event_id")
        upload.upsert_rows(
            client, "game_event_scores", guide.scores, "activity_id,event_id,score_id"
        )
        upload.upsert_rows(client, "game_event_calendar", guide.calendar, "activity_id,day,slot")
        guides_sent, sections_sent = write_guides(client, guide)
    typer.echo(f"written guides={guides_sent} sections={sections_sent}")


@app.command("game-dispatch")
def game_dispatch(
    bundles: Annotated[
        list[Path],
        typer.Option("--bundles", exists=True, file_okay=False, help="as for game-catalog"),
    ],
    dry_run: Annotated[bool, typer.Option("--dry-run", help="count, write nothing")] = False,
    url: Annotated[str | None, typer.Option(envvar="SUPABASE_URL")] = None,
    secret_key: Annotated[str | None, typer.Option(envvar="SUPABASE_SECRET_KEY")] = None,
) -> None:
    """The hero dispatch missions: colour, duration, what plundering pays (0254).

    Needs the `gamedata` extra.
    """
    from dw_collector.gamedata import read_dir, upload
    from dw_collector.gamedata.dispatch import build

    assets: dict[str, bytes] = {}
    for folder in bundles:
        assets.update(read_dir(folder))
    rows = build(assets)
    gold = sum(1 for row in rows if row["color"] == 4)
    orange = sum(1 for row in rows if row["orange_books"] > 0)
    typer.echo(f"missions={len(rows)} gold={gold} paying_orange_books={orange}")
    if dry_run:
        return
    if not url or not secret_key:
        typer.echo("SUPABASE_URL and SUPABASE_SECRET_KEY are required", err=True)
        raise typer.Exit(code=2)
    headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
    with httpx.Client(base_url=url.rstrip("/"), headers=headers, timeout=120.0) as client:
        upload.upsert_rows(client, "game_dispatch_missions", rows, "mission_id")
    typer.echo("written")


def _datatable_version(bundles: list[Path]) -> str:
    """The last folder's `datatable.version`, or "unknown"."""
    version_file = bundles[-1] / "datatable.version"
    return version_file.read_text("utf-8").strip() if version_file.is_file() else "unknown"


@app.command("game-dump")
def game_dump(
    bundles: Annotated[
        list[Path],
        typer.Option("--bundles", exists=True, file_okay=False, help="as for game-catalog"),
    ],
    out: Annotated[
        Path | None,
        typer.Option("--out", file_okay=False, help="also write the dump as JSON files here"),
    ] = None,
    only: Annotated[
        list[str] | None, typer.Option("--only", help="just these tables (repeatable)")
    ] = None,
    client_version: Annotated[
        str | None,
        typer.Option("--client-version", help="defaults to the last folder's datatable.version"),
    ] = None,
    dry_run: Annotated[bool, typer.Option("--dry-run", help="count, write nothing")] = False,
    url: Annotated[str | None, typer.Option(envvar="SUPABASE_URL")] = None,
    secret_key: Annotated[str | None, typer.Option(envvar="SUPABASE_SECRET_KEY")] = None,
) -> None:
    """Every client datatable, for the admin browser in Settings > Shared (0343).

    Pass the base pack's bundles and then the patch bundles, as for
    game-catalog. Writes ~470 tables in 1,000-row pieces; a few minutes.
    Needs the `gamedata` extra.
    """
    from dw_collector.gamedata import read_dir
    from dw_collector.gamedata.dump import build, upload, write_json

    assets: dict[str, bytes] = {}
    for folder in bundles:
        assets.update(read_dir(folder))
    client_version = client_version or _datatable_version(bundles)
    dump = build(assets, only=only or None)
    rows = sum(len(table.rows) for table in dump.tables)
    size = sum(table.byte_size for table in dump.tables)
    localised = sum(1 for table in dump.tables if table.loc_columns)
    typer.echo(
        f"tables={len(dump.tables)} rows={rows} json={size / 1e6:.1f}MB"
        f" localised={localised} failed={len(dump.failures)} version={client_version}"
    )
    for name, why in dump.failures.items():
        typer.echo(f"  {name}: {why}", err=True)
    if out is not None:
        write_json(dump, out, client_version)
        typer.echo(f"written to {out}")
    if dry_run:
        return
    if not url or not secret_key:
        typer.echo("SUPABASE_URL and SUPABASE_SECRET_KEY are required", err=True)
        raise typer.Exit(code=2)
    headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
    with httpx.Client(base_url=url.rstrip("/"), headers=headers, timeout=300.0) as client:
        written, removed = upload(client, dump, client_version)
    typer.echo(f"uploaded tables={written} removed={removed}")


@app.command("season-map")
def season_map_command(
    bundles: Annotated[
        list[Path],
        typer.Option("--bundles", exists=True, file_okay=False, help="as for game-catalog"),
    ],
    out: Annotated[Path, typer.Option("--out", dir_okay=False, help="the JSON file to write")],
    client_version: Annotated[
        str | None,
        typer.Option("--client-version", help="defaults to the last folder's datatable.version"),
    ] = None,
) -> None:
    """The Ragnarok season map for the dashboard's Capture plan page.

    Writes a file that is committed to the repository; uploads nothing.
    Needs the `gamedata` extra.
    """
    from dw_collector.gamedata import read_dir
    from dw_collector.gamedata.dump import datatables
    from dw_collector.gamedata.luatable import decode
    from dw_collector.gamedata.season_map import season_map

    assets: dict[str, bytes] = {}
    for folder in bundles:
        assets.update(read_dir(folder))
    tables = datatables(assets)
    cities, posts = (decode(tables[name], name) for name in ("worldcity", "trade_post"))
    result = season_map(cities, posts, client_version or _datatable_version(bundles))
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, separators=(",", ":")) + "\n", "utf-8", newline="\n")
    typer.echo(
        f"sites={len(result['sites'])} guilds={len(result['guilds'])} version={result['client']}"
    )


@app.command("train-stations")
def train_stations(
    journal: Annotated[
        Path,
        typer.Option("--journal", exists=True, dir_okay=False, help="the live journal"),
    ],
    dry_run: Annotated[bool, typer.Option("--dry-run", help="count, write nothing")] = False,
    url: Annotated[str | None, typer.Option(envvar="SUPABASE_URL")] = None,
    secret_key: Annotated[str | None, typer.Option(envvar="SUPABASE_SECRET_KEY")] = None,
) -> None:
    """Where the Dark Syndicate truck stations are, learned from truck marches (0259).

    Safe to run again: it only ever adds stations the journal has since seen.
    """
    from dw_collector.gamedata import upload
    from dw_collector.gamedata.train_stations import learn

    rows, contested = learn(str(journal))
    typer.echo(f"stations={len(rows)} contested={contested}")
    if dry_run:
        return
    if not url or not secret_key:
        typer.echo("SUPABASE_URL and SUPABASE_SECRET_KEY are required", err=True)
        raise typer.Exit(code=2)
    headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
    with httpx.Client(base_url=url.rstrip("/"), headers=headers, timeout=120.0) as client:
        upload.upsert_rows(client, "game_train_stations", rows, "station_no")
    typer.echo("written")


if __name__ == "__main__":
    app()
