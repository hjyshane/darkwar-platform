"""Bring back a BlueStacks window whose picture has gone black (ADR-0003).

When the graphics driver hangs, Windows resets it and BlueStacks never draws
again: adb answers, the game runs, every screenshot is black. Starting the game
again does not help; only the window itself, closed and opened, does. It cost
the mini PC 1.3, 2.1 and 4.1 hours on 2026-12-24, 25 and 26, until somebody
looked.

WHICH WINDOW is the whole danger here: the main account's may be open beside it.
The process that is ended has to carry the allowed title AND own the very adb
port the guard accepted, and the instance that is started has to be the only one
installed under that title. Anything less certain ends nothing.
"""

from __future__ import annotations

import subprocess
import time
from collections.abc import Callable
from contextlib import suppress
from pathlib import Path

import numpy as np

from dw_collector.cloud.schedule import Schedule
from dw_collector.ui_worker import instances
from dw_collector.ui_worker.adb import AdbClient, AdbError

HD_PLAYER = Path(r"C:\Program Files\BlueStacks_nxt\HD-Player.exe")
#: The brightest a black screenshot gets. The hangs left pure zeros.
BLACK = 4
#: The game can be black for a moment while it loads.
LOOKS = 6
BETWEEN_LOOKS = 5.0
#: The window takes half a minute to start and the game two more to its map.
AGAIN_SECONDS = 1800.0
#: After so many in a day a restart is no cure, and a person has to look.
MAX_A_DAY = 4
_DAY = 86400.0
#: In the schedule while a window closed here has not been seen well again.
OWED = "_emulator_owed"
#: How long it may take to close by itself, and then to be gone once ended.
CLOSES_IN = 20.0
GONE_IN = 15.0

_NO_WINDOW = 0x08000000  # CREATE_NO_WINDOW
_NEW_GROUP = 0x00000200  # CREATE_NEW_PROCESS_GROUP


class BlackScreenError(AdbError):
    """The picture is black and nothing here may, or can, bring it back now."""


def looks_black(client: AdbClient) -> bool:
    _, _, pixels = client.screencap_raw()
    rgba = np.frombuffer(pixels, dtype=np.uint8).reshape(-1, 4)
    return bool(rgba[:, :3].max() <= BLACK)


def stays_black(client: AdbClient, sleep: Callable[[float], None] = time.sleep) -> bool:
    """Whether every one of LOOKS screenshots is black. One picture settles it,
    so a screen that is well costs a single look."""
    for look in range(LOOKS):
        if look:
            sleep(BETWEEN_LOOKS)
        if not looks_black(client):
            return False
    return True


def _slots(history: Schedule) -> dict[str, float]:
    names = [f"_emulator_restart_{n}" for n in range(MAX_A_DAY)]
    return {name: history.ready_at(name) for name in names}


def why_not(history: Schedule, now: float) -> str | None:
    """Why the window is not to be restarted (again) now, or None."""
    tried = _slots(history).values()
    if now - max(tried) < AGAIN_SECONDS:
        return "it was restarted less than half an hour ago"
    if now - min(tried) < _DAY:
        return f"it was restarted {MAX_A_DAY} times in a day already"
    return None


def remember(history: Schedule, now: float) -> None:
    """Count a restart, in place of the oldest one."""
    slots = _slots(history)
    history.succeeded(min(slots, key=lambda name: slots[name]), now, 0.0)


def _instance(window: str) -> str:
    """What BlueStacks calls the window's instance, if just one has that title."""
    names = instances.installed_as(window)
    if len(names) != 1:
        msg = f"{len(names)} BlueStacks instances are called {window!r}"
        raise BlackScreenError(msg)
    return names[0]


def _process(window: str, serial: str) -> int:
    """The window's process, if it is also the one behind `serial`."""
    pid = instances.player_pid(window)
    port = serial.rpartition(":")[2]
    if pid is None or not port.isdigit() or int(port) not in instances.listening_ports(pid):
        msg = f"the process of window {window!r} could not be told for sure"
        raise BlackScreenError(msg)
    return pid


def _gone(pid: int, seconds: float, sleep: Callable[[float], None]) -> bool:
    for _ in range(int(seconds)):
        if not instances.player_runs(pid):
            return True
        sleep(1.0)
    return not instances.player_runs(pid)


def _taskkill(pid: int, *how: str) -> None:
    # Whether it worked is seen by the process being gone, not by the answer.
    with suppress(subprocess.TimeoutExpired):
        subprocess.run(
            ["taskkill", "/PID", str(pid), *how],
            capture_output=True,
            timeout=20.0,
            check=False,
            creationflags=_NO_WINDOW,
        )


def _open(name: str, player: Path) -> None:
    subprocess.Popen(
        [str(player), "--instance", name],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        # `auto` ends long before the window does.
        creationflags=_NEW_GROUP,
        close_fds=True,
    )


def _openable(window: str, player: Path) -> str:
    """The instance to start for `window`, or raise."""
    if instances.is_main(window):
        msg = f"{window!r} is the main account's window"
        raise BlackScreenError(msg)
    if not player.exists():
        msg = f"BlueStacks is not at {player}"
        raise BlackScreenError(msg)
    return _instance(window)


def owed(history: Schedule) -> bool:
    """Whether the window was closed here and has not been seen well since. One
    that a person closed is not, and stays closed."""
    return history.ready_at(OWED) > 0 and not history.is_disabled(OWED)


def settle(history: Schedule) -> None:
    """The window is there again, or a person is at it."""
    if history.ready_at(OWED) > 0:
        history.succeeded(OWED, 0.0, 0.0)


def _game_is_due(history: Schedule) -> None:
    """The next run is to start the game in the new window, however lately it was
    started in the old one."""
    from dw_collector.ui_worker.auto import LOST

    history.succeeded("_restart", 0.0, 0.0)
    history.succeeded(LOST, 0.0, 0.0)


def reopen(window: str, history: Schedule, now: float, *, player: Path = HD_PLAYER) -> None:
    """Open a window that `restart` closed and that did not come back: the run was
    cut off, or BlueStacks ended again. Given up after three tries in a row."""
    history.failed(OWED, now, "did not come back")
    _game_is_due(history)
    _open(_openable(window, player), player)


def restart(
    client: AdbClient,
    window: str,
    history: Schedule,
    *,
    player: Path = HD_PLAYER,
    sleep: Callable[[float], None] = time.sleep,
) -> None:
    """Close this one BlueStacks window and open it again.

    Everything that could go wrong is looked at before anything is ended: a
    window that cannot be started again is left as it is.
    """
    # The kill switch and the denylist, as for any tap.
    serial = client.policy.check_target(client.serial)
    name, pid = _openable(window, player), _process(window, serial)
    # Without it the window is ended as by a power cut.
    with suppress(AdbError, subprocess.TimeoutExpired):
        client.flush()
    # Before it is closed: this run may not live to open it again.
    history.succeeded(OWED, time.time(), 0.0)
    _game_is_due(history)
    _taskkill(pid)
    if not _gone(pid, CLOSES_IN, sleep):
        _taskkill(pid, "/F")
        if not _gone(pid, GONE_IN, sleep):
            msg = f"BlueStacks window {window!r} would not close"
            raise BlackScreenError(msg)
    # Let go of the instance's disk before it is opened again.
    sleep(3.0)
    _open(name, player)
