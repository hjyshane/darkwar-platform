"""Nothing to look at is a rest, not a fault: a closed BlueStacks, a closed game.

On 2026-12-24 five chores were switched off for three failures each, all of them
pictures of the emulator's home screen.
"""

from __future__ import annotations

import subprocess
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import cast

import pytest
from typer.testing import CliRunner

from dw_collector import automation_state
from dw_collector.cloud.schedule import Schedule
from dw_collector.ui_worker import __main__ as cli
from dw_collector.ui_worker import auto, instances
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker.account_state import AccountState
from dw_collector.ui_worker.accounts import Account
from dw_collector.ui_worker.adb import AdbClient, AdbError
from dw_collector.ui_worker.goto_screen import ScreenError
from dw_collector.ui_worker.instances import is_closed

STEPS = ("alliance_gift_claim", "alliance_tech_donate")
HEAD = '"Image Name","PID","Session Name","Session#","Mem Usage","Status","User Name","CPU Time","Window Title"\n'  # noqa: E501


def _row(title: str) -> str:
    return f'"HD-Player.exe","42","Console","1","6,064 K","Running","PC\\me","2:22:42","{title}"\n'


@pytest.mark.parametrize(
    ("answer", "closed"),
    [
        ("INFO: No tasks are running which match the specified criteria.\n", True),
        (HEAD + _row("another"), True),
        (HEAD + _row("collector 2"), True),
        (HEAD + _row("another") + _row("Collector "), False),
        # Perhaps ours, starting.
        (HEAD + _row("N/A"), False),
        ("", False),
        (None, False),
    ],
)
def test_a_window_is_closed_only_when_that_is_seen(
    monkeypatch: pytest.MonkeyPatch, answer: str | None, closed: bool
) -> None:
    def run(argv: list[str], timeout: float = 20.0) -> subprocess.CompletedProcess[str]:
        if answer is None:
            raise subprocess.TimeoutExpired(argv, timeout)
        return subprocess.CompletedProcess(argv, 0, answer, "")

    monkeypatch.setattr(instances.shutil, "which", lambda name: name)
    monkeypatch.setattr(instances, "_run", run)
    assert is_closed("collector") is closed


def test_without_tasklist_nothing_is_said_to_be_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(instances.shutil, "which", lambda name: None)
    assert not is_closed("collector")


@pytest.fixture
def folder(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setenv("DW_SQLITE_PATH", str(tmp_path / "live.db"))
    monkeypatch.setenv("DW_ENV_FILE", str(tmp_path / "none.env"))
    monkeypatch.delenv("DW_UI_INSTANCE", raising=False)
    monkeypatch.delenv("DW_UI_KILL_SWITCH_FILE", raising=False)
    monkeypatch.setattr(cli, "_instance", None)
    monkeypatch.setattr(cli, "installed", dict)
    monkeypatch.setattr(cli, "_free_seconds", lambda now: 3600.0)
    return tmp_path


def test_nothing_runs_on_a_closed_window(folder: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def reached(*_: object) -> None:
        raise AssertionError("looked for the emulator")

    monkeypatch.setattr(instances, "is_closed", lambda title: title == "collector")
    monkeypatch.setattr(cli, "_resolve", reached)
    monkeypatch.setattr(cli, "_requested_scans", reached)

    def ends(*argv: str) -> int:
        result = CliRunner().invoke(cli.app, list(argv))
        assert "is closed: resting" in result.output, result.output
        return result.exit_code

    # By the clock it is a rest...
    assert [ends("auto"), ends("chore", "alliance"), ends("map-scan")] == [0, 0, 0]
    # ...and what somebody asked for was not done.
    assert ends("auto", "--only", "mail_claim") == 2
    assert ends("chore", "alliance", "--now") == 2
    assert ends("map-scan", "--now") == 2
    # It may have crashed, so the heartbeat still says it (0439).
    stopped = automation_state.stopped(folder)
    assert stopped is not None
    assert "is closed" in stopped["reason"]


class Emulator:
    """An emulator whose game runs, or not, or that has stopped answering."""

    def __init__(self, *running: bool | None) -> None:
        self.running = list(running)

    def is_running(self, package: str) -> bool:
        now = self.running.pop(0) if len(self.running) > 1 else self.running[0]
        if now is None:
            raise AdbError("device offline")
        return now

    def screencap_raw(self) -> tuple[int, int, bytes]:
        return 1, 1, b"\x50\x50\x50\xff"


def _chore(
    folder: Path, monkeypatch: pytest.MonkeyPatch, emulator: Emulator, enable: bool = False
) -> int:
    """Run the alliance chore, which fails at every step; how often it was tried."""
    tried: list[object] = []

    def fail(screen: object, steps: tuple[tuple[str, object], ...], skip: frozenset[str]) -> object:
        tried.append(skip)
        return [ch.Outcome(name, False, "lost") for name, _ in steps if name not in skip]

    monkeypatch.setattr(ch, "run_chore", fail)
    with pytest.raises(cli._StoppedError):
        cli._do_chore(cast(AdbClient, emulator), "alliance", folder, folder, enable)
    return len(tried)


def _off(folder: Path) -> list[str]:
    history = Schedule(folder / "chores.db")
    try:
        return [step for step in STEPS if history.is_disabled(step)]
    finally:
        history.close()


def test_a_closed_game_switches_no_chore_off(folder: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    for _ in range(4):
        assert _chore(folder, monkeypatch, Emulator(False)) == 0
        # It went away meanwhile, or BlueStacks did.
        assert _chore(folder, monkeypatch, Emulator(True, False)) == 1
        assert _chore(folder, monkeypatch, Emulator(True, None)) == 1
    assert _off(folder) == []
    for _ in range(3):
        _chore(folder, monkeypatch, Emulator(True))
    assert _off(folder) == list(STEPS)
    # Asked for by a person, it is on again also while the game is not there.
    _chore(folder, monkeypatch, Emulator(False), enable=True)
    assert _off(folder) == []


def test_a_routine_whose_game_went_away_stays_due(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(turn: auto.Turn) -> auto.Done:
        raise ScreenError("lost")

    class Screen:
        def time_left(self) -> float:
            return 100.0

    monkeypatch.setattr(auto, "to_map", lambda screen: None)
    monkeypatch.setitem(auto.ROUTINES, "mail_claim", fail)
    history = Schedule(tmp_path / "a.db")
    account = Account("collector", "1", 580, routines=frozenset({"mail_claim"}))
    now = datetime(2026, 12, 26, 12, tzinfo=UTC)
    turn = auto.Turn(cast(ch.ChoreScreen, Screen()), account, AccountState(), now, (), history)

    def run(game_is_up: Callable[[], bool]) -> str:
        return auto.run_due(turn, history, now.timestamp, "mail_claim", game_is_up)[0].detail

    for _ in range(4):
        assert "the game cannot be seen" in run(lambda: False)
    assert history.is_due("mail_claim", now.timestamp())
    for _ in range(3):
        assert run(lambda: True) == "lost"
    assert history.is_disabled("mail_claim")
    history.close()
