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

from dw_collector.protocol.worldmap import SITE_UNLIT, Tile, decode_viewport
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
#: Sent when the radar is opened.
RADAR = "get.detect.info"
#: Sent as a resident falls ill, with that resident; and with nobody.
ILL = "zombie.ill.resident"
#: The game's number of an act (its `resident_skill` table) to the card's place
#: on the screen, counted down the left column first. Both were taken for the
#: same until 2026-12-24: 2 is Resource Allocation there, and 3 the potion.
ACT_CARD = {1: 1, 2: 4, 3: 2, 4: 5, 5: 3, 6: 6}
HEALING_POTION = 2
#: Capital Clash, in the calendar every login carries.
CAPITAL = "111001"
WAREHOUSE = "get.warehouse.time.gift.reward"
FREE_ENERGY = "user.collect.build.stamina"
ACT_USED = "use.resident.skill"
#: A hero's daily ability (`effectSkill`), by the game's number of it.
HERO_USED = "use.hero.effect.skill"
HERO_GEAR = 30174
#: The vehicle's upgrade; `freeModCarData` counts the day's free one.
CAR = "mod.car.upgrade"
#: The day's chest on the VIP screen was taken.
VIP_TAKEN = "vip.get.every.day.reward"
#: What `AccountState.taken` can tell, by the names of the routines that take it.
VIP_CHEST = "vip_claim"
DAY_GEARS = "workshop_gear_claim"
#: Joining rallies by itself, and until when.
AUTO_JOIN = ("user.create.auto.join.team", "user.get.auto.join.team.info")
#: How many of the day's attacks on the season's boss were sent.
BOSS_ATTACKS = "push.act.boss.trans.update"
#: A queue that was cleared: training taken in, research finished, healing done.
QUEUE_DONE = "queue.finish"
#: `queue_new`'s types of the three camps' training queues, and of research.
CAMPS = {1: "fighter", 8: "shooter", 9: "rider"}
RESEARCH = 6
#: These name no alliance; every login brings them, its own alliance's.
ALLIANCE_TIMES = (SIEGE, FRANKIE, SEASON_WAR)
#: These name no account, and are the one's that is logged in.
PERSONAL = (ILL, *AUTO_JOIN, BOSS_ATTACKS, HERO_USED, CAR, VIP_TAKEN)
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
    ACT_USED,
    RADAR,
    ILL,
    HERO_USED,
    BOSS_ATTACKS,
    CAR,
    VIP_TAKEN,
    *AUTO_JOIN,
    QUEUE_DONE,
)
#: One screenful of the map: the season's treasure spots and our own shelter.
VIEWPORT = "world.get.new"
#: `cat_id // 100` of a Large Treasure Spot, known while it is still a lantern.
LARGE_TREASURE = 15
#: A map is about 80 screenfuls and half a second to read. An older one says
#: nothing of today, so a first run does not go through days of them.
VIEWPORT_ROWS = 20_000
FREE_ENERGY_AMOUNT = 125
#: An energy push belongs to the march or return this close to it.
TOGETHER = timedelta(seconds=2)
#: No other account of this server logged in for so long: what names nobody is ours.
ALONE = timedelta(days=1)
#: This PC's clock and the game's may differ by some seconds around the reset.
CLOCKS_APART = timedelta(minutes=1)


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
class Treasure:
    """A Large Treasure Spot, or the lantern that hides one."""

    uuid: int
    #: The coordinate the game shows and takes: one less than the tile's.
    x: int
    y: int
    unlit: bool
    ends: datetime
    #: The uids of those who explored it.
    people: tuple[str, ...] = ()


@dataclass(frozen=True)
class Radar:
    """The radar as it was last opened."""

    #: Events waiting in its store; those on its map are not among them.
    stored: int
    refill_at: datetime | None
    seen_at: datetime


@dataclass(frozen=True)
class Queue:
    """One of the shelter's queues that has something in it."""

    uuid: int
    kind: int
    ends: datetime


@dataclass(frozen=True)
class AccountState:
    #: When the newest login was captured; None if none is in reach.
    login_at: datetime | None = None
    energy: Energy | None = None
    #: When the game said so.
    energy_seen_at: datetime | None = None
    #: What is taken once a day -> when this account last took it, where that is
    #: sure enough to leave the screen alone. `hero_used` is not: an owner who plays
    #: another account of the same server is taken for this one there.
    taken: tuple[tuple[str, datetime], ...] = ()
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
    #: Where the map last showed our shelter.
    home: tuple[int, int] | None = None
    #: The large treasures of our server that still stand.
    treasures: tuple[Treasure, ...] = ()
    radar: Radar | None = None
    #: When a resident last fell ill, unless the Healing Potion was used since.
    ill_at: datetime | None = None
    #: A hero's daily ability -> when it was last used.
    hero_used: tuple[tuple[int, datetime], ...] = ()
    #: When the vehicle's free upgrade was last taken, or its count last began.
    car_free: tuple[datetime, int] | None = None
    #: Until when the game joins rallies by itself.
    auto_join_until: datetime | None = None
    #: Attacks on the season's boss, and when that was said.
    boss_attacks: tuple[int, datetime] | None = None
    #: What was training or researched at the last login, less what was finished.
    queues: tuple[Queue, ...] = ()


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


def _act(card: dict[str, Any]) -> tuple[int, datetime | None, datetime | None] | None:
    if (number := ACT_CARD.get(int(card.get("id") or 0))) is None:
        return None
    return number, _ms(card.get("endTime")), _ms(card.get("cdTime"))


def _free_car(node: object) -> tuple[datetime, int] | None:
    if not isinstance(node, dict) or (began := _ms(node.get("lastResetTime"))) is None:
        return None
    return began, int(node.get("useFreeNum") or 0)


def _attacks(node: object, at: datetime) -> tuple[int, datetime] | None:
    if not isinstance(node, dict):
        return None
    return int(node.get("actBossTransTimes") or 0), at


def _abilities(skills: Iterable[dict[str, Any]]) -> dict[int, datetime]:
    found = ((int(s.get("effectId") or 0), _ms(s.get("time"))) for s in skills)
    return {number: used for number, used in found if used is not None}


def _queues(rows: Iterable[dict[str, Any]]) -> tuple[Queue, ...]:
    found = ((q.get("uuid"), q.get("type"), _ms(q.get("uT"))) for q in rows)
    return tuple(Queue(int(u), int(k), at) for u, k, at in found if u and k and at is not None)


def _took(state: AccountState, what: str, at: datetime | None) -> AccountState:
    if at is None:
        return state
    return replace(state, taken=tuple(sorted((dict(state.taken) | {what: at}).items())))


def _login(state: AccountState, at: datetime, p: dict[str, Any], each: float) -> AccountState:
    pets = []
    for pet in p.get("petsArr") or []:
        skill = pet.get("skill") or {}
        if (used := _ms(skill.get("lastUseTime"))) is not None:
            pets.append((int(pet["petId"]), used))
    acts = [act for card in p.get("residentSkills") or [] if (act := _act(card)) is not None]
    abilities = _abilities(p.get("heroEffectSkills") or [])
    state = _took(state, DAY_GEARS, abilities.get(HERO_GEAR))
    # 1 while the chest waits, 0 once it was taken: seen on both sides of
    # VIP_TAKEN on 2026-12-25, and 1 at every login right after a reset.
    if ((p.get("vip") or {}).get("vipInfo") or {}).get("everyDayReward") == 0:
        state = _took(state, VIP_CHEST, at - CLOCKS_APART)
    clash = [a for a in p.get("activity") or [] if str(a.get("id")) == CAPITAL]
    return replace(
        state,
        capital=_span(clash[0], "startTime", "battleEndTime") if clash else state.capital,
        gift=_gift(p.get("warehouse_time_gift")) or state.gift,
        login_at=at,
        energy=_energy(p.get("playerInfo") or {}, each) or state.energy,
        energy_seen_at=at,
        pet_used=tuple(sorted(pets)),
        acts=tuple(sorted(acts, key=lambda card: card[0])),
        hero_used=tuple(sorted(abilities.items())),
        car_free=_free_car(p.get("freeModCarData")),
        boss_attacks=_attacks(p.get("actBossTrans"), at),
        queues=_queues(p.get("queue_new") or []),
    )


def fold(
    rows: Iterable[tuple[str, datetime, str]], uid: str, seconds_each: float, server: int = 0
) -> AccountState:
    """The account's state after `rows`: (command, captured at, payload), oldest first."""
    state = AccountState()
    loose: tuple[datetime, Energy] | None = None
    ours: datetime | None = None
    #: Our alliance, and that of the account which logged in last.
    alliance: object = None
    speaking: object = None
    speaker: str | None = None
    #: The newest login of another account; before the first row there may be one.
    other: datetime | None = None
    for command, at, text in rows:
        payload = json.loads(text)
        other = other or at
        if not isinstance(payload, dict):
            continue
        if command in LOGINS:
            user = payload.get("user") or {}
            speaking, speaker = user.get("allianceId"), str(user.get("uid"))
            if speaker == uid:
                alliance = speaking
                state = _login(state, at, payload, seconds_each)
            else:
                other = at
        elif command == ENERGY:
            energy = _energy(payload, seconds_each)
            if energy is None:
                continue
            if ours is not None and at - ours <= TOGETHER:
                state, loose = replace(state, energy=energy, energy_seen_at=at), None
            else:
                loose = (at, energy)
        elif command in (MARCH, RETURNED):
            if not _names(command, payload, uid):
                continue
            ours = at
            if loose is not None and at - loose[0] <= TOGETHER:
                state = replace(state, energy=loose[1], energy_seen_at=at)
                loose = None
        elif (command in ALLIANCE_TIMES and speaking != alliance) or (
            command in PERSONAL and speaker not in (None, uid)
        ):
            # Another alliance's account, or for what is personal any other one,
            # was the last to log in: its news, not ours. Ours stay as they were,
            # and our next login brings them anew.
            continue
        elif command == ACT_USED:
            # Names nobody. Another account's only holds ours back for a while.
            act = _act(payload.get("skill") or {})
            others = tuple(a for a in state.acts if act and a[0] != act[0])
            if act is not None:
                state = replace(state, acts=tuple(sorted((*others, act), key=lambda a: a[0])))
                if act[0] == HEALING_POTION:
                    state = replace(state, ill_at=None)
        elif command == HERO_USED:
            now_used = _abilities([payload.get("effectSkill") or {}])
            used = dict(state.hero_used) | now_used
            state = replace(state, hero_used=tuple(sorted(used.items())))
            if speaker == uid and at - other > ALONE:
                state = _took(state, DAY_GEARS, now_used.get(HERO_GEAR))
        elif command == VIP_TAKEN:
            if "vipInfo" in payload and speaker == uid and at - other > ALONE:
                state = _took(state, VIP_CHEST, at - CLOCKS_APART)
        elif command == BOSS_ATTACKS:
            state = replace(state, boss_attacks=_attacks(payload, at))
        elif command == CAR:
            state = replace(state, car_free=_free_car(payload.get("freeModCarData")))
        elif command == QUEUE_DONE:
            left = tuple(q for q in state.queues if q.uuid != payload.get("uuid"))
            state = replace(state, queues=left)
        elif command in AUTO_JOIN:
            state = replace(state, auto_join_until=_ms(payload.get("endTime")))
        elif command == ILL:
            if any(r.get("status") == 1 for r in payload.get("residentArr") or []):
                state = replace(state, ill_at=at)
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
        elif command == RADAR:
            # Names nobody. Another account's would at worst collect on a day
            # that saves, or leave a full store full until the next look.
            info = payload.get("detectInfo") or {}
            if isinstance(info.get("eventNum"), int):
                refill = _ms(info.get("nextRefreshTime"))
                state = replace(state, radar=Radar(info["eventNum"], refill, at))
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
                state = replace(state, energy=claimed, energy_seen_at=at)
    return state


#: How long a copied row is kept. Every login repeats all that is folded here.
KEEP = timedelta(days=3)


def _keep_tile(store: sqlite3.Connection, tile: Tile, uid: str) -> None:
    if tile.city is not None and tile.city.uid == uid:
        store.execute("insert or replace into home values (1, ?, ?)", (tile.x, tile.y))
    site = tile.site
    if site is None or site.uuid is None or (site.cat_id or 0) // 100 != LARGE_TREASURE:
        return
    ends = site.expires_ms or 0
    if site.revealed_ms is not None and site.limit_s is not None:
        ends = min(ends, site.revealed_ms + site.limit_s * 1000)
    store.execute(
        "insert or replace into treasure values (?, ?, ?, ?, ?, ?)",
        # As text: an uuid may be over what the column's integer holds.
        (
            str(site.uuid),
            tile.x - 1,
            tile.y - 1,
            site.status == SITE_UNLIT,
            ends,
            ";".join(site.participants),
        ),
    )


def remember_energy(kept: Path, energy: Energy, at: datetime) -> None:
    """What we made of the energy ourselves. Helping an ally and scouting cost
    some, and the game's word on that names no account (`fold`)."""
    store = sqlite3.connect(kept)
    try:
        with store:
            store.execute(
                "create table if not exists own_energy"
                " (id integer primary key, amount real, since text, at text)"
            )
            store.execute(
                "insert or replace into own_energy values (1, ?, ?, ?)",
                (energy.amount, energy.at.isoformat(), at.isoformat()),
            )
    finally:
        store.close()


def changed_hands(kept: Path, uid: str, server: int) -> bool:
    """Whether `kept` was another account's until now. It is emptied then.

    The window's entry can be given another account in the control program, and
    what was copied for the last one - home, treasures, energy, timers - is not
    this one's. A file from before this was asked keeps what it has.
    """
    store = sqlite3.connect(kept)
    try:
        with store:
            store.execute(
                "create table if not exists whose"
                " (id integer primary key, uid text not null, server integer not null)"
            )
            before = store.execute("select uid, server from whose where id = 1").fetchone()
            store.execute("insert or replace into whose values (1, ?, ?)", (uid, server))
            if before is None or before == (uid, server):
                return False
            tables = store.execute("select name from sqlite_master where type = 'table'").fetchall()
            for (name,) in tables:
                if name != "whose":
                    store.execute(f'delete from "{name}"')
            return True
    finally:
        store.close()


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
            store.execute(
                "create table if not exists own_energy"
                " (id integer primary key, amount real, since text, at text)"
            )
            store.execute(
                "create table if not exists home (id integer primary key, x integer, y integer)"
            )
            store.execute(
                "create table if not exists treasure (uuid text primary key, x integer,"
                " y integer, unlit integer, ends integer, people text)"
            )
            last = store.execute("select row from mark where id = 1").fetchone()
            # The end first: a row written meanwhile is the next run's.
            top = conn.execute("select max(rowid) from raw_observations").fetchone()[0] or 0
            if last and top < last[0]:
                # The journal was written anew with rows left out, and counts from
                # lower down. What we have goes before all of it, in its order.
                last = None
                first, end = store.execute("select min(row), max(row) from seen").fetchone()
                if end is not None:
                    store.execute("update seen set row = row - ?", (end - min(first, 0) + 1,))
            floor = max(since_rowid, last[0] if last else 0)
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
            for (payload,) in conn.execute(
                "select payload_json from raw_observations"
                " where rowid > ? and rowid <= ? and collected_from_server_id = ?"
                " and source_command = ? order by rowid",
                (max(floor, top - VIEWPORT_ROWS), top, server, VIEWPORT),
            ):
                for tile in decode_viewport(json.loads(payload)):
                    if tile.server_id == server:
                        _keep_tile(store, tile, uid)
            store.execute("insert or replace into mark values (1, ?)", (max(floor, top),))
            newest = store.execute("select max(at) from seen").fetchone()[0]
            if newest is not None:
                old = (datetime.fromisoformat(newest) - KEEP).isoformat()
                store.execute("delete from seen where at < ?", (old,))
                day = int((datetime.fromisoformat(newest) - timedelta(days=1)).timestamp() * 1000)
                store.execute("delete from treasure where ends < ?", (day,))
        rows = store.execute("select command, at, payload from seen order by row").fetchall()
        duels = store.execute("select server, other, at from opponent").fetchall()
        own = store.execute("select amount, since, at from own_energy").fetchone()
        home = store.execute("select x, y from home").fetchone()
        spots = store.execute("select uuid, x, y, unlit, ends, people from treasure").fetchall()
    finally:
        store.close()
    state = fold(((c, datetime.fromisoformat(t), p) for c, t, p in rows), uid, seconds_each, server)
    if own is not None:
        amount, since, at = own[0], *(datetime.fromisoformat(t) for t in own[1:])
        if state.energy_seen_at is None or at > state.energy_seen_at:
            state = replace(state, energy=Energy(amount, since, seconds_each))
    return replace(
        state,
        opponents=tuple((s, other, datetime.fromisoformat(t)) for s, other, t in duels),
        home=home,
        treasures=tuple(
            Treasure(
                int(uuid),
                x,
                y,
                bool(unlit),
                datetime.fromtimestamp(ends / 1000, tz=UTC),
                tuple(people.split(";")) if people else (),
            )
            for uuid, x, y, unlit, ends, people in spots
        ),
    )
