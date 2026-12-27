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

import math
import subprocess
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from functools import partial

import numpy as np
import structlog

from dw_collector.cloud.schedule import Schedule
from dw_collector.cloud.vision import Frame, score_map
from dw_collector.resetweek import reset_week_start
from dw_collector.ui_worker import (
    boss,
    daily_tasks,
    dots,
    errands,
    packets,
    radar,
    research,
    season,
    shelter,
    training,
    workshop,
)
from dw_collector.ui_worker.account_state import CAMPS, HERO_GEAR, RESEARCH, AccountState
from dw_collector.ui_worker.accounts import Account, Squad
from dw_collector.ui_worker.adb import AdbError
from dw_collector.ui_worker.chores import (
    CLOSE_BUTTONS,
    ON_MAP,
    ChoreScreen,
    Outcome,
    OutOfTimeError,
)
from dw_collector.ui_worker.goto_screen import BACK_ARROW, Look, ScreenError
from dw_collector.ui_worker.jobs import BAGS, KEEP, START_AT
from dw_collector.ui_worker.planner import (
    BOSS_ATTACKS_A_DAY,
    BOSS_STANDS,
    DUEL_GOAL,
    ENERGY_MAX,
    RALLY_ENERGY,
    Energy,
    Window,
    day_start,
    dog_opens,
    dog_time,
    first_pet_may_be_used,
    grades_wanted,
    rally_blocked,
    saving_radar,
    top_up_starts,
    topping_up,
    unit_training,
)
from dw_collector.ui_worker.profiles import Rule, option

log = structlog.get_logger()

HELP = Look("auto_help", (870, 1240, 975, 1400))

MAIL = Look("auto_mail", (940, 1490, 1070, 1610))
MAIL_TABS = {
    name: (94 + 178 * i, 172)
    for i, name in enumerate(("Report", "Jungle", "Alliance", "System", "Recharge", "Favorite"))
}
#: The eight mails in view, and where to tap one.
MAIL_ROWS = tuple(322 + round(178.5 * n) for n in range(8))
MAIL_ROW_X = 540
MAIL_SINGLY = 5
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

#: Events in one turn, about 25 seconds each.
RADAR_A_TURN = 4
#: Until when rallies leave the energy to the radar.
RADAR_WAITS = "_radar_waits"
#: While rallies spend a store that waited to fill up.
RALLY_SPENDS = "_rally_spends"
RALLY_JOB = "zombie_rally"
RADAR_JOB = "radar_events"
#: What a turn of the radar takes, in bags.
BAGS_FOR_RADAR = 4
#: Until when radar and rallies leave the energy to the season's boss.
BOSS_WAITS = "_boss_waits"
BOSS_ENERGY = 10
#: A squad sent later may arrive after the boss has gone, and then does not
#: count: on 2026-12-24 one was 14 seconds late.
BOSS_LAST_CALL = timedelta(minutes=5)
#: By then the squads sent have hit it, and the page counts them.
BOSS_COUNTS = 150.0
#: How long the news of an ill resident counts, and rests after a potion.
ILL_FOR = timedelta(hours=2)
#: Since when the map could not be reached; 0 while it can.
LOST = "_lost"
#: When it was last missed. Runs that never looked say nothing about the map, so
#: misses farther apart than this are not one loss.
LOST_AGAIN = "_lost_again"
SAME_LOSS = 600.0
#: When the squad that lights a lantern gets there; 0 while there is none.
SQUAD_OUT = "_squad_out"

MAGNIFIER = Look("auto_magnifier", (0, 1490, 110, 1600))
SEARCH = Look("auto_search", (640, 1750, 1070, 1860))
RALLY_TAB_ON = Look("auto_rally_tab_on", (670, 1160, 1000, 1270))
RALLY_TAB = (832, 1215)
#: During Miasma Bursts a miasmified one stands first and this one in the middle.
BRUTE = Look("auto_brute", (200, 1420, 560, 1500))
PLUS = Look("auto_plus", (730, 1760, 830, 1860))
LESS = (65, 1808)
RALLY = Look("auto_rally", (440, 1040, 640, 1220))
MARCH = Look("auto_march", (480, 1390, 690, 1530))
#: In March's place when the squad's energy is short.
GET_ENERGY = Look("auto_get_energy", (400, 1390, 800, 1530))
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
#: Auto-rally is begun anew this long before it would end.
LAST_HOUR = timedelta(hours=1)
BAGS_A_RALLY = 2
#: Seconds one camp's speedups take, or the way to the chests: 37 the longest.
A_CAMP = 50.0
ONCE_MORE = "shooter_again"
CAMPS_AGAIN = 3 * 3600.0
RESEARCH_AGAIN = 3 * 3600.0
TASKS_AGAIN = 3 * 3600.0
#: Before `_tomorrow`: 35 minutes before the reset, clear of the hourly map scan.
TASKS_LAST = 40 * 60.0
#: Where neither the workshop nor the journal says that the day's gift is taken.
WORKSHOP_AGAIN = 3 * 3600.0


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
    history: Schedule | None = None
    #: When each may run, as chosen in the control program (profiles.py).
    rules: Mapping[str, Rule] = field(default_factory=dict)


Routine = Callable[[Turn], Done]


# -- reading the screen --------------------------------------------------------


def squad_is_out(frame: Frame, squad: int) -> bool:
    """A squad away has an arc along its portrait's right side: what is left of
    its soldiers, green and then orange (seen in a fight, 2026-12-24)."""
    assert frame.rgb is not None
    cx, cy = PORTRAITS[squad]
    part = frame.rgb[cy - 40 : cy + 40, cx + 30 : cx + 60]
    ys, xs = np.mgrid[-40:40, 30:60]
    radius = np.hypot(xs, ys)
    arc = part[(radius >= 46) & (radius <= 56)]
    green = (arc[:, 1] > 150) & (arc[:, 0] < 140) & (arc[:, 2] < 120)
    orange = (arc[:, 0] > 215) & (arc[:, 1] > 115) & (arc[:, 1] < 175) & (arc[:, 2] < 70)
    return bool(green.mean() > 0.15 or orange.mean() > 0.15)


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
    A drawer that a routine was stopped at stays open and hides icons as well.
    """
    frame = screen.frame()
    if screen.sees(frame, research.DRAWER_UP):
        research.shut_drawer(screen)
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


def chat_packets(turn: Turn) -> Done:
    """The red envelope over the chat's line, which costs a look when it is not there."""
    opened = packets.open_packets(turn.screen)
    if opened is None:
        return Done("no envelope", 120)
    if opened == 0:
        # It would be there again at once, and hold up the others every run.
        return Done("an envelope, and nothing with a number in the chat", 1800)
    return Done(f"opened {opened}", 120)


def mail(turn: Turn) -> Done:
    screen = turn.screen
    screen.press(MAIL, MAIL_ALL)
    _read_all(screen)
    # The button does only the tab it is pressed on.
    for name in _unread_tabs(screen.frame()):
        screen.client.tap(*MAIL_TABS[name])
        screen.pause(1.5)
        _read_all(screen)
        if name in _unread_tabs(screen.frame()):
            _read_singly(screen)
    left = _unread_tabs(screen.frame())
    detail = f"still unread: {', '.join(left)}" if left else "read and claimed all"
    return Done(detail, 3 * 3600)


def _read_all(screen: ChoreScreen) -> None:
    screen.client.tap(*screen.need(MAIL_ALL).center)
    # What was claimed is shown in a window. It dims the other tabs' badges and
    # swallows the next tap, so until 2026-12-23 those tabs were left unread.
    dots.dismiss(screen)
    screen.need(MAIL_ALL)


def _read_singly(screen: ChoreScreen) -> None:
    """Open what "Read & Claim All" left unread. Nothing inside is pressed."""
    for _ in range(MAIL_SINGLY):
        frame = screen.frame()
        row = next((y for y in MAIL_ROWS if _is_unread(frame, y)), None)
        if row is None:
            return
        screen.client.tap(MAIL_ROW_X, row)
        screen.pause(2.0)
        # Delete is where "Read & Claim All" was: only the arrow leads back.
        screen.press(BACK_ARROW, MAIL_ALL, retap=False)
        dots.dismiss(screen)


def _is_unread(frame: Frame, row: int) -> bool:
    """An unread mail is white paper, a read one is tan."""
    assert frame.rgb is not None
    paper = frame.rgb[row + 50 : row + 65, 860:900].astype(int)
    return bool(paper[..., 2].mean() > 195 and paper[..., 0].mean() > 235)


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


def season_boss(turn: Turn) -> Done:
    """The day's four attacks on the season's boss, in its hours after the reset.

    The page's count decides, not the squads sent: one that came too late is not
    on it. It is read before anything a squad needs is asked for, or the fourth
    attack could leave no energy to come back with for the rewards. This goes
    before the radar and rallies, which have the rest of the day.
    """
    now, energy, history = turn.now, turn.state.energy, turn.history
    leaves = day_start(now) + BOSS_STANDS
    if now >= leaves:
        return Done("its hours after the reset are over", _tomorrow(now))
    if (why := rally_blocked(now, turn.windows)) is not None:
        return Done(f"not now: {why}", 900)
    if energy is None or history is None:
        return Done("this account's energy is not known yet", 600)

    def wait(detail: str, seconds: float) -> Done:
        until = min(seconds + 300, (leaves - now).total_seconds())
        history.succeeded(BOSS_WAITS, now.timestamp(), until)
        return Done(detail, seconds)

    frame = turn.screen.frame()
    home = [s.number for s in turn.account.squads if not squad_is_out(frame, s.number)]
    count = boss.open_card(turn.screen)
    if count is not None and count >= BOSS_ATTACKS_A_DAY:
        history.succeeded(BOSS_WAITS, now.timestamp(), 0.0)
        took = ", took the rewards" if boss.claim(turn.screen) else ""
        return Done(f"all {BOSS_ATTACKS_A_DAY} are done{took}", _tomorrow(now))
    if now >= leaves - BOSS_LAST_CALL:
        history.succeeded(BOSS_WAITS, now.timestamp(), 0.0)
        # One on its way may still make it four.
        return Done("too late to send another", 60)
    if (left := energy.now(now)) < BOSS_ENERGY:
        return wait(f"energy about {left:.0f}", (BOSS_ENERGY - left) * energy.seconds_each)
    if not home:
        return wait("every squad is out", 120)
    boss.go(turn.screen)
    # Not read, so one at a time: a fifth would cost energy for nothing.
    most = BOSS_ATTACKS_A_DAY - count if count is not None else 1
    sent = []
    for number in home[:most]:
        if energy.now(now) < BOSS_ENERGY:
            break
        picked = partial(squad_is_picked, squad=number)
        went = boss.attack(turn.screen, PORTRAITS[number], picked)
        # Refused, the journal was behind: what we took for energy had been spent.
        energy = energy.spend(BOSS_ENERGY, now) if went else Energy(0, now, energy.seconds_each)
        # At once: the next squad may fail, and this one's energy is gone.
        turn.state = replace(turn.state, energy=energy)
        if not went:
            break
        sent.append(str(number))
    was = "?" if count is None else count
    return wait(f"was {was}/{BOSS_ATTACKS_A_DAY}; sent {', '.join(sent) or 'none'}", BOSS_COUNTS)


def _boss_first(turn: Turn) -> bool:
    history = turn.history
    return history is not None and history.ready_at(BOSS_WAITS) > turn.now.timestamp()


def radar_events(turn: Turn) -> Done:
    """Finish what is on the radar; collect it, unless today saves for tomorrow.

    Refills come at 02:00, 10:00 and 18:00 UTC, and the look after one is due
    then. While events wait for energy, rallies wait for them (`rally`).
    """
    screen, now, state = turn.screen, turn.now, turn.state
    frame = screen.frame()
    boss_first = _boss_first(turn)
    squad_free = (
        not boss_first
        and rally_blocked(now, turn.windows) is None
        and not all(squad_is_out(frame, squad.number) for squad in turn.account.squads)
    )
    radar.open_radar(screen)
    did = []
    if dog_time(now) and radar.call_dog(screen):
        did.append("called the dog")
    # A store with no room for the next refill loses it, so then it is made.
    full = state.radar is not None and (
        state.radar.stored + radar.REFILL > turn.account.radar_store
        and state.radar.seen_at >= now - timedelta(hours=8)
    )
    if (full or not saving_radar(now)) and radar.claim(screen):
        did.append("collected")
    energy = state.energy.now(now) if state.energy is not None and not boss_first else 0.0
    tally = radar.do_events(
        screen,
        energy=energy,
        squad_free=squad_free,
        go_back=lambda: to_map(screen),
        most=RADAR_A_TURN,
    )
    did += tally.done
    if tally.done and state.energy is not None:
        turn.state = replace(turn.state, energy=state.energy.spend(tally.spent, now))
    if turn.history is not None:
        # Cut off at a turn's most, the rest still needs its energy too.
        more = tally.left > 0 and len(tally.done) >= RADAR_A_TURN
        hold = 1800.0 if more or tally.why == radar.OUT_OF_ENERGY else 0.0
        turn.history.succeeded(RADAR_WAITS, now.timestamp(), hold)
    refill = day_start(now)
    while refill <= now:
        refill += timedelta(hours=8)
    # The dog's hours on a saving day end with the refill at the reset.
    due = refill if dog_time(now) else min(refill, dog_opens(now))
    wait = (due - now).total_seconds() + 60
    if tally.why is not None:
        wait = min(wait, 3 * 3600.0 if tally.why == radar.LOST else 900.0)
        did.append(tally.why)
    elif did:
        # Finished ones are to be collected, and then there may be new ones.
        wait = 120.0
    bags = _bags_left(turn, RADAR_JOB)
    if bags and tally.why == radar.OUT_OF_ENERGY and state.energy is not None and not boss_first:
        to_map(screen)
        did.append(f"opened {_open_bags(turn, RADAR_JOB, min(bags, BAGS_FOR_RADAR))} energy bags")
        wait = 60.0
    detail = ", ".join(did) or "nothing to do"
    return Done(f"{detail}; {tally.left} unfinished", wait)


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


def _option(turn: Turn, name: str, key: str) -> int:
    return option(name, turn.rules.get(name), key)


def _bags_left(turn: Turn, name: str) -> int:
    """How many energy bags the owner still lets this job open today."""
    most, history = _option(turn, name, BAGS), turn.history
    if not most or history is None:
        return 0
    today = history.ready_at(f"_bags_day_{name}") == day_start(turn.now).timestamp()
    return max(0, most - int(history.ready_at(f"_bags_{name}"))) if today else most


def _open_bags(turn: Turn, name: str, count: int) -> int:
    """Open some of today's bags, and add them to what we take for energy.

    They are written down before the first press: a run cut off in between must
    not open them again. With fewer in the store than asked for, there are none
    left, and the day's are over."""
    history = turn.history
    assert history is not None
    most = _option(turn, name, BAGS)
    used = most - _bags_left(turn, name) + count
    history.succeeded(f"_bags_day_{name}", day_start(turn.now).timestamp(), 0.0)
    history.succeeded(f"_bags_{name}", float(used), 0.0)
    opened = shelter.use_energy_bags(turn.screen, count)
    if opened < count:
        history.succeeded(f"_bags_{name}", float(most), 0.0)
    if turn.state.energy is not None:
        energy = turn.state.energy.add(opened * BAG_ENERGY, turn.now)
        turn.state = replace(turn.state, energy=energy)
    return opened


def _spending(turn: Turn) -> bool:
    """Whether a store that had filled up is still being spent."""
    history = turn.history
    return history is not None and history.ready_at(RALLY_SPENDS) > turn.now.timestamp()


def rally(turn: Turn) -> Done:
    """Send every squad that is home at the level it can beat, while energy lasts.

    The owner may have it wait for more energy than one rally takes, leave some,
    or open bags of ours. Thursday's end, short of the goal, asks for none of that.
    """
    if (why := rally_blocked(turn.now, turn.windows)) is not None:
        return Done(f"no rallies: {why}", 600)
    if turn.state.energy is None:
        return Done("this account's energy is not known yet", 600)
    if turn.history is not None and turn.history.ready_at(RADAR_WAITS) > turn.now.timestamp():
        return Done("the energy goes to the radar first", 600)
    if _boss_first(turn):
        return Done("the energy goes to the season's boss first", 300)
    now, energy = turn.now, turn.state.energy
    goal = _short_of_goal(turn)
    #: A rally is begun with this much, and a store that waited with `start`.
    enough = RALLY_ENERGY + (0 if goal else _option(turn, RALLY_JOB, KEEP))
    start = enough if goal else max(enough, _option(turn, RALLY_JOB, START_AT))
    bags = 0 if goal else _bags_left(turn, RALLY_JOB)
    have = energy.now(now)
    # A claim may fill it at once, so a long wait is looked at again in between.
    most_wait = RALLY_ENERGY * energy.seconds_each
    if start > enough and have < start and not _spending(turn):
        wait = min(most_wait, (start - have) * energy.seconds_each)
        return Done(f"energy about {have:.0f} of {start}", wait)
    sent: list[str] = []
    for squad in turn.account.squads:
        short = math.ceil((enough - energy.now(now)) / BAG_ENERGY)
        if short > bags and short > 0 and not goal:
            break
        to_map(turn.screen)
        if squad_is_out(turn.screen.frame(), squad.number):
            continue
        if short > 0:
            if goal:
                if shelter.use_energy_bags(turn.screen, BAGS_A_RALLY) < BAGS_A_RALLY:
                    raise turn.screen.fail("no row with an energy bag to use")
                energy = energy.add(BAGS_A_RALLY * BAG_ENERGY, now)
            else:
                opened = _open_bags(turn, RALLY_JOB, short)
                energy, bags = turn.state.energy, _bags_left(turn, RALLY_JOB)
                if opened < short:
                    break
            to_map(turn.screen)
        if not _send(turn.screen, squad):
            # The journal was behind: what we took for energy had been spent.
            turn.state = replace(turn.state, energy=Energy(0, now, energy.seconds_each))
            did = f"sent {', '.join(sent) or 'none'}; the game says the energy is short"
            # At nothing, the next run opens bags, where they may be used.
            return Done(did, 60 if goal or bags else RALLY_ENERGY * energy.seconds_each)
        energy = energy.spend(RALLY_ENERGY, now)
        turn.state = replace(turn.state, energy=energy)
        sent.append(f"{squad.number} at Lv.{squad.level}")
    left = energy.now(now)
    more = left >= enough or bags * BAG_ENERGY >= enough - left
    if turn.history is not None:
        # Squads come home in some minutes; an event may keep them for hours.
        turn.history.succeeded(RALLY_SPENDS, now.timestamp(), 3 * 3600.0 if more else 0.0)
    # A rally gathers for a minute, and its squad is home about two later.
    wait = 240.0 if goal or more else min(most_wait, (start - left) * energy.seconds_each)
    return Done(f"sent {', '.join(sent) or 'none'}; energy about {left:.0f}", wait)


def _send(screen: ChoreScreen, squad: Squad) -> bool:
    """False, with nothing sent, where the game asks for more energy instead."""
    screen.press(MAGNIFIER, SEARCH)
    if screen.locate(RALLY_TAB_ON) is None:
        screen.client.tap(*RALLY_TAB)
        screen.need(RALLY_TAB_ON)
    screen.client.tap(*screen.need(BRUTE).center)
    screen.pause(0.5)
    _set_level(screen, squad.level)
    # Once found, the search panel is gone and the map lies under the button.
    screen.press(SEARCH, RALLY, retap=False)
    screen.client.tap(*screen.need(RALLY).center)
    if screen.wait_for(MARCH) is None:
        if screen.locate(GET_ENERGY) is not None:
            return False
        raise screen.fail("pressed Rally and neither March nor Get Energy came")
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
    return True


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
    """The journal knows an act used by hand too, but runs behind the game, so
    what this presses is also written down here."""
    running = {number for number, until, _ in turn.state.acts if until and until > turn.now}
    ill_at = turn.state.ill_at
    heal = ill_at is not None and turn.now - ill_at <= ILL_FOR
    history, now = turn.history, turn.now.timestamp()
    if history is None:
        return Done(*shelter.use_acts(turn.screen, running, heal=heal))
    running |= {n for n in shelter.ACT_CARDS if history.ready_at(f"_act_{n}") > now}
    # Healed already, though the journal has not heard of it.
    heal = heal and history.ready_at(f"_act_{shelter.HEAL}") <= now
    return Done(
        *shelter.use_acts(
            turn.screen,
            running,
            lambda n: history.succeeded(
                f"_act_{n}",
                now,
                ILL_FOR.total_seconds() if n == shelter.HEAL else shelter.ACT_RUNS,
            ),
            heal=heal,
        )
    )


def warehouse_gift(turn: Turn) -> Done:
    if turn.state.gift is not None and (wait := turn.state.gift[1] - turn.now) > timedelta(0):
        # Not longer than an hour: the count starts over with the day.
        return Done("not ready yet", min(3600.0, wait.total_seconds() + 60))
    return Done(*shelter.warehouse_gift(turn.screen))


def radio_recruit(turn: Turn) -> Done:
    return Done(*shelter.recruit_free(turn.screen))


def energy_claim(turn: Turn) -> Done:
    """What would go over the cap is lost, so each waits until it fits."""
    if turn.state.energy is None:
        return Done("this account's energy is not known yet", 600)
    left = turn.state.energy.now(turn.now)
    room = ENERGY_MAX - left
    if room < min(gives for _, gives in shelter.FREE_ROWS):
        return Done(f"energy about {left:.0f}: no room for it yet", 1800)
    taken, waiting = shelter.claim_energy(turn.screen, room)
    if taken:
        # The journal will say so in half a minute; the rally after this is now.
        turn.state = replace(turn.state, energy=turn.state.energy.add(taken, turn.now))
    detail = f"took {taken} energy" if taken else "nothing taken"
    if waiting:
        return Done(f"{detail}, more when there is room", 1800)
    # The station's comes once in each half of the game day.
    half = day_start(turn.now) + timedelta(hours=12)
    ahead = half if turn.now < half else half + timedelta(hours=12)
    return Done(detail, (ahead - turn.now).total_seconds() + 120)


def vip_claim(turn: Turn) -> Done:
    return Done(dots.vip(turn.screen), _tomorrow(turn.now))


def season_dailies(turn: Turn) -> Done:
    return Done(*season.dailies(turn.screen))


def wounded_heal(turn: Turn) -> Done:
    return Done(*errands.heal(turn.screen))


def auto_rally_join(turn: Turn) -> Done:
    """Not begun while squads must stay home. It is not switched off for that:
    the owner's word covers rallies we start."""
    if (why := rally_blocked(turn.now, turn.windows)) is not None:
        return Done(f"not now: {why}", 900)
    until = turn.state.auto_join_until
    if until is not None and until - turn.now > LAST_HOUR:
        return Done("it is on", (until - turn.now - LAST_HOUR).total_seconds() + 60)
    return Done(*errands.auto_rally(turn.screen))


def shadow_calls(turn: Turn) -> Done:
    return Done(*errands.calls(turn.screen, grades_wanted(turn.now)))


def unit_training_chests(turn: Turn) -> Done:
    """While Unit Training is on: finish each kind's training once by speedups,
    the shooters' once more if the third chest needs it, and take the chests."""
    start, end = unit_training(turn.now)
    if turn.now < start:
        return Done("not on now", (start - turn.now).total_seconds() + 120)
    after = (end - turn.now).total_seconds()
    later = (unit_training(end)[0] - turn.now).total_seconds() + 120
    history, at = turn.history, turn.now.timestamp()
    trained: set[str] = set()

    def is_done(what: str) -> bool:
        return what in trained or (history is not None and history.ready_at(f"_ut_{what}") > at)

    def mark(what: str) -> None:
        trained.add(what)
        if history is not None:
            history.succeeded(f"_ut_{what}", at, after)

    def train_through(camp: str, what: str) -> None:
        """Stopped between the speedups and Train, the next run only presses
        Train: the soldiers of that training are waiting to be taken in."""
        training.go_to_camp(turn.screen, camp)
        if not is_done(f"{what}_sped"):
            if training.is_idle(turn.screen):
                training.train(turn.screen)
            training.finish(turn.screen)
            mark(f"{what}_sped")
        # This takes them in, which is what the event counts most.
        if training.is_idle(turn.screen):
            training.train(turn.screen)
        mark(what)

    if left := [camp for camp in training.CAMP_TABS if not is_done(camp)]:
        training.open_training(turn.screen)
        for camp in left:
            if turn.screen.time_left() < A_CAMP:
                return Done(f"{len(left)} camps were left, not all are done", 60)
            train_through(camp, camp)
        if turn.screen.time_left() < A_CAMP:
            return Done("trained all three, the chests are next", 60)
        to_map(turn.screen)
    training.open_event(turn.screen)
    chests, box = training.take_chests(turn.screen)
    detail = f"{chests} chests are taken" + (", and the box" if box else "")
    if chests == len(training.CHEST_X):
        return Done(detail, later)
    if is_done(ONCE_MORE):
        return Done(f"{detail}; the shooters were trained twice", later)
    if turn.screen.time_left() < A_CAMP:
        return Done(f"{detail}; the shooters train once more", 60)
    to_map(turn.screen)
    training.open_training(turn.screen)
    train_through("shooter", ONCE_MORE)
    return Done(f"{detail}; trained the shooters once more", 60)


def camp_training(turn: Turn) -> Done:
    """Start T10 again in every camp that trains nobody."""
    training.open_training(turn.screen)
    started = []
    for camp in training.CAMP_TABS:
        training.go_to_camp(turn.screen, camp)
        if training.is_idle(turn.screen):
            training.train(turn.screen)
            started.append(camp)
    # The login says when a queue ends; one begun since then it does not know.
    ends = [q.ends for q in turn.state.queues if q.kind in CAMPS and q.ends > turn.now]
    wait = min(((e - turn.now).total_seconds() + 60 for e in ends), default=CAMPS_AGAIN)
    return Done(f"started {', '.join(started) or 'none, all train'}", min(wait, CAMPS_AGAIN))


def research_claim(turn: Turn) -> Done:
    """Take in the research that is finished; what comes next is the owner's choice."""
    took = research.claim(turn.screen)
    # Known from the login, as for the camps.
    ends = [q.ends for q in turn.state.queues if q.kind == RESEARCH and q.ends > turn.now]
    wait = min(((e - turn.now).total_seconds() + 60 for e in ends), default=RESEARCH_AGAIN)
    return Done(f"took in {took}" if took else "none is finished", min(wait, RESEARCH_AGAIN))


def _tomorrow(now: datetime) -> float:
    """Seconds to a little after the next reset."""
    return (day_start(now) + timedelta(days=1, minutes=5) - now).total_seconds()


def daily_task_claim(turn: Turn) -> Done:
    """Now and then through the day, and once shortly before the reset, when what
    was not taken is lost."""
    took = daily_tasks.claim(turn.screen)
    last = _tomorrow(turn.now) - TASKS_LAST
    wait = min(TASKS_AGAIN, last) if last > 0 else _tomorrow(turn.now)
    return Done("took the finished tasks" if took else "none is finished", wait)


def workshop_gears(turn: Turn) -> Done:
    if workshop.claim_gears(turn.screen):
        return Done("took the day's gears", _tomorrow(turn.now))
    used = dict(turn.state.hero_used).get(HERO_GEAR)
    if used is not None and used >= day_start(turn.now):
        return Done("already taken", _tomorrow(turn.now))
    return Done("the hero's face is not over the workshop", WORKSHOP_AGAIN)


def vehicle_upgrade(turn: Turn) -> Done:
    came = workshop.upgrade_free(turn.screen)
    if came == "hidden":
        return Done("the hero's gears are to be taken first", 1800)
    if came == "more":
        return Done("used one, and it still says Free", 1800)
    used = turn.state.car_free
    if came == "used" or (used is not None and used[0] >= day_start(turn.now) and used[1]):
        return Done(
            "used the free upgrade" if came == "used" else "already used", _tomorrow(turn.now)
        )
    return Done("no free upgrade is offered", WORKSHOP_AGAIN)


def treasure_scout(turn: Turn) -> Done:
    """Today's three large treasures: what allies shared, else what the maps found."""
    now, history, energy = turn.now, turn.history, turn.state.energy
    if history is None or energy is None or energy.now(now) < season.SCOUT_ENERGY:
        return Done("no energy for a scout", 900)
    at = now.timestamp()
    slots = [f"_treasure_{n}" for n in range(1, season.LARGE_A_DAY + 1)]
    free = [slot for slot in slots if history.ready_at(slot) <= at]
    # Ended ones are kept for a day, and may be yesterday's.
    by_hand = sum(turn.account.uid in s.people and s.ends > now for s in turn.state.treasures)
    if not free or by_hand >= season.LARGE_A_DAY:
        if (wait := _squad_home(turn, history)) > 0:
            return Done("today's treasures are done, a squad is still out", wait)
        return Done("today's treasures are done", 2 * 3600 if free else _tomorrow(now))

    def scouted(where: str) -> Done:
        history.succeeded(free[0], at, _tomorrow(now))
        turn.state = replace(turn.state, energy=energy.spend(season.SCOUT_ENERGY, now))
        return Done(f"scouted {where}", 60)

    tried: set[int] = set()
    while (offer := season.shared(turn.screen, tried)) is not None:
        card, came = offer
        if came == season.SCOUTED:
            return scouted("one an ally shared")
        if came in (season.NO_ENERGY, season.NOBODY_FREE):
            return Done(came, 900)
        tried.add(card)
        to_map(turn.screen)
    return _from_the_maps(turn, history, scouted)


def _squad_home(turn: Turn, history: Schedule) -> float:
    """Call the squad at a lantern home once it is there: 0, or when to look again."""
    at, there = turn.now.timestamp(), history.ready_at(SQUAD_OUT)
    if there == 0:
        return 0.0
    if at < there:
        return there - at + 20
    to_map(turn.screen)
    # Not seen for long: somebody called it, or it was beaten home.
    if not season.call_home(turn.screen) and at - there < 900:
        return 120.0
    history.succeeded(SQUAD_OUT, 0.0, 0.0)
    return 0.0


def _from_the_maps(turn: Turn, history: Schedule, scouted: Callable[[str], Done]) -> Done:
    now, home, spots = turn.now, turn.state.home, turn.state.treasures
    if home is None:
        return Done("none shared, and the map has not shown our shelter yet", 1800)
    at = now.timestamp()
    resting = {s.uuid for s in spots if history.ready_at(f"_spot_{s.uuid}") > at}
    if rally_blocked(now, turn.windows) is not None:
        spots = tuple(s for s in spots if not s.unlit)  # squads stay home
    spot = season.next_spot(spots, home, turn.account.uid, now, resting)
    lit = spot is not None and history.ready_at(f"_lit_{spot.uuid}") > at
    # Its lantern is no longer the one to go to.
    if not lit and (wait := _squad_home(turn, history)) > 0:
        return Done("a squad is still out at a lantern", wait)
    if spot is None:
        return Done("none shared and none within reach", 1800)
    where = f"({spot.x}, {spot.y})"
    came = season.explore(turn.screen, turn.account.server, spot, may_light=not lit)
    if came == season.LIGHTING:
        there = season.distance(home, spot) / season.SQUAD_SPEED
        history.succeeded(f"_lit_{spot.uuid}", at, 6 * 3600.0)
        history.succeeded(SQUAD_OUT, at, there)
        return Done(f"sent a squad to light {where}", there + 20)
    if came in (season.NO_ENERGY, season.NOBODY_FREE):
        return Done(came, 900)
    # Whatever else came of it, this spot has had its turn.
    history.succeeded(f"_spot_{spot.uuid}", at, 12 * 3600.0)
    if lit:
        history.succeeded(SQUAD_OUT, at, 0.0)
        _squad_home(turn, history)
    return scouted(where) if came == season.SCOUTED else Done(f"{came} {where}", 60)


#: Every routine there is, in the order they get their turn. Which of them an
#: account runs is its entry in accounts.py.
ROUTINES: dict[str, Routine] = {
    "alliance_help": alliance_help,
    "energy_claim": energy_claim,
    "season_boss": season_boss,
    "radar_events": radar_events,
    "zombie_rally": rally,
    "pet_skill_use": pet_skills,
    "mail_claim": mail,
    "red_dot_claim": red_dots,
    "chat_packet_open": chat_packets,
    "vip_claim": vip_claim,
    "daily_task_claim": daily_task_claim,
    "season_dailies": season_dailies,
    "treasure_scout": treasure_scout,
    "duel_score": duel_score,
    "wounded_heal": wounded_heal,
    "auto_rally_join": auto_rally_join,
    "shadow_calls_dispatch": shadow_calls,
    "unit_training_chests": unit_training_chests,
    "camp_training": camp_training,
    "research_claim": research_claim,
    # These drive the shelter's camera, about a minute each, so they come last.
    "warehouse_gift_claim": warehouse_gift,
    "radio_recruit": radio_recruit,
    "survivor_act_use": survivor_acts,
    # In this order: the gears' bubble hides the upgrade's.
    "workshop_gear_claim": workshop_gears,
    "vehicle_free_upgrade": vehicle_upgrade,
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


def lost_since(history: Schedule, now: float) -> float | None:
    """Since when runs have been missing the map, if the last of them just did."""
    since = history.ready_at(LOST)
    return since if since and now - history.ready_at(LOST_AGAIN) <= SAME_LOSS else None


#: These use or save energy and keep their order: what is claimed before a
#: rally, and what the radar holds back from one.
ENERGY_FIRST = (
    "alliance_help",
    "energy_claim",
    "season_boss",
    "radar_events",
    "zombie_rally",
)
#: Due for this long, a routine goes before the others. Without it the last ones
#: of the table waited for good behind those that filled every run (2026-12-24).
LONG_DUE = 1800.0
#: One that a whole run was not enough for lets the others go first for so long.
TOO_LONG = 1800.0
A_WHOLE_RUN = 120.0
#: Not begun with less time than their walk takes. On one PC 33 of them were cut
#: off in two days, each after a minute that was then lost to the others.
SHELTER_WALKS = frozenset(
    {
        "warehouse_gift_claim",
        "radio_recruit",
        "survivor_act_use",
        "workshop_gear_claim",
        "vehicle_free_upgrade",
    }
)


def _taken_today(turn: Turn, name: str) -> bool:
    """Whether the journal says for sure that today's was taken, by a person too.

    Only what leaves nothing else to do on the screen is known this way. The
    season's boss is not: its rewards are on the page that counts the attacks.
    Nor is the vehicle's upgrade: how many a day are free differs by account.
    """
    at = dict(turn.state.taken).get(name)
    return at is not None and at >= day_start(turn.now)


def _in_turn(history: Schedule, now: float) -> list[str]:
    """The routines in the order to do them: the longest due first, then the table's."""
    late = [
        name
        for name in ROUTINES
        if name not in ENERGY_FIRST and now - history.ready_at(name) >= LONG_DUE
    ]
    late.sort(key=history.ready_at)
    return late + [name for name in ROUTINES if name not in late]


def may_run(history: Schedule, name: str, rule: Rule, now: float) -> bool:
    """Whether `rule` lets the job run now; its own timing decides after that.

    A time that was reserved makes it due, whatever it said of itself before.
    Taken out of the queue, it is back only once that time is over.
    """
    local, back = datetime.fromtimestamp(now), history.back_at(name)
    if (opened := rule.opened(local, back)) is not None:
        mark = f"_opened_{name}"
        if history.ready_at(mark) < opened.timestamp():
            history.make_due(name)
            history.succeeded(mark, opened.timestamp(), 0.0)
    return rule.may_run(local, back)


def run_due(
    turn: Turn,
    history: Schedule,
    clock: Callable[[], float],
    only: str | None = None,
    game_is_up: Callable[[], bool] = lambda: True,
) -> list[Outcome]:
    """Do each allowed routine that is due, from the map and back to it."""
    outcomes: list[Outcome] = []

    def over(outcome: Outcome) -> None:
        outcomes.append(outcome)
        history.record(outcome.name, clock(), ok=outcome.ok, detail=outcome.detail)

    for name in _in_turn(history, clock()):
        routine = ROUTINES[name]
        rule = turn.rules.get(name) or Rule(on=name in turn.account.routines)
        if only not in (None, name):
            continue
        if only is None and not may_run(history, name, rule, clock()):
            continue
        if only is None and not history.is_due(name, clock()):
            continue
        if only is None and _taken_today(turn, name):
            next_in = _tomorrow(turn.now) if rule.every is None else rule.every * 60.0
            history.succeeded(name, clock(), next_in)
            over(Outcome(name, True, "already taken"))
            continue
        if only is None and name in SHELTER_WALKS and turn.screen.time_left() < shelter.A_WALK:
            # It stays due, and once it has waited LONG_DUE it goes first.
            continue
        try:
            to_map(turn.screen)
        except ScreenError as exc:
            # No routine's fault either: the servers are down, or the game has
            # hung. Counted, one maintenance would switch every routine off.
            if lost_since(history, clock()) is None:
                history.succeeded(LOST, clock(), 0.0)
            history.succeeded(LOST_AGAIN, clock(), 0.0)
            over(Outcome("getting to the map", False, str(exc), exc.shot))
            break
        except (OutOfTimeError, AdbError, subprocess.TimeoutExpired) as exc:
            over(Outcome(name, False, f"never got to the map: {exc}"))
            break
        if history.ready_at(LOST) != 0:
            history.succeeded(LOST, 0.0, 0.0)
        whole = turn.screen.time_left() >= A_WHOLE_RUN
        history.started(name, clock())
        try:
            done = routine(turn)
        except OutOfTimeError as exc:
            # Not its fault if it began late: it stays due. With a run to itself
            # it would do the same again, in front of everything else.
            if whole:
                history.succeeded(name, clock(), TOO_LONG)
            over(Outcome(name, False, str(exc)))
            break
        except (AdbError, subprocess.TimeoutExpired) as exc:
            # Nor is an emulator that does not answer, on a PC with its hands
            # full. Counted, one busy half hour would switch everything off.
            over(Outcome(name, False, f"the emulator did not answer: {exc}"))
            break
        except ScreenError as exc:
            if not game_is_up():
                # It went away under the routine, which stays due.
                over(Outcome(name, False, f"the game cannot be seen: {exc}", exc.shot))
                break
            over(Outcome(name, False, str(exc), exc.shot))
            if history.failed(name, clock(), str(exc)):
                log.warning("auto.switched_off", name=name)
            continue
        next_in = done.next_in if rule.every is None else rule.every * 60.0
        history.succeeded(name, clock(), next_in)
        over(Outcome(name, True, done.detail))
    return outcomes


__all__ = [
    "DUEL_SCAN",
    "LOST",
    "NAMES",
    "ROUTINES",
    "Done",
    "Turn",
    "duel_opponents",
    "event_windows",
    "lost_since",
    "may_run",
    "next_duel_map",
    "run_due",
]
