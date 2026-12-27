"""The Research Center: what is finished is taken in. Nothing new is begun.

The shelter's drawer has a line for each of the two research queues. A finished
one says "Done" and has a green check in place of its arrow; one press on the
check takes it in and opens the page of its tech.

Measured on the collector's BlueStacks, 1080x1920, 2026-12-27.

NEVER PRESSED: anything on that page or in the window the arrow opens, where a
tech, Speed Up and Unlock are. A drawer left open lies over the icons at the
map's left edge, and going back to the map does not close it.
"""

from __future__ import annotations

from dw_collector.ui_worker.chores import GLIMPSE, IN_SHELTER, ChoreScreen
from dw_collector.ui_worker.goto_screen import Look
from dw_collector.ui_worker.training import DRAWER

#: "Tech Research", over the two lines. Only here are they where DONE looks.
DRAWER_UP = Look("auto_drawer_research", (40, 1160, 300, 1240))
#: The check, without the red dot at its corner. The arrow has the same frame.
DONE = Look("auto_research_done", (440, 1220, 560, 1410))
#: The handle, while the drawer is open.
DRAWER_SHUT = (570, 817)
QUEUES = 2


def _open_drawer(screen: ChoreScreen) -> None:
    screen.reach(IN_SHELTER)
    # Just after the way in a tap on the drawer is lost.
    for _ in range(3):
        screen.pause(1.5)
        if screen.locate(DRAWER_UP) is not None:
            return
        screen.client.tap(*DRAWER)
        if screen.wait_for(DRAWER_UP, 4.0) is not None:
            return
    raise screen.fail("the drawer with the research did not open")


def shut_drawer(screen: ChoreScreen) -> None:
    for _ in range(3):
        if screen.locate(DRAWER_UP) is None:
            return
        screen.client.tap(*DRAWER_SHUT)
        screen.pause(1.5)
    raise screen.fail("the drawer with the research did not close")


def claim(screen: ChoreScreen) -> int:
    """Take in what is finished; how many it was."""
    _open_drawer(screen)
    took = 0
    while (done := screen.wait_for(DONE, GLIMPSE)) is not None:
        if took >= QUEUES:
            still = screen.fail("pressed the check and the research is still not taken in")
            shut_drawer(screen)
            raise still
        screen.client.tap(*done.center)
        screen.pause(2.0)
        took += 1
        _open_drawer(screen)
    shut_drawer(screen)
    return took


__all__ = ["DRAWER_UP", "claim", "shut_drawer"]
