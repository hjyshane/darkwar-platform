"""The three camps: kept training T10, and sped up while Unit Training is on.

Measured on the collector's BlueStacks, 1080x1920, 2026-12-24.

NEVER PRESSED: the orange button left of Train and of Speed Up (Finish Now,
Complete). It costs rubies.
"""

from __future__ import annotations

from dw_collector.cloud.vision import Frame
from dw_collector.ui_worker import dots
from dw_collector.ui_worker.chores import IN_SHELTER, ChoreScreen
from dw_collector.ui_worker.goto_screen import Look

#: The drawer at the left edge, and its arrow to the fighters' camp. The camp's
#: ring opens by itself, and its window has all three camps as tabs.
DRAWER = (14, 816)
DRAWER_UP = Look("auto_drawer_training", (40, 820, 340, 940))
TO_CAMP = (498, 947)
CAMP_TRAIN = Look("auto_camp_train", (560, 980, 820, 1160))
CAMP_TABS = {"fighter": (292, 1818), "shooter": (616, 1818), "rider": (924, 1818)}
#: Stands where a camp trains, and in its place where it does not.
SPEED_UP = Look("auto_train_speed_up", (560, 1580, 940, 1720))
TRAIN = Look("auto_train_start", (560, 1580, 940, 1720))
#: The X of T10, last in the row and chosen when the window opens, with as many
#: soldiers as the camp takes.
TEN = Look("auto_train_ten", (780, 1360, 980, 1560))

SPEEDUPS_UP = Look("auto_speedup_title", (120, 560, 620, 660))
#: The game puts the training-only speedups first, chooses the one that fits best
#: and as many as fit, so pressing Use again is all there is to do.
USE = Look("auto_speedup_use", (400, 1240, 680, 1400))
#: Nine hours took three.
MAX_USES = 12


def open_training(screen: ChoreScreen) -> None:
    screen.reach(IN_SHELTER)
    # Just after the way in a tap on the drawer is lost, and what comes next
    # would land on the building behind it (2026-12-24).
    for _ in range(3):
        screen.pause(1.5)
        screen.client.tap(*DRAWER)
        if screen.wait_for(DRAWER_UP, 4.0) is not None:
            break
    else:
        raise screen.fail("the drawer with the camps did not open")
    screen.client.tap(*TO_CAMP)
    screen.client.tap(*screen.need(CAMP_TRAIN).center)
    screen.need(TEN)


def go_to_camp(screen: ChoreScreen, camp: str) -> None:
    screen.client.tap(*CAMP_TABS[camp])
    screen.pause(1.5)
    screen.need(TEN)


def is_idle(screen: ChoreScreen) -> bool:
    """Whether the camp on the screen trains nobody."""
    for _ in range(4):
        frame = screen.frame()
        if screen.locate(TRAIN, frame) is not None:
            return True
        if screen.locate(SPEED_UP, frame) is not None:
            return False
        screen.pause(1.0)
    raise screen.fail("neither Train nor Speed Up is on the camp's window")


def train(screen: ChoreScreen) -> None:
    """Take in who is trained and start as many T10 as the camp takes."""
    screen.press(TRAIN, SPEED_UP)


def finish(screen: ChoreScreen) -> int:
    """Speed the camp's training up until it is done. Returns the presses of Use."""
    if is_idle(screen):
        return 0
    screen.press(SPEED_UP, SPEEDUPS_UP)
    for used in range(1, MAX_USES + 1):
        screen.client.tap(*screen.need(USE).center)
        # The button is still as it was until the server answers.
        screen.pause(2.0)
        if screen.locate(SPEEDUPS_UP) is None:
            if not is_idle(screen):
                break
            return used
    raise screen.fail("the speedups did not finish the training")


# -- the event's page ----------------------------------------------------------

EVENT_UP = Look("auto_unit_training", (40, 20, 560, 110))
#: Survival Preparedness, where another tab is open: Events shows the last one.
PREP_TAB = Look("auto_prep_tab", (380, 1740, 580, 1880))
#: The number on that tab: what is there to take.
PREP_BADGE = (535, 1745, 590, 1795)
#: The chests' middles, and what the lid leaves open once one is taken.
CHEST_X = (260, 538, 816)
CHEST_Y = 745
OPENED = "auto_prep_opened"
#: The line under the chests, green as far as the points go: read just before
#: each chest's coin.
LINE_Y = 808
BEFORE_COIN = 38
#: The box at the top left, which fills with the chests taken.
BOX = (168, 445)


def open_event(screen: ChoreScreen) -> None:
    """From the map to Unit Training's page."""
    screen.client.tap(*screen.need(dots.EVENTS).center)
    screen.pause(3.0)
    if screen.wait_for(EVENT_UP, 3.0) is not None:
        return
    for _ in range(2):
        screen.client.swipe(*dots.STRIP_LEFT)
        screen.pause(1.0)
    screen.press(PREP_TAB, EVENT_UP)


def is_taken(screen: ChoreScreen, chest: int, frame: Frame) -> bool:
    x = CHEST_X[chest]
    return screen.locate(Look(OPENED, (x - 20, 630, x + 90, 740)), frame) is not None


def is_earned(frame: Frame, chest: int) -> bool:
    assert frame.rgb is not None
    red, green, blue = (int(v) for v in frame.rgb[LINE_Y, CHEST_X[chest] - BEFORE_COIN])
    return green - red > 25 and green - blue > 60


def has_badge(frame: Frame) -> bool:
    return dots.red_pixels(frame, PREP_BADGE) >= dots.DOT_PIXELS


def take_chests(screen: ChoreScreen) -> tuple[int, bool]:
    """Take what the page's number stands for: how many chests are taken by now,
    and whether the box was too. One press on a chest takes every earned one."""
    for chest in range(len(CHEST_X)):
        frame = screen.frame()
        if not has_badge(frame):
            break
        if is_earned(frame, chest) and not is_taken(screen, chest, frame):
            screen.client.tap(CHEST_X[chest], CHEST_Y)
            dots.dismiss(screen)
    box = has_badge(screen.frame())
    if box:
        screen.client.tap(*BOX)
        dots.dismiss(screen)
    screen.need(EVENT_UP)
    frame = screen.frame()
    return sum(is_taken(screen, chest, frame) for chest in range(len(CHEST_X))), box


__all__ = [
    "CAMP_TABS",
    "finish",
    "go_to_camp",
    "is_idle",
    "open_event",
    "open_training",
    "take_chests",
    "train",
]
