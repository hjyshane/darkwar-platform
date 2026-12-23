"""The board reads against the pretend game of test_chores."""

from __future__ import annotations

import base64
import json
import subprocess
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from dw_collector.cloud.vision import Frame
from dw_collector.models import Observation
from dw_collector.storage.journal import Journal
from dw_collector.ui_worker import __main__ as worker
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker import reads as rd
from dw_collector.ui_worker.__main__ import _journal_caught_up, _siege_due, _unread
from dw_collector.ui_worker.goto_screen import BACK_ARROW, Look
from tests.test_chores import INSET, MOVES, SCREENS, Game, _box

PAGES: dict[str, tuple[Look, ...]] = {
    "shelter": (*SCREENS["shelter"], rd.VS, rd.EVENT_LIST),
    "vs": (rd.DUEL_RANKING, BACK_ARROW),
    "duel_day": (rd.DUEL_BOARD, ch.CLOSE_BUTTONS[0]),
    "duel_week": (rd.DUEL_BOARD, rd.DUEL_WEEK_ON),
    "duel_league": (rd.DUEL_BOARD, rd.DUEL_LEAGUE_ON, ch.CLOSE_BUTTONS[0]),
    "events_low": (ch.EVENTS_TITLE, rd.ARENA_CARD, BACK_ARROW),
    "gold": (rd.SILVER, BACK_ARROW),
    "silver": (rd.SILVER_ON, BACK_ARROW),
    "alliance": (rd.RANKING, rd.MEMBERS, rd.TERRITORY, BACK_ARROW),
    "power": (rd.CONTRIBUTION, BACK_ARROW),
    "daily": (rd.CONTRIBUTION, rd.WEEKLY, BACK_ARROW),
    "weekly": (rd.CONTRIBUTION, rd.WEEKLY_ON, BACK_ARROW),
    "members": (rd.MEMBERS_TITLE, BACK_ARROW),
    "territory": (rd.CENTERS, BACK_ARROW),
    "centers": (rd.CENTERS_TITLE, BACK_ARROW),
    "tabs_far": (BACK_ARROW,),
    "tabs": (rd.SIEGE_TAB, BACK_ARROW),
    "siege": (rd.SIEGE_ON, rd.SIEGE_RANKINGS, BACK_ARROW),
    "siege_board": (rd.SIEGE_BOARD, ch.CLOSE_BUTTONS[0]),
}
GOES: dict[tuple[str, Look], str] = {
    ("map", ch.ALLIANCE): "alliance",
    ("shelter", rd.VS): "vs",
    ("shelter", rd.EVENT_LIST): "tabs_far",
    ("vs", rd.DUEL_RANKING): "duel_day",
    ("vs", BACK_ARROW): "shelter",
    ("duel_league", ch.CLOSE_BUTTONS[0]): "vs",
    ("events_low", rd.ARENA_CARD): "gold",
    ("gold", rd.SILVER): "silver",
    ("silver", BACK_ARROW): "shelter",
    ("alliance", rd.RANKING): "power",
    ("alliance", rd.MEMBERS): "members",
    ("alliance", rd.TERRITORY): "territory",
    ("power", rd.CONTRIBUTION): "daily",
    ("daily", rd.WEEKLY): "weekly",
    ("weekly", BACK_ARROW): "alliance",
    ("members", BACK_ARROW): "alliance",
    ("territory", rd.CENTERS): "centers",
    ("tabs", rd.SIEGE_TAB): "siege",
    ("siege", rd.SIEGE_RANKINGS): "siege_board",
    ("siege", BACK_ARROW): "shelter",
    ("siege_board", ch.CLOSE_BUTTONS[0]): "siege",
    ("tabs_far", BACK_ARROW): "shelter",
}


@pytest.fixture(autouse=True)
def _pages(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    from tests import test_chores

    for name, looks in PAGES.items():
        monkeypatch.setitem(SCREENS, name, looks)
    for move, to in GOES.items():
        monkeypatch.setitem(MOVES, move, to)
    monkeypatch.setattr(test_chores, "_FRAMES", {})
    yield


class Boards(Game):
    """Adds what is pressed by its distance from a title, and the tab bar."""

    def __init__(self, screen: str = "map", *, lag: float = 0.0, siege_on: bool = True) -> None:
        super().__init__(screen, lag=lag)
        self.siege_on = siege_on
        self.landed: list[int] = []

    def _near(self, x: int, y: int, title: Look, offset: tuple[int, int]) -> bool:
        x0, y0, x1, y1 = _box(title)
        cx, cy = (x0 + x1) // 2 + offset[0], (y0 + y1) // 2 + offset[1]
        return abs(x - cx) <= INSET and abs(y - cy) <= INSET

    def tap(self, x: int, y: int) -> None:
        if self.pending is None and self.screen in ("duel_day", "duel_week"):
            for to, offset in (
                ("duel_week", rd.TITLE_TO_WEEK),
                ("duel_league", rd.TITLE_TO_LEAGUE),
            ):
                if self._near(x, y, rd.DUEL_BOARD, offset):
                    self._go(to)
                    return
        if self.pending is None and self.screen == "centers":
            for number, offset in enumerate(rd.TITLE_TO_CENTERS):
                if self._near(x, y, rd.CENTERS_TITLE, offset):
                    self.landed.append(number)
                    self._go("map")
                    return
        super().tap(x, y)

    def swipe(self, x1: int, y1: int, x2: int, y2: int, duration_ms: int = 400) -> None:
        if self.screen == "tabs_far":
            if self.siege_on and x2 > x1:
                self._go("tabs")
            return
        super().swipe(x1, y1, x2, y2, duration_ms)


def _run(
    game: Boards, name: str, skip: frozenset[str] = frozenset(), budget: float = 1e9
) -> list[ch.Outcome]:
    screen = ch.ChoreScreen(
        game, sleep=game.sleep, clock=lambda: game.now, capture=game.look, budget=budget
    )
    return ch.run_chore(screen, rd.COMMANDS[name], skip)


@pytest.mark.parametrize("lag", [0.0, 10.0])
def test_rankings_opens_every_board_and_ends_on_the_map(lag: float) -> None:
    game = Boards(lag=lag)
    outcomes = _run(game, "rankings")
    assert [(o.name, o.ok) for o in outcomes] == [
        (name, True) for name, _ in rd.READS["rankings"]
    ], [o.detail for o in outcomes]
    assert game.screen == "map"
    assert game.strays == []


@pytest.mark.parametrize("lag", [0.0, 10.0])
def test_centers_visits_all_three_and_ends_on_the_map(lag: float) -> None:
    game = Boards(lag=lag)
    (outcome,) = _run(game, "centers")
    assert outcome.ok, outcome.detail
    assert game.landed == [0, 1, 2]
    assert game.screen == "map"
    assert game.strays == []


def test_a_siege_tab_that_is_not_there_fails_only_the_siege() -> None:
    game = Boards(siege_on=False)
    outcomes = _run(game, "rankings")
    assert [o.ok for o in outcomes] == [True, True, True, False]
    assert game.screen == "map"


def _hanging(game: Boards, hangs: range) -> list[ch.Outcome]:
    looks = iter(range(10**6))

    def look() -> Frame:
        if next(looks) in hangs:
            game.sleep(20.0)
            raise subprocess.TimeoutExpired("adb", 20.0)
        return game.look()

    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=look)
    return ch.run_chore(screen, rd.READS["rankings"])


def test_one_screenshot_that_hangs_is_taken_again() -> None:
    assert all(o.ok for o in _hanging(Boards(), range(5, 6)))


def test_an_emulator_that_hangs_costs_one_step_not_the_run() -> None:
    outcomes = _hanging(Boards(), range(3, 7))
    assert [o.ok for o in outcomes] == [False, True, True, True]
    assert outcomes[0].detail.startswith("adb: ")


def test_the_center_links_are_clear_of_recall() -> None:
    title = _box(rd.CENTERS_TITLE)
    middle = 540  # measured: the title is centred on the screen
    assert title[2] - title[0] < 500
    assert all(middle + dx < 400 for dx, _ in rd.TITLE_TO_CENTERS)


def test_a_center_link_is_tapped_once_even_when_the_map_is_slow() -> None:
    """A queued second tap would land on whatever the map shows there."""
    game = Boards("shelter", lag=20.0)
    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=game.look)
    taps: list[tuple[int, int]] = []
    real = game.tap
    game.tap = lambda x, y: (taps.append((x, y)), real(x, y))[1]  # type: ignore[method-assign]
    rd.centers(screen)
    links = [tap for tap in taps if tap[0] < 400 and 400 < tap[1] < 1700]
    assert len(links) == 3


def test_an_emulator_that_dies_still_reports_what_was_done() -> None:
    game = Boards()

    def look() -> Frame:
        if game.landed == [0, 1, 2]:
            raise subprocess.TimeoutExpired("adb", 20.0)
        return game.look()

    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=look)
    outcomes = ch.run_chore(screen, rd.READS["centers"])
    assert outcomes[-1].name == "return_to_map"
    assert not outcomes[-1].ok


def _varint(value: int) -> bytes:
    out = b""
    while value > 0x7F:
        out, value = out + bytes([value & 0x7F | 0x80]), value >> 7
    return out + bytes([value])


def _field(number: int, value: int | bytes) -> bytes:
    if isinstance(value, int):
        return _varint(number << 3) + _varint(value)
    return _varint(number << 3 | 2) + _varint(len(value)) + value


def _view(x: int, *, building: bool = True) -> dict[str, object]:
    detail = _field(1, b"1000000580") + _field(2, 5) + _field(3, 7) + _field(4, 1)
    point = _field(1, 700) + _field(2, 6) + _field(101, detail) if building else _field(1, 700)
    points = ["b64:" + base64.b64encode(point).decode()]
    return {"x": x, "y": 5, "viewLvl": 0, "serverId": 580, "points": points}


@pytest.fixture
def journal(tmp_path: Path) -> Iterator[Journal]:
    book = Journal(tmp_path / "j.db")
    book.init_db()
    yield book
    book.close()


def _put(
    book: Journal, command: str, payload: dict[str, object], when: datetime | None = None
) -> None:
    book.record(
        Observation(
            observation_id=uuid.uuid4(),
            collector_id=uuid.uuid4(),
            source_command=command,
            captured_at=when or datetime.now(UTC),
            collected_from_server_id=580,
            payload=payload,
        ),
        [],
    )


def test_caught_up_finds_the_newest_packet_among_the_last_rows(journal: Journal) -> None:
    now = datetime.now(UTC)
    assert not _journal_caught_up(journal, now, 0.0)
    _put(journal, "a", {}, now - timedelta(seconds=30))
    assert not _journal_caught_up(journal, now, 0.0)
    _put(journal, "b", {}, now)
    # Two connections in one file: the last row written is not the newest packet.
    _put(journal, "c", {}, now - timedelta(seconds=5))
    assert _journal_caught_up(journal, now, 0.0)


def test_caught_up_does_not_read_the_whole_journal(
    journal: Journal, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A max over the table took minutes on a 98 GB journal (2026-12-23)."""
    monkeypatch.setattr(worker, "CAUGHT_UP_ROWS", 2)
    now = datetime.now(UTC)
    _put(journal, "a", {}, now)
    for _ in range(2):
        _put(journal, "b", {}, now - timedelta(seconds=30))
    assert not _journal_caught_up(journal, now, 0.0)


def _unread_after(book: Journal, step: str, arrivals: list[tuple[str, dict[str, object]]]) -> int:
    mark, since = book.watermark(), datetime.now(UTC)
    for command, payload in arrivals:
        _put(book, command, payload)
    # Something newer, so the journal has caught up.
    _put(book, "other", {}, datetime.now(UTC) + timedelta(minutes=1))
    return len(_unread(book, [step], mark, since))


def test_a_board_counts_only_when_its_own_response_arrived(journal: Journal) -> None:
    _put(journal, "rank.get", {"type": 17})  # an earlier read is not this one
    assert _unread_after(journal, "siege_rank_read", [("rank.get", {"type": 18})]) == 1
    assert _unread_after(journal, "siege_rank_read", [("rank.get", {"type": 17})]) == 0
    duel: list[tuple[str, dict[str, object]]] = [
        ("al.battle.rank.info", {"type": t}) for t in (0, 0, 1)
    ]
    assert _unread_after(journal, "duel_rank_read", duel) == 1
    gold: tuple[str, dict[str, object]] = ("user.get.arena.info", {"userArenaType": 1})
    silver: tuple[str, dict[str, object]] = ("user.get.arena.info", {"userArenaType": 2})
    assert _unread_after(journal, "arena_rank_read", [gold, gold]) == 1
    assert _unread_after(journal, "arena_rank_read", [silver]) == 1
    assert _unread_after(journal, "arena_rank_read", [gold, silver]) == 0
    assert _unread_after(journal, "member_rank_read", [("al.rank", {})]) == 2
    assert _unread_after(journal, "adventure_camp_claim", []) == 0


def test_three_different_places_with_buildings_make_a_centers_read(journal: Journal) -> None:
    def views(*all_views: dict[str, object]) -> int:
        return _unread_after(
            journal, "alliance_centers_read", [("world.get.new", v) for v in all_views]
        )

    assert views(_view(1), _view(2), _view(3)) == 0
    assert views(_view(1), _view(1), _view(2)) == 1
    assert views(_view(1), _view(2), _view(9, building=False)) == 1


def test_the_newest_siege_time_in_the_journal_decides(journal: Journal) -> None:
    now = datetime.now(UTC)
    # A minute into the game day no siege can have started and ended in it.
    ended = {"siegeST": int((now - timedelta(minutes=2)).timestamp() * 1000)}
    ended["siegeET"] = int((now - timedelta(minutes=1)).timestamp() * 1000)
    assert not _siege_due(journal)
    _put(journal, rd.SIEGE_INFO, dict(ended))
    turned = (now - rd.DAY_TURNS).time() < (datetime.min + timedelta(minutes=3)).time()
    assert _siege_due(journal) or turned
    _put(journal, rd.SIEGE_INFO, {"siegeST": 0, "siegeET": 0})
    assert not _siege_due(journal)


def test_every_read_step_says_what_it_brings() -> None:
    assert {step for steps in rd.READS.values() for step, _ in steps} == set(rd.ARRIVALS)


def _at(text: str) -> datetime:
    return datetime.fromisoformat(text).replace(tzinfo=UTC)


def _siege(start: str, end: str | None = None) -> str:
    ms = [int(_at(t).timestamp() * 1000) if t else 0 for t in (start, end)]
    return json.dumps({"siegeST": ms[0], "siegeET": ms[1]})


@pytest.mark.parametrize(
    ("payload", "now", "due"),
    [
        (_siege("2026-12-24T16:00"), "2026-12-25T01:45", True),
        (_siege("2026-12-24T16:00"), "2026-12-24T16:30", False),  # still running
        (_siege("2026-12-24T16:00", "2026-12-24T16:20"), "2026-12-24T16:30", True),
        (_siege("2026-12-24T16:00"), "2026-12-24T01:45", False),  # the day before
        (_siege("2026-12-23T16:00"), "2026-12-25T01:45", False),  # event's second day
        ('{"siegeST": 0, "siegeET": 0}', "2026-12-24T01:45", False),
        (None, "2026-12-24T01:45", False),
    ],
)
def test_the_siege_board_is_read_on_the_sieges_own_day(
    payload: str | None, now: str, due: bool
) -> None:
    assert rd.siege_ended_today(payload, _at(now)) is due


def test_a_siege_is_not_read_when_the_day_could_turn_meanwhile() -> None:
    siege = _siege("2026-12-24T16:00")
    assert rd.siege_readable(siege, _at("2026-12-25T01:55"))
    assert not rd.siege_readable(siege, _at("2026-12-25T01:58"))
    assert not rd.siege_readable(siege, _at("2026-12-25T02:01"))


def test_the_siege_is_checked_again_when_its_turn_comes() -> None:
    game = Boards()
    turned = {"at": 5.0}  # the day turns while the first boards are read
    steps = rd.with_siege_check(rd.READS["rankings"], lambda: game.now < turned["at"])
    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=game.look)
    outcomes = ch.run_chore(screen, steps)
    assert [o.ok for o in outcomes] == [True, True, True, False]
    assert rd.SIEGE_RANKINGS.template not in game.pressed
    assert game.screen == "map"


def test_a_hang_that_uses_up_the_time_is_not_followed_by_another_look() -> None:
    game = Boards()
    looks: list[float] = []

    def look() -> Frame:
        looks.append(game.now)
        if len(looks) == 1:
            game.sleep(20.0)
            raise subprocess.TimeoutExpired("adb", 20.0)
        return game.look()

    screen = ch.ChoreScreen(
        game, sleep=game.sleep, clock=lambda: game.now, capture=look, budget=10.0
    )
    with pytest.raises(ch.OutOfTimeError):
        screen.frame()
    assert len(looks) == 1
