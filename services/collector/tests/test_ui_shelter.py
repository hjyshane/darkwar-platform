"""Buttons that stand next to a price: pressed only when they are the free ones.

The screens are drawn from the templates; every tap is written down.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import numpy as np
import pytest
from PIL import Image, ImageDraw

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
    # The + belongs to the window under the panel, and must not be drawn over.
    down = 40 if look is shelter.ENERGY_FREE else 8
    return look.region[0] + 8, look.region[1] + down


class Still(AdbClient):
    """A screen that stays as it is, whatever is tapped."""

    def __init__(self, *looks: Look, paint: dict[tuple[int, int], tuple[int, int, int]]) -> None:
        policy = AdbPolicy(collector_serial="127.0.0.1:5555", denylist=frozenset(), enumerated=True)
        super().__init__(policy=policy, serial="127.0.0.1:5555", dry_run=True)
        self.looks, self.paint, self.now = looks, paint, 0.0
        self.taps: list[tuple[int, int]] = []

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
            image.paste(Image.open(TEMPLATES / f"{look.template}.png").convert("RGB"), _spot(look))
        return Frame.from_image(image)

    def screen(self) -> ch.ChoreScreen:
        return ch.ChoreScreen(self, sleep=self.sleep, clock=lambda: self.now, capture=self.look)


PANEL = (shelter.ENERGY_PLUS, shelter.ENERGY_UP, shelter.ENERGY_FREE, shelter.ENERGY_BAG)


def _panel(free: tuple[int, int, int], bag: tuple[int, int, int] = TEAL) -> Still:
    return Still(*PANEL, paint={shelter.FREE_BUTTON: free, shelter.BAG_BUTTON: bag})


def test_free_energy_is_taken_once_and_never_bought() -> None:
    game = _panel(TEAL)
    assert shelter.claim_energy(game.screen()) == "took 125 energy"
    assert game.taps.count(shelter.FREE_BUTTON) == 1
    game = _panel(GREY)
    assert shelter.claim_energy(game.screen()) == "already taken"
    assert shelter.FREE_BUTTON not in game.taps
    game = _panel(GOLD)
    with pytest.raises(ScreenError, match="price"):
        shelter.claim_energy(game.screen())
    assert shelter.FREE_BUTTON not in game.taps


def test_claimed_energy_is_there_for_the_rally_after_it() -> None:
    now = datetime(2026, 12, 23, 15, tzinfo=UTC)  # the day's second half
    turn = auto.Turn(
        _panel(TEAL).screen(),
        Account("collector", "1", 580),
        AccountState(energy=Energy(8, now)),
        now,
    )
    assert auto.energy_claim(turn).next_in == 11 * 3600 + 120
    assert turn.state.energy is not None
    assert turn.state.energy.now(now) == 133
    turn.state = AccountState(energy=Energy(90, now))
    assert "no room" in auto.energy_claim(turn).detail


def test_bags_are_opened_one_by_one_and_not_when_the_button_sells() -> None:
    game = _panel(GREY)
    shelter.use_energy_bags(game.screen(), 2)
    assert game.taps.count(shelter.BAG_BUTTON) == 2
    game = _panel(GREY, bag=GOLD)
    with pytest.raises(ScreenError, match="second row"):
        shelter.use_energy_bags(game.screen(), 2)
    assert shelter.BAG_BUTTON not in game.taps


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
