"""Large Treasure Spots to Discord (0315): what is said, when, and what stops a repeat.

The things that fail silently here: a post outside the two moments around a
Miasma Burst, or a second one inside the same moment; a list sent while the
sweep is still filling it; a list that only lost a spot posted again; a key that ignores the channel
silences the second room; a message off-season announces a list that means
something else; and a coordinate in our tile form sends a member one square
off from the lantern.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import httpx

from dw_collector.notify.compose import has_new_spots, treasure_message
from dw_collector.notify.miasma import treasure_window
from dw_collector.notify.worker import (
    TREASURE_SEASON_ID,
    NotifyConfig,
    NotifyWorker,
    Row,
    treasure_servers,
)

NOW = datetime(2026, 11, 10, 1, 10, 26, tzinfo=UTC)
#: Inside the window before the 02:15 burst.
BEFORE = datetime(2026, 11, 10, 1, 55, tzinfo=UTC)
BURST = datetime(2026, 11, 10, 2, 15, tzinfo=UTC)
SLOT = "s"
ROUTING: dict[str, Row] = {"treasure_spots": {"enabled": True, "channel": "season4"}}


def _site(**overrides: object) -> Row:
    row: Row = {
        "server_id": 580,
        "game_x": 453,
        "game_y": 275,
        "status": 3,
        "expires_at": "2026-11-10T02:25:00+00:00",
        "revealed_at": None,
        "limit_seconds": None,
        "participant_count": 0,
        "seen_at": "2026-11-10T01:06:00+00:00",
    }
    row.update(overrides)
    return row


def test_the_list_is_the_games_own_coordinates_in_share_form() -> None:
    message = treasure_message(
        channel="season4", server_id=580, sites=[_site()], now=NOW, slot=SLOT
    )

    assert message is not None
    assert message.event == "treasure_spots"
    assert message.title == "Large Treasure Spots · #580 · 1"
    assert "`#580[X:453 Y:275]` · unlit lantern · 1h 14m left" in message.body


def test_an_open_spot_says_so_and_counts_down_its_hour_not_the_expiry() -> None:
    opened = _site(
        game_x=456,
        game_y=261,
        status=2,
        revealed_at="2026-11-10T00:41:14+00:00",
        limit_seconds=3600,
        participant_count=3,
    )
    message = treasure_message(channel="season4", server_id=580, sites=[opened], now=NOW, slot=SLOT)

    assert message is not None
    assert "`#580[X:456 Y:261]` · open · 3 exploring · 30m left" in message.body


def test_unlit_lanterns_are_listed_before_open_spots() -> None:
    opened = _site(game_x=456, game_y=261, status=2)
    message = treasure_message(
        channel="season4", server_id=580, sites=[opened, _site()], now=NOW, slot=SLOT
    )

    assert message is not None
    assert message.body.index("X:453") < message.body.index("X:456")


def test_the_key_is_the_slot_whatever_the_map_does() -> None:
    def key(site: Row, slot: str = SLOT, channel: str = "season4") -> str:
        message = treasure_message(channel=channel, server_id=580, sites=[site], now=NOW, slot=slot)
        assert message is not None
        return message.idempotency_key

    # Lit, explored: still the one message of this slot.
    assert key(_site()) == key(_site(status=2, participant_count=3))
    assert key(_site()) != key(_site(), slot="t")
    assert key(_site()) != key(_site(), channel="general")


def test_the_windows_are_half_an_hour_either_side_of_a_burst() -> None:
    def slot(minutes: float) -> str | None:
        window = treasure_window(BURST + timedelta(minutes=minutes))
        return window.slot if window else None

    assert slot(-31) == "20261109T1915-after"
    assert slot(-30) == slot(-1) == "20261110T0215-before"
    assert slot(0) is None
    assert slot(29) is None
    # Open until the next burst's own window: a sweep can be hours late.
    assert slot(30) == slot(8 * 60 + 29) == "20261110T0215-after"
    assert slot(8 * 60 + 30) == "20261110T1115-before"
    # And over midnight.
    assert slot(23 * 60 + 29) == "20261110T1915-after"
    # The other two bursts of the day.
    assert slot(9 * 60 + 30) == "20261110T1115-after"
    assert slot(17 * 60 - 30) == "20261110T1915-before"


def test_a_day_of_passes_has_six_slots() -> None:
    passes = (treasure_window(BURST + timedelta(minutes=5 * n)) for n in range(288))
    assert len({w.slot for w in passes if w}) == 6


def test_after_a_burst_a_server_waits_for_a_finished_sweep() -> None:
    def post(seen: int, now: int) -> int:
        """Messages at `now` when the newest spot was seen at `seen`, both after the burst."""
        site = _site(
            expires_at="2026-11-10T09:15:00+00:00",
            seen_at=(BURST + timedelta(minutes=seen)).isoformat(),
        )
        answers = {"seasons": [_season(TREASURE_SEASON_ID)], "season_sites_live": [site]}
        return len(_worker(answers).treasure_candidates(ROUTING, BURST + timedelta(minutes=now)))

    # Seen by somebody passing, before the sweep: not the list.
    assert post(seen=10, now=35) == 0
    # The sweep is still running, then done.
    assert post(seen=50, now=52) == 0
    assert post(seen=50, now=56) == 1
    # A sweep that came hours late still gets its message, and still whole.
    assert post(seen=268, now=270) == 0
    assert post(seen=268, now=274) == 1


def test_a_list_somebody_keeps_growing_is_sent_after_a_quarter_hour() -> None:
    window = treasure_window(BURST + timedelta(minutes=50))
    assert window is not None
    first, latest = BURST + timedelta(minutes=35), BURST + timedelta(minutes=49)
    assert not window.is_ready([first, latest], latest)
    assert window.is_ready([first, latest], BURST + timedelta(minutes=50))


def test_the_message_after_a_burst_goes_out_even_if_it_reads_the_same() -> None:
    site = _site(
        expires_at="2026-11-10T09:15:00+00:00",
        seen_at=(BURST + timedelta(minutes=50)).isoformat(),
    )
    answers = {
        "seasons": [_season(TREASURE_SEASON_ID)],
        "season_sites_live": [site],
        "notification_outbox": [{"body": "", "vars": {"spots": _spots(site)}}],
    }
    now = BURST + timedelta(minutes=56)
    assert len(_worker(answers).treasure_candidates(ROUTING, now)) == 1


def test_right_after_a_burst_nothing_is_fetched() -> None:
    seen: list[str] = []
    worker = _worker(
        {"seasons": [_season(TREASURE_SEASON_ID)], "season_sites_live": [_site()]}, seen
    )
    assert worker.treasure_candidates(ROUTING, BURST + timedelta(minutes=10)) == []
    assert seen == []


def _spots(*sites: Row, now: datetime = NOW) -> str:
    message = treasure_message(
        channel="season4", server_id=580, sites=list(sites), now=now, slot=SLOT
    )
    assert message is not None
    return (message.vars or {})["spots"]


def test_only_a_line_the_room_has_not_read_is_news() -> None:
    gone = _site(game_x=456, game_y=261, status=2, participant_count=3)
    before = _spots(_site(), gone)
    later = NOW + timedelta(minutes=30)

    # The clock moved, and a spot closed: nothing to say.
    assert not has_new_spots(_spots(_site(), gone, now=later), before)
    assert not has_new_spots(_spots(_site(), now=later), before)
    # The last minute is worded differently, and is still only the clock.
    assert not has_new_spots(_spots(_site(), now=NOW + timedelta(minutes=74, seconds=20)), before)

    assert has_new_spots(_spots(_site(status=0)), before)
    assert has_new_spots(_spots(_site(), {**gone, "participant_count": 4}), before)
    assert has_new_spots(_spots(_site(), _site(game_x=1, game_y=1)), before)


def test_nothing_standing_is_not_a_message() -> None:
    assert treasure_message(channel="season4", server_id=580, sites=[], now=NOW, slot=SLOT) is None


def _worker(answers: dict[str, list[Row]], seen: list[str] | None = None) -> NotifyWorker:
    """A worker whose Supabase answers by table name, so the two reads differ."""

    def handler(request: httpx.Request) -> httpx.Response:
        table = request.url.path.rsplit("/", 1)[-1]
        if seen is not None:
            seen.append(table)
        return httpx.Response(200, json=answers.get(table, []))

    worker = NotifyWorker(NotifyConfig(supabase_url="http://supabase.test", secret_key="k"))
    worker.client.close()
    worker.client = httpx.Client(transport=httpx.MockTransport(handler))
    return worker


def _season(season_id: int, ends_at: str | None = None) -> Row:
    return {"season_id": season_id, "starts_at": "2026-11-09T02:00:00+00:00", "ends_at": ends_at}


def test_nothing_is_fetched_when_the_event_is_off() -> None:
    seen: list[str] = []
    worker = _worker({"seasons": [_season(TREASURE_SEASON_ID)]}, seen)

    assert worker.treasure_candidates({"treasure_spots": {"enabled": False}}, BEFORE) == []
    assert seen == []


def test_off_season_the_sites_are_not_even_asked_for() -> None:
    seen: list[str] = []
    worker = _worker(
        {"seasons": [_season(TREASURE_SEASON_ID - 1)], "season_sites_live": [_site()]}, seen
    )

    assert worker.treasure_candidates(ROUTING, BEFORE) == []
    assert seen == ["seasons"]


def test_a_season_that_has_ended_counts_as_off_season() -> None:
    worker = _worker(
        {
            "seasons": [_season(TREASURE_SEASON_ID, ends_at="2026-11-01T02:00:00+00:00")],
            "season_sites_live": [_site()],
        }
    )

    assert worker.treasure_candidates(ROUTING, BEFORE) == []


def test_in_season_each_server_gets_its_own_list() -> None:
    worker = _worker(
        {
            "seasons": [_season(TREASURE_SEASON_ID)],
            "season_sites_live": [
                _site(),
                _site(server_id=581, game_x=100, game_y=100),
                _site(game_x=456, game_y=261, status=2),
            ],
        }
    )

    messages = worker.treasure_candidates(ROUTING, BEFORE)

    assert [(m.channel, m.title) for m in messages] == [
        ("season4", "Large Treasure Spots · #580 · 2"),
        ("season4", "Large Treasure Spots · #581 · 1"),
    ]
    assert all(m.event == "treasure_spots" for m in messages)


def test_a_list_that_only_lost_a_spot_is_not_posted_again() -> None:
    closed = _site(game_x=456, game_y=261, status=2)
    last = {"body": "clamped", "vars": {"spots": _spots(_site(), closed)}}
    answers = {
        "seasons": [_season(TREASURE_SEASON_ID)],
        "season_sites_live": [_site()],
        "notification_outbox": [last],
    }
    assert _worker(answers).treasure_candidates(ROUTING, BEFORE) == []

    answers["season_sites_live"] = [_site(status=0)]
    assert len(_worker(answers).treasure_candidates(ROUTING, BEFORE)) == 1


def test_a_last_message_without_vars_is_read_from_its_body() -> None:
    message = treasure_message(
        channel="season4", server_id=580, sites=[_site()], now=NOW, slot=SLOT
    )
    assert message is not None
    answers = {
        "seasons": [_season(TREASURE_SEASON_ID)],
        "season_sites_live": [_site()],
        "notification_outbox": [{"body": message.body, "vars": None}],
    }
    assert _worker(answers).treasure_candidates(ROUTING, BEFORE) == []


def _three_servers() -> list[Row]:
    return [
        _site(),
        _site(server_id=579, game_x=200, game_y=200),
        _site(server_id=581, game_x=100, game_y=100),
    ]


def test_a_room_that_picked_servers_hears_only_about_those() -> None:
    worker = _worker(
        {"seasons": [_season(TREASURE_SEASON_ID)], "season_sites_live": _three_servers()}
    )
    routing: dict[str, Row] = {
        "treasure_spots": {"enabled": True, "channel": "season4", "servers": [580, 581]}
    }

    messages = worker.treasure_candidates(routing, BEFORE)

    assert [m.title for m in messages] == [
        "Large Treasure Spots · #580 · 1",
        "Large Treasure Spots · #581 · 1",
    ]


def test_an_empty_or_missing_pick_means_every_server() -> None:
    # A room saved before picks existed has no `servers` at all; it must keep
    # getting every server, not go quiet.
    answers = {"seasons": [_season(TREASURE_SEASON_ID)], "season_sites_live": _three_servers()}
    empty: dict[str, Row] = {
        "treasure_spots": {"enabled": True, "channel": "season4", "servers": []}
    }

    assert len(_worker(answers).treasure_candidates(ROUTING, BEFORE)) == 3
    assert len(_worker(answers).treasure_candidates(empty, BEFORE)) == 3


def test_each_alliance_room_gets_its_own_pick() -> None:
    worker = _worker(
        {"seasons": [_season(TREASURE_SEASON_ID)], "season_sites_live": _three_servers()}
    )
    worker._alliance_routing = {
        "ace": {"treasure_spots": {"enabled": True, "channel": "ace-s4", "servers": [579]}}
    }
    routing: dict[str, Row] = {
        "treasure_spots": {"enabled": True, "channel": "season4", "servers": [580]}
    }

    messages = worker.treasure_candidates(routing, BEFORE)

    assert [(m.channel, m.title) for m in messages] == [
        ("season4", "Large Treasure Spots · #580 · 1"),
        ("ace-s4", "Large Treasure Spots · #579 · 1"),
    ]


def test_one_channel_named_twice_gets_the_union_and_all_wins() -> None:
    worker = _worker({})
    worker._alliance_routing = {
        "a": {"treasure_spots": {"enabled": True, "channel": "shared", "servers": [579]}},
        "b": {"treasure_spots": {"enabled": True, "channel": "wide"}},
    }
    routing: dict[str, Row] = {
        "treasure_spots": {"enabled": True, "channel": "shared", "servers": [580]}
    }
    assert worker._treasure_rooms(routing) == {"shared": {579, 580}, "wide": None}

    worker._alliance_routing["c"] = {
        "treasure_spots": {"enabled": True, "channel": "shared", "servers": []}
    }
    assert worker._treasure_rooms(routing)["shared"] is None


def test_a_malformed_pick_falls_back_to_every_server() -> None:
    assert treasure_servers(None) is None
    assert treasure_servers({"servers": "580"}) is None
    assert treasure_servers({"servers": [True, "580"]}) is None
    assert treasure_servers({"servers": [580, "x", 581]}) == {580, 581}


def test_a_row_without_a_game_coordinate_is_left_out_not_guessed() -> None:
    message = treasure_message(
        channel="season4", server_id=580, sites=[_site(game_x=None)], now=NOW, slot=SLOT
    )

    assert message is None
