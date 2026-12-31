"""Deciding what to post, and posting it.

Two halves, kept apart because they fail differently:

  ENQUEUE reads Supabase, works out what has not been announced, and writes rows
  to `notification_outbox`. Idempotent by construction — it asks the database
  whether a key exists rather than remembering, so a restart changes nothing.

  DELIVER takes undelivered rows and POSTs them to a webhook. This is the half
  that touches the outside world, so it records every attempt on the row: a
  failed post that leaves no trace is indistinguishable from a message nobody
  decided to send.

Runs with the service key, like `dw-sync`. That is what lets it read
`notification_channels`, which is admin-only to everybody else — the URL is a
credential, and nothing in the browser should hold it.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote

import httpx
import structlog

from dw_collector.notify.compose import (
    LARGE_TREASURE_GROUP,
    Message,
    attachment_name,
    claim_message,
    departure_message,
    discord_payload,
    finish_dressed_payload,
    guide_message,
    hand_sent_rank_period_key,
    has_new_spots,
    notice_message,
    rank_period_message,
    reminder_message,
    resumed_message,
    silence_message,
    treasure_message,
    waiting_message,
)
from dw_collector.notify.miasma import treasure_window
from dw_collector.notify.phone_relay import EVENT as PHONE_RELAY
from dw_collector.notify.phone_relay import moved_messages

log = structlog.get_logger()

# One PostgREST row. `dict[str, Any]` everywhere it appears, named once so the
# signatures below read as intent rather than as a repeated type argument.
Row = dict[str, Any]

# A fortnight, in the units the period grid uses: the length of a period
# built before snapshots recorded their own end (0316).
PERIOD_DAYS = 14
# How long a member has to have been missing before their absence is announced.
#
# Six hours, and it is not politeness — it is the difference between a departure
# and a roster sweep in progress. Each scroll page of a sweep lands as its own
# batch, so for a few minutes "the newest batch" holds 69 of 94 members and the
# other 25 look gone. A real departure's last sighting is hours or days old.
SETTLE = timedelta(hours=6)
# How many failures before a row is left alone. Discord answers 429 with a
# Retry-After and 404 when a webhook has been deleted in Discord; retrying the
# second forever writes an error to the row every interval and never succeeds.
MAX_ATTEMPTS = 5
# Events this process no longer owns, because 0130 composes and delivers them
# inside Postgres instead.
#
# `sync_stalled` says "nothing has checked in for ten minutes", and it ran HERE
# — on the collector. Whatever kills the collector kills this process with it,
# so the one event that matters most when the machine is down was the one
# guaranteed not to fire. It now runs on a cron inside the database, where the
# collector's power supply cannot reach it.
#
# BOTH HALVES MOVE, and they have to move together. The unique idempotency key
# stops a duplicate compose, and nothing stops a duplicate POST except deciding
# who sends: two deliverers draining one outbox row is two Discord messages.
# `internal.database_owned_events()` is the same list on the other side.
DATABASE_OWNED = (
    "sync_stalled",
    "player_claim",
    "new_signup",
    "schedule_reminder",
    "disk_high",
    "shield_alert",
    "gift_key_expired",
    "gift_key_expired_officers",
    "member_attacked",
    # A message test (0410) is posted by the database in the call that queues it;
    # dw-notify must leave it alone, or a test could post twice.
    "message_test",
    # A failed cron job or detector, and rows a collector could not deliver (0433).
    "job_failed",
    "sync_rejected",
    # Automation that cannot reach its window (0439).
    "automation_stopped",
    # A collector's own disk nearly full (0447).
    "collector_disk_low",
)
# How long a collector may go without checking in before it is announced.
#
# `dw-sync` beats every DW_SYNC_INTERVAL_SECONDS, default 10, and 0060 calls the
# board stale after one minute of silence. This is deliberately much longer than
# that: the dashboard badge is for somebody already looking at the screen, and it
# can flicker without costing anything. A Discord message cannot. Ten minutes is
# sixty missed beats — past any reboot, Windows update, or router blip, and still
# inside the hour it takes to care.
SYNC_SILENCE = timedelta(minutes=10)
# How late a schedule reminder may be and still be worth sending.
#
# CANNOT BE ZERO, which is the whole subtlety. This process wakes every
# DW_NOTIFY_INTERVAL_SECONDS, default 300, so a reminder due at 20:00 is
# discovered somewhere between 20:00 and 20:05 — by which time it is, strictly,
# late. A window of zero sends nothing, ever, and looks like a broken feature
# rather than a policy.
#
# Fifteen minutes lets ordinary polling lag through and stops nothing else. The
# case it deliberately drops is the machine having been off: coming back from a
# week away must not empty a week of missed reminders into the channel at once,
# announcing bear hunts that finished on Tuesday. That was the explicit choice —
# a missed reminder is discarded, not deferred.
REMINDER_GRACE = timedelta(minutes=15)
# The same question asked about DATA rather than about the process.
#
# This is the failure the capture runbook records and the heartbeat cannot see:
# the interface name was wrong, dumpcap collected nothing at all, and everything
# that reports health went on reporting health. `last_packet_at` is the only
# figure that moved — or rather, the only one that stopped.
#
# Two hours, not ten minutes. Game traffic is not a metronome; the client goes
# quiet when nothing is happening, and the routine only opens screens every so
# often. Under an hour this alerts on ordinary quiet. The failure it is for
# lasted overnight.
PACKET_SILENCE = timedelta(hours=2)
# How far back a newly switched-on notice event will reach.
#
# The outbox has no memory of the time before an event was enabled, so without a
# bound the first run posts every standing notice the alliance ever wrote. A week:
# long enough that switching it on announces what is actually current, short enough
# that it cannot dump a season of history into the channel.
NOTICE_BACKLOG = timedelta(days=7)
# The same bound for guides, and it is not a copy-paste.
#
# A guide outlives a notice — that is why they are separate tables — but this
# window is not about how long a guide stays useful. It is about what counts as
# NEWS the first time the event is switched on, and by that measure they are the
# same thing.
#
# Without it the first pass posts the twenty most recently published guides at
# once: `enqueue` dedupes against the outbox, and an outbox that has never seen
# them treats every one as new. That was not hypothetical — `dw-notify` was never
# registered as a scheduled task, so the outbox stayed empty while the board
# filled up, and the flood would have fired on whichever day the task was finally
# added. The notice side had this guard from the start; the guide side did not,
# because whoever wrote it assumed the worker had been running all along.
GUIDE_BACKLOG = timedelta(days=7)

# The season whose lanterns hide Large Treasure Spots (0316). `seasons` numbers
# them as the alliance does (0245: game stage + 1), and the Kitsune season that
# began 2026-11-09 is Season 4. The event is gated on it rather than on "any
# season" because `cat_group` 15 is this season's lucky_cats block — the next
# season reskins the same object and 15xx may mean something else entirely.
TREASURE_SEASON_ID = 4


def treasure_servers(entry: object) -> set[int] | None:
    """The servers a `treasure_spots` routing entry picked, or None for all.

    None for an entry with no `servers`, an empty list, or anything that is not
    a list of server ids: a malformed pick falls back to what the event did
    before picks existed, rather than to silence nobody would notice. A bool
    is not a server id, though Python counts it as an int.
    """
    if not isinstance(entry, dict):
        return None
    servers = entry.get("servers")
    if not isinstance(servers, list):
        return None
    picked = {s for s in servers if isinstance(s, int) and not isinstance(s, bool)}
    return picked or None


def targets(row: Row, fallback: str) -> list[str]:
    """Where one post announces: its own channels, or the settings default.

    0127 gave a post one channel and 0133 made it a list, for the same reason
    0127 gave: "the dashboard is down tonight" and "here is the war plan for
    Saturday" are both notices and belong in different rooms — and some belong in
    two of them at once.

    NULL IS NOT EMPTY. A null list means "wherever this kind of post normally
    goes", which is what almost every post wants, so it falls back to the
    settings channel. The column has no empty state — 0133's trigger folds an
    empty array back to null — but the fallback is written to survive one
    arriving anyway, because a post that silently announces nowhere is the kind
    of bug nobody reports.

    DE-DUPLICATED, because the same name twice is the same room twice, and two
    identical messages in a channel is exactly what the outbox exists to
    prevent. 0133's trigger already does this on the way in; doing it again here
    costs nothing and means a row written before that trigger existed cannot
    post twice.
    """
    named = row.get("channels")
    if not isinstance(named, list):
        return [fallback]
    chosen = [name for name in named if isinstance(name, str) and name]
    return list(dict.fromkeys(chosen)) if chosen else [fallback]


@dataclass(frozen=True)
class NotifyConfig:
    supabase_url: str
    secret_key: str
    # Optional. Only used to add a "read it on the dashboard" link to a
    # published guide, whose body may have been clamped to Discord's limit.
    # Absent means the line is left out rather than pointing nowhere.
    dashboard_url: str | None = None


@dataclass
class NotifyStats:
    enqueued: int = 0
    delivered: int = 0
    failed: int = 0
    #: Sources that raised on this pass and were skipped. Non-zero is a fault
    #: even when nothing else moved, which is why `__main__` logs on it.
    broken: int = 0


class NotifyWorker:
    def __init__(self, config: NotifyConfig) -> None:
        self.config = config
        self.dashboard_url = config.dashboard_url
        # Per-alliance routing (0199), refreshed once per pass by
        # `load_alliance_routing`. Until it has loaded, only rows that name no
        # alliance are routed — never a guess about whose room a row belongs in.
        self._routing_loaded = False
        self._primary: str | None = None
        self._alliance_routing: dict[str, dict[str, Row]] = {}
        self.rest = f"{config.supabase_url.rstrip('/')}/rest/v1"
        self.client = httpx.Client(
            timeout=30.0,
            headers={
                "apikey": config.secret_key,
                "Authorization": f"Bearer {config.secret_key}",
                "Content-Type": "application/json",
            },
        )

    # ------------------------------------------------------------------ reading

    def _queued(self, key: str) -> bool:
        """Whether the outbox already holds a row under this key, delivered or not."""
        return bool(
            self._get(
                "notification_outbox?select=idempotency_key"
                f"&idempotency_key=eq.{filter_value(key)}&limit=1"
            )
        )

    def _get(self, path: str) -> list[Row]:
        response = self.client.get(f"{self.rest}/{path}")
        response.raise_for_status()
        # Narrowed rather than returned straight: `json()` is Any, and letting
        # that escape means every caller below type-checks against nothing.
        payload = response.json()
        return payload if isinstance(payload, list) else []

    def routing(self) -> dict[str, Row]:
        """Which events are on, and which channel each goes to.

        From `app_settings`, which is world-readable and holds no URL. Absent or
        malformed is treated as "nothing enabled" rather than a crash: a missing
        settings row should not stop the collector.
        """
        rows = self._get("app_settings?key=eq.discord_notifications&select=value")
        value = rows[0]["value"] if rows else {}
        return value if isinstance(value, dict) else {}

    def channels(self) -> dict[str, str]:
        """Enabled channel name → webhook URL."""
        rows = self._get("notification_channels?enabled=is.true&select=channel,webhook_url")
        return {row["channel"]: row["webhook_url"] for row in rows}

    def load_alliance_routing(self) -> None:
        """Which alliance is primary, and every other own alliance's routing.

        0199 made Discord routing per alliance. The primary's is still the
        `app_settings` blob `routing()` reads; any other alliance's is its own row
        in `alliance_settings`, and it is NOT inherited — an alliance with no
        routing of its own sends nothing, rather than into the primary's rooms.
        """
        pin = self._get("app_settings?key=eq.own_alliance&select=value")
        self._primary = first_pinned(pin[0].get("value") if pin else None)
        per: dict[str, dict[str, Row]] = {}
        for row in self._get(
            "alliance_settings?key=eq.discord_notifications&select=alliance_id,value"
        ):
            alliance_id, value = row.get("alliance_id"), row.get("value")
            if isinstance(alliance_id, str) and isinstance(value, dict):
                per[alliance_id] = value
        self._alliance_routing = per
        self._routing_loaded = True

    def _routing_for(self, routing: dict[str, Row], alliance_id: object) -> dict[str, Row]:
        """The routing that applies to a row of `alliance_id`.

        The primary's (`routing`) for the primary, for a row naming no alliance,
        and for an install with nothing pinned. Anybody else's own, or nothing.
        Before the per-alliance routing has loaded, a row that names an alliance
        is not routed at all: a skipped pass costs one pass, a guess costs a
        message in the other alliance's Discord.
        """
        if alliance_id is None:
            return routing
        if not self._routing_loaded:
            return {}
        if self._primary is None or alliance_id == self._primary:
            return routing
        return self._alliance_routing.get(str(alliance_id), {})

    def _target_for(self, routing: dict[str, Row], event: str, alliance_id: object) -> str | None:
        return self._target(self._routing_for(routing, alliance_id), event)

    def _anyone_wants(self, routing: dict[str, Row], event: str) -> bool:
        """Whether any alliance has `event` on — the cheap check before a fetch."""
        if self._target(routing, event) is not None:
            return True
        return any(self._target(r, event) is not None for r in self._alliance_routing.values())

    def _target(self, routing: dict[str, Row], event: str) -> str | None:
        """The channel an event should go to, or None when it is switched off."""
        entry = routing.get(event) or {}
        if not entry.get("enabled"):
            return None
        channel = entry.get("channel")
        return channel if isinstance(channel, str) and channel else None

    # ---------------------------------------------------------------- enqueuing

    def enqueue(self, messages: list[Message]) -> int:
        """Insert, ignoring anything already announced.

        `resolution=ignore-duplicates` against the unique idempotency key, so this
        is the dedupe — not a select-then-insert, which two collectors running at
        once would both pass before either wrote.
        """
        if not messages:
            return 0
        payload: list[dict[str, object]] = [
            {
                "channel": message.channel,
                "event": message.event,
                "idempotency_key": message.idempotency_key,
                "title": message.title,
                "body": message.body,
                # 0083. Carried on the row because `guide_message` has already taken
                # the image lines OUT of the body — the URL is known here and would
                # otherwise be gone by the time anything posted it.
                "image_url": message.image_url,
                # 0410: what this message's template may use.
                "vars": message.vars,
            }
            for message in messages
        ]
        response = self._insert_outbox(payload)
        if response.status_code == 400 and "vars" in response.text:
            # A database without 0410 yet: the wording is the sender's own
            # until it has, so the rows go without their values.
            response = self._insert_outbox(
                [{key: value for key, value in row.items() if key != "vars"} for row in payload]
            )
        response.raise_for_status()
        written = response.json()
        return len(written) if isinstance(written, list) else 0

    def _insert_outbox(self, rows: list[dict[str, object]]) -> httpx.Response:
        return self.client.post(
            f"{self.rest}/notification_outbox?on_conflict=idempotency_key",
            json=rows,
            headers={"Prefer": "resolution=ignore-duplicates,return=representation"},
        )

    def rank_period_candidates(self, routing: dict[str, Row]) -> list[Message]:
        """Each own alliance's newest FINISHED period, if not yet announced.

        PER ALLIANCE since 0196/0199: each alliance builds its own periods and
        has its own Discord, so the newest period is asked for per alliance and
        announced by that alliance's routing. Reads `rank_period_snapshots`
        rather than `rank_period_latest`, because the version is the thing being
        keyed on and the view hides all but the newest.

        FINISHED, not merely built (2026-12-02). Rank Rebuild opens on the
        period in progress, so the newest built period is usually one graded
        before its weekly readings exist — and the key is per period and
        version, so announcing it early meant the settled answer was never
        posted at all. The period's own recorded end decides, as it does for
        `rank_period_movement` and the manual Send button (0355).
        """
        if not self._anyone_wants(routing, "rank_period"):
            return []
        own = [
            row["alliance_id"]
            for row in self._get("alliances?is_own=is.true&select=alliance_id")
            if isinstance(row.get("alliance_id"), str)
        ]
        messages: list[Message] = []
        for alliance_id in own:
            channel = self._target_for(routing, "rank_period", alliance_id)
            if channel is None:
                continue
            mine = f"&alliance_id=eq.{alliance_id}"
            ended = filter_value(datetime.now(UTC).isoformat())
            newest = self._get(
                "rank_period_snapshots?select=period_start,period_end,scoring_version"
                f"{mine}&period_end=lte.{ended}"
                "&order=period_start.desc,scoring_version.desc&limit=1"
            )
            if not newest:
                continue
            period_start = newest[0]["period_start"]
            version = newest[0]["scoring_version"]
            alliance_key = None if alliance_id == self._primary else alliance_id
            # A period posts once (0409). Send to Discord now writes this same
            # key, but before 0409 it wrote its own `v` form, so a period sent
            # by hand then would otherwise post again here.
            if self._queued(hand_sent_rank_period_key(period_start, version, alliance_key)):
                continue
            # The period's own end (0316): a hand-set period can be one to four
            # weeks, and the snapshot records which. Rows older than the column
            # are fortnights, which is what the old arithmetic assumed.
            period_end = newest[0].get("period_end") or _add_days(period_start, PERIOD_DAYS)
            rows = self._get(
                "rank_period_snapshots?select=player_id,name,tier,tier_reason"
                f"{mine}&period_start=eq.{filter_value(period_start)}"
                f"&scoring_version=eq.{version}&limit=500"
            )
            # The previous period at ITS newest version, which is what the
            # dashboard compares against too — asked of this alliance's rows.
            earlier = self._get(
                "rank_period_snapshots?select=player_id,name,tier,period_start,scoring_version"
                f"{mine}&period_start=lt.{filter_value(period_start)}"
                "&order=period_start.desc,scoring_version.desc&limit=500"
            )
            previous_rows = [
                row
                for row in earlier
                if earlier
                and row["period_start"] == earlier[0]["period_start"]
                and row["scoring_version"] == earlier[0]["scoring_version"]
            ]
            messages.append(
                rank_period_message(
                    channel=channel,
                    period_start=period_start,
                    period_end=period_end,
                    scoring_version=version,
                    rows=rows,
                    previous=previous_rows,
                    alliance_key=alliance_key,
                )
            )
        return messages

    def departure_candidates(self, routing: dict[str, Row]) -> list[Message]:
        """Departures from OUR alliance that a complete capture confirms.

        THREE FILTERS, and the first version had none of them. It enqueued 45
        messages and posted 20, almost all about members who had not left.

        1. OUR ALLIANCE ONLY. `alliance_departures` spans every alliance it has
           ever seen a roster for, and for a stranger's alliance that roster is a
           one-row capture from browsing the cross-server board. One row means
           everybody else is "absent"; a null `member_count` means the view calls
           that capture complete. That produced most of the 45.

        2. CONFIRMED ONLY. 0067's own comment says an unscrolled capture looks
           exactly like a departure "and must not be reported as one". Posting it
           with a warning attached is still reporting it.

        3. SETTLED ONLY. While a roster sweep is running, each scroll page lands
           as its own batch — 69, 88, 96, 85 rows seconds apart — so "the newest
           batch" is whatever page arrived last and half the alliance is missing
           from it. A real departure's last sighting is hours or days old; a blip
           from live capture is minutes old. So the last sighting has to be older
           than SETTLE before it counts.

        Every surviving row goes in every pass — the outbox decides which are new.
        Filtering on a remembered high-water mark would need state this process
        does not have, and would go wrong exactly once, silently.
        """
        if not self._anyone_wants(routing, "departures"):
            return []
        # THE COLUMN NAMES ARE 0067's, not invented ones. It asked for `name`,
        # `power` and `snapshot_complete` at first — the view calls them
        # `last_known_name`, `last_power` and `confirmed`, and PostgREST answers
        # 400 for a column that does not exist. `44_discord_notifications_test`
        # now asserts this exact list against the view, so the next rename fails
        # in CI rather than on the first live run.
        alliances = {
            row["alliance_id"]: row["current_name"]
            for row in self._get("alliances?is_own=is.true&select=alliance_id,current_name")
        }
        if not alliances:
            return []

        settled_before = filter_value((datetime.now(tz=UTC) - SETTLE).isoformat())
        ours = ",".join(alliances)
        rows = self._get(
            "alliance_departures?select=alliance_id,game_uid,last_known_name,last_power,"
            "last_seen_in_alliance_at,confirmed"
            f"&alliance_id=in.({ours})"
            "&confirmed=is.true"
            f"&last_seen_in_alliance_at=lt.{settled_before}"
            "&limit=200"
        )
        return [
            departure_message(
                channel=channel,
                alliance_name=alliances.get(row["alliance_id"]),
                alliance_id=row["alliance_id"],
                game_uid=row["game_uid"],
                last_known_name=row["last_known_name"],
                last_power=row["last_power"],
                last_seen_in_alliance_at=row["last_seen_in_alliance_at"],
                confirmed=row["confirmed"],
            )
            for row in rows
            # Each alliance's departures go by that alliance's routing (0199).
            if (channel := self._target_for(routing, "departures", row["alliance_id"]))
        ]

    def guide_candidates(self, routing: dict[str, Row]) -> list[Message]:
        """Guides that have been published and not yet announced.

        No completeness or settling problem here, unlike departures: publishing is
        a deliberate act by a person, not something inferred from a capture that
        might have stopped early. The outbox alone decides which are new.

        `guides` is member-gated by an RLS POLICY, which the service key bypasses —
        so unlike 0077's four views, this needed no migration. The difference is
        worth remembering: a role check in a view's WHERE clause stops the
        collector, a policy on a table does not.

        AND RECENT, for the reason `notice_candidates` already carried and this
        did not: the outbox has no memory of the time before the event was
        switched on, so an unbounded query announces the whole board on the first
        pass. See `GUIDE_BACKLOG`.
        """
        if not self._anyone_wants(routing, "guides"):
            return []
        cutoff = filter_value((datetime.now(UTC) - GUIDE_BACKLOG).isoformat())
        rows = self._get(
            "guides?select=guide_id,title,body,category,published_at,channels,alliance_id"
            # A draft is not a guide yet. Its own filter rather than left to the
            # window below — `gte` excludes nulls as a side effect, and the rule
            # that drafts stay private should not rest on a side effect of a
            # constant somebody may want to tune.
            "&published_at=not.is.null"
            f"&published_at=gte.{cutoff}"
            "&order=published_at.desc&limit=20"
        )
        return [
            guide_message(
                channel=target,
                guide_id=row["guide_id"],
                title=row["title"],
                body=row["body"],
                category=row["category"],
                published_at=row["published_at"],
                dashboard_url=self.dashboard_url,
            )
            for row in rows
            # The guide's alliance decides whether it is announced at all and
            # where by default (0199); its own `channels` are already that
            # alliance's (0199's trigger refuses anybody else's).
            if (fallback := self._target_for(routing, "guides", row.get("alliance_id")))
            for target in targets(row, fallback)
        ]

    def _treasure_season_is_on(self, now: datetime) -> bool:
        """Whether the current season is the one whose lanterns hide treasure.

        The current season is the latest whose start has passed (0242), and it
        has to be `TREASURE_SEASON_ID` with its end not yet reached. Off-season
        the event sends nothing however it is switched, and nothing is fetched:
        the cheap check comes first.
        """
        rows = self._get(
            "seasons?select=season_id,starts_at,ends_at"
            f"&starts_at=lte.{filter_value(now.isoformat())}"
            "&order=starts_at.desc&limit=1"
        )
        if not rows or rows[0].get("season_id") != TREASURE_SEASON_ID:
            return False
        ends_at = rows[0].get("ends_at")
        return not (isinstance(ends_at, str) and datetime.fromisoformat(ends_at) <= now)

    def treasure_candidates(
        self, routing: dict[str, Row], now: datetime | None = None
    ) -> list[Message]:
        """Every server's standing Large Treasure Spots, around a Miasma Burst.

        Once before each burst and once after (`treasure_window`). Inside a
        window a server waits until its sweep has finished, so the one message
        is not half a list. The one after a burst goes out even when it reads
        like the last: those are new lanterns, and the slot in the key is what
        keeps it to one.

        News is a new spot, a changed state or a changed explorer count, judged
        against the last list that room was sent (`has_new_spots`). The time
        left moving, or a spot closing, posts nothing. The last list is read
        from the outbox rather than remembered, so a restart and the second PC
        agree on it.

        PER ALLIANCE ROOM, like everything since 0199: the primary's routing and
        each other alliance's own decide where it goes; the spots themselves
        belong to nobody, so every room that wants them gets the same list —
        of the servers that room asked for. See `_treasure_rooms`.
        """
        if not self._anyone_wants(routing, "treasure_spots"):
            return []
        now = now or datetime.now(UTC)
        window = treasure_window(now)
        if window is None or not self._treasure_season_is_on(now):
            return []
        rooms = self._treasure_rooms(routing)
        rows = self._get(
            "season_sites_live?select=site_uuid,server_id,game_x,game_y,status,expires_at,"
            "revealed_at,limit_seconds,participant_count,seen_at"
            f"&cat_group=eq.{LARGE_TREASURE_GROUP}"
            "&order=server_id,expires_at"
        )
        by_server: dict[int, list[Row]] = {}
        for row in rows:
            server_id = row.get("server_id")
            if isinstance(server_id, int):
                by_server.setdefault(server_id, []).append(row)
        ready = {
            server_id: sites
            for server_id, sites in sorted(by_server.items())
            if window.is_ready([datetime.fromisoformat(r["seen_at"]) for r in sites], now)
        }
        messages: list[Message] = []
        for channel, wanted in rooms.items():
            for server_id, sites in ready.items():
                if wanted is not None and server_id not in wanted:
                    continue
                message = treasure_message(
                    channel=channel, server_id=server_id, sites=sites, now=now, slot=window.slot
                )
                if message is None:
                    continue
                if window.is_after:
                    messages.append(message)
                    continue
                last = self._last_treasure_spots(channel, server_id, now)
                if last is None or has_new_spots((message.vars or {})["spots"], last):
                    messages.append(message)
        return messages

    def _last_treasure_spots(self, channel: str, server_id: int, now: datetime) -> str | None:
        """The spot lines this room was last sent for one server, or None.

        A day back is enough: `season_sites_live` holds nothing seen earlier.
        """
        since = (now - timedelta(days=1)).isoformat()
        rows = self._get(
            # `*`, not `vars` by name: a database without 0410 would answer 400.
            "notification_outbox?select=*&event=eq.treasure_spots"
            f"&channel=eq.{filter_value(channel)}"
            f"&idempotency_key=like.{filter_value(f'treasure:{server_id}:')}*"
            f"&created_at=gte.{filter_value(since)}"
            "&order=notification_id.desc&limit=1"
        )
        if not rows:
            return None
        said = rows[0].get("vars")
        spots = said.get("spots") if isinstance(said, dict) else None
        return spots if isinstance(spots, str) else str(rows[0].get("body") or "")

    def _treasure_rooms(self, routing: dict[str, Row]) -> dict[str, set[int] | None]:
        """Each room that wants treasure spots, and which servers' lists it wants.

        The routing entry's `servers` is the room's pick (2026-12-12). ABSENT OR
        EMPTY MEANS EVERY SERVER — what the event did before there was a pick,
        so a room saved before then keeps getting what it got. None stands for
        "every server" below.

        A channel named by two routings gets the union of their picks, and
        "every server" wins outright: it is one room, and a narrower pick from
        one alliance must not take away what the other asked to see there.
        """
        rooms: dict[str, set[int] | None] = {}
        for entry_routing in [routing, *self._alliance_routing.values()]:
            channel = self._target(entry_routing, "treasure_spots")
            if channel is None:
                continue
            picked = treasure_servers(entry_routing.get("treasure_spots"))
            if channel in rooms:
                current = rooms[channel]
                rooms[channel] = None if current is None or picked is None else current | picked
            else:
                rooms[channel] = picked
        return rooms

    def notice_candidates(self, routing: dict[str, Row]) -> list[Message]:
        """Notices that are live and not yet announced.

        PUBLISHED, first of all. 0108 gave notices the drafts guides have had since
        0078, and a draft is somebody thinking aloud — the whole point of the feature
        is that saving it does not tell 94 people. The filter is in the QUERY rather
        than in a policy because the collector holds the service key and the service
        key bypasses RLS; on this path the `not.is.null` below is the only gate there
        is.

        LIVE, not merely written. A notice whose `starts_at` is next Saturday is
        deliberately not current yet, and announcing it today would have the channel
        disagreeing with the dashboard about when something happens. Expired ones are
        skipped for the same reason in reverse.

        AND RECENT, which is the part that needed thought. The outbox has no memory
        of the time before this event was switched on, so without a window the first
        run after an admin enables it posts every standing notice the alliance has
        ever had. `NOTICE_BACKLOG` bounds it: a notice that went live a month ago is
        not news, and the dashboard is where it still lives.

        No settling delay, unlike departures. A notice is a deliberate act by a
        person; there is nothing to confirm.
        """
        if not self._anyone_wants(routing, "notices"):
            return []
        now = datetime.now(UTC)
        current = filter_value(now.isoformat())
        cutoff = (now - NOTICE_BACKLOG).isoformat()
        rows = self._get(
            "announcements?select=announcement_id,title,body,starts_at,ends_at,published_at,channels,alliance_id"
            # A draft is not news.
            "&published_at=not.is.null"
            # Live: started, or with no start at all; and not yet finished.
            f"&or=(starts_at.is.null,starts_at.lte.{current})"
            f"&or=(ends_at.is.null,ends_at.gte.{current})"
            # By publication rather than by writing: the twenty most recently
            # announced are the twenty this is deciding about, and since 0108
            # those are not the same twenty as the most recently created.
            "&order=published_at.desc&limit=20"
        )
        out: list[Message] = []
        for row in rows:
            # When it became news: published AND started, so whichever of the two
            # happened last. A notice drafted a fortnight ago and published this
            # morning is news this morning — before 0108 it read as a fortnight
            # old and the backlog window below would have dropped it. One
            # published in advance for Saturday is news on Saturday.
            #
            # Applied HERE rather than in the query because PostgREST cannot
            # express "the later of two columns, either of which may be null" —
            # and doing it once in Python beats two filters that can disagree.
            # ISO strings compare correctly: PostgREST returns every timestamptz
            # in the same UTC shape.
            live_at = max(
                (value for value in (row.get("starts_at"), row.get("published_at")) if value),
                default=None,
            )
            if live_at is None or live_at < cutoff:
                continue
            # The notice's alliance decides whether it is announced and where by
            # default (0199); its own `channels` are already that alliance's.
            channel = self._target_for(routing, "notices", row.get("alliance_id"))
            if channel is None:
                continue
            out.extend(
                notice_message(
                    channel=target,
                    announcement_id=row["announcement_id"],
                    title=row["title"],
                    body=row["body"] or "",
                    live_at=live_at,
                    dashboard_url=self.dashboard_url,
                )
                for target in targets(row, channel)
            )
        return out

    def claim_candidates(self, routing: dict[str, Row]) -> list[Message]:
        """Player links waiting on an admin's decision.

        NO BACKLOG WINDOW, unlike guides and notices, and the difference is not an
        oversight. Those two ask "is this news?", and a fortnight-old notice is
        not. A claim asks "is this still waiting?" — and one that has been waiting
        a fortnight is the most overdue thing on the list, not the least. The
        `status=eq.pending` filter is the window: deciding it removes it.

        `app_users` is fetched separately rather than embedded. `player_claims`
        points at `auth.users`, not at `app_users`, so there is no foreign key for
        PostgREST to embed across and asking for one answers 400. `players` IS a
        real reference and embeds normally.
        """
        channel = self._target(routing, "player_claim")
        if channel is None:
            return []
        rows = self._get(
            "player_claims?select=user_id,player_id,created_at,note,"
            "players(current_name,game_uid)"
            "&status=eq.pending&order=created_at&limit=20"
        )
        if not rows:
            return []
        ids = ",".join(row["user_id"] for row in rows)
        names = {
            row["user_id"]: row["display_name"]
            for row in self._get(f"app_users?select=user_id,display_name&user_id=in.({ids})")
        }
        out: list[Message] = []
        for row in rows:
            player = row.get("players") or {}
            out.append(
                claim_message(
                    channel=channel,
                    user_id=row["user_id"],
                    display_name=names.get(row["user_id"]),
                    player_name=player.get("current_name"),
                    game_uid=player.get("game_uid"),
                    created_at=row["created_at"],
                    note=row.get("note"),
                    dashboard_url=self.dashboard_url,
                )
            )
        return out

    def reminder_candidates(self, routing: dict[str, Row]) -> list[Message]:
        """Calendar reminders whose moment has just arrived.

        A WINDOW, not "everything overdue". Every other event here asks the
        database for all the rows that qualify and lets the outbox decide which
        are new; that works because their facts stay true. A reminder's does not.
        Asked without a lower bound, the first pass after the machine comes back
        from a week off would announce every reminder that fell in that week.

        The channel is the CATEGORY's, and the routing entry's channel is only
        the fallback. The user keeps one webhook per board in Discord, so the
        choice belongs to the kind of entry rather than to whoever typed it —
        and an entry whose category has no channel deliberately says nothing.
        """
        default = self._target(routing, "schedule_reminder")
        if default is None:
            return []
        now = datetime.now(tz=UTC)
        rows = self._get(
            "schedule_reminders_due?select=reminder_id,title,starts_at,minutes_before,"
            "category_label,channel"
            f"&fire_at=lte.{filter_value(now.isoformat())}"
            f"&fire_at=gte.{filter_value((now - REMINDER_GRACE).isoformat())}"
            "&order=fire_at&limit=50"
        )
        return [
            reminder_message(
                channel=row.get("channel") or default,
                reminder_id=row["reminder_id"],
                title=row["title"],
                starts_at=row["starts_at"],
                minutes_before=row["minutes_before"],
                category_label=row.get("category_label"),
            )
            for row in rows
        ]

    def signup_candidates(self, routing: dict[str, Row]) -> list[Message]:
        """Accounts that signed in and never got a role.

        Reads 0123's view rather than `app_users`, because the row this is looking
        for does not exist there — `redeem_join_code` is what creates an
        `app_users` row, so somebody who never redeemed a code is absent from the
        table rather than present with `role = 'viewer'`. A filter on that role
        finds nobody, always, and looks like it worked.

        Keyed on the uid ALONE, with no timestamp. Signing out and back in should
        not re-announce the same stranger, and neither should anything else that
        touches the row: there is one decision to make about this person, so there
        is one message. Once they redeem a code they leave the view for good.
        """
        channel = self._target(routing, "new_signup")
        if channel is None:
            return []
        rows = self._get(
            "pending_access?select=user_id,created_at,last_sign_in_at&order=created_at&limit=20"
        )
        return [
            waiting_message(
                channel=channel,
                user_id=row["user_id"],
                created_at=row["created_at"],
                last_sign_in_at=row.get("last_sign_in_at"),
                dashboard_url=self.dashboard_url,
            )
            for row in rows
        ]

    def sync_stall_candidates(self, routing: dict[str, Row]) -> list[Message]:
        """The collector stopped checking in at all."""
        return self._silence_candidates(
            routing,
            event="sync_stalled",
            column="last_heartbeat_at",
            threshold=SYNC_SILENCE,
            what="has stopped checking in.",
            consequence="Nothing is being collected or synced until it comes back.",
        )

    def data_stall_candidates(self, routing: dict[str, Row]) -> list[Message]:
        """The collector is checking in but no longer seeing packets."""
        return self._silence_candidates(
            routing,
            event="data_stalled",
            column="last_packet_at",
            threshold=PACKET_SILENCE,
            what="is running, but has not seen a packet in a long time.",
            consequence=(
                "The dashboard will keep showing the last figures it received, "
                "so this does not look like a fault from the board."
            ),
        )

    def phone_relay_candidates(self, routing: dict[str, Row]) -> list[Message]:
        """A game server has an address the phone's tunnel does not carry."""
        channel = self._target(routing, PHONE_RELAY)
        return [] if channel is None else moved_messages(channel)

    def _silence_candidates(
        self,
        routing: dict[str, Row],
        *,
        event: str,
        column: str,
        threshold: timedelta,
        what: str,
        consequence: str,
    ) -> list[Message]:
        """One alarm per outage, one all-clear per alarm.

        THE TWO SILENCES ARE THE SAME SHAPE and differ only in which column stopped
        moving, so they share this. Keeping them as two events rather than one is
        about what the reader can do: a dead process needs the machine restarting,
        a live process seeing nothing needs the capture interface checked. Told as
        one event, the second reads as the first and gets the wrong fix.

        A collector whose column is NULL is skipped rather than announced. Null
        means it has never reported — a row registered by a `dw-sync` that has not
        finished starting, or one left behind by a machine that was retired. That
        is a configuration state, and an alarm that fires forever about it trains
        the reader to ignore the channel.
        """
        channel = self._target(routing, event)
        if channel is None:
            return []
        now = datetime.now(tz=UTC)
        out: list[Message] = []
        for row in self._get(
            "collectors?select=collector_id,name,last_heartbeat_at,last_packet_at"
        ):
            since = row.get(column)
            if not since:
                continue
            collector_id = row["collector_id"]
            name = row.get("name") or collector_id[:8]
            if now - datetime.fromisoformat(since) > threshold:
                out.append(
                    silence_message(
                        channel=channel,
                        event=event,
                        collector_name=name,
                        collector_id=collector_id,
                        since=since,
                        what=what,
                        consequence=consequence,
                    )
                )
                continue
            # Healthy now. If it was ever announced as silent, close that episode.
            # Re-enqueued on every pass and swallowed by the unique key after the
            # first — the same bargain `departure_candidates` makes, and for the
            # same reason: remembering here would need state this process does not
            # have, and would go wrong exactly once, silently.
            opened = self._last_silence_since(event, collector_id)
            if opened is not None:
                out.append(
                    resumed_message(
                        channel=channel,
                        event=event,
                        collector_name=name,
                        collector_id=collector_id,
                        since=opened,
                    )
                )
        return out

    def _last_silence_since(self, event: str, collector_id: str) -> str | None:
        """The `since` of the most recent alarm for this collector, if any.

        Read back out of the key rather than kept in a column: the key is already
        the episode's identity, and a second place to store it is a second place
        for the two to disagree.

        The prefix is escaped but the trailing `*` is not — that is the wildcard,
        and encoding it would search for a literal asterisk. Nothing else can match
        it: an all-clear's key reads `{event}:resumed:…`, so it never begins with
        `{event}:{uuid}:`.
        """
        prefix = f"{event}:{collector_id}:"
        rows = self._get(
            "notification_outbox?select=idempotency_key"
            f"&idempotency_key=like.{filter_value(prefix)}*"
            "&order=notification_id.desc&limit=1"
        )
        if not rows:
            return None
        return str(rows[0]["idempotency_key"])[len(prefix) :]

    # --------------------------------------------------------------- delivering

    def pending(self) -> list[Row]:
        """The next rows to post, each with the payload the database dressed.

        `discord_payload` is a computed column (0410): the row's wording,
        mentions, colour and name under its alliance's message settings, by
        the same function the database's own cron posts with. A database
        without 0410 answers 400 to it, and the rows come back without; they
        are then posted as `discord_payload` here always posted them.

        English first: a channel per language makes one message up to nine
        rows (0468), and the next English one must not wait behind copies.
        A database without that column answers 400 too.
        """
        owned = ",".join(DATABASE_OWNED)
        query = (
            "notification_outbox?delivered_at=is.null"
            f"&attempts=lt.{MAX_ATTEMPTS}&event=not.in.({owned})"
            "&limit=100"
        )
        for rest in (
            "&order=language.asc.nullsfirst,created_at&select=*,discord_payload",
            "&order=created_at&select=*,discord_payload",
        ):
            try:
                return self._get(f"{query}{rest}")
            except httpx.HTTPStatusError as error:
                if error.response.status_code != 400:
                    raise
        return self._get(f"{query}&order=created_at&select=*")

    def deliver(self, row: Row, channels: dict[str, str]) -> bool | None:
        """Post one row. Whether it left, or None when another machine has it."""
        url = channels.get(row["channel"])
        if url is None:
            # Not an attempt: the channel being off or absent is a configuration
            # state, not a failed send, and counting it would burn the retry
            # budget while an admin is still setting things up.
            return False

        message = Message(
            channel=row["channel"],
            event=row["event"],
            idempotency_key=row["idempotency_key"],
            title=row["title"],
            body=row["body"],
            image_url=row.get("image_url"),
        )
        # THE PICTURE IS UPLOADED, NOT LINKED (0083). The bucket is private, so a URL
        # in the embed would be unfetchable by Discord and a signed one would expire
        # in the channel. Downloading it here with the service key and posting the
        # bytes leaves nothing of ours readable by URL.
        picture = self._fetch_picture(message.image_url)
        if message.image_url is not None and picture is None:
            # The download failed, so the attachment will not be there. Take the
            # image off the MESSAGE rather than posting an embed that points at an
            # attachment nobody sent — that renders as a picture-shaped blank. The
            # words are worth more than the picture, so the post still goes.
            message = replace(message, image_url=None)
        dressed = row.get("discord_payload")
        payload = (
            finish_dressed_payload(dressed, message.image_url)
            if isinstance(dressed, dict)
            else discord_payload(message)
        )
        if not self._claim(row):
            return None
        try:
            if picture is None:
                response = httpx.post(url, json=payload, timeout=30.0)
            else:
                # multipart: `payload_json` carries what would have been the JSON
                # body, and the file rides beside it under the name the embed's
                # `attachment://` refers to.
                response = httpx.post(
                    url,
                    data={"payload_json": json.dumps(payload)},
                    files={"files[0]": (picture[0], picture[1], picture[2])},
                    timeout=60.0,
                )
            response.raise_for_status()
        except httpx.HTTPError as error:
            self._mark(row, error=str(error)[:400])
            self._touch_channel(row["channel"], error=str(error)[:400])
            return False
        self._mark(row, error=None)
        self._touch_channel(row["channel"], error=None)
        return True

    def _fetch_picture(self, image_url: str | None) -> tuple[str, bytes, str] | None:
        """The bytes of one post image, as (filename, bytes, content type).

        Read with the SERVICE KEY, which is why this is the collector's job and not
        the dashboard's: the bucket is private (0083) and only a server-side caller
        has a credential that bypasses the need for a session.
        `/object/<bucket>/<path>` rather than `/object/public/...` — the public
        endpoint is exactly what 0083 turned off.

        RETURNS NONE ON ANY FAILURE, and the caller then posts without the picture.
        A missing image must not lose the announcement: the words are the message and
        the picture is decoration, so a 404 on one object cannot be allowed to burn
        the row's retry budget on text that was ready to send.
        """
        if image_url is None:
            return None
        marker = "/object/public/post-images/"
        if marker not in image_url:
            log.warning("notify.picture.unrecognised", url=image_url[:200])
            return None
        path = image_url.split(marker, 1)[1]
        try:
            response = self.client.get(
                f"{self.config.supabase_url.rstrip('/')}/storage/v1/object/post-images/{path}",
                # The client sets a JSON content type for PostgREST; asking for an
                # image with it is harmless, but the response is bytes and must not
                # be parsed as JSON anywhere below.
                headers={"Accept": "*/*"},
            )
            response.raise_for_status()
        except httpx.HTTPError as error:
            log.warning("notify.picture.failed", path=path, error=str(error)[:200])
            return None
        content_type = response.headers.get("content-type", "application/octet-stream")
        return attachment_name(image_url), response.content, content_type

    def _claim(self, row: Row) -> bool:
        """Take one row for this process. False when somebody else already has it.

        TWO PCS RUN THIS WORKER on the same outbox. The unique key makes them
        write one row, but both could read it as pending and both post it. So
        the row is marked delivered BEFORE the post, in one UPDATE that only
        matches while it is undelivered: Postgres lets one of them through.
        `_mark` clears it again when the post fails. The cost is that a process
        killed between the two loses that message rather than repeating it.
        """
        response = self.client.patch(
            f"{self.rest}/notification_outbox?notification_id=eq.{row['notification_id']}"
            "&delivered_at=is.null",
            json={"delivered_at": _now(), "attempts": row["attempts"] + 1},
            headers={"Prefer": "return=representation"},
        )
        response.raise_for_status()
        return bool(response.json())

    def _mark(self, row: Row, *, error: str | None) -> None:
        patch: dict[str, object] = {
            "attempts": row["attempts"] + 1,
            "last_error": error,
            # Undoes `_claim`, so a failed post is tried again.
            "delivered_at": None,
        }
        if error is None:
            # An ISO timestamp, not the string "now()" — PostgREST sends JSON
            # values as literals, so "now()" arrives as eight characters and the
            # PATCH fails on the column type.
            patch["delivered_at"] = _now()
        self.client.patch(
            f"{self.rest}/notification_outbox?notification_id=eq.{row['notification_id']}",
            json=patch,
        ).raise_for_status()

    def _touch_channel(self, channel: str, *, error: str | None) -> None:
        """What happened last, on the channel row, for the settings screen.

        Without it a channel that has never worked and one nobody has used look
        the same — which is the state an admin is in immediately after pasting a
        URL, and the one moment they most need to be told.
        """
        patch: dict[str, object] = {"last_error": error}
        if error is None:
            patch["last_delivered_at"] = _now()
        self.client.patch(
            # Escaped for the same reason as the timestamps: a channel name is
            # whatever an admin typed, and a space or an ampersand in it would
            # otherwise change which rows this PATCH matched.
            f"{self.rest}/notification_channels?channel=eq.{filter_value(channel)}",
            json=patch,
        ).raise_for_status()

    # --------------------------------------------------------------------- loop

    def sources(self) -> tuple[Callable[[dict[str, Row]], list[Message]], ...]:
        """Every event this process still composes.

        A METHOD RATHER THAN A LOCAL, since 0130 started moving events into the
        database: which side owns what is now a fact worth asserting in a test,
        and a tuple buried in the loop could only be checked by running it.

        ADDING AN EVENT IS THREE LINES, and this is one of them: a name in
        `EVENTS` in the settings screen so an admin can switch it on, a
        `*_candidates` method, and its entry here. Nothing else in the worker
        changes — enqueue, delivery, retries and the outbox are all
        event-agnostic already.

        Bound methods rather than method NAMES: a typo in a string is found at
        run time by an event quietly never sending, and a typo here does not
        compile.
        """
        return (
            self.rank_period_candidates,
            self.departure_candidates,
            self.guide_candidates,
            self.notice_candidates,
            # Large Treasure Spots on the map, while Season 4 runs (0316).
            self.treasure_candidates,
            # 0130 and 0131 moved four events into Postgres: the alarm about
            # the collector, the two that come from the website, and the
            # calendar reminders. None of them describes anything the collector
            # produced, so none of them had any business being unable to fire
            # when the collector is off. Their `*_candidates` methods stay, with
            # their tests, because `data_stalled` still runs here and shares
            # `_silence_candidates` with the one that left — and because the
            # composing rules are the specification the SQL was written from.
            self.data_stall_candidates,
            self.phone_relay_candidates,
        )

    def run_once(self) -> NotifyStats:
        """One pass: compose what is new, then post what is waiting.

        EVERY SOURCE IS ISOLATED, and that is the whole point of the try/except
        rather than a comprehension. This was one expression, so the first source
        to raise took the pass with it — enqueue for every OTHER event, and the
        delivery loop below, which does not depend on any source at all.

        It happened. 0133 renamed `guides.channel` to `channels`; the long-lived
        process was still asking for the old name, PostgREST answered 400, and
        `guide_candidates` raised on every pass. The visible failure was not
        "guides stopped announcing" but "the bot went silent" — notices, rank
        periods, departures and `data_stalled` all stopped too, for two days,
        because one query in one source named a column that had moved.

        A broken source is a bug to be fixed, not a state to tolerate, so it is
        COUNTED and logged with the name of the source that broke. What it must
        not do is take the other events down with it: the blast radius of a
        schema change should be the thing that changed.
        """
        stats = NotifyStats()
        routing = self.routing()
        try:
            self.load_alliance_routing()
        except Exception as error:
            # Counted like a broken source. Rows that name an alliance are then
            # not routed this pass (see `_routing_for`) — late, not misdirected.
            self._routing_loaded = False
            stats.broken += 1
            log.error("notify.alliance_routing_failed", error=str(error))
        messages: list[Message] = []
        for source in self.sources():
            try:
                messages.extend(source(routing))
            except Exception as error:
                # Named, because "a source failed" costs an hour of reading the
                # log to work out which one — and the answer is in the traceback
                # that is about to be discarded.
                stats.broken += 1
                log.error(
                    "notify.source_failed",
                    source=getattr(source, "__name__", repr(source)),
                    error=str(error),
                )
        stats.enqueued = self.enqueue(messages)

        # Outside the loop above on purpose. Delivery drains the outbox, which
        # holds rows written by earlier passes, so it has work to do even when
        # every source this pass failed.
        channels = self.channels()
        for row in self.pending():
            left = self.deliver(row, channels)
            if left:
                stats.delivered += 1
            elif left is False:
                stats.failed += 1
        return stats


def first_pinned(value: object) -> str | None:
    """The primary alliance from the `own_alliance` setting, in either shape
    (0192's `alliance_ids` list, or the single `alliance_id` before it)."""
    if not isinstance(value, dict):
        return None
    ids = value.get("alliance_ids")
    if isinstance(ids, list) and ids and isinstance(ids[0], str):
        return ids[0]
    single = value.get("alliance_id")
    return single if isinstance(single, str) else None


def filter_value(value: str) -> str:
    """Escape a value going into a PostgREST filter.

    `+` is the reason this exists. A timestamptz from PostgREST reads
    `2026-08-03T02:00:00+00:00`, and interpolated raw into a query string the `+`
    is decoded as a SPACE — so the server received `02:00:00 00:00` and answered
    400. Nothing about the failure pointed at the plus sign.

    `safe=''` so `:` is escaped too. PostgREST accepts either form, and encoding
    everything means no second character surprises this later.
    """
    return quote(value, safe="")


def _add_days(timestamp: str, days: int) -> str:
    """Period end from period start. Only the date part is ever shown."""
    parsed = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    return (parsed + timedelta(days=days)).isoformat()


def _now() -> str:
    return datetime.now(tz=UTC).isoformat()
