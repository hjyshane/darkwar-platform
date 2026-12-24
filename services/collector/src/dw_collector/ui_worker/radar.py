"""The radar: do the events on it, collect them, and call the dog.

The rules are the owner's guide. Collecting is what scores, on Tuesday and
Thursday, and a finished event never expires; so Monday and Wednesday finish
them and leave them lying. An unfinished one lasts 18 hours from when it shows.

What the game does, measured 2026-12-23: a refill of 8 every 8 hours goes to
the store (n/40, top left), and the map shows about eight at a time. Collecting
makes room there and the next come out of the store. The dog adds ten.

Measured on the collector's BlueStacks, 1080x1920.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field

import numpy as np

from dw_collector.cloud.vision import Frame, Match
from dw_collector.ui_worker.chores import (
    CONGRATS,
    FIGHT_BACK,
    GLIMPSE,
    OFF_THE_PINS,
    RADAR_CARD,
    ChoreScreen,
)
from dw_collector.ui_worker.dots import dismiss
from dw_collector.ui_worker.goto_screen import Look
from dw_collector.ui_worker.season import MARCH_NOW
from dw_collector.ui_worker.shelter import ENERGY_UP

RADAR = Look("auto_radar", (0, 1380, 100, 1490))
RADAR_UP = Look("auto_radar_title", (340, 150, 600, 220))
CLAIM = Look("auto_radar_claim", (360, 1770, 720, 1890))
DOG = Look("auto_radar_dog", (340, 40, 480, 160))

_TARGET = (440, 1050, 640, 1230)
#: What may be pressed at an event's place. Nothing else there is.
#: Higher where the ring has three buttons and not four.
HELP = Look("auto_radar_help", (480, 980, 780, 1230))
RESCUE = Look("auto_radar_rescue", _TARGET)
SAMPLE = Look("auto_radar_sample", _TARGET)
ADVENTURE = Look("auto_radar_adventure", _TARGET)
ATTACK = Look("auto_radar_attack", _TARGET)
GATHER = Look("auto_radar_gather", _TARGET)
#: These go by themselves; those take a squad; an adventure is five heroes.
ALONE = (HELP, RESCUE, SAMPLE)
WITH_SQUAD = (ATTACK, GATHER)
ACTIONS = (*ALONE, ADVENTURE, *WITH_SQUAD)

#: With its price under it, in smaller letters than the free one's.
MARCH_PAID = Look("auto_radar_march", (440, 1240, 730, 1360))
DEPLOY = Look("auto_radar_deploy", (240, 1760, 560, 1880))
FIGHT = Look("auto_radar_fight", (640, 1760, 960, 1880))
VICTORY = Look("auto_radar_victory", (300, 520, 780, 680))

EVENT_ENERGY = 10
REFILL = 8

#: Where the pins stand, and the grid their colours are looked for on.
FIELD = (0, 240, 1080, 1700)
CELL = 6
PIN_WIDTH = range(66, 110)
#: A finished pin's red dot, off its top right corner. 40 to 130 pixels.
DOT_PIXELS = 25

OUT_OF_ENERGY = "no energy"
NO_SQUAD = "squads are out"
LOST = "lost a fight"


@dataclass(frozen=True)
class Pin:
    color: str
    x: int
    y: int
    finished: bool


@dataclass
class Tally:
    """What one visit did."""

    done: list[str] = field(default_factory=list)
    spent: int = 0
    #: Unfinished pins still lying there, and why they were left.
    left: int = 0
    why: str | None = None


def _colors(part: np.ndarray) -> dict[str, np.ndarray]:
    r, g, b = (part[..., i].astype(int) for i in range(3))
    return {
        # The rarest first: the season's own expires at the next refill.
        "orange": (r > 170) & (g > 70) & (g < 150) & (b < 70),
        "purple": (r > 120) & (g < 90) & (b > 150),
        "blue": (b > 150) & (r < 100) & (g > 100) & (g < 190) & (b - g > 35),
    }


def _blobs(mask: np.ndarray) -> list[tuple[int, int, int, int]]:
    """Boxes of what hangs together, in pixels of `mask`."""
    h, w = (n // CELL for n in mask.shape)
    cells = mask[: h * CELL, : w * CELL].reshape(h, CELL, w, CELL).mean(axis=(1, 3)) > 0.35
    boxes = []
    for y, x in zip(*np.nonzero(cells), strict=True):
        if not cells[y, x]:
            continue
        cells[y, x] = False
        stack, seen = [(int(y), int(x))], []
        while stack:
            cy, cx = stack.pop()
            seen.append((cy, cx))
            for ny in range(max(cy - 1, 0), min(cy + 2, h)):
                for nx in range(max(cx - 1, 0), min(cx + 2, w)):
                    if cells[ny, nx]:
                        cells[ny, nx] = False
                        stack.append((ny, nx))
        ys, xs = [p[0] for p in seen], [p[1] for p in seen]
        boxes.append((min(xs) * CELL, min(ys) * CELL, (max(xs) + 1) * CELL, (max(ys) + 1) * CELL))
    return boxes


def find_pins(frame: Frame) -> list[Pin]:
    assert frame.rgb is not None
    left, top, right, bottom = FIELD
    part = frame.rgb[top:bottom, left:right]
    r, g, b = (part[..., i].astype(int) for i in range(3))
    red = (r > 200) & (g < 75) & (b < 75)
    pins = []
    for color, mask in _colors(part).items():
        for x1, y1, x2, y2 in _blobs(mask):
            if x2 - x1 not in PIN_WIDTH or y2 - y1 < 36:
                continue
            dot = red[max(y1 - 20, 0) : y1 + 40, x2 - 30 : x2 + 20]
            head = min((y1 + y2) // 2, y1 + 45)
            pins.append(Pin(color, left + (x1 + x2) // 2, top + head, int(dot.sum()) >= DOT_PIXELS))
    return pins


def open_radar(screen: ChoreScreen) -> Frame:
    screen.press(RADAR, RADAR_UP)
    # The pins fly in.
    screen.pause(3.0)
    return screen.frame()


def call_dog(screen: ChoreScreen) -> bool:
    """Ten more events, once a day. The dog is only there while it can be called."""
    hit = screen.locate(DOG)
    if hit is None:
        return False
    screen.client.tap(*hit.center)
    screen.pause(4.0)
    return screen.locate(DOG) is None


def claim(screen: ChoreScreen) -> bool:
    if not any(pin.finished for pin in find_pins(screen.frame())):
        return False
    hit = screen.need(CLAIM)
    screen.client.tap(*hit.center)
    if screen.wait_for(CONGRATS, GLIMPSE) is not None:
        dismiss(screen)
    screen.pause(3.0)
    return True


def _first(screen: ChoreScreen, looks: tuple[Look, ...], tries: int) -> tuple[Look, Match] | None:
    for _ in range(tries):
        frame = screen.frame()
        for look in looks:
            if (hit := screen.locate(look, frame)) is not None:
                return look, hit
        screen.pause(1.0)
    return None


def _do(screen: ChoreScreen, squad_free: bool) -> str:
    """Do the event whose place the map has gone to; what was done, or why not."""
    found = _first(screen, ACTIONS, 12)
    if found is None:
        raise screen.fail("an event with a button that is not known")
    look, hit = found
    name = look.template.removeprefix("auto_radar_")
    if look in WITH_SQUAD and not squad_free:
        return NO_SQUAD
    screen.client.tap(*hit.center)
    screen.pause(2.0)
    if look in WITH_SQUAD:
        # The window picks a squad that is home by itself.
        ready = _first(screen, (ENERGY_UP, MARCH_PAID, MARCH_NOW), 10)
        if ready is None:
            raise screen.fail("no March for an event")
        if ready[0] == ENERGY_UP:
            return OUT_OF_ENERGY
        if not screen.enabled(ready[0]):
            return NO_SQUAD
        screen.client.tap(*ready[1].center)
        screen.pause(2.0)
    elif look == ADVENTURE:
        ready = _first(screen, (ENERGY_UP, DEPLOY), 20)
        if ready is None:
            raise screen.fail("no Quick Deploy for an adventure")
        if ready[0] == ENERGY_UP:
            return OUT_OF_ENERGY
        screen.client.tap(*ready[1].center)
        screen.pause(1.5)
        screen.client.tap(*screen.need(FIGHT).center)
        over = _first(screen, (FIGHT_BACK,), 60)
        if over is None:
            raise screen.fail("the fight did not end")
        won = screen.locate(VICTORY) is not None
        screen.client.tap(*over[1].center)
        screen.pause(3.0)
        return name if won else LOST
    # Short of energy, the game answers any of them with its own window.
    return OUT_OF_ENERGY if screen.locate(ENERGY_UP) is not None else name


def do_events(
    screen: ChoreScreen,
    *,
    energy: float,
    squad_free: bool,
    go_back: Callable[[], None],
    most: int,
) -> Tally:
    """From the open radar, do up to `most` of the unfinished events on it."""
    tally = Tally()
    skipped: set[tuple[int, int]] = set()
    while True:
        pins = [p for p in find_pins(screen.frame()) if not p.finished]
        tally.left = len(pins)
        # A pin stays where it is until it is collected.
        fresh = [p for p in pins if (p.x // 30, p.y // 30) not in skipped]
        if not fresh:
            return tally
        if len(tally.done) >= most:
            tally.why = None
            return tally
        if energy - tally.spent < EVENT_ENERGY:
            tally.why = OUT_OF_ENERGY
            return tally
        pin = fresh[0]
        skipped.add((pin.x // 30, pin.y // 30))
        screen.client.tap(pin.x, pin.y)
        go = screen.wait_for(RADAR_CARD, GLIMPSE)
        if go is None:
            screen.client.tap(*OFF_THE_PINS)
            screen.pause(1.5)
            continue
        screen.client.tap(*go.center)
        did = _do(screen, squad_free)
        if did in (OUT_OF_ENERGY, LOST):
            tally.why = did
            return tally
        if did == NO_SQUAD:
            tally.why = did
        else:
            tally.done.append(did)
            # Gathering is free.
            tally.spent += 0 if did == "gather" else EVENT_ENERGY
        go_back()
        open_radar(screen)


__all__ = [
    "EVENT_ENERGY",
    "LOST",
    "NO_SQUAD",
    "OUT_OF_ENERGY",
    "RADAR",
    "RADAR_UP",
    "REFILL",
    "Pin",
    "Tally",
    "call_dog",
    "claim",
    "do_events",
    "find_pins",
    "open_radar",
]
