"""The account's daily errands: the hospital, auto-rally and missions.

The owner did these by hand on 2026-12-24 and asked for them the same night;
what each may do is in their words in ADR-0003.

Measured on the collector's BlueStacks, 1080x1920, 2026-12-24.

NEVER PRESSED: Finish Now and Complete (rubies), Cancel, auto-rally's Off,
Plunder, the VIP offer behind "Super".
"""

from __future__ import annotations

from collections.abc import Collection

import numpy as np

from dw_collector.cloud.vision import Frame, Match, score_map
from dw_collector.ui_worker.chores import (
    ABOVE_MISSION,
    EVENTS,
    EVENTS_TITLE,
    GLIMPSE,
    HEAL,
    QUICK_DEPLOY,
    ChoreScreen,
    OutOfTimeError,
)
from dw_collector.ui_worker.dots import dismiss
from dw_collector.ui_worker.goto_screen import Look

#: Icons that come and go beside the magnifier, so each may stand anywhere there.
_ROW = (110, 1490, 480, 1600)
HOSPITAL = Look("auto_hospital", _ROW)
#: HEAL's window opens with every wounded soldier chosen. It costs resources; the
#: orange button beside it costs rubies.
#: Takes Heal's place, and closes the window. The alliance's help healed 41
#: soldiers on the spot (2026-12-24).
HEAL_HELP = Look("auto_heal_help", (540, 1360, 800, 1480))

RALLIES = Look("auto_rally_icon", _ROW)
#: The same button, with the time left under it and without.
AUTO_RALLY = (
    Look("auto_auto_rally", (340, 1600, 740, 1740)),
    Look("auto_auto_rally_off", (340, 1600, 740, 1740)),
)
#: Starts the 12 hours anew, on or off, with the kinds of rally ticked last.
ENABLE = Look("auto_enable", (480, 1340, 920, 1470))
#: Red while auto-rally runs and grey while it does not. Only looked at.
RALLY_OFF = Look("auto_rally_off", (180, 1340, 460, 1470))
AUTO_RALLY_LASTS = 12 * 3600.0

CALLS_CARD = Look("auto_calls_card", (60, 60, 760, 1740))
CALLS_UP = Look("auto_calls_title", (100, 10, 520, 110))
#: On a finished mission, at the top of the list. One press takes them all.
CALL_CLAIM = Look("auto_calls_claim", (720, 680, 960, 1560))
CALL_GO = Look("auto_calls_go", (720, 680, 960, 1560))
#: The Operation Order on the refresh button. Without one it asks for rubies.
CALL_PAPER = Look("auto_calls_paper", (370, 1600, 720, 1710))
CALL_REFRESH = (540, 1650)
DISPATCH = Look("auto_dispatch", (560, 1760, 920, 1890))
#: From a Go button's centre to the letter of its mission.
CALL_LETTER = (-738, -112, -678, -42)

#: Seconds one mission may take, from the list and back to it.
A_SEND = 40.0
#: Far over what a day's refreshes came to by hand, 4.
MAX_REFRESHES = 30
MAX_CLAIMS = 4

#: What came of it, and in how many seconds it is worth looking again.
Came = tuple[str, float]


def grade(frame: Frame, box: tuple[int, int, int, int]) -> str | None:
    """The letter in `box` by its colour: gold S, purple A, blue B; else None."""
    assert frame.rgb is not None
    x0, y0, x1, y1 = box
    part = frame.rgb[max(y0, 0) : y1, x0:x1].astype(float)
    high, low = part.max(axis=-1), part.min(axis=-1)
    vivid = part[(high > 190) & (high - low > 70)]
    if len(vivid) < 600:
        return None
    r, g, b = vivid[:, 0], vivid[:, 1], vivid[:, 2]
    shares = {
        "S": (r > g) & (g > b),
        "A": (r > g) & (b > g),
        "B": (b > r) & (g > r),
    }
    letter, share = max(((k, float(v.mean())) for k, v in shares.items()), key=lambda s: s[1])
    return letter if share > 0.8 else None


def every(screen: ChoreScreen, look: Look, frame: Frame) -> list[Match]:
    """All of `look` in its region, from the top. `locate` gives only the best."""
    template = screen.template(look.template)
    x0, y0, x1, y1 = look.region
    scores = score_map(frame.gray[y0:y1, x0:x1], template.gray)
    high, wide = template.gray.shape
    found = []
    while scores.size and scores.max() >= template.threshold:
        y, x = np.unravel_index(int(np.argmax(scores)), scores.shape)
        found.append(Match(x0 + int(x), y0 + int(y), wide, high, float(scores[y, x])))
        scores[max(0, y - high) : y + high] = 0
    return sorted(found, key=lambda hit: hit.y)


def heal(screen: ChoreScreen) -> Came:
    if screen.locate(HOSPITAL) is None:
        return "nobody is wounded", 600.0
    screen.press(HOSPITAL, HEAL)
    # The button that follows on the same spot is harmless, but one tap will do.
    screen.press(HEAL, HEAL_HELP, retap=False)
    screen.client.tap(*screen.need(HEAL_HELP).center)
    screen.pause(1.5)
    return "healing, and asked for help", 600.0


def auto_rally(screen: ChoreScreen) -> Came:
    if screen.locate(RALLIES) is None:
        return "no rally is up, and its list is not to be opened without", 300.0
    screen.client.tap(*screen.need(RALLIES).center)
    screen.pause(2.0)
    frame = screen.frame()
    button = next((h for look in AUTO_RALLY if (h := screen.locate(look, frame))), None)
    if button is None:
        raise screen.fail("the rally list has no auto-rally button")
    screen.client.tap(*button.center)
    screen.client.tap(*screen.need(ENABLE).center)
    screen.pause(2.0)
    if not screen.enabled(RALLY_OFF):
        raise screen.fail("pressed Enable and auto-rally is still off")
    return "auto-rally for 12 hours", AUTO_RALLY_LASTS - 1800


def _open_card(screen: ChoreScreen, card: Look, title: Look) -> None:
    screen.press(EVENTS, EVENTS_TITLE)
    screen.client.tap(*screen.find_card(card).center)
    screen.need(title)
    screen.pause(1.5)


def calls(screen: ChoreScreen, wanted: Collection[str]) -> Came:
    """Send every mission of a grade in `wanted`; refresh the others while there
    are Operation Orders."""
    sent = papers = claims = 0
    #: Rows whose heroes are away. The list keeps its order until one is sent.
    away: set[int] = set()

    def came(why: str, wait: float) -> Came:
        took = "took the finished ones, " if claims else ""
        return f"{took}sent {sent} missions, used {papers} orders: {why}", wait

    _open_card(screen, CALLS_CARD, CALLS_UP)
    while screen.time_left() > A_SEND:
        frame = screen.frame()
        if claims < MAX_CLAIMS and (done := screen.locate(CALL_CLAIM, frame)) is not None:
            screen.client.tap(*done.center)
            dismiss(screen)
            claims += 1
            continue
        offers = every(screen, CALL_GO, frame)
        good = [o for o in offers if _letter_beside(frame, o) in wanted]
        ready = next((o for o in good if o.center[1] // 30 not in away), None)
        if ready is not None:
            screen.client.tap(*ready.center)
            if screen.enabled(QUICK_DEPLOY):
                _dispatch(screen)
                sent += 1
                away.clear()
            else:
                away.add(ready.center[1] // 30)
                screen.client.tap(*ABOVE_MISSION)
                screen.pause(1.5)
            _open_card(screen, CALLS_CARD, CALLS_UP)
        elif good:
            return came("the heroes for the rest are away", 1200.0)
        elif not offers:
            return came("none is left", 3600.0)
        elif screen.locate(CALL_PAPER, frame) is None or papers >= MAX_REFRESHES:
            return came("no order left for the others", 3 * 3600.0)
        else:
            screen.client.tap(*CALL_REFRESH)
            papers += 1
            screen.pause(2.0)
    if not (sent or papers or claims):
        # Nothing begun: it stays due since when it was, and so gets its turn.
        raise OutOfTimeError("no time left for the missions")
    return came("out of time", 60.0)


def _letter_beside(frame: Frame, go: Match) -> str | None:
    x, y = go.center
    left, top, right, bottom = CALL_LETTER
    return grade(frame, (x + left, y + top, x + right, y + bottom))


def _dispatch(screen: ChoreScreen) -> None:
    screen.client.tap(*screen.need(QUICK_DEPLOY).center)
    screen.pause(1.5)
    if not screen.enabled(DISPATCH):
        raise screen.fail("the heroes are chosen and the mission cannot go")
    screen.client.tap(*screen.need(DISPATCH).center)
    screen.pause(2.0)
    if screen.wait_for(QUICK_DEPLOY, GLIMPSE) is not None:
        raise screen.fail("pressed Dispatch and the window stayed")


__all__ = ["auto_rally", "calls", "grade", "heal"]
