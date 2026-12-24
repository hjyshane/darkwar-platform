"""Read whole server maps by tapping the minimap.

This replaces the 579/580 scan macros. They dragged across the map about 60
times and tapped the minimap about 55 times at recorded moments, and nothing
checked the zoom: when the zoom-out was lost the whole run read nothing usable
(2026-12-23, 01:03 and 02:03), and their best runs reached about 270 of a
server's 400 cells.

Zoomed out to viewLvl 1, the map has a minimap top-right. One tap on it moves
the camera there, and the client asks for exactly that spot 0.2 s later: one tap
a place, instead of a trip through the position window (11 s). Measured on 580,
2026-12-23: 70 taps in 42 s, 66 of them exactly where the formula below says.

EVERY TILE, NOT EVERY CELL. Until 2026-12-24 this tapped goto.py's 70 places,
which are 100 x 150 tiles apart because they only have to show the CENTRE of
each 50-tile cell. A view is 71 x 141 tiles, all of them and nothing beyond, so
"70/70 places read" was 68% of the ground: a base in the strips between was not
seen by any scan. The places here overlap, and one is read when views that came
back hold all the ground it stands for.

Some taps hit an ALLIANCE MARK. A mark whose place is off screen is drawn
at the screen edge in its direction, so one to the north-east of the camera
lies over the minimap, and tapping it goes to the mark. Nothing on screen says
so afterwards; the journal does. Missed targets are therefore tapped again,
each from the map's north-east corner, where nothing can be further north-east.

viewLvl 1 carries no season buildings (map type 6). Those need the closer zoom
and are not this scan's business.

It only reads: the taps move the camera, and the map screen is looked at
before every few of them.

Somebody who plays in between is waited for, and then the scan goes on from where
it was. They may have left any screen and any zoom, so it goes to the server anew.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Sequence
from itertools import pairwise

import numpy as np
import structlog

from dw_collector.ui_worker.chores import (
    IN_SHELTER,
    ON_MAP,
    ChoreScreen,
    InUseError,
    OutOfTimeError,
)
from dw_collector.ui_worker.gaps import HALF_X, HALF_Y
from dw_collector.ui_worker.goto import VIEW_LEVEL, Landing, Target
from dw_collector.ui_worker.goto_screen import BAR, ScreenError
from dw_collector.ui_worker.touch import PATIENCE_SECONDS

log = structlog.get_logger()

#: Minimap pixel of tile (48, 944), and tiles per pixel. Nine taps on a 3 x 3
#: grid gave the same scale on both axes; y runs up the screen.
_ORIGIN = (880, 60)
_ORIGIN_TILE = (48, 944)
_TILES_PER_PIXEL = 6.04
#: The map's width and height in tiles.
_MAP = 1000
#: The minimap pixels to tap: 66 tiles apart where a view is 71 wide, and at most
#: 127 where it is 141 high. The camera lands up to 3 tiles off.
COLUMNS = tuple(range(878, 1033, 11))
ROWS = (205, 185, 164, 144, 123, 103, 82, 62)
#: Tiles along the map's rim nobody has to have seen: the outer views end there.
_RIM = 4
#: The corner no alliance mark can cover the minimap from.
NORTH_EAST = (950, 950)

#: Seconds between taps, to which adb adds some 0.4. At this pace 119 of 120
#: places were seen in one pass, the other under a mark (583, 2026-12-24).
PACE = 0.55
#: Taps between looks at the screen.
LOOK_EVERY = 5
#: Places tapped again after somebody played: the last taps may have come after
#: theirs, on another screen.
STEP_BACK = LOOK_EVERY
#: Passes over what is still missing, the first included.
PASSES = 3


def minimap_point(x: int, y: int) -> tuple[int, int]:
    """Where on the screen to tap so the camera goes to tile (x, y)."""
    return (
        round(_ORIGIN[0] + (x - _ORIGIN_TILE[0]) / _TILES_PER_PIXEL),
        round(_ORIGIN[1] + (_ORIGIN_TILE[1] - y) / _TILES_PER_PIXEL),
    )


def _tile(px: int, py: int) -> tuple[int, int]:
    """The tile the camera goes to for a tap on this minimap pixel."""
    return (
        round(_ORIGIN_TILE[0] + (px - _ORIGIN[0]) * _TILES_PER_PIXEL),
        round(_ORIGIN_TILE[1] - (py - _ORIGIN[1]) * _TILES_PER_PIXEL),
    )


def places(server: int) -> list[Target]:
    """Every place one server's scan taps, row by row."""
    return [Target(server, *_tile(px, py)) for py in ROWS for px in COLUMNS]


def _shares(centres: Iterable[int]) -> dict[int, slice]:
    """The tiles on one axis each centre stands for: up to half way to the next."""
    line = sorted(centres)
    middles = [(a + b) // 2 + 1 for a, b in pairwise(line)]
    edges = [_RIM, *middles, _MAP - _RIM]
    return {centre: slice(*edges[i : i + 2]) for i, centre in enumerate(line)}


_ACROSS = _shares(_tile(px, ROWS[0])[0] for px in COLUMNS)
_UP = _shares(_tile(COLUMNS[0], py)[1] for py in ROWS)


def unread(targets: Iterable[Target], landings: Iterable[Landing]) -> list[Target]:
    """The targets with ground that no view holds, in their order.

    By the ground and not by the landing: a view a little off is made good by
    its neighbours or it is not, and only that matters. One that came back empty
    or at another zoom showed nothing.
    """
    seen: dict[int, np.ndarray] = {}
    for view in landings:
        if view.view_lvl != VIEW_LEVEL or view.objects == 0:
            continue
        ground = seen.setdefault(view.server, np.zeros((_MAP, _MAP), dtype=bool))
        ground[
            max(0, view.y - HALF_Y) : max(0, view.y + HALF_Y + 1),
            max(0, view.x - HALF_X) : max(0, view.x + HALF_X + 1),
        ] = True
    return [
        target
        for target in targets
        if target.server not in seen
        or not seen[target.server][_UP[target.y], _ACROSS[target.x]].all()
    ]


def go_home(screen: ChoreScreen) -> None:
    """Back to the map as it opens, over the account's own base.

    By way of the shelter: that resets the server, the place and the zoom.
    """
    screen.reach(IN_SHELTER)
    screen.press(IN_SHELTER, ON_MAP)


def _open(screen: ChoreScreen, server: int) -> None:
    screen.rest()
    if not screen.jump(Target(server, *NORTH_EAST), current_server=None):
        msg = f"the game would not go to server {server}"
        raise ScreenError(msg)
    # The jump's own zoom-out can be lost while the map is still loading.
    screen.ready()


def _read(
    screen: ChoreScreen, server: int, targets: Sequence[Target], *, from_corner: bool
) -> str | None:
    """Tap every target on `server`, around whoever plays meanwhile; what cut it
    short, if something did."""
    done = [0]
    while True:
        try:
            _open(screen, server)
            return _sweep(screen, targets, done, from_corner=from_corner)
        except InUseError as exc:
            log.info("map_scan.waiting", server=server, done=done[0], detail=str(exc))
            screen.wait_for_operator(PATIENCE_SECONDS)
            done[0] = max(0, done[0] - STEP_BACK)


def _sweep(
    screen: ChoreScreen, targets: Sequence[Target], done: list[int], *, from_corner: bool
) -> str | None:
    """Tap the targets from `done` on, and count there how far it got."""
    corner = minimap_point(*NORTH_EAST)
    begin = done[0]
    for index, target in enumerate(targets[begin:], start=begin):
        if (index - begin) % LOOK_EVERY == 0 and not screen.sees(screen.frame(), BAR):
            # Not worth a verdict here: what was not read is still missing.
            log.warning("map_scan.interrupted", server=target.server, done=index)
            return f"{target.server}: the map was covered after {index} of {len(targets)} places"
        if from_corner:
            screen.client.tap(*corner)
            screen.pause(PACE)
        # Several taps go by between looks; somebody may sit down in between.
        screen.yield_to_operator()
        screen.client.tap(*minimap_point(target.x, target.y))
        done[0] = index + 1
        screen.pause(PACE)
    return None


def scan(
    screen: ChoreScreen,
    servers: Sequence[int],
    still_unread: Callable[[list[Target]], list[Target]],
) -> tuple[list[Target], list[str]]:
    """Read each server's map; return what is still unread, and what went wrong.

    `still_unread` says which places the journal has not seen all of. Asking takes
    about half a minute, because capture writes that far behind the game, so it
    is asked once a pass and not once a server.
    """
    missing = [target for server in servers for target in places(server)]
    problems: list[str] = []
    for attempt in range(PASSES):
        for server in servers:
            mine = [target for target in missing if target.server == server]
            if not mine:
                continue
            try:
                cut_short = _read(screen, server, mine, from_corner=attempt > 0)
                if cut_short is not None:
                    problems.append(cut_short)
            except ScreenError as exc:
                log.warning("map_scan.failed", server=server, attempt=attempt + 1, detail=str(exc))
                problems.append(f"{server}: {exc}")
            except OutOfTimeError as exc:
                problems.append(f"{server}: {exc}")
                return still_unread(missing), problems
        missing = still_unread(missing)
        log.info("map_scan.pass", attempt=attempt + 1, missing=len(missing))
        if not missing:
            break
    return missing, problems
