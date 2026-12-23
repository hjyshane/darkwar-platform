"""Boards and season buildings, read by opening their screens. Nothing here acts.

The game sends a board only when somebody opens it, so opening it IS the read:
capture stores the response, and `ARRIVALS` says which responses a run must
have left in the journal. A screen that opened without its data is a failure
the screen cannot show.

Measured on the collector's BlueStacks, 1080x1920, 2026-12-23. The templates
scored 0.98-1.00 on their own screens and at most 0.80 on the other 57 saved.

NEVER PRESSED: Recall beside an Alliance Center (it takes the centre down),
Challenge and Defense in the arena, Reschedule on the siege, any reward.

Frankie's board (alliance.boss.damage.rank.new) is not here: its tab exists
only on the event's day, and the next one is needed to cut its templates from.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

from dw_collector.normalize.siege_rank import SIEGE_PERSONAL_BOARD
from dw_collector.protocol.worldmap import decode_viewport
from dw_collector.ui_worker.chores import (
    ALLIANCE,
    CHORES,
    EVENTS,
    EVENTS_TITLE,
    GLIMPSE,
    ON_MAP,
    ChoreScreen,
)
from dw_collector.ui_worker.goto_screen import BACK_ARROW, Look, ScreenError

VS = Look("read_vs", (940, 200, 1080, 900))
DUEL_RANKING = Look("read_duel_ranking", (880, 120, 1080, 320))
#: The window's title. Its tabs are pressed by their distance from it.
DUEL_BOARD = Look("read_duel_board", (300, 310, 780, 410))
DUEL_WEEK_ON = Look("read_duel_week_on", (390, 400, 690, 520))
DUEL_LEAGUE_ON = Look("read_duel_league_on", (650, 400, 950, 520))
TITLE_TO_WEEK = (0, 95)
TITLE_TO_LEAGUE = (258, 95)

ARENA_CARD = Look("read_arena_card", (60, 100, 760, 1740))
SILVER = Look("read_silver", (360, 1740, 600, 1920))
SILVER_ON = Look("read_silver_on", (350, 1740, 600, 1920))

RANKING = Look("read_ranking", (100, 1560, 540, 1740))
CONTRIBUTION = Look("read_contribution", (720, 120, 1060, 230))
WEEKLY = Look("read_weekly", (540, 230, 1060, 330))
WEEKLY_ON = Look("read_weekly_on", (530, 230, 1070, 340))
MEMBERS = Look("read_members", (400, 1750, 640, 1920))
MEMBERS_TITLE = Look("read_members_title", (300, 0, 800, 100))

TERRITORY = Look("read_territory", (540, 1230, 980, 1400))
CENTERS = Look("read_centers", (640, 1750, 880, 1920))
CENTERS_TITLE = Look("read_centers_title", (300, 0, 800, 100))
#: From the page's title to the coordinates under the pictures of Alliance
#: Centers I, II and III. Recall is on the same rows, from x=540 on.
TITLE_TO_CENTERS = ((-272, 478), (-272, 993), (-272, 1507))
#: The buildings arrive with the camera, within a second or two of landing.
VIEW_SETTLE = 4.0

EVENT_LIST = Look("read_event_list", (940, 150, 1080, 700))
SIEGE_TAB = Look("read_siege_tab", (150, 1740, 1080, 1920))
SIEGE_ON = Look("read_siege_on", (150, 1740, 1080, 1920))
SIEGE_RANKINGS = Look("read_siege_rankings", (840, 20, 1070, 180))
SIEGE_BOARD = Look("read_siege_board", (200, 300, 880, 410))
#: The event tabs scroll sideways and open where they were left: to the first
#: tab, then on through the rest. Slow enough not to fling.
TABS_BACK = (300, 1840, 1050, 1840, 500)
TABS_ON = (950, 1840, 350, 1840, 700)
TAB_DRAGS = (TABS_BACK, TABS_BACK, TABS_ON, TABS_ON, TABS_ON)

#: The game day turns at 02:00 UTC.
DAY_TURNS = timedelta(hours=2)
#: Opening the siege board can take this long on a slow game.
SIEGE_READ_TAKES = timedelta(minutes=3)
#: A siege took 36 minutes both times its end was seen (2026-12-16, -17).
SIEGE_LASTS = timedelta(minutes=45)
SIEGE_INFO = "monster.siege.activity.info"


def duel(screen: ChoreScreen) -> str:
    screen.press(VS, DUEL_RANKING)
    screen.press(DUEL_RANKING, DUEL_BOARD)
    screen.press(DUEL_BOARD, DUEL_WEEK_ON, TITLE_TO_WEEK)
    screen.press(DUEL_BOARD, DUEL_LEAGUE_ON, TITLE_TO_LEAGUE)
    return "opened daily, week and league"


def arena(screen: ChoreScreen) -> str:
    screen.press(EVENTS, EVENTS_TITLE)
    # One tap only: a second, queued one would land on the arena's own page.
    screen.client.tap(*screen.find_card(ARENA_CARD).center)
    screen.need(SILVER)
    screen.press(SILVER, SILVER_ON)
    return "opened gold and silver"


def members(screen: ChoreScreen) -> str:
    screen.press(ALLIANCE, RANKING)
    screen.press(RANKING, CONTRIBUTION)
    screen.press(CONTRIBUTION, WEEKLY)
    screen.press(WEEKLY, WEEKLY_ON)
    screen.press(BACK_ARROW, MEMBERS)
    screen.press(MEMBERS, MEMBERS_TITLE)
    return "opened contribution (daily, weekly) and the member list"


def siege(screen: ChoreScreen) -> str:
    screen.press(EVENT_LIST, BACK_ARROW)
    _open_siege_tab(screen)
    screen.press(SIEGE_RANKINGS, SIEGE_BOARD)
    return "opened the individual ranking"


def _open_siege_tab(screen: ChoreScreen) -> None:
    for drag in (None, *TAB_DRAGS):
        if drag is not None:
            screen.client.swipe(*drag)
            screen.pause(1.0)
        if screen.wait_for(SIEGE_ON, GLIMPSE if drag is None else 1.0) is not None:
            return
        if screen.locate(SIEGE_TAB) is not None:
            screen.press(SIEGE_TAB, SIEGE_ON)
            return
    screen.need(SIEGE_TAB)


def centers(screen: ChoreScreen) -> str:
    """Visit the three Alliance Centers; the members' season buildings stand around them."""
    for link in TITLE_TO_CENTERS:
        screen.press(ALLIANCE, TERRITORY)
        screen.press(TERRITORY, CENTERS)
        screen.press(CENTERS, CENTERS_TITLE)
        # One tap only: a second, queued one would land on the map itself.
        screen.press(CENTERS_TITLE, ON_MAP, link, retap=False)
        screen.pause(VIEW_SETTLE)
    return f"visited {len(TITLE_TO_CENTERS)} alliance centers"


Steps = tuple[tuple[str, Callable[[ChoreScreen], str]], ...]

READS: dict[str, Steps] = {
    "centers": (("alliance_centers_read", centers),),
    "rankings": (
        ("duel_rank_read", duel),
        ("arena_rank_read", arena),
        ("member_rank_read", members),
        ("siege_rank_read", siege),
    ),
}
#: Everything `dw-ui-worker chore` knows by name.
COMMANDS = {**CHORES, **READS}

#: The responses a step brings: the command, and where one command serves several
#: boards, the field that tells them apart and its value.
ARRIVALS: dict[str, tuple[tuple[str, tuple[str, int] | None], ...]] = {
    "alliance_centers_read": (("world.get.new", None),),
    "duel_rank_read": tuple(("al.battle.rank.info", ("type", board)) for board in (0, 1, 2)),
    "arena_rank_read": tuple(
        ("user.get.arena.info", ("userArenaType", league)) for league in (1, 2)
    ),
    "member_rank_read": (
        ("get.daily.alliance.donate.rank", None),
        ("get.week.alliance.donate.rank", None),
        ("al.rank", None),
    ),
    "siege_rank_read": (("rank.get", ("type", SIEGE_PERSONAL_BOARD)),),
}


def missing(step: str, payloads: Callable[[str], list[str]]) -> list[str]:
    """What `step` should have brought and did not; `payloads` looks in the journal."""
    if step == "alliance_centers_read":
        views = _building_views(payloads("world.get.new"))
        wanted = len(TITLE_TO_CENTERS)
        return [] if views >= wanted else [f"buildings from {views} of {wanted} centers"]
    gone = []
    for command, board in ARRIVALS.get(step, ()):
        got = payloads(command)
        if board is None and not got:
            gone.append(command)
        elif board is not None and all(json.loads(p).get(board[0]) != board[1] for p in got):
            gone.append(f"{command} {board[0]} {board[1]}")
    return gone


def _building_views(payloads: list[str]) -> int:
    """How many different places showed season buildings. The way back past the
    account's own city sends a view too, and that is not a center."""
    places = set()
    for text in payloads:
        view = json.loads(text)
        if any(tile.building is not None for tile in decode_viewport(view)):
            places.add((view.get("x"), view.get("y")))
    return len(places)


def siege_ended_today(payload: str | None, now: datetime) -> bool:
    """Whether our alliance's siege is over and belongs to the game day of `now`.

    The board stays up until the two-day event closes, and the parser files a
    read under the day it was taken. Read again on the second day, a first-day
    siege would be stored as a second one.
    """
    if payload is None:
        return False
    info = json.loads(payload)
    if not info.get("siegeST"):
        return False
    start = datetime.fromtimestamp(info["siegeST"] / 1000, UTC)
    end = (
        datetime.fromtimestamp(info["siegeET"] / 1000, UTC)
        if info.get("siegeET")
        else start + SIEGE_LASTS
    )
    return end <= now and (start - DAY_TURNS).date() == (now - DAY_TURNS).date()


def siege_readable(payload: str | None, now: datetime) -> bool:
    """`siege_ended_today`, and still so by the time a read started now is over."""
    return siege_ended_today(payload, now) and siege_ended_today(payload, now + SIEGE_READ_TAKES)


def with_siege_check(steps: Steps, due: Callable[[], bool]) -> Steps:
    """`steps`, with the siege read asking `due` again when its turn comes.

    The boards before it take minutes, and the game day may turn meanwhile.
    """

    def checked(screen: ChoreScreen) -> str:
        if not due():
            msg = "not opened: the game day has turned, or is about to"
            raise ScreenError(msg)
        return siege(screen)

    return tuple((name, checked if name == "siege_rank_read" else action) for name, action in steps)
