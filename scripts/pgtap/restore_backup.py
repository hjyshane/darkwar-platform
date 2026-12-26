"""Load a backup into a throwaway PostgreSQL and compare it with what was saved.

    python scripts/pgtap/restore_backup.py D:/DW_archive            # the newest there
    python scripts/pgtap/restore_backup.py D:/DW_archive/backup-2026-12-27.zip

run.py's cluster, with every migration of this checkout applied, so it needs what
run.py needs (PGBIN). Production is not touched. Exit status is 0 only when every
table came back with the rows and the values that were saved.

Rows whose parent is missing are listed but do not fail the run: a row added
while the backup was being read looks the same.
"""

from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path

import run as harness

COLUMNS = """select string_agg(quote_ident(attname), ',' order by attnum)
  from pg_attribute where attrelid = '{0}'::regclass and attnum > 0
   and not attisdropped and attgenerated = ''"""

ORPHANS = """do $$
declare r record; n bigint;
begin
  for r in
    select c.conname, c.conrelid::regclass child, c.confrelid::regclass parent,
           string_agg(format('p.%I = t.%I', pa.attname, ca.attname), ' and ') match,
           string_agg(format('t.%I is not null', ca.attname), ' and ') filled
      from pg_constraint c
      cross join lateral unnest(c.conkey, c.confkey) k(child_col, parent_col)
      join pg_attribute ca on ca.attrelid = c.conrelid and ca.attnum = k.child_col
      join pg_attribute pa on pa.attrelid = c.confrelid and pa.attnum = k.parent_col
      join saved s on c.conrelid = s.name::regclass
     where c.contype = 'f' and c.connamespace in ('public'::regnamespace, 'internal'::regnamespace)
       and c.confrelid::regclass::text not like 'auth.%'
     group by 1, 2, 3
  loop
    execute format('select count(*) from %s t where %s'
                   ' and not exists (select 1 from %s p where %s)',
                   r.child, r.filled, r.parent, r.match) into n;
    if n > 0 then
      raise notice 'without a parent: % rows of % (%)', n, r.child, r.conname;
    end if;
  end loop;
end $$;"""


def newest(where: Path) -> Path:
    if where.is_file():
        return where
    found = sorted(where.glob("backup-????-??-??.zip"))
    if not found:
        sys.exit(f"no backup in {where}")
    return found[-1]


def restore(backup: Path):
    def suite(run, psql: list[str], work: Path, _filters: list[str]) -> int:
        if run([*psql, "-c", "create database dw"]).returncode:
            sys.exit("could not create the database")
        db = [*psql, "-d", "dw", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"]
        schema = work / "schema.sql"
        files = [
            harness.REPO / "scripts" / "pgtap" / "supabase-stub.sql",
            *sorted((harness.REPO / "supabase" / "migrations").glob("2026*.sql")),
        ]
        schema.write_text(
            "".join(f"\\i '{harness.staged(f, work).as_posix()}'\n" for f in files),
            encoding="utf-8",
        )
        applied = run([*db, "-f", str(schema)])
        if applied.returncode:
            print(applied.stderr[-3000:])
            return 1

        with zipfile.ZipFile(backup) as saved:
            named: dict[str, int] = json.loads(saved.read("manifest.json"))["tables"]
            tables = {t if "." in t else f"public.{t}": n for t, n in named.items()}
            here = set(
                run(
                    [
                        *db,
                        "-c",
                        "select relnamespace::regnamespace || '.' || relname from pg_class"
                        " where relkind in ('r', 'p')",
                    ]
                ).stdout.split()
            )
            unknown = sorted(set(tables) - here)
            if unknown:
                print(f"this checkout has no table {', '.join(unknown)}: is it up to date?")
                return 1
            script = [
                # Triggers would stamp today's date and send notifications.
                "set session_replication_role = replica;",
                "set timezone = 'UTC';",
                "create temp table saved (name text);",
                "create temp table result (name text, loaded bigint, changed bigint);",
                f"truncate {', '.join(tables)} cascade;",
            ]
            for table in tables:
                pages = work / f"{table}.copy"
                pages.write_bytes(
                    saved.read(f"{table.removeprefix('public.')}.json").replace(b"\\", b"\\\\")
                )
                columns = run([*db, "-c", COLUMNS.format(table)]).stdout.strip()
                script += [
                    "create temp table page (rows jsonb);",
                    f"\\copy page from '{pages.as_posix()}'",
                    f"insert into {table} ({columns}) overriding system value"
                    f" select {columns} from page,"
                    f" jsonb_populate_recordset(null::{table}, page.rows);",
                    f"insert into saved values ('{table}');",
                    f"insert into result select '{table}', (select count(*) from {table}),"
                    " (select count(*) from (select jsonb_array_elements(rows) from page"
                    f" except all select to_jsonb(t) from {table} t) x);",
                    "drop table page;",
                ]
        script += [ORPHANS, "select name || ' ' || loaded || ' ' || changed from result;"]
        load = work / "load.sql"
        load.write_text("\n".join(script), encoding="utf-8")
        loaded = run([*db, "-f", str(load)])
        for line in loaded.stderr.splitlines():
            if "without a parent" in line or "ERROR" in line:
                print(line.split("NOTICE:")[-1].strip())
        if loaded.returncode:
            return 1

        bad = 0
        back = {}
        for line in loaded.stdout.splitlines():
            name, rows, changed = line.split(" ")
            back[name] = int(rows)
            if int(rows) != tables[name] or int(changed):
                bad += 1
                print(f"{name}: saved {tables[name]}, came back {rows}, {changed} differ")
        bad += len(set(tables) - set(back))
        print(
            f"{backup.name}: {len(back)} of {len(tables)} tables, {sum(back.values())} rows"
            f" restored, {bad} with differences"
        )
        return 1 if bad else 0

    return suite


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if len(sys.argv) != 2:
        sys.exit("usage: restore_backup.py <backup zip, or the directory it is in>")
    harness.suite = restore(newest(Path(sys.argv[1])))
    sys.exit(harness.main([]))
