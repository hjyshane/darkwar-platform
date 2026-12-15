"""Run the review evidence queries against a database built from migrations.

The prod run (prod-evidence.ps1 / prod-evidence.sh) answers "what does
production hold"; this answers "what do the migrations say it should hold".
Diffing the two on 01-05 is the drift check - grants, policies, definitions -
that pgTAP and CI cannot do, because both build from migrations too.

It builds a throwaway PostgreSQL 17 the way scripts/pgtap/run.py does, adds
stand-ins for the hosted-only objects the queries read (pg_cron's tables,
pg_net's response table, auth.sessions, pg_stat_statements), and writes one
JSON array per query. Rows from 06-13 are meaningless here (synthetic seed,
no traffic); those files are run so a syntax or column error shows up on this
machine instead of on production.

    uv run --no-project python scripts/review/local_baseline.py <out-dir>

PGBIN as for run.py. About a minute on Windows, a few seconds on the Mac.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "pgtap"))

import run as pgtap  # scripts/pgtap/run.py: the cluster helpers

# Shapes copied from the extensions' own tables, trimmed to the columns the
# queries read. A few rows each so the aggregates have something to chew.
HOSTED_STAND_INS = """
create table if not exists cron.job (
  jobid bigserial primary key, schedule text not null, command text not null,
  nodename text default 'localhost', nodeport int default 5432,
  database text default current_database(), username text default current_user,
  active boolean default true, jobname text);
create table if not exists cron.job_run_details (
  jobid bigint, runid bigserial primary key, job_pid int, database text, username text,
  command text, status text, return_message text,
  start_time timestamptz, end_time timestamptz);
insert into cron.job (schedule, command, jobname) values
  ('* * * * *', 'select 1', 'stand-in-ok'), ('5 seconds', 'select 1', 'stand-in-failing');
insert into cron.job_run_details (jobid, status, return_message, start_time, end_time)
select 1 + (g % 2), case when g % 7 = 0 then 'failed' else 'succeeded' end,
       case when g % 7 = 0 then 'ERROR: stand-in failure' else '1 row' end,
       now() - make_interval(mins => g), now() - make_interval(mins => g) + interval '120 ms'
  from generate_series(1, 60) g;
create table if not exists net._http_response (
  id bigint, status_code int, content_type text, headers jsonb, content text,
  timed_out boolean, error_msg text, created timestamptz not null default now());
insert into net._http_response (id, status_code, content, timed_out, error_msg) values
  (1, 200, '{"ok":true}', false, null), (2, 429, '{"retry_after":1}', false, null),
  (3, null, null, true, 'Timeout of 5000 ms reached');
create table if not exists auth.sessions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null,
  created_at timestamptz default now(), updated_at timestamptz default now(),
  refreshed_at timestamp without time zone);
create extension if not exists pg_stat_statements with schema extensions;
"""


def wrapped(sql: str) -> str:
    """The query as one JSON array, so local output diffs row-by-row against
    the prod JSON. Every evidence file is a single statement ending in ';'."""
    body = sql.strip().rstrip(";")
    return f"select coalesce(json_agg(q), '[]'::json) from (\n{body}\n) q;\n"


def main(out_dir: Path) -> int:
    bin_dir = pgtap.find_bin()
    port = os.environ.get("PGTAP_PORT") or pgtap.free_port()
    work = Path(tempfile.mkdtemp(prefix="dw-review-"))
    data = work / "data"
    env = {
        **os.environ,
        "PGOPTIONS": "-c search_path=public,extensions",
        "PGCLIENTENCODING": "UTF8",
    }
    psql = [
        str(bin_dir / pgtap.exe("psql")),
        "-h",
        "127.0.0.1",
        "-p",
        port,
        "-U",
        "postgres",
    ]
    psql += ["-X", "-d"]

    def run(args: list[str]) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            args,
            env=env,
            text=True,
            encoding="utf-8",
            errors="replace",
            capture_output=True,
            check=False,
        )

    initdb = [str(bin_dir / pgtap.exe("initdb")), "-D", str(data), "-U", "postgres"]
    init = run([*initdb, "-A", "trust", "-E", "UTF8", "--no-locale"])
    if init.returncode:
        sys.exit(init.stderr)
    log = work / "pg.log"
    options = (
        f"-p {port} -c listen_addresses=127.0.0.1 -c fsync=off -c timezone=UTC"
        " -c shared_preload_libraries=pg_stat_statements"
    )
    # Not captured, for the reason run.py gives: the server inherits the handles.
    start = subprocess.run(
        [
            str(bin_dir / pgtap.exe("pg_ctl")),
            "start",
            "-D",
            str(data),
            "-w",
            "-l",
            str(log),
        ]
        + ["-o", options],
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=False,
    )
    if start.returncode:
        sys.exit(
            f"pg_ctl start failed:\n{log.read_text(errors='replace') if log.exists() else ''}"
        )
    try:
        return evidence(run, psql, work, out_dir)
    finally:
        run(
            [
                str(bin_dir / pgtap.exe("pg_ctl")),
                "-D",
                str(data),
                "-m",
                "immediate",
                "stop",
            ]
        )
        shutil.rmtree(work, ignore_errors=True)


Runner = Callable[[list[str]], subprocess.CompletedProcess[str]]


def evidence(run: Runner, psql: list[str], work: Path, out_dir: Path) -> int:
    created = run([*psql, "postgres", "-c", "create database dw"])
    if created.returncode:
        sys.exit(created.stderr)
    db = [*psql, "dw", "-q", "-v", "ON_ERROR_STOP=1"]

    migrations = sorted((pgtap.REPO / "supabase" / "migrations").glob("2026*.sql"))
    stub = pgtap.REPO / "scripts" / "pgtap" / "supabase-stub.sql"
    for f in [stub, *migrations, pgtap.REPO / "supabase" / "seed.sql"]:
        applied = run([*db, "-f", str(pgtap.staged(f, work))])
        if applied.returncode:
            print(f"migration failed: {f.name}\n{applied.stderr[-3000:]}")
            return 1
    stand_ins = work / "hosted_stand_ins.sql"
    stand_ins.write_text(HOSTED_STAND_INS, encoding="utf-8", newline="\n")
    added = run([*db, "-f", str(stand_ins)])
    if added.returncode:
        print(f"stand-ins failed:\n{added.stderr[-3000:]}")
        return 1
    print(f"schema applied - {len(migrations)} migrations")

    out_dir.mkdir(parents=True, exist_ok=True)
    failed = 0
    for query in sorted((HERE / "sql").glob("*.sql")):
        staged = work / query.name
        staged.write_text(wrapped(query.read_text(encoding="utf-8")), encoding="utf-8")
        result = run([*db, "-A", "-t", "-f", str(staged)])
        if result.returncode:
            failed += 1
            print(f"FAIL {query.name}\n{result.stderr.strip()[-2000:]}")
            continue
        rows = json.loads(result.stdout.strip() or "[]")
        (out_dir / f"{query.stem}.json").write_text(
            json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8"
        )
        flagged = sum(1 for r in rows if isinstance(r, dict) and r.get("flags"))
        print(f"ok   {query.name}: {len(rows)} rows, {flagged} flagged")
    print(
        f"\n{failed} of {len(list((HERE / 'sql').glob('*.sql')))} queries failed; output in {out_dir}"
    )
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[union-attr]
    if len(sys.argv) != 2:
        sys.exit("usage: local_baseline.py <out-dir>")
    sys.exit(main(Path(sys.argv[1])))
