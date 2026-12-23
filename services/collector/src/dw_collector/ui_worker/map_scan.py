"""Read whole server maps by tapping the minimap.

This replaces the 579/580 scan macros. They dragged across the map about 60
times and tapped the minimap about 55 times at recorded moments, and nothing
checked the zoom: when the zoom-out was lost the whole run read nothing usable
(2026-12-23, 01:03 and 02:03), and their best runs reached about 270 of a
server's 400 cells.

Zoomed out to viewLvl 1, the map has a minimap top-right. One tap on it moves
the camera there, and the client asks for exactly that spot 0.2 s later. So a
server is goto.py's 70 targets, one tap each, instead of 70 trips through the
position window (11 s each). Measured on 580, 2026-12-23: 70 taps in 42 s, 66
of them exactly where the formula below says.

The other four hit an ALLIANCE MARK. A mark whose place is off screen is drawn
at the screen edge in its direction, so one to the north-east of the camera
lies over the minimap, and tapping it goes to the mark. Nothing on screen says
so afterwards; the journal does. Missed targets are therefore tapped again,
each from the map's north-east corner, where nothing can be further north-east.

viewLvl 1 carries no season buildings (map type 6). Those need the closer zoom
and are not this scan's business.

It only reads: the taps move the camera, and the map screen is looked at
before every few of them.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence

import structlog

from dw_collector.ui_worker.chores import IN_SHELTER, ON_MAP, ChoreScreen, OutOfTimeError
from dw_collector.ui_worker.goto import Target, plan_server
from dw_collector.ui_worker.goto_screen import BAR, ScreenError

log = structlog.get_logger()

#: Minimap pixel of tile (48, 944), and tiles per pixel. Nine taps on a 3 x 3
#: grid gave the same scale on both axes; y runs up the screen.
_ORIGIN = (880, 60)
_ORIGIN_TILE = (48, 944)
_TILES_PER_PIXEL = 6.04
#: The corner no alliance mark can cover the minimap from.
NORTH_EAST = (950, 950)

#: Seconds between taps, about the macros' own pace. 0.6 lost none either.
PACE = 0.8
#: Taps between looks at the screen.
LOOK_EVERY = 5
#: Passes over what is still missing, the first included.
PASSES = 3


def minimap_point(x: int, y: int) -> tuple[int, int]:
    """Where on the screen to tap so the camera goes to tile (x, y)."""
    return (
        round(_ORIGIN[0] + (x - _ORIGIN_TILE[0]) / _TILES_PER_PIXEL),
        round(_ORIGIN[1] + (_ORIGIN_TILE[1] - y) / _TILES_PER_PIXEL),
    )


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


def _sweep(screen: ChoreScreen, targets: Sequence[Target], *, from_corner: bool) -> None:
    corner = minimap_point(*NORTH_EAST)
    for index, target in enumerate(targets):
        if index % LOOK_EVERY == 0 and not screen.sees(screen.frame(), BAR):
            # Not worth a verdict here: what was not read is still missing.
            log.warning("map_scan.interrupted", server=target.server, done=index)
            return
        if from_corner:
            screen.client.tap(*corner)
            screen.pause(PACE)
        # Several taps go by between looks; somebody may sit down in between.
        screen.yield_to_operator()
        screen.client.tap(*minimap_point(target.x, target.y))
        screen.pause(PACE)


def scan(
    screen: ChoreScreen,
    servers: Sequence[int],
    unread: Callable[[list[Target]], list[Target]],
) -> tuple[list[Target], list[str]]:
    """Read each server's map; return what is still unread, and what went wrong.

    `unread` says which targets the journal has no landing for. Asking it takes
    about half a minute, because capture writes that far behind the game, so it
    is asked once a pass and not once a server.
    """
    missing = [target for server in servers for target in plan_server(server)]
    problems: list[str] = []
    for attempt in range(PASSES):
        for server in servers:
            mine = [target for target in missing if target.server == server]
            if not mine:
                continue
            try:
                _open(screen, server)
                _sweep(screen, mine, from_corner=attempt > 0)
            except ScreenError as exc:
                log.warning("map_scan.failed", server=server, attempt=attempt + 1, detail=str(exc))
                problems.append(f"{server}: {exc}")
            except OutOfTimeError as exc:
                problems.append(f"{server}: {exc}")
                return unread(missing), problems
        missing = unread(missing)
        log.info("map_scan.pass", attempt=attempt + 1, missing=len(missing))
        if not missing:
            break
    return missing, problems
