"""The clipboard's Daily Tasks: what is finished is taken, with its chests.

One press on Quick Claim takes every finished task and then each chest that the
points now reach; each opens a window of its own.

Measured on the collector's BlueStacks, 1080x1920, 2026-12-25: seven tasks and
the chest at 20 points came at one press, and the button was gone.

NEVER PRESSED: Go, which starts a task; a chest, which Quick Claim takes; the
other two tabs' rewards.
"""

from __future__ import annotations

from dw_collector.ui_worker.chores import (
    CONGRATS,
    GLIMPSE,
    IN_SHELTER,
    TAP_AWAY,
    TASKS_X,
    ChoreScreen,
)
from dw_collector.ui_worker.goto_screen import Look

#: Without its corner, where the number of finished tasks comes and goes.
CLIPBOARD = Look("auto_tasks", (0, 1600, 110, 1740))
#: The title of the open tab, and the tab itself while another one is open.
DAILY_UP = Look("auto_daily_title", (300, 290, 780, 390))
DAILY_TAB = Look("auto_daily_tab", (640, 1590, 910, 1700))
CLAIM = Look("auto_daily_claim", (340, 1420, 740, 1560))
#: The tasks' window and one for each of the five chests, at most.
MAX_WINDOWS = 6


def claim(screen: ChoreScreen) -> bool:
    """Take what is finished; False where nothing is."""
    screen.reach(IN_SHELTER)
    screen.press(CLIPBOARD, TASKS_X)
    screen.pause(1.0)
    if screen.locate(DAILY_UP) is None:
        screen.press(DAILY_TAB, DAILY_UP)
    if screen.wait_for(CLAIM, GLIMPSE) is None:
        return False
    screen.client.tap(*screen.need(CLAIM).center)
    screen.need(CONGRATS)
    for _ in range(MAX_WINDOWS):
        screen.client.tap(*TAP_AWAY)
        screen.pause(1.5)
        if screen.wait_for(CONGRATS, GLIMPSE) is None:
            break
    screen.need(DAILY_UP)
    if screen.locate(CLAIM) is not None:
        raise screen.fail("pressed Quick Claim and it is still there")
    return True


__all__ = ["claim"]
