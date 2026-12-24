"""A red dot says where to look; only known free buttons are pressed there."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from PIL import Image, ImageDraw

from dw_collector.cloud.vision import Frame
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker import dots
from dw_collector.ui_worker.adb import AdbClient
from dw_collector.ui_worker.auto import MAGNIFIER, to_map
from dw_collector.ui_worker.goto_screen import BACK_ARROW, TEMPLATES, Look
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
    dots.ONI_CARD: (106, 1676),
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
        self.at = self.go.get((self.at, "strip" if y == dots.STRIP_Y else "else"), self.at)

    def swipe(self, x1: int, y1: int, x2: int, y2: int, duration_ms: int = 300) -> None:
        assert y1 == y2 == dots.STRIP_Y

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

    def run(self) -> tuple[str, float]:
        screen = ch.ChoreScreen(self, sleep=self.sleep, clock=lambda: self.now, capture=self.look)
        return dots.claim_all(screen, to_map)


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


def test_the_donation_chests_open_only_where_the_badge_is() -> None:
    card = _corner(dots.ONI_CARD)
    card_badge = (card[0] + 395, card[1] - 310, card[0] + 424, card[1] - 282)
    game = Game(
        {
            "map": View(ICONS, [_dot(dots.SEASON)]),
            "island": View([BACK_ARROW, dots.ISLAND_UP, dots.ONI_CARD], [card_badge]),
            "oni": View([BACK_ARROW, dots.ONI_UP], [(793, 1300, 822, 1328)]),
            "congrats": View([ch.CONGRATS]),
            "opened": View([BACK_ARROW, dots.ONI_UP]),
            "clean": View(ICONS),
        },
        {
            ("map", dots.SEASON.template): "island",
            ("island", dots.ONI_CARD.template): "oni",
            ("oni", "else"): "congrats",
            ("congrats", "else"): "opened",
            ("opened", BACK_ARROW.template): "clean",
        },
    )
    assert game.run() == ("took donation chests", 1800.0)
    assert ("oni", 750, 1370) in game.taps
    assert ("oni", 320, 1370) not in game.taps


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
    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=game.look)
    to_map(screen)
    assert game.at == "near"
