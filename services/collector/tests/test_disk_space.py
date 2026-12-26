"""The disk is in the heartbeat only while it is nearly full."""

from __future__ import annotations

import shutil
from pathlib import Path

import pytest

from dw_collector import disk_space

TOTAL = 900 * 1024**3


def _free(monkeypatch: pytest.MonkeyPatch, free: int) -> None:
    usage = shutil._ntuple_diskusage(TOTAL, TOTAL - free, free)
    monkeypatch.setattr(disk_space.shutil, "disk_usage", lambda path: usage)


def test_a_disk_with_room_says_nothing(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _free(monkeypatch, disk_space.LOW_BYTES)
    assert disk_space.low(tmp_path) is None


def test_a_nearly_full_disk_says_how_much_is_left(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _free(monkeypatch, disk_space.LOW_BYTES - 1)
    assert disk_space.low(tmp_path) == {
        "free_bytes": disk_space.LOW_BYTES - 1,
        "total_bytes": TOTAL,
    }


def test_a_disk_that_cannot_be_read_does_not_stop_the_beat(tmp_path: Path) -> None:
    assert disk_space.low(tmp_path / "not there") is None
