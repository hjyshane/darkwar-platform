"""The workshop's gifts and the daily tasks: what is free is pressed, once.

A small game draws each screen from the templates and changes with the taps.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, timedelta

import numpy as np
import pytest
from PIL import Image, ImageDraw

from dw_collector.cloud.vision import Frame
from dw_collector.ui_worker import auto, daily_tasks, shelter, workshop
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker.account_state import HERO_GEAR, AccountState
from dw_collector.ui_worker.accounts import Account
from dw_collector.ui_worker.adb import AdbClient
from dw_collector.ui_worker.goto_screen import BACK_ARROW, TEMPLATES, Look, ScreenError
from dw_collector.ui_worker.guard import AdbPolicy

GREEN, TEAL = (166, 213, 78), (111, 197, 188)
_BACKGROUND = np.random.default_rng(9).integers(40, 90, size=(1920, 1080, 3), dtype=np.uint8)
BUBBLE, BUTTON, CLAIM = (400, 760), (480, 1480), (390, 1454)
#: Half an hour after the reset.
NOW = datetime(2026, 12, 26, 2, 30, tzinfo=UTC)
#: What each window of Daily Tasks shows, and where.
TITLE, TAB, CROSS = (376, 314), (662, 1616), (886, 288)


class Game(AdbClient):
    """The shelter over the workshop, the workshop, and the clipboard's window."""

    def __init__(
        self,
        *,
        gears: bool = False,
        free: int = 0,
        tasks: bool = False,
        chests: int = 0,
        tab: str = "daily",
        button: tuple[int, int, int] = GREEN,
        stuck: bool = False,
    ) -> None:
        policy = AdbPolicy(collector_serial="127.0.0.1:5555", denylist=frozenset(), enumerated=True)
        super().__init__(policy=policy, serial="127.0.0.1:5555", dry_run=True)
        self.gears, self.free, self.tasks, self.chests = gears, free, tasks, chests
        self.tab, self.button, self.stuck = tab, button, stuck
        self.at, self.congrats, self.now = "shelter", 0, 0.0
        self.roof = True
        self.spent = 0
        self.log: list[str] = []

    def sleep(self, seconds: float) -> None:
        self.now += seconds

    def swipe(self, x1: int, y1: int, x2: int, y2: int, duration_ms: int = 300) -> None:
        pass

    def shown(self) -> list[tuple[Look, tuple[int, int]]]:
        if self.congrats:
            return [(ch.CONGRATS, (300, 560))]
        if self.at == "workshop":
            label = workshop.FREE if self.free else workshop.COSTS
            title = shelter.WORKSHOP_UP.region
            return [
                (shelter.WORKSHOP_UP, (title[0] + 8, title[1] + 8)),
                (BACK_ARROW, (BACK_ARROW.region[0] + 8, BACK_ARROW.region[1] + 8)),
                (label, BUTTON),
            ]
        if self.at == "tasks":
            if self.tab != "daily":
                return [(ch.TASKS_X, CROSS), (daily_tasks.DAILY_TAB, TAB)]
            shown = [(ch.TASKS_X, CROSS), (daily_tasks.DAILY_UP, TITLE)]
            return [*shown, (daily_tasks.CLAIM, CLAIM)] if self.tasks else shown
        world = ch.IN_SHELTER.region
        shown = [(ch.IN_SHELTER, (world[0] + 8, world[1] + 8)), (daily_tasks.CLIPBOARD, (24, 1658))]
        if self.gears:
            shown.append((workshop.HERO_BUBBLE, BUBBLE))
        elif self.free:
            shown.append((workshop.FREE_BUBBLE, BUBBLE))
        elif self.roof:
            shown.append((shelter.WORKSHOP, BUBBLE))
        return shown

    def look(self) -> Frame:
        self.now += 0.5
        image = Image.fromarray(_BACKGROUND)
        if self.at == "workshop" and not self.congrats:
            colour = self.button if self.free else TEAL
            ImageDraw.Draw(image).rectangle((365, 1472, 715, 1580), fill=colour)
        for look, at in self.shown():
            image.paste(Image.open(TEMPLATES / f"{look.template}.png").convert("RGB"), at)
        return Frame.from_image(image)

    def tap(self, x: int, y: int) -> None:
        def on(look: Look) -> bool:
            for shown, (left, top) in self.shown():
                if shown is look:
                    wide, high = Image.open(TEMPLATES / f"{look.template}.png").size
                    return left <= x < left + wide and top <= y < top + high
            return False

        if self.congrats:
            self.congrats -= 1
        elif on(workshop.HERO_BUBBLE):
            self.gears, self.congrats = False, 1
            self.log.append("gears")
        elif on(workshop.FREE_BUBBLE):
            self.at = "workshop"
        elif self.at == "workshop" and on(workshop.FREE):
            self.free -= 1
            self.log.append("free upgrade")
        elif self.at == "workshop" and on(workshop.COSTS):
            self.spent += 715
        elif on(daily_tasks.CLIPBOARD):
            self.at = "tasks"
        elif on(daily_tasks.DAILY_TAB):
            self.tab = "daily"
        elif on(daily_tasks.CLAIM):
            self.congrats, self.tasks = 1 + self.chests, self.stuck
            self.log.append("tasks")
        elif on(ch.TASKS_X) or on(BACK_ARROW):
            self.at = "shelter"
        else:
            self.log.append(f"stray {x},{y}")

    def screen(self) -> ch.ChoreScreen:
        return ch.ChoreScreen(self, sleep=self.sleep, clock=lambda: self.now, capture=self.look)


@pytest.fixture(autouse=True)
def _camera(monkeypatch: pytest.MonkeyPatch) -> None:
    """The way to the workshop has its own tests; here it only leaves the page."""
    monkeypatch.setattr(shelter, "go_to", lambda screen, drags: screen.reach(ch.IN_SHELTER))


def _turn(game: Game, state: AccountState | None = None, now: datetime = NOW) -> auto.Turn:
    return auto.Turn(game.screen(), Account("collector", "1", 580), state or AccountState(), now)


UNTIL_TOMORROW = timedelta(hours=23, minutes=35).total_seconds()


def test_the_gears_then_the_free_upgrade_and_no_gear_is_spent() -> None:
    game = Game(gears=True, free=1)
    assert auto.vehicle_upgrade(_turn(game)).next_in == 1800  # the face is in front
    assert game.log == []
    assert auto.workshop_gears(_turn(game)) == auto.Done("took the day's gears", UNTIL_TOMORROW)
    assert auto.vehicle_upgrade(_turn(game)) == auto.Done("used the free upgrade", UNTIL_TOMORROW)
    assert (game.log, game.spent) == (["gears", "free upgrade"], 0)


def test_the_bare_roof_means_nothing_is_left() -> None:
    game = Game()
    # Not known to be taken: looked for again, not given up for the day.
    assert auto.workshop_gears(_turn(game)).next_in == auto.WORKSHOP_AGAIN
    assert auto.vehicle_upgrade(_turn(game)).next_in == auto.WORKSHOP_AGAIN
    today = NOW - timedelta(minutes=5)
    state = AccountState(hero_used=((HERO_GEAR, today),), car_free=(today, 1))
    assert auto.workshop_gears(_turn(game, state)).next_in == UNTIL_TOMORROW
    assert auto.vehicle_upgrade(_turn(game, state)).next_in == UNTIL_TOMORROW
    # Yesterday's says nothing about today, nor does a count that began anew.
    before = NOW - timedelta(hours=1)
    state = AccountState(hero_used=((HERO_GEAR, before),), car_free=(before, 1))
    assert auto.workshop_gears(_turn(game, state)).next_in == auto.WORKSHOP_AGAIN
    assert auto.vehicle_upgrade(_turn(game, state)).next_in == auto.WORKSHOP_AGAIN
    state = replace(state, car_free=(today, 0))
    assert auto.vehicle_upgrade(_turn(game, state)).next_in == auto.WORKSHOP_AGAIN
    assert (game.log, game.spent) == ([], 0)


def test_a_view_without_the_workshop_is_a_failure_and_not_a_day_done() -> None:
    game = Game()
    game.roof = False
    with pytest.raises(ScreenError, match="not where the drags lead"):
        workshop.claim_gears(game.screen())


def test_free_is_pressed_once_a_run_even_if_more_are_free() -> None:
    game = Game(free=2)
    assert workshop.upgrade_free(game.screen()) == "more"
    assert game.log == ["free upgrade"]


def test_a_button_with_a_price_or_in_its_colour_is_not_pressed() -> None:
    game = Game(free=1, button=TEAL)
    with pytest.raises(ScreenError, match="does not say that it is free"):
        workshop.upgrade_free(game.screen())
    assert (game.log, game.spent) == ([], 0)

    class Late(Game):
        """The free one is used elsewhere while the page opens."""

        def tap(self, x: int, y: int) -> None:
            super().tap(x, y)
            self.free = 0

    game = Late(free=1)
    assert workshop.upgrade_free(game.screen()) == "none"
    assert (game.log, game.spent) == ([], 0)


@pytest.mark.parametrize("tab", ["daily", "growth"])
def test_finished_tasks_and_their_chests_come_at_one_press(tab: str) -> None:
    game = Game(tasks=True, chests=2, tab=tab)
    screen = game.screen()
    assert daily_tasks.claim(screen)
    assert (game.log, game.congrats) == (["tasks"], 0)
    # Its red cross is known, so the next routine finds its way out.
    screen.reach(ch.IN_SHELTER)
    assert game.at == "shelter"


def test_nothing_is_pressed_where_no_task_is_finished() -> None:
    game = Game()
    assert not daily_tasks.claim(game.screen())
    assert game.log == []


def test_a_claim_that_did_not_take_is_a_failure() -> None:
    with pytest.raises(ScreenError, match="still there"):
        daily_tasks.claim(Game(tasks=True, stuck=True).screen())


def test_the_tasks_are_looked_at_once_more_before_the_reset() -> None:
    def wait(hours: float) -> float:
        reset = datetime(2026, 12, 27, 2, tzinfo=UTC)
        return auto.daily_task_claim(_turn(Game(), now=reset - timedelta(hours=hours))).next_in

    assert wait(20) == auto.TASKS_AGAIN
    assert wait(2) == 85 * 60  # 35 minutes are left then
    assert wait(0.5) == 35 * 60  # that was the last; the next is after the reset


@pytest.mark.parametrize("words", ch.TAP_TO_CLOSE)
def test_a_first_logins_window_is_tapped_away(words: Look) -> None:
    class Greeting(Game):
        up = True

        def shown(self) -> list[tuple[Look, tuple[int, int]]]:
            return [(words, (456, 1440))] if self.up else super().shown()

        def tap(self, x: int, y: int) -> None:
            assert (x, y) == ch.BELOW_MIASMA
            self.up = False

    game = Greeting()
    game.screen().reach(ch.IN_SHELTER)
    assert not game.up


def test_the_templates_are_in_the_package() -> None:
    looks = [v for m in (workshop, daily_tasks) for v in vars(m).values() if isinstance(v, Look)]
    assert len(looks) >= 8
    assert all((TEMPLATES / f"{look.template}.png").is_file() for look in looks)
