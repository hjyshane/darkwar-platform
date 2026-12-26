"""The Modding Workshop's two gifts of the day: a hero's gears, a free upgrade.

Both hang as a bubble over the workshop's roof, one after the other: the hero's
face hides the gear, the gear hides the roof's sign. The bare sign means that
neither is left. Neither needs the gears' "Get More" list, which only opens
chests the account has and sells packs.

Measured on the collector's BlueStacks, 1080x1920, 2026-12-25: 420 gears came
at one press on the face, and the vehicle went from 0% to 3% for no gears.

NEVER PRESSED: Upgrade and the multiplier beside it, which cost gears. Upgrade
takes the place of Free the moment the free one is used, so Free is pressed once
a run and never again on the same look.
"""

from __future__ import annotations

import numpy as np

from dw_collector.cloud.vision import Frame, Match, find
from dw_collector.ui_worker import dots, shelter
from dw_collector.ui_worker.chores import CONGRATS, RETAP_AFTER, ChoreScreen
from dw_collector.ui_worker.goto_screen import Look

_ROOF = (150, 580, 850, 1240)
HERO_BUBBLE = Look("auto_bubble_evans", _ROOF)
FREE_BUBBLE = Look("auto_bubble_gear", _ROOF)
#: They sway: the hero's scored 0.72 at one moment. Nothing else came over 0.40.
BUBBLE_ALIKE = 0.7
LOOKS = 12
#: The bare roof has to be seen this often, or a bubble may be on its way.
BARE_LOOKS = 3

_BUTTON = (350, 1460, 730, 1590)
FREE = Look("auto_mod_free", _BUTTON)
#: The same button once it costs gears. Only looked at.
COSTS = Look("auto_mod_upgrade", _BUTTON)
#: From the word's middle to a bare part of its button.
BESIDE_FREE = (-160, -120)


def _bubble(screen: ChoreScreen) -> tuple[Look, Match] | None:
    """What hangs over the workshop now, or None once its bare roof is seen."""
    shelter.go_to(screen, shelter.TO_WORKSHOP)
    bare = 0
    for _ in range(LOOKS):
        frame = screen.frame()
        for look in (HERO_BUBBLE, FREE_BUBBLE):
            if (hit := _alike(screen, frame, look)) is not None:
                return look, hit
        bare += _alike(screen, frame, shelter.WORKSHOP) is not None
        if bare == BARE_LOOKS:
            return None
        screen.pause(1.0)
    raise screen.fail("the Modding Workshop is not where the drags lead")


def _alike(screen: ChoreScreen, frame: Frame, look: Look) -> Match | None:
    template = screen.template(look.template)
    return find(frame, template, region=look.region, threshold=BUBBLE_ALIKE)


def claim_gears(screen: ChoreScreen) -> bool:
    """Take the hero's gears of the day; False where the face is not up."""
    over = _bubble(screen)
    if over is None or over[0] is not HERO_BUBBLE:
        return False
    screen.client.tap(*over[1].center)
    screen.need(CONGRATS)
    dots.dismiss(screen)
    return True


def upgrade_free(screen: ChoreScreen) -> str:
    """Use the free upgrade: "used", "more" (one is left), "none" or "hidden"
    (the hero's gears are to be taken before it can be reached)."""
    over = _bubble(screen)
    if over is None:
        return "none"
    if over[0] is HERO_BUBBLE:
        return "hidden"
    screen.client.tap(*over[1].center)
    screen.need(shelter.WORKSHOP_UP)
    screen.pause(1.5)
    frame = screen.frame()
    free = screen.locate(FREE, frame)
    if screen.locate(COSTS, frame) is not None:
        return "none"
    if free is None or not _is_green(frame, free):
        raise screen.fail("the vehicle's button does not say that it is free")
    screen.client.tap(*free.center)
    # Not pressed again here, whatever it says: a slow game may show Free for a
    # moment longer, and what comes in its place costs gears.
    screen.pause(RETAP_AFTER)
    return "used" if screen.locate(FREE) is None else "more"


def _is_green(frame: Frame, word: Match) -> bool:
    """Free is green, (166, 213, 78); Upgrade is teal, (111, 197, 188)."""
    assert frame.rgb is not None
    x, y = word.center
    left, right = BESIDE_FREE
    part = frame.rgb[y - 15 : y + 15, x + left : x + right].reshape(-1, 3).astype(float)
    _, green, blue = np.median(part, axis=0)
    return bool(green - blue > 80)


__all__ = ["claim_gears", "upgrade_free"]
