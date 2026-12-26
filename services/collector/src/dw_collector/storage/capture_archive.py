"""Move raw capture files that were read to another drive, one zip per day.

dumpcap's ring only removes files of its own run, so every restart leaves the
previous run's behind for good. A day is moved whole, once it has been over for
`keep_hours`: one zip instead of 5,760 small files, because the archive drive is
a USB hard disk. The zip is written beside its final name, read back against the
files, and only then renamed and the files deleted.
"""

from __future__ import annotations

import os
import sqlite3
import time
import zipfile
import zlib
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path

from dw_collector.storage.journal import BUSY_TIMEOUT_SECONDS

#: A day stays on the collector however the option is set: it is what a repair
#: re-reads from, and dumpcap may still own newer files.
MIN_KEEP_HOURS = 24.0


@dataclass
class CaptureArchiveReport:
    files: int = 0
    bytes: int = 0
    #: Old enough to go, kept because the journal has no record of reading them.
    unread: int = 0
    finished: bool = True
    zips: list[str] = field(default_factory=list)


class CaptureMismatchError(RuntimeError):
    """The zip read back differently from the files; nothing was deleted."""


def _read_names(db: Path) -> set[str]:
    # mode=ro: a mistyped path must fail, not become an empty journal.
    conn = sqlite3.connect(
        f"{db.resolve().as_uri()}?mode=ro", uri=True, timeout=BUSY_TIMEOUT_SECONDS
    )
    try:
        return {str(row[0]) for row in conn.execute("select name from ingested_captures")}
    finally:
        conn.close()


def _free_name(archive_dir: Path, day: str) -> Path:
    """The day's zip, or the next number when a late file finds it taken."""
    path = archive_dir / f"captures-{day}.zip"
    number = 2
    while path.exists():
        path = archive_dir / f"captures-{day}-{number}.zip"
        number += 1
    return path


def _move_day(paths: list[Path], target: Path) -> tuple[int, int]:
    """Zip, read back, delete. Returns how many files and bytes moved."""
    part = target.with_suffix(".part")
    wrote: dict[str, tuple[Path, int, int]] = {}
    try:
        with part.open("wb") as raw:
            with zipfile.ZipFile(raw, "w", zipfile.ZIP_DEFLATED, compresslevel=1) as out:
                for path in paths:
                    try:
                        data = path.read_bytes()
                        stamp = datetime.fromtimestamp(path.stat().st_mtime, tz=UTC)
                    except FileNotFoundError:
                        continue  # dumpcap's own ring got there first
                    info = zipfile.ZipInfo(path.name, stamp.timetuple()[:6])
                    info.compress_type = zipfile.ZIP_DEFLATED
                    out.writestr(info, data)
                    wrote[path.name] = (path, len(data), zlib.crc32(data))
            raw.flush()
            os.fsync(raw.fileno())
        if not wrote:
            return 0, 0
        with zipfile.ZipFile(part) as back:
            if set(back.namelist()) != set(wrote):
                raise CaptureMismatchError(f"{target.name}: not every file is in the zip")
            for name, (_, size, crc) in wrote.items():
                data = back.read(name)
                if len(data) != size or zlib.crc32(data) != crc:
                    raise CaptureMismatchError(f"{target.name}: {name} reads back differently")
        part.rename(target)
    except zipfile.BadZipFile as exc:
        raise CaptureMismatchError(f"{target.name}: {exc}") from exc
    finally:
        part.unlink(missing_ok=True)
    for path, _, _ in wrote.values():
        path.unlink(missing_ok=True)
    return len(wrote), sum(size for _, size, _ in wrote.values())


def archive_captures(
    db: Path,
    directory: Path,
    archive_dir: Path,
    *,
    keep_hours: float = MIN_KEEP_HOURS,
    max_seconds: float | None = None,
    now: datetime | None = None,
) -> CaptureArchiveReport:
    """Move every `cap_*.pcapng` of finished UTC days that the journal says was read."""
    if not archive_dir.is_dir():
        # Never created here: with the drive unplugged that would fill C: instead.
        raise FileNotFoundError(f"archive directory is missing: {archive_dir}")
    started = time.monotonic()
    cutoff = (now or datetime.now(tz=UTC)) - timedelta(hours=max(keep_hours, MIN_KEEP_HOURS))
    read = _read_names(db)
    report = CaptureArchiveReport()

    days: dict[str, list[Path]] = defaultdict(list)
    for path in directory.glob("cap_*.pcapng"):
        try:
            seen = datetime.fromtimestamp(path.stat().st_mtime, tz=UTC)
        except FileNotFoundError:
            continue
        if seen.date() >= cutoff.date():
            continue
        if path.name in read:
            days[seen.date().isoformat()].append(path)
        else:
            report.unread += 1

    for day in sorted(days):
        if max_seconds is not None and time.monotonic() - started >= max_seconds:
            report.finished = False
            break
        target = _free_name(archive_dir, day)
        files, size = _move_day(sorted(days[day]), target)
        if files:
            report.files += files
            report.bytes += size
            report.zips.append(target.name)
    return report
