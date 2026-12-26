"""The chores against a pretend game that can be slow, drop taps and throw popups.

`Game` draws a screen from the same templates the driver looks for and moves
between screens when the right spot is tapped. Any tap that is not on a button
of the current screen is recorded as a stray, and no test may produce one.
"""

from __future__ import annotations

import sqlite3
from datetime import datetime
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from dw_collector.cloud.vision import Frame
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker.__main__ import _one_chore_at_a_time, _seconds_to_scan
from dw_collector.ui_worker.adb import AdbClient
from dw_collector.ui_worker.goto_screen import BACK_ARROW, TEMPLATES, Look
from dw_collector.ui_worker.guard import AdbPolicy

_BACKGROUND = np.random.default_rng(7).integers(40, 90, size=(1920, 1080, 3), dtype=np.uint8)
WHITE_X = ch.CLOSE_BUTTONS[0]
INSET = 10

#: What each screen shows.
SCREENS: dict[str, tuple[Look, ...]] = {
    "map": (ch.ON_MAP, ch.ALLIANCE),
    "shelter": (ch.IN_SHELTER, ch.ALLIANCE, ch.ADVENTURE, ch.EVENTS),
    "alliance": (ch.TECHS, ch.GIFTS, BACK_ARROW),
    "techs": (ch.TECHS_TITLE, ch.THUMB, BACK_ARROW),
    "donate": (ch.DONATE, WHITE_X),
    "gifts": (ch.GIFTS_TITLE, ch.QUICK_CLAIM, ch.RARE_TAB, BACK_ARROW),
    "gifts_empty": (ch.GIFTS_TITLE, ch.RARE_TAB, BACK_ARROW),
    "rare": (ch.GIFTS_TITLE, ch.RARE_UP, ch.QUICK_CLAIM, BACK_ARROW),
    "rare_empty": (ch.GIFTS_TITLE, ch.RARE_UP, BACK_ARROW),
    "rare_congrats": (ch.CONGRATS,),
    "gifts_congrats": (ch.CONGRATS,),
    "adventure": (ch.ADVENTURE_UP, ch.CHEST, BACK_ARROW),
    "reward": (ch.ADVENTURE_UP, ch.REWARD_TITLE, ch.REWARD_CLAIM, WHITE_X),
    "adventure_congrats": (ch.CONGRATS,),
    "events": (ch.EVENTS_TITLE, BACK_ARROW),
    "events_low": (ch.EVENTS_TITLE, ch.SYNDICATE, BACK_ARROW),
    "escort": (ch.LOOT_TAB, BACK_ARROW),
    "loot": (ch.LOOT_TAB, ch.REFRESH, BACK_ARROW),
    "sale": (WHITE_X,),
    "miasma": (ch.MIASMA,),
    "miasma_on": (ch.MIASMA_ON,),
    "unknown": (),
}
MOVES: dict[tuple[str, Look], str] = {
    ("map", ch.ON_MAP): "shelter",
    ("shelter", ch.IN_SHELTER): "map",
    ("shelter", ch.ALLIANCE): "alliance",
    ("shelter", ch.ADVENTURE): "adventure",
    ("alliance", ch.TECHS): "techs",
    ("alliance", ch.GIFTS): "gifts",
    ("alliance", BACK_ARROW): "shelter",
    ("techs", ch.THUMB): "donate",
    ("techs", BACK_ARROW): "alliance",
    ("donate", WHITE_X): "techs",
    ("gifts", ch.QUICK_CLAIM): "gifts_congrats",
    ("gifts", BACK_ARROW): "alliance",
    ("gifts_empty", ch.RARE_TAB): "rare",
    ("rare", ch.QUICK_CLAIM): "rare_congrats",
    ("rare", BACK_ARROW): "alliance",
    ("rare_empty", BACK_ARROW): "alliance",
    ("gifts_empty", BACK_ARROW): "alliance",
    ("adventure", ch.CHEST): "reward",
    ("adventure", BACK_ARROW): "shelter",
    ("reward", ch.REWARD_CLAIM): "adventure_congrats",
    ("shelter", ch.EVENTS): "events",
    ("events", BACK_ARROW): "shelter",
    ("events_low", BACK_ARROW): "shelter",
    ("events_low", ch.SYNDICATE): "escort",
    ("escort", ch.LOOT_TAB): "loot",
    ("escort", BACK_ARROW): "shelter",
    ("loot", ch.REFRESH): "loot",
    ("loot", BACK_ARROW): "shelter",
    ("sale", WHITE_X): "shelter",
}
AFTER_CONGRATS = {
    "gifts_congrats": "gifts_empty",
    "rare_congrats": "rare_empty",
    "adventure_congrats": "adventure",
}


def _box(look: Look) -> tuple[int, int, int, int]:
    width, height = Image.open(TEMPLATES / f"{look.template}.png").size
    x, y = look.region[0] + INSET, look.region[1] + INSET
    return x, y, x + width, y + height


_FRAMES: dict[tuple[str, frozenset[Look]], Frame] = {}


def _draw(name: str, grey: frozenset[Look]) -> Frame:
    """`grey` buttons lose their colour; a refresh button in it is not drawn."""
    if (name, grey) not in _FRAMES:
        image = Image.fromarray(_BACKGROUND)
        for look in SCREENS[name]:
            if look is ch.REFRESH and look in grey:
                continue
            tile = Image.open(TEMPLATES / f"{look.template}.png").convert("RGB")
            if look in grey:
                tile = tile.convert("L").convert("RGB")
            image.paste(tile, _box(look)[:2])
        _FRAMES[name, grey] = Frame.from_image(image)
    return _FRAMES[name, grey]


class Game(AdbClient):
    def __init__(self, screen: str = "map", *, lag: float = 0.0, drop: int = 0) -> None:
        policy = AdbPolicy(collector_serial="127.0.0.1:5555", denylist=frozenset(), enumerated=True)
        super().__init__(policy=policy, serial="127.0.0.1:5555", dry_run=True)
        self.screen, self.lag, self.drop = screen, lag, drop
        self.now = 0.0
        self.pending: tuple[float, str] | None = None
        self.donations = 14
        self.chest_full = True
        self.lists = 0
        self.refresh_back_at = 0.0
        self.refresh_dead = False
        self.miasma_stuck = False
        self.pressed: list[str] = []
        self.strays: list[tuple[int, int]] = []

    def sleep(self, seconds: float) -> None:
        self.now += seconds
        if self.pending is not None and self.now >= self.pending[0]:
            self.screen, self.pending = self.pending[1], None

    def look(self) -> Frame:
        self.sleep(0.5)
        grey: set[Look] = set()
        if self.screen == "donate" and self.donations == 0:
            grey.add(ch.DONATE)
        if self.screen == "adventure" and not self.chest_full:
            grey.add(ch.CHEST)
        if self.screen == "loot" and self.now < self.refresh_back_at:
            grey.add(ch.REFRESH)
        return _draw(self.screen, frozenset(grey))

    def _go(self, screen: str) -> None:
        self.pending = (self.now + self.lag, screen)
        self.sleep(0.0)

    def tap(self, x: int, y: int) -> None:
        if self.pending is not None:
            return  # a stalled game ignores input
        if self.screen in ("miasma", "miasma_on"):
            # As in the game: the picture ignores taps, View Details ends at 1440.
            if y > 1440 and not self.miasma_stuck:
                self._go("shelter")
            return
        if self.screen in AFTER_CONGRATS:
            if self.screen == "adventure_congrats":
                self.chest_full = False
            self._go(AFTER_CONGRATS[self.screen])
            return
        for look in SCREENS[self.screen]:
            x0, y0, x1, y1 = _box(look)
            if look is ch.THUMB:  # the badge is not the button; the tech beside it is
                dx, dy = ch.THUMB_TO_TECH
                x0, y0, x1, y1 = x0 + dx, y0 + dy, x1 + dx, y1 + dy
            if x0 <= x < x1 and y0 <= y < y1 and (self.screen, look) in MOVES:
                if self.drop:
                    self.drop -= 1
                    return
                self.pressed.append(look.template)
                if look is ch.REFRESH:
                    if not self.refresh_dead:
                        self.lists += 1
                        self.refresh_back_at = self.now + 2.5
                    return
                self._go(MOVES[self.screen, look])
                return
        self.strays.append((x, y))

    def swipe(self, x1: int, y1: int, x2: int, y2: int, duration_ms: int = 400) -> None:
        if self.screen == "events":
            if self.pending is None:
                self._go("events_low")
            self.sleep(duration_ms / 1000)
            return
        x0, top, right, bottom = _box(ch.DONATE)
        assert self.screen == "donate"
        assert (x1, y1) == (x2, y2)
        assert x0 <= x1 < right
        assert top <= y1 < bottom
        self.donations = max(0, self.donations - duration_ms // 300)
        self.sleep(duration_ms / 1000)


def _run(game: Game, name: str, shots: Path | None = None) -> list[ch.Outcome]:
    screen = ch.ChoreScreen(
        game, shots=shots, sleep=game.sleep, clock=lambda: game.now, capture=game.look
    )
    return ch.run_chore(screen, ch.CHORES[name])


def test_alliance_donates_everything_then_claims_gifts_and_ends_on_the_map() -> None:
    game = Game()
    outcomes = _run(game, "alliance")
    assert [(o.name, o.ok, o.detail) for o in outcomes] == [
        ("alliance_tech_donate", True, "donated until none were left"),
        ("alliance_gift_claim", True, "claimed common and rare"),
    ]
    assert game.donations == 0
    assert game.screen == "map"
    assert game.strays == []


def test_camp_claims_and_ends_on_the_map() -> None:
    game = Game()
    (outcome,) = _run(game, "camp")
    assert (outcome.ok, outcome.detail) == (True, "claimed")
    assert game.screen == "map"
    assert game.strays == []


def test_trucks_reads_every_list_and_ends_on_the_map() -> None:
    game = Game()
    (outcome,) = _run(game, "trucks")
    assert outcome.ok, outcome.detail
    assert game.lists == ch.TRUCK_REFRESHES
    assert game.screen == "map"
    assert game.strays == []


def test_a_refresh_button_that_ignores_taps_is_a_failure() -> None:
    game = Game()
    game.refresh_dead = True
    (outcome,) = _run(game, "trucks")
    assert not outcome.ok
    assert "stopped answering" in outcome.detail


def test_a_refresh_stall_is_waited_out_and_a_retry_carries_on() -> None:
    game = Game(screen="loot")
    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=game.look)
    screen._refreshes = 40
    game.refresh_dead = True
    plain = game.sleep

    def sleep(seconds: float) -> None:
        plain(seconds)
        game.refresh_dead = game.now < 20.0

    screen._sleep = sleep
    assert screen._refresh_trucks() == ch.TRUCK_REFRESHES
    assert game.lists == ch.TRUCK_REFRESHES - 40


def test_refresh_taps_the_game_dropped_are_not_counted() -> None:
    game = Game(screen="loot", drop=3)
    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=game.look)
    screen._refresh_trucks()
    assert game.lists == ch.TRUCK_REFRESHES


def test_the_truck_list_rests_between_its_batches() -> None:
    game = Game(screen="loot")
    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=game.look)
    pauses: list[tuple[int, float]] = []
    plain = game.sleep

    def sleep(seconds: float) -> None:
        pauses.append((game.lists, seconds))
        plain(seconds)

    screen._sleep = sleep
    screen._refresh_trucks()
    assert [lists for lists, seconds in pauses if seconds == ch.TRUCK_REST] == [11, 22, 33, 44]
    assert game.lists == ch.TRUCK_REFRESHES


def test_only_one_chore_holds_the_screen(tmp_path: Path) -> None:
    path = tmp_path / "chores.lock.db"
    with _one_chore_at_a_time(path, 0.1):  # noqa: SIM117
        with pytest.raises(sqlite3.OperationalError), _one_chore_at_a_time(path, 0.1):
            pytest.fail("two chores had the screen")
    with _one_chore_at_a_time(path, 0.1):
        pass


def test_nothing_to_do_is_a_success_that_presses_no_grey_button() -> None:
    game = Game()
    game.donations = 0
    game.chest_full = False
    assert _run(game, "camp")[0].detail == "nothing to claim yet"
    assert _run(game, "alliance")[0].detail == "no donations left"
    assert ch.CHEST.template not in game.pressed


@pytest.mark.parametrize("name", ["alliance", "camp", "trucks"])
def test_a_game_that_takes_ten_seconds_a_screen_is_waited_for(name: str) -> None:
    game = Game(lag=10.0)
    assert all(o.ok for o in _run(game, name))
    assert game.screen == "map"
    assert game.strays == []


@pytest.mark.parametrize("name", ["alliance", "camp"])  # trucks taps its card once, on purpose
def test_dropped_taps_are_repeated(name: str) -> None:
    game = Game(screen="shelter", drop=2)
    assert all(o.ok for o in _run(game, name))
    assert game.strays == []


def test_a_sale_popup_is_closed_by_its_x() -> None:
    game = Game(screen="sale")
    assert all(o.ok for o in _run(game, "camp"))
    assert game.strays == []


@pytest.mark.parametrize("alert", ["miasma", "miasma_on"])
def test_the_alert_that_opens_with_the_game_is_closed(alert: str) -> None:
    game = Game(screen=alert)
    assert all(o.ok for o in _run(game, "camp"))
    assert game.strays == []


def test_a_popup_that_will_not_close_fails_the_step_soon() -> None:
    game = Game(screen="miasma")
    game.miasma_stuck = True
    outcomes = _run(game, "camp")
    assert "stayed open" in outcomes[0].detail
    assert game.now < 60.0


def test_an_unknown_screen_is_saved_and_never_tapped(tmp_path: Path) -> None:
    game = Game(screen="unknown")
    outcomes = _run(game, "camp", tmp_path)
    assert [o.ok for o in outcomes] == [False, False]
    assert outcomes[0].shot is not None
    assert outcomes[0].shot.exists()
    assert game.pressed == []
    assert game.strays == []


def test_search_areas_leave_out_the_buttons_that_must_not_be_pressed() -> None:
    def inside(look: Look, x: int, y: int) -> bool:
        x0, y0, x1, y1 = look.region
        return x0 <= x < x1 and y0 <= y < y1

    assert not inside(ch.DONATE, 354, 1376)  # orange Donate, costs gems
    assert not inside(ch.REWARD_CLAIM, 540, 1818)  # Combat
    assert not inside(ch.QUICK_CLAIM, 1000, 1820)  # the gifts' bin


def test_the_tech_is_tapped_once_even_when_its_window_is_slow() -> None:
    """A queued second tap could land on the window's gem button."""
    game = Game(screen="techs", lag=20.0)
    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=game.look)
    taps: list[tuple[int, int]] = []
    real = game.tap
    game.tap = lambda x, y: (taps.append((x, y)), real(x, y))[1]  # type: ignore[method-assign]
    screen.press(ch.THUMB, ch.DONATE, ch.THUMB_TO_TECH, retap=False)
    assert len(taps) == 1


def test_time_running_out_fails_the_step_and_goes_back_to_the_map() -> None:
    game = Game(lag=3.0)
    screen = ch.ChoreScreen(
        game, sleep=game.sleep, clock=lambda: game.now, capture=game.look, budget=15.0
    )
    outcomes = ch.run_chore(screen, ch.CHORES["alliance"])
    assert [(o.name, o.ok) for o in outcomes] == [("alliance_tech_donate", False)]
    assert "out of time" in outcomes[0].detail
    assert game.screen == "map"
    assert game.now < 15.0 + ch.GRACE


def test_a_switched_off_step_is_skipped() -> None:
    game = Game()
    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=game.look)
    outcomes = ch.run_chore(screen, ch.CHORES["alliance"], frozenset({"alliance_tech_donate"}))
    assert [o.name for o in outcomes] == ["alliance_gift_claim"]
    assert game.donations == 14


@pytest.mark.parametrize(
    ("minute", "seconds"), [(1, 60), (2, 0), (12, 0), (13, 49 * 60), (20, 42 * 60), (59, 180)]
)
def test_time_left_before_the_hourly_scan(minute: int, seconds: int) -> None:
    assert _seconds_to_scan(datetime(2026, 12, 23, 1, minute)) == seconds
