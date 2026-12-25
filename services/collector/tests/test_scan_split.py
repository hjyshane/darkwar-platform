"""Two windows sharing the map scan: who skips what, and who may do what."""

from __future__ import annotations

import uuid
from collections.abc import Iterator
from contextlib import closing
from datetime import UTC, datetime, timedelta
from functools import partial
from pathlib import Path

import pytest
import typer
from typer.testing import CliRunner

from dw_collector.cloud.schedule import Schedule
from dw_collector.jobs.executor import RoutineExecutor
from dw_collector.models import Observation
from dw_collector.storage.journal import Journal
from dw_collector.ui_worker import __main__ as cli
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker.goto import MAP_COMMAND
from dw_collector.ui_worker.guard import AdbGuardError, AdbPolicy
from dw_collector.ui_worker.map_scan import places
from dw_collector.ui_worker.touch import PATIENCE_SECONDS
from tests.test_map_scan import MapGame


@pytest.fixture
def journal(tmp_path: Path) -> Iterator[Journal]:
    book = Journal(tmp_path / "j.db")
    book.init_db()
    yield book
    book.close()


@pytest.fixture(autouse=True)
def _no_window_named(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cli, "_instance", None)  # put back after a test names one


def _read(book: Journal, server: int, minutes_ago: float, *, leave_out: int = 0) -> None:
    for spot in places(server)[leave_out:]:
        payload = {"serverId": server, "x": spot.x, "y": spot.y, "viewLvl": 1, "points": ["a"]}
        book.record(
            Observation(
                observation_id=uuid.uuid4(),
                collector_id=uuid.uuid4(),
                source_command=MAP_COMMAND,
                captured_at=datetime.now(UTC) - timedelta(minutes=minutes_ago),
                collected_from_server_id=server,
                payload=payload,
            ),
            [],
        )


def test_only_a_server_read_whole_and_lately_is_skipped(journal: Journal) -> None:
    _read(journal, 579, 15)
    assert cli._fresh_servers(journal, [579, 580], 30) == [579]
    assert cli._fresh_servers(journal, [579, 580], 10) == []
    assert cli._fresh_servers(journal, [579, 580], 0) == []


def test_a_server_with_one_place_unread_is_not_fresh(journal: Journal) -> None:
    _read(journal, 579, 15, leave_out=1)
    assert cli._fresh_servers(journal, [579], 30) == []


def test_each_window_has_its_own_lock(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    locks = []
    for window in (None, "Collector", "Pagoda"):
        monkeypatch.setattr(cli, "_instance", window)
        locks.append(cli._screen_lock(tmp_path).name)
    assert locks == ["chores.lock.db", "chores.lock.db", "chores-pagoda.lock.db"]


@pytest.mark.parametrize("name", ["alliance", "camp", "trucks", "centers", "rankings"])
def test_chores_are_refused_on_pagoda_before_the_machine_is_read(
    monkeypatch: pytest.MonkeyPatch, name: str
) -> None:
    def must_not_run(*_args: object, **_kwargs: object) -> AdbPolicy:
        raise AssertionError("looked for a window to drive")

    monkeypatch.setattr(AdbPolicy, "resolved", must_not_run)
    result = CliRunner().invoke(cli.app, ["--instance", "pagoda", "chore", name])
    assert result.exit_code == 2
    assert "played by hand" in result.output


@pytest.mark.parametrize("argv", [["run", "--routine", "x.json"], ["goto-sweep"], ["sweep", "580"]])
def test_nothing_but_looking_runs_on_pagoda(argv: list[str]) -> None:
    result = CliRunner().invoke(cli.app, ["--instance", " Pagoda", *argv])
    assert result.exit_code == 2
    assert "played by hand" in result.output


def test_a_queued_routine_cannot_name_pagoda() -> None:
    policy = AdbPolicy(collector_serial="127.0.0.1:5555", denylist=frozenset(), enumerated=True)
    executor = RoutineExecutor.__new__(RoutineExecutor)
    executor.policy = policy
    executor.adb = "adb"
    executor.resolve_policy = lambda _adb, _title: policy
    assert executor.policy_for("lostidas") is policy
    with pytest.raises(AdbGuardError, match="played by hand"):
        executor.policy_for("Pagoda ")


def test_a_scan_leaves_the_screen_to_somebody_who_plays_on(
    monkeypatch: pytest.MonkeyPatch, journal: Journal, tmp_path: Path
) -> None:
    game = MapGame()
    monkeypatch.setattr(
        ch, "ChoreScreen", partial(ch.ChoreScreen, sleep=game.sleep, clock=lambda: game.now)
    )
    looks = {"n": 0}
    taps_when_taken: list[int] = []
    taps: list[tuple[int, int]] = []
    real = game.tap
    game.tap = lambda x, y: (taps.append((x, y)), real(x, y))[1]  # type: ignore[method-assign]

    def in_use() -> str | None:
        looks["n"] += 1
        if looks["n"] < 40:
            return None
        if not taps_when_taken:
            taps_when_taken.append(len(taps))
        return "the emulator is in use"

    monkeypatch.setattr(cli, "_map_scan_budget", lambda _now: 540.0)
    monkeypatch.setattr(ch.GotoScreen, "frame", lambda _self: game.look())
    with pytest.raises(typer.Exit):
        cli._do_map_scan(game, [580], journal, tmp_path, 0.0, in_use)
    assert game.now > PATIENCE_SECONDS
    assert taps_when_taken == [len(taps)]
    assert len(taps) > 5


def test_a_scan_with_nothing_stale_touches_no_screen(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    path = tmp_path / "live.db"
    book = Journal(path)
    book.init_db()
    _read(book, 579, 5)
    book.close()

    def must_not_run(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("went for the screen")

    monkeypatch.setenv("DW_SQLITE_PATH", str(path))
    monkeypatch.setattr(cli, "_resolve", lambda _adb: (None, "127.0.0.1:5555"))
    monkeypatch.setattr(cli, "_wait_for_idle", must_not_run)
    monkeypatch.setattr(cli, "_do_map_scan", must_not_run)
    argv = ["map-scan", "--servers", "579", "--skip-fresh-minutes", "30"]
    result = CliRunner().invoke(cli.app, argv)
    assert result.exit_code == 0, result.output
    assert "579: read whole" in result.output
    with closing(Schedule(tmp_path / "auto-collector.db")) as kept:
        assert kept.last_runs()["scan:map-scan"][1:] == (True, "read a short while ago")


@pytest.mark.parametrize(
    ("error", "said"),
    [
        (cli._StoppedError("580 3/120"), "580 3/120"),
        (AdbGuardError("no device"), "no device"),
        (typer.Exit(code=1), ""),
    ],
)
def test_the_control_program_is_told_why_a_scan_failed(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, error: Exception, said: str
) -> None:
    monkeypatch.setenv("DW_SQLITE_PATH", str(tmp_path / "live.db"))
    with pytest.raises(type(error)), cli._recorded("camp") as run:
        run.began()
        raise error
    with closing(Schedule(tmp_path / "auto-collector.db")) as kept:
        assert kept.last_runs()["scan:camp"][1:] == (False, said)
        assert kept._db.execute("select count(*) from running").fetchone() == (0,)
