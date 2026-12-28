"""Maps members ask for: what is scanned, what waits, and what is only noted."""

from __future__ import annotations

import json
import time
from datetime import UTC, datetime
from functools import partial
from pathlib import Path
from types import SimpleNamespace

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
    rows = [{"server_id": 570, "asked_at": ASKED, "ours": False}]
    assert take(_client(httpx.Response(200, json=rows))) == [ScanRequest(570, asked, ours=False)]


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
    found = next_request(requests, lambda _: began, lambda _: ended, now)
    assert (found and found.server) == expected


def test_one_that_waits_does_not_hold_up_the_next() -> None:
    requests = [ScanRequest(583, 1000.0), ScanRequest(566, 1001.0)]
    began = {583: 1010.0}
    found = next_request(requests, lambda s: began.get(s, 0.0), lambda _: 0.0, 1200.0)
    assert found == requests[1]


def test_another_servers_map_is_read_once_and_only_in_its_turn() -> None:
    theirs = ScanRequest(570, 1000.0, ours=False)

    def wanted(began: float, *, others: bool) -> ScanRequest | None:
        return next_request([theirs], lambda _: began, lambda _: 0.0, 9000.0, others=others)

    assert wanted(0.0, others=True) == theirs
    assert wanted(0.0, others=False) is None
    # Ours would be read again by now, its scan never having arrived.
    assert wanted(1010.0, others=True) is None


def test_our_opponents_maps_come_first() -> None:
    read = {566: 5000.0, 583: 4500.0}
    fresh = partial(scan_requests.ours_are_fresh, read, lambda s: read[s])
    assert fresh(5100.0)
    assert not fresh(5101.0)
    assert scan_requests.ours_are_fresh([], lambda _: 0.0, 5000.0)


def test_a_map_is_given_up_after_two_tries_and_the_database_told(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    told: list[object] = []

    def handle(request: httpx.Request) -> httpx.Response:
        told.append((request.url.path, json.loads(request.content)))
        return httpx.Response(200, json=True)

    monkeypatch.setattr(
        scan_requests,
        "open_client",
        lambda: httpx.Client(base_url="http://db", transport=httpx.MockTransport(handle)),
    )
    history = Schedule(tmp_path / "h.db")
    asked = datetime.fromisoformat(ASKED).timestamp()
    theirs, dropped = ScanRequest(570, asked, ours=False), scan_requests.dropped_key(570)
    cli._request_failed(history, theirs)
    assert (told, history.ready_at(dropped)) == ([], 0.0)
    cli._request_failed(history, theirs)
    body = {"p_server_id": 570, "p_asked_at": "2026-12-26T03:00:00.500000+00:00"}
    assert told == [(scan_requests.FAIL, body)]
    assert history.ready_at(dropped) == asked
    # A new request has two tries of its own, and one of ours any number.
    cli._request_failed(history, ScanRequest(570, asked + 900, ours=False))
    for _ in range(3):
        cli._request_failed(history, ScanRequest(566, asked))
    assert len(told) == 1
    # One read whole since, where only the way back to the base failed, was not.
    history.succeeded("_scan_began_571", asked + 60, 0.0)
    for _ in range(3):
        cli._request_failed(history, ScanRequest(571, asked, ours=False))
    assert len(told) == 1


@pytest.mark.parametrize("status", [404, 500])
def test_a_database_that_cannot_be_told_is_a_note(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    tmp_path: Path,
    status: int,
) -> None:
    transport = httpx.MockTransport(lambda _: httpx.Response(status))
    monkeypatch.setattr(
        scan_requests,
        "open_client",
        lambda: httpx.Client(base_url="http://db", transport=transport),
    )
    history = Schedule(tmp_path / "h.db")
    for _ in range(2):
        cli._request_failed(history, ScanRequest(570, 1000.0, ours=False))
    assert history.ready_at(scan_requests.dropped_key(570)) == 1000.0
    assert "note scan requests" in capsys.readouterr().out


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


@pytest.mark.parametrize(
    ("age", "expected"),
    [
        # Ours just read: the other server's request has the screen, then ours again.
        (0.0, [(570, True), (566, False), (583, False)]),
        # Ours old: both are read before it.
        (3600.0, [(566, False), (583, False), (570, True)]),
    ],
)
def test_the_kill_day_round_reads_our_opponents_before_another_server(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    age: float,
    expected: list[tuple[int, bool]],
) -> None:
    now = [1_800_000_000.0]
    monkeypatch.setattr(cli.time, "time", lambda: now[0])
    monkeypatch.setattr(cli.time, "monotonic", lambda: now[0])
    monkeypatch.setattr(cli.time, "sleep", lambda _seconds: None)
    monkeypatch.setattr(planner, "is_kill_day", lambda _now: True)
    monkeypatch.setattr(
        "dw_collector.ui_worker.auto.duel_opponents", lambda *_: {580: 566, 579: 583}
    )
    monkeypatch.setattr(
        cli, "_scan_requests", lambda: [ScanRequest(570, 1_799_999_000.0, ours=False)]
    )
    history = Schedule(tmp_path / "auto-collector.db")
    for nth, server in enumerate((566, 583, 579, 580)):
        read_at = now[0] - (age if server in (566, 583) else 0.0) - 100 + nth
        history.succeeded(f"_scan_{server}", read_at, 0.0)
    maps: list[tuple[int, bool]] = []

    def read(_client: object, server: int, done: Schedule, _dir: Path, *, asked: bool) -> str:
        maps.append((server, asked))
        done.succeeded(f"_scan_began_{server}", now[0], 0.0)
        now[0] += 141.0
        done.succeeded(f"_scan_{server}", now[0], 0.0)
        return "read"

    monkeypatch.setattr(cli, "_duel_map", read)
    account = SimpleNamespace(window="collector")
    cli._duel_scan(None, account, None, tmp_path, listening=True)  # type: ignore[arg-type]
    assert maps == expected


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
