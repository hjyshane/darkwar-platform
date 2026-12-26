"""Copy the tables no capture can bring back to another drive, as one zip.

Which tables those are is the database's answer (`backup_tables()`, 0450). A
table is one line of JSON in the zip, as the database wrote it: parsing and
rewriting would round the numbers. `manifest.json` holds the row counts.
`scripts/pgtap/restore_backup.py` loads a backup into a throwaway database and
compares.
"""

from __future__ import annotations

import json
import os
import re
import zipfile
import zlib
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

import httpx

_NAME = re.compile(r"backup-\d{4}-\d{2}-\d{2}\.zip")


class BackupError(RuntimeError):
    """The copy is not whole; nothing already on the drive was touched."""


@dataclass
class BackupReport:
    path: Path
    tables: dict[str, int] = field(default_factory=dict)


def _call(client: httpx.Client, function: str, body: dict[str, str]) -> str:
    response = client.post(f"/rest/v1/rpc/{function}", json=body)
    response.raise_for_status()
    # A line break inside a value is escaped in JSON, so these only separate rows.
    return response.text.replace("\r", " ").replace("\n", " ")


def backup_tables(
    client: httpx.Client, target_dir: Path, *, now: datetime | None = None
) -> BackupReport:
    """Write `backup-<today>.zip` and read it back. Earlier backups are not touched."""
    if not target_dir.is_dir():
        # Never created here: with the drive unplugged that would fill C: instead.
        raise FileNotFoundError(f"backup directory is missing: {target_dir}")
    taken_at = now or datetime.now(tz=UTC)
    tables = json.loads(_call(client, "backup_tables", {}))
    if not tables:
        raise BackupError("the database named no tables")

    target = target_dir / f"backup-{taken_at:%Y-%m-%d}.zip"
    part = target.with_suffix(".part")
    report = BackupReport(target)
    checks: dict[str, int] = {}
    try:
        with part.open("wb") as raw:
            with zipfile.ZipFile(raw, "w", zipfile.ZIP_DEFLATED) as out:
                for name in tables:
                    text = _call(client, "backup_table", {"p_table": name})
                    rows = json.loads(text)
                    if not isinstance(rows, list):
                        raise BackupError(f"{name}: the answer is not a list of rows")
                    data = f"{text}\n".encode()
                    out.writestr(f"{name}.json", data)
                    checks[f"{name}.json"] = zlib.crc32(data)
                    report.tables[name] = len(rows)
                manifest = {"taken_at": taken_at.isoformat(), "tables": report.tables}
                data = json.dumps(manifest, indent=1).encode()
                out.writestr("manifest.json", data)
                checks["manifest.json"] = zlib.crc32(data)
            raw.flush()
            os.fsync(raw.fileno())
        with zipfile.ZipFile(part) as back:
            if set(back.namelist()) != set(checks):
                raise BackupError("the zip does not hold every table")
            for name, crc in checks.items():
                if zlib.crc32(back.read(name)) != crc:
                    raise BackupError(f"{name} reads back differently")
        part.replace(target)
    except zipfile.BadZipFile as exc:
        raise BackupError(str(exc)) from exc
    finally:
        part.unlink(missing_ok=True)
    return report


def prune_backups(target_dir: Path, keep: int) -> list[str]:
    """Delete all but the newest `keep`. Apart from the backup itself, so that it
    can wait until the new one has been restored: otherwise backups that do not
    restore would push out the last one that did."""
    if keep < 1:
        raise ValueError("keep at least one backup")
    ours = sorted(p for p in target_dir.iterdir() if _NAME.fullmatch(p.name))
    for old in ours[:-keep]:
        old.unlink()
    return [old.name for old in ours[:-keep]]
