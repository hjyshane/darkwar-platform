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
from dw_collector.ui_worker.chores import (
    CONGRATS,
    GLIMPSE,
    IN_SHELTER,
    ON_MAP,
    TAP_AWAY,
    ChoreScreen,
)
from dw_collector.ui_worker.goto_screen import Look

#: Presses the open tab's free button, if it is one, and says what that gave.
Claim = Callable[[ChoreScreen], str | None]

_COLUMN = (960, 120, 1080, 800)
REWARDS = Look("auto_dot_rewards", (120, 1490, 480, 1600))
GRID = Look("auto_dot_grid", (0, 1160, 110, 1260))
PREMIUM = Look("auto_dot_premium", _COLUMN)
EVENTS = Look("auto_dot_events", _COLUMN)
SEASON = Look("auto_dot_season", _COLUMN)
SHOP = Look("auto_dot_shop", (890, 0, 1080, 100))
DUEL = Look("auto_dot_duel", _COLUMN)

BATTLE_UP = Look("auto_dot_battle_title", (330, 380, 750, 500))
BATTLE_CLAIM = Look("auto_dot_battle_claim", (380, 1430, 700, 1550))
GRID_UP = Look("auto_dot_season_title", (240, 10, 840, 100))
COLLECT = Look("auto_dot_collect", (840, 1560, 1060, 1690))
PASS_CLAIM = Look("auto_dot_pass_claim", (860, 1580, 1060, 1720))
#: The season's other tab: what the influence earned, settled every 8 h.
INFLUENCE = Look("auto_influence_rewards", (900, 220, 1080, 310))
INFLUENCE_UP = Look("auto_influence_title", (330, 440, 750, 530))
INFLUENCE_CLAIM = Look("auto_influence_claim", (380, 1340, 700, 1450))
INFLUENCE_X = (908, 484)
#: Two of the Premium Center's tabs hide a free pack behind an icon with a dot.
#: Once the bazaar's is taken the SAME button costs 100 rubies, so only the word
#: on it is trusted, and it is pressed once.
PACKS = (
    (Look("auto_bazaar_plus", (900, 20, 1060, 130)), (44, -18, 74, 18)),
    (Look("auto_magic_chest", (30, 380, 200, 520)), (78, -34, 108, 0)),
)
PACK_FREE = (
    Look("auto_pack_free", (640, 390, 890, 490)),
    Look("auto_pack_claim", (640, 390, 890, 490)),
)
PACK_BACK = (76, 1826)
#: "Daily Freebies" on the ruby shop's tabs; "Claimed" once taken. The chest is
#: above the words. Everything else on those tabs has a price.
FREEBIES = (
    Look("auto_shop_freebies", (820, 200, 1080, 340)),
    Look("auto_shop_freebies_left", (0, 400, 260, 520)),
)
FREEBIES_CHEST = -55
#: The Duel's chests, opened by the day's points. The rubies on them are what
#: they are worth, not a price. A chest not reached yet only shows its contents.
DUEL_UP = Look("auto_duel_theme", (130, 1820, 400, 1920))
DUEL_CHESTS = ((285, 745), (540, 745), (800, 745))
DUEL_BLANK = (300, 330)
ISLAND_UP = Look("auto_dot_island_title", (330, 10, 750, 100))
ONI_CARD = Look("auto_dot_oni_card", (60, 1200, 1040, 1735))
ONI_UP = Look("auto_dot_oni_title", (60, 140, 600, 240))

#: The badge's word, not its number: that is the account's level. It stands in
#: the shelter only; the map has the season's influence flag in that place,
#: and a press on that opened the season page (2026-12-24).
VIP = Look("auto_vip_badge", (0, 190, 140, 270))
VIP_UP = Look("auto_vip_shop", (880, 150, 1040, 280))
#: Under the chest until it is taken; then a countdown stands there.
VIP_CLAIM = Look("auto_vip_claim", (880, 320, 1040, 430))
VIP_CHEST = (956, 340)
VIP_X = Look("auto_vip_x", (780, 680, 960, 830))

#: From an icon's or a button's top left corner to where its dot is.
ICON_DOT = (44, -18, 74, 18)
BUTTON_DOT = (-90, -20, 0, 40)
SHOP_DOT = (-25, -8, 8, 22)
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
#: Seconds one marked tab may take, and a place before it is worth opening.
A_TAB = 35.0
A_PLACE = 60.0


def _red(frame: Frame, box: tuple[int, int, int, int]) -> np.ndarray:
    assert frame.rgb is not None
    x0, y0, x1, y1 = box
    part = frame.rgb[max(y0, 0) : y1, max(x0, 0) : x1].astype(int)
    red: np.ndarray = (part[..., 0] > 200) & (part[..., 1] < 60) & (part[..., 2] < 60)
    return red


def has_dot(frame: Frame, hit: Match, box: tuple[int, int, int, int]) -> bool:
    at = (hit.x + box[0], hit.y + box[1], hit.x + box[2], hit.y + box[3])
    return red_pixels(frame, at) >= DOT_PIXELS


def red_pixels(frame: Frame, box: tuple[int, int, int, int]) -> int:
    return int(_red(frame, box).sum())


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


def dismiss(screen: ChoreScreen) -> None:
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
    dismiss(screen)
    return True


def _battle_rewards(screen: ChoreScreen) -> list[str]:
    screen.need(BATTLE_UP)
    screen.client.tap(*screen.need(BATTLE_CLAIM).center)
    dismiss(screen)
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
        elif _influence(screen):
            took.append("influence chest")
    return took


def _influence(screen: ChoreScreen) -> bool:
    hit = screen.locate(INFLUENCE)
    if hit is None:
        return False
    screen.client.tap(*hit.center)
    screen.need(INFLUENCE_UP)
    ready = screen.enabled(INFLUENCE_CLAIM)
    if ready:
        screen.client.tap(*screen.need(INFLUENCE_CLAIM).center)
        dismiss(screen)
    screen.client.tap(*INFLUENCE_X)
    screen.pause(1.0)
    return ready


def _premium(screen: ChoreScreen) -> str | None:
    if _claim(screen, PASS_CLAIM):
        return "battle pass"
    frame = screen.frame()
    for icon, dot in PACKS:
        hit = screen.locate(icon, frame)
        if hit is not None and has_dot(frame, hit, dot):
            screen.client.tap(*hit.center)
            screen.pause(2.0)
            return _free_pack(screen, icon)
    return None


def _free_pack(screen: ChoreScreen, icon: Look) -> str:
    frame = screen.frame()
    free = next((h for look in PACK_FREE if (h := screen.locate(look, frame))), None)
    if free is None:
        raise screen.fail("a marked pack with nothing free in it")
    screen.client.tap(*free.center)
    dismiss(screen)
    screen.client.tap(*PACK_BACK)
    # The same arrow leaves the center, so be sure which page this is.
    screen.need(icon)
    return "free pack"


def _freebies(screen: ChoreScreen) -> str | None:
    frame = screen.frame()
    hit = next((h for look in FREEBIES if (h := screen.locate(look, frame))), None)
    if hit is None:
        return None
    x, y = hit.center
    screen.client.tap(x, y + FREEBIES_CHEST)
    dismiss(screen)
    return "daily freebies"


def _duel(screen: ChoreScreen) -> list[str]:
    screen.need(DUEL_UP)
    screen.pause(1.0)
    # One press may take them all, and the page then turns by itself.
    took = 0
    for chest in DUEL_CHESTS:
        if screen.locate(DUEL_UP) is None or not strip_badges(screen.frame()):
            break
        screen.client.tap(*chest)
        if screen.wait_for(CONGRATS, GLIMPSE) is not None:
            took += 1
            screen.client.tap(*TAP_AWAY)
        else:
            screen.client.tap(*DUEL_BLANK)
        screen.pause(1.5)
    return ["duel chests"] if took else []


def _center(screen: ChoreScreen, claim: Claim = _premium) -> list[str]:
    """Every marked tab, once. Opening one is what clears NEW."""
    screen.pause(3.0)
    for _ in range(2):
        screen.client.swipe(*STRIP_LEFT)
        screen.pause(1.0)
    took: list[str] = []
    before = None
    for _ in range(STRIP_PAGES):
        done = 0
        if screen.time_left() < A_TAB:
            break
        frame = screen.frame()
        x0, y0, x1, y1 = STRIP
        strip = frame.gray[y0:y1, x0:x1]
        if before is not None and np.abs(strip - before).mean() < 3:
            break
        while (x := next((b for b in strip_badges(frame) if b > done + 30), None)) is not None:
            if screen.time_left() < A_TAB:
                return took
            screen.client.tap(x - 40, STRIP_Y)
            screen.pause(2.5)
            if (got := claim(screen)) is not None:
                took.append(got)
            done = x
            frame = screen.frame()
        before = frame.gray[y0:y1, x0:x1]
        screen.client.swipe(*STRIP_RIGHT)
        screen.pause(1.5)
    return took


def vip(screen: ChoreScreen) -> str:
    """The day's chest. Activate and the 4,999 under it are never touched."""
    screen.reach(IN_SHELTER)
    screen.press(VIP, VIP_UP)
    screen.pause(1.0)
    if screen.locate(VIP_CLAIM) is None:
        return "already taken"
    screen.client.tap(*VIP_CHEST)
    screen.client.tap(*screen.need(VIP_X).center)
    screen.pause(1.5)
    if screen.locate(VIP_CLAIM) is not None:
        raise screen.fail("pressed the VIP chest and it is still there")
    return "took the day's chest"


def _shop(screen: ChoreScreen) -> list[str]:
    return _center(screen, _freebies)


PLACES: dict[str, tuple[Look, Callable[[ChoreScreen], list[str]]]] = {
    "rewards": (REWARDS, _battle_rewards),
    "season buildings": (GRID, _season_buildings),
    "premium center": (PREMIUM, _center),
    "events": (EVENTS, _center),
    "ruby shop": (SHOP, _shop),
    "duel": (DUEL, _duel),
}


def marked(screen: ChoreScreen, frame: Frame) -> list[str]:
    found = []
    for name, (icon, _) in PLACES.items():
        hit = screen.locate(icon, frame)
        if hit is not None and has_dot(frame, hit, SHOP_DOT if icon is SHOP else ICON_DOT):
            found.append(name)
    return found


def claim_all(screen: ChoreScreen, to_map: Callable[[ChoreScreen], None]) -> tuple[str, float]:
    """Visit each marked place once, from the map and back to it."""
    took: list[str] = []
    todo = marked(screen, screen.frame())
    later = False
    for name in todo:
        if screen.time_left() < A_PLACE:
            later = True
            break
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
    if not left:
        return detail, 1800.0
    # A dot this cannot clear would be walked to every time.
    wait = 60.0 if took or later else 3 * 3600.0
    return f"{detail}; still marked: {', '.join(left)}", wait
