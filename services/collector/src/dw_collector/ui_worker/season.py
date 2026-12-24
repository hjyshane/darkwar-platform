"""The Kitsune season's own dailies: the shrine, the free chest, omamori, treasures.

Everything here ends with the season. Its screen is found by its title, so once
another season's is up these fail, are switched off after three times, and say so.

Measured on the collector's BlueStacks, 1080x1920, 2026-12-23.

NEVER PRESSED: the pass's 499, Teleport and Build beside March, any price.
"""

from __future__ import annotations

import math
from collections.abc import Collection, Iterable
from datetime import datetime, timedelta

from dw_collector.ui_worker.account_state import Treasure
from dw_collector.ui_worker.chores import GLIMPSE, ON_MAP, ChoreScreen
from dw_collector.ui_worker.dots import (
    CARD_DOT,
    CHESTS,
    DOT_PIXELS,
    ISLAND_UP,
    ONI_CARD,
    ONI_UP,
    SEASON,
    dismiss,
    has_dot,
    red_pixels,
)
from dw_collector.ui_worker.goto import Target
from dw_collector.ui_worker.goto_screen import BACK_ARROW, Look
from dw_collector.ui_worker.shelter import ENERGY_UP

#: The list opens at its top; the shrine is below the fold.
LIST_UP = (540, 1500, 540, 600, 900)
SHRINE_CARD = Look("auto_season_shrine_card", (60, 900, 1040, 1730))
SHRINE_UP = Look("auto_season_shrine_title", (60, 140, 640, 240))
#: Gold like a price, but it has none: one draw a day, Monday to Friday.
DRAW = Look("auto_season_draw", (400, 1770, 680, 1880))
FORTUNE_X = Look("auto_season_fortune_x", (700, 300, 900, 480))

PERKS_TAB = (478, 1830)
EVENTS_TAB = (258, 1830)
WEEKLY_CARD = Look("auto_season_weekly_card", (560, 560, 1040, 1000))
WEEKLY_UP = Look("auto_season_weekly_title", (60, 150, 700, 250))
#: "Daily Freebies", top right: its dot, and the chest.
FREEBIES_DOT = (970, 370, 1010, 420)
FREEBIES = (938, 440)

#: The count over Go. The fan's picture is centred with it, so "0" with the
#: space after it is told from "30" by where the figure stands.
NO_OMAMORI = Look("auto_season_no_omamori", (440, 1630, 660, 1730))
ONI_GO = Look("auto_season_go", (440, 1770, 640, 1880))
#: Where the Capital stands once Go has moved the map there.
CAPITAL = (560, 860)
CAPITAL_DONATE = Look("auto_season_capital_donate", (640, 1100, 860, 1300))
DONATE_UP = Look("auto_season_donate_title", (400, 580, 680, 670))
DONATE = Look("auto_season_donate", (400, 1210, 680, 1330))

TREASURE_CARD = Look("auto_season_treasure_card", (60, 1200, 1040, 1735))
TREASURE_UP = Look("auto_season_treasure_title", (60, 140, 720, 240))
SHARES_ON = Look("auto_season_shares_tab", (620, 1110, 940, 1220))
SHARES_TAB = (776, 1164)
#: The shared treasures that show whole: the middle of each card, its count of
#: places left, and its Go.
SHARES = (200, 448, 696)
SHARE_GO = Look("auto_season_share_go", (90, 1570, 1000, 1650))
SHARE_GO_Y = 1608
NONE_LEFT = "auto_season_full"

#: What stands at a coordinate the map was moved to.
CENTER = (540, 955)
SCOUT = Look("auto_season_scout", (440, 1050, 640, 1230))
LANTERN = Look("auto_season_lantern", (280, 580, 800, 700))
#: Empty ground: off the lantern's window, and beside the lantern itself.
AWAY = (300, 1100)
BESIDE = (780, 960)
MARCH_HERE = Look("auto_season_march_here", (840, 1000, 1030, 1170))
EMPTY_LAND = Look("auto_season_empty_land", (580, 940, 900, 1030))
MARCH_NOW = Look("auto_season_march", (440, 1260, 730, 1420))

#: What came of going to a spot.
SCOUTED, LIGHTING, NO_ENERGY = "scouted", "lighting", "no energy"
REFUSED, DARK, GONE = "refused", "still dark", "gone"
#: No scout or squad is home (or today's three are done): not the spot's fault.
NOBODY_FREE = "nobody free"
#: Something stands on the ground a squad would go to.
BLOCKED = "no room beside"

#: A squad standing somewhere has a tent on its portrait, and left of that the
#: arrow that calls it home.
CAMPED = Look("auto_season_camped", (930, 830, 1010, 1190))
HOME_FROM_TENT = (-50, 44)
#: A marching squad's boot scores 0.91 against the tent.
TENT_SURE = 0.96

SCOUT_ENERGY = 5
LARGE_A_DAY = 3
SPOT_PLACES = 12
#: Tiles a squad goes in a second: 125 in 4:51.
SQUAD_SPEED = 0.43
#: Farther than this a squad would be away for more than six minutes.
REACH = 160


def _open(screen: ChoreScreen) -> None:
    screen.press(SEASON, ISLAND_UP)
    screen.pause(1.0)


def _back(screen: ChoreScreen) -> None:
    screen.client.tap(*screen.need(BACK_ARROW).center)
    screen.pause(1.5)


def _draw(screen: ChoreScreen) -> list[str]:
    screen.client.swipe(*LIST_UP)
    screen.pause(1.5)
    frame = screen.frame()
    card = screen.locate(SHRINE_CARD, frame)
    if card is None:
        raise screen.fail("the shrine is not in the season's list")
    if not has_dot(frame, card, CARD_DOT):
        return []
    screen.press(SHRINE_CARD, SHRINE_UP)
    screen.pause(1.0)
    took = []
    if (button := screen.locate(DRAW)) is not None:
        screen.client.tap(*button.center)
        # Only the fortune says that it was drawn.
        screen.client.tap(*screen.need(FORTUNE_X).center)
        screen.pause(1.5)
        took.append("shrine draw")
    _back(screen)
    return took


def _freebies(screen: ChoreScreen) -> list[str]:
    screen.need(ISLAND_UP)
    screen.client.tap(*PERKS_TAB)
    screen.pause(1.5)
    screen.press(WEEKLY_CARD, WEEKLY_UP)
    screen.pause(1.0)
    took = []
    if red_pixels(screen.frame(), FREEBIES_DOT) >= DOT_PIXELS:
        screen.client.tap(*FREEBIES)
        dismiss(screen)
        took.append("daily freebies")
    _back(screen)
    screen.need(ISLAND_UP)
    screen.client.tap(*EVENTS_TAB)
    screen.pause(1.5)
    return took


def _oni_king(screen: ChoreScreen) -> list[str]:
    """The donation chests, then every omamori the account has."""
    screen.press(ONI_CARD, ONI_UP)
    screen.pause(1.0)
    took = []
    for badge, chest in CHESTS:
        if red_pixels(screen.frame(), badge) >= DOT_PIXELS:
            screen.client.tap(*chest)
            dismiss(screen)
            took.append("donation chests")
    if screen.locate(NO_OMAMORI) is not None:
        return took
    screen.press(ONI_GO, ON_MAP, retap=False)
    screen.pause(3.0)
    screen.client.tap(*CAPITAL)
    # The window opens on all there are.
    screen.press(CAPITAL_DONATE, DONATE_UP, retap=False)
    screen.client.tap(*screen.need(DONATE).center)
    screen.pause(2.0)
    if screen.locate(DONATE_UP) is not None:
        return [*took, "no scout free to donate"]
    return [*took, "donated omamori"]


def dailies(screen: ChoreScreen) -> tuple[str, float]:
    _open(screen)
    took = _draw(screen)
    took += _freebies(screen)
    took += _oni_king(screen)
    # A donation comes back as a chest once its scout has been there.
    again = 900.0 if any("omamori" in x or "scout" in x for x in took) else 2 * 3600.0
    return ", ".join(took) or "nothing waiting", again


# -- large treasures ----------------------------------------------------------


def distance(home: tuple[int, int], spot: Treasure) -> float:
    return math.hypot(spot.x - home[0], spot.y - home[1])


def next_spot(
    spots: Iterable[Treasure],
    home: tuple[int, int],
    uid: str,
    now: datetime,
    done: Collection[int] = (),
) -> Treasure | None:
    """The one to go to: an open one first, since only a lantern needs a squad."""
    fit = [
        s
        for s in spots
        if s.uuid not in done
        and uid not in s.people
        and len(s.people) < SPOT_PLACES
        and s.ends > now + timedelta(minutes=20)
        and distance(home, s) <= REACH
    ]
    return min(fit, key=lambda s: (s.unlit, distance(home, s)), default=None)


def shared(screen: ChoreScreen, tried: Collection[int] = ()) -> tuple[int, str] | None:
    """Scout a treasure an ally shared: which card it was, and what came of it.

    None when no card is left that has a place free. Starts from the map.
    """
    _open(screen)
    screen.client.swipe(*LIST_UP)
    screen.pause(1.5)
    screen.press(TREASURE_CARD, TREASURE_UP)
    screen.pause(1.0)
    if screen.locate(SHARES_ON) is None:
        screen.client.tap(*SHARES_TAB)
        screen.need(SHARES_ON)
        screen.pause(1.0)
    frame = screen.frame()
    for card, x in enumerate(SHARES):
        go = Look(SHARE_GO.template, (x - 100, 1570, x + 100, 1650))
        # Tight: "10/12" ends in the same four characters, a little to the right.
        none_left = Look(NONE_LEFT, (x - 35, 1310, x + 35, 1356))
        if card in tried or not screen.sees(frame, go) or screen.sees(frame, none_left):
            continue
        screen.client.tap(x, SHARE_GO_Y)
        screen.need(ON_MAP)
        screen.pause(3.0)
        screen.client.tap(*CENTER)
        return card, _scout(screen) or GONE
    return None


def _scout(screen: ChoreScreen) -> str | None:
    """Press Scout at the place that was tapped; None if it has none."""
    scout = screen.wait_for(SCOUT, GLIMPSE)
    if scout is None:
        return None
    # Grey: finished, or this account was there already.
    if not screen.enabled(SCOUT):
        return REFUSED
    screen.client.tap(*scout.center)
    screen.pause(3.0)
    frame = screen.frame()
    if screen.sees(frame, ENERGY_UP):
        return NO_ENERGY
    return NOBODY_FREE if screen.sees(frame, SCOUT) else SCOUTED


def explore(screen: ChoreScreen, server: int, spot: Treasure, *, may_light: bool) -> str:
    """Scout an open spot, or send a squad beside a lantern to light it."""
    screen.ready()
    screen.jump(Target(server, spot.x, spot.y), current_server=server, stay_close=True)
    screen.pause(2.0)
    screen.client.tap(*CENTER)
    if (came := _scout(screen)) is not None:
        return came
    if screen.locate(LANTERN) is None:
        return GONE
    if not may_light:
        return DARK
    screen.client.tap(*AWAY)
    screen.pause(1.5)
    screen.client.tap(*BESIDE)
    # Teleport is in this menu as well, so March is pressed by its picture.
    if screen.wait_for(MARCH_HERE) is None:
        return BLOCKED
    screen.press(MARCH_HERE, EMPTY_LAND, retap=False)
    button = screen.need(MARCH_NOW)
    if not screen.enabled(MARCH_NOW):
        return NOBODY_FREE
    screen.client.tap(*button.center)
    screen.pause(2.0)
    if screen.locate(EMPTY_LAND) is not None:
        raise screen.fail("pressed March and the window stayed")
    return LIGHTING


def call_home(screen: ChoreScreen) -> bool:
    """The squad that lit a lantern stays there until it is called."""
    tent = screen.wait_for(CAMPED, GLIMPSE)
    if tent is None or tent.score < TENT_SURE:
        return False
    x, y = tent.center
    screen.client.tap(x + HOME_FROM_TENT[0], y + HOME_FROM_TENT[1])
    screen.pause(2.0)
    left = screen.locate(CAMPED)
    return left is None or left.score < TENT_SURE


__all__ = ["LARGE_A_DAY", "SCOUT_ENERGY", "dailies", "distance", "explore", "next_spot", "shared"]
