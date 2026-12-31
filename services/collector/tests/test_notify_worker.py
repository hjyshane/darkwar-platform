"""What the notice event asks Supabase for, and when it decides a notice is news.

The collector runs with the service key, and the service key bypasses RLS. On this
path the QUERY is the access control: the `published_at` policies added in 0108
stop a member reading somebody's draft on the board, and stop nothing at all here.
A filter missing from `notice_candidates` does not raise — it posts a half-written
notice to the whole alliance, which is the failure the draft feature exists to
prevent.

`live_at` is the other thing worth pinning. It decides the outbox key, so getting
it wrong either announces the same notice twice or silently announces nothing.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from dw_collector.notify.compose import Message
from dw_collector.notify.worker import NotifyConfig, NotifyWorker, Row

ROUTING: dict[str, Row] = {"notices": {"enabled": True, "channel": "general"}}


def _worker(rows: list[Row], seen: list[httpx.QueryParams] | None = None) -> NotifyWorker:
    """A worker whose Supabase is a canned answer.

    The client is swapped rather than injected because `NotifyWorker` builds its
    own — worth knowing, but not worth widening the constructor for one test.
    """

    def handler(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(request.url.params)
        return httpx.Response(200, json=rows)

    worker = NotifyWorker(NotifyConfig(supabase_url="http://supabase.test", secret_key="k"))
    worker.client.close()
    worker.client = httpx.Client(transport=httpx.MockTransport(handler))
    return worker


def _ago(days: float) -> str:
    return (datetime.now(UTC) - timedelta(days=days)).isoformat()


def _notice(**overrides: object) -> Row:
    row: Row = {
        "announcement_id": "n1",
        "title": "Bear hunt",
        "body": "Gather at 20:00 UTC.",
        "starts_at": None,
        "ends_at": None,
        "published_at": _ago(0),
    }
    row.update(overrides)
    return row


def _guide(**overrides: object) -> Row:
    row: Row = {
        "guide_id": "g1",
        "title": "Bear hunt",
        "body": "Gather at 20:00 UTC.",
        "category": "tip",
        "published_at": _ago(0),
    }
    row.update(overrides)
    return row


def test_a_draft_is_never_even_asked_for() -> None:
    seen: list[httpx.QueryParams] = []
    _worker([], seen).notice_candidates(ROUTING)
    assert seen[0].get("published_at") == "not.is.null"


def test_a_notice_held_as_a_draft_is_news_when_it_is_published() -> None:
    """The reason `live_at` stopped falling back to `created_at`.

    Somebody opens Saturday's plan a fortnight early and leaves it unfinished.
    Publishing it has to reach the channel — and it is news on the day it was
    published, not on the day the box was first typed into, which is well outside
    the seven-day backlog window and would have been dropped without a word.
    """
    published = _ago(0)
    messages = _worker([_notice(published_at=published)]).notice_candidates(ROUTING)
    assert [m.idempotency_key for m in messages] == [f"notice:n1:{published}:general"]


def test_a_notice_published_in_advance_is_news_on_the_day_it_starts() -> None:
    """The other half of "whichever came last".

    A notice written and published on Monday for a Saturday event is not news on
    Monday — the channel would disagree with the dashboard about when the thing
    happens. Once Saturday arrives the start is the later of the two, and that is
    the moment the key records.
    """
    starts = _ago(1)
    messages = _worker([_notice(starts_at=starts, published_at=_ago(5))]).notice_candidates(ROUTING)
    assert [m.idempotency_key for m in messages] == [f"notice:n1:{starts}:general"]


def test_a_notice_that_went_live_before_the_window_is_left_alone() -> None:
    """NOTICE_BACKLOG, still doing its job.

    Switching the event on must not empty a season of standing notices into the
    channel. This is the assertion that stops the fix above from turning into
    that, because both bugs live in the same expression.
    """
    assert _worker([_notice(published_at=_ago(30))]).notice_candidates(ROUTING) == []


def test_nothing_is_fetched_when_the_event_is_switched_off() -> None:
    seen: list[httpx.QueryParams] = []
    assert _worker([_notice()], seen).notice_candidates({}) == []
    assert seen == []


GUIDES_ON: dict[str, Row] = {"guides": {"enabled": True, "channel": "general"}}


def test_a_guide_draft_is_never_even_asked_for() -> None:
    seen: list[httpx.QueryParams] = []
    _worker([], seen).guide_candidates(GUIDES_ON)
    assert "not.is.null" in seen[0].get_list("published_at")


def test_the_whole_guide_board_is_not_announced_on_the_first_pass() -> None:
    """`GUIDE_BACKLOG`, which the notice side carried from the start and this
    did not.

    `dw-notify` was never registered as a scheduled task, so the outbox sat empty
    while the board filled up. `enqueue` dedupes against that outbox, so with no
    window the first pass would treat the twenty most recently published guides
    as new and post all twenty at once — on whatever day somebody finally
    scheduled the task.

    Asserted on the QUERY rather than on the returned messages: the window is a
    server-side filter, so a fake that answers with whatever rows it was handed
    cannot show it working. The cutoff is checked loosely on purpose — this is
    pinning "about a week", not the clock.
    """
    seen: list[httpx.QueryParams] = []
    _worker([], seen).guide_candidates(GUIDES_ON)
    window = [value for value in seen[0].get_list("published_at") if value.startswith("gte.")]
    assert len(window) == 1
    cutoff = datetime.fromisoformat(window[0].removeprefix("gte."))
    assert timedelta(days=6) < datetime.now(UTC) - cutoff < timedelta(days=8)


# ------------------------------------------------------------- 0133: two rooms


def test_a_notice_naming_two_channels_is_two_messages() -> None:
    """One post, one message per room.

    The keys must DIFFER, and that is the assertion that matters rather than the
    count: `enqueue` dedupes on the key with `resolution=ignore-duplicates`, so
    two messages sharing one key is not two posts with a tidy-up — it is the
    second room silently never hearing anything, with nothing in the log to say
    so.
    """
    messages = _worker([_notice(channels=["war", "general"])]).notice_candidates(ROUTING)
    assert [m.channel for m in messages] == ["war", "general"]
    assert len({m.idempotency_key for m in messages}) == 2


def test_a_notice_naming_no_channel_still_goes_to_the_settings_one() -> None:
    """Null is "wherever notices normally go", not "nowhere".

    Both the missing key and an explicit null, because PostgREST omits neither
    reliably and a post that announces nowhere is the failure nobody reports.
    """
    for row in (_notice(), _notice(channels=None)):
        messages = _worker([row]).notice_candidates(ROUTING)
        assert [m.channel for m in messages] == ["general"]


def test_the_same_room_named_twice_is_announced_once() -> None:
    """0133's trigger de-duplicates on the way in; this is the belt for a row
    written before it existed. Two identical messages in one channel is the
    outbox's whole reason for being."""
    messages = _worker([_guide(channels=["war", "war"])]).guide_candidates(GUIDES_ON)
    assert [m.channel for m in messages] == ["war"]


# ----------------------------------------------------- one bad source, one pass
#
# 0133 renamed `guides.channel` to `channels`. The long-lived process kept asking
# for the old name, PostgREST answered 400, and `guide_candidates` raised on every
# pass. Because `run_once` composed every source in ONE expression, the first
# raise took the whole pass with it — so notices, rank periods, departures and
# `data_stalled` went quiet too, and the delivery loop never ran at all. Two days,
# and the only trace was `notify.pass_failed` in a log nobody was reading.
#
# These pin the blast radius to the source that actually broke.


def _message(key: str) -> Message:
    return Message(
        channel="general",
        event="notices",
        idempotency_key=key,
        title="Bear hunt",
        body="Gather at 20:00 UTC.",
    )


def _isolated(worker: NotifyWorker, sources: tuple[object, ...]) -> list[Message]:
    """Run one pass with the reads stubbed, and report what reached enqueue."""
    enqueued: list[Message] = []
    worker.routing = lambda: ROUTING  # type: ignore[method-assign]
    worker.sources = lambda: sources  # type: ignore[method-assign,assignment,return-value]
    worker.channels = lambda: {"general": "http://hook.test"}  # type: ignore[method-assign]
    worker.pending = lambda: []  # type: ignore[method-assign]

    def enqueue(messages: list[Message]) -> int:
        enqueued.extend(messages)
        return len(messages)

    worker.enqueue = enqueue  # type: ignore[method-assign]
    return enqueued


def test_a_broken_source_does_not_silence_the_others() -> None:
    def broken(_routing: dict[str, Row]) -> list[Message]:
        raise httpx.HTTPError("400 Bad Request: column guides.channel does not exist")

    def working(_routing: dict[str, Row]) -> list[Message]:
        return [_message("notice:n1")]

    worker = _worker([])
    enqueued = _isolated(worker, (broken, working))
    stats = worker.run_once()

    # The working source still composed, which is the whole point.
    assert [m.idempotency_key for m in enqueued] == ["notice:n1"]
    assert stats.enqueued == 1
    assert stats.broken == 1


def test_delivery_runs_even_when_every_source_broke() -> None:
    # Delivery drains the OUTBOX, which holds rows written by earlier passes. It
    # does not depend on any source, so a pass where composing failed outright
    # must still post what is already waiting.
    def broken(_routing: dict[str, Row]) -> list[Message]:
        raise httpx.HTTPError("400 Bad Request")

    worker = _worker([])
    _isolated(worker, (broken,))
    delivered: list[Row] = []
    worker.pending = lambda: [{"channel": "general", "notification_id": "o1"}]  # type: ignore[method-assign]
    worker.deliver = lambda row, _channels: bool(delivered.append(row)) or True  # type: ignore[method-assign]

    stats = worker.run_once()

    assert [row["notification_id"] for row in delivered] == ["o1"]
    assert stats.delivered == 1
    assert stats.broken == 1


def test_the_rank_announcement_waits_for_a_finished_period() -> None:
    """Rank Rebuild opens on the period in progress, so the newest BUILT period
    is usually one graded before its weekly readings exist. Announced then, its
    key (period and version) is spent, and the settled answer never posts."""
    asked: list[httpx.URL] = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(request.url)
        path = request.url.path
        if path.endswith("/app_settings"):
            return httpx.Response(200, json=[{"value": {"alliance_ids": ["a1"]}}])
        if path.endswith("/alliances"):
            return httpx.Response(200, json=[{"alliance_id": "a1"}])
        return httpx.Response(200, json=[])

    worker = NotifyWorker(NotifyConfig(supabase_url="http://supabase.test", secret_key="k"))
    worker.client.close()
    worker.client = httpx.Client(transport=httpx.MockTransport(handler))
    worker.load_alliance_routing()

    routing: dict[str, Row] = {"rank_period": {"enabled": True, "channel": "ranks"}}
    assert worker.rank_period_candidates(routing) == []

    newest = next(url for url in asked if url.path.endswith("/rank_period_snapshots"))
    bound = newest.params.get("period_end") or ""
    assert bound.startswith("lte.")
    assert datetime.fromisoformat(bound.removeprefix("lte.")) <= datetime.now(UTC)


def _rank_worker(outbox: list[Row]) -> tuple[NotifyWorker, list[httpx.URL]]:
    """One own alliance with one finished period, and an outbox that holds `outbox`."""
    asked: list[httpx.URL] = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(request.url)
        path = request.url.path
        if path.endswith("/app_settings"):
            return httpx.Response(200, json=[{"value": {"alliance_ids": ["a1"]}}])
        if path.endswith("/alliances"):
            return httpx.Response(200, json=[{"alliance_id": "a1"}])
        if path.endswith("/notification_outbox"):
            return httpx.Response(200, json=outbox)
        if path.endswith("/rank_period_snapshots"):
            return httpx.Response(
                200,
                json=[
                    {
                        "period_start": "2026-12-01T02:00:00+00:00",
                        "period_end": "2026-12-15T02:00:00+00:00",
                        "scoring_version": 7,
                        "player_id": "p1",
                        "name": "Ann",
                        "tier": "R3",
                        "tier_reason": "score",
                    }
                ],
            )
        return httpx.Response(200, json=[])

    worker = NotifyWorker(NotifyConfig(supabase_url="http://supabase.test", secret_key="k"))
    worker.client.close()
    worker.client = httpx.Client(transport=httpx.MockTransport(handler))
    worker.load_alliance_routing()
    return worker, asked


def test_a_rank_period_sent_by_hand_before_0409_is_not_posted_again() -> None:
    """Send to Discord keyed a period `…:v<version>` until 0409, the automatic
    report `…:<version>`: blind to each other, one period could post twice."""
    routing: dict[str, Row] = {"rank_period": {"enabled": True, "channel": "ranks"}}

    worker, asked = _rank_worker([{"idempotency_key": "rank_period:2026-12-01:v7"}])
    assert worker.rank_period_candidates(routing) == []
    looked = next(url for url in asked if url.path.endswith("/notification_outbox"))
    assert "rank_period:2026-12-01:v7" in (looked.params.get("idempotency_key") or "")

    worker, _ = _rank_worker([])
    [message] = worker.rank_period_candidates(routing)
    assert message.idempotency_key == "rank_period:2026-12-01:7"


def _old_database_worker(asked: list[httpx.Request]) -> NotifyWorker:
    """A Supabase without 0410: no `vars` column, no `discord_payload`."""

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(request)
        if "discord_payload" in str(request.url):
            return httpx.Response(400, json={"message": "column discord_payload does not exist"})
        if request.method == "POST" and b'"vars"' in request.content:
            return httpx.Response(
                400, json={"message": "Could not find the 'vars' column of 'notification_outbox'"}
            )
        if request.method == "POST":
            return httpx.Response(201, json=[{"notification_id": 1}])
        return httpx.Response(200, json=[{"notification_id": 1, "channel": "general"}])

    worker = NotifyWorker(NotifyConfig(supabase_url="http://supabase.test", secret_key="k"))
    worker.client.close()
    worker.client = httpx.Client(transport=httpx.MockTransport(handler))
    return worker


def test_a_database_without_0410_still_gets_its_messages() -> None:
    """dw-notify can be updated before the migration is pushed: the rows go
    without their values, and are read without the dressed payload."""
    asked: list[httpx.Request] = []
    worker = _old_database_worker(asked)
    message = Message(
        channel="general",
        event="departures",
        idempotency_key="k",
        title="t",
        body="b",
        vars={"name": "Ann"},
    )
    assert worker.enqueue([message]) == 1
    assert [b'"vars"' in r.content for r in asked if r.method == "POST"] == [True, False]

    asked.clear()
    assert worker.pending() == [{"notification_id": 1, "channel": "general"}]
    # With the languages (0468), then dressed only (0410), then plain.
    assert ["discord_payload" in str(r.url) for r in asked] == [True, True, False]
    assert ["language.asc.nullsfirst" in str(r.url) for r in asked] == [True, False, False]


def test_a_dressed_row_posts_what_the_database_dressed(monkeypatch: object) -> None:
    posted: list[object] = []

    def post(url: str, **kwargs: object) -> httpx.Response:
        posted.append(kwargs.get("json"))
        return httpx.Response(204, request=httpx.Request("POST", url))

    import dw_collector.notify.worker as module

    worker = _worker([])
    worker._claim = lambda row: True  # type: ignore[method-assign]
    worker._mark = lambda row, error: None  # type: ignore[method-assign]
    worker._touch_channel = lambda channel, error: None  # type: ignore[method-assign]
    original = module.httpx.post
    module.httpx.post = post  # type: ignore[assignment]
    try:
        dressed = {
            "content": "<@&300000000000000001> Ann left",
            "embeds": [{"title": "Ann left", "description": "b", "color": 255}],
            "allowed_mentions": {"parse": [], "roles": ["300000000000000001"]},
        }
        row: Row = {
            "channel": "general",
            "event": "departures",
            "idempotency_key": "k",
            "title": "Member left the alliance",
            "body": "b",
            "discord_payload": dressed,
        }
        assert worker.deliver(row, {"general": "https://discord.test/hook"})
    finally:
        module.httpx.post = original  # type: ignore[assignment]
    assert posted == [dressed]


def _outbox_worker(row: Row) -> NotifyWorker:
    """A worker over one stored outbox row, whose PATCH honours the filter."""

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method != "PATCH" or not request.url.path.endswith("/notification_outbox"):
            return httpx.Response(200, json=[])
        wants_undelivered = request.url.params.get("delivered_at") == "is.null"
        if wants_undelivered and row["delivered_at"] is not None:
            return httpx.Response(200, json=[])
        row.update(json.loads(request.content))
        return httpx.Response(200, json=[row])

    worker = NotifyWorker(NotifyConfig(supabase_url="http://supabase.test", secret_key="k"))
    worker.client.close()
    worker.client = httpx.Client(transport=httpx.MockTransport(handler))
    return worker


def _stored() -> Row:
    return {
        "notification_id": 1,
        "channel": "general",
        "event": "treasure_spots",
        "idempotency_key": "k",
        "title": "t",
        "body": "b",
        "attempts": 0,
        "delivered_at": None,
        "last_error": None,
    }


def test_two_machines_holding_the_same_row_post_it_once(monkeypatch: pytest.MonkeyPatch) -> None:
    posted: list[str] = []

    def post(url: str, **kwargs: object) -> httpx.Response:
        posted.append(url)
        return httpx.Response(204, request=httpx.Request("POST", url))

    monkeypatch.setattr("dw_collector.notify.worker.httpx.post", post)
    row = _stored()
    worker = _outbox_worker(row)
    # Both read the row as pending before either posted.
    mine, theirs = dict(row), dict(row)
    hooks = {"general": "https://discord.test/hook"}

    assert worker.deliver(mine, hooks) is True
    assert worker.deliver(theirs, hooks) is None
    assert len(posted) == 1
    assert row["delivered_at"] is not None


def test_a_failed_post_hands_the_row_back(monkeypatch: pytest.MonkeyPatch) -> None:
    def post(url: str, **kwargs: object) -> httpx.Response:
        return httpx.Response(500, request=httpx.Request("POST", url))

    monkeypatch.setattr("dw_collector.notify.worker.httpx.post", post)
    row = _stored()

    assert _outbox_worker(row).deliver(dict(row), {"general": "https://discord.test/hook"}) is False
    assert row["delivered_at"] is None
    assert row["attempts"] == 1
    assert row["last_error"]
