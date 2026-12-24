"""The minimap scan against a pretend map that can lose taps to alliance marks."""

from __future__ import annotations

from datetime import UTC, datetime
from functools import lru_cache

import numpy as np
import pytest
from PIL import Image

from dw_collector.cloud.vision import Frame
from dw_collector.ui_worker import chores as ch
from dw_collector.ui_worker import goto_screen as gs
from dw_collector.ui_worker import map_scan as ms
from dw_collector.ui_worker.__main__ import _map_scan_budget
from dw_collector.ui_worker.adb import AdbClient
from dw_collector.ui_worker.goto import Landing, Target, plan_server
from dw_collector.ui_worker.guard import AdbPolicy

_BACKGROUND = np.random.default_rng(7).integers(40, 90, size=(1920, 1080, 3), dtype=np.uint8)
SCREENS: dict[str, tuple[gs.Look, ...]] = {
    "shelter": (ch.IN_SHELTER,),
    "map": (ch.ON_MAP,),
    "far": (ch.ON_MAP, gs.BAR),
    "window": (gs.WINDOW, gs.GO_BUTTON),
    "typing": (gs.WINDOW, gs.GO_BUTTON, gs.ENTRY),
    "popup": (ch.CLOSE_BUTTONS[0],),
}
CORNER = ms.minimap_point(*ms.NORTH_EAST)


@lru_cache
def _draw(name: str) -> Frame:
    image = Image.fromarray(_BACKGROUND)
    for look in SCREENS[name]:
        tile = Image.open(gs.TEMPLATES / f"{look.template}.png").convert("RGB")
        image.paste(tile, (look.region[0] + 10, look.region[1] + 10))
    return Frame.from_image(image)


class MapGame(AdbClient):
    """`marked` points are under an alliance mark unless the camera is in the corner."""

    def __init__(self, marked: frozenset[tuple[int, int]] = frozenset()) -> None:
        policy = AdbPolicy(collector_serial="127.0.0.1:5555", denylist=frozenset(), enumerated=True)
        super().__init__(policy=policy, serial="127.0.0.1:5555", dry_run=True)
        self.marked = marked
        self.screen = "map"
        self.server = 580
        self.now = 0.0
        self.in_corner = False
        self.wheels = 0
        self.lost_wheel: int | None = None
        self.popup_after: int | None = None
        self.refuses: int | None = None
        self.field = ""
        self.typed = {"state": 0}
        self.landed: set[tuple[int, tuple[int, int]]] = set()
        self.minimap_taps = 0
        self.taps_on_popup = 0
        self.strays: list[tuple[int, int]] = []

    def sleep(self, seconds: float) -> None:
        self.now += seconds

    def look(self) -> Frame:
        self.sleep(0.5)
        return _draw(self.screen)

    def wheel(self, x: int, y: int, notches: int, *, width: int = 1080, height: int = 1920) -> None:
        self.wheels += 1
        if self.wheels != self.lost_wheel and self.screen == "map":
            self.screen = "far"

    def text(self, digits: str) -> None:
        self.typed[self.field] = int(digits)

    def _tap_minimap(self, point: tuple[int, int]) -> None:
        self.minimap_taps += 1
        if point in self.marked and not self.in_corner:
            return  # went to the mark's place instead
        self.landed.add((self.server, point))
        self.in_corner = point == CORNER
        if self.popup_after is not None and self.minimap_taps >= self.popup_after:
            self.popup_after, self.screen = None, "popup"

    def tap(self, x: int, y: int) -> None:
        point = (x, y)
        fields = {gs.STATE_FIELD: "state", gs.X_FIELD: "x", gs.Y_FIELD: "y"}
        if self.screen == "far" and 840 <= x <= 1070 and 20 <= y <= 250:
            self._tap_minimap(point)
        elif self.screen == "far" and point == gs.MAGNIFIER:
            self.screen = "window"
        elif self.screen == "window" and point in fields:
            self.field, self.screen = fields[point], "typing"
        elif self.screen == "typing" and point == gs.ENTRY_OK:
            self.screen = "window"
        elif self.screen == "window" and point == gs.GO:
            if self.typed["state"] != self.refuses:
                self.server, self.screen, self.in_corner = self.typed["state"], "map", True
        elif self.screen == "window" and point == gs.CLOSE:
            self.screen = "far"
        elif self.screen in ("map", "far") and x > 880 and y > 1740:
            self.screen, self.server = "shelter", 580
        elif self.screen == "shelter" and x > 880 and y > 1740:
            self.screen = "map"
        elif self.screen == "popup" and 705 < x < 770 and 105 < y < 170:
            self.screen = "far"
        elif self.screen == "popup":
            self.taps_on_popup += 1  # allowed only until the next look
        else:
            self.strays.append(point)

    def unread(self, targets: list[Target]) -> list[Target]:
        return [t for t in targets if (t.server, ms.minimap_point(t.x, t.y)) not in self.landed]


def _scan(game: MapGame, *servers: int, budget: float = 9e9) -> tuple[list[Target], list[str]]:
    screen = ch.ChoreScreen(
        game, sleep=game.sleep, clock=lambda: game.now, capture=game.look, budget=budget
    )
    return ms.scan(screen, servers, game.unread)


def _tile(point: tuple[int, int]) -> tuple[float, float]:
    return 48 + (point[0] - 880) * 6.04, 944 - (point[1] - 60) * 6.04


@pytest.mark.parametrize(
    ("tile", "point"),
    [((48, 944), (880, 60)), ((501, 944), (955, 60)), ((48, 491), (880, 135))],
)
def test_minimap_point_matches_the_taps_it_was_measured_from(
    tile: tuple[int, int], point: tuple[int, int]
) -> None:
    assert ms.minimap_point(*tile) == point


def _views(targets: list[Target], dx: int = 0, dy: int = 0, **kwargs: int) -> list[Landing]:
    given = {"view_lvl": 1, "objects": 5} | kwargs
    at = datetime(2026, 12, 24, tzinfo=UTC)
    return [Landing(at, t.server, t.x + dx, t.y + dy, **given) for t in targets]


def test_every_place_is_a_minimap_pixel() -> None:
    for spot in ms.places(580):
        x, y = _tile(ms.minimap_point(spot.x, spot.y))
        assert (round(x), round(y)) == (spot.x, spot.y)


@pytest.mark.parametrize("off", [(0, 0), (3, 1), (-3, -1), (-1, -6)])
def test_the_places_show_the_whole_map_also_when_the_camera_lands_a_little_off(
    off: tuple[int, int],
) -> None:
    spots = ms.places(580)
    ground = np.zeros((1000, 1000), dtype=bool)
    for view in _views(spots, *off):
        ground[max(0, view.y - 70) : view.y + 71, max(0, view.x - 35) : view.x + 36] = True
    assert ground[4:996, 4:996].all()
    assert ms.unread(spots, _views(spots, *off)) == []


def test_the_grid_that_reads_every_cell_leaves_ground_unseen() -> None:
    """The scan of before 2026-12-24: "70/70 places read", and 68% of the map."""
    assert ms.unread(ms.places(580), _views(plan_server(580))) != []


def test_a_place_not_seen_and_nobody_elses_is_unread() -> None:
    spots = ms.places(580)
    assert ms.unread(spots, _views(spots[:50] + spots[51:])) == [spots[50]]
    assert ms.unread(spots, []) == spots
    assert ms.unread(spots, _views(spots, view_lvl=0)) == spots
    assert ms.unread(spots, _views(spots, objects=0)) == spots
    assert ms.unread(spots, _views(ms.places(579))) == spots


def test_two_servers_are_read_with_one_tap_a_place() -> None:
    game = MapGame()
    assert _scan(game, 579, 580) == ([], [])
    assert game.minimap_taps == 240
    assert {server for server, _ in game.landed} == {579, 580}
    assert game.strays == []


def test_places_under_an_alliance_mark_are_read_from_the_corner() -> None:
    marked = frozenset(ms.minimap_point(t.x, t.y) for t in ms.places(580)[25:29])
    game = MapGame(marked)
    assert _scan(game, 580) == ([], [])
    assert game.minimap_taps == 120 + 4 * 2


def test_a_lost_zoom_out_is_noticed_and_repeated() -> None:
    game = MapGame()
    game.lost_wheel = 2  # the one right after the jump, while the map loads
    missing, _ = _scan(game, 580)
    assert missing == []
    assert game.minimap_taps == 120, "read in the first pass, not rescued by a second"
    assert game.strays == []


def test_a_popup_halfway_stops_the_taps_and_the_rest_is_read_after() -> None:
    game = MapGame()
    game.popup_after = 31
    missing, problems = _scan(game, 580)
    assert missing == []
    assert "covered after" in problems[0]
    assert 0 < game.taps_on_popup < 5
    assert game.strays == []


def test_a_server_the_game_refuses_is_reported_and_the_other_is_read() -> None:
    game = MapGame()
    game.refuses = 579
    missing, problems = _scan(game, 579, 580)
    assert {t.server for t in missing} == {579}
    assert len(missing) == 120
    assert "would not go to server 579" in problems[0]


def test_out_of_time_stops_tapping_and_says_what_is_unread() -> None:
    game = MapGame()
    missing, problems = _scan(game, 579, 580, budget=40.0)
    assert 0 < len(missing) < 240
    assert "out of time" in problems[-1]
    assert game.now < 50.0


@pytest.mark.parametrize(
    ("clock", "seconds"), [("02:03:00", 540), ("02:06:30", 330), ("02:14:00", 540)]
)
def test_a_late_start_still_ends_before_the_truck_chore(clock: str, seconds: float) -> None:
    assert _map_scan_budget(datetime.fromisoformat(f"2026-12-23T{clock}")) == seconds


def test_go_home_leaves_the_own_server_at_the_opening_zoom() -> None:
    game = MapGame()
    game.screen, game.server = "far", 579
    screen = ch.ChoreScreen(game, sleep=game.sleep, clock=lambda: game.now, capture=game.look)
    ms.go_home(screen)
    assert (game.screen, game.server) == ("map", 580)
