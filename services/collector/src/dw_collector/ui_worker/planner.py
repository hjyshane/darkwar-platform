"""When a routine should act. Pure: a clock and some numbers in, a decision out.

The rules are the owner's (2026-12-23). A game day starts at 02:00 UTC, so
"Monday" here is Monday 02:00 to Tuesday 02:00 UTC.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from dw_collector.resetweek import RESET_HOUR_UTC, reset_week_start

MONDAY, TUESDAY, WEDNESDAY, THURSDAY, FRIDAY, SATURDAY, SUNDAY = range(7)

ENERGY_MAX = 200.0
RALLY_ENERGY = 15.0


def day_start(now: datetime) -> datetime:
    shifted = now.astimezone(UTC) - timedelta(hours=RESET_HOUR_UTC)
    midnight = shifted.replace(hour=0, minute=0, second=0, microsecond=0)
    return midnight + timedelta(hours=RESET_HOUR_UTC)


def game_weekday(now: datetime) -> int:
    """Monday is 0, as in datetime.weekday, but the day turns at 02:00 UTC."""
    return day_start(now).weekday()


def is_kill_day(now: datetime) -> bool:
    return game_weekday(now) == SATURDAY


def saving_radar(now: datetime) -> bool:
    """Monday and Wednesday save radar events for the duel days after them."""
    return game_weekday(now) in (MONDAY, WEDNESDAY)


#: On a day that saves, the dog is called this long before it ends: what it
#: brings is finished by then and collected on the duel day.
DOG_BEFORE_RESET = timedelta(hours=2)


def dog_time(now: datetime) -> bool:
    """Whether the radar's dog may be called now; once a day it brings ten events."""
    return not saving_radar(now) or now >= dog_opens(now)


def dog_opens(now: datetime) -> datetime:
    """When a day that saves lets the dog be called."""
    return day_start(now) + timedelta(days=1) - DOG_BEFORE_RESET


#: The day's top duel chest. The owner calls it 2M; the event gives the figure.
DUEL_GOAL = 2_028_000
TOP_UP = timedelta(hours=4)


def top_up_starts(now: datetime) -> datetime:
    """Four hours before the next Thursday (or this one) ends."""
    start = day_start(now)
    ahead = (THURSDAY - start.weekday()) % 7
    return start + timedelta(days=ahead + 1) - TOP_UP


def topping_up(now: datetime) -> bool:
    """Thursday's last four hours, when rallies may be paid for with energy bags."""
    return game_weekday(now) == THURSDAY and now >= top_up_starts(now)


#: Survival Preparedness changes its theme every four hours and has five, so a
#: theme comes back every 20 h. One Unit Training began then, by the game's own
#: calendar (its clock is two hours behind UTC), read 2026-12-23.
UNIT_TRAINING = datetime(2026, 12, 24, 18, tzinfo=UTC)
THEME = timedelta(hours=4)
THEMES = 5


def unit_training(now: datetime) -> tuple[datetime, datetime]:
    """The Unit Training that is on now, or else the next: its start and end."""
    turns = (now - UNIT_TRAINING) // (THEME * THEMES)
    start = UNIT_TRAINING + turns * THEME * THEMES
    if now >= start + THEME:
        start += THEME * THEMES
    return start, start + THEME


#: The season's boss stands on the map for three hours, four times a day: 374 of
#: `user.get.act.boss.march` all began at 02, 08, 14 or 20 UTC (2026-12-22).
BOSS_EVERY = timedelta(hours=6)
BOSS_STANDS = timedelta(hours=3)
#: What the game lets one account do a day (`push.act.boss.trans.update`).
BOSS_ATTACKS_A_DAY = 4


def boss_hours(now: datetime) -> tuple[datetime, datetime]:
    """When the boss stands: the hours that are on now, or else the next."""
    start = day_start(now)
    while now >= start + BOSS_STANDS:
        start += BOSS_EVERY
    return start, start + BOSS_STANDS


def grades_wanted(now: datetime) -> frozenset[str]:
    """Which Shadow Calls missions and trucks go: S and A, and on Wednesday and
    Saturday only S (the owner, 2026-12-24)."""
    return frozenset("S") if game_weekday(now) in (WEDNESDAY, SATURDAY) else frozenset("SA")


def first_pet_may_be_used(now: datetime, rest: timedelta, margin: timedelta) -> bool:
    """Whether using the first pet skill now leaves it ready for Monday.

    It scores in Monday's duel, so a use that would still be resting when
    Monday ends (less `margin`, to be found and pressed in) is held back.
    """
    if game_weekday(now) == MONDAY:
        return True
    next_monday = reset_week_start(now) + timedelta(days=7)
    return now + rest <= next_monday + timedelta(days=1) - margin


@dataclass(frozen=True)
class Energy:
    """Energy as the game counts it: an amount at a moment, growing until full."""

    amount: float
    at: datetime
    seconds_each: float = 273.0

    def now(self, now: datetime) -> float:
        if self.amount >= ENERGY_MAX:
            return self.amount
        grown = int(max(0.0, (now - self.at).total_seconds()) // self.seconds_each)
        return min(ENERGY_MAX, self.amount + grown)

    def spend(self, cost: float, now: datetime) -> Energy:
        """After paying `cost`; time already counted toward the next one is kept."""
        have = self.now(now)
        if self.amount >= ENERGY_MAX or have >= ENERGY_MAX:
            return Energy(have - cost, now, self.seconds_each)
        whole = int((now - self.at).total_seconds() // self.seconds_each)
        at = self.at + timedelta(seconds=max(0, whole) * self.seconds_each)
        return Energy(have - cost, at, self.seconds_each)

    def add(self, amount: float, now: datetime) -> Energy:
        """After taking `amount` from a claim or a bag."""
        return self.spend(-amount, now)


@dataclass(frozen=True)
class Window:
    """A stretch of time in which squads must stay home, and why."""

    name: str
    start: datetime
    end: datetime

    def covers(self, start: datetime, end: datetime) -> bool:
        return start < self.end and end > self.start


#: From sending a rally to the squad being home again: 5 min to gather, the
#: march there, the fight and the march back.
RALLY_TAKES = timedelta(minutes=10)


def rally_blocked(
    now: datetime, windows: Iterable[Window], takes: timedelta = RALLY_TAKES
) -> str | None:
    """Why no rally may start now, or None.

    Kill day is closed whole: whether a hostile tower stands in the hive is not
    something anything here can see, and a squad away then is the costly case.
    """
    if is_kill_day(now):
        return "kill day"
    for window in windows:
        if window.covers(now, now + takes):
            return window.name
    return None
