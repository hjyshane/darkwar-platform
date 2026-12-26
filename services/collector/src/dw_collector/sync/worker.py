"""Outbox → Supabase sync (§10.3).

At-least-once delivery; the cloud-side unique idempotency_key plus
`resolution=ignore-duplicates` upsert turns that into a logical
exactly-once effect (FR-COL-005). Entity UUIDs (collector, alliance,
player) are resolved against Supabase by natural key before snapshot rows
go up; parents sync before children.

Uses the secret key, which bypasses RLS — it must only ever live in the
collector's environment (NFR-001).
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

import httpx
import structlog

from dw_collector.storage.journal import Journal, OutboxItem

log = structlog.get_logger()

# Parents before children so FKs resolve on first sync; facts last since
# they point at snapshot rows.
_TABLE_ORDER = [
    "player_snapshots",
    "player_detail_snapshots",
    "player_component_power_snapshots",
    # The logged-in account's own inventory and levels (0205). One player ref.
    "account_state_snapshots",
    # The server's event calendar from the same login (0208). No refs.
    "event_schedule_snapshots",
    # The game's season calendar from the same login (0245). No refs.
    "game_season_snapshots",
    "player_season_force_snapshots",
    "world_city_snapshots",
    "season_building_snapshots",
    # Hero dispatch missions seen on the map, and Dark Syndicate trucks (0254).
    # Neither carries refs.
    "dispatch_mission_snapshots",
    "world_truck_snapshots",
    # The squad that escorts a listed truck: a player's 1-4 squad power (0317).
    # Carries a game uid, not a player ref, so it sits beside the trucks.
    "player_squad_power_snapshots",
    # Season sites: the floating lantern and what it reveals (0315). No refs.
    "season_site_snapshots",
    # Coverage: where the camera looked. It carries no player refs, so it
    # could sit anywhere in this order; it is named rather than left to fall
    # through because an unlisted table sorts last by accident rather than by
    # intent, and the next one added might not survive that.
    "world_viewport_snapshots",
    "alliance_snapshots",
    "alliance_season_score_snapshots",
    "alliance_member_snapshots",
    "arena_snapshots",
    "arena_entries",
    "alliance_contribution_snapshots",
    # Black Gold (0178). Battle rows resolve an alliance, score rows an
    # alliance and a player, signup rows a player.
    # When the alliance fights Black Gold, with the siege and Frankie (0249).
    "alliance_event_times",
    # What the migration screen offers per server, and the rules the client is
    # given at login (0250). Neither carries refs.
    "migration_config_snapshots",
    "migration_server_snapshots",
    "black_money_signup_snapshots",
    "black_money_battle_snapshots",
    "black_money_score_snapshots",
    # Furnace Fury member boards (0212): a player and an alliance each. The
    # history screen's boards land here too (0388).
    "furnace_fury_scores",
    # Furnace Fury battles, one row per side (0388): an alliance each.
    "furnace_fury_wars",
    # Capital Clash: the top-100 score board and the relocations (0287). A
    # player each.
    "capital_clash_scores",
    "player_relocations",
    # When a Capital Clash starts and ends: facts, no refs (0291).
    "capital_clash_times",
    # Whom each side of the Alliance Duel faces, one row per side, no refs (0423).
    "duel_matchups",
    # When each server fights the Oni King, no refs (0446).
    "oni_king_times",
    # Frankie damage board (0277): a player each.
    "boss_damage_scores",
    # One row per read of that board, no refs (0288).
    "boss_damage_reads",
    # Zombie Siege personal board (0383): a player each; one row per read of
    # it, no refs.
    "siege_scores",
    "siege_score_reads",
    # The siege's battle stream (0415): one row per wave per batch; one player
    # ref, the city's owner. The reinforcing marches carry uids, not refs.
    "siege_wave_sightings",
    # Packs and shop entries (0215). No refs.
    "shop_pack_snapshots",
    # Which packs a capture listed (0235). No refs.
    "shop_pack_catalogs",
    # Which packs the selling screens name, and what the passes pay (0337).
    # No refs.
    "shop_pack_offers",
    "shop_listing_snapshots",
    "battle_report_ingests",
    "activity_facts",
]


@dataclass(frozen=True)
class SyncConfig:
    supabase_url: str
    secret_key: str
    # One drain sends at most this many rows, grouped into one request per
    # target table. 100 was fine while the outbox tracked capture in real
    # time; it is the wrong shape for catching up. A backlog of 288,471 rows
    # at 100 per ~13.5s is eleven hours, and the cost per drain is dominated
    # by the round trips, not the row count — so the batch is the dial that
    # matters. Kept at 100 by default because that is what every existing
    # test and deployment assumes; `DW_SYNC_BATCH_SIZE` raises it.
    batch_size: int = 100
    max_attempts: int = 8
    base_backoff_seconds: float = 2.0
    max_backoff_seconds: float = 300.0


@dataclass
class DrainStats:
    sent: int = 0
    failed: int = 0
    tables: dict[str, int] = field(default_factory=dict)


# PostgreSQL's statement_timeout. On the hosted instance it is 8 s, and what
# trips it is the size of the request — a 1,000-row insert fires statement
# triggers over all of it — not anything wrong with the rows. 30,586 season
# building rows and 4,782 roster rows dead-lettered on it before this
# (2026-10-04). A timed-out statement rolls back whole, and every upsert here
# is idempotent, so the halves are simply sent again.
STATEMENT_TIMEOUT = "57014"
# Below this a timeout is not about size any more; fail it like any error.
MIN_SPLIT_ROWS = 10


# Read is above the 8 s statement_timeout plus the gateway, so a database that
# is merely slow answers 57014 (which splits) before the client gives up. A
# ReadTimeout past this means the answer is not coming and is split too.
REQUEST_TIMEOUT = httpx.Timeout(connect=10.0, read=30.0, write=30.0, pool=10.0)

# The request never got an answer: nothing was said about the rows, so these
# do not count against max_attempts. A ReadTimeout is NOT here - the server
# may be rejecting the size. HTTP statuses are judged by `_outage`.
UNREACHABLE = (httpx.ConnectError, httpx.ConnectTimeout, httpx.NetworkError)

# Answers about the service, not about the rows: a bad key, too many requests,
# a gateway with nothing behind it (520-530 are Cloudflare's). About four
# minutes of these used to dead-letter every row that was due.
_OUTAGE_STATUSES = frozenset({401, 408, 429, 502, 503, 504, *range(520, 531)})
# A 500 carries PostgreSQL's code when the database answered. These classes
# mean the server, not the row: connection, resources, operator, system.
# 57014, the statement timeout, is about the request and is not one of them.
_OUTAGE_SQLSTATES = ("08", "53", "57P", "58")

# A rejected batch is halved until the bad rows stand alone, at most this many
# requests for one batch: enough to find several bad rows among a thousand,
# and an end when every row is bad (a column the site does not have yet).
MAX_REQUESTS_PER_BATCH = 64


class SyncError(Exception):
    def __init__(self, message: str, *, status: int | None = None, code: str = "") -> None:
        super().__init__(message)
        self.status = status
        self.code = code


def _rejection(table: str, resp: httpx.Response) -> SyncError:
    try:
        body = resp.json()
    except ValueError:
        body = None
    code = body.get("code") if isinstance(body, dict) else None
    return SyncError(
        f"{table}: HTTP {resp.status_code}: {resp.text[:300]}",
        status=resp.status_code,
        code=code if isinstance(code, str) else "",
    )


def _outage(exc: Exception) -> bool:
    """Whether a failure says nothing about the rows that met it."""
    if isinstance(exc, UNREACHABLE):
        return True
    if isinstance(exc, httpx.HTTPStatusError):
        exc = _rejection("lookup", exc.response)
    if not isinstance(exc, SyncError) or exc.status is None:
        return False
    if exc.status in _OUTAGE_STATUSES:
        return True
    return exc.status == 500 and (exc.code == "" or exc.code.startswith(_OUTAGE_SQLSTATES))


def _splittable(exc: Exception) -> bool:
    """Whether a smaller batch could fare better: the database refused some
    row's content. A missing table or column refuses them all alike."""
    if isinstance(exc, httpx.HTTPStatusError):
        exc = _rejection("lookup", exc.response)
    return (
        isinstance(exc, SyncError)
        and exc.status in (400, 409, 413, 422)
        and not exc.code.startswith(("PGRST", "42"))
    )


class SyncWorker:
    def __init__(
        self, journal: Journal, config: SyncConfig, client: httpx.Client | None = None
    ) -> None:
        self.journal = journal
        self.config = config
        self.client = client or httpx.Client(
            base_url=config.supabase_url,
            headers={
                "apikey": config.secret_key,
                "Authorization": f"Bearer {config.secret_key}",
            },
            timeout=REQUEST_TIMEOUT,
        )
        # Consecutive drains that never reached the server; sets the deferral.
        self._unreachable_streak = 0

    # -- entity resolution ---------------------------------------------------

    def _get_one(self, table: str, params: dict[str, str]) -> dict[str, Any] | None:
        resp = self.client.get(f"/rest/v1/{table}", params=params)
        resp.raise_for_status()
        found: list[dict[str, Any]] = resp.json()
        return found[0] if found else None

    def _insert(self, table: str, body: dict[str, Any] | list[dict[str, Any]]) -> Any:
        resp = self.client.post(
            f"/rest/v1/{table}",
            json=body,
            headers={"Prefer": "return=representation"},
        )
        resp.raise_for_status()
        return resp.json()

    def ensure_collector(self, collector_id: str) -> None:
        existing = self._get_one(
            "collectors", {"collector_id": f"eq.{collector_id}", "select": "collector_id"}
        )
        if existing is None:
            self._insert(
                "collectors",
                {"collector_id": collector_id, "name": f"collector-{collector_id}"},
            )

    def ensure_alliance(self, ref: dict[str, Any]) -> str:
        params = {
            "server_id": f"eq.{ref['server_id']}",
            "external_id": f"eq.{ref['external_id']}",
            "select": "alliance_id",
        }
        existing = self._get_one("alliances", params)
        if existing is not None:
            return str(existing["alliance_id"])
        created = self._insert(
            "alliances",
            {
                "server_id": ref["server_id"],
                "external_id": ref["external_id"],
                "current_name": ref.get("name"),
                "current_code": ref.get("code"),
            },
        )
        return str(created[0]["alliance_id"])

    def find_alliance(self, external_id: str) -> tuple[str, int] | None:
        """(alliance_id, server_id) of the alliance this id already names.

        For a payload that names an alliance but not its server — the Black
        Money history — where the capture's server label is a guess. The id
        is a 32-hex string, so the only way it names two rows is the same
        alliance seen before and after a migration; the one seen last wins.
        """
        found = self._get_one(
            "alliances",
            {
                "external_id": f"eq.{external_id}",
                "select": "alliance_id,server_id",
                "order": "last_seen_at.desc.nullslast",
                "limit": "1",
            },
        )
        return None if found is None else (str(found["alliance_id"]), int(found["server_id"]))

    def ensure_servers(self, server_ids: set[int]) -> None:
        """Register servers we have never seen, untracked.

        Cross-server rankings reach outside the tracked group —
        al.battle.rank.info returned server 586 alongside 580 — and every
        snapshot table has an FK to servers, so an unknown id would fail the
        whole batch. NFR-007 asks for this to be absorbed without a schema
        change, and `is_tracked` is exactly that lever: the row exists so the
        FK resolves, flagged so nothing treats it as ours. The group is
        recorded as unknown because we genuinely do not know it.
        """
        if not server_ids:
            return
        resp = self.client.get(
            "/rest/v1/servers",
            params={
                "server_id": f"in.({','.join(str(s) for s in sorted(server_ids))})",
                "select": "server_id",
            },
        )
        resp.raise_for_status()
        known = {int(row["server_id"]) for row in resp.json()}
        missing = sorted(server_ids - known)
        if missing:
            log.info("sync.registering_untracked_servers", servers=missing)
            self._insert(
                "servers",
                [{"server_id": s, "server_group": "unknown", "is_tracked": False} for s in missing],
            )

    def ensure_players(self, refs: list[dict[str, Any]]) -> dict[int, str]:
        """game_uid → player_id, creating unknown players first.

        Insert-then-read rather than read-then-insert: checking first and
        inserting only the difference is a race with any other writer, and an
        upsert that ignores duplicates is idempotent regardless of what the
        read saw.

        Callers must register servers first: players.server_id is a real FK,
        so a cross-server ranking naming an unknown server fails here.
        """
        by_uid = {int(r["game_uid"]): r for r in refs}
        if not by_uid:
            return {}

        resp = self.client.post(
            "/rest/v1/players",
            params={"on_conflict": "game_uid"},
            json=[
                {
                    "game_uid": uid,
                    "server_id": ref["server_id"],
                    "current_name": ref.get("name"),
                }
                for uid, ref in sorted(by_uid.items())
            ],
            headers={"Prefer": "resolution=ignore-duplicates,return=minimal"},
        )
        if resp.status_code >= 400:
            raise _rejection("players", resp)

        resolved: dict[int, str] = {}
        uids = sorted(by_uid)
        # PostgREST puts the filter in the URL, so a 162-member ranking has to
        # be asked for in chunks or the request grows past what the gateway
        # will accept.
        for start in range(0, len(uids), 100):
            chunk = uids[start : start + 100]
            resp = self.client.get(
                "/rest/v1/players",
                params={
                    "game_uid": f"in.({','.join(str(u) for u in chunk)})",
                    "select": "player_id,game_uid",
                },
            )
            resp.raise_for_status()
            for row in resp.json():
                resolved[int(row["game_uid"])] = str(row["player_id"])
        return resolved

    # -- drain ---------------------------------------------------------------

    def _resolve_rows(self, items: list[OutboxItem]) -> list[dict[str, Any]]:
        alliance_ids: dict[tuple[int, str], str] = {}
        known_alliances: dict[str, tuple[str, int] | None] = {}
        player_refs: list[dict[str, Any]] = []
        for item in items:
            if "player" in item.payload.entity_refs:
                player_refs.append(item.payload.entity_refs["player"])

        # Servers before players: players.server_id is a foreign key, and a
        # cross-server ranking can name a server outside the tracked group.
        self.ensure_servers(
            {
                int(value)
                for item in items
                for value in (
                    item.payload.row.get("server_id"),
                    item.payload.row.get("collected_from_server_id"),
                )
                if isinstance(value, int)
            }
            | {int(ref["server_id"]) for ref in player_refs if ref.get("server_id") is not None}
        )
        players = self.ensure_players(player_refs)

        rows: list[dict[str, Any]] = []
        for item in items:
            row = dict(item.payload.row)
            # The key lives on the outbox item; inject it here so the row and
            # the delivery envelope cannot drift apart. Tables that dedupe on
            # a natural key have no such column.
            if item.payload.conflict_target == "idempotency_key":
                row["idempotency_key"] = item.idempotency_key
            refs = item.payload.entity_refs
            if "alliance" in refs:
                ref = refs["alliance"]
                external_id = str(ref["external_id"])
                if ref.get("server_id_is_fallback") and external_id not in known_alliances:
                    known_alliances[external_id] = self.find_alliance(external_id)
                known = (
                    known_alliances.get(external_id) if ref.get("server_id_is_fallback") else None
                )
                if known is not None:
                    # The guessed server must not mint a second alliance
                    # under the same id, and the row follows the alliance.
                    row["alliance_id"], row["server_id"] = known
                else:
                    key = (int(ref["server_id"]), external_id)
                    if key not in alliance_ids:
                        alliance_ids[key] = self.ensure_alliance(ref)
                    row["alliance_id"] = alliance_ids[key]
            if "player" in refs:
                row["player_id"] = players.get(int(refs["player"]["game_uid"]))
            rows.append(row)
        return rows

    def _upsert(self, table: str, rows: list[dict[str, Any]], conflict_target: str) -> None:
        # PostgREST rejects a bulk insert whose objects do not all share the
        # same keys ("All object keys must match"), and two parsers writing
        # the same table legitimately produce different column sets — only
        # get.al.info knows leader_game_uid, for instance. Group by key
        # signature rather than padding with nulls, so columns a parser
        # never saw keep their database defaults.
        groups: dict[frozenset[str], list[dict[str, Any]]] = {}
        for row in rows:
            groups.setdefault(frozenset(row), []).append(row)

        # Snapshot rows are immutable history, so a duplicate is ignored. Rows
        # keyed on a natural key are running state — the discovery inbox counts
        # sightings — so a duplicate has to become an UPDATE for the database
        # to notice it.
        resolution = (
            "ignore-duplicates" if conflict_target == "idempotency_key" else "merge-duplicates"
        )
        for group in groups.values():
            self._post_rows(table, group, conflict_target, resolution)

    def _post_rows(
        self, table: str, rows: list[dict[str, Any]], conflict_target: str, resolution: str
    ) -> None:
        try:
            resp = self.client.post(
                f"/rest/v1/{table}",
                params={"on_conflict": conflict_target},
                json=rows,
                headers={"Prefer": f"resolution={resolution},return=minimal"},
            )
        except httpx.TimeoutException as exc:
            # An unreachable server is not about size; let the drain defer it.
            if isinstance(exc, httpx.ConnectTimeout) or len(rows) <= MIN_SPLIT_ROWS:
                raise
            resp = None
        if resp is not None and resp.status_code < 400:
            return
        if resp is None or (STATEMENT_TIMEOUT in resp.text and len(rows) > MIN_SPLIT_ROWS):
            half = len(rows) // 2
            log.info("sync.batch_split", table=table, rows=len(rows))
            self._post_rows(table, rows[:half], conflict_target, resolution)
            self._post_rows(table, rows[half:], conflict_target, resolution)
            return
        raise _rejection(table, resp)

    def _deliver(
        self,
        table: str,
        batch: list[OutboxItem],
        settled: set[int],
        stats: DrainStats,
        now: datetime | None,
    ) -> None:
        """Send one table's rows. A row the database refuses costs itself, not
        the rows beside it. An outage raises; `settled` then holds the ids
        already sent or counted as failed."""
        waiting = [batch]
        requests = 0
        while waiting:
            items = waiting.pop()
            requests += 1
            try:
                self._upsert(table, self._resolve_rows(items), items[0].payload.conflict_target)
            except (httpx.HTTPError, SyncError) as exc:
                if _outage(exc):
                    raise
                if len(items) > 1 and requests < MAX_REQUESTS_PER_BATCH and _splittable(exc):
                    half = len(items) // 2
                    waiting += [items[half:], items[:half]]
                    continue
                log.warning("sync.batch_failed", table=table, rows=len(items), error=str(exc))
                self._mark_failed(items, exc, now)
                settled.update(i.id for i in items)
                stats.failed += len(items)
                continue
            self._unreachable_streak = 0
            self.journal.mark_sent([i.id for i in items])
            settled.update(i.id for i in items)
            stats.sent += len(items)
            stats.tables[table] = stats.tables.get(table, 0) + len(items)

    def _mark_failed(self, items: list[OutboxItem], exc: Exception, now: datetime | None) -> None:
        self.journal.mark_failed(
            [i.id for i in items],
            str(exc),
            max_attempts=self.config.max_attempts,
            base_backoff=self.config.base_backoff_seconds,
            max_backoff=self.config.max_backoff_seconds,
            now=now,
        )

    def _defer_unreachable(
        self, items: list[OutboxItem], exc: Exception, now: datetime | None
    ) -> None:
        delay = min(
            self.config.max_backoff_seconds,
            self.config.base_backoff_seconds * (2**self._unreachable_streak),
        )
        self._unreachable_streak += 1
        self.journal.defer([i.id for i in items], str(exc), delay=delay, now=now)

    def drain_once(self, now: datetime | None = None) -> DrainStats:
        stats = DrainStats()
        items = self.journal.pending_outbox(now=now, limit=self.config.batch_size)
        if not items:
            return stats

        # Collector registration is the first network touch; a dead network
        # must back everything off, not raise out of the drain (FR-COL-006).
        try:
            seen_collectors: set[str] = set()
            for item in items:
                cid = str(item.payload.row.get("collector_id", ""))
                if cid and cid not in seen_collectors:
                    try:
                        uuid.UUID(cid)
                    except ValueError:
                        continue
                    self.ensure_collector(cid)
                    seen_collectors.add(cid)
        except (httpx.HTTPError, SyncError) as exc:
            log.warning("sync.collector_registration_failed", error=str(exc))
            if _outage(exc):
                self._defer_unreachable(items, exc, now)
                stats.failed = len(items)
                return stats
            self._mark_failed(items, exc, now)
            stats.failed = len(items)
            return stats

        by_table: dict[str, list[OutboxItem]] = {}
        for item in items:
            by_table.setdefault(item.payload.target_table, []).append(item)

        order = {t: i for i, t in enumerate(_TABLE_ORDER)}
        tables = sorted(by_table, key=lambda t: order.get(t, len(order)))
        for position, table in enumerate(tables):
            settled: set[int] = set()
            try:
                self._deliver(table, by_table[table], settled, stats, now)
            except (httpx.HTTPError, SyncError) as exc:
                # The site is down or refusing everybody: the other tables
                # would only wait out their own timeouts. Defer everything
                # not yet settled, without spending an attempt.
                log.warning("sync.site_unavailable", table=table, error=str(exc))
                rest = [i for t in tables[position:] for i in by_table[t] if i.id not in settled]
                self._defer_unreachable(rest, exc, now)
                stats.failed += len(rest)
                return stats
        return stats
