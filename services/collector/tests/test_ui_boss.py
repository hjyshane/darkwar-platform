"""The season's boss: four counted attacks a day, and what waits for them."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import numpy as np
import pytest
from PIL import Image, ImageDraw

from dw_collector.cloud.schedule import Schedule
from dw_collector.cloud.vision import Frame
from dw_collector.ui_worker import auto, boss
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker.account_state import AccountState
from dw_collector.ui_worker.accounts import Account, Squad
from dw_collector.ui_worker.adb import AdbClient
from dw_collector.ui_worker.goto_screen import TEMPLATES, Look
from dw_collector.ui_worker.planner import Energy

RESET = datetime(2026, 12, 24, 2, tzinfo=UTC)
NOW = RESET + timedelta(minutes=20)
CARD_AT = (102, 900)


class Game:
    """The event list, the boss's page, and the boss in the middle of the map."""

    def __init__(self, count: int | None = 0, *, energy: float = 100, moves: bool = False) -> None:
        self.count, self.energy, self.moves = count, energy, moves
        self.at, self.now, self.picked = "map", 0.0, 1
        self.out: dict[int, tuple[int, int, int]] = {}
        self.sent: list[int] = []
        self.strays: list[tuple[str, int, int]] = []
        self.claimed = False

    def looks(self) -> list[tuple[Look | str, tuple[int, int]]]:
        def put(*looks: Look) -> list[tuple[Look | str, tuple[int, int]]]:
            return [(look, (look.region[0] + 8, look.region[1] + 8)) for look in looks]

        if self.at == "events":
            x, y = CARD_AT
            digit = [(f"auto_boss_count_{self.count}", (x + 225, y + 83))]
            return [
                *put(ch.EVENTS_TITLE),
                (boss.CARD, CARD_AT),
                *(digit if self.count is not None else []),
            ]
        last = boss.MARCH_PAID if self.energy >= auto.BOSS_ENERGY else boss.GET_ENERGY
        return put(
            *{
                "map": (ch.ON_MAP, ch.EVENTS),
                "page": (boss.GO, *((boss.CLAIMED,) if self.claimed else ())),
                "congrats": (ch.CONGRATS,),
                "there": (ch.ON_MAP, ch.EVENTS),
                "boss": (boss.ATTACK,),
                "squads": (last,),
            }[self.at]
        )

    def look(self) -> Frame:
        self.now += 0.5
        image = Image.new("RGB", (1080, 1920), (60, 70, 80))
        noise = np.random.default_rng(3).integers(40, 90, size=(1920, 1080, 3), dtype=np.uint8)
        image.paste(Image.fromarray(noise))
        draw = ImageDraw.Draw(image)
        for look, corner in self.looks():
            name = look if isinstance(look, str) else look.template
            image.paste(Image.open(TEMPLATES / f"{name}.png").convert("RGB"), corner)
        for squad, colour in self.out.items():
            x, y = auto.PORTRAITS[squad]
            draw.arc((x - 56, y - 56, x + 56, y + 56), -60, 60, fill=colour, width=10)
        if self.at == "squads":
            x, y = auto.PORTRAITS[self.picked]
            draw.ellipse((x - 47, y - 47, x + 47, y + 47), outline=(240, 180, 60), width=8)
        return Frame.from_image(image)

    def _on(self, look: Look, x: int, y: int) -> bool:
        for shown, (left, top) in self.looks():
            if shown is look:
                width, height = Image.open(TEMPLATES / f"{look.template}.png").size
                return left <= x < left + width and top <= y < top + height
        return False

    def tap(self, x: int, y: int) -> None:
        if self._on(ch.EVENTS, x, y):
            self.at = "events"
        elif self._on(boss.CARD, x, y):
            self.at = "page"
        elif self._on(boss.GO, x, y):
            self.at = "there"
        elif self.at == "there" and (x, y) == boss.BOSS_AT:
            self.at = "boss"
        elif self._on(boss.ATTACK, x, y):
            self.at = "squads"
        elif self.at == "squads" and (x, y) in auto.PORTRAITS.values():
            self.picked = next(n for n, spot in auto.PORTRAITS.items() if spot == (x, y))
        elif self._on(boss.MARCH_PAID, x, y):
            self.sent.append(self.picked)
            self.out[self.picked] = (120, 225, 50)
            self.energy -= auto.BOSS_ENERGY
            self.at = "map" if self.moves else "there"
        elif self.at == "page" and (x, y) == boss.REWARD and self.count == 4:
            self.at, self.claimed = "congrats", True
        elif self.at == "congrats":
            self.at = "page"
        elif self.at == "map" and (x, y) == boss.BOSS_AT:
            pass  # empty land: the map had moved on
        else:
            self.strays.append((self.at, x, y))


def _turn(
    game: Game,
    monkeypatch: pytest.MonkeyPatch,
    history: Schedule,
    now: datetime = NOW,
    energy: float = 100,
) -> auto.Turn:
    client = AdbClient.__new__(AdbClient)
    monkeypatch.setattr(client, "tap", game.tap, raising=False)
    monkeypatch.setattr(client, "swipe", lambda *_: None, raising=False)

    def sleep(seconds: float) -> None:
        game.now += seconds

    screen = ch.ChoreScreen(client, sleep=sleep, clock=lambda: game.now, capture=game.look)
    account = Account("collector", "1", 580, auto.NAMES, (Squad(1, 36), Squad(2, 20), Squad(3, 24)))
    return auto.Turn(screen, account, AccountState(energy=Energy(energy, now)), now, (), history)


@pytest.fixture
def history(tmp_path: Path) -> Schedule:
    return Schedule(tmp_path / "auto.db")


@pytest.mark.parametrize(
    ("count", "sent"), [(0, [1, 2, 3]), (1, [1, 2, 3]), (3, [1]), (4, []), (None, [1])]
)
def test_as_many_squads_go_as_the_page_leaves_open(
    count: int | None, sent: list[int], monkeypatch: pytest.MonkeyPatch, history: Schedule
) -> None:
    game = Game(count)
    done = auto.season_boss(_turn(game, monkeypatch, history))
    assert game.sent == sent
    assert game.strays == []
    waits = history.ready_at(auto.BOSS_WAITS) > NOW.timestamp()
    assert waits == (count != 4)
    # Done for the day, or looked at again once the squads have hit it.
    assert (done.next_in > 20 * 3600) == (count == 4)


def test_the_rewards_are_taken_once(monkeypatch: pytest.MonkeyPatch, history: Schedule) -> None:
    game = Game(4)
    assert "took the rewards" in auto.season_boss(_turn(game, monkeypatch, history)).detail
    game.at = "map"
    assert "took" not in auto.season_boss(_turn(game, monkeypatch, history)).detail
    assert game.sent == [] and game.strays == []


@pytest.mark.parametrize("late", [timedelta(minutes=20), timedelta(hours=2, minutes=57)])
def test_the_rewards_need_neither_energy_nor_a_squad(
    late: timedelta, monkeypatch: pytest.MonkeyPatch, history: Schedule
) -> None:
    """The fourth attack may take the last energy, minutes before the boss goes."""
    game = Game(4)
    game.out = dict.fromkeys((1, 2, 3), (120, 225, 50))
    turn = _turn(game, monkeypatch, history, now=RESET + late, energy=0)
    assert "took the rewards" in auto.season_boss(turn).detail


def test_what_a_squad_cost_is_kept_when_the_next_one_fails(
    monkeypatch: pytest.MonkeyPatch, history: Schedule
) -> None:
    turn = _turn(Game(0), monkeypatch, history, energy=100)
    send = boss.attack

    def once(screen: ch.ChoreScreen, *rest: Any) -> bool:
        monkeypatch.setattr(boss, "attack", fails)
        return send(screen, *rest)

    def fails(*_: Any) -> bool:
        raise ch.OutOfTimeError("out of time")

    monkeypatch.setattr(boss, "attack", once)
    with pytest.raises(ch.OutOfTimeError):
        auto.season_boss(turn)
    assert turn.state.energy is not None and turn.state.energy.now(NOW) == 90


def test_the_boss_is_found_again_when_the_map_moved_on(
    monkeypatch: pytest.MonkeyPatch, history: Schedule
) -> None:
    game = Game(0, moves=True)
    auto.season_boss(_turn(game, monkeypatch, history))
    assert game.sent == [1, 2, 3]
    assert game.strays == []


def test_a_squad_in_a_fight_is_not_home(monkeypatch: pytest.MonkeyPatch, history: Schedule) -> None:
    """Its ring turns from green to orange as soldiers fall."""
    game = Game(0)
    game.out = {1: (120, 225, 50), 2: (236, 144, 29)}
    auto.season_boss(_turn(game, monkeypatch, history))
    assert game.sent == [3]


def test_get_energy_is_never_pressed(monkeypatch: pytest.MonkeyPatch, history: Schedule) -> None:
    game = Game(0, energy=7)
    turn = _turn(game, monkeypatch, history)
    auto.season_boss(turn)
    assert game.sent == [] and game.strays == [] and game.at == "squads"
    assert turn.state.energy is not None and turn.state.energy.now(NOW) == 0


def test_rallies_wait_while_attacks_are_left(
    monkeypatch: pytest.MonkeyPatch, history: Schedule
) -> None:
    turn = _turn(Game(0), monkeypatch, history, energy=4)
    auto.season_boss(turn)
    assert "boss first" in auto.rally(replace(turn, state=turn.state)).detail


@pytest.mark.parametrize("late", [timedelta(hours=2, minutes=56), timedelta(hours=8)])
def test_no_squad_goes_that_would_come_too_late(
    late: timedelta, monkeypatch: pytest.MonkeyPatch, history: Schedule
) -> None:
    game = Game(0)
    auto.season_boss(_turn(game, monkeypatch, history, now=RESET + late))
    assert game.sent == []
    assert history.ready_at(auto.BOSS_WAITS) <= (RESET + late).timestamp()


def test_no_squad_leaves_on_the_kill_day(
    monkeypatch: pytest.MonkeyPatch, history: Schedule
) -> None:
    game = Game(0)
    kill_day = _turn(game, monkeypatch, history, now=NOW + timedelta(days=2))
    assert "not now" in auto.season_boss(kill_day).detail
    assert game.sent == []
