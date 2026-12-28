"""A black screen, and which window may be ended for it."""

from __future__ import annotations

import json
import subprocess
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from dw_collector.cloud.schedule import Schedule
from dw_collector.ui_worker import __main__ as cli
from dw_collector.ui_worker import emulator, instances, load
from dw_collector.ui_worker.adb import AdbClient, AdbError
from dw_collector.ui_worker.emulator import BlackScreenError
from dw_collector.ui_worker.guard import AdbGuardError, AdbPolicy
from dw_collector.ui_worker.scan_requests import ScanRequest

SERIAL = "127.0.0.1:5555"
OURS, MAIN = 42, 99
BLACK, PICTURE = b"\0\0\0\xff" * 4, b"\0\0\0\xff" * 3 + b"\0\x50\0\xff"
CONF = 'bst.instance.Pie64.display_name="collector"\nbst.instance.Pie64_1.display_name="main"\n'


class Client(AdbClient):
    def __init__(self, *screens: bytes, kill_switch: Path | None = None) -> None:
        policy = AdbPolicy(
            collector_serial=SERIAL,
            denylist=frozenset({"127.0.0.1:5565"}),
            enumerated=True,
            kill_switch_file=kill_switch,
        )
        super().__init__(policy=policy, serial=SERIAL, dry_run=True)
        self.screens = list(screens)
        self.looks = 0

    def screencap_raw(self) -> tuple[int, int, bytes]:
        self.looks += 1
        return 2, 2, self.screens.pop(0) if len(self.screens) > 1 else self.screens[0]


class Pc:
    """Two windows: ours, and the main account's beside it."""

    def __init__(self, *, closes: bool = True, dies: bool = True) -> None:
        self.windows = {OURS: "collector", MAIN: "main"}
        self.ports = {OURS: [5555], MAIN: [5565]}
        self.closes, self.dies = closes, dies
        self.killed: list[tuple[int, tuple[str, ...]]] = []
        self.started: list[list[str]] = []

    def taskkill(self, pid: int, *how: str) -> None:
        self.killed.append((pid, how))
        if self.dies if how else self.closes:
            self.windows.pop(pid, None)

    def start(self, argv: list[str], **_: Any) -> None:
        self.started.append(argv)


@pytest.fixture
def player(tmp_path: Path) -> Path:
    path = tmp_path / "HD-Player.exe"
    path.touch()
    return path


def _on(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, pc: Pc, conf: str = CONF) -> None:
    (tmp_path / "bluestacks.conf").write_text(conf, encoding="utf-8")
    monkeypatch.setattr(instances, "CONF", tmp_path / "bluestacks.conf")
    monkeypatch.setattr(instances, "players", lambda: list(pc.windows.items()))
    monkeypatch.setattr(instances, "player_runs", lambda pid: pid in pc.windows)
    monkeypatch.setattr(instances, "listening_ports", lambda pid: pc.ports[pid])
    monkeypatch.setattr(emulator, "_taskkill", pc.taskkill)
    monkeypatch.setattr(emulator.subprocess, "Popen", pc.start)


def _restart(client: Client, player: Path, window: str = "collector") -> None:
    history = Schedule(player.parent / "a.db")
    try:
        emulator.restart(client, window, history, player=player, sleep=lambda _: None)
    finally:
        history.close()


def _owed(folder: Path) -> bool:
    history = Schedule(folder / "a.db")
    try:
        return emulator.owed(history)
    finally:
        history.close()


def test_one_picture_is_enough_to_leave_it_be() -> None:
    client = Client(PICTURE)
    assert not emulator.stays_black(client, lambda _: None)
    assert client.looks == 1
    # The game loading.
    assert not emulator.stays_black(Client(BLACK, BLACK, PICTURE), lambda _: None)


def test_black_all_along_is_a_dead_picture() -> None:
    client = Client(BLACK)
    assert emulator.stays_black(client, lambda _: None)
    assert client.looks == emulator.LOOKS


def test_only_our_window_is_closed_and_opened(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, player: Path
) -> None:
    pc = Pc()
    _on(monkeypatch, tmp_path, pc)
    _restart(Client(BLACK), player)
    assert pc.killed == [(OURS, ())]
    assert pc.started == [[str(player), "--instance", "Pie64"]]


def test_a_window_that_does_not_close_is_ended(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, player: Path
) -> None:
    pc = Pc(closes=False)
    _on(monkeypatch, tmp_path, pc)
    _restart(Client(BLACK), player)
    assert pc.killed == [(OURS, ()), (OURS, ("/F",))]
    assert len(pc.started) == 1


def test_one_that_cannot_be_ended_is_not_opened_twice(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, player: Path
) -> None:
    pc = Pc(closes=False, dies=False)
    _on(monkeypatch, tmp_path, pc)
    with pytest.raises(BlackScreenError, match="would not close"):
        _restart(Client(BLACK), player)
    assert pc.started == []


def test_nothing_is_ended_in_doubt(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, player: Path
) -> None:
    def refused(pc: Pc, match: str, conf: str = CONF, **how: Any) -> None:
        _on(monkeypatch, tmp_path, pc, conf)
        with pytest.raises((BlackScreenError, AdbGuardError), match=match):
            _restart(how.pop("client", Client(BLACK)), how.pop("path", player), **how)
        assert (pc.killed, pc.started) == ([], [])
        assert not _owed(tmp_path)

    # The title names one process, the port another.
    crossed = Pc()
    crossed.ports = {OURS: [5575], MAIN: [5555]}
    refused(crossed, "could not be told")
    # Two windows with the title.
    twice = Pc()
    twice.windows[43] = "Collector"
    refused(twice, "could not be told")
    # Two instances with it, one of them closed: which to open again?
    refused(Pc(), "2 BlueStacks instances", CONF.replace('"main"', '"collector"'))
    refused(Pc(), "0 BlueStacks instances", "")
    refused(Pc(), "is not at", path=tmp_path / "nowhere.exe")
    refused(Pc(), "main account", window="WonderedOffDuck")
    switch = tmp_path / "stop"
    switch.touch()
    refused(Pc(), "kill switch", client=Client(BLACK, kill_switch=switch))


def test_restarts_are_apart_and_few_in_a_day(tmp_path: Path) -> None:
    history = Schedule(tmp_path / "a.db")
    now = 1_800_000_000.0
    for _ in range(emulator.MAX_A_DAY):
        assert emulator.why_not(history, now) is None
        emulator.remember(history, now)
        assert "half an hour" in str(emulator.why_not(history, now + 60))
        now += emulator.AGAIN_SECONDS
    assert "in a day" in str(emulator.why_not(history, now))
    # The first of them is a day old before the others are.
    assert emulator.why_not(history, 1_800_000_000.0 + 86_400) is None
    history.close()


def test_a_black_screen_brings_the_window_back_and_the_game_soon_after(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    restarted: list[str] = []
    monkeypatch.setattr(emulator, "BETWEEN_LOOKS", 0.0)
    monkeypatch.setattr(emulator, "restart", lambda client, window, _: restarted.append(window))
    history = Schedule(tmp_path / "a.db")
    assert not cli._brought_back(Client(PICTURE), "collector", history, tmp_path)
    assert restarted == []
    assert cli._brought_back(Client(BLACK), "collector", history, tmp_path)
    assert restarted == ["collector"]
    assert history.last_runs()["emulator_restart"][1]
    # Still black two minutes later: said, not done again.
    with pytest.raises(AdbError, match="is black, and it was restarted"):
        cli._brought_back(Client(BLACK), "collector", history, tmp_path)
    assert restarted == ["collector"]
    lines = (tmp_path / load.BLACK_SCREENS).read_text(encoding="utf-8").splitlines()
    assert [json.loads(line)["what"] for line in lines] == ["restarted", "left as it is"]
    history.close()


def test_a_restart_that_fails_counts_too(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    def fail(*_: object) -> None:
        raise BlackScreenError("would not close")

    monkeypatch.setattr(emulator, "BETWEEN_LOOKS", 0.0)
    monkeypatch.setattr(emulator, "restart", fail)
    history = Schedule(tmp_path / "a.db")
    with pytest.raises(BlackScreenError, match="would not close"):
        cli._brought_back(Client(BLACK), "collector", history, tmp_path)
    assert emulator.why_not(history, datetime.now(UTC).timestamp()) is not None
    assert history.last_runs()["emulator_restart"][1:] == (False, "would not close")
    history.close()


def test_a_black_screen_is_no_fault_of_a_chore(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(Client, "is_running", lambda self, package: True)
    assert cli._can_be_seen(Client(PICTURE))
    assert not cli._can_be_seen(Client(BLACK))


def test_a_window_closed_here_is_opened_again_by_a_later_run(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, player: Path
) -> None:
    pc = Pc()
    _on(monkeypatch, tmp_path, pc)
    monkeypatch.setattr(emulator, "HD_PLAYER", player)
    monkeypatch.setattr(emulator.reopen, "__kwdefaults__", {"player": player})
    monkeypatch.setattr(instances, "is_closed", lambda title: title not in pc.windows.values())
    history = Schedule(tmp_path / "auto-collector.db")

    def cut_off(argv: list[str], **_: Any) -> None:
        raise OSError("no")

    monkeypatch.setattr(emulator.subprocess, "Popen", cut_off)
    history.succeeded("_restart", 1_800_000_000.0, 0.0)
    with pytest.raises(OSError, match="no"):
        emulator.restart(Client(BLACK), "collector", history, player=player, sleep=lambda _: None)
    assert "collector" not in pc.windows.values()
    # The game's own half hour does not keep it closed in the new window...
    assert history.ready_at("_restart") == 0.0
    # ...nor when it was started in between.
    history.succeeded("_restart", 1_800_000_000.0, 0.0)

    monkeypatch.setattr(emulator.subprocess, "Popen", pc.start)
    # It does not stay open: three tries, and then a person has to look.
    assert [cli._reopened("collector", tmp_path) for _ in range(4)] == [True, True, True, False]
    assert pc.started == [[str(player), "--instance", "Pie64"]] * 3
    assert history.ready_at("_restart") == 0.0
    history.close()


def test_a_window_a_person_closed_stays_closed(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, player: Path
) -> None:
    pc = Pc()
    _on(monkeypatch, tmp_path, pc)
    monkeypatch.setattr(emulator.reopen, "__kwdefaults__", {"player": player})
    monkeypatch.setattr(instances, "is_closed", lambda title: True)
    assert not cli._reopened("collector", tmp_path)
    history = Schedule(tmp_path / "auto-collector.db")
    # Restarted here, seen well since, and closed by hand after that.
    emulator.restart(Client(BLACK), "collector", history, player=player, sleep=lambda _: None)
    assert emulator.owed(history)
    assert not cli._brought_back(Client(PICTURE), "collector", history, tmp_path)
    started = len(pc.started)
    assert not cli._reopened("collector", tmp_path)
    assert len(pc.started) == started
    history.close()


def test_a_person_who_sat_down_meanwhile_keeps_the_window(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    def reached(*_: object) -> None:
        raise AssertionError("restarted under somebody's hands")

    monkeypatch.setattr(emulator, "BETWEEN_LOOKS", 0.0)
    monkeypatch.setattr(emulator, "restart", reached)
    monkeypatch.setattr(cli, "_in_use", lambda: "somebody is at it")
    history = Schedule(tmp_path / "a.db")
    assert cli._brought_back(Client(BLACK), "collector", history, tmp_path)
    assert emulator.why_not(history, datetime.now(UTC).timestamp()) is None
    history.close()


def test_another_account_does_not_reset_the_restart_limit(tmp_path: Path) -> None:
    history = Schedule(tmp_path / "a.db")
    emulator.remember(history, 1_800_000_000.0)
    history.succeeded("mail_claim", 1_800_000_000.0, 60.0)
    history.forget()
    assert emulator.why_not(history, 1_800_000_060.0) is not None
    assert history.ready_at("mail_claim") == 0.0
    history.close()


@pytest.mark.parametrize(
    ("answer", "runs"),
    [
        ('"HD-Player.exe","42","Console","1","6,064 K"\n', True),
        ("INFO: No tasks are running which match the specified criteria.\n", False),
        # No answer is no proof that it is gone.
        ("", True),
        (None, True),
    ],
)
def test_a_player_is_gone_only_when_that_is_seen(
    monkeypatch: pytest.MonkeyPatch, answer: str | None, runs: bool
) -> None:
    def run(argv: list[str], timeout: float = 20.0) -> subprocess.CompletedProcess[str]:
        if answer is None:
            raise subprocess.TimeoutExpired(argv, timeout)
        return subprocess.CompletedProcess(argv, 0, answer, "")

    monkeypatch.setattr(instances, "_run", run)
    assert instances.player_runs(42) is runs


def test_a_requested_map_waits_for_a_black_screen(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    def reached(*_: object, **__: object) -> str:
        raise AssertionError("scanned a black screen")

    monkeypatch.setattr(cli, "_wanted_map", lambda history: ScanRequest(577, 1.0))
    monkeypatch.setattr(cli, "_resolve_noted", lambda *_: (None, SERIAL))
    monkeypatch.setattr(cli, "AdbClient", lambda **_: Client(BLACK))
    monkeypatch.setattr(cli, "_duel_map", reached)
    assert not cli._requested_scans("adb", tmp_path)
