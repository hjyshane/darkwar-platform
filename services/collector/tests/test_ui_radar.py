"""The radar: what is finished is collected or saved, what is not is done."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from dw_collector.cloud.schedule import Schedule
from dw_collector.cloud.vision import Frame
from dw_collector.ui_worker import auto, radar, season
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker.account_state import AccountState, Radar
from dw_collector.ui_worker.accounts import Account, Squad
from dw_collector.ui_worker.goto_screen import BACK_ARROW, TEMPLATES, Look, ScreenError
from dw_collector.ui_worker.planner import Energy, dog_time
from dw_collector.ui_worker.profiles import Rule
from dw_collector.ui_worker.shelter import ENERGY_UP
from tests.test_ui_dots import ICONS, Game, View

THURSDAY = datetime(2026, 12, 24, 5, tzinfo=UTC)
WEDNESDAY = THURSDAY - timedelta(days=1)
COLORS = {"orange": (205, 105, 30), "purple": (165, 60, 200), "blue": (60, 130, 195)}
ACTION = {
    "help": radar.HELP,
    "sample": radar.SAMPLE,
    "attack": radar.ATTACK,
    "adventure": radar.ADVENTURE,
}


class RadarGame(Game):
    """A radar with pins on it: color, middle, what it is, and whether it is finished."""

    def __init__(self, pins: list[list[object]], *, dog: bool = False, wins: bool = True) -> None:
        end = radar.VICTORY if wins else season.ONI_GO
        views = {
            "map": View([*ICONS, radar.RADAR]),
            "radar": View([BACK_ARROW, radar.RADAR_UP, radar.CLAIM]),
            "card": View([radar.RADAR_UP, ch.RADAR_CARD]),
            "congrats": View([ch.CONGRATS]),
            "squads": View([radar.MARCH_PAID]),
            "heroes": View([radar.DEPLOY, radar.FIGHT]),
            "fight over": View([ch.FIGHT_BACK, end]),
            "short": View([ENERGY_UP, ch.CLOSE_BUTTONS[0]]),
            "shelter": View([ch.IN_SHELTER]),
            **{name: View([look, ch.MAP_TARGET]) for name, look in ACTION.items()},
        }
        go = {
            ("map", radar.RADAR.template): "radar",
            ("map", ch.ON_MAP.template): "shelter",
            ("shelter", ch.IN_SHELTER.template): "map",
            ("radar", BACK_ARROW.template): "map",
            **{(name, "drag"): "map" for name in ACTION},
            ("congrats", "else"): "radar",
            ("short", ch.CLOSE_BUTTONS[0].template): "map",
            ("heroes", radar.FIGHT.template): "fight over",
            ("fight over", ch.FIGHT_BACK.template): "map",
        }
        super().__init__(views, go)
        self.pins, self.dog, self.opened = pins, dog, -1
        self.did: list[str] = []
        self.energy = 200

    def tap(self, x: int, y: int) -> None:
        def on(look: Look) -> bool:
            size = Image.open(TEMPLATES / f"{look.template}.png").size
            left, top = look.region[0] + 8, look.region[1] + 8
            return left <= x < left + size[0] and top <= y < top + size[1]

        at = self.at
        if at == "radar" and self.dog and on(radar.DOG):
            self.dog, self.pins = False, [*self.pins, ["blue", (300, 1200), "help", False]]
            self.did.append("dog")
        elif at == "radar" and on(radar.CLAIM):
            self.pins = [pin for pin in self.pins if not pin[3]]
            self.did.append("claim")
            self.at = "congrats"
        elif at == "radar":
            for n, (_, middle, _, _) in enumerate(self.pins):
                assert isinstance(middle, tuple)
                if abs(middle[0] - x) < 40 and abs(middle[1] - y) < 40:
                    self.opened, self.at = n, "card"
                    return
            super().tap(x, y)
        elif at == "card" and on(ch.RADAR_CARD):
            self.at = str(self.pins[self.opened][2])
        elif at in ACTION and on(ACTION[at]):
            if self.energy < 10:
                self.at = "short"
            elif at in ("attack", "adventure"):
                self.at = "squads" if at == "attack" else "heroes"
            else:
                self._done(at)
        elif at == "squads" and on(radar.MARCH_PAID):
            self._done("attack")
        else:
            super().tap(x, y)

    def _done(self, what: str) -> None:
        self.did.append(what)
        self.pins[self.opened][3] = True
        self.energy -= 10
        self.at = "map"

    def look(self) -> Frame:
        frame = super().look()
        if self.at != "radar":
            return frame
        assert frame.rgb is not None
        image = Image.fromarray(frame.rgb.astype(np.uint8))
        draw = ImageDraw.Draw(image)
        for color, middle, _, finished in self.pins:
            assert isinstance(middle, tuple)
            x, y = middle
            draw.rectangle((x - 42, y - 42, x + 42, y + 42), fill=COLORS[str(color)])
            if finished:
                draw.ellipse((x + 32, y - 46, x + 46, y - 32), fill=(230, 10, 10))
        if self.dog:
            picture = Image.open(TEMPLATES / f"{radar.DOG.template}.png").convert("RGB")
            image.paste(picture, (radar.DOG.region[0] + 8, radar.DOG.region[1] + 8))
        return Frame.from_image(image)


def _turn(game: RadarGame, now: datetime, tmp_path: Path, stored: int = 10) -> auto.Turn:
    return auto.Turn(
        game.screen(),
        Account("collector", "7", 580, squads=(Squad(1, 36),)),
        AccountState(energy=Energy(100, now), radar=Radar(stored, None, now)),
        now,
        history=Schedule(tmp_path / "history.db"),
    )


def _pins() -> list[list[object]]:
    return [
        ["blue", (300, 700), "help", False],
        ["blue", (700, 700), "sample", True],
        ["orange", (500, 1000), "attack", False],
    ]


def test_pins_are_found_by_colour_and_the_finished_told_by_their_dot() -> None:
    game = RadarGame(_pins())
    game.at = "radar"
    found = {(pin.color, pin.finished) for pin in radar.find_pins(game.look())}
    assert found == {("orange", False), ("blue", True), ("blue", False)}
    assert len(radar.find_pins(game.look())) == 3


def test_a_use_day_calls_the_dog_collects_and_does_the_rest(tmp_path: Path) -> None:
    game = RadarGame(_pins(), dog=True)
    turn = _turn(game, THURSDAY, tmp_path)
    done = auto.radar_events(turn)
    # The orange one first: the season's own does not last.
    assert game.did == ["dog", "claim", "attack", "help", "help"]
    assert done.next_in == 120.0
    assert turn.state.energy is not None
    assert turn.state.energy.now(THURSDAY) == 70


def test_a_saving_day_finishes_them_and_leaves_them_lying(tmp_path: Path) -> None:
    game = RadarGame(_pins(), dog=True)
    auto.radar_events(_turn(game, WEDNESDAY, tmp_path))
    assert game.did == ["attack", "help"]
    game.at = "map"
    done = auto.radar_events(_turn(game, WEDNESDAY, tmp_path))
    assert game.did == ["attack", "help"]
    # Nothing more until the next eight come, at 10:00 UTC.
    assert done.next_in == 5 * 3600 + 60


def test_a_store_too_full_for_the_next_refill_is_emptied_even_then(tmp_path: Path) -> None:
    game = RadarGame(_pins())
    auto.radar_events(_turn(game, WEDNESDAY, tmp_path, stored=33))
    assert game.did[0] == "claim"


def test_the_dog_waits_for_the_end_of_a_saving_day() -> None:
    assert dog_time(THURSDAY)
    assert not dog_time(WEDNESDAY)
    assert dog_time(WEDNESDAY.replace(hour=0) + timedelta(days=1, minutes=30))


def test_a_saving_day_looks_again_when_the_dog_may_be_called(tmp_path: Path) -> None:
    # After the last refill, 18:00 UTC; the next one is the reset's, too late.
    evening = WEDNESDAY.replace(hour=20, minute=0)
    done = auto.radar_events(_turn(RadarGame([], dog=True), evening, tmp_path))
    assert dog_time(evening + timedelta(seconds=done.next_in))
    assert done.next_in == 4 * 3600 + 60


def test_rallies_wait_while_more_events_are_left_than_one_turn_does(tmp_path: Path) -> None:
    pins: list[list[object]] = [
        ["blue", (150 + 150 * n, 700), "help", False] for n in range(auto.RADAR_A_TURN + 2)
    ]
    game = RadarGame(pins)
    turn = _turn(game, THURSDAY, tmp_path)
    auto.radar_events(turn)
    assert len(game.did) == auto.RADAR_A_TURN
    assert auto.rally(turn).detail == "the energy goes to the radar first"
    game.at = "map"
    auto.radar_events(turn)
    assert turn.history is not None
    assert turn.history.ready_at(auto.RADAR_WAITS) <= THURSDAY.timestamp()


def test_without_energy_rallies_wait_for_the_radar(tmp_path: Path) -> None:
    game = RadarGame(_pins())
    turn = _turn(game, WEDNESDAY, tmp_path)
    turn.state = replace(turn.state, energy=Energy(4, WEDNESDAY))
    assert "no energy" in auto.radar_events(turn).detail
    assert game.did == []
    turn.state = replace(turn.state, energy=Energy(40, WEDNESDAY))
    assert auto.rally(turn).detail == "the energy goes to the radar first"
    # The game knows better than the journal how much there is.
    game.energy = 0
    game.at = "map"
    assert "no energy" in auto.radar_events(turn).detail


def test_bags_the_owner_allows_let_the_radar_go_on(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    opened: list[int] = []

    def use(_screen: object, count: int) -> int:
        opened.append(count)
        return count

    monkeypatch.setattr(auto.shelter, "use_energy_bags", use)
    turn = _turn(RadarGame(_pins()), WEDNESDAY, tmp_path)
    turn.rules = {"radar_events": Rule(on=True, options={"bags": 5})}
    turn.state = replace(turn.state, energy=Energy(4, WEDNESDAY))
    done = auto.radar_events(turn)
    assert "opened 4 energy bags" in done.detail and done.next_in == 60
    assert turn.state.energy is not None and turn.state.energy.now(WEDNESDAY) == 44
    for left in (1, None):
        turn.state = replace(turn.state, energy=Energy(4, WEDNESDAY))
        assert ("opened" in auto.radar_events(turn).detail) is (left is not None)
    assert opened == [4, 1]


def test_an_adventure_is_fought_and_a_lost_one_is_not_tried_again_soon(tmp_path: Path) -> None:
    pins: list[list[object]] = [["blue", (300, 700), "adventure", False]]
    game = RadarGame(pins)
    assert auto.radar_events(_turn(game, THURSDAY, tmp_path)).detail.startswith("adventure")
    game = RadarGame(pins, wins=False)
    done = auto.radar_events(_turn(game, THURSDAY, tmp_path))
    assert done.detail == "lost a fight; 1 unfinished"
    assert done.next_in == 3 * 3600


def test_squads_that_must_stay_home_are_not_sent(tmp_path: Path) -> None:
    game = RadarGame(_pins())
    saturday = THURSDAY + timedelta(days=2)
    assert "squads are out" in auto.radar_events(_turn(game, saturday, tmp_path)).detail
    assert game.did == ["claim", "help"]


def test_a_button_nobody_named_is_never_pressed(tmp_path: Path) -> None:
    game = RadarGame([["blue", (300, 700), "shelter", False]])
    game.views["shelter"] = View([season.CAPITAL_DONATE])
    with pytest.raises(ScreenError, match="not known"):
        auto.radar_events(_turn(game, THURSDAY, tmp_path))
    assert game.at == "shelter"
