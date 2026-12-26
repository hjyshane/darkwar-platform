"""Raw captures move to another drive only after they were read and the copy matches."""

from __future__ import annotations

import os
import zipfile
from datetime import UTC, datetime
from pathlib import Path

import pytest
from typer.testing import CliRunner

from dw_collector.cli import app
from dw_collector.storage import capture_archive
from dw_collector.storage.capture_archive import CaptureMismatchError, archive_captures
from dw_collector.storage.journal import Journal

NOW = datetime(2026, 12, 26, 10, 30, tzinfo=UTC)
FILES = {
    "cap_1.pcapng": datetime(2026, 12, 23, 1, tzinfo=UTC),
    "cap_2.pcapng": datetime(2026, 12, 24, 1, tzinfo=UTC),
    "cap_3.pcapng": datetime(2026, 12, 24, 23, 59, tzinfo=UTC),
    # Older than 24 hours, but its day has not been over for that long.
    "cap_4.pcapng": datetime(2026, 12, 25, 1, tzinfo=UTC),
    "cap_unread.pcapng": datetime(2026, 12, 23, 2, tzinfo=UTC),
    "other.pcapng": datetime(2026, 12, 23, 3, tzinfo=UTC),
}
KEPT = ["cap_4.pcapng", "cap_unread.pcapng", "other.pcapng"]


@pytest.fixture
def place(tmp_path: Path) -> tuple[Path, Path, Path]:
    live, archive, db = tmp_path / "live", tmp_path / "archive", tmp_path / "journal.db"
    live.mkdir()
    archive.mkdir()
    journal = Journal(db)
    journal.init_db()
    for name, at in FILES.items():
        (live / name).write_bytes(name.encode() * 50)
        os.utime(live / name, (at.timestamp(), at.timestamp()))
        if name != "cap_unread.pcapng":
            journal.mark_capture_ingested(name, 1)
    journal.close()
    return db, live, archive


def _names(directory: Path) -> list[str]:
    return sorted(p.name for p in directory.iterdir())


def test_finished_days_move_as_one_zip_each(place: tuple[Path, Path, Path]) -> None:
    db, live, archive = place
    report = archive_captures(db, live, archive, now=NOW)

    assert _names(live) == KEPT
    assert _names(archive) == ["captures-2026-12-23.zip", "captures-2026-12-24.zip"]
    with zipfile.ZipFile(archive / "captures-2026-12-24.zip") as moved:
        assert moved.namelist() == ["cap_2.pcapng", "cap_3.pcapng"]
        assert moved.read("cap_3.pcapng") == b"cap_3.pcapng" * 50
    assert (report.files, report.unread, report.finished) == (3, 1, True)
    assert archive_captures(db, live, archive, now=NOW).files == 0


def test_less_than_a_day_is_never_asked_for(place: tuple[Path, Path, Path]) -> None:
    db, live, archive = place
    archive_captures(db, live, archive, now=NOW, keep_hours=0)
    assert _names(live) == KEPT


def test_a_file_read_late_gets_a_zip_of_its_own(place: tuple[Path, Path, Path]) -> None:
    db, live, archive = place
    archive_captures(db, live, archive, now=NOW)
    before = (archive / "captures-2026-12-23.zip").read_bytes()
    journal = Journal(db)
    journal.mark_capture_ingested("cap_unread.pcapng", 1)
    journal.close()

    assert archive_captures(db, live, archive, now=NOW).zips == ["captures-2026-12-23-2.zip"]
    assert (archive / "captures-2026-12-23.zip").read_bytes() == before


def test_a_copy_that_differs_deletes_nothing(
    place: tuple[Path, Path, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    db, live, archive = place
    monkeypatch.setattr(zipfile.ZipFile, "read", lambda self, name: b"else")
    with pytest.raises(CaptureMismatchError):
        archive_captures(db, live, archive, now=NOW)
    assert _names(live) == sorted(FILES)
    assert _names(archive) == []


def test_a_full_drive_deletes_nothing(
    place: tuple[Path, Path, Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    db, live, archive = place

    def full(_fd: int) -> None:
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(capture_archive.os, "fsync", full)
    with pytest.raises(OSError, match="No space"):
        archive_captures(db, live, archive, now=NOW)
    assert _names(live) == sorted(FILES)
    assert _names(archive) == []


def test_it_stops_between_days(place: tuple[Path, Path, Path]) -> None:
    db, live, archive = place
    report = archive_captures(db, live, archive, now=NOW, max_seconds=0)
    assert (report.files, report.finished) == (0, False)


def test_the_command_fails_without_the_drive_or_the_journal(
    place: tuple[Path, Path, Path], tmp_path: Path
) -> None:
    db, live, archive = place
    for journal, target in ((db, tmp_path / "unplugged"), (tmp_path / "typo.db", archive)):
        args = ["--dir", str(live), "--archive-dir", str(target), "--db", str(journal)]
        result = CliRunner().invoke(app, ["archive-captures", *args])
        assert result.exit_code == 1
        assert "FAILED" in result.output
    assert _names(live) == sorted(FILES)
    assert not (tmp_path / "typo.db").exists()
    assert not (tmp_path / "unplugged").exists()

    ok = CliRunner().invoke(
        app,
        ["archive-captures", "--dir", str(live), "--archive-dir", str(archive), "--db", str(db)],
    )
    assert ok.exit_code == 0
    assert "never read" in ok.output
