"""The season's dailies: what is free is taken, and Teleport is never pressed."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from dw_collector.cloud.schedule import Schedule
from dw_collector.ui_worker import auto, dots, season
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker.account_state import AccountState, Treasure
from dw_collector.ui_worker.accounts import Account
from dw_collector.ui_worker.goto_screen import BACK_ARROW, Look
from dw_collector.ui_worker.planner import Energy
from dw_collector.ui_worker.shelter import ENERGY_UP
from tests.test_ui_dots import AT, ICONS, Game, View, _corner

AT.update({dots.ONI_CARD: (106, 1676), season.SHRINE_CARD: (106, 1190)})
NOW = datetime(2026, 12, 24, 3, tzinfo=UTC)  # a Thursday's first hour
ME = "7"


LIST = [BACK_ARROW, dots.ISLAND_UP]
FREEBIE = (978, 385, 1000, 405)
CHEST = (793, 1300, 822, 1328)


def _card_dot(look: Look) -> tuple[int, int, int, int]:
    x, y = _corner(look)
    return (x + 395, y - 310, x + 424, y - 282)


def _tap(at: tuple[int, int]) -> str:
    return f"{at[0]},{at[1]}"


def _season(*, waiting: bool, omamori: bool) -> Game:
    """The season's screens, with everything there is to take, or with nothing."""

    def red(*boxes: tuple[int, int, int, int]) -> list[tuple[int, int, int, int]]:
        return list(boxes) if waiting else []

    oni = [BACK_ARROW, dots.ONI_UP, season.ONI_GO] + ([] if omamori else [season.NO_OMAMORI])
    views = {
        "map": View(ICONS),
        "list": View([*LIST, dots.ONI_CARD]),
        "lower": View([*LIST, season.SHRINE_CARD], red(_card_dot(season.SHRINE_CARD))),
        "shrine": View([BACK_ARROW, season.SHRINE_UP, season.DRAW]),
        "fortune": View([season.FORTUNE_X]),
        "drawn": View([BACK_ARROW, season.SHRINE_UP]),
        "perks": View([*LIST, season.WEEKLY_CARD]),
        "weekly": View([BACK_ARROW, season.WEEKLY_UP], red(FREEBIE)),
        "chest": View([ch.CONGRATS]),
        "weekly done": View([BACK_ARROW, season.WEEKLY_UP]),
        "oni": View(oni, red(CHEST)),
        "oni chest": View([ch.CONGRATS]),
        "oni done": View(oni),
        "capital": View([ch.ON_MAP]),
        "capital menu": View([season.CAPITAL_DONATE]),
        "donate": View([season.DONATE_UP, season.DONATE]),
    }
    go = {
        ("map", dots.SEASON.template): "list",
        ("list", "swipe"): "lower",
        ("lower", season.SHRINE_CARD.template): "shrine",
        ("shrine", season.DRAW.template): "fortune",
        ("fortune", season.FORTUNE_X.template): "drawn",
        ("drawn", BACK_ARROW.template): "lower",
        ("lower", _tap(season.PERKS_TAB)): "perks",
        ("perks", season.WEEKLY_CARD.template): "weekly",
        ("weekly", _tap(season.FREEBIES)): "chest",
        ("chest", "else"): "weekly done",
        ("weekly", BACK_ARROW.template): "perks",
        ("weekly done", BACK_ARROW.template): "perks",
        ("perks", _tap(season.EVENTS_TAB)): "list",
        ("list", dots.ONI_CARD.template): "oni",
        ("oni", _tap(dots.CHESTS[1][1])): "oni chest",
        ("oni chest", "else"): "oni done",
        ("oni", season.ONI_GO.template): "capital",
        ("oni done", season.ONI_GO.template): "capital",
        ("capital", _tap(season.CAPITAL)): "capital menu",
        ("capital menu", season.CAPITAL_DONATE.template): "donate",
        ("donate", season.DONATE.template): "map",
    }
    return Game(views, go)


def test_a_season_day_takes_the_draw_the_chests_and_gives_the_omamori() -> None:
    game = _season(waiting=True, omamori=True)
    took, again = season.dailies(game.screen())
    assert took == "shrine draw, daily freebies, donation chests, donated omamori"
    # The scout's visit makes a chest, so it looks again soon.
    assert again == 900.0
    # The personal chest had no badge.
    assert ("oni", *dots.CHESTS[0][1]) not in game.taps


def test_a_season_day_with_nothing_left_touches_nothing() -> None:
    game = _season(waiting=False, omamori=False)
    assert season.dailies(game.screen()) == ("nothing waiting", 7200.0)
    assert {at for at, _, _ in game.taps} == {"map", "lower", "perks", "weekly", "list"}
    assert ("weekly", *season.FREEBIES) not in game.taps


def _spot(uuid: int, x: int, *, unlit: bool = True, people: tuple[str, ...] = ()) -> Treasure:
    return Treasure(uuid, x, 400, unlit, NOW + timedelta(hours=6), people)


def test_an_open_treasure_comes_before_a_nearer_lantern() -> None:
    home = (400, 400)
    lantern, open_one = _spot(1, 410), _spot(2, 460, unlit=False)
    pick = season.next_spot
    assert pick([lantern, open_one], home, ME, NOW) == open_one
    assert pick([lantern, open_one], home, ME, NOW, {2}) == lantern
    mine = replace(open_one, people=(ME,))
    full = replace(open_one, people=tuple(str(n) for n in range(100, 112)))
    ending = replace(open_one, ends=NOW + timedelta(minutes=10))
    assert pick([mine, full, ending, _spot(3, 900)], home, ME, NOW) is None


def _site(monkeypatch: pytest.MonkeyPatch, *looks: Look, go: dict[tuple[str, str], str]) -> Game:
    monkeypatch.setattr(ch.ChoreScreen, "ready", lambda self: None)
    monkeypatch.setattr(ch.ChoreScreen, "jump", lambda self, *_a, **_k: True)
    views = {
        "map": View([ch.ON_MAP]),
        "site": View([ch.ON_MAP, *looks]),
        "menu": View([ch.ON_MAP, season.MARCH_HERE]),
        "march": View([season.EMPTY_LAND, season.MARCH_NOW]),
        "energy": View([ENERGY_UP]),
    }
    return Game(views, {("map", _tap(season.CENTER)): "site", **go})


def test_a_treasure_is_scouted_and_a_refusal_is_not_taken_for_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def explore(to: str) -> str:
        game = _site(monkeypatch, season.SCOUT, go={("site", season.SCOUT.template): to})
        return season.explore(game.screen(), 580, _spot(1, 410), may_light=True)

    assert explore("map") == season.SCOUTED
    assert explore("site") == season.NOBODY_FREE
    assert explore("energy") == season.NO_ENERGY


def test_a_lantern_gets_a_squad_beside_it_and_never_the_shelter(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    go = {
        ("site", _tap(season.AWAY)): "map",
        ("map", _tap(season.BESIDE)): "menu",
        ("menu", season.MARCH_HERE.template): "march",
        ("march", season.MARCH_NOW.template): "map",
    }
    game = _site(monkeypatch, season.LANTERN, go=go)
    assert season.explore(game.screen(), 580, _spot(1, 410), may_light=True) == season.LIGHTING
    assert [at for at, _, _ in game.taps] == ["map", "site", "map", "menu", "march"]
    game = _site(monkeypatch, season.LANTERN, go=go)
    assert season.explore(game.screen(), 580, _spot(1, 410), may_light=False) == season.DARK
    assert len(game.taps) == 1
    # The ground beside it taken: no March to press, so nothing is.
    game = _site(monkeypatch, season.LANTERN, go={("site", _tap(season.AWAY)): "map"})
    assert season.explore(game.screen(), 580, _spot(1, 410), may_light=True) == season.BLOCKED


def test_three_treasures_a_day_and_a_lantern_is_lit_before_it_is_scouted(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    lights: list[bool] = []
    answers = iter([season.LIGHTING, season.SCOUTED, season.GONE, season.SCOUTED])

    def explore(_screen: object, _server: int, _spot: Treasure, *, may_light: bool) -> str:
        lights.append(may_light)
        return next(answers)

    home: list[str] = []
    #: The third one is an ally's, which comes before any of the maps'.
    offers = iter([None, None, (1, season.REFUSED), None, (0, season.SCOUTED)])
    monkeypatch.setattr(season, "shared", lambda _screen, _tried: next(offers, None))
    monkeypatch.setattr(season, "explore", explore)
    monkeypatch.setattr(season, "call_home", lambda _screen: home.append("called") or True)
    history = Schedule(tmp_path / "history.db")
    turn = auto.Turn(
        Game({"map": View(ICONS)}, {}).screen(),
        Account("collector", ME, 580),
        AccountState(
            energy=Energy(100, NOW),
            home=(400, 400),
            treasures=tuple(_spot(n, 400 + 10 * n) for n in range(1, 8)),
        ),
        NOW,
        history=history,
    )
    said = [auto.treasure_scout(turn).detail for _ in range(6)]
    assert said == [
        "sent a squad to light (410, 400)",
        "scouted (410, 400)",
        "gone (420, 400)",
        "scouted one an ally shared",
        "scouted (430, 400)",
        "today's treasures are done",
    ]
    assert lights == [True, False, True, True]
    assert home == ["called"]
    assert turn.state.energy is not None
    assert turn.state.energy.now(NOW) == 85
    history.close()


def _scouting(monkeypatch: pytest.MonkeyPatch, tmp_path: Path, came: str) -> auto.Turn:
    monkeypatch.setattr(season, "shared", lambda *_: None)
    monkeypatch.setattr(season, "explore", lambda *_a, **_k: came)
    return auto.Turn(
        Game({"map": View(ICONS)}, {}).screen(),
        Account("collector", ME, 580),
        AccountState(energy=Energy(100, NOW), home=(400, 400), treasures=(_spot(1, 410),)),
        NOW,
        history=Schedule(tmp_path / "history.db"),
    )


@pytest.mark.parametrize(
    ("came", "rests"),
    [(season.NOBODY_FREE, False), (season.BLOCKED, True), (season.REFUSED, True)],
)
def test_a_spot_is_given_up_for_its_own_fault_only(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, came: str, rests: bool
) -> None:
    turn = _scouting(monkeypatch, tmp_path, came)
    auto.treasure_scout(turn)
    assert turn.history is not None
    assert (turn.history.ready_at("_spot_1") > 0) is rests
    turn.history.close()


def test_treasures_that_ended_do_not_count_for_today(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    turn = _scouting(monkeypatch, tmp_path, season.SCOUTED)
    old = tuple(
        replace(_spot(n, 420, people=(ME,)), ends=NOW - timedelta(hours=2)) for n in (2, 3, 4)
    )
    turn.state = replace(turn.state, treasures=(*turn.state.treasures, *old))
    assert auto.treasure_scout(turn).detail == "scouted (410, 400)"
    assert turn.history is not None
    turn.history.close()


def test_a_squad_at_a_lantern_is_called_home_when_the_day_is_done(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    turn = _scouting(monkeypatch, tmp_path, season.LIGHTING)
    history = turn.history
    assert history is not None
    called: list[int] = []
    monkeypatch.setattr(season, "call_home", lambda _screen: called.append(1) or True)
    assert "sent a squad" in auto.treasure_scout(turn).detail
    for n in range(1, 4):
        history.succeeded(f"_treasure_{n}", NOW.timestamp(), 86400)
    assert "still out" in auto.treasure_scout(turn).detail
    assert called == []
    turn.now = NOW + timedelta(minutes=5)
    assert auto.treasure_scout(turn).detail == "today's treasures are done"
    auto.treasure_scout(turn)
    assert called == [1]
    history.close()


def test_a_shared_treasure_with_no_place_left_is_passed_over() -> None:
    page = [BACK_ARROW, season.TREASURE_UP, season.SHARES_ON]
    full = Look(season.NONE_LEFT, (season.SHARES[0] - 40, 1310, 0, 0))
    gos = [Look(season.SHARE_GO.template, (x - 36, 1580, 0, 0)) for x in season.SHARES[:2]]
    card = _tap((season.SHARES[1], season.SHARE_GO_Y))
    views = {
        "map": View(ICONS),
        "list": View(LIST),
        "lower": View([*LIST, season.TREASURE_CARD]),
        "treasures": View([*page, full, *gos]),
        "there": View([ch.ON_MAP]),
        "spot": View([season.SCOUT]),
        "sent": View([ch.ON_MAP]),
    }
    go = {
        ("map", dots.SEASON.template): "list",
        ("list", "swipe"): "lower",
        ("lower", season.TREASURE_CARD.template): "treasures",
        ("treasures", season.SHARE_GO.template): "there",
        ("treasures", card): "there",
        ("there", _tap(season.CENTER)): "spot",
        ("spot", season.SCOUT.template): "sent",
    }
    game = Game(views, go)
    assert season.shared(game.screen()) == (1, season.SCOUTED)
    assert ("treasures", season.SHARES[1], season.SHARE_GO_Y) in game.taps
    # The only one with a place left has been tried.
    assert season.shared(Game(views, go).screen(), {1}) is None


def test_a_camped_squad_is_called_home_and_a_marching_one_left_alone() -> None:
    views = {"map": View([ch.ON_MAP, season.CAMPED]), "home": View([ch.ON_MAP])}
    game = Game(views, {("map", "else"): "home"})
    assert season.call_home(game.screen())
    game = Game({"map": View([ch.ON_MAP])}, {})
    assert not season.call_home(game.screen())
    assert game.taps == []
