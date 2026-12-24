"""The season's boss (Oni Spider): how often it was hit today, and sending a squad.

The owner's way (2026-12-24): its card under Regular Events, Go, and then the
boss itself in the middle of the map. The icon on the map leads there too, but
only until the first squads were sent.

Measured on the collector's BlueStacks, 1080x1920, 2026-12-24.

NEVER PRESSED: Get Energy, which takes March's place without it and leads to
the ruby row.
"""

from __future__ import annotations

from collections.abc import Callable

from dw_collector.cloud.vision import Frame, Match
from dw_collector.ui_worker.chores import EVENTS, EVENTS_TITLE, GLIMPSE, ON_MAP, ChoreScreen
from dw_collector.ui_worker.dots import dismiss
from dw_collector.ui_worker.goto_screen import Look
from dw_collector.ui_worker.radar import MARCH_PAID

#: The name up to its last letter, which changes with the day.
CARD = Look("auto_boss_card", (60, 60, 760, 1740))
GO = Look("auto_boss_go", (420, 1750, 660, 1880))
#: One press on any of the three rewards takes them all, once four are counted.
REWARD = (374, 1656)
CLAIMED = Look("auto_boss_claimed", (200, 1500, 900, 1600))
#: Where Go puts the boss, clear of the squads that march to it.
BOSS_AT = (500, 840)
ATTACK = Look("auto_boss_attack", (380, 1050, 560, 1230))
GET_ENERGY = Look("auto_get_energy", (400, 1240, 800, 1380))

#: From the card's corner to the first digit of "Attack Count:3/4".
_DIGIT = (217, 77, 253, 121)
#: A 2 was not seen yet: it reads as not known.
COUNTS = (0, 1, 3, 4)


def _count(screen: ChoreScreen, frame: Frame, card: Match) -> int | None:
    x0, y0, x1, y1 = _DIGIT
    box = (card.x + x0, card.y + y0, card.x + x1, card.y + y1)
    hits = [(screen.locate(Look(f"auto_boss_count_{n}", box), frame), n) for n in COUNTS]
    found = [(hit.score, n) for hit, n in hits if hit is not None]
    return max(found)[1] if found else None


def open_card(screen: ChoreScreen) -> int | None:
    """Open the boss's page; how many attacks counted today, or None if unread."""
    screen.press(EVENTS, EVENTS_TITLE)
    card = screen.find_card(CARD)
    count = _count(screen, screen.frame(), card)
    screen.client.tap(*card.center)
    screen.need(GO)
    return count


def claim(screen: ChoreScreen) -> bool:
    """Take the day's rewards from the open page; False if they were taken."""
    screen.pause(1.0)
    if screen.locate(CLAIMED) is not None:
        return False
    screen.client.tap(*REWARD)
    dismiss(screen)
    screen.need(CLAIMED)
    return True


def go(screen: ChoreScreen) -> None:
    screen.press(GO, ON_MAP, retap=False)
    screen.pause(3.0)


def attack(
    screen: ChoreScreen,
    portrait: tuple[int, int],
    picked: Callable[[Frame], bool],
) -> bool:
    """Send one squad. False, with nothing sent, where the energy is short."""
    screen.client.tap(*BOSS_AT)
    if screen.wait_for(ATTACK, GLIMPSE) is None:
        # The map had moved on with the squad sent before.
        open_card(screen)
        go(screen)
        screen.client.tap(*BOSS_AT)
    screen.client.tap(*screen.need(ATTACK).center)
    screen.pause(2.0)
    screen.client.tap(*portrait)
    screen.pause(1.0)
    frame = screen.frame()
    if screen.locate(GET_ENERGY, frame) is not None:
        return False
    if not picked(frame):
        raise screen.fail("the squad for the boss could not be picked")
    if not screen.enabled(MARCH_PAID):
        raise screen.fail("the squad for the boss cannot march")
    # One tap: a second could only land on whatever comes after.
    screen.client.tap(*screen.need(MARCH_PAID).center)
    screen.pause(2.0)
    screen.need(ON_MAP)
    if screen.locate(MARCH_PAID) is not None:
        raise screen.fail("pressed March and the window stayed")
    return True


__all__ = [
    "ATTACK",
    "BOSS_AT",
    "CARD",
    "CLAIMED",
    "GET_ENERGY",
    "GO",
    "REWARD",
    "attack",
    "claim",
    "go",
    "open_card",
]
