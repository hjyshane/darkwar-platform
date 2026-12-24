"""Chores that run by themselves when they are due: help, mail, pets, radar, rallies.

`chores.py` holds the rule every tap here follows: only on something matched on
the current screen. These differ in when they run. Each says how long until it
is worth trying again, `Schedule` keeps that across runs, and one task started
every few minutes does whatever is due (`run_due`).

Measured on the collector's BlueStacks, 1080x1920, 2026-12-23.

NEVER PRESSED: the + beside the energy (it sells energy), a squad's padlock,
Boomer (a different fight), the combat pet skills, any price.
"""

from __future__ import annotations

import subprocess
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta

import numpy as np
import structlog

from dw_collector.cloud.schedule import Schedule
from dw_collector.cloud.vision import Frame, score_map
from dw_collector.resetweek import reset_week_start
from dw_collector.ui_worker import dots, shelter
from dw_collector.ui_worker.account_state import AccountState
from dw_collector.ui_worker.accounts import Account, Squad
from dw_collector.ui_worker.adb import AdbError
from dw_collector.ui_worker.chores import (
    CLOSE_BUTTONS,
    GLIMPSE,
    ON_MAP,
    ChoreScreen,
    Outcome,
    OutOfTimeError,
)
from dw_collector.ui_worker.goto_screen import Look, ScreenError
from dw_collector.ui_worker.planner import (
    DUEL_GOAL,
    ENERGY_MAX,
    RALLY_ENERGY,
    Window,
    day_start,
    first_pet_may_be_used,
    rally_blocked,
    saving_radar,
    top_up_starts,
    topping_up,
)

log = structlog.get_logger()

HELP = Look("auto_help", (870, 1240, 975, 1400))

MAIL = Look("auto_mail", (940, 1490, 1070, 1610))
MAIL_TABS = {
    name: (94 + 178 * i, 172)
    for i, name in enumerate(("Report", "Jungle", "Alliance", "System", "Recharge", "Favorite"))
}
MAIL_ALL = Look("auto_mail_all", (600, 1820, 1040, 1920))

PAW = Look("auto_paw", (940, 1380, 1070, 1500))
PETS_UP = Look("auto_pet_title", (200, 340, 880, 440))
PET_USE = Look("auto_pet_use", (380, 1360, 700, 1480))
#: Where each skill's picture is, from the window's title. The first row is the
#: four that give things; the combat skills are in the second and are not here.
PET_SLOTS = {1: (-266, 170), 2: (-90, 170), 3: (86, 170), 4: (262, 170)}
#: A resting skill's picture is grey. Read above the red countdown, right of the badge.
PET_PATCH = (-4, -62, 60, -24)
PET_READY = 0.2

RADAR = Look("auto_radar", (0, 1380, 100, 1490))
RADAR_UP = Look("auto_radar_title", (340, 150, 600, 220))
RADAR_CLAIM = Look("auto_radar_claim", (360, 1770, 720, 1890))

MAGNIFIER = Look("auto_magnifier", (0, 1490, 110, 1600))
SEARCH = Look("auto_search", (820, 1750, 1070, 1860))
RALLY_TAB_ON = Look("auto_rally_tab_on", (670, 1160, 1000, 1270))
RALLY_TAB = (832, 1215)
BRUTE = Look("auto_brute", (200, 1420, 440, 1500))
PLUS = Look("auto_plus", (730, 1760, 830, 1860))
LESS = (65, 1808)
RALLY = Look("auto_rally", (440, 1040, 640, 1220))
MARCH = Look("auto_march", (480, 1390, 690, 1530))
ONE_MINUTE = Look("auto_one_minute", (270, 1170, 450, 1260))
#: The squads' portraits, first to fourth, on the map and in the rally window.
PORTRAITS = {1: (1004, 909), 2: (1004, 1009), 3: (1004, 1108), 4: (1004, 1208)}
#: The strip the level is written in: it moves along with the slider.
LEVEL_STRIP = (110, 1732, 800, 1764)
MAX_LEVEL_TAPS = 45


DUEL = Look("auto_duel", (960, 340, 1075, 500))
DUEL_UP = Look("auto_duel_up", (900, 220, 1070, 310))
#: A score older than this may already have passed the goal.
SCORE_KEEPS = timedelta(minutes=20)
#: Whose duel opponents are read on the kill day (the owner, 2026-12-23).
KILL_DAY_SERVERS = (580, 579)
BAG_ENERGY = 10
BAGS_A_RALLY = 2


@dataclass(frozen=True)
class Done:
    detail: str
    #: Seconds until it is worth looking again.
    next_in: float


@dataclass
class Turn:
    """What a routine may know: the screen, whose it is, the time, the journal."""

    screen: ChoreScreen
    account: Account
    state: AccountState
    now: datetime
    #: Squads that must stay home, and when.
    windows: Sequence[Window] = field(default_factory=tuple)


Routine = Callable[[Turn], Done]


# -- reading the screen --------------------------------------------------------


def squad_is_out(frame: Frame, squad: int) -> bool:
    """A squad on its way has a bright green arc along its portrait's right side."""
    assert frame.rgb is not None
    cx, cy = PORTRAITS[squad]
    part = frame.rgb[cy - 40 : cy + 40, cx + 30 : cx + 60]
    ys, xs = np.mgrid[-40:40, 30:60]
    radius = np.hypot(xs, ys)
    arc = part[(radius >= 46) & (radius <= 56)]
    green = (arc[:, 1] > 150) & (arc[:, 0] < 140) & (arc[:, 2] < 120)
    return bool(green.mean() > 0.15)


def squad_is_picked(frame: Frame, squad: int) -> bool:
    """In the rally window the chosen squad's portrait has a gold ring."""
    assert frame.rgb is not None
    cx, cy = PORTRAITS[squad]
    part = frame.rgb[cy - 48 : cy + 48, cx - 48 : cx + 48]
    ys, xs = np.mgrid[-48:48, -48:48]
    radius = np.hypot(xs, ys)
    ring = part[(radius >= 39) & (radius <= 47)]
    return bool(((ring[:, 0] > 190) & (ring[:, 2] < 130)).mean() > 0.2)


def read_level(screen: ChoreScreen, frame: Frame) -> int | None:
    """The number after "Lv." over the slider, or None if any of it is unclear."""
    x0, y0, x1, y1 = LEVEL_STRIP
    strip = frame.gray[y0:y1, x0:x1]
    dark = np.flatnonzero((strip < 150).any(axis=0))
    if dark.size == 0:
        return None
    glyphs = np.split(dark, np.flatnonzero(np.diff(dark) > 1) + 1)
    digits = ""
    for glyph in glyphs[3:]:  # L, v and the full stop
        left, right = int(glyph[0]) - 4, int(glyph[-1]) + 5
        part = strip[:, max(0, left) : right]
        scores = [
            float(score_map(part, screen.template(f"auto_digit_{d}").gray).max(initial=0.0))
            for d in range(10)
        ]
        best = int(np.argmax(scores))
        if scores[best] < 0.9:
            return None
        digits += str(best)
    return int(digits) if digits else None


def to_map(screen: ChoreScreen) -> None:
    """The map with its icons. Zoomed far out it has the shelter button and no
    icon, as a scan cut short leaves it, and every look for one would then say
    there is nothing to do (2026-12-23). Coming back from the shelter zooms in.
    """
    frame = screen.frame()
    if all(screen.sees(frame, x) for x in (ON_MAP, MAGNIFIER)) and not any(
        screen.sees(frame, x) for x in CLOSE_BUTTONS
    ):
        return
    screen.rest_from_anywhere()


# -- the routines --------------------------------------------------------------


def alliance_help(turn: Turn) -> Done:
    """The handshake beside the alliance button is there only while help is wanted."""
    screen = turn.screen
    hit = screen.locate(HELP)
    if hit is None:
        return Done("nobody is asking", 60)
    screen.client.tap(*hit.center)
    screen.pause(1.5)
    return Done("helped", 60)


def mail(turn: Turn) -> Done:
    screen = turn.screen
    screen.press(MAIL, MAIL_ALL)
    screen.client.tap(*screen.need(MAIL_ALL).center)
    screen.pause(3.0)
    # The button may do only the tab it is pressed on.
    for name in _unread_tabs(screen.frame()):
        screen.client.tap(*MAIL_TABS[name])
        screen.pause(1.5)
        screen.client.tap(*screen.need(MAIL_ALL).center)
        screen.pause(3.0)
    left = _unread_tabs(screen.frame())
    detail = f"still unread: {', '.join(left)}" if left else "read and claimed all"
    return Done(detail, 3 * 3600)


def red_dots(turn: Turn) -> Done:
    return Done(*dots.claim_all(turn.screen, to_map))


def _unread_tabs(frame: Frame) -> list[str]:
    """The mail tabs with a red badge on their top right corner."""
    assert frame.rgb is not None
    found = []
    for name, (x, _) in MAIL_TABS.items():
        part = frame.rgb[110:170, x + 45 : x + 88].astype(int)
        red = (part[..., 0] > 200) & (part[..., 1] < 60) & (part[..., 2] < 60)
        if red.mean() > 0.06:
            found.append(name)
    return found


def pet_skills(turn: Turn) -> Done:
    screen, account = turn.screen, turn.account
    title = screen.press(PAW, PETS_UP).center
    used, kept = [], []
    for slot, (dx, dy) in PET_SLOTS.items():
        frame = screen.frame()
        if not screen.sees(frame, PETS_UP):
            raise screen.fail("the pet window closed")
        x, y = title[0] + dx, title[1] + dy
        if _saturation(frame, x, y, PET_PATCH) < PET_READY:
            continue
        if slot == 1 and not _first_pet_allowed(account, turn.now):
            kept.append(slot)
            continue
        screen.client.tap(x, y)
        screen.pause(1.0)
        if not screen.enabled(PET_USE):
            raise screen.fail(f"pet skill {slot} is in colour, but its button is not")
        screen.client.tap(*screen.need(PET_USE).center)
        screen.pause(2.0)
        used.append(slot)
        # What it gave opens a window over this one; the way back is by the map.
        to_map(screen)
        title = screen.press(PAW, PETS_UP).center
    detail = f"used {used}" if used else "all resting"
    return Done(detail + (f", kept {kept} for Monday" if kept else ""), 3600)


def _first_pet_allowed(account: Account, now: datetime) -> bool:
    rest = account.first_pet_rest
    return rest is not None and first_pet_may_be_used(now, rest, timedelta(hours=3))


def _saturation(frame: Frame, x: int, y: int, patch: tuple[int, int, int, int]) -> float:
    assert frame.rgb is not None
    part = frame.rgb[y + patch[1] : y + patch[3], x + patch[0] : x + patch[2]]
    top = part.max(axis=2)
    return float(((top - part.min(axis=2)) / np.maximum(top, 1.0)).mean())


def radar_claim(turn: Turn) -> Done:
    """Collect finished events; on Monday and Wednesday they are saved instead.

    A finished event does not expire, and collecting is what scores in the duel.
    """
    if saving_radar(turn.now):
        tomorrow = day_start(turn.now) + timedelta(days=1)
        return Done("saving them for tomorrow", (tomorrow - turn.now).total_seconds() + 600)
    screen = turn.screen
    screen.press(RADAR, RADAR_UP)
    hit = screen.wait_for(RADAR_CLAIM, GLIMPSE)
    if hit is None or not screen.enabled(RADAR_CLAIM):
        return Done("nothing finished", 3600)
    screen.client.tap(*hit.center)
    screen.pause(3.0)
    return Done("claimed", 3600)


def _short_of_goal(turn: Turn) -> bool:
    """Whether bags may be used: Thursday's end, and today's score is known to
    be under the last chest. An unknown or old score uses none."""
    duel = turn.state.duel
    return (
        topping_up(turn.now)
        and duel is not None
        and duel.day == day_start(turn.now)
        and turn.now - duel.seen_at <= SCORE_KEEPS
        and duel.score < (duel.goal or DUEL_GOAL)
    )


def duel_score(turn: Turn) -> Done:
    """Open the duel screen, which makes the game send this account's score."""
    turn.screen.press(DUEL, DUEL_UP)
    turn.screen.pause(2.0)
    if topping_up(turn.now):
        return Done("asked for today's score", 600)
    # Once a day tells who the opponent is; Thursday's end wants it sooner.
    tomorrow = day_start(turn.now) + timedelta(days=1, minutes=15)
    coming = [t for t in (tomorrow, top_up_starts(turn.now)) if t > turn.now]
    return Done("asked for today's score", (min(coming) - turn.now).total_seconds())


def rally(turn: Turn) -> Done:
    """Send every squad that is home at the level it can beat, while energy lasts."""
    if (why := rally_blocked(turn.now, turn.windows)) is not None:
        return Done(f"no rallies: {why}", 600)
    if turn.state.energy is None:
        return Done("this account's energy is not known yet", 600)
    energy = turn.state.energy
    sent = []
    bags = _short_of_goal(turn)
    for squad in turn.account.squads:
        if energy.now(turn.now) < RALLY_ENERGY and not bags:
            break
        to_map(turn.screen)
        if squad_is_out(turn.screen.frame(), squad.number):
            continue
        if energy.now(turn.now) < RALLY_ENERGY:
            shelter.use_energy_bags(turn.screen, BAGS_A_RALLY)
            energy = energy.add(BAGS_A_RALLY * BAG_ENERGY, turn.now)
            to_map(turn.screen)
        _send(turn.screen, squad)
        energy = energy.spend(RALLY_ENERGY, turn.now)
        sent.append(f"{squad.number} at Lv.{squad.level}")
    left = energy.now(turn.now)
    # A rally gathers for a minute, and its squad is home about two later.
    wait = 240.0 if bags or left >= RALLY_ENERGY else (RALLY_ENERGY - left) * energy.seconds_each
    return Done(f"sent {', '.join(sent) or 'none'}; energy about {left:.0f}", wait)


def _send(screen: ChoreScreen, squad: Squad) -> None:
    screen.press(MAGNIFIER, SEARCH)
    if screen.locate(RALLY_TAB_ON) is None:
        screen.client.tap(*RALLY_TAB)
        screen.need(RALLY_TAB_ON)
    screen.need(BRUTE)
    _set_level(screen, squad.level)
    # Once found, the search panel is gone and the map lies under the button.
    screen.press(SEARCH, RALLY, retap=False)
    screen.press(RALLY, MARCH, retap=False)
    screen.client.tap(*PORTRAITS[squad.number])
    screen.pause(1.0)
    frame = screen.frame()
    if not squad_is_picked(frame, squad.number):
        raise screen.fail(f"squad {squad.number} could not be picked")
    if not screen.sees(frame, ONE_MINUTE):
        raise screen.fail("the rally is not set to gather for one minute")
    if not screen.enabled(MARCH):
        raise screen.fail(f"squad {squad.number} cannot march")
    # One tap: a second could only land on whatever comes after.
    screen.client.tap(*screen.need(MARCH).center)
    screen.pause(1.5)
    screen.need(ON_MAP)
    if screen.locate(MARCH) is not None:
        raise screen.fail("pressed March and the window stayed")


def _set_level(screen: ChoreScreen, wanted: int) -> None:
    for _ in range(MAX_LEVEL_TAPS):
        frame = screen.frame()
        level = read_level(screen, frame)
        if level is None:
            screen.pause(0.5)
            continue
        if level == wanted:
            return
        more = screen.need(PLUS).center
        for _ in range(abs(wanted - level)):
            screen.client.tap(*(more if wanted > level else LESS))
        screen.pause(0.5)
    raise screen.fail(f"could not set the level to {wanted}")


def survivor_acts(turn: Turn) -> Done:
    return Done(*shelter.use_acts(turn.screen))


def warehouse_gift(turn: Turn) -> Done:
    if turn.state.gift is not None and (wait := turn.state.gift[1] - turn.now) > timedelta(0):
        # Not longer than an hour: the count starts over with the day.
        return Done("not ready yet", min(3600.0, wait.total_seconds() + 60))
    return Done(*shelter.warehouse_gift(turn.screen))


def radio_recruit(turn: Turn) -> Done:
    return Done(*shelter.recruit_free(turn.screen))


#: The free energy, and the most that may be left for it to fit under the cap.
FREE_ENERGY = 125.0


def energy_claim(turn: Turn) -> Done:
    """Half of it would be lost on a full account, so it waits for room."""
    if turn.state.energy is None:
        return Done("this account's energy is not known yet", 600)
    left = turn.state.energy.now(turn.now)
    if left > ENERGY_MAX - FREE_ENERGY:
        return Done(f"energy about {left:.0f}: no room for it yet", 1800)
    detail = shelter.claim_energy(turn.screen)
    if detail == shelter.TOOK_ENERGY:
        # The journal will say so in half a minute; the rally after this is now.
        energy = turn.state.energy.add(FREE_ENERGY, turn.now)
        turn.state = replace(turn.state, energy=energy)
    # One for each half of the game day.
    half = day_start(turn.now) + timedelta(hours=12)
    ahead = half if turn.now < half else half + timedelta(hours=12)
    return Done(detail, (ahead - turn.now).total_seconds() + 120)


#: Every routine there is, in the order they get their turn. Which of them an
#: account runs is its entry in accounts.py.
ROUTINES: dict[str, Routine] = {
    "alliance_help": alliance_help,
    "energy_claim": energy_claim,
    "zombie_rally": rally,
    "pet_skill_use": pet_skills,
    "mail_claim": mail,
    "red_dot_claim": red_dots,
    "radar_claim": radar_claim,
    "duel_score": duel_score,
    # These drive the shelter's camera, about a minute each, so they come last.
    "warehouse_gift_claim": warehouse_gift,
    "radio_recruit": radio_recruit,
    "survivor_act_use": survivor_acts,
}


#: Not a routine of its own: on the kill day a run ends with it (__main__).
DUEL_SCAN = "duel_scan"
#: Every name an account's entry may use.
NAMES = frozenset(ROUTINES) | {DUEL_SCAN}


def event_windows(state: AccountState) -> list[Window]:
    """The events whose hours the account's own logins told us."""
    found = [Window("Frankie", start - timedelta(minutes=5), end) for start, end in state.frankie]
    if state.siege_start is not None:
        start = state.siege_start
        found.append(Window("siege", start - timedelta(minutes=5), start + timedelta(minutes=45)))
    if state.capital is not None:
        found.append(Window("Capital Clash", *state.capital))
    if state.season_war is not None:
        found.append(Window("season war", *state.season_war))
    ours = state.duel.alliance if state.duel is not None else None
    # Not knowing our own alliance, any declared war counts.
    found += [Window("city war", a, b) for who, a, b in state.city_wars if ours in (None, who)]
    return found


#: Our own maps on the kill day: often enough that the hourly scan, which skips
#: a server read within 30 minutes, finds nothing left to do.
OWN_MAP_EVERY = timedelta(minutes=25)


def duel_opponents(state: AccountState, now: datetime) -> dict[int, int]:
    """This week's opponent of each of ours, where known.

    One seen before this week's Monday was last week's.
    """
    week = reset_week_start(now)
    known = {server: other for server, other, at in state.opponents if at >= week}
    return {server: known[server] for server in KILL_DAY_SERVERS if server in known}


def next_duel_map(opponents: Iterable[int], last_read: Callable[[int], float], now: float) -> int:
    """The map to read next on the kill day: the opponents' in turn, and ours
    only when it is due. A map takes two minutes, and every one more makes the
    opponents' that much older."""
    ours = min(KILL_DAY_SERVERS, key=last_read)
    theirs = [server for server in opponents if server not in KILL_DAY_SERVERS]
    if not theirs or now - last_read(ours) >= OWN_MAP_EVERY.total_seconds():
        return ours
    return min(theirs, key=last_read)


def run_due(
    turn: Turn, history: Schedule, clock: Callable[[], float], only: str | None = None
) -> list[Outcome]:
    """Do each allowed routine that is due, from the map and back to it."""
    outcomes: list[Outcome] = []
    for name, routine in ROUTINES.items():
        if name not in turn.account.routines or only not in (None, name):
            continue
        if only is None and not history.is_due(name, clock()):
            continue
        try:
            to_map(turn.screen)
            done = routine(turn)
        except OutOfTimeError as exc:
            # Not the routine's fault: it stays due and goes first next time.
            outcomes.append(Outcome(name, False, str(exc)))
            break
        except (AdbError, subprocess.TimeoutExpired) as exc:
            # Nor is an emulator that does not answer, on a PC with its hands
            # full. Counted, one busy half hour would switch everything off.
            outcomes.append(Outcome(name, False, f"the emulator did not answer: {exc}"))
            break
        except ScreenError as exc:
            outcomes.append(Outcome(name, False, str(exc), exc.shot))
            if history.failed(name, clock(), str(exc)):
                log.warning("auto.switched_off", name=name)
            continue
        history.succeeded(name, clock(), done.next_in)
        outcomes.append(Outcome(name, True, done.detail))
    return outcomes


__all__ = [
    "DUEL_SCAN",
    "NAMES",
    "ROUTINES",
    "Done",
    "Turn",
    "duel_opponents",
    "event_windows",
    "next_duel_map",
    "run_due",
]
