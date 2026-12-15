"""Read-only statistics of a collector SQLite journal, for the review pack.

    python -I journal_stats.py <journal.db> [<journal.db> ...]

Opens each file with mode=ro, so it is safe beside a running dw-sync or
dw-iphone (WAL readers do not block the writer). Every read is an index
probe or a rowid-ordered LIMIT 1 - never a count over raw_observations, which
has been 48 GB before pruning.

Prints one JSON object per journal. Error text is cut to 200 characters.
Standard library only, so the collector venv's python or any python 3.10+
will do.
"""

from __future__ import annotations

import json
import sqlite3
import sys
from pathlib import Path
from typing import Any


def _tables(con: sqlite3.Connection) -> set[str]:
    return {
        r[0] for r in con.execute("select name from sqlite_master where type = 'table'")
    }


def _one(con: sqlite3.Connection, sql: str) -> Any:
    row = con.execute(sql).fetchone()
    return row[0] if row else None


def journal_stats(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {"journal": str(path), "present": False}
    wal = path.with_name(path.name + "-wal")
    out: dict[str, Any] = {
        "journal": str(path),
        "present": True,
        "size_mb": round(path.stat().st_size / 2**20, 1),
        "wal_mb": round(wal.stat().st_size / 2**20, 1) if wal.is_file() else 0,
    }
    con = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=10)
    try:
        tables = _tables(con)
        out["journal_mode"] = _one(con, "pragma journal_mode")
        if "raw_observations" in tables:
            newest = con.execute(
                "select captured_at, source_command, created_at from raw_observations"
                " order by rowid desc limit 1"
            ).fetchone()
            out["newest_observation"] = (
                {
                    "captured_at": newest[0],
                    "source_command": newest[1],
                    "journaled_at": newest[2],
                }
                if newest
                else None
            )
        if "sync_outbox" in tables:
            out["outbox"] = dict(
                con.execute(
                    "select status, count(*) from sync_outbox group by status"
                ).fetchall()
            )
            out["oldest_pending_created_at"] = _one(
                con, "select min(created_at) from sync_outbox where status = 'pending'"
            )
            out["max_pending_attempts"] = _one(
                con,
                "select max(attempt_count) from sync_outbox where status = 'pending'",
            )
            out["dead_letter_errors"] = [
                {"error": err, "rows": n, "newest": newest}
                for err, n, newest in con.execute(
                    "select substr(coalesce(last_error, ''), 1, 200) as e, count(*),"
                    " max(created_at) from sync_outbox where status = 'dead_letter'"
                    " group by e order by count(*) desc limit 5"
                )
            ]
            out["retrying_errors"] = [
                {"error": err, "rows": n}
                for err, n in con.execute(
                    "select substr(last_error, 1, 200) as e, count(*) from sync_outbox"
                    " where status = 'pending' and last_error is not null"
                    " group by e order by count(*) desc limit 5"
                )
            ]
    except sqlite3.Error as exc:
        out["error"] = f"{type(exc).__name__}: {exc}"
    finally:
        con.close()
    return out


def main(argv: list[str]) -> int:
    if not argv:
        sys.stderr.write("usage: journal_stats.py <journal.db> [...]\n")
        return 2
    for arg in argv:
        sys.stdout.write(
            json.dumps(journal_stats(Path(arg)), ensure_ascii=False, indent=1) + "\n"
        )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
