"""The errands: which missions go, and what is never pressed for them."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from typing import cast

import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageEnhance

from dw_collector.cloud.vision import Frame
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker import errands
from dw_collector.ui_worker.adb import AdbClient
from dw_collector.ui_worker.goto_screen import BACK_ARROW, TEMPLATES, Look, ScreenError
from dw_collector.ui_worker.planner import grades_wanted

INK = {"S": (245, 200, 50), "A": (225, 100, 235), "B": (100, 200, 245), "C": (120, 120, 120)}
ROWS = (786, 985, 1183)
SA = frozenset("SA")


class Game:
    """The events' list with the missions behind it."""

    def __init__(
        self,
        *,
        offers: str = "",
        refreshes: tuple[str, ...] = (),
        finished: int = 0,
        heroes: int = 9,
        away: int | None = None,
        looks: dict[str, list[Look]] | None = None,
        grey: frozenset[Look] = frozenset(),
        steps: dict[tuple[str, Look], str] | None = None,
    ) -> None:
        self.offers, self.refreshes = list(offers), list(refreshes)
        self.finished, self.heroes = finished, heroes
        self.away, self.picked = away, 0  # the row whose heroes are out
        self.extra, self.grey, self.steps = looks or {}, grey, steps or {}
        self.at, self.now = "map", 0.0
        self.sent: list[str] = []
        self.strays: list[tuple[str, int, int]] = []

    def looks(self) -> list[tuple[Look, tuple[int, int]]]:
        def put(*looks: Look) -> list[tuple[Look, tuple[int, int]]]:
            return [(look, (look.region[0] + 8, look.region[1] + 8)) for look in looks]

        if self.at == "events":
            card = errands.CALLS_CARD, ch.SYNDICATE
            return [*put(ch.EVENTS_TITLE), (card[0], (100, 400)), (card[1], (100, 900))]
        if self.at == "calls":
            rows = [errands.CALL_CLAIM] * self.finished + [errands.CALL_GO] * len(self.offers)
            paper = [errands.CALL_PAPER] if self.refreshes else []
            return [
                *put(errands.CALLS_UP, BACK_ARROW, *paper),
                *((look, (808, y - 20)) for look, y in zip(rows, ROWS, strict=False)),
            ]
        return put(
            *{
                "map": [ch.ON_MAP, ch.EVENTS],
                "mission": [errands.QUICK_DEPLOY, errands.DISPATCH],
                "ready": [errands.QUICK_DEPLOY, errands.DISPATCH],
                "window": [ch.CONGRATS],
            }.get(self.at, []),
            *self.extra.get(self.at, []),
        )

    def is_grey(self, look: Look) -> bool:
        if look is errands.QUICK_DEPLOY:
            return self.heroes == 0 or self.picked == self.away
        return look in self.grey or (look is errands.DISPATCH and self.at == "mission")

    def _box(self, look: Look, corner: tuple[int, int]) -> tuple[int, int, int, int]:
        width, height = Image.open(TEMPLATES / f"{look.template}.png").size
        return (*corner, corner[0] + width, corner[1] + height)

    def look(self) -> Frame:
        self.now += 0.5
        noise = np.random.default_rng(3).integers(40, 90, size=(1920, 1080, 3), dtype=np.uint8)
        image = Image.fromarray(noise)
        draw = ImageDraw.Draw(image)
        if self.at == "calls":
            for letter, y in zip(self.offers, ROWS[self.finished :], strict=False):
                draw.rectangle((104, y - 100, 154, y - 56), fill=INK[letter])
        for look, corner in self.looks():
            part = Image.open(TEMPLATES / f"{look.template}.png").convert("RGB")
            if look in (errands.QUICK_DEPLOY, errands.DISPATCH):  # cut while they were grey
                part = (
                    part
                    if self.is_grey(look)
                    else Image.blend(part, Image.new("RGB", part.size, (0, 190, 170)), 0.4)
                )
            elif self.is_grey(look):
                part = ImageEnhance.Color(part).enhance(0.0)
            image.paste(part, corner)
        return Frame.from_image(image)

    def tap(self, x: int, y: int) -> None:
        on = None
        for look, corner in self.looks():
            x0, y0, x1, y1 = self._box(look, corner)
            if x0 <= x < x1 and y0 <= y < y1:
                on = look
        if on is not None and (self.at, on) in self.steps:
            self.at = self.steps[self.at, on]
        elif on is ch.EVENTS:
            self.at = "events"
        elif on is errands.CALLS_CARD:
            self.at = "calls"
        elif on is errands.CALL_CLAIM:
            self.finished, self.at = 0, "window"
        elif on is errands.CALL_GO:
            row = min(range(len(ROWS)), key=lambda n: abs(ROWS[n] - y))
            self.picked, self.at = row - self.finished, "mission"
        elif self.at == "mission" and (x, y) == ch.ABOVE_MISSION:
            self.at = "map"
        elif on is errands.QUICK_DEPLOY and self.heroes:
            self.at = "ready"
        elif on is errands.DISPATCH and self.at == "ready":
            self.sent.append(self.offers.pop(self.picked))
            self.heroes, self.at = self.heroes - 1, "map"
        elif self.at == "calls" and (x, y) == errands.CALL_REFRESH and self.refreshes:
            self.offers = list(self.refreshes.pop(0))
        elif self.at == "window":
            self.at = "calls"
        else:
            self.strays.append((self.at, x, y))

    def run(self, errand: Callable[[ch.ChoreScreen], errands.Came]) -> errands.Came:
        def sleep(seconds: float) -> None:
            self.now += seconds

        screen = ch.ChoreScreen(
            cast(AdbClient, self), sleep=sleep, clock=lambda: self.now, capture=self.look
        )
        screen.grant(400.0)
        return errand(screen)


def test_missions_of_both_grades_go_and_the_rest_is_refreshed_away() -> None:
    game = Game(offers="BAS", refreshes=("BB", "BA"), finished=0)
    detail, _ = game.run(lambda s: errands.calls(s, SA))
    assert game.sent == ["A", "S", "A"]
    assert detail == "sent 3 missions, used 2 orders: no order left for the others"
    assert game.strays == []


def test_the_finished_are_taken_first() -> None:
    game = Game(offers="A", finished=2)
    detail, _ = game.run(lambda s: errands.calls(s, SA))
    assert game.sent == ["A"] and game.finished == 0
    assert detail.startswith("took the finished ones, sent 1 missions")


def test_an_a_stays_on_a_day_for_s_only() -> None:
    game = Game(offers="AB")
    game.run(lambda s: errands.calls(s, frozenset("S")))
    assert game.sent == [] and game.strays == []


def test_a_mission_waits_for_its_heroes_and_no_order_is_spent() -> None:
    game = Game(offers="AB", refreshes=("SS",), heroes=0)
    detail, wait = game.run(lambda s: errands.calls(s, SA))
    assert "heroes" in detail and wait == 1200
    assert game.sent == [] and len(game.refreshes) == 1


def test_a_mission_whose_heroes_are_away_does_not_hold_up_the_next() -> None:
    game = Game(offers="AS", away=0)
    came, _ = game.run(lambda screen: errands.calls(screen, SA))
    assert game.sent == ["S"] and game.strays == []
    assert "heroes" in came


def test_a_round_that_never_began_stays_due(monkeypatch: pytest.MonkeyPatch) -> None:
    """Put off for a minute each time, it was never the one that waited longest."""
    monkeypatch.setattr(ch.ChoreScreen, "time_left", lambda _: errands.A_SEND - 1)
    with pytest.raises(ch.OutOfTimeError):
        Game(offers="S").run(lambda s: errands.calls(s, SA))


def test_a_letter_of_no_known_colour_is_not_sent() -> None:
    game = Game(offers="C")
    game.run(lambda s: errands.calls(s, SA))
    assert game.sent == []


def test_the_wounded_are_healed_with_help() -> None:
    game = Game(
        looks={"map": [errands.HOSPITAL], "ward": [ch.HEAL], "healing": [errands.HEAL_HELP]},
        steps={
            ("map", errands.HOSPITAL): "ward",
            ("ward", ch.HEAL): "healing",
            ("healing", errands.HEAL_HELP): "map",
        },
    )
    assert game.run(errands.heal)[0] == "healing, and asked for help"
    assert game.at == "map" and game.strays == []
    assert Game().run(errands.heal)[0] == "nobody is wounded"


@pytest.mark.parametrize("button", errands.AUTO_RALLY)
def test_auto_rally_is_begun_anew_on_or_off(button: Look) -> None:
    def game(grey: frozenset[Look]) -> Game:
        return Game(
            looks={
                "map": [errands.RALLIES],
                "list": [button],
                "options": [errands.ENABLE, errands.RALLY_OFF],
            },
            steps={
                ("map", errands.RALLIES): "list",
                ("list", button): "options",
                ("options", errands.ENABLE): "options",
            },
            grey=grey,
        )

    detail, wait = game(frozenset()).run(errands.auto_rally)
    assert detail == "auto-rally for 12 hours" and wait == 11.5 * 3600
    with pytest.raises(ScreenError, match="still off"):
        game(frozenset({errands.RALLY_OFF})).run(errands.auto_rally)


def test_only_s_goes_on_wednesday_and_saturday() -> None:
    # The game's day turns at 02:00 UTC: the 24th is a Thursday.
    assert grades_wanted(datetime(2026, 12, 24, 1, tzinfo=UTC)) == frozenset("S")
    assert grades_wanted(datetime(2026, 12, 24, 3, tzinfo=UTC)) == SA
    assert grades_wanted(datetime(2026, 12, 26, 3, tzinfo=UTC)) == frozenset("S")
