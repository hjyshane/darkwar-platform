"""Only hands on the scanned game's own screen hold its scan up, and it goes on after."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

import pytest
from typer.testing import CliRunner

from dw_collector.ui_worker import __main__ as cli
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker import instances, planner, touch
from dw_collector.ui_worker import map_scan as ms
from dw_collector.ui_worker.idle import IdleUnavailableError
from tests.test_map_scan import MapGame


class Desk:
    """A PC: where the mouse is, which window is in front, when it was last used."""

    def __init__(self) -> None:
        self.now = 100.0
        self.click = False
        self.over_game = False
        self.front = False
        self.used_at = 0.0

    def pressed(self) -> bool:
        was, self.click = self.click, False
        return was

    def on_game(self) -> bool:
        return self.over_game

    def in_front(self) -> bool:
        return self.front

    def idle_seconds(self) -> float:
        return self.now - self.used_at

    def do(self, *, click: bool = False, over_game: bool = False, front: bool = False) -> None:
        self.now += 1.0
        self.used_at = self.now
        self.click, self.over_game, self.front = click, over_game, front


def _watch(desk: Desk) -> touch.Watch:
    return touch.Watch(desk, 60.0, lambda: desk.now)


def test_raising_the_window_or_using_the_pc_beside_it_is_not_playing() -> None:
    desk = Desk()
    watch = _watch(desk)
    desk.do(click=True, front=True)  # its title bar
    watch.look()
    desk.do(front=True, over_game=True)  # the mouse goes over the game
    watch.look()
    desk.do(click=True)  # a browser
    watch.look()
    assert watch.playing() is None


def test_a_click_on_the_game_is_playing_until_it_has_been_quiet() -> None:
    desk = Desk()
    watch = _watch(desk)
    desk.do(click=True, over_game=True, front=True)
    watch.look()
    assert "played 0s ago" in (watch.playing() or "")
    desk.now += 59
    watch.look()
    assert watch.playing() is not None
    desk.now += 2
    assert watch.playing() is None


def test_typing_in_the_game_goes_on_with_the_playing_but_not_elsewhere() -> None:
    desk = Desk()
    watch = _watch(desk)
    desk.do(click=True, over_game=True, front=True)
    watch.look()
    for _ in range(90):  # a long message in the chat
        desk.do(front=True)
        watch.look()
    assert watch.playing() is not None
    for _ in range(61):  # then something else on the PC
        desk.do(click=True)
        watch.look()
    assert watch.playing() is None
    desk.do(front=True)  # raised again, and typed in: nobody touched the game
    watch.look()
    assert watch.playing() is None


def test_a_watch_that_cannot_look_holds_the_scan_back() -> None:
    class Blind(Desk):
        def pressed(self) -> bool:
            if self.now > 100.0:
                raise IdleUnavailableError("no desktop")
            return False

    desk = Blind()
    watch = _watch(desk)
    desk.now += 1
    watch._keep_looking()
    assert "no desktop" in (watch.playing() or "")


def test_a_game_in_front_is_given_time_to_show_it_is_played() -> None:
    desk = Desk()
    slept: list[float] = []
    _watch(desk).begin(slept.append)
    assert slept == []
    desk.do(front=True)
    _watch(desk).begin(slept.append)
    assert slept == [touch.FIRST_LOOK]


def test_the_game_area_leaves_the_title_bar_out() -> None:
    whole = (155, 0, 721, 980)
    game = (156, 33, 688, 979)
    tools = ("Qt672QWindowToolSaveBits", (0, 0, 2000, 2000))
    assert touch.game_area([tools, ("plrNativeInputWindow", game)], whole) == game
    assert touch.game_area([("Other", game), ("Small", (0, 0, 5, 5))], whole) == game
    assert touch.game_area([], whole) == whole


def test_the_watched_window_is_the_scanned_one(monkeypatch: pytest.MonkeyPatch) -> None:
    open_now = [(1, "Pagoda"), (2, "collector"), (3, "wonderedoffduck")]
    monkeypatch.setattr(instances, "_players", lambda: open_now)
    assert instances.player_pid("collector") == 2
    assert instances.player_pid("lostidas") is None
    monkeypatch.setattr(instances, "_players", lambda: [(1, "collector"), (2, "collector")])
    assert instances.player_pid("collector") is None


# -- the scan --------------------------------------------------------------------


def _screen(game: MapGame, in_use: Callable[[], str | None], **kwargs: float) -> ch.ChoreScreen:
    return ch.ChoreScreen(
        game,
        sleep=game.sleep,
        clock=lambda: game.now,
        capture=game.look,
        in_use=in_use,
        **kwargs,
    )


def test_a_scan_waits_for_the_player_and_goes_on_where_it_was() -> None:
    game = MapGame()
    hands_on: list[float] = []

    def in_use() -> str | None:
        if game.minimap_taps == 60 and not hands_on:
            hands_on.append(game.now)
            # The player leaves the game somewhere else altogether.
            game.screen, game.server = "shelter", 580
        return "played" if hands_on and game.now < hands_on[0] + 45 else None

    screen = _screen(game, in_use, budget=210.0)
    missing, problems = ms.scan(screen, [583], game.unread)
    assert (missing, problems) == ([], [])
    assert game.minimap_taps == len(ms.places(583)) + ms.STEP_BACK
    assert game.strays == []


def test_the_waiting_is_not_taken_from_the_scans_time_and_has_an_end() -> None:
    game = MapGame()
    until = [40.0]
    screen = _screen(game, lambda: "played" if game.now < until[0] else None, budget=100.0)
    screen.wait_for_operator(60.0)
    assert screen.time_left() == pytest.approx(100.0)
    until[0] = 1000.0  # 40 of the 60 seconds are used up
    with pytest.raises(ch.InUseError):
        screen.wait_for_operator(60.0)
    assert game.now == pytest.approx(60.0)


# -- the runs --------------------------------------------------------------------


def test_the_scans_of_a_run_go_on_beside_somebody_using_the_pc(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    seen: list[bool] = []

    def routines(*args: object) -> tuple[object, bool]:
        seen.append(bool(args[-1]))
        return object(), True

    monkeypatch.setenv("DW_SQLITE_PATH", str(tmp_path / "live.db"))
    monkeypatch.setattr(cli, "_instance", None)
    monkeypatch.setattr(cli, "_resolve", lambda _adb: (None, "127.0.0.1:5555"))
    monkeypatch.setattr(cli, "AdbClient", lambda **_kwargs: None)
    monkeypatch.setattr(cli, "_scan_requests", list)
    monkeypatch.setattr(cli, "_free_seconds", lambda _now: 3600.0)
    monkeypatch.setattr(planner, "is_kill_day", lambda _now: False)
    monkeypatch.setattr(cli, "_left_alone", lambda _seconds: False)
    monkeypatch.setattr(cli, "_do_auto", routines)
    scans: list[str] = []
    monkeypatch.setattr(cli, "_due_scan", lambda *_args, **_kwargs: scans.append("looked"))
    result = CliRunner().invoke(cli.app, ["auto"])
    assert result.exit_code == 0, result.output
    assert (seen, scans) == ([False], ["looked"])


def test_a_scan_asks_the_watch_and_without_one_the_wider_rule(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    waited: list[float] = []
    monkeypatch.setattr(cli, "_wait_for_idle", waited.append)
    monkeypatch.setattr(cli, "_in_use", lambda: "in front")
    monkeypatch.setattr(touch, "watch", lambda _title: None)
    with cli._scan_watch(20.0) as in_use:
        assert (in_use(), waited) == ("in front", [20.0])
    monkeypatch.setattr(touch, "watch", lambda _title: _watch(Desk()))
    with cli._scan_watch(20.0) as in_use:
        assert (in_use(), waited) == (None, [20.0])
