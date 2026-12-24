"""What the journal says about one account: its timers and its energy.

A login (`init`, or `login.init` on a reconnect) carries every timer the
account has, with its uid. Most other responses carry no uid, and several
accounts of one server share the journal: an energy number alone may be the
owner's main account. Two responses do name the account - a march it sends and
a squad that comes home - and the game sends the new energy in the same second.
Only an energy number next to one of those is taken as this account's.

Measured 2026-12-23 on the collector: nine rallies, each 15 energy, each with
its energy push 0-1 s from the march; one energy every 272.7 s.
"""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterable
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from dw_collector.ui_worker.planner import Energy

LOGINS = ("init", "login.init")
ENERGY = "push.formation.stamina.update.new"
MARCH = "world.march.formation.new"
RETURNED = "push.army.return"
SIEGE = "monster.siege.activity.info"
FRANKIE = "get.alliance.boss.activity.info.new"
#: Several events use this one; the alliance duel is DUEL_ACTIVITY.
DUEL = "hero.event.info.get"
DUEL_ACTIVITY = "70005"
SEASON_WAR = "get.declare.war.info"
CITY_WAR = "alliance.declare.war.get"
#: Capital Clash, in the calendar every login carries.
CAPITAL = "111001"
WAREHOUSE = "get.warehouse.time.gift.reward"
FREE_ENERGY = "user.collect.build.stamina"
COMMANDS = (
    *LOGINS,
    ENERGY,
    MARCH,
    RETURNED,
    SIEGE,
    FRANKIE,
    DUEL,
    SEASON_WAR,
    CITY_WAR,
    FREE_ENERGY,
)
FREE_ENERGY_AMOUNT = 125
#: An energy push belongs to the march or return this close to it.
TOGETHER = timedelta(seconds=2)


@dataclass(frozen=True)
class Duel:
    """The alliance duel as this account's own duel screen showed it."""

    seen_at: datetime
    #: The game day `score` belongs to.
    day: datetime
    score: int
    #: What the day's last chest needs.
    goal: int | None
    #: The other alliance's server.
    opponent: int | None
    #: The game's id of this account's own alliance.
    alliance: str | None = None


@dataclass(frozen=True)
class AccountState:
    #: When the newest login was captured; None if none is in reach.
    login_at: datetime | None = None
    energy: Energy | None = None
    #: 1 once today's VIP reward was taken, at that login.
    vip_claimed: bool | None = None
    #: pet id -> when its skill was last used.
    pet_used: tuple[tuple[int, datetime], ...] = ()
    #: Survivor's Act card -> (active until, resting until).
    acts: tuple[tuple[int, datetime | None, datetime | None], ...] = ()
    siege_start: datetime | None = None
    #: When the siege time above was received; an old one says nothing of today.
    siege_seen_at: datetime | None = None
    #: Frankie's two rounds, (start, end).
    frankie: tuple[tuple[datetime, datetime], ...] = ()
    #: The warehouse gift: how many were taken today, and when the next is ready.
    gift: tuple[int, datetime] | None = None
    duel: Duel | None = None
    #: Capital Clash and the season's alliance war, (start, end).
    capital: tuple[datetime, datetime] | None = None
    season_war: tuple[datetime, datetime] | None = None
    #: Declared city wars: who declared, start, end. Everybody's, not only ours.
    city_wars: tuple[tuple[str, datetime, datetime], ...] = ()
    #: Duel opponents by server, from anybody's duel: (server, opponent, seen at).
    opponents: tuple[tuple[int, int, datetime], ...] = ()


def _ms(value: object) -> datetime | None:
    if not isinstance(value, int | float) or value <= 0:
        return None
    return datetime.fromtimestamp(value / 1000, tz=UTC)


def _energy(node: dict[str, Any], seconds_each: float) -> Energy | None:
    amount, at = node.get("stamina"), _ms(node.get("lastStaminaTime"))
    if not isinstance(amount, int | float) or at is None:
        return None
    return Energy(float(amount), at, seconds_each)


def _rounds(boss: dict[str, Any]) -> tuple[tuple[datetime, datetime], ...]:
    ends = (("battleStartTime", "battleEndTime"), ("battle2StartTime", "battle2EndTime"))
    pairs = ((_ms(boss.get(start)), _ms(boss.get(end))) for start, end in ends)
    return tuple((start, end) for start, end in pairs if start is not None and end is not None)


def _sides(event: dict[str, Any]) -> dict[int, str | None]:
    """The two alliances of a duel: server -> the game's id of the alliance."""
    found = event.get("vsAllianceInfo") or []
    return {int(a["serverId"]): a.get("allianceId") for a in found if "serverId" in a}


def _other(sides: dict[int, str | None], server: int) -> int | None:
    others = [s for s in sides if s != server]
    return others[0] if len(sides) == 2 and len(others) == 1 else None


def opponent_of(payload: object, server: int) -> int | None:
    """Whom `server` duels this week. Any account of it will do: the login of
    every one carries its duel."""
    if not isinstance(payload, dict) or str(payload.get("activityId")) != DUEL_ACTIVITY:
        return None
    found = (_other(_sides(event), server) for event in payload.get("eventList") or [])
    return next((other for other in found if other is not None), None)


def _duel(payload: dict[str, Any], at: datetime, uid: str, server: int) -> Duel | None:
    if str(payload.get("activityId")) != DUEL_ACTIVITY:
        return None
    for event in payload.get("eventList") or []:
        mine = event.get("userScore") or {}
        day = _ms(event.get("st"))
        if str(mine.get("uid")) != uid or day is None:
            continue
        goals = [int(g) for g in str(event.get("target") or "").split("|") if g.isdigit()]
        sides = _sides(event)
        return Duel(
            seen_at=at,
            day=day,
            score=int(mine.get("score") or 0),
            goal=max(goals, default=None),
            opponent=_other(sides, server),
            alliance=sides.get(server),
        )
    return None


def _span(node: dict[str, Any], start: str, end: str) -> tuple[datetime, datetime] | None:
    a, b = _ms(node.get(start)), _ms(node.get(end))
    return None if a is None or b is None else (a, b)


def _gift(node: object) -> tuple[int, datetime] | None:
    if not isinstance(node, dict):
        return None
    index, ready = node.get("current_index"), _ms(node.get("next_reward_time"))
    return None if ready is None or not isinstance(index, int) else (index, ready)


def _names(command: str, payload: dict[str, Any], uid: str) -> bool:
    if command == MARCH:
        return str(payload.get("ownerUid")) == uid
    squads = payload.get("army_formation")
    return isinstance(squads, list) and any(
        isinstance(s, dict) and str(s.get("ownerUid")) == uid for s in squads
    )


def _login(state: AccountState, at: datetime, p: dict[str, Any], each: float) -> AccountState:
    pets = []
    for pet in p.get("petsArr") or []:
        skill = pet.get("skill") or {}
        if (used := _ms(skill.get("lastUseTime"))) is not None:
            pets.append((int(pet["petId"]), used))
    acts = [
        (int(card["id"]), _ms(card.get("endTime")), _ms(card.get("cdTime")))
        for card in p.get("residentSkills") or []
    ]
    vip = ((p.get("vip") or {}).get("vipInfo") or {}).get("everyDayReward")
    clash = [a for a in p.get("activity") or [] if str(a.get("id")) == CAPITAL]
    return replace(
        state,
        capital=_span(clash[0], "startTime", "battleEndTime") if clash else state.capital,
        gift=_gift(p.get("warehouse_time_gift")) or state.gift,
        login_at=at,
        energy=_energy(p.get("playerInfo") or {}, each) or state.energy,
        vip_claimed=None if vip is None else bool(vip),
        pet_used=tuple(sorted(pets)),
        acts=tuple(sorted(acts, key=lambda card: card[0])),
    )


def fold(
    rows: Iterable[tuple[str, datetime, str]], uid: str, seconds_each: float, server: int = 0
) -> AccountState:
    """The account's state after `rows`: (command, captured at, payload), oldest first."""
    state = AccountState()
    loose: tuple[datetime, Energy] | None = None
    ours: datetime | None = None
    for command, at, text in rows:
        payload = json.loads(text)
        if not isinstance(payload, dict):
            continue
        if command in LOGINS:
            if str((payload.get("user") or {}).get("uid")) == uid:
                state = _login(state, at, payload, seconds_each)
        elif command == ENERGY:
            energy = _energy(payload, seconds_each)
            if energy is None:
                continue
            if ours is not None and at - ours <= TOGETHER:
                state, loose = replace(state, energy=energy), None
            else:
                loose = (at, energy)
        elif command in (MARCH, RETURNED):
            if not _names(command, payload, uid):
                continue
            ours = at
            if loose is not None and at - loose[0] <= TOGETHER:
                state, loose = replace(state, energy=loose[1]), None
        elif command == SIEGE:
            state = replace(state, siege_start=_ms(payload.get("siegeST")), siege_seen_at=at)
        elif command == FRANKIE:
            state = replace(state, frankie=_rounds(payload.get("bossInfo") or {}))
        elif command == DUEL:
            state = replace(state, duel=_duel(payload, at, uid, server) or state.duel)
        elif command == SEASON_WAR:
            state = replace(state, season_war=_span(payload, "startTime", "endTime"))
        elif command == CITY_WAR:
            wars = [(str(w.get("aId")), _span(w, "st", "et")) for w in payload.get("infos") or []]
            state = replace(state, city_wars=tuple((who, *span) for who, span in wars if span))
        elif command == WAREHOUSE:
            # Names nobody either; ours is the one that comes after ours.
            gift = _gift(payload)
            if gift is not None and state.gift is not None and gift[0] == state.gift[0] + 1:
                state = replace(state, gift=gift)
        elif command == FREE_ENERGY:
            # Names nobody. It is ours if it lands on what ours would be.
            claimed = _energy(payload, seconds_each)
            if claimed is None or state.energy is None:
                continue
            if abs(claimed.amount - state.energy.now(at) - FREE_ENERGY_AMOUNT) <= 1:
                state = replace(state, energy=claimed)
    return state


#: How long a copied row is kept. Every login repeats all that is folded here.
KEEP = timedelta(days=3)


def follow(
    conn: sqlite3.Connection,
    kept: Path,
    uid: str,
    server: int,
    seconds_each: float,
    since_rowid: int,
) -> AccountState:
    """The account's state now, reading only what the journal gained since last time.

    Nothing indexes the journal by command, and two days of it took ten seconds
    to go through (2026-12-23). So the few rows that matter are copied to
    `kept`, and each run copies the new ones. `since_rowid` is the first run's
    floor.
    """
    marks = ",".join("?" * len(COMMANDS))
    store = sqlite3.connect(kept)
    try:
        with store:
            store.execute(
                "create table if not exists seen"
                " (row integer primary key, command text, at text, payload text)"
            )
            store.execute("create table if not exists mark (id integer primary key, row integer)")
            store.execute(
                "create table if not exists opponent"
                " (server integer primary key, other integer, at text)"
            )
            last = store.execute("select row from mark where id = 1").fetchone()
            floor = max(since_rowid, last[0] if last else 0)
            # The end first: a row written meanwhile is the next run's.
            top = conn.execute("select max(rowid) from raw_observations").fetchone()[0] or 0
            for row, whose, command, at, payload in conn.execute(
                "select rowid, collected_from_server_id, source_command, captured_at, payload_json"
                " from raw_observations where rowid > ? and rowid <= ?"
                " and (collected_from_server_id = ? or source_command = ?)"
                f" and source_command in ({marks}) order by rowid",
                (floor, top, server, DUEL, *COMMANDS),
            ):
                if command == DUEL and whose is not None:
                    other = opponent_of(json.loads(payload), whose)
                    if other is not None:
                        store.execute(
                            "insert or replace into opponent values (?, ?, ?)", (whose, other, at)
                        )
                if whose == server:
                    store.execute(
                        "insert or ignore into seen values (?, ?, ?, ?)",
                        (row, command, at, payload),
                    )
            store.execute("insert or replace into mark values (1, ?)", (max(floor, top),))
            newest = store.execute("select max(at) from seen").fetchone()[0]
            if newest is not None:
                old = (datetime.fromisoformat(newest) - KEEP).isoformat()
                store.execute("delete from seen where at < ?", (old,))
        rows = store.execute("select command, at, payload from seen order by row").fetchall()
        duels = store.execute("select server, other, at from opponent").fetchall()
    finally:
        store.close()
    state = fold(((c, datetime.fromisoformat(t), p) for c, t, p in rows), uid, seconds_each, server)
    return replace(
        state, opponents=tuple((s, other, datetime.fromisoformat(t)) for s, other, t in duels)
    )
