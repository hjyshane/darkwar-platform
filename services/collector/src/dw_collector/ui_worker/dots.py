"""What the red dots on the map lead to: opened, and what is free there taken.

A dot only says where to look. What is pressed is a button known to give and
never to sell; a dot that leads to anything else is left and reported, so the
owner sees that there is something new.

Measured on the collector's BlueStacks, 1080x1920, 2026-12-23.

NEVER PRESSED: Go Unlock and Claim Again (the pass is sold there), the bins on
the season buildings, a recruit, a wheel, any price. The dot on Heroes is
ignored, by the owner's word.
"""

from __future__ import annotations

from collections.abc import Callable

import numpy as np

from dw_collector.cloud.vision import Frame, Match
from dw_collector.ui_worker.chores import CONGRATS, GLIMPSE, ON_MAP, TAP_AWAY, ChoreScreen
from dw_collector.ui_worker.goto_screen import Look

_COLUMN = (960, 120, 1080, 800)
REWARDS = Look("auto_dot_rewards", (120, 1490, 480, 1600))
GRID = Look("auto_dot_grid", (0, 1160, 110, 1260))
PREMIUM = Look("auto_dot_premium", _COLUMN)
EVENTS = Look("auto_dot_events", _COLUMN)
SEASON = Look("auto_dot_season", _COLUMN)

BATTLE_UP = Look("auto_dot_battle_title", (330, 380, 750, 500))
BATTLE_CLAIM = Look("auto_dot_battle_claim", (380, 1430, 700, 1550))
GRID_UP = Look("auto_dot_season_title", (240, 10, 840, 100))
COLLECT = Look("auto_dot_collect", (840, 1560, 1060, 1690))
PASS_CLAIM = Look("auto_dot_pass_claim", (860, 1580, 1060, 1720))
ISLAND_UP = Look("auto_dot_island_title", (330, 10, 750, 100))
ONI_CARD = Look("auto_dot_oni_card", (60, 1200, 1040, 1735))
ONI_UP = Look("auto_dot_oni_title", (60, 140, 600, 240))

#: From an icon's or a button's top left corner to where its dot is.
ICON_DOT = (44, -18, 74, 18)
BUTTON_DOT = (-90, -20, 0, 40)
#: From the card's name to the badge on its top right corner.
CARD_DOT = (384, -322, 436, -270)
#: The two donation chests: the badge, and where to tap.
CHESTS = (((345, 1285, 410, 1345), (320, 1370)), ((775, 1285, 840, 1345), (750, 1370)))
#: A dot on the map has 304 red pixels, a badge 420 to 520.
DOT_PIXELS = 200

#: The tabs along the bottom of the two centers, right of the back arrow.
STRIP = (215, 1735, 1080, 1800)
STRIP_Y = 1830
STRIP_LEFT = (300, STRIP_Y, 1000, STRIP_Y, 900)
STRIP_RIGHT = (1000, STRIP_Y, 300, STRIP_Y, 900)
STRIP_PAGES = 5


def _red(frame: Frame, box: tuple[int, int, int, int]) -> np.ndarray:
    assert frame.rgb is not None
    x0, y0, x1, y1 = box
    part = frame.rgb[max(y0, 0) : y1, max(x0, 0) : x1].astype(int)
    red: np.ndarray = (part[..., 0] > 200) & (part[..., 1] < 60) & (part[..., 2] < 60)
    return red


def has_dot(frame: Frame, hit: Match, box: tuple[int, int, int, int]) -> bool:
    at = (hit.x + box[0], hit.y + box[1], hit.x + box[2], hit.y + box[3])
    return int(_red(frame, at).sum()) >= DOT_PIXELS


def strip_badges(frame: Frame) -> list[int]:
    """Where the marked tabs are: a number's badge, or NEW.

    The "!" at the strip's left edge is taller. It points back to the open tab.
    """
    red = _red(frame, STRIP)
    columns = np.flatnonzero(red.any(axis=0))
    if not len(columns):
        return []
    found = []
    for run in np.split(columns, np.flatnonzero(np.diff(columns) > 4) + 1):
        part = red[:, run[0] : run[-1] + 1]
        rows = np.flatnonzero(part.any(axis=1))
        tall = int(rows[-1] - rows[0]) + 1
        if part.sum() >= DOT_PIXELS and len(run) >= 18 and tall <= 34:
            found.append(STRIP[0] + int(run[-1]))
    return found


def _dismiss(screen: ChoreScreen) -> None:
    """Some claims open a window and some do not. On the map the same tap opens
    a menu with Teleport on it, so only while the window is seen."""
    if screen.wait_for(CONGRATS, GLIMPSE) is not None:
        screen.client.tap(*TAP_AWAY)
        screen.pause(1.5)


def _claim(screen: ChoreScreen, button: Look) -> bool:
    frame = screen.frame()
    hit = screen.locate(button, frame)
    if hit is None or not has_dot(frame, hit, BUTTON_DOT):
        return False
    screen.client.tap(*hit.center)
    _dismiss(screen)
    return True


def _battle_rewards(screen: ChoreScreen) -> list[str]:
    screen.need(BATTLE_UP)
    screen.client.tap(*screen.need(BATTLE_CLAIM).center)
    _dismiss(screen)
    return ["battle rewards"]


def _season_buildings(screen: ChoreScreen) -> list[str]:
    screen.need(GRID_UP)
    screen.pause(1.0)
    took = ["season resources"] if _claim(screen, COLLECT) else []
    # Opens on the tab it was left on; the other one is marked.
    for x in strip_badges(screen.frame()):
        screen.client.tap(x - 40, STRIP_Y)
        screen.pause(2.0)
        if _claim(screen, COLLECT):
            took.append("season resources")
    return took


def _center(screen: ChoreScreen) -> list[str]:
    """Every marked tab, once. Opening one is what clears NEW."""
    screen.pause(3.0)
    for _ in range(2):
        screen.client.swipe(*STRIP_LEFT)
        screen.pause(1.0)
    took: list[str] = []
    before = None
    for _ in range(STRIP_PAGES):
        done = 0
        frame = screen.frame()
        x0, y0, x1, y1 = STRIP
        strip = frame.gray[y0:y1, x0:x1]
        if before is not None and np.abs(strip - before).mean() < 3:
            break
        while (x := next((b for b in strip_badges(frame) if b > done + 30), None)) is not None:
            screen.client.tap(x - 40, STRIP_Y)
            screen.pause(2.5)
            if _claim(screen, PASS_CLAIM):
                took.append("battle pass")
            done = x
            frame = screen.frame()
        before = frame.gray[y0:y1, x0:x1]
        screen.client.swipe(*STRIP_RIGHT)
        screen.pause(1.5)
    return took


def _island(screen: ChoreScreen) -> list[str]:
    screen.need(ISLAND_UP)
    screen.pause(1.0)
    frame = screen.frame()
    card = screen.locate(ONI_CARD, frame)
    if card is None or not has_dot(frame, card, CARD_DOT):
        return []
    screen.press(ONI_CARD, ONI_UP)
    took = []
    for badge, chest in CHESTS:
        if int(_red(screen.frame(), badge).sum()) >= DOT_PIXELS:
            screen.client.tap(*chest)
            _dismiss(screen)
            took.append("donation chests")
    return took


PLACES: dict[str, tuple[Look, Callable[[ChoreScreen], list[str]]]] = {
    "rewards": (REWARDS, _battle_rewards),
    "season buildings": (GRID, _season_buildings),
    "premium center": (PREMIUM, _center),
    "events": (EVENTS, _center),
    "season": (SEASON, _island),
}


def marked(screen: ChoreScreen, frame: Frame) -> list[str]:
    found = []
    for name, (icon, _) in PLACES.items():
        hit = screen.locate(icon, frame)
        if hit is not None and has_dot(frame, hit, ICON_DOT):
            found.append(name)
    return found


def claim_all(screen: ChoreScreen, to_map: Callable[[ChoreScreen], None]) -> tuple[str, float]:
    """Visit each marked place once, from the map and back to it."""
    took: list[str] = []
    todo = marked(screen, screen.frame())
    for name in todo:
        icon, visit = PLACES[name]
        hit = screen.locate(icon)
        if hit is None:
            continue
        screen.client.tap(*hit.center)
        screen.pause(1.5)
        took += visit(screen)
        screen.reach(ON_MAP)  # by the back arrow; `to_map` goes round by the shelter
        to_map(screen)
    if not todo:
        return "no dots", 1800.0
    left = marked(screen, screen.frame())
    detail = f"took {', '.join(took) or 'nothing'}"
    # A dot this cannot clear would be walked to every time.
    return (f"{detail}; still marked: {', '.join(left)}", 3 * 3600.0) if left else (detail, 1800.0)
