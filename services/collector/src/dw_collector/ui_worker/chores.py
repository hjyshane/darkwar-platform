"""Alliance donation and gifts, the adventure camp and the truck list, by looking.

These were BlueStacks macros: taps replayed at recorded times. When the game
stalled, every later tap landed on the wrong screen. And a tap at a fixed spot
goes stale: on 2026-12-23 the donation macro was still pressing "Shoot Master
I", already MAX, while the alliance's recommended tech had moved to another.

Here a tap happens only on something matched on the CURRENT screen, and the
next step starts only when the screen it needs is up. A slow game is waited
for (`PATIENCE`); a tap the game swallowed is repeated only while its button is
still showing (`press`); a screen nothing here knows is never tapped - the run
stops and saves it.

Measured on the collector's BlueStacks, 1080x1920, 2026-12-23. The templates
scored 0.96-1.00 on their own screens and at most 0.84 on about 90 others.

NEVER PRESSED: the orange Donate (gems), Combat, the gifts' bin, any price, a
truck. The search regions below are what keeps the first three out: each
excludes the button that sits beside the wanted one.

What the account may do is ADR-0003's list: alliance_tech_donate,
alliance_gift_claim, adventure_camp_claim. The truck list is only read: each
refresh makes the server send ten more trucks (train.list), and none is touched.
"""

from __future__ import annotations

import subprocess
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import structlog

from dw_collector.cloud.vision import Frame, Match, find
from dw_collector.ui_worker.adb import AdbClient, AdbError
from dw_collector.ui_worker.goto_screen import BACK_ARROW, GotoScreen, Look, ScreenError

log = structlog.get_logger()

#: Shelter shows a World button bottom-right; the map shows Shelter there.
IN_SHELTER = Look("chore_world", (880, 1740, 1080, 1920))
ON_MAP = Look("chore_shelter", (880, 1740, 1080, 1920))

ALLIANCE = Look("chore_alliance_icon", (900, 1250, 1080, 1400))
TECHS = Look("chore_alliance_techs", (100, 1060, 540, 1240))
GIFTS = Look("chore_alliance_gifts", (540, 1060, 980, 1240))
TECHS_TITLE = Look("chore_techs_title", (300, 0, 800, 100))
#: The thumbs-up on the recommended tech, wherever in the tree it is.
THUMB = Look("chore_thumb", (0, 260, 1080, 1740))
#: Right half only: the same word on the left costs gems.
DONATE = Look("chore_donate", (540, 1300, 940, 1480))
GIFTS_TITLE = Look("chore_gifts_title", (300, 0, 800, 100))
QUICK_CLAIM = Look("chore_quick_claim", (400, 1750, 800, 1900))
RARE_TAB = Look("chore_rare_tab", (540, 460, 1000, 580))
#: A line only the Rare tab has: proof that the tab really changed.
RARE_UP = Look("chore_rare_up", (100, 1640, 900, 1750))
CONGRATS = Look("chore_congrats", (150, 520, 930, 680))
ADVENTURE = Look("chore_adventure_icon", (0, 1480, 110, 1610))
#: Proof that the adventure screen is up, and NEVER tapped: it starts a fight.
#: The title will not do - it is drawn over scenery that turns to night.
ADVENTURE_UP = Look("chore_adventure_combat", (340, 1740, 740, 1900))
CHEST = Look("chore_adventure_chest", (840, 1400, 1070, 1520))
REWARD_TITLE = Look("chore_reward_title", (200, 440, 850, 560))
#: Ends above Combat, which is the same colour further down.
REWARD_CLAIM = Look("chore_reward_claim", (360, 1280, 720, 1430))
#: The lantern opens Regular Events; it sits lower in the shelter than on the map.
EVENTS = Look("chore_lantern", (0, 1240, 110, 1500))
EVENTS_TITLE = Look("chore_events_title", (300, 0, 800, 100))
SYNDICATE = Look("chore_syndicate_card", (60, 100, 760, 1740))
LOOT_TAB = Look("chore_loot_tab", (260, 1770, 560, 1880))
REFRESH = Look("chore_truck_refresh", (870, 30, 1000, 150))
MIASMA = Look("chore_miasma", (100, 880, 980, 1150))
#: The same window once the event runs: no "Alert", a countdown and a Go.
MIASMA_ON = Look("auto_miasma_on", (100, 960, 980, 1150))
_POPUP_X = (700, 100, 1080, 900)
#: The clipboard's cross is red, and alone in that.
TASKS_X = Look("auto_tasks_x", _POPUP_X)
CLOSE_BUTTONS = (
    Look("chore_popup_x_white", _POPUP_X),
    Look("chore_popup_x_gold", _POPUP_X),
    TASKS_X,
)

#: Closes a "tap anywhere" window. Tapped only while one is on screen, and
#: chosen so that a window gone a moment earlier leaves no button under it.
TAP_AWAY = (540, 1050)
#: The Miasma alert opens 2-3 min after the event starts (06:15, 14:15, 21:15
#: Eastern) and can open with the game. It ignores taps on its picture; this
#: spot, below View Details and Go, closes it (2026-12-23). The "empty click" macro
#: closes it for the scan macros, which cannot see it.
BELOW_MIASMA = (540, 1520)
#: What the first login of a day opens (yesterday's duel, an event's theme): no
#: cross, only these words. Nothing could close them on 2026-12-25. The two lie
#: half a pixel apart, which is enough to make one's words 0.78 of the other's.
_CLOSE_WORDS = (400, 1410, 680, 1560)
TAP_TO_CLOSE = (
    Look("auto_tap_to_close", _CLOSE_WORDS),
    Look("auto_tap_to_close_low", _CLOSE_WORDS),
)
#: What a tap on the map opens has no button to close it: the card of a place
#: (its Share button) and the squad window (its gear). Bare ground left of both.
MAP_TARGET = Look("chore_map_target", (180, 200, 1080, 1100))
SQUADS_UP = Look("chore_squad_gear", (780, 1240, 910, 1560))
BARE_GROUND = (170, 1250)
#: In a hive that ground may be a neighbour's, and a tap on it opens the next
#: card: from 13:33 to 13:43 on 2026-12-24 nothing could run for it. A drag
#: closes a card wherever it begins, and hardly moves the map.
CARD_AWAY = (800, 1500, 800, 1250, 500)
#: The radar's card of one event (its Go), and a spot above it with no pin.
RADAR_CARD = Look("auto_radar_go", (480, 1770, 680, 1890))
OFF_THE_PINS = (700, 1250)
#: Under a fight's result, where a run cut short may have stopped.
FIGHT_BACK = Look("auto_radar_fight_back", (400, 1580, 680, 1720))
#: The zombie search, a panel over the map's lower half. A rally cut short left
#: it open on 2026-12-23, and the hourly scan after it read nothing.
SEARCH_UP = Look("auto_search", (640, 1750, 1070, 1860))
#: During Miasma Bursts the panel has a purple header down to 1125: a tap at 1060
#: hit it, and from 14:16 to 14:48 on 2026-12-24 nothing could run.
ABOVE_SEARCH = (700, 900)
#: Windows without a cross: a mission's heroes and the hospital.
QUICK_DEPLOY = Look("auto_quick_deploy", (160, 1760, 520, 1890))
HEAL = Look("auto_heal", (540, 1360, 800, 1480))
ABOVE_MISSION = (540, 440)
TAP_AWAY_POPUPS: tuple[tuple[Look, tuple[int, int] | tuple[int, int, int, int, int]], ...] = (
    (QUICK_DEPLOY, ABOVE_MISSION),
    (HEAL, ABOVE_MISSION),
    (CONGRATS, TAP_AWAY),
    *((words, BELOW_MIASMA) for words in TAP_TO_CLOSE),
    (MIASMA, BELOW_MIASMA),
    (MIASMA_ON, BELOW_MIASMA),
    (SQUADS_UP, BARE_GROUND),
    (MAP_TARGET, CARD_AWAY),
    (RADAR_CARD, OFF_THE_PINS),
    (SEARCH_UP, ABOVE_SEARCH),
    (FIGHT_BACK, (540, 1650)),
)
#: Tries at one popup before it counts as one that cannot be closed.
MAX_POPUP_TAPS = 5
#: From the thumbs-up badge to the middle of the tech it sits on.
THUMB_TO_TECH = (54, 49)
#: A greyed button is the coloured one without its colour, so grey levels
#: cannot tell them apart.
ENABLED_SATURATION = 0.25
#: Holding the button repeats it: 14 donations went in one 3 s hold.
DONATE_HOLD_MS = 3000
MAX_HOLDS = 6

#: One drag up the event list, slow enough not to fling it.
SCROLL = (410, 1500, 410, 900, 900)
MAX_SCROLLS = 6
#: What the macro did in a run. Still finding ~8 new trucks in ten at the end:
#: 53 lists held 391 to 457 different trucks (2026-12-22/23).
TRUCK_REFRESHES = 55
#: The graphics driver of the mini PC hung three times in three days, each time
#: in the middle of these 55 in a row and never in another job. A guess at a
#: cure: a rest after every so many, and no looking while the button is away
#: for certain, since each look has the emulator copy its whole picture.
TRUCK_BATCH = 11
TRUCK_REST = 15.0
REFRESH_AWAY = 1.0
#: Extra time, once a run is out of time, to put the game back on the map. The
#: scan macro starts a minute after the runs must end.
GRACE = 40.0

#: How long a screen may take to appear before the step is a failure.
PATIENCE = 30.0
#: How long a tap gets to show an effect before its button is looked for again.
RETAP_AFTER = 8.0
#: How long to look for something that may simply not be there.
GLIMPSE = 5.0
ATTEMPTS = 2


@dataclass(frozen=True)
class Outcome:
    name: str
    ok: bool
    detail: str
    shot: Path | None = None


class OutOfTimeError(RuntimeError):
    """The run's time is up. No step goes on or is retried: a macro needs the screen."""


class InUseError(RuntimeError):
    """Somebody is at the emulator. The run stops and leaves the screen to them."""


class ChoreScreen(GotoScreen):
    def __init__(
        self,
        client: AdbClient,
        *,
        shots: Path | None = None,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
        capture: Callable[[], Frame] | None = None,
        budget: float = float("inf"),
        in_use: Callable[[], str | None] = lambda: None,
    ) -> None:
        super().__init__(client, shots=shots, sleep=sleep, capture=capture)
        self._clock = clock
        self._stop_at = clock() + budget
        self._in_use = in_use
        self.hands_off = False
        self._waited = 0.0
        #: Kept across attempts, so a second one finishes the run, not restarts it.
        self._refreshes = 0

    def _check_time(self) -> None:
        if self._clock() >= self._stop_at:
            msg = "out of time; stopped so the next macro has the screen"
            raise OutOfTimeError(msg)

    def yield_to_operator(self) -> None:
        if (reason := self._in_use()) is not None:
            raise InUseError(reason)

    def wait_for_operator(self, patience: float) -> None:
        """Until nobody plays any more, or InUseError once this run has waited
        `patience` seconds in all.

        The time is given back: a run must not end for having waited politely.
        """
        while (reason := self._in_use()) is not None:
            if self._waited >= patience:
                raise InUseError(reason)
            began = self._clock()
            self._sleep(1.0)
            self._waited += self._clock() - began
            self._stop_at += self._clock() - began

    def frame(self) -> Frame:
        # Every tap follows a look, so stopping here stops all of them.
        self.yield_to_operator()
        self._check_time()
        # A screenshot changes nothing, so one the emulator sat on is asked for
        # again: on 2026-12-23 a single 20 s hang ended a run of four boards.
        try:
            return super().frame()
        except (AdbError, subprocess.TimeoutExpired) as exc:
            log.warning("chore.screenshot_retry", detail=str(exc))
            self._check_time()  # the hang may have used up what was left
            return super().frame()

    def grant(self, seconds: float) -> None:
        self._stop_at = self._clock() + seconds

    def pause(self, seconds: float) -> None:
        self._sleep(seconds)

    # -- looking and pressing ---------------------------------------------

    def locate(self, look: Look, frame: Frame | None = None) -> Match | None:
        return find(frame or self.frame(), self.template(look.template), region=look.region)

    def wait_for(self, look: Look, seconds: float = PATIENCE) -> Match | None:
        deadline = self._clock() + seconds
        while True:
            hit = self.locate(look)
            if hit is not None or self._clock() >= deadline:
                return hit
            self._sleep(self.timing.between_looks)

    def need(self, look: Look) -> Match:
        hit = self.wait_for(look)
        if hit is None:
            raise self.fail(f"{look.template} did not appear in {PATIENCE:.0f}s")
        return hit

    def press(
        self,
        button: Look,
        until: Look,
        offset: tuple[int, int] = (0, 0),
        *,
        retap: bool = True,
    ) -> Match:
        """Tap `button` and wait for `until`.

        A stalled game can drop a tap, so it is repeated, but only while the
        button is still on a fresh screenshot and `until` is not.

        `retap=False` where the next window puts something costly under the
        same spot: a stalled game may queue taps instead of dropping them, and
        the second one would land on that window.
        """
        deadline = self._clock() + PATIENCE
        hit: Match | None = self.need(button)
        while True:
            if hit is not None:
                self.client.tap(hit.center[0] + offset[0], hit.center[1] + offset[1])
            arrived = self.wait_for(until, RETAP_AFTER)
            if arrived is not None:
                return arrived
            if self._clock() >= deadline:
                raise self.fail(f"pressed {button.template}, {until.template} never came")
            hit = self.locate(button) if retap else None

    def time_left(self) -> float:
        return self._stop_at - self._clock()

    def enabled(self, look: Look) -> bool:
        """Whether the button is coloured. A button that is gone is a failure."""
        hit = self.need(look)
        frame = self.last_frame
        return frame is not None and frame.mean_saturation(hit) >= ENABLED_SATURATION

    # -- getting around ----------------------------------------------------

    def reach(self, goal: Look) -> None:
        """Close what is known to be closable until `goal` is showing."""
        deadline = self._clock() + PATIENCE
        popup_taps = 0
        for _ in range(60):
            frame = self.frame()
            if self.sees(frame, goal):
                return
            away = next((spot for popup, spot in TAP_AWAY_POPUPS if self.sees(frame, popup)), None)
            if away is not None:
                if popup_taps >= MAX_POPUP_TAPS:
                    raise self.fail(f"a popup stayed open after {popup_taps} taps")
                if len(away) == 2:
                    self.client.tap(*away)
                else:
                    self.client.swipe(*away)
                popup_taps += 1
            else:
                popup_taps = 0
                way_out = next(
                    (
                        hit
                        for look in (*CLOSE_BUTTONS, BACK_ARROW, ON_MAP)
                        if (hit := self.locate(look, frame)) is not None
                    ),
                    None,
                )
                if way_out is None:
                    if self._clock() >= deadline:
                        break
                    self._sleep(1.0)
                    continue
                self.client.tap(*way_out.center)
            # Something was closed, so the clock on being stuck starts again.
            deadline = self._clock() + PATIENCE
            self._sleep(1.5)
        raise self.fail(f"could not get to {goal.template}")

    def rest(self) -> None:
        """Leave the game on the map, where the remaining macros expect it."""
        if self.locate(ON_MAP) is None:
            self.rest_from_anywhere()

    def rest_from_anywhere(self) -> None:
        """By way of the shelter, which closes whatever lies over the map."""
        self.reach(IN_SHELTER)
        try:
            self.press(IN_SHELTER, ON_MAP)
        except ScreenError:
            # A slow load takes a second tap on the way in, and that one lands
            # on World: the map is up before the shelter was ever pressed.
            if self.locate(ON_MAP) is None:
                raise

    # -- the chores --------------------------------------------------------

    def donate(self) -> str:
        # If the tech levels up under the button, the button is gone and
        # `enabled` fails; the second attempt finds the new recommended tech.
        self.press(ALLIANCE, TECHS)
        self.press(TECHS, TECHS_TITLE)
        # The tech can sit right where the window's gem button will be.
        self.press(THUMB, DONATE, THUMB_TO_TECH, retap=False)
        holds = 0
        while self.enabled(DONATE):
            if holds >= MAX_HOLDS:
                raise self.fail(f"donate button still lit after {holds} holds")
            x, y = self.need(DONATE).center
            self.client.swipe(x, y, x, y, DONATE_HOLD_MS)
            holds += 1
            self._sleep(1.0)
        return "donated until none were left" if holds else "no donations left"

    def _quick_claim(self, screen: Look) -> bool:
        if self.wait_for(QUICK_CLAIM, GLIMPSE) is None:
            return False
        self.press(QUICK_CLAIM, CONGRATS)
        self.client.tap(*TAP_AWAY)
        self.need(screen)
        return True

    def gifts(self) -> str:
        self.press(ALLIANCE, GIFTS)
        self.press(GIFTS, GIFTS_TITLE)
        claimed = ["common"] if self._quick_claim(GIFTS_TITLE) else []
        self.press(RARE_TAB, RARE_UP)
        if self._quick_claim(RARE_UP):
            claimed.append("rare")
        return f"claimed {' and '.join(claimed)}" if claimed else "nothing to quick-claim"

    def camp(self) -> str:
        self.press(ADVENTURE, ADVENTURE_UP)
        if not self.enabled(CHEST):
            return "nothing to claim yet"
        self.press(CHEST, REWARD_TITLE)
        self.press(REWARD_CLAIM, CONGRATS)
        self.client.tap(*TAP_AWAY)
        self.need(ADVENTURE_UP)
        return "claimed"

    def find_card(self, card: Look) -> Match:
        """Scroll the event list until `card` is on screen and has stopped moving."""
        for _ in range(MAX_SCROLLS + 1):
            hit = self.wait_for(card, 1.0)
            while hit is not None:
                self._sleep(0.5)
                again = self.locate(card)
                if again is not None and again.center == hit.center:
                    return again
                hit = again
            self.client.swipe(*SCROLL)
            self._sleep(1.0)
        raise self.fail(f"{card.template} is not in the event list")

    def trucks(self) -> str:
        self.press(EVENTS, EVENTS_TITLE)
        # One tap only: a second, queued one would land on the road, where the
        # account's own truck slots are.
        self.client.tap(*self.find_card(SYNDICATE).center)
        self.need(LOOT_TAB)
        self.press(LOOT_TAB, REFRESH)
        return f"refreshed the truck list {self._refresh_trucks()} times"

    def _refresh_trucks(self) -> int:
        answered = self._clock()
        while self._refreshes < TRUCK_REFRESHES:
            self.client.tap(*self.need(REFRESH).center)
            self._sleep(0.5)
            # A refresh takes the button away for 2.3 to 2.8 s. A button that is
            # still there did not get the tap yet; a spare refresh does no harm.
            if self.locate(REFRESH) is None:
                self._refreshes += 1
                resting = self._refreshes % TRUCK_BATCH == 0 and self._refreshes < TRUCK_REFRESHES
                self._sleep(TRUCK_REST if resting else REFRESH_AWAY)
                answered = self._clock()
            elif self._clock() - answered >= PATIENCE:
                raise self.fail(f"the refresh button stopped answering after {self._refreshes}")
            else:
                self._sleep(1.0)
        self.need(REFRESH)
        return self._refreshes


#: What each command name runs. Every step starts from the shelter, so one
#: that fails does not take the next one with it.
CHORES: dict[str, tuple[tuple[str, Callable[[ChoreScreen], str]], ...]] = {
    "alliance": (
        ("alliance_tech_donate", ChoreScreen.donate),
        ("alliance_gift_claim", ChoreScreen.gifts),
    ),
    "camp": (("adventure_camp_claim", ChoreScreen.camp),),
    "trucks": (("syndicate_truck_read", ChoreScreen.trucks),),
}


def run_chore(
    screen: ChoreScreen,
    steps: tuple[tuple[str, Callable[[ChoreScreen], str]], ...],
    skip: frozenset[str] = frozenset(),
) -> list[Outcome]:
    """Run a chore's steps, bar those in `skip`; the game is left on the map."""
    outcomes: list[Outcome] = []
    for step, action in steps:
        if step in skip:
            continue
        try:
            outcomes.append(_run_step(screen, step, action))
        except OutOfTimeError as exc:
            # This step's failure; the ones after it never got a turn.
            outcomes.append(Outcome(step, False, str(exc)))
            screen.grant(GRACE)
            break
    try:
        screen.rest()
    except (ScreenError, OutOfTimeError) as exc:
        shot = exc.shot if isinstance(exc, ScreenError) else None
        outcomes.append(Outcome("return_to_map", False, str(exc), shot))
    except (AdbError, subprocess.TimeoutExpired) as exc:
        outcomes.append(Outcome("return_to_map", False, f"adb: {exc}"))
    return outcomes


def _run_step(screen: ChoreScreen, name: str, action: Callable[[ChoreScreen], str]) -> Outcome:
    failure = Outcome(name, False, "not attempted")
    for attempt in range(1, ATTEMPTS + 1):
        try:
            screen.reach(IN_SHELTER)
            detail = action(screen)
        except ScreenError as exc:
            failure = Outcome(name, False, str(exc), exc.shot)
            log.warning("chore.failed", name=name, attempt=attempt, detail=str(exc))
            continue
        except (AdbError, subprocess.TimeoutExpired) as exc:
            # The next attempt, or the next step, starts by finding out where
            # the game is, so a tap whose answer was lost does no harm.
            failure = Outcome(name, False, f"adb: {exc}")
            log.warning("chore.failed", name=name, attempt=attempt, detail=str(exc))
            continue
        log.info("chore.done", name=name, attempt=attempt, detail=detail)
        return Outcome(name, True, detail)
    return failure
