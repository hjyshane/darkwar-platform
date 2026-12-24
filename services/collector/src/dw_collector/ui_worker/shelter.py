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

from collections.abc import Callable, Collection

import numpy as np

from dw_collector.cloud.vision import Frame, Match, find
from dw_collector.ui_worker.chores import GLIMPSE, IN_SHELTER, ChoreScreen
from dw_collector.ui_worker.goto_screen import Look

#: Into the corner, by turns from two places: a drag that begins on a building's
#: bubble does not move the camera. Where the shelter opens, one stood at the
#: first place on 2026-12-24, and every way failed until it was switched off.
CORNER = ((850, 1300, 250, 700, 400), (700, 1150, 100, 550, 400))
MAX_CORNER_DRAGS = 8
#: So a drag that moved nothing is made once more from this far beside it.
ASIDE = (110, 90)
#: Shelter with no button over it.
OPEN_VIEW = (150, 400, 820, 1200)
_STEP = 4
#: In steps: a camera that glides out its last pixels counts as still.
_STILL = 2
STILL_PEAK = 0.12
#: The camera keeps whatever zoom it was left at: on 2026-12-24 the owner's was
#: 0.75 of the one these ways were measured at, and every one of them led astray.
#: So it is zoomed all the way out, which always ends at the same place, and in
#: again. A notch is about 13%, and this many come to 1.01 of it.
OUT, IN = -20, 5
MAX_ZOOMS_OUT = 5
WHEEL_AT = (540, 960)
_UP = (540, 700, 540, 1300, 1500)
_DOWN = (540, 1300, 540, 700, 1500)
_WEST = (250, 1100, 850, 1100, 1500)
#: Or the radio's bubble ends under the drawer's arrow at the left edge.
_NUDGE = (400, 1100, 550, 1100, 1000)
TO_ACTS = (_UP, _UP, _UP, _WEST, _UP, _UP, _WEST, _NUDGE)
TO_RADIO = (*TO_ACTS, _DOWN)
TO_WAREHOUSE = (*TO_RADIO, _WEST, (250, 1300, 650, 900, 1500))

TO_WORKSHOP = (_UP, _UP, _UP, _WEST)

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
#: Healing Potion, for when a resident is ill and not else.
HEAL = 2
HEAL_CARD = (350, 869)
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
#: The rows' words, which say what the button beside them gives. A row that has
#: nothing left goes away and the ones under it move up (2026-12-23), so a row
#: is found by its words and never by its place.
_ROWS = (280, 620, 720, 1260)
ENERGY_HERO = Look("auto_energy_hero", _ROWS)
ENERGY_FREE = Look("auto_energy_free", _ROWS)
ENERGY_BAG = Look("auto_energy_bag", _ROWS)
#: "125 Energy" and "10 Energy" are 0.79 and 0.91 alike.
ROW_SURE = 0.97
ROW_BUTTON_X, ROW_BUTTON_DOWN = 797, 38
#: What each free row gives. A hero's once a day, the station's twice.
FREE_ROWS = ((ENERGY_HERO, 100), (ENERGY_FREE, 125))


def go_to(screen: ChoreScreen, drags: tuple[tuple[int, int, int, int, int], ...]) -> None:
    """From anywhere to the shelter, with the camera at a known place."""
    screen.reach(IN_SHELTER)
    _set_zoom(screen)
    before = screen.frame()
    still = 0
    for _ in range(MAX_CORNER_DRAGS):
        for drag in CORNER:
            screen.client.swipe(*drag)
        screen.pause(1.5)
        after = screen.frame()
        if not screen.sees(after, IN_SHELTER):
            # A slow game took the tap on the way in twice: the button to the
            # map lies where the one to the shelter was (2026-12-23).
            screen.reach(IN_SHELTER)
            after = screen.frame()
            still = 0
        elif _same_view(before, after):
            # Once may be a busy PC that has not drawn the drags yet: on
            # 2026-12-24 a way began short of the corner and ended off the map.
            still += 1
            if still == 2:
                break
        else:
            still = 0
        before = after
    else:
        raise screen.fail("the shelter's camera never came to rest in its corner")
    for drag in drags:
        _pan(screen, drag)


def _pan(screen: ChoreScreen, drag: tuple[int, int, int, int, int]) -> None:
    before = screen.last_frame or screen.frame()
    screen.client.swipe(*drag)
    # The second look is for a busy PC that has not drawn the drag yet: made
    # twice, it would lead as far astray as not at all.
    for wait in (0.3, 1.5):
        screen.pause(wait)
        if not _same_view(before, screen.frame()):
            return
    x0, y0, x1, y1, ms = drag
    dx, dy = ASIDE
    screen.client.swipe(x0 + dx, y0 + dy, x1 + dx, y1 + dy, ms)
    screen.pause(1.0)
    screen.frame()


def _set_zoom(screen: ChoreScreen) -> None:
    screen.client.wheel(*WHEEL_AT, OUT)
    screen.pause(1.5)
    before = screen.frame()
    for _ in range(MAX_ZOOMS_OUT):
        # It glides there, on a busy PC for seconds, and a step in that comes
        # before its end leaves the zoom anywhere (2026-12-24).
        screen.pause(1.0)
        after = screen.frame()
        if _same_view(before, after):
            break
        before = after
    screen.client.wheel(*WHEEL_AT, IN)
    screen.pause(1.5)


def _same_view(one: Frame, two: Frame) -> bool:
    """Whether the camera stood still, by how far one view is shifted from the other.

    People, smoke and the evening's light change a still view so much that how
    alike two are says little: 0.63 to 0.99 on 2026-12-24. The shift was 0 to 4 px
    with a peak of 0.21 or more then, and a moved camera's peak 0.06 at most.
    """
    x0, y0, x1, y1 = OPEN_VIEW
    a, b = (f.gray[y0:y1:_STEP, x0:x1:_STEP] for f in (one, two))
    if min(a.std(), b.std()) < 1.0:
        return False
    fade = np.outer(np.hanning(a.shape[0]), np.hanning(a.shape[1]))
    cross = np.fft.fft2((a - a.mean()) * fade) * np.conj(np.fft.fft2((b - b.mean()) * fade))
    peaks = np.fft.ifft2(cross / (np.abs(cross) + 1e-9)).real
    near = np.r_[-_STILL : _STILL + 1]
    return bool(peaks[np.ix_(near, near)].max() > STILL_PEAK)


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


def use_acts(
    screen: ChoreScreen,
    running: Collection[int] = (),
    using: Callable[[int], None] = lambda _: None,
    *,
    heal: bool = False,
) -> tuple[str, float]:
    """`running` are the acts still active from before. `using` hears of each one
    just before it is pressed: a run may be cut short right after."""
    cards = {**ACT_CARDS, HEAL: HEAL_CARD} if heal else ACT_CARDS
    used: list[int] = []
    refused: list[int] = []
    while _open_acts(screen):
        frame = screen.frame()
        done = {*used, *refused}.union(*(NOT_WITH.get(n, set()) for n in (*running, *used)))
        ready = [n for n, card in cards.items() if n not in done and not is_cooling(frame, card)]
        if not ready:
            break
        number = ready[0]
        screen.client.tap(*cards[number])
        hit: Match | None = screen.wait_for(ACT_USE, GLIMPSE)
        if hit is None or not screen.enabled(ACT_USE):
            refused.append(number)
        else:
            using(number)
            screen.client.tap(*hit.center)
            used.append(number)
        # Using one can move the camera, so the board is looked for afresh.
        screen.pause(4.0)
    detail = f"used {used}" if used else "all resting"
    if refused:
        detail += f", could not use {refused}"
    return detail, ACT_RUNS if NOT_WITH.keys() & {*running, *used} else 3600.0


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


#: The gear on the workshop's roof, and the button of the ring under it.
WORKSHOP = Look("auto_workshop", (150, 640, 850, 1300))
#: By night it scored 0.88 against the day's cut, other views 0.33 (2026-12-24).
ROOF_ALIKE = 0.7
MOD_VEHICLE = Look("auto_mod_vehicle", (300, 1000, 800, 1240))
WORKSHOP_UP = Look("auto_workshop_up", (40, 10, 600, 90))

#: The drawer at the left edge, and its arrow to the fighters' camp. The camp's
#: ring opens by itself, and its window has all three camps as tabs.
DRAWER = (14, 816)
TO_CAMP = (498, 947)
CAMP_TRAIN = Look("auto_camp_train", (560, 980, 820, 1160))
CAMP_TABS = {"fighter": (292, 1818), "shooter": (616, 1818), "rider": (924, 1818)}
#: Stands where a camp trains. Beside it is Complete, for rubies.
SPEED_UP = Look("auto_train_speed_up", (560, 1580, 940, 1720))
#: The X of T10, last in the row and chosen when the window opens.
TEN = Look("auto_train_ten", (780, 1360, 980, 1560))


def open_workshop(screen: ChoreScreen) -> None:
    go_to(screen, TO_WORKSHOP)
    roof = find(
        screen.frame(),
        screen.template(WORKSHOP.template),
        region=WORKSHOP.region,
        threshold=ROOF_ALIKE,
    )
    if roof is None:
        raise screen.fail("the Modding Workshop is not where the drags lead")
    screen.client.tap(*roof.center)
    screen.need(MOD_VEHICLE)
    screen.press(MOD_VEHICLE, WORKSHOP_UP)


def open_training(screen: ChoreScreen) -> None:
    screen.reach(IN_SHELTER)
    screen.client.tap(*DRAWER)
    screen.pause(1.5)
    screen.client.tap(*TO_CAMP)
    screen.client.tap(*screen.need(CAMP_TRAIN).center)
    screen.need(TEN)


def idle_camps(screen: ChoreScreen) -> list[str]:
    """The camps that train nobody, looked up tab by tab."""
    idle = []
    for camp, tab in CAMP_TABS.items():
        screen.client.tap(*tab)
        screen.pause(1.5)
        screen.need(TEN)
        if screen.locate(SPEED_UP) is None:
            idle.append(camp)
    return idle


def _open_energy(screen: ChoreScreen) -> Frame:
    screen.client.tap(*AVATAR)
    screen.need(ENERGY_PLUS)
    screen.press(ENERGY_PLUS, ENERGY_UP, retap=False)
    return screen.frame()


def _row_button(screen: ChoreScreen, frame: Frame, row: Look) -> tuple[int, int] | None:
    hit = find(frame, screen.template(row.template), region=row.region, threshold=ROW_SURE)
    return None if hit is None else (ROW_BUTTON_X, hit.center[1] + ROW_BUTTON_DOWN)


def claim_energy(screen: ChoreScreen, room: float) -> tuple[int, bool]:
    """Take what is free and fits in `room`: how much, and whether more is waiting.

    The panel also sells energy, so only the rows named in FREE_ROWS are
    touched, and only while their button is cool."""
    taken, waiting, seen = 0, False, False
    frame = _open_energy(screen)
    for row, gives in FREE_ROWS:
        button = _row_button(screen, frame, row)
        if button is None:
            continue
        seen = True
        color = button_color(frame, button)
        if color == "grey":
            continue
        if color == "warm":
            raise screen.fail("the free energy button has the colour of a price")
        if gives > room - taken:
            waiting = True
            continue
        screen.client.tap(*button)
        screen.pause(2.0)
        taken += gives
        frame = screen.frame()
    if not seen:
        raise screen.fail("no free energy row in the energy window")
    return taken, waiting


def use_energy_bags(screen: ChoreScreen, count: int) -> None:
    """Open `count` bags of 10, one press each. The row under it sells the same
    bag for rubies, so the words and the button's colour are read every time."""
    frame = _open_energy(screen)
    for _ in range(count):
        button = _row_button(screen, frame, ENERGY_BAG)
        if button is None or button_color(frame, button) != "cool":
            raise screen.fail("no row with an energy bag to use")
        screen.client.tap(*button)
        screen.pause(1.0)
        frame = screen.frame()


__all__ = ["claim_energy", "recruit_free", "use_acts", "use_energy_bags", "warehouse_gift"]
