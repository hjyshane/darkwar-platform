"""Whether somebody is playing on the very screen a scan is driving.

The owner, 2026-12-24: only touching the game screen of the account being scanned
may stop its scan, and the PC stays usable. `IdlePolicy.contends` asks something
wider: an emulator in front and any input anywhere on the PC, so raising the window
ended a scan, and so did reading our own dashboard beside it.

PLAY BEGINS with a mouse button going down on the game area of that one window: not
on its title bar or tool bar, another BlueStacks window, or a program lying over it.
IT GOES ON while the window stays in front and the PC gets input, which is how typing
and the wheel are noticed without asking which keys they were, and ends once that has
been quiet for a while.

Taps sent by adb never move the PC's mouse, so automation does not see itself.

Watched from a thread, because a click is shorter than the time between two taps.
"""

from __future__ import annotations

import ctypes
import threading
import time
from collections.abc import Callable
from typing import Any, Protocol

from dw_collector.ui_worker import instances
from dw_collector.ui_worker.idle import IdlePolicy, IdleUnavailableError, WindowsInputProbe

#: Between two looks at the mouse buttons. A quick click holds one for some 80 ms.
POLL_SECONDS = 0.02
#: Input this recent, with the game in front, is input to the game.
JUST_NOW = 0.5
#: How long a scan waits for players, all in all, before it gives up.
PATIENCE_SECONDS = 120.0
#: Somebody already playing when the watch begins clicks again within this long.
FIRST_LOOK = 10.0


class GameWindow(Protocol):
    """What the watch asks of the system."""

    def pressed(self) -> bool:
        """Whether a mouse button went down since the last time this was asked."""
        ...

    def on_game(self) -> bool:
        """Whether the mouse is over the game area of the window."""
        ...

    def in_front(self) -> bool: ...

    def idle_seconds(self) -> float: ...


class Watch:
    """Remembers when the game was last played by hand."""

    def __init__(
        self, window: GameWindow, quiet: float, clock: Callable[[], float] = time.monotonic
    ) -> None:
        self.window = window
        self.quiet = quiet
        self._clock = clock
        self._played: float | None = None
        self._blind: str | None = None
        self._over = threading.Event()

    def look(self) -> None:
        """One look. The buttons are asked every time, or an old click would be
        taken for one made where the mouse is now."""
        now = self._clock()
        begins = self.window.pressed() and self.window.on_game()
        if begins or (
            self._played is not None
            and now - self._played < self.quiet
            and self.window.idle_seconds() < JUST_NOW
            and self.window.in_front()
        ):
            self._played = now

    def begin(self, sleep: Callable[[float], None] = time.sleep) -> None:
        """Give a game that may be being played already the time to show it."""
        try:
            if self.window.in_front() and self.window.idle_seconds() < self.quiet:
                sleep(FIRST_LOOK)
        except IdleUnavailableError as exc:
            self._blind = str(exc)

    def playing(self) -> str | None:
        """Why the screen is somebody's, or None. Not being able to look is not
        a permission."""
        if self._blind is not None:
            return f"cannot tell whether the game is being played ({self._blind})"
        if self._played is None:
            return None
        ago = self._clock() - self._played
        return f"the game was played {ago:.0f}s ago" if ago < self.quiet else None

    def __enter__(self) -> Watch:
        self.window.pressed()  # a click made before now is not one on the game
        threading.Thread(target=self._keep_looking, daemon=True).start()
        return self

    def __exit__(self, *_exc: object) -> None:
        self._over.set()

    def _keep_looking(self) -> None:
        while not self._over.wait(POLL_SECONDS):
            try:
                self.look()
            except (IdleUnavailableError, OSError) as exc:
                self._blind = str(exc)
                return


def watch(title: str) -> Watch | None:
    """A watch on the window called `title`, or None where there is no gate or no
    one such window on this PC."""
    policy = IdlePolicy.from_env()
    if policy is None or getattr(ctypes, "windll", None) is None:
        return None
    pid = instances.player_pid(title)
    if pid is None:
        return None
    return Watch(PlayerWindow(pid), policy.minimum_idle_seconds)


class _Point(ctypes.Structure):
    _fields_ = (("x", ctypes.c_int32), ("y", ctypes.c_int32))


class _Rect(ctypes.Structure):
    _fields_ = (
        ("left", ctypes.c_int32),
        ("top", ctypes.c_int32),
        ("right", ctypes.c_int32),
        ("bottom", ctypes.c_int32),
    )


Box = tuple[int, int, int, int]
#: BlueStacks draws Android in a child window of this class.
GAME_CLASS = "plrNative"
_BUTTONS = (0x01, 0x02, 0x04)  # left, right, middle
_GA_ROOT = 2


def game_area(children: list[tuple[str, Box]], whole: Box) -> Box:
    """Where in the window the game is drawn, among its visible child windows.

    Without one of the known class the largest child, and without any the whole
    window: a scan then also waits for the title bar, but never misses a touch.
    """

    def size(box: Box) -> int:
        return (box[2] - box[0]) * (box[3] - box[1])

    known = [box for name, box in children if name.startswith(GAME_CLASS)]
    return max(known or [box for _, box in children], key=size, default=whole)


class PlayerWindow:  # pragma: no cover - Windows only
    """The emulator window of one HD-Player process."""

    def __init__(self, pid: int) -> None:
        self.pid = pid
        self._input = WindowsInputProbe()
        self._held = False
        # Handles of its own: the shared `windll` ones have other signatures.
        user32: Any = getattr(ctypes, "WinDLL")("user32")  # noqa: B009 - absent off Windows
        for name in ("WindowFromPoint", "GetAncestor", "GetForegroundWindow"):
            getattr(user32, name).restype = ctypes.c_void_p
        user32.WindowFromPoint.argtypes = [_Point]
        user32.GetAncestor.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
        user32.GetWindowThreadProcessId.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
        user32.GetWindowRect.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
        user32.IsWindowVisible.argtypes = [ctypes.c_void_p]
        user32.GetClassNameW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_int]
        user32.GetAsyncKeyState.restype = ctypes.c_int16
        self._callback = getattr(ctypes, "WINFUNCTYPE")(  # noqa: B009
            ctypes.c_int, ctypes.c_void_p, ctypes.c_void_p
        )
        user32.EnumChildWindows.argtypes = [ctypes.c_void_p, self._callback, ctypes.c_void_p]
        self._user32 = user32

    def _ours(self, window: int | None) -> bool:
        if not window:
            return False
        pid = ctypes.c_uint32()
        self._user32.GetWindowThreadProcessId(window, ctypes.byref(pid))
        return bool(pid.value == self.pid)

    def pressed(self) -> bool:
        # The low bit is a press since the last call, which a click between two
        # looks leaves behind. Another program may have taken it: then the high
        # bit, the button being down now, still tells.
        states = [self._user32.GetAsyncKeyState(button) for button in _BUTTONS]
        held = any(state & 0x8000 for state in states)
        went_down = any(state & 1 for state in states) or (held and not self._held)
        self._held = held
        return went_down

    def on_game(self) -> bool:
        at = _Point()
        if not self._user32.GetCursorPos(ctypes.byref(at)):
            return False  # the desktop is locked: nobody plays
        under = self._user32.WindowFromPoint(at)
        if not self._ours(under):
            return False
        left, top, right, bottom = self.area(self._user32.GetAncestor(under, _GA_ROOT))
        return bool(left <= at.x < right and top <= at.y < bottom)

    def _box(self, window: int) -> Box:
        rect = _Rect()
        self._user32.GetWindowRect(window, ctypes.byref(rect))
        return rect.left, rect.top, rect.right, rect.bottom

    def children(self, root: int) -> list[tuple[str, Box]]:
        found: list[tuple[str, Box]] = []

        def one(window: int, _data: int) -> int:
            if self._user32.IsWindowVisible(window):
                name = ctypes.create_unicode_buffer(256)
                self._user32.GetClassNameW(window, name, 256)
                found.append((name.value, self._box(window)))
            return 1

        self._user32.EnumChildWindows(root, self._callback(one), None)
        return found

    def area(self, root: int) -> Box:
        return game_area(self.children(root), self._box(root))

    def in_front(self) -> bool:
        return self._ours(self._user32.GetForegroundWindow())

    def idle_seconds(self) -> float:
        return self._input.idle_seconds()
