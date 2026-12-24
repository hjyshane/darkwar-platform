"""A red dot says where to look; only known free buttons are pressed there."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pytest
from PIL import Image, ImageDraw

from dw_collector.cloud.vision import Frame
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker import dots, season
from dw_collector.ui_worker.adb import AdbClient
from dw_collector.ui_worker.auto import MAGNIFIER, to_map
from dw_collector.ui_worker.goto_screen import BACK_ARROW, TEMPLATES, Look, ScreenError
from dw_collector.ui_worker.guard import AdbPolicy

_NOISE = np.random.default_rng(7).integers(40, 90, size=(1920, 1080, 3), dtype=np.uint8)
AT = {
    dots.REWARDS: (250, 1522),
    dots.GRID: (28, 1185),
    dots.PREMIUM: (985, 150),
    dots.EVENTS: (985, 268),
    dots.SEASON: (985, 505),
    dots.COLLECT: (875, 1592),
    dots.PASS_CLAIM: (900, 1605),
    dots.VIP_CLAIM: (918, 360),
    dots.DUEL: (985, 390),
    dots.SHOP: (905, 15),
}
RED = (230, 10, 10)


def _corner(look: Look) -> tuple[int, int]:
    return AT.get(look, (look.region[0] + 8, look.region[1] + 8))


@dataclass
class View:
    looks: list[Look]
    #: Red boxes: x0, y0, x1, y1.
    red: list[tuple[int, int, int, int]] = field(default_factory=list)


def _dot(look: Look) -> tuple[int, int, int, int]:
    x, y = _corner(look)
    return (x + 50, y - 10, x + 69, y + 9)


class Game(AdbClient):
    """Named views; `go` says which tap leads where."""

    def __init__(self, views: dict[str, View], go: dict[tuple[str, str], str]) -> None:
        policy = AdbPolicy(collector_serial="127.0.0.1:5555", denylist=frozenset(), enumerated=True)
        super().__init__(policy=policy, serial="127.0.0.1:5555", dry_run=True)
        self.views, self.go, self.at, self.now = views, go, "map", 0.0
        self.taps: list[tuple[str, int, int]] = []

    def sleep(self, seconds: float) -> None:
        self.now += seconds

    def tap(self, x: int, y: int) -> None:
        self.taps.append((self.at, x, y))
        for look in self.views[self.at].looks:
            left, top = _corner(look)
            width, height = Image.open(TEMPLATES / f"{look.template}.png").size
            if left <= x < left + width and top <= y < top + height:
                self.at = self.go.get((self.at, look.template), self.at)
                return
        other = "strip" if y == dots.STRIP_Y else "else"
        self.at = self.go.get((self.at, f"{x},{y}"), self.go.get((self.at, other), self.at))

    def swipe(self, x1: int, y1: int, x2: int, y2: int, duration_ms: int = 300) -> None:
        if (x1, y1, x2, y2, duration_ms) == ch.CARD_AWAY:
            self.at = self.go.get((self.at, "drag"), self.at)
            return
        assert y1 == y2 == dots.STRIP_Y or (x1, y1, x2, y2, duration_ms) == season.LIST_UP
        self.at = self.go.get((self.at, "swipe"), self.at)

    def look(self) -> Frame:
        self.now += 0.5
        image = Image.fromarray(_NOISE)
        draw = ImageDraw.Draw(image)
        view = self.views[self.at]
        for look in view.looks:
            picture = Image.open(TEMPLATES / f"{look.template}.png").convert("RGB")
            image.paste(picture, _corner(look))
        for box in view.red:
            draw.rectangle(box, fill=RED)
        return Frame.from_image(image)

    def screen(self) -> ch.ChoreScreen:
        return ch.ChoreScreen(self, sleep=self.sleep, clock=lambda: self.now, capture=self.look)

    def run(self) -> tuple[str, float]:
        return dots.claim_all(self.screen(), to_map)


ICONS = [ch.ON_MAP, MAGNIFIER, dots.GRID, dots.PREMIUM, dots.EVENTS, dots.SEASON]
BADGE = (543, 1757, 572, 1785)
CLAIM_DOT = (835, 1600, 855, 1620)


def test_nothing_is_opened_without_a_dot() -> None:
    game = Game({"map": View(ICONS)}, {})
    assert game.run() == ("no dots", 1800.0)
    assert game.taps == []


def test_the_pass_is_claimed_and_the_way_back_is_the_arrow() -> None:
    game = Game(
        {
            "map": View(ICONS, [_dot(dots.PREMIUM)]),
            "center": View([BACK_ARROW], [BADGE]),
            "pass": View([BACK_ARROW, dots.PASS_CLAIM], [BADGE, CLAIM_DOT]),
            "claimed": View([BACK_ARROW]),
            "clean": View(ICONS),
        },
        {
            ("map", dots.PREMIUM.template): "center",
            ("center", "strip"): "pass",
            ("pass", dots.PASS_CLAIM.template): "claimed",
            ("claimed", BACK_ARROW.template): "clean",
        },
    )
    assert game.run() == ("took battle pass", 1800.0)
    assert len(game.taps) == 4


def test_a_dot_with_nothing_known_behind_it_is_reported_and_left() -> None:
    game = Game(
        {
            "map": View(ICONS, [_dot(dots.EVENTS)]),
            "center": View([BACK_ARROW], [BADGE]),
        },
        {
            ("map", dots.EVENTS.template): "center",
            ("center", BACK_ARROW.template): "map",
        },
    )
    assert game.run() == ("took nothing; still marked: events", 3 * 3600.0)
    # The icon, its marked tab once, and the arrow: nothing in the middle.
    assert [y for at, _, y in game.taps if at == "center" and y < 1700] == []
    assert sum(y == dots.STRIP_Y for _, _, y in game.taps) <= dots.STRIP_PAGES


def test_a_claim_button_without_a_dot_is_not_pressed() -> None:
    game = Game(
        {
            "map": View(ICONS, [_dot(dots.GRID)]),
            "season": View([BACK_ARROW, dots.GRID_UP, dots.COLLECT]),
            "clean": View(ICONS),
        },
        {
            ("map", dots.GRID.template): "season",
            ("season", BACK_ARROW.template): "clean",
        },
    )
    assert game.run()[0] == "took nothing"
    x, y = AT[dots.COLLECT]
    assert not [t for t in game.taps if t[0] == "season" and abs(t[2] - y) < 80 and t[1] >= x]


def test_battle_rewards_without_a_window_leave_the_map_alone() -> None:
    icons = [*ICONS, dots.REWARDS]
    game = Game(
        {
            "map": View(icons, [_dot(dots.REWARDS)]),
            "list": View([dots.BATTLE_UP, dots.BATTLE_CLAIM]),
            "clean": View(ICONS),
        },
        {
            ("map", dots.REWARDS.template): "list",
            ("list", dots.BATTLE_CLAIM.template): "clean",
        },
    )
    assert game.run() == ("took battle rewards", 1800.0)
    # The tap that closes a window would open the menu with Teleport here.
    assert [t for t in game.taps if t[0] == "clean"] == []


def test_a_map_zoomed_far_out_is_left_before_anything_is_looked_for() -> None:
    game = Game(
        {
            "map": View([ch.ON_MAP]),
            "shelter": View([ch.IN_SHELTER]),
            "near": View(ICONS),
        },
        {
            ("map", ch.ON_MAP.template): "shelter",
            ("shelter", ch.IN_SHELTER.template): "near",
        },
    )
    to_map(game.screen())
    assert game.at == "near"


def test_the_vip_chest_is_taken_once_a_day_and_nothing_is_activated() -> None:
    page = [BACK_ARROW, dots.VIP_UP]
    views = {
        "map": View(ICONS),
        "shelter": View([ch.IN_SHELTER, dots.VIP]),
        "vip": View([*page, dots.VIP_CLAIM]),
        "points": View([dots.VIP_X]),
        "taken": View(page),
    }
    chest = f"{dots.VIP_CHEST[0]},{dots.VIP_CHEST[1]}"
    go = {
        ("map", ch.ON_MAP.template): "shelter",
        ("shelter", dots.VIP.template): "vip",
        ("vip", chest): "points",
        ("points", dots.VIP_X.template): "taken",
    }
    game = Game(views, go)
    assert dots.vip(game.screen()) == "took the day's chest"
    assert len(game.taps) == 4
    game = Game(views, {**go, ("shelter", dots.VIP.template): "taken"})
    assert dots.vip(game.screen()) == "already taken"
    assert len(game.taps) == 2


def test_the_shop_gives_its_daily_freebies_and_sells_nothing() -> None:
    chest = f"{8 + 820 + 47},{8 + 200 + 31 + dots.FREEBIES_CHEST}"
    game = Game(
        {
            "map": View([*ICONS, dots.SHOP], [(887, 12, 906, 31)]),
            "shop": View([BACK_ARROW, dots.FREEBIES[0]], [BADGE]),
            "congrats": View([ch.CONGRATS]),
            "claimed": View([BACK_ARROW]),
            "clean": View([*ICONS, dots.SHOP]),
        },
        {
            ("map", dots.SHOP.template): "shop",
            ("shop", chest): "congrats",
            ("congrats", "else"): "claimed",
            ("claimed", BACK_ARROW.template): "clean",
        },
    )
    assert game.run() == ("took daily freebies", 1800.0)
    # Prices start below the chest.
    assert [y for at, _, y in game.taps if at == "shop" and 500 < y < 1700] == []


def test_the_duel_chests_are_tried_until_the_badge_is_gone() -> None:
    icons = [*ICONS, dots.DUEL]
    duel = [BACK_ARROW, dots.DUEL_UP]
    badge = (328, 1752, 356, 1780)
    game = Game(
        {
            "map": View(icons, [_dot(dots.DUEL)]),
            "duel": View(duel, [badge]),
            "congrats": View([ch.CONGRATS]),
            "taken": View(duel),
            "clean": View(icons),
        },
        {
            ("map", dots.DUEL.template): "duel",
            # The first is taken already; the second gives the rest at once.
            ("duel", "540,745"): "congrats",
            ("congrats", "else"): "taken",
            ("taken", BACK_ARROW.template): "clean",
        },
    )
    assert game.run() == ("took duel chests", 1800.0)
    assert [t[1:] for t in game.taps if t[0] == "duel"] == [
        (285, 745),
        dots.DUEL_BLANK,
        (540, 745),
    ]


def test_the_influence_chest_is_claimed_behind_the_season_tab() -> None:
    page = [BACK_ARROW, dots.GRID_UP]
    window = [dots.INFLUENCE_UP, dots.INFLUENCE_CLAIM]
    game = Game(
        {
            "map": View(ICONS, [_dot(dots.GRID)]),
            "season": View(page, [BADGE]),
            "influence": View([*page, dots.INFLUENCE], [BADGE]),
            "window": View(window),
            "congrats": View([ch.CONGRATS]),
            "after": View(window),
            "done": View([*page, dots.INFLUENCE]),
            "clean": View(ICONS),
        },
        {
            ("map", dots.GRID.template): "season",
            ("season", "strip"): "influence",
            ("influence", dots.INFLUENCE.template): "window",
            ("window", dots.INFLUENCE_CLAIM.template): "congrats",
            ("congrats", "else"): "after",
            ("after", f"{dots.INFLUENCE_X[0]},{dots.INFLUENCE_X[1]}"): "done",
            ("done", BACK_ARROW.template): "clean",
        },
    )
    assert game.run() == ("took influence chest", 1800.0)


def _bazaar(button: Look) -> Game:
    plus, _ = dots.PACKS[0]
    x, y = _corner(plus)
    dot = (x + 48, y - 10, x + 67, y + 9)
    return Game(
        {
            "map": View(ICONS, [_dot(dots.PREMIUM)]),
            "center": View([BACK_ARROW], [BADGE]),
            "bazaar": View([BACK_ARROW, plus], [BADGE, dot]),
            "pack": View([button]),
            "congrats": View([ch.CONGRATS]),
            # The same button now costs 100 rubies.
            "sold": View([]),
            "done": View([BACK_ARROW, plus]),
            "clean": View(ICONS),
        },
        {
            ("map", dots.PREMIUM.template): "center",
            ("center", "strip"): "bazaar",
            ("bazaar", plus.template): "pack",
            ("pack", button.template): "congrats",
            ("congrats", "else"): "sold",
            ("sold", f"{dots.PACK_BACK[0]},{dots.PACK_BACK[1]}"): "done",
            ("done", BACK_ARROW.template): "clean",
        },
    )


def test_a_free_pack_is_taken_once_and_the_price_under_it_is_never_pressed() -> None:
    for button in dots.PACK_FREE:
        game = _bazaar(button)
        assert game.run() == ("took free pack", 1800.0)
        assert [t[1:] for t in game.taps if t[0] == "sold"] == [dots.PACK_BACK]


def test_a_marked_pack_with_only_a_price_is_a_failure_and_not_a_purchase() -> None:
    game = _bazaar(dots.PACK_FREE[0])
    game.views["pack"] = View([])
    with pytest.raises(ScreenError, match="nothing free"):
        game.run()
    assert [t for t in game.taps if t[0] == "pack"] == []


def test_places_there_is_no_time_for_come_next() -> None:
    game = Game({"map": View(ICONS, [_dot(dots.PREMIUM)])}, {})
    screen = ch.ChoreScreen(
        game, sleep=game.sleep, clock=lambda: game.now, capture=game.look, budget=40.0
    )
    assert dots.claim_all(screen, to_map) == ("took nothing; still marked: premium center", 60.0)
    assert game.taps == []
