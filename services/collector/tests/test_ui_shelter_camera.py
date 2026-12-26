"""The shelter's camera: whether it stands still, and whether there is time to drive it."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import cast

import numpy as np
import pytest

from dw_collector.cloud.schedule import Schedule
from dw_collector.cloud.vision import Frame
from dw_collector.ui_worker import auto, shelter
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker.account_state import AccountState
from dw_collector.ui_worker.accounts import Account

SIZE = (1920, 1080)
#: Where the news crossed the view on 2026-12-24.
BAND = slice(658, 737)


def _smooth(noise: np.ndarray, reach: int) -> np.ndarray:
    for axis in (0, 1):
        total = np.cumsum(noise, axis=axis)
        noise = (total - np.roll(total, reach, axis=axis)) / reach
    return noise


def _land() -> np.ndarray:
    """Bare hills, as in the camera's corner: broad shapes with hardly a detail."""
    land = _smooth(np.random.default_rng(3).normal(size=(2400, 1600)), 40)
    return 90 + 15 * (land - land.mean()) / land.std()


LAND = _land()


def _view(down: int = 0, right: int = 0, *, news: bool = False, seed: int = 1) -> Frame:
    grey = LAND[200 + down : 200 + down + SIZE[0], 200 + right : 200 + right + SIZE[1]].copy()
    grey += np.random.default_rng(seed).normal(scale=0.3, size=SIZE)
    if news:
        words = np.random.default_rng(9).random((8, SIZE[1] // 10)) > 0.6
        grey[BAND] = 60 + 180 * np.kron(words, np.ones((10, 10)))[: BAND.stop - BAND.start]
    return Frame(grey, None)


def test_a_still_camera_is_still_while_the_news_cross_it() -> None:
    assert shelter._same_view(_view(), _view(seed=2))
    assert shelter._same_view(_view(), _view(seed=2, news=True))
    assert shelter._same_view(_view(news=True), _view(seed=2))
    # Gliding out its last pixels.
    assert shelter._same_view(_view(), _view(4, 4, seed=2))


def test_news_in_both_views_do_not_hide_that_the_camera_moved() -> None:
    assert not shelter._same_view(_view(), _view(180, 140, seed=2))
    assert not shelter._same_view(_view(news=True), _view(180, 140, seed=2, news=True))


def test_a_view_without_any_shape_says_nothing() -> None:
    flat = Frame(np.full(SIZE, 80.0), None)
    assert not shelter._same_view(flat, flat)


class Time:
    """A screen of which only the time left matters."""

    def __init__(self, left: float) -> None:
        self.left = left

    def time_left(self) -> float:
        return self.left


def test_a_walk_through_the_shelter_waits_for_a_run_with_time(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    done: list[str] = []

    def routine(name: str) -> Callable[[auto.Turn], auto.Done]:
        def run(turn: auto.Turn) -> auto.Done:
            done.append(name)
            return auto.Done("", 3600.0)

        return run

    names = ("survivor_act_use", "after")
    monkeypatch.setattr(auto, "ROUTINES", {name: routine(name) for name in names})
    monkeypatch.setattr(auto, "to_map", lambda screen: None)
    history = Schedule(tmp_path / "a.db")
    screen = Time(shelter.A_WALK - 1)
    now = datetime(2026, 12, 26, 12, tzinfo=UTC)
    account = Account("collector", "1", 580, routines=frozenset(names))
    turn = auto.Turn(cast(ch.ChoreScreen, screen), account, AccountState(), now, (), history)

    # The one after it needs no walk; and not to begin is no failure.
    assert [o.name for o in auto.run_due(turn, history, now.timestamp)] == ["after"]
    assert history.is_due("survivor_act_use", now.timestamp())
    assert history.failures("survivor_act_use") == 0
    screen.left = shelter.A_WALK
    assert [o.name for o in auto.run_due(turn, history, now.timestamp)] == ["survivor_act_use"]
    # A person who asks for it gets it, however little time there is.
    screen.left = 1.0
    asked = auto.run_due(turn, history, now.timestamp, "survivor_act_use")
    assert [o.name for o in asked] == ["survivor_act_use"]
    assert done == ["after", "survivor_act_use", "survivor_act_use"]
    history.close()


def test_every_walk_is_a_routine() -> None:
    assert auto.ROUTINES.keys() >= auto.SHELTER_WALKS


def test_acts_left_over_for_want_of_time_are_next_and_no_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class Board(Time):
        def frame(self) -> None: ...
        def pause(self, seconds: float) -> None:
            self.left -= 40.0

        def enabled(self, look: object) -> bool:
            return True

        def wait_for(self, look: object, seconds: float) -> Board:
            return self

        center = (0, 0)

        @property
        def client(self) -> Board:
            return self

        def tap(self, x: int, y: int) -> None: ...

    monkeypatch.setattr(shelter, "_open_acts", lambda screen: True)
    monkeypatch.setattr(shelter, "is_cooling", lambda frame, card: False)

    def use(left: float) -> tuple[str, float]:
        return shelter.use_acts(cast(ch.ChoreScreen, Board(left)))

    assert use(100.0) == ("used [1], the others next time", 60.0)
    assert use(1000.0) == ("used [1, 3]", shelter.ACT_RUNS)
