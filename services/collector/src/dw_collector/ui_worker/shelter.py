"""Chores inside the shelter: the acts board, the free recruit, the free energy.

The shelter opens wherever its camera was left, so a building is found by
driving the camera into the bottom-right corner, where it stops, and panning
from there. Runs along the same drags ended up to 130 px apart (2026-12-23),
so what is then tapped is looked for in a wide space: the white bubble over the
building. The buildings change with the shelter's night, the bubbles do not.

NEVER PRESSED: a recruit that shows a ticket, energy for rubies, any price in
rubies or money. The acts cost survivor coins, which is the owner's choice.
"""

from __future__ import annotations

import numpy as np

from dw_collector.cloud.vision import Frame, Match
from dw_collector.ui_worker.chores import GLIMPSE, IN_SHELTER, ChoreScreen
from dw_collector.ui_worker.goto_screen import Look

#: Into the corner, and the drags from there. Slow drags, which do not fling.
CORNER = (850, 1300, 250, 700, 400)
MAX_CORNER_DRAGS = 8
#: Shelter with no button over it.
OPEN_VIEW = (150, 400, 820, 1200)
_UP = (540, 700, 540, 1300, 1500)
_DOWN = (540, 1300, 540, 700, 1500)
_WEST = (250, 1100, 850, 1100, 1500)
TO_ACTS = (_UP, _UP, _UP, _WEST, _UP, _UP, _WEST)
TO_RADIO = (*TO_ACTS, _DOWN)
TO_WAREHOUSE = (*TO_RADIO, _WEST, (250, 1300, 800, 900, 1500))

ACTS_BUBBLE = Look("auto_bubble_act", (100, 640, 620, 1300))
RADIO_BUBBLE = Look("auto_bubble_recruit", (0, 640, 480, 1300))

#: Orange, and there only when the gift is ready; a countdown otherwise.
CHEST_BUBBLE = Look("auto_bubble_chest", (500, 560, 940, 1200))
#: The window the gift comes in; a tap below its countdown closes it.
SUPPLY = Look("auto_supply", (230, 1500, 850, 1630))
BELOW_SUPPLY = (540, 1720)
#: The bubbles sway; at some moments of it they do not match.
BUBBLE_WAIT = 12.0

ACTS_UP = Look("auto_act_title", (300, 40, 780, 220))
ACT_USE = Look("auto_act_use", (440, 1230, 640, 1340))
#: The board's cards by the owner's numbers, which run down the left column
#: and then the right: 1 Total Mobilization, 2 Healing Potion, 3 Double
#: Efficiency, 4 Resource Allocation, 5 Emergency Project, 6 Celebration.
#: 2 is for ill residents and 5 is the owner's, so neither is pressed.
ACT_CARDS = {1: (350, 470), 3: (350, 1268), 4: (715, 470), 6: (715, 1268)}
#: 1 may run beside neither 4 (the owner, 2026-12-23) nor 6 (ADR-0003). It runs
#: for 24 minutes and 6 for 12, so once one is used the others wait this long.
NOT_WITH = {1: {4, 6}, 4: {1}, 6: {1}}
ACT_RUNS = 25 * 60.0

RECRUIT_UP = Look("auto_recruit_title", (20, 10, 280, 90))
RECRUIT_FREE = Look("auto_recruit_free", (200, 1480, 380, 1585))
FREE_IN = Look("auto_free_in", (120, 1570, 300, 1645))
RECRUIT_TICKET = Look("auto_recruit_ticket", (200, 1480, 360, 1585))
RECRUIT_ONE = (280, 1512)
#: The free one comes every 48 hours (freeINR, 2026-12-23).
FREE_AGAIN = 48 * 3600.0 + 60

AVATAR = (60, 70)
ENERGY_PLUS = Look("auto_energy_plus", (400, 590, 490, 680))
ENERGY_UP = Look("auto_energy_panel", (280, 440, 480, 530))
#: The row's words, which say what the button beside them gives.
ENERGY_FREE = Look("auto_energy_free", (290, 620, 500, 710))
FREE_BUTTON = (797, 706)
TOOK_ENERGY = "took 125 energy"
ENERGY_BAG = Look("auto_energy_bag", (290, 800, 500, 880))
BAG_BUTTON = (797, 878)


def go_to(screen: ChoreScreen, drags: tuple[tuple[int, int, int, int, int], ...]) -> None:
    """From anywhere to the shelter, with the camera at a known place."""
    screen.reach(IN_SHELTER)
    before = screen.frame()
    for _ in range(MAX_CORNER_DRAGS):
        screen.client.swipe(*CORNER)
        screen.client.swipe(*CORNER)
        screen.pause(1.5)
        after = screen.frame()
        if not screen.sees(after, IN_SHELTER):
            # A slow game took the tap on the way in twice: the button to the
            # map lies where the one to the shelter was (2026-12-23).
            screen.reach(IN_SHELTER)
            after = screen.frame()
        elif _same_view(before, after):
            break
        before = after
    else:
        raise screen.fail("the shelter's camera never came to rest in its corner")
    for drag in drags:
        screen.client.swipe(*drag)
        screen.pause(1.0)


def _same_view(one: Frame, two: Frame) -> bool:
    """Whether the camera stood still: how alike the open middle of both is."""
    x0, y0, x1, y1 = OPEN_VIEW
    a, b = one.gray[y0:y1:4, x0:x1:4].ravel(), two.gray[y0:y1:4, x0:x1:4].ravel()
    if min(a.std(), b.std()) < 1.0:
        return False
    return bool(np.corrcoef(a, b)[0, 1] > 0.97)


def is_cooling(frame: Frame, card: tuple[int, int]) -> bool:
    """A resting card has two lines of red writing across its picture."""
    assert frame.rgb is not None
    x, y = card
    part = frame.rgb[y - 40 : y + 40, x - 110 : x + 110].astype(int)
    red = (part[..., 0] > 190) & (part[..., 1] < 100) & (part[..., 2] < 100)
    return bool(red.mean() > 0.02)


def button_color(frame: Frame, center: tuple[int, int]) -> str:
    """ "grey", "warm" (a price) or "cool" (teal or green: use, claim)."""
    assert frame.rgb is not None
    x, y = center
    # The left end of the button, clear of its words.
    part = frame.rgb[y - 25 : y + 25, x - 100 : x - 80].reshape(-1, 3).astype(float)
    r, g, b = (float(v) for v in np.median(part, axis=0))
    if max(r, g, b) - min(r, g, b) < 0.15 * max(r, g, b, 1.0):
        return "grey"
    return "warm" if r > g else "cool"


def _open_acts(screen: ChoreScreen) -> bool:
    """The board, or False: its bubble is there only while an act can be used."""
    go_to(screen, TO_ACTS)
    if screen.wait_for(ACTS_BUBBLE, BUBBLE_WAIT) is None:
        # The radio's bubble is always there. Seeing it one drag further on is
        # what tells "nothing to use" from a camera that went astray.
        screen.client.swipe(*_DOWN)
        if screen.wait_for(RADIO_BUBBLE, BUBBLE_WAIT) is None:
            raise screen.fail("the camera is not where the Gathering Ground is")
        return False
    screen.press(ACTS_BUBBLE, ACTS_UP)
    return True


def use_acts(screen: ChoreScreen) -> tuple[str, float]:
    used: list[int] = []
    refused: list[int] = []
    while _open_acts(screen):
        frame = screen.frame()
        done = {*used, *refused}.union(*(NOT_WITH.get(n, set()) for n in used))
        ready = [
            n for n, card in ACT_CARDS.items() if n not in done and not is_cooling(frame, card)
        ]
        if not ready:
            break
        number = ready[0]
        screen.client.tap(*ACT_CARDS[number])
        hit: Match | None = screen.wait_for(ACT_USE, GLIMPSE)
        if hit is None or not screen.enabled(ACT_USE):
            refused.append(number)
        else:
            screen.client.tap(*hit.center)
            used.append(number)
        # Using one can move the camera, so the board is looked for afresh.
        screen.pause(4.0)
    detail = f"used {used}" if used else "all resting"
    if refused:
        detail += f", could not use {refused}"
    return detail, ACT_RUNS if NOT_WITH.keys() & used else 3600.0


def recruit_free(screen: ChoreScreen) -> tuple[str, float]:
    go_to(screen, TO_RADIO)
    if screen.wait_for(RADIO_BUBBLE, BUBBLE_WAIT) is None:
        raise screen.fail("no bubble over the radio station")
    screen.press(RADIO_BUBBLE, RECRUIT_UP)
    screen.pause(1.5)
    frame = screen.frame()
    # The word itself, and neither sign of the price: a mistake spends a ticket.
    if not screen.sees(frame, RECRUIT_FREE):
        return "not free yet", 3600.0
    if screen.sees(frame, FREE_IN) or screen.sees(frame, RECRUIT_TICKET):
        raise screen.fail("the recruit says free and shows a price")
    screen.client.tap(*RECRUIT_ONE)
    screen.pause(6.0)
    return "recruited once for free", FREE_AGAIN


def warehouse_gift(screen: ChoreScreen) -> tuple[str, float]:
    go_to(screen, TO_WAREHOUSE)
    hit = screen.wait_for(CHEST_BUBBLE, BUBBLE_WAIT)
    if hit is None:
        return "no chest yet", 1800.0
    screen.client.tap(*hit.center)
    screen.need(SUPPLY)
    for _ in range(3):
        screen.client.tap(*BELOW_SUPPLY)
        screen.pause(2.0)
        if screen.locate(SUPPLY) is None:
            break
    screen.reach(IN_SHELTER)
    if screen.wait_for(CHEST_BUBBLE, GLIMPSE) is not None:
        raise screen.fail("pressed the warehouse chest and it is still there")
    return "took the gift", 3600.0


def _open_energy(screen: ChoreScreen) -> Frame:
    screen.client.tap(*AVATAR)
    screen.need(ENERGY_PLUS)
    screen.press(ENERGY_PLUS, ENERGY_UP, retap=False)
    return screen.frame()


def claim_energy(screen: ChoreScreen) -> str:
    """Take the supply station's 125. The panel also sells energy, so only the
    row that says "125 Energy" is touched, and only while its button is cool."""
    frame = _open_energy(screen)
    if not screen.sees(frame, ENERGY_FREE):
        raise screen.fail("the free energy row is not first")
    color = button_color(frame, FREE_BUTTON)
    if color == "grey":
        return "already taken"
    if color == "warm":
        raise screen.fail("the free energy button has the colour of a price")
    screen.client.tap(*FREE_BUTTON)
    screen.pause(2.0)
    return TOOK_ENERGY


def use_energy_bags(screen: ChoreScreen, count: int) -> None:
    """Open `count` bags of 10, one press each. The row under it sells the same
    bag for rubies, so the words and the button's colour are read every time."""
    frame = _open_energy(screen)
    for _ in range(count):
        if not screen.sees(frame, ENERGY_BAG) or button_color(frame, BAG_BUTTON) != "cool":
            raise screen.fail("the energy bag is not in the second row")
        screen.client.tap(*BAG_BUTTON)
        screen.pause(1.0)
        frame = screen.frame()


__all__ = ["claim_energy", "recruit_free", "use_acts", "use_energy_bags", "warehouse_gift"]
