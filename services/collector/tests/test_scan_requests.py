"""Maps members ask for: what is scanned, what waits, and what is only noted."""

from __future__ import annotations

import time
from datetime import UTC, datetime
from functools import partial
from pathlib import Path

import httpx
import pytest
from typer.testing import CliRunner

from dw_collector.cloud.schedule import Schedule
from dw_collector.ui_worker import __main__ as cli
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker import planner, profiles, scan_requests
from dw_collector.ui_worker.profiles import Rule, Settings
from dw_collector.ui_worker.scan_requests import ScanRequest, next_request, take
from tests.test_map_scan import MapGame

ASKED = "2026-12-26T03:00:00.5+00:00"


def _client(answer: httpx.Response) -> httpx.Client:
    def handle(request: httpx.Request) -> httpx.Response:
        assert (request.method, request.url.path) == ("POST", scan_requests.TAKE)
        return answer

    return httpx.Client(base_url="http://db", transport=httpx.MockTransport(handle))


def test_requests_are_read_as_the_database_gives_them() -> None:
    rows = [{"server_id": 583, "asked_at": ASKED}]
    asked = datetime(2026, 12, 26, 3, 0, 0, 500000, tzinfo=UTC).timestamp()
    assert take(_client(httpx.Response(200, json=rows))) == [ScanRequest(583, asked)]
    assert take(_client(httpx.Response(200, json=[]))) == []


def test_a_database_without_the_function_asks_for_nothing() -> None:
    assert take(_client(httpx.Response(404, json={"code": "PGRST202"}))) == []


@pytest.mark.parametrize("rows", [[{"server_id": 583}], [{"asked_at": ASKED}], [5], {"a": 1}])
def test_another_answer_is_an_error(rows: object) -> None:
    with pytest.raises(ValueError):
        take(_client(httpx.Response(200, json=rows)))


def test_trouble_with_the_database_is_a_note(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(scan_requests, "open_client", lambda: _client(httpx.Response(500)))
    assert cli._scan_requests() == []
    assert "note scan requests" in capsys.readouterr().out
    monkeypatch.setattr(scan_requests, "open_client", lambda: None)
    assert cli._scan_requests() == []


@pytest.mark.parametrize(
    ("began", "ended", "now", "expected"),
    [
        (0, 0, 1000, 583),  # never scanned
        (900, 1050, 1200, 583),  # scanned before it was asked for
        (1010, 1160, 1200, None),  # scanned since: on its way to the database
        (1010, 1160, 1600, 583),  # and it never arrived
        (900, 1050, 1100, None),  # too soon: the database would see one scan
    ],
)
def test_what_is_scanned_now(began: float, ended: float, now: float, expected: int | None) -> None:
    requests = [ScanRequest(583, 1000.0)]
    assert next_request(requests, lambda _: began, lambda _: ended, now) == expected


def test_one_that_waits_does_not_hold_up_the_next() -> None:
    requests = [ScanRequest(583, 1000.0), ScanRequest(566, 1001.0)]
    began = {583: 1010.0}
    assert next_request(requests, lambda s: began.get(s, 0.0), lambda _: 0.0, 1200.0) == 566


@pytest.fixture
def scanned(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> list[int]:
    """`auto` on the collector with no window behind it: the maps it goes to read."""
    monkeypatch.setattr(cli, "_instance", None)
    monkeypatch.setenv("DW_SQLITE_PATH", str(tmp_path / "live.db"))
    monkeypatch.setattr(cli, "installed", lambda: ("collector",))
    monkeypatch.setattr(cli, "_resolve", lambda _adb: (None, "127.0.0.1:5555"))
    monkeypatch.setattr(cli.emulator, "looks_black", lambda _client: False)
    monkeypatch.setattr(planner, "is_kill_day", lambda _now: False)
    maps: list[int] = []

    def read(_client: object, server: int, history: Schedule, _dir: Path, *, asked: bool) -> str:
        assert asked
        maps.append(server)
        history.succeeded(f"_scan_began_{server}", time.time(), 0.0)
        history.succeeded(f"_scan_{server}", time.time(), 0.0)
        return "read"

    def no_routines(*_args: object) -> None:
        raise AssertionError("went on to the routines")

    monkeypatch.setattr(cli, "_duel_map", read)
    monkeypatch.setattr(cli, "_do_auto", no_routines)
    asked = [ScanRequest(583, time.time() - 5), ScanRequest(566, time.time() - 4)]
    monkeypatch.setattr(cli, "_scan_requests", lambda: asked)
    return maps


def test_requested_maps_are_read_once_and_the_routines_left_to_the_next_run(
    scanned: list[int],
) -> None:
    assert CliRunner().invoke(cli.app, ["auto"]).exit_code == 0
    assert scanned == [583, 566]


def test_a_failed_request_leaves_the_run_to_the_routines(
    monkeypatch: pytest.MonkeyPatch, scanned: list[int]
) -> None:
    """The game may be down, and it is they who start it again."""
    ran: list[str] = []

    def routines(*_args: object) -> tuple[None, bool]:
        ran.append("routines")
        return None, True

    monkeypatch.setattr(cli, "_duel_map", lambda *_args, **_asked: "failed")
    monkeypatch.setattr(cli, "_do_auto", routines)
    monkeypatch.setattr(cli, "_wait_for_idle", lambda _seconds: None)
    monkeypatch.setattr(cli, "_free_seconds", lambda _now: 3600.0)
    assert CliRunner().invoke(cli.app, ["auto"]).exit_code == 0
    assert ran == ["routines"]


def test_a_map_covered_by_a_popup_was_not_read(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    game = MapGame()
    game.popup_after = 6
    monkeypatch.setattr(ch.time, "sleep", game.sleep)
    screen = partial(ch.ChoreScreen, sleep=game.sleep, clock=lambda: game.now, capture=game.look)
    monkeypatch.setattr(ch, "ChoreScreen", screen)
    monkeypatch.setattr(cli, "_wait_for_idle", lambda _seconds: None)
    monkeypatch.setattr(cli, "_in_use", lambda: None)
    monkeypatch.setattr(cli, "_instance", None)
    history = Schedule(tmp_path / "h.db")
    assert cli._duel_map(game, 583, history, tmp_path, asked=False) == "failed"
    assert history.ready_at("_scan_began_583") == 0.0
    assert history.ready_at("_scan_583") > 0.0
    assert cli._duel_map(game, 583, history, tmp_path, asked=True) == "read"
    assert {"map:583", "web:583"} <= history.last_runs().keys()
    assert history.ready_at("_scan_began_583") > 0.0


def test_nobody_listens_while_the_map_scan_is_off(
    monkeypatch: pytest.MonkeyPatch, scanned: list[int], tmp_path: Path
) -> None:
    def must_not_ask() -> list[ScanRequest]:
        raise AssertionError("said that a collector is listening")

    monkeypatch.setattr(cli, "_scan_requests", must_not_ask)
    monkeypatch.setattr(cli, "_free_seconds", lambda _now: 0.0)
    settings = profiles.set_rule(Settings(), "collector", "map-scan", Rule())
    profiles.save(tmp_path, settings)
    result = CliRunner().invoke(cli.app, ["auto"])
    assert (result.exit_code, scanned) == (0, [])
