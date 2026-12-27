"""Finished research is taken in, nothing new is begun, and the drawer is shut."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import numpy as np
import pytest
from PIL import Image

from dw_collector.cloud.vision import Frame
from dw_collector.ui_worker import auto, research
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker.account_state import CAMPS, RESEARCH, AccountState, Queue
from dw_collector.ui_worker.accounts import Account
from dw_collector.ui_worker.adb import AdbClient
from dw_collector.ui_worker.goto_screen import BACK_ARROW, TEMPLATES, Look, ScreenError
from dw_collector.ui_worker.guard import AdbPolicy
from dw_collector.ui_worker.training import DRAWER

_BACKGROUND = np.random.default_rng(9).integers(40, 90, size=(1920, 1080, 3), dtype=np.uint8)
NOW = datetime(2026, 12, 27, 9, 22, tzinfo=UTC)
TITLE = (66, 1180)
#: The checks of the first and the second line.
CHECKS = ((476, 1250), (476, 1342))


class Game(AdbClient):
    """The shelter or the map, the drawer over either, and the page of a tech."""

    def __init__(
        self, *done: int, at: str = "shelter", drawer: bool = False, stuck: bool = False
    ) -> None:
        policy = AdbPolicy(collector_serial="127.0.0.1:5555", denylist=frozenset(), enumerated=True)
        super().__init__(policy=policy, serial="127.0.0.1:5555", dry_run=True)
        self.done, self.at, self.drawer, self.stuck = set(done), at, drawer, stuck
        self.lost = 0
        self.now = 0.0
        self.log: list[str] = []

    def sleep(self, seconds: float) -> None:
        self.now += seconds

    def shown(self) -> list[tuple[Look, tuple[int, int]]]:
        if self.at == "tech":
            return [(BACK_ARROW, (BACK_ARROW.region[0] + 8, BACK_ARROW.region[1] + 8))]
        looks = [ch.ON_MAP, auto.MAGNIFIER] if self.at == "map" else [ch.IN_SHELTER]
        shown = [(look, (look.region[0] + 8, look.region[1] + 8)) for look in looks]
        if self.drawer:
            shown.append((research.DRAWER_UP, TITLE))
            shown += [(research.DONE, CHECKS[line]) for line in sorted(self.done)]
        return shown

    def look(self) -> Frame:
        self.now += 0.5
        image = Image.fromarray(_BACKGROUND)
        for look, at in self.shown():
            image.paste(Image.open(TEMPLATES / f"{look.template}.png").convert("RGB"), at)
        return Frame.from_image(image)

    def tap(self, x: int, y: int) -> None:
        if self.at == "tech":
            left, top, right, bottom = BACK_ARROW.region
            if left <= x < right and top <= y < bottom:
                self.at = "shelter"
            else:
                self.log.append(f"stray {x},{y}")
            return
        if self.drawer:
            for line in sorted(self.done):
                left, top = CHECKS[line]
                if left <= x < left + 36 and top <= y < top + 40:
                    self.log.append(f"took {line}")
                    self.at, self.drawer = "tech", False
                    if not self.stuck:
                        self.done.discard(line)
                    return
            if (x, y) == research.DRAWER_SHUT:
                self.drawer = False
                return
        elif (x, y) == DRAWER:
            if self.lost:
                self.lost -= 1
            else:
                self.drawer = True
            return
        self.log.append(f"stray {x},{y}")

    def screen(self) -> ch.ChoreScreen:
        return ch.ChoreScreen(self, sleep=self.sleep, clock=lambda: self.now, capture=self.look)


@pytest.mark.parametrize("done", [(), (0,), (1,), (0, 1)])
def test_each_finished_research_is_taken_in_and_the_drawer_is_shut(done: tuple[int, ...]) -> None:
    game = Game(*done)
    assert research.claim(game.screen()) == len(done)
    assert game.log == [f"took {line}" for line in done]
    assert (game.at, game.drawer) == ("shelter", False)


def test_a_lost_tap_on_the_drawer_is_made_again() -> None:
    game = Game(0)
    game.lost = 1
    assert research.claim(game.screen()) == 1


def test_a_drawer_that_never_opens_is_a_failure() -> None:
    game = Game(0)
    game.lost = 99
    with pytest.raises(ScreenError, match="did not open"):
        research.claim(game.screen())
    assert game.log == []


def test_a_check_that_stays_is_a_failure_and_the_drawer_is_shut() -> None:
    game = Game(0, stuck=True)
    with pytest.raises(ScreenError, match="still not taken in"):
        research.claim(game.screen())
    assert game.log == ["took 0"] * research.QUEUES
    assert not game.drawer


def test_the_next_routine_shuts_a_drawer_that_was_left_open_on_the_map() -> None:
    game = Game(at="map", drawer=True)
    auto.to_map(game.screen())
    assert (game.at, game.drawer, game.log) == ("map", False, [])


def test_it_comes_back_when_the_next_research_ends() -> None:
    def next_in(*queues: Queue) -> float:
        account = Account("collector", "1", 580)
        turn = auto.Turn(Game().screen(), account, AccountState(queues=queues), NOW)
        return auto.research_claim(turn).next_in

    def ends(kind: int, **after: float) -> Queue:
        return Queue(1, kind, NOW + timedelta(**after))

    assert next_in() == auto.RESEARCH_AGAIN
    assert next_in(ends(RESEARCH, minutes=20)) == 21 * 60
    # The owner may have begun another, or sped this one up, since the login.
    assert next_in(ends(RESEARCH, days=2)) == auto.RESEARCH_AGAIN
    assert next_in(ends(RESEARCH, minutes=-5)) == auto.RESEARCH_AGAIN
    assert next_in(ends(next(iter(CAMPS)), minutes=20)) == auto.RESEARCH_AGAIN


def test_what_it_did_is_said() -> None:
    def said(*done: int) -> str:
        turn = auto.Turn(Game(*done).screen(), Account("collector", "1", 580), AccountState(), NOW)
        return auto.research_claim(turn).detail

    assert (said(), said(0, 1)) == ("none is finished", "took in 2")
    assert auto.ROUTINES["research_claim"] is auto.research_claim
