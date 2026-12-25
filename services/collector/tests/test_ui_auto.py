"""The routines that run when due, against a pretend game; and when it is restarted.

The pretend screens are drawn from the templates the routines look for. Any tap
that is not on something the current screen shows is a stray, and fails.
"""

from __future__ import annotations

import sqlite3
import subprocess
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from dw_collector.cloud.schedule import Schedule
from dw_collector.cloud.vision import Frame, Template, find
from dw_collector.ui_worker import auto
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker.account_state import AccountState
from dw_collector.ui_worker.accounts import ACCOUNTS, Account, Squad
from dw_collector.ui_worker.adb import AdbClient
from dw_collector.ui_worker.game_client import why_restart
from dw_collector.ui_worker.goto_screen import BACK_ARROW, TEMPLATES, Look
from dw_collector.ui_worker.guard import AdbPolicy
from dw_collector.ui_worker.instances import COLLECTOR_WINDOWS
from dw_collector.ui_worker.planner import Energy, Window
from dw_collector.ui_worker.profiles import Rule

ALL = frozenset(auto.ROUTINES)
WEDNESDAY = datetime(2026, 12, 23, 12, tzinfo=UTC)
THURSDAY = WEDNESDAY + timedelta(days=1)
SATURDAY = WEDNESDAY + timedelta(days=3)
_BACKGROUND = np.random.default_rng(3).integers(40, 90, size=(1920, 1080, 3), dtype=np.uint8)
INSET = 8
TITLE = (540, 392)

SCREENS: dict[str, tuple[Look, ...]] = {
    "map": (ch.ON_MAP, auto.MAGNIFIER, auto.PAW, auto.MAIL),
    "shelter": (ch.IN_SHELTER,),
    "mail": (auto.MAIL_ALL, BACK_ARROW),
    "pets": (auto.PETS_UP, auto.PET_USE, ch.CLOSE_BUTTONS[0]),
    "search": (auto.RALLY_TAB_ON, auto.BRUTE, auto.SEARCH, auto.PLUS),
    "zombie": (ch.ON_MAP, auto.RALLY),
    "march": (auto.MARCH, auto.ONE_MINUTE),
    "broke": (auto.GET_ENERGY, auto.ONE_MINUTE),
}
MOVES: dict[tuple[str, Look], str] = {
    ("map", ch.ON_MAP): "shelter",
    ("map", auto.MAIL): "mail",
    ("map", auto.PAW): "pets",
    ("map", auto.MAGNIFIER): "search",
    ("shelter", ch.IN_SHELTER): "map",
    ("mail", BACK_ARROW): "shelter",
    ("pets", ch.CLOSE_BUTTONS[0]): "shelter",
    ("search", auto.SEARCH): "zombie",
    ("zombie", auto.RALLY): "march",
}


def _box(look: Look) -> tuple[int, int, int, int]:
    width, height = Image.open(TEMPLATES / f"{look.template}.png").size
    # The search button stands in two places, and beside another in one.
    x, y = look.region[0] + INSET, look.region[1] + INSET
    if look is auto.SEARCH:
        x, y = 862, 1778
    return x, y, x + width, y + height


def _write_level(image: Image.Image, level: int) -> None:
    draw = ImageDraw.Draw(image)
    paper, ink = (210, 200, 186), (90, 66, 58)
    draw.rectangle((100, 1720, 810, 1766), fill=paper)
    x = 300
    for width in (12, 14, 4):  # L, v and the full stop: three marks, any shape
        draw.rectangle((x, 1743, x + width, 1761), fill=ink)
        x += width + 3
    for digit in str(level):
        tile = Image.open(TEMPLATES / f"auto_digit_{digit}.png").convert("RGB")
        image.paste(tile, (x, 1732))
        x += tile.width - 1


class Game(AdbClient):
    def __init__(self, *, level: int = 24, ready_pets: tuple[int, ...] = ()) -> None:
        policy = AdbPolicy(collector_serial="127.0.0.1:5555", denylist=frozenset(), enumerated=True)
        super().__init__(policy=policy, serial="127.0.0.1:5555", dry_run=True)
        self.screen, self.now, self.level = "map", 0.0, level
        self.asking = False
        self.broke = False
        self.out: set[int] = set()
        self.picked = 1
        self.pets = set(ready_pets)
        self.pet = 0
        self.marches: list[tuple[int, int]] = []
        self.pets_used: list[int] = []
        self.pressed: list[str] = []
        self.strays: list[tuple[str, int, int]] = []

    def sleep(self, seconds: float) -> None:
        self.now += seconds

    def look(self) -> Frame:
        self.now += 0.5
        image = Image.fromarray(_BACKGROUND)
        draw = ImageDraw.Draw(image)
        looks = list(SCREENS[self.screen])
        if self.asking and self.screen == "map":
            looks.append(auto.HELP)
        for look in looks:
            tile = Image.open(TEMPLATES / f"{look.template}.png").convert("RGB")
            if look is auto.PET_USE and not self.pet:
                tile = tile.convert("L").convert("RGB")
            elif look is auto.PET_USE:
                tile = Image.blend(tile, Image.new("RGB", tile.size, (40, 160, 150)), 0.5)
            image.paste(tile, _box(look)[:2])
        if self.screen == "search":
            _write_level(image, self.level)
        if self.screen == "map":
            for squad in self.out:
                x, y = auto.PORTRAITS[squad]
                draw.arc((x - 56, y - 56, x + 56, y + 56), -60, 60, fill=(120, 225, 50), width=10)
        if self.screen == "march":
            x, y = auto.PORTRAITS[self.picked]
            draw.ellipse((x - 47, y - 47, x + 47, y + 47), outline=(240, 180, 60), width=8)
        if self.screen == "pets":
            for slot, (x, y) in self._slots().items():
                colour = (200, 60, 40) if slot in self.pets else (120, 120, 120)
                draw.rectangle((x - 70, y - 70, x + 70, y + 70), fill=colour)
        return Frame.from_image(image)

    def _slots(self) -> dict[int, tuple[int, int]]:
        x0, y0, x1, y1 = _box(auto.PETS_UP)
        cx, cy = x0 + (x1 - x0) // 2, y0 + (y1 - y0) // 2
        return {n: (cx + dx, cy + dy) for n, (dx, dy) in auto.PET_SLOTS.items()}

    def tap(self, x: int, y: int) -> None:
        def on(look: Look) -> bool:
            x0, y0, x1, y1 = _box(look)
            return x0 <= x < x1 and y0 <= y < y1

        for look in SCREENS[self.screen]:
            if on(look) and (self.screen, look) in MOVES:
                self.pressed.append(look.template)
                self.screen = MOVES[self.screen, look]
                if self.screen == "march" and self.broke:
                    self.screen = "broke"
                return
        if self.screen == "map" and self.asking and on(auto.HELP):
            self.asking = False
            return
        if self.screen == "mail" and on(auto.MAIL_ALL):
            self.pressed.append("mail_all")
            return
        if self.screen == "search" and on(auto.BRUTE):
            self.pressed.append("brute")
            return
        if self.screen == "search" and (x, y) == auto.LESS:
            self.level -= 1
            return
        if self.screen == "search" and on(auto.PLUS):
            self.level += 1
            return
        if self.screen == "march":
            for squad, spot in auto.PORTRAITS.items():
                if (x, y) == spot:
                    self.picked = squad
                    return
            if on(auto.MARCH):
                self.marches.append((self.picked, self.level))
                self.out.add(self.picked)
                self.screen = "map"
                return
        if self.screen == "pets":
            for slot, spot in self._slots().items():
                if (x, y) == spot:
                    self.pet = slot if slot in self.pets else 0
                    return
            if on(auto.PET_USE) and self.pet:
                self.pets_used.append(self.pet)
                self.pets.discard(self.pet)
                self.pet = 0
                return
        self.strays.append((self.screen, x, y))


def _account(*, squads: tuple[Squad, ...] = ()) -> Account:
    return Account("collector", "1", 580, ALL, squads, first_pet_rest=timedelta(hours=50))


SQUADS = (Squad(1, 36), Squad(2, 20), Squad(3, 24))


def _turn(game: Game, now: datetime, energy: float | None = None, *windows: Window) -> auto.Turn:
    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=game.look)
    state = AccountState(energy=None if energy is None else Energy(energy, now))
    return auto.Turn(screen, _account(squads=SQUADS), state, now, windows)


def test_help_is_pressed_only_while_somebody_asks() -> None:
    game = Game()
    assert auto.alliance_help(_turn(game, WEDNESDAY)).detail == "nobody is asking"
    game.asking = True
    assert auto.alliance_help(_turn(game, WEDNESDAY)).detail == "helped"
    assert not game.asking
    assert game.strays == []


def test_mail_is_claimed_all_at_once() -> None:
    game = Game()
    auto.mail(_turn(game, WEDNESDAY))
    assert game.pressed == ["auto_mail", "mail_all"]


def test_rallies_go_out_at_each_squads_level() -> None:
    game = Game(level=29)
    done = auto.rally(_turn(game, WEDNESDAY, 70))
    assert game.marches == [(1, 36), (2, 20), (3, 24)]
    assert done.detail.endswith("energy about 25")
    assert game.strays == []


def test_rallies_stop_when_the_energy_does() -> None:
    game = Game()
    done = auto.rally(_turn(game, WEDNESDAY, 31))
    assert [squad for squad, _ in game.marches] == [1, 2]
    assert done.next_in == pytest.approx(14 * 273)


def test_a_rally_the_game_wants_energy_for_is_no_failure() -> None:
    # 2026-12-24: the journal had stood still for hours and still said 15.
    game = Game()
    game.broke = True
    turn = _turn(game, WEDNESDAY, 40)
    done = auto.rally(turn)
    assert game.marches == [] and game.strays == []
    assert "energy is short" in done.detail and done.next_in == pytest.approx(15 * 273)
    assert turn.state.energy is not None and turn.state.energy.now(WEDNESDAY) == 0


def _chosen(
    game: Game, energy: float, tmp_path: Path, now: datetime = WEDNESDAY, **options: int
) -> auto.Turn:
    """A turn of an account whose owner set these for rallies."""
    return replace(
        _turn(game, now, energy),
        history=Schedule(tmp_path / "history.db"),
        rules={"zombie_rally": Rule(on=True, options=options)},
    )


@pytest.fixture
def store(monkeypatch: pytest.MonkeyPatch) -> dict[str, int]:
    """The account's energy bags: how many it has, and how many were opened."""
    bags = {"has": 1000, "opened": 0}

    def use(_screen: ch.ChoreScreen, count: int) -> int:
        opened = min(count, bags["has"] - bags["opened"])
        bags["opened"] += opened
        return opened

    monkeypatch.setattr(auto.shelter, "use_energy_bags", use)
    return bags


def test_rallies_wait_for_the_energy_the_owner_chose_and_then_spend_it(tmp_path: Path) -> None:
    game = Game()
    done = auto.rally(_chosen(game, 59, tmp_path, start_at=60))
    assert (done.detail, done.next_in) == ("energy about 59 of 60", 273)
    assert game.marches == [] and game.pressed == []
    done = auto.rally(_chosen(game, 80, tmp_path, start_at=60))
    assert len(game.marches) == 3 and done.next_in == 240
    # 35 are left: begun once, it goes on until no rally can be paid for.
    game.out = set()
    done = auto.rally(_chosen(game, 35, tmp_path, start_at=60))
    assert len(game.marches) == 5
    # Free energy may be claimed long before 60 have grown: it looks again.
    assert done.next_in == pytest.approx(15 * 273)
    game.out = set()
    auto.rally(_chosen(game, 35, tmp_path, start_at=60))
    assert len(game.marches) == 5


def test_rallies_leave_the_energy_the_owner_keeps(tmp_path: Path) -> None:
    game = Game()
    done = auto.rally(_chosen(game, 70, tmp_path, keep=40))
    assert [squad for squad, _ in game.marches] == [1, 2]
    assert done.detail.endswith("energy about 40")
    assert done.next_in == pytest.approx(15 * 273)


def test_bags_pay_for_rallies_up_to_the_days_number(tmp_path: Path, store: dict[str, int]) -> None:
    game = Game()
    done = auto.rally(_chosen(game, 6, tmp_path, bags=3))
    # One makes 16, two more make 21, and none is left for the third squad.
    assert ([squad for squad, _ in game.marches], store["opened"]) == ([1, 2], 3)
    assert done.next_in == pytest.approx(9 * 273)
    game.out = set()
    auto.rally(_chosen(game, 6, tmp_path, bags=3))
    assert (len(game.marches), store["opened"]) == (2, 3)
    # The next day has its own.
    auto.rally(_chosen(game, 6, tmp_path, now=THURSDAY, bags=3))
    assert store["opened"] == 6


def test_bags_wait_for_the_energy_to_begin_with_too(tmp_path: Path, store: dict[str, int]) -> None:
    game = Game()
    auto.rally(_chosen(game, 20, tmp_path, start_at=45, bags=10))
    assert game.marches == [] and store["opened"] == 0
    done = auto.rally(_chosen(game, 45, tmp_path, start_at=45, bags=10))
    assert len(game.marches) == 3 and store["opened"] == 0
    # Begun, it goes on with bags until the day's are used up.
    assert done.next_in == 240
    game.out = set()
    auto.rally(_chosen(game, 0, tmp_path, start_at=45, bags=10))
    assert len(game.marches) == 6 and store["opened"] == 5


def test_an_empty_store_of_bags_is_no_failure(tmp_path: Path, store: dict[str, int]) -> None:
    store["has"] = 0
    game = Game()
    done = auto.rally(_chosen(game, 6, tmp_path, bags=50))
    assert game.marches == [] and done.next_in == pytest.approx(9 * 273)
    # Not looked for again today.
    store["has"] = 1000
    auto.rally(_chosen(game, 6, tmp_path, bags=50))
    assert store["opened"] == 0


def test_no_bag_is_opened_while_every_squad_is_out(tmp_path: Path, store: dict[str, int]) -> None:
    game = Game()
    game.out = {1, 2, 3}
    auto.rally(_chosen(game, 6, tmp_path, bags=50))
    assert store["opened"] == 0


def test_a_squad_that_is_out_is_not_sent_again() -> None:
    game = Game()
    game.out = {1, 3}
    auto.rally(_turn(game, WEDNESDAY, 200))
    assert game.marches == [(2, 20)]


@pytest.mark.parametrize(
    ("now", "energy", "windows"),
    [
        (SATURDAY, 200.0, ()),
        (WEDNESDAY, 200.0, (Window("siege", WEDNESDAY, WEDNESDAY + timedelta(hours=1)),)),
        (WEDNESDAY, None, ()),
    ],
    ids=["kill day", "event", "energy unknown"],
)
def test_no_rally_touches_the_screen_when_it_may_not(
    now: datetime, energy: float | None, windows: tuple[Window, ...]
) -> None:
    game = Game()
    auto.rally(_turn(game, now, energy, *windows))
    assert game.marches == []
    assert game.pressed == []


def test_pets_that_rest_are_left_and_the_first_is_kept_for_monday() -> None:
    game = Game(ready_pets=(1, 3))
    sunday = datetime(2026, 12, 27, 12, tzinfo=UTC)
    done = auto.pet_skills(_turn(game, sunday))
    assert game.pets_used == [3]
    assert "kept [1]" in done.detail
    game.screen = "map"
    monday = sunday + timedelta(days=1)
    auto.pet_skills(_turn(game, monday))
    assert game.pets_used == [3, 1]
    assert game.strays == []


@pytest.mark.parametrize("level", [1, 9, 20, 36, 48, 57])
def test_the_level_is_read_off_the_slider(level: int) -> None:
    game = Game(level=level)
    game.screen = "search"
    turn = _turn(game, WEDNESDAY)
    assert auto.read_level(turn.screen, turn.screen.frame()) == level


def test_a_level_that_cannot_be_read_is_not_guessed() -> None:
    turn = _turn(Game(), WEDNESDAY)  # the map: no slider at all
    assert auto.read_level(turn.screen, turn.screen.frame()) is None


def _due(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, **routines: Callable[[auto.Turn], auto.Done]
) -> tuple[Schedule, Callable[[float], list[ch.Outcome]]]:
    monkeypatch.setattr(auto, "ROUTINES", routines)
    history = Schedule(tmp_path / "auto.db")
    turn = _turn(Game(), WEDNESDAY)
    turn.account = Account("collector", "1", 580, frozenset(routines))
    return history, lambda now: auto.run_due(turn, history, lambda: now)


def test_a_routine_runs_when_due_and_not_before(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, run = _due(tmp_path, monkeypatch, one=lambda _: auto.Done("did it", 60))
    assert [o.detail for o in run(1000)] == ["did it"]
    assert run(1059) == []
    assert len(run(1060)) == 1


def test_a_failing_routine_is_switched_off_and_the_next_still_runs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(turn: auto.Turn) -> auto.Done:
        raise turn.screen.fail("no such button")

    history, run = _due(tmp_path, monkeypatch, bad=broken, good=lambda _: auto.Done("", 0))
    for hour in range(3):
        assert {o.name: o.ok for o in run(3600.0 * hour + 1)} == {"bad": False, "good": True}
    assert history.is_disabled("bad")
    assert [o.name for o in run(99_999)] == ["good"]


def test_running_out_of_time_is_not_held_against_a_routine(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def slow(_: auto.Turn) -> auto.Done:
        raise ch.OutOfTimeError("out of time")

    history, run = _due(tmp_path, monkeypatch, slow=slow, after=lambda _: auto.Done("", 0))
    assert [o.name for o in run(1)] == ["slow"]
    assert history.failures("slow") == 0


def test_what_waited_long_goes_before_the_others(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """2026-12-24: the shelter's three came last in every run and never began."""
    done = {name: lambda _: auto.Done("", 60) for name in ("zombie_rally", "mail", "acts", "gift")}
    history, run = _due(tmp_path, monkeypatch, **done)
    now = 100_000.0
    for name, due in (("zombie_rally", 9000), ("mail", 60), ("acts", 2000), ("gift", 3000)):
        history.succeeded(name, now, -due)
    assert [o.name for o in run(now)] == ["gift", "acts", "zombie_rally", "mail"]


def test_a_routine_that_a_whole_run_is_too_short_for_lets_the_others_go(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def slow(_: auto.Turn) -> auto.Done:
        raise ch.OutOfTimeError("out of time")

    history, run = _due(tmp_path, monkeypatch, slow=slow, after=lambda _: auto.Done("", 0))
    assert [o.name for o in run(1)] == ["slow"]
    assert [o.name for o in run(200)] == ["after"]
    # Begun late, it only stays due.
    monkeypatch.setattr(ch.ChoreScreen, "time_left", lambda _: auto.A_WHOLE_RUN - 1)
    history.succeeded("slow", 300, 0)
    assert [o.name for o in run(300)] == ["slow"]
    assert history.is_due("slow", 300)


def test_a_silent_emulator_ends_the_run_and_switches_nothing_off(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def hangs(_: auto.Turn) -> auto.Done:
        raise subprocess.TimeoutExpired("adb", 20)

    history, run = _due(tmp_path, monkeypatch, hangs=hangs, after=lambda _: auto.Done("", 0))
    for _ in range(4):
        assert [o.name for o in run(1)] == ["hangs"]
    assert history.failures("hangs") == 0


def test_an_account_runs_only_what_its_entry_names(tmp_path: Path) -> None:
    turn = _turn(Game(), WEDNESDAY)
    turn.account = Account("collector", "1", 580)
    assert auto.run_due(turn, Schedule(tmp_path / "a.db"), lambda: 0.0) == []
    # A person may ask for one that is off; whether at all, profiles.refusal says.
    assert [
        o.name for o in auto.run_due(turn, Schedule(tmp_path / "a.db"), lambda: 0.0, "mail_claim")
    ] == ["mail_claim"]


def test_every_account_is_an_allowlisted_window_with_known_routines() -> None:
    for window, account in ACCOUNTS.items():
        assert window == account.window
        assert window in COLLECTOR_WINDOWS
        assert account.routines <= auto.NAMES
    # ADR-0003: this one is played by hand.
    assert ACCOUNTS["pagoda"].routines == frozenset()


RESET = datetime(2026, 12, 23, 2, tzinfo=UTC)
AGO = timedelta(hours=1)


@pytest.mark.parametrize(
    ("now", "running", "login", "stopped", "tried", "why"),
    [
        (WEDNESDAY, True, RESET + AGO, None, None, None),
        (WEDNESDAY, False, RESET + AGO, None, None, "the game is not running"),
        (WEDNESDAY, False, RESET + AGO, None, WEDNESDAY - AGO / 3, None),
        (WEDNESDAY, True, RESET - AGO, None, None, "daily reset"),
        (WEDNESDAY, True, RESET - AGO, None, WEDNESDAY - 2 * AGO, None),
        (WEDNESDAY, True, WEDNESDAY - 9.5 * AGO, WEDNESDAY - 9 * AGO, None, None),
        (RESET + AGO / 30, True, RESET - AGO, None, None, None),
        (WEDNESDAY, True, WEDNESDAY - 2 * AGO, WEDNESDAY - AGO, None, "server maintenance"),
        (WEDNESDAY, True, WEDNESDAY - 2 * AGO, WEDNESDAY - AGO / 3, None, None),
        (WEDNESDAY, True, WEDNESDAY - AGO / 2, WEDNESDAY - AGO, None, None),
    ],
)
def test_when_the_game_is_started_again(
    now: datetime,
    running: bool,
    login: datetime,
    stopped: datetime | None,
    tried: datetime | None,
    why: str | None,
) -> None:
    assert (
        why_restart(now, running=running, login_at=login, stopped_at=stopped, tried_at=tried) == why
    )


def test_a_taken_screen_ends_the_run_quietly(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from typer.testing import CliRunner

    from dw_collector.ui_worker import __main__ as main

    def taken(path: Path, wait: float) -> None:
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setenv("DW_SQLITE_PATH", str(tmp_path / "live.db"))
    monkeypatch.setattr(main, "_resolve", lambda adb: (None, "serial"))
    monkeypatch.setattr(main, "_seconds_to_scan", lambda now: 3600.0)
    monkeypatch.setattr(main, "AdbClient", lambda **_: None)
    monkeypatch.setattr(main, "_one_chore_at_a_time", taken)
    result = CliRunner().invoke(main.app, ["auto"])
    assert result.exit_code == 0, result.output
    assert "a chore has the screen" in result.output


def test_a_game_that_is_down_switches_nothing_off(tmp_path: Path) -> None:
    game = Game()
    game.screen = "march"  # no way back to the map from there
    history = Schedule(tmp_path / "history.db")

    def run(at: float) -> list[str]:
        turn = replace(_turn(game, WEDNESDAY), account=Account("collector", "7", 580, ALL))
        return [o.name for o in auto.run_due(turn, history, lambda: at, "mail_claim")]

    for minute in range(4):
        assert run(60.0 * minute + 1) == ["getting to the map"]
    assert not any(history.failures(name) for name in ALL)
    assert auto.lost_since(history, 200.0) == 1.0
    # Half an hour in which nobody looked is not half an hour of being lost.
    assert auto.lost_since(history, 2000.0) is None
    game.screen = "map"
    assert run(700.0) == ["mail_claim"]
    assert history.ready_at(auto.LOST) == 0
    history.close()


def test_a_map_out_of_reach_for_long_restarts_the_game() -> None:
    def why(minutes: int) -> str | None:
        return why_restart(
            WEDNESDAY,
            running=True,
            login_at=WEDNESDAY - timedelta(hours=1),
            stopped_at=None,
            tried_at=None,
            lost_since=WEDNESDAY - timedelta(minutes=minutes),
        )

    assert why(10) is None
    assert why(21) == "the map has been out of reach"


def test_a_search_panel_left_open_on_another_tab_is_closed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """2026-12-23: opened on the Jungle tab, the search button stands further
    left. The rally did not know the panel, and it stayed open over every icon."""
    game = Game()
    game.screen = "jungle"
    monkeypatch.setitem(SCREENS, "jungle", (ch.SEARCH_UP,))
    elsewhere = game.tap
    tapped: list[tuple[int, int]] = []

    def tap(x: int, y: int) -> None:
        if game.screen != "jungle":
            return elsewhere(x, y)
        tapped.append((x, y))
        game.screen = "map"

    monkeypatch.setattr(game, "tap", tap)
    auto.to_map(_turn(game, THURSDAY).screen)
    assert tapped == [ch.ABOVE_SEARCH]
    assert game.screen == "map" and game.strays == []
    # Its header during Miasma Bursts begins at 1056: 1060 closed nothing (2026-12-24).
    assert ch.ABOVE_SEARCH[1] < 1050


def test_the_brute_is_chosen_where_miasma_has_moved_it() -> None:
    """2026-12-24: with a miasmified one first, the plain one stands at 442 and
    the rally waited for it on the left until its time was up."""
    label = Image.open(TEMPLATES / f"{auto.BRUTE.template}.png").convert("RGB")
    image = Image.fromarray(_BACKGROUND)
    image.paste(label, (103, 1463))
    image.paste(label, (349, 1444))
    hit = find(
        Frame.from_image(image),
        Template.from_file(TEMPLATES / "auto_brute.png"),
        region=auto.BRUTE.region,
    )
    assert hit is not None and hit.center == (442, 1459)


def test_a_rally_picks_the_brute_before_it_sets_the_level() -> None:
    game = Game()
    auto.rally(_turn(game, WEDNESDAY, 70))
    assert len(game.marches) == 3
    assert game.pressed.count("brute") == 3
