"""Buttons that stand next to a price: pressed only when they are the free ones.

The screens are drawn from the templates; every tap is written down.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

from dw_collector.cloud.schedule import Schedule
from dw_collector.cloud.vision import Frame
from dw_collector.ui_worker import auto, shelter
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker.account_state import AccountState, Duel
from dw_collector.ui_worker.accounts import Account, Squad
from dw_collector.ui_worker.adb import AdbClient
from dw_collector.ui_worker.goto_screen import TEMPLATES, Look, ScreenError
from dw_collector.ui_worker.guard import AdbPolicy
from dw_collector.ui_worker.planner import Energy

GREY, TEAL, GOLD = (150, 150, 150), (50, 160, 150), (245, 165, 40)
_BACKGROUND = np.random.default_rng(5).integers(40, 90, size=(1920, 1080, 3), dtype=np.uint8)


def _spot(look: Look) -> tuple[int, int]:
    return look.region[0] + 8, look.region[1] + 8


class Still(AdbClient):
    """A screen that stays as it is, whatever is tapped."""

    def __init__(self, *looks: Look, paint: dict[tuple[int, int], tuple[int, int, int]]) -> None:
        policy = AdbPolicy(collector_serial="127.0.0.1:5555", denylist=frozenset(), enumerated=True)
        super().__init__(policy=policy, serial="127.0.0.1:5555", dry_run=True)
        self.looks, self.paint, self.now = looks, paint, 0.0
        self.taps: list[tuple[int, int]] = []
        #: Where a look is drawn, if not at its region's corner.
        self.places: dict[Look, tuple[int, int]] = {}

    def sleep(self, seconds: float) -> None:
        self.now += seconds

    def tap(self, x: int, y: int) -> None:
        self.taps.append((x, y))

    def swipe(self, x1: int, y1: int, x2: int, y2: int, duration_ms: int = 300) -> None:
        pass

    def look(self) -> Frame:
        self.now += 0.5
        image = Image.fromarray(_BACKGROUND)
        draw = ImageDraw.Draw(image)
        for (x, y), colour in self.paint.items():
            draw.rectangle((x - 108, y - 40, x + 108, y + 40), fill=colour)
        for look in self.looks:
            at = self.places.get(look, _spot(look))
            image.paste(Image.open(TEMPLATES / f"{look.template}.png").convert("RGB"), at)
        return Frame.from_image(image)

    def screen(self) -> ch.ChoreScreen:
        return ch.ChoreScreen(self, sleep=self.sleep, clock=lambda: self.now, capture=self.look)


def _button(row: int) -> tuple[int, int]:
    """The middle of a row's button, as the window had them on 2026-12-23."""
    return 797, 702 + 176 * row


def _panel(*rows: tuple[Look, tuple[int, int, int]]) -> Still:
    game = Still(
        shelter.ENERGY_PLUS,
        shelter.ENERGY_UP,
        *(look for look, _ in rows),
        paint={_button(i): color for i, (_, color) in enumerate(rows)},
    )
    for i, (look, _) in enumerate(rows):
        height = Image.open(TEMPLATES / f"{look.template}.png").height
        # The + belongs to the window under the panel, and must not be drawn over.
        game.places[look] = (306, _button(i)[1] - shelter.ROW_BUTTON_DOWN - height // 2)
    return game


HERO, FREE, BAG = shelter.ENERGY_HERO, shelter.ENERGY_FREE, shelter.ENERGY_BAG


def test_free_energy_is_taken_once_and_never_bought() -> None:
    game = _panel((FREE, TEAL), (BAG, TEAL))
    assert shelter.claim_energy(game.screen(), 200) == (125, False)
    assert game.taps.count(_button(0)) == 1
    game = _panel((FREE, GREY), (BAG, TEAL))
    assert shelter.claim_energy(game.screen(), 200) == (0, False)
    game = _panel((FREE, GOLD), (BAG, TEAL))
    with pytest.raises(ScreenError, match="price"):
        shelter.claim_energy(game.screen(), 200)
    assert _button(0) not in game.taps
    # Only bags to use: "10 Energy" is much like "125 Energy".
    game = _panel((BAG, TEAL))
    with pytest.raises(ScreenError, match="no free energy row"):
        shelter.claim_energy(game.screen(), 200)
    assert _button(0) not in game.taps


def test_a_heros_free_energy_moves_the_other_rows_down() -> None:
    game = _panel((HERO, TEAL), (FREE, TEAL), (BAG, TEAL))
    # 225 do not fit: the hero's now, the station's once there is room.
    assert shelter.claim_energy(game.screen(), 196) == (100, True)
    assert game.taps.count(_button(0)) == 1
    assert _button(1) not in game.taps
    game = _panel((HERO, TEAL), (FREE, TEAL), (BAG, TEAL))
    shelter.use_energy_bags(game.screen(), 1)
    assert game.taps.count(_button(2)) == 1
    assert _button(0) not in game.taps


def test_claimed_energy_is_there_for_the_rally_after_it() -> None:
    now = datetime(2026, 12, 23, 15, tzinfo=UTC)  # the day's second half
    turn = auto.Turn(
        _panel((FREE, TEAL)).screen(),
        Account("collector", "1", 580),
        AccountState(energy=Energy(8, now)),
        now,
    )
    assert auto.energy_claim(turn).next_in == 11 * 3600 + 120
    assert turn.state.energy is not None
    assert turn.state.energy.now(now) == 133
    turn.state = AccountState(energy=Energy(90, now))
    assert auto.energy_claim(turn) == auto.Done("nothing taken, more when there is room", 1800)
    turn.state = AccountState(energy=Energy(110, now))
    assert "no room" in auto.energy_claim(turn).detail


def test_bags_are_opened_one_by_one_and_not_when_the_button_sells() -> None:
    game = _panel((FREE, GREY), (BAG, TEAL))
    shelter.use_energy_bags(game.screen(), 2)
    assert game.taps.count(_button(1)) == 2
    game = _panel((FREE, GREY), (BAG, GOLD))
    with pytest.raises(ScreenError, match="no row with an energy bag"):
        shelter.use_energy_bags(game.screen(), 2)
    assert _button(1) not in game.taps


def test_only_a_recruit_that_says_free_is_pressed() -> None:
    base = (ch.IN_SHELTER, shelter.RADIO_BUBBLE, shelter.RECRUIT_UP)
    game = Still(*base, shelter.RECRUIT_TICKET, shelter.FREE_IN, paint={})
    assert shelter.recruit_free(game.screen())[0] == "not free yet"
    assert shelter.RECRUIT_ONE not in game.taps
    game = Still(*base, shelter.RECRUIT_FREE, paint={})
    assert shelter.recruit_free(game.screen()) == ("recruited once for free", shelter.FREE_AGAIN)
    assert game.taps.count(shelter.RECRUIT_ONE) == 1


def test_a_resting_act_is_known_by_its_red_countdown() -> None:
    card = shelter.ACT_CARDS[1]
    game = Still(paint={card: (150, 105, 85)})
    assert not shelter.is_cooling(game.look(), card)
    game = Still(paint={card: (225, 45, 45)})
    assert shelter.is_cooling(game.look(), card)


def test_acts_that_may_not_run_together_wait_for_each_other(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Every card ready: 1 and 3 are used, and 4 and 6 wait until 1 has run out."""
    game = Still(ch.IN_SHELTER, shelter.ACTS_UP, shelter.ACT_USE, paint={})
    monkeypatch.setattr(shelter, "_open_acts", lambda screen: True)
    monkeypatch.setattr(ch.ChoreScreen, "enabled", lambda self, look: True)
    detail, wait = shelter.use_acts(game.screen())
    assert detail == "used [1, 3]"
    assert wait == shelter.ACT_RUNS
    assert [tap for tap in game.taps if tap in shelter.ACT_CARDS.values()] == [
        shelter.ACT_CARDS[1],
        shelter.ACT_CARDS[3],
    ]


@pytest.mark.parametrize("known", ["pressed", "journal"])
def test_an_act_from_a_run_cut_short_still_keeps_the_others_waiting(
    known: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Total Mobilization is running, used by the last run or by hand."""
    now = datetime(2026, 12, 23, 12, tzinfo=UTC)
    history = Schedule(tmp_path / "a.db")
    state = AccountState()
    if known == "journal":
        state = AccountState(acts=((1, now + timedelta(minutes=9), now + timedelta(hours=6)),))
    game = Still(ch.IN_SHELTER, shelter.ACTS_UP, shelter.ACT_USE, paint={})
    account = Account("collector", "1", 580)
    monkeypatch.setattr(shelter, "_open_acts", lambda screen: True)
    monkeypatch.setattr(ch.ChoreScreen, "enabled", lambda self, look: True)
    if known == "pressed":
        with monkeypatch.context() as cut:
            cut.setattr(ch.ChoreScreen, "pause", _out_of_time_after_use(game))
            with pytest.raises(ch.OutOfTimeError):
                auto.survivor_acts(auto.Turn(game.screen(), account, state, now, (), history))
        assert shelter.ACT_CARDS[1] in game.taps
        game.taps.clear()
    monkeypatch.setattr(shelter, "is_cooling", lambda frame, card: card == shelter.ACT_CARDS[1])
    later = now + timedelta(minutes=2)
    done = auto.survivor_acts(auto.Turn(game.screen(), account, state, later, (), history))
    assert (done.detail, done.next_in) == ("used [3]", shelter.ACT_RUNS)


def _out_of_time_after_use(game: Still) -> Callable[..., None]:
    def pause(self: ch.ChoreScreen, seconds: float) -> None:
        if shelter.ACT_CARDS[1] in game.taps and seconds == 4.0:
            raise ch.OutOfTimeError("out of time")

    return pause


def test_the_warehouse_is_left_until_its_gift_is_ready() -> None:
    now = datetime(2026, 12, 23, 12, tzinfo=UTC)
    game = Still(paint={})
    state = AccountState(gift=(3, now + timedelta(minutes=20)))
    done = auto.warehouse_gift(auto.Turn(game.screen(), Account("collector", "1", 580), state, now))
    assert (done.detail, done.next_in) == ("not ready yet", 1260)
    assert game.taps == []


END = datetime(2026, 12, 25, 2, tzinfo=UTC)  # of the Thursday


@pytest.mark.parametrize(
    ("before_end", "score", "age", "bags"),
    [
        (3, 1_900_000, 5, True),
        (3, 2_028_000, 5, False),  # the goal is met
        (5, 0, 5, False),  # not the last four hours yet
        (3, 0, 40, False),  # the score is too old to spend on
        (-1, 0, 5, False),  # Friday
    ],
)
def test_bags_are_for_a_thursday_short_of_its_goal(
    before_end: int, score: int, age: int, bags: bool
) -> None:
    now = END - timedelta(hours=before_end)
    seen = now - timedelta(minutes=age)
    duel = Duel(seen, END - timedelta(days=1), score, 2_028_000, 566)
    state = AccountState(energy=Energy(0, now), duel=duel)
    account = Account("collector", "1", 580, squads=(Squad(1, 36),))
    turn = auto.Turn(Still(paint={}).screen(), account, state, now)
    assert auto._short_of_goal(turn) is bags


def test_the_kill_day_knows_both_opponents_and_not_last_weeks() -> None:
    now = datetime(2026, 12, 26, 3, tzinfo=UTC)
    tuesday, last_week = now - timedelta(days=4), now - timedelta(days=8)
    both = AccountState(opponents=((579, 583, tuesday), (580, 566, tuesday), (629, 622, tuesday)))
    assert auto.duel_opponents(both, now) == {580: 566, 579: 583}
    old = AccountState(opponents=((579, 575, last_week), (580, 566, tuesday)))
    assert auto.duel_opponents(old, now) == {580: 566}


def test_the_kill_day_reads_the_opponents_in_turn_and_ours_when_due() -> None:
    read_at = {580: 0.0, 579: 300.0}
    order = []
    for step in range(8):
        clock = 1500.0 + 120 * step
        order.append(auto.next_duel_map([566, 583], lambda s: read_at.get(s, 0.0), clock))
        read_at[order[-1]] = clock + 110
    assert order == [580, 566, 583, 579, 566, 583, 566, 583]
    # No opponent known: ours, in turn.
    assert auto.next_duel_map([], lambda s: read_at.get(s, 0.0), 2500.0) == 580


def test_templates_are_in_the_package() -> None:
    looks = [v for v in vars(shelter).values() if isinstance(v, Look)]
    assert looks
    assert all(Path(TEMPLATES / f"{look.template}.png").is_file() for look in looks)


def test_the_healing_potion_is_for_an_ill_resident_only(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = datetime(2026, 12, 23, 12, tzinfo=UTC)
    history = Schedule(tmp_path / "a.db")
    monkeypatch.setattr(shelter, "_open_acts", lambda screen: True)
    monkeypatch.setattr(ch.ChoreScreen, "enabled", lambda self, look: True)

    def used(ill: timedelta | None) -> str:
        game = Still(ch.IN_SHELTER, shelter.ACTS_UP, shelter.ACT_USE, paint={})
        state = AccountState(ill_at=None if ill is None else now - ill)
        account = Account("collector", "1", 580)
        return auto.survivor_acts(auto.Turn(game.screen(), account, state, now, (), history)).detail

    assert "2" not in used(None)
    assert "2" not in used(timedelta(hours=3))
    assert "2" in used(timedelta(minutes=5))
    # The journal has not heard of it yet, but it was used a moment ago.
    assert "2" not in used(timedelta(minutes=5))
    history.close()


def test_a_camp_is_idle_only_where_no_speed_up_stands() -> None:
    tabs = list(shelter.CAMP_TABS.values())
    training = Still(shelter.TEN, shelter.SPEED_UP, paint={})
    assert shelter.idle_camps(training.screen()) == []
    assert training.taps == tabs
    empty = Still(shelter.TEN, paint={})
    assert shelter.idle_camps(empty.screen()) == ["fighter", "shooter", "rider"]
    # Neither Speed Up nor Complete, which costs rubies, is among the taps.
    assert empty.taps == tabs


def test_the_zoom_is_set_only_once_the_camera_has_stopped_gliding(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """2026-12-24: a step in that came during the glide out left another zoom."""
    game = Still(ch.IN_SHELTER, paint={})
    turned: list[tuple[int, int]] = []
    looks = iter([False, False, True])
    seen: list[bool] = []

    def same(_one: Frame, _two: Frame) -> bool:
        seen.append(next(looks))
        return seen[-1]

    monkeypatch.setattr(game, "wheel", lambda _x, _y, n, **_: turned.append((n, len(seen))))
    monkeypatch.setattr(shelter, "_same_view", same)
    shelter._set_zoom(game.screen())
    assert turned == [(shelter.OUT, 0), (shelter.IN, 3)]


class Shelter(Still):
    """A view that follows the drags to its corner, unless one begins on a bubble."""

    def __init__(self, bubbles: tuple[tuple[int, int], ...]) -> None:
        super().__init__(ch.IN_SHELTER, paint={})
        self.bubbles, self.x, self.y = bubbles, 0, 0
        self.land = np.random.default_rng(9).integers(0, 255, size=(300, 180), dtype=np.uint8)
        self.light = np.random.default_rng(1)

    def swipe(self, x1: int, y1: int, x2: int, y2: int, duration_ms: int = 300) -> None:
        if all(abs(x1 - x) > 50 or abs(y1 - y) > 50 for x, y in self.bubbles):
            self.x = min(max(self.x + x1 - x2, 0), 1000)
            self.y = min(max(self.y + y1 - y2, 0), 1600)

    def look(self) -> Frame:
        big = Image.fromarray(self.land).resize((2160, 3600), Image.Resampling.NEAREST)
        view = np.asarray(big.crop((self.x, self.y, self.x + 1080, self.y + 1920)), dtype=float)
        # People and the light: never twice the same picture of a still camera.
        view = view * self.light.uniform(0.5, 0.9)
        for _ in range(25):
            x, y = self.light.integers(150, 780), self.light.integers(400, 1160)
            view[y : y + 60, x : x + 40] = self.light.integers(0, 255)
        image = Image.fromarray(view.astype(np.uint8)).convert("RGB")
        self.now += 0.5
        world = Image.open(TEMPLATES / f"{ch.IN_SHELTER.template}.png").convert("RGB")
        image.paste(world, _spot(ch.IN_SHELTER))
        return Frame.from_image(image)


def test_a_bubble_under_the_drags_start_does_not_hold_the_camera(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Where the shelter opened on 2026-12-24 a bubble stood at (802, 1291)."""
    monkeypatch.setattr(shelter, "_set_zoom", lambda screen: None)
    ways = []
    for bubbles in ((), ((802, 1291), (540, 700))):
        game = Shelter(bubbles)
        shelter.go_to(game.screen(), (shelter._UP, shelter._WEST))
        ways.append((game.x, game.y))
    assert ways == [(400, 1000)] * 2


def test_a_corner_nothing_leads_to_is_a_failure(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(shelter, "_set_zoom", lambda screen: None)
    monkeypatch.setattr(shelter, "_same_view", lambda one, two: False)
    with pytest.raises(ScreenError, match="never came to rest"):
        shelter.go_to(Shelter(()).screen(), ())
