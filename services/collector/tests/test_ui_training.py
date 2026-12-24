"""The camps' windows and Unit Training's page. The orange button costs rubies.

The screens are drawn from the templates; what a tap does is told by the test.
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
from dw_collector.ui_worker import auto, dots, training
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker.account_state import AccountState, Queue
from dw_collector.ui_worker.accounts import Account
from dw_collector.ui_worker.adb import AdbClient
from dw_collector.ui_worker.goto_screen import TEMPLATES, Look, ScreenError
from dw_collector.ui_worker.guard import AdbPolicy

ACCOUNT = Account("collector", "1", 580)
#: One Unit Training began at 18:00 UTC.
ON = datetime(2026, 12, 24, 18, 30, tzinfo=UTC)
GREEN = (140, 187, 67)
RUBIES = (328, 1646)
_BACKGROUND = np.random.default_rng(5).integers(40, 90, size=(1920, 1080, 3), dtype=np.uint8)


class Game(AdbClient):
    """The camps' window, or the event's page, as far as the routines see it."""

    def __init__(self, busy: set[str], uses: int = 3) -> None:
        policy = AdbPolicy(collector_serial="127.0.0.1:5555", denylist=frozenset(), enumerated=True)
        super().__init__(policy=policy, serial="127.0.0.1:5555", dry_run=True)
        self.busy, self.uses, self.now = set(busy), uses, 0.0
        self.camp, self.window = "fighter", 0
        self.taps: list[tuple[int, int]] = []
        self.log: list[str] = []
        self.page = False
        self.earned = 0
        self.taken = 0
        self.box = False
        self.congrats = False

    def sleep(self, seconds: float) -> None:
        self.now += seconds

    def swipe(self, x1: int, y1: int, x2: int, y2: int, duration_ms: int = 300) -> None:
        pass

    def _badge(self) -> int:
        return (self.earned - self.taken) + (1 if self.box else 0)

    def tap(self, x: int, y: int) -> None:
        self.taps.append((x, y))
        assert (x, y) != RUBIES
        if self.congrats:
            self.congrats = False
        elif self.page:
            if y == training.CHEST_Y:
                assert training.CHEST_X.index(x) < self.earned
                self.box = self.box or self.taken < self.earned
                self.taken, self.congrats = self.earned, True
            elif (x, y) == training.BOX:
                self.box, self.congrats = False, True
        elif self.window:
            self.window -= 1
            if not self.window:
                self.busy.discard(self.camp)
                self.log.append(f"finished {self.camp}")
        elif (x, y) in training.CAMP_TABS.values():
            self.camp = next(c for c, at in training.CAMP_TABS.items() if at == (x, y))
        elif self.camp in self.busy:
            self.window = self.uses
        else:
            self.busy.add(self.camp)
            self.log.append(f"trained {self.camp}")

    def look(self) -> Frame:
        self.now += 0.5
        image = Image.fromarray(_BACKGROUND)
        draw = ImageDraw.Draw(image)

        def put(look: Look, at: tuple[int, int] | None = None) -> None:
            corner = at or (look.region[0] + 8, look.region[1] + 8)
            image.paste(Image.open(TEMPLATES / f"{look.template}.png").convert("RGB"), corner)

        if self.page:
            put(training.EVENT_UP)
            for n, x in enumerate(training.CHEST_X):
                if n < self.earned:
                    draw.rectangle((x - 60, 800, x, 816), fill=GREEN)
                if n < self.taken:
                    put(Look(training.OPENED, (0, 0, 0, 0)), (x + 4, 664))
            if self._badge():
                draw.ellipse((548, 1756, 580, 1788), fill=(230, 20, 20))
            if self.congrats:
                put(ch.CONGRATS)
        else:
            put(training.TEN)
            put(training.SPEED_UP if self.camp in self.busy else training.TRAIN)
            if self.window:
                put(training.SPEEDUPS_UP)
                put(training.USE)
        return Frame.from_image(image)

    def screen(self, budget: float = 1e9) -> ch.ChoreScreen:
        return ch.ChoreScreen(
            self, sleep=self.sleep, clock=lambda: self.now, capture=self.look, budget=budget
        )


@pytest.fixture
def play(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Callable[..., auto.Done]:
    history = Schedule(tmp_path / "a.db")

    def shows(page: bool) -> Callable[[ch.ChoreScreen], None]:
        def go(screen: ch.ChoreScreen) -> None:
            assert isinstance(screen.client, Game)
            screen.client.page = page

        return go

    monkeypatch.setattr(training, "open_training", shows(False))
    monkeypatch.setattr(training, "open_event", shows(True))
    monkeypatch.setattr(auto, "to_map", lambda screen: None)

    def run(
        routine: auto.Routine,
        game: Game,
        now: datetime = ON,
        state: AccountState | None = None,
        budget: float = 1e9,
    ) -> auto.Done:
        turn = auto.Turn(game.screen(budget), ACCOUNT, state or AccountState(), now, (), history)
        return routine(turn)

    return run


def test_templates_are_in_the_package() -> None:
    looks = [v for v in vars(training).values() if isinstance(v, Look)]
    names = {look.template for look in looks} | {training.OPENED}
    assert all(Path(TEMPLATES / f"{name}.png").is_file() for name in names)


def test_each_kind_is_finished_once_and_the_chests_are_taken(
    play: Callable[..., auto.Done],
) -> None:
    game = Game({"fighter", "shooter", "rider"})
    game.earned = 3
    done = play(auto.unit_training_chests, game)
    assert game.log == [
        *("finished fighter", "trained fighter"),
        *("finished shooter", "trained shooter"),
        *("finished rider", "trained rider"),
    ]
    assert done.detail == "3 chests are taken, and the box"
    assert not game._badge()
    # The next is 20 h after this one began.
    assert done.next_in == timedelta(hours=19, minutes=32).total_seconds()


def test_the_shooters_go_once_more_and_no_oftener(play: Callable[..., auto.Done]) -> None:
    game = Game({"fighter", "shooter", "rider"})
    game.earned = 2
    done = play(auto.unit_training_chests, game)
    assert done.detail == "2 chests are taken, and the box; trained the shooters once more"
    assert done.next_in == 60
    assert game.log.count("finished shooter") == 2
    assert game.log.count("finished rider") == 1
    before = len(game.log)
    done = play(auto.unit_training_chests, game, ON + timedelta(minutes=2))
    assert "twice" in done.detail
    assert len(game.log) == before
    assert done.next_in > 3600


def test_a_short_run_goes_on_with_the_camps_that_are_left(play: Callable[..., auto.Done]) -> None:
    game = Game({"fighter", "shooter", "rider"})
    game.earned = 3
    first = play(auto.unit_training_chests, game, budget=56)
    assert first.next_in == 60
    assert game.log == ["finished fighter", "trained fighter"]
    assert not game.page
    play(auto.unit_training_chests, game, ON + timedelta(minutes=2))
    assert game.log.count("finished fighter") == 1
    assert game.log.count("finished rider") == 1


def test_a_run_cut_before_train_does_not_speed_up_again(
    play: Callable[..., auto.Done], monkeypatch: pytest.MonkeyPatch
) -> None:
    game = Game({"fighter", "shooter", "rider"})
    game.earned = 3

    def cut(screen: ch.ChoreScreen) -> None:
        raise ch.OutOfTimeError

    with monkeypatch.context() as patch:
        patch.setattr(training, "train", cut)
        with pytest.raises(ch.OutOfTimeError):
            play(auto.unit_training_chests, game)
    assert game.log == ["finished fighter"]
    play(auto.unit_training_chests, game, ON + timedelta(minutes=2))
    assert game.log[1:3] == ["trained fighter", "finished shooter"]
    assert game.log.count("finished fighter") == 1


def test_a_camp_that_stands_idle_is_started_first(play: Callable[..., auto.Done]) -> None:
    game = Game({"fighter", "rider"})
    game.earned = 3
    play(auto.unit_training_chests, game)
    assert game.log[2:5] == ["trained shooter", "finished shooter", "trained shooter"]


def test_nothing_is_sped_up_outside_unit_training(play: Callable[..., auto.Done]) -> None:
    game = Game({"fighter", "shooter", "rider"})
    done = play(auto.unit_training_chests, game, ON + timedelta(hours=5))
    assert (done.detail, game.taps) == ("not on now", [])
    assert done.next_in == timedelta(hours=14, minutes=32).total_seconds()


def test_an_unearned_chest_is_not_pressed(play: Callable[..., auto.Done]) -> None:
    game = Game(set())
    game.page = True
    assert training.take_chests(game.screen()) == (0, False)
    assert game.taps == []


def test_speedups_that_do_not_end_are_a_failure() -> None:
    game = Game({"fighter"}, uses=99)
    with pytest.raises(ScreenError, match="did not finish"):
        training.finish(game.screen())


def test_only_an_idle_camp_starts_t10(play: Callable[..., auto.Done]) -> None:
    game = Game({"fighter", "rider"})
    ends = ON + timedelta(hours=1)
    state = AccountState(queues=(Queue(1, 1, ends), Queue(2, 6, ON + timedelta(minutes=5))))
    done = play(auto.camp_training, game, state=state)
    assert game.log == ["trained shooter"]
    assert done.detail == "started shooter"
    # The research queue is not a camp's.
    assert done.next_in == 3660
    assert play(auto.camp_training, game).detail == "started none, all train"
    assert play(auto.camp_training, game).next_in == auto.CAMPS_AGAIN


def test_the_drawer_is_seen_before_what_lies_behind_it_is_tapped() -> None:
    game = Game(set())

    def look() -> Frame:
        game.now += 0.5
        return Frame.from_image(_with(ch.IN_SHELTER))

    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=look)
    with pytest.raises(ScreenError, match="drawer"):
        training.open_training(screen)
    assert set(game.taps) == {training.DRAWER}


def _with(*looks: Look) -> Image.Image:
    image = Image.fromarray(_BACKGROUND)
    for look in looks:
        part = Image.open(TEMPLATES / f"{look.template}.png").convert("RGB")
        image.paste(part, (look.region[0] + 8, look.region[1] + 8))
    return image


def test_another_open_tab_is_left_for_the_events_own() -> None:
    game = Game(set())
    seen = [_with(dots.EVENTS), _with(training.PREP_TAB)]

    def look() -> Frame:
        game.now += 0.5
        shown = 0 if not game.taps else 1
        if len(game.taps) > 1:
            return Frame.from_image(_with(training.EVENT_UP))
        return Frame.from_image(seen[shown])

    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=look)
    training.open_event(screen)
    assert len(game.taps) == 2


def test_a_neighbours_card_is_dragged_away_and_not_tapped() -> None:
    """In a hive a tap beside the card opened the next neighbour's."""
    game = Game(set())
    drags: list[tuple[int, ...]] = []
    game.swipe = lambda *drag: drags.append(drag)  # type: ignore[method-assign]
    card = Look(ch.MAP_TARGET.template, (490, 590, 0, 0))

    def look() -> Frame:
        game.now += 0.5
        return Frame.from_image(_with(ch.ON_MAP if drags else card))

    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=look)
    screen.reach(ch.ON_MAP)
    assert drags == [ch.CARD_AWAY]
    assert game.taps == []
