"""The owner's rules for when a routine may act, and what the journal says of an account."""

from __future__ import annotations

import base64
import json
import sqlite3
from contextlib import closing
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

from dw_collector.cloud.schedule import Schedule
from dw_collector.ui_worker import account_state
from dw_collector.ui_worker.account_state import (
    AccountState,
    Treasure,
    changed_hands,
    fold,
    follow,
    remember_energy,
)
from dw_collector.ui_worker.auto import event_windows
from dw_collector.ui_worker.planner import (
    MONDAY,
    SATURDAY,
    WEDNESDAY,
    Energy,
    Window,
    boss_hours,
    first_pet_may_be_used,
    game_weekday,
    is_kill_day,
    rally_blocked,
    saving_radar,
    unit_training,
)

ME, OTHER = "1190060554000580", "1135062125000580"
NOON = datetime(2026, 12, 23, 12, tzinfo=UTC)  # a Wednesday


def test_the_day_turns_at_two_utc() -> None:
    assert game_weekday(datetime(2026, 12, 28, 1, 59, tzinfo=UTC)) != MONDAY
    assert game_weekday(datetime(2026, 12, 28, 2, 0, tzinfo=UTC)) == MONDAY
    assert game_weekday(NOON) == WEDNESDAY
    assert is_kill_day(datetime(2026, 12, 27, 1, 59, tzinfo=UTC))
    assert game_weekday(datetime(2026, 12, 26, 2, 0, tzinfo=UTC)) == SATURDAY


def test_radar_is_saved_on_monday_and_wednesday_only() -> None:
    monday = datetime(2026, 12, 21, 12, tzinfo=UTC)
    assert [saving_radar(monday + timedelta(days=d)) for d in range(7)] == [
        True, False, True, False, False, False, False,
    ]  # fmt: skip


def test_first_pet_is_held_back_so_it_is_ready_on_monday() -> None:
    rest, margin = timedelta(hours=50), timedelta(hours=2)
    # Monday ends Tuesday 12-29 02:00; less 50 h and 2 h that is 12-26 22:00.
    last = datetime(2026, 12, 26, 22, tzinfo=UTC)
    assert first_pet_may_be_used(last, rest, margin)
    assert not first_pet_may_be_used(last + timedelta(minutes=1), rest, margin)
    assert first_pet_may_be_used(datetime(2026, 12, 28, 2, tzinfo=UTC), rest, margin)


def test_energy_grows_and_stops_at_the_limit() -> None:
    energy = Energy(64.0, NOON, 273.0)
    assert energy.now(NOON + timedelta(seconds=272)) == 64
    assert energy.now(NOON + timedelta(seconds=273)) == 65
    assert energy.now(NOON + timedelta(days=2)) == 200
    # Claimed on top of a full bar: it does not grow, and is not cut either.
    assert Energy(260.0, NOON).now(NOON + timedelta(days=2)) == 260


def test_spending_keeps_the_time_already_waited() -> None:
    energy = Energy(64.0, NOON, 273.0)
    after = energy.spend(15, NOON + timedelta(seconds=300))
    assert after.amount == 50
    assert after.now(NOON + timedelta(seconds=546)) == 51


def test_spending_from_a_full_bar_starts_the_wait_then() -> None:
    late = NOON + timedelta(days=3)
    after = Energy(190.0, NOON).spend(15, late)
    assert after.now(late) == 185
    assert after.now(late + timedelta(seconds=273)) == 186


def test_no_rally_on_kill_day_or_into_an_event() -> None:
    assert rally_blocked(datetime(2026, 12, 26, 12, tzinfo=UTC), []) == "kill day"
    siege = Window("siege", NOON + timedelta(minutes=8), NOON + timedelta(minutes=53))
    assert rally_blocked(NOON, [siege]) == "siege"
    assert rally_blocked(NOON - timedelta(minutes=5), [siege]) is None
    assert rally_blocked(NOON + timedelta(minutes=53), [siege]) is None


def _row(command: str, seconds: float, payload: dict[str, Any]) -> tuple[str, datetime, str]:
    return command, NOON + timedelta(seconds=seconds), json.dumps(payload)


def _energy(amount: float) -> dict[str, Any]:
    return {"stamina": amount, "lastStaminaTime": int(NOON.timestamp() * 1000)}


def test_another_accounts_energy_is_never_ours() -> None:
    rows = [
        _row("push.formation.stamina.update.new", 0, _energy(10)),
        _row("world.march.formation.new", 0.2, {"ownerUid": OTHER}),
        _row("push.formation.stamina.update.new", 60, _energy(150)),
        _row("world.march.formation.new", 60.3, {"ownerUid": ME}),
        # Near nothing that names an account: whose it is cannot be known.
        _row("push.formation.stamina.update.new", 120, _energy(20)),
    ]
    state = fold(rows, ME, 273.0)
    assert state.energy is not None
    assert state.energy.amount == 150


def test_a_squad_coming_home_names_the_account_too() -> None:
    rows = [
        _row("push.army.return", 0, {"army_formation": [{"ownerUid": ME}]}),
        _row("push.formation.stamina.update.new", 0.4, _energy(136)),
    ]
    energy = fold(rows, ME, 273.0).energy
    assert energy is not None
    assert energy.amount == 136


def test_only_the_accounts_own_login_counts() -> None:
    used = int((NOON - timedelta(hours=3)).timestamp() * 1000)

    def login(uid: str, stamina: float, vip: int) -> dict[str, Any]:
        return {
            "user": {"uid": uid},
            "playerInfo": _energy(stamina),
            "vip": {"vipInfo": {"everyDayReward": vip}},
            "petsArr": [
                {"petId": 101, "skill": {"lastUseTime": used}},
                {"petId": 105, "skill": {"lastUseTime": 0}},
                {"petId": 109},
            ],
            "residentSkills": [{"id": 1, "startTime": used, "endTime": 0, "cdTime": used}],
        }

    state = fold([_row("init", 0, login(ME, 22, 1)), _row("init", 9, login(OTHER, 99, 0))], ME, 273)
    assert state.energy is not None
    assert state.energy.amount == 22
    assert state.vip_claimed is True
    assert state.login_at == NOON
    assert state.pet_used == ((101, NOON - timedelta(hours=3)),)
    assert state.acts == ((1, None, NOON - timedelta(hours=3)),)


def test_a_login_without_the_fields_is_not_an_error() -> None:
    state = fold([_row("login.init", 0, {"user": {"uid": ME}})], ME, 273.0)
    assert state.energy is None
    assert state.vip_claimed is None
    assert fold([_row("init", 0, {"user": None})], ME, 273.0).login_at is None


def test_the_duel_screen_gives_score_goal_and_opponent() -> None:
    def duel(uid: str, score: str) -> dict[str, Any]:
        event = {
            "st": int(NOON.replace(hour=2).timestamp() * 1000),
            "target": "12000|2028000",
            "userScore": {"uid": uid, "score": score},
            "vsAllianceInfo": [{"serverId": 580}, {"serverId": 566}],
        }
        return {"activityId": "70005", "eventList": [event]}

    rows = [
        _row("hero.event.info.get", 0, duel(ME, "790195")),
        _row("hero.event.info.get", 5, duel(OTHER, "4180365")),
        _row("hero.event.info.get", 9, {"activityId": "100003", "eventList": [{}]}),
    ]
    found = fold(rows, ME, 273.0, 580).duel
    assert found is not None
    assert (found.score, found.goal, found.opponent) == (790195, 2028000, 566)
    assert found.day == NOON.replace(hour=2)


def test_wars_close_their_hours_to_rallies() -> None:
    def ms(hours: int) -> int:
        return int((NOON + timedelta(hours=hours)).timestamp() * 1000)

    calendar = [{"id": "111001", "startTime": ms(1), "battleEndTime": ms(2), "endTime": ms(9)}]
    ours = {"serverId": 580, "allianceId": "us"}
    event = {"st": ms(0), "userScore": {"uid": ME}, "vsAllianceInfo": [ours, {"serverId": 566}]}
    cities = [
        {"aId": "us", "st": ms(5), "et": ms(6)},
        {"aId": "them", "st": ms(7), "et": ms(8)},
    ]
    rows = [
        _row("init", 0, {"user": {"uid": ME}, "activity": calendar}),
        _row("get.declare.war.info", 1, {"startTime": ms(3), "endTime": ms(4)}),
        _row("alliance.declare.war.get", 2, {"infos": cities}),
        _row("hero.event.info.get", 3, {"activityId": "70005", "eventList": [event]}),
    ]
    windows = event_windows(fold(rows, ME, 273.0, 580))
    asked = [rally_blocked(NOON + timedelta(hours=h, minutes=30), windows) for h in range(9)]
    assert asked == [
        None, "Capital Clash", None, "season war", None, "city war", None, None, None,
    ]  # fmt: skip


def test_free_energy_counts_only_where_ours_would_land() -> None:
    push = [
        _row("push.formation.stamina.update.new", 0, _energy(8)),
        _row("world.march.formation.new", 0.2, {"ownerUid": ME}),
    ]
    ours = fold([*push, _row("user.collect.build.stamina", 5, _energy(133))], ME, 273.0)
    assert ours.energy is not None
    assert ours.energy.amount == 133
    other = fold([*push, _row("user.collect.build.stamina", 5, _energy(180))], ME, 273.0)
    assert other.energy is not None
    assert other.energy.amount == 8


def test_the_journal_is_read_once_and_followed(tmp_path: Path) -> None:
    journal = sqlite3.connect(":memory:")
    journal.execute(
        "create table raw_observations (source_command text, captured_at text,"
        " collected_from_server_id int, payload_json text)"
    )

    def write(server: int, *rows: tuple[str, datetime, str]) -> None:
        for command, at, payload in rows:
            journal.execute(
                "insert into raw_observations values (?, ?, ?, ?)",
                (command, at.isoformat(), server, payload),
            )

    def energy() -> float | None:
        state = follow(journal, tmp_path / "seen.db", ME, 580, 273.0, 0)
        return state.energy.amount if state.energy is not None else None

    assert energy() is None
    push = "push.formation.stamina.update.new"
    march = _row("world.march.formation.new", 0.2, {"ownerUid": ME})
    write(580, _row(push, 0, _energy(80)))
    write(579, march)
    assert energy() is None
    # The march that names the account came after the last look at the journal.
    write(580, march)
    assert energy() == 80
    journal.execute("delete from raw_observations where rowid < 3")
    assert energy() == 80
    # Written anew, it counts from the beginning: nothing known is lost, and
    # what comes after is read.
    journal.execute("delete from raw_observations")
    write(580, _row(push, 60, _energy(30)))
    assert energy() == 80
    write(580, _row("world.march.formation.new", 60.2, {"ownerUid": ME}))
    assert energy() == 30


@pytest.mark.parametrize(
    ("now", "start"),
    [
        # The game's calendar on 2026-12-23: Wed 20:00, Thu 16:00, Fri 12:00.
        (datetime(2026, 12, 24, 0, 36, tzinfo=UTC), datetime(2026, 12, 23, 22, tzinfo=UTC)),
        (datetime(2026, 12, 24, 2, 0, tzinfo=UTC), datetime(2026, 12, 24, 18, tzinfo=UTC)),
        (datetime(2026, 12, 24, 21, 59, tzinfo=UTC), datetime(2026, 12, 24, 18, tzinfo=UTC)),
        (datetime(2026, 12, 24, 22, 0, tzinfo=UTC), datetime(2026, 12, 25, 14, tzinfo=UTC)),
    ],
)
def test_unit_training_comes_back_every_twenty_hours(now: datetime, start: datetime) -> None:
    assert unit_training(now) == (start, start + timedelta(hours=4))


def test_an_opponent_is_learned_from_any_account_of_a_server(tmp_path: Path) -> None:
    journal = sqlite3.connect(":memory:")
    journal.execute(
        "create table raw_observations (source_command text, captured_at text,"
        " collected_from_server_id int, payload_json text)"
    )

    def duel(server: int, other: int, activity: str = "70005") -> None:
        sides = [{"serverId": server, "allianceId": "a"}, {"serverId": other, "allianceId": "b"}]
        payload = {"activityId": activity, "eventList": [{"vsAllianceInfo": sides}]}
        journal.execute(
            "insert into raw_observations values (?, ?, ?, ?)",
            ("hero.event.info.get", NOON.isoformat(), server, json.dumps(payload)),
        )

    def known() -> list[tuple[int, int]]:
        state = follow(journal, tmp_path / "seen.db", ME, 580, 273.0, 0)
        assert state.duel is None  # nobody's score but ours
        return sorted((server, other) for server, other, _ in state.opponents)

    duel(579, 575)
    duel(579, 583)
    duel(580, 577, activity="70001")
    assert known() == [(579, 583)]
    # Kept, though the journal has been read past it.
    duel(580, 566)
    assert known() == [(579, 583), (580, 566)]


def test_event_times_are_taken_only_after_a_login_of_our_alliance() -> None:
    def login(uid: str, alliance: str) -> dict[str, Any]:
        return {"user": {"uid": uid, "allianceId": alliance}}

    def siege(hours: int) -> dict[str, Any]:
        return {"siegeST": int((NOON + timedelta(hours=hours)).timestamp() * 1000)}

    command = "monster.siege.activity.info"
    rows = [
        _row("init", 0, login(ME, "ours")),
        _row(command, 1, siege(1)),
        _row("init", 60, login(OTHER, "theirs")),
        _row(command, 61, siege(5)),
    ]
    assert fold(rows, ME, 273.0).siege_start == NOON + timedelta(hours=1)
    # Another account of our own alliance has our times.
    rows += [_row("init", 90, login(OTHER, "ours")), _row(command, 91, siege(2))]
    assert fold(rows, ME, 273.0).siege_start == NOON + timedelta(hours=2)


def test_what_is_personal_is_taken_only_from_our_own_login() -> None:
    def joins(hours: int) -> dict[str, Any]:
        return {"endTime": int((NOON + timedelta(hours=hours)).timestamp() * 1000)}

    command = "user.create.auto.join.team"
    rows = [
        _row("init", 0, {"user": {"uid": ME, "allianceId": "ours"}}),
        _row(command, 1, joins(3)),
        # An ally's account, reached by the same journal.
        _row("init", 60, {"user": {"uid": OTHER, "allianceId": "ours"}}),
        _row(command, 61, joins(12)),
        _row("zombie.ill.resident", 62, {"residentArr": [{"status": 1}]}),
    ]
    state = fold(rows, ME, 273.0)
    assert state.auto_join_until == NOON + timedelta(hours=3)
    assert state.ill_at is None


def test_an_act_used_by_hand_is_known_from_the_journal() -> None:
    def ms(minutes: int) -> int:
        return int((NOON + timedelta(minutes=minutes)).timestamp() * 1000)

    rows = [
        _row("init", 0, {"user": {"uid": ME}, "residentSkills": [{"id": 1}, {"id": 6}]}),
        _row("use.resident.skill", 5, {"skill": {"id": 1, "endTime": ms(24), "cdTime": ms(360)}}),
        _row("use.resident.skill", 6, {"error": "E1"}),
    ]
    assert fold(rows, ME, 273.0).acts == (
        (1, NOON + timedelta(minutes=24), NOON + timedelta(hours=6)),
        (6, None, None),
    )


def test_the_queues_and_daily_abilities_are_known_from_the_login() -> None:
    def ms(minutes: int) -> int:
        return int((NOON + timedelta(minutes=minutes)).timestamp() * 1000)

    login = {
        "user": {"uid": ME},
        "heroEffectSkills": [{"effectId": 30174, "num": 420, "time": ms(-1440)}],
        "freeModCarData": {"lastResetTime": ms(-900), "useFreeNum": 1},
        "actBossTrans": {"actBossTransTimes": 1},
        "queue_new": [
            {"uuid": 11, "type": 1, "uT": ms(30)},
            {"uuid": 12, "type": 6, "uT": ms(60)},
            {"uuid": 13, "type": 46},
        ],
    }
    state = fold([_row("init", 0, login)], ME, 273.0)
    assert state.hero_used == ((account_state.HERO_GEAR, NOON - timedelta(days=1)),)
    assert state.car_free == (NOON - timedelta(minutes=900), 1)
    assert state.boss_attacks == (1, NOON)
    assert [(q.kind, q.ends) for q in state.queues] == [
        (1, NOON + timedelta(minutes=30)),
        (account_state.RESEARCH, NOON + timedelta(hours=1)),
    ]
    rows = [
        _row("init", 0, login),
        _row("use.hero.effect.skill", 1, {"effectSkill": {"effectId": 30174, "time": ms(1)}}),
        _row("push.act.boss.trans.update", 2, {"actBossTransTimes": 2}),
        _row("queue.finish", 3, {"uuid": 11}),
        _row("user.create.auto.join.team", 4, {"endTime": ms(720)}),
    ]
    state = fold(rows, ME, 273.0)
    assert dict(state.hero_used)[account_state.HERO_GEAR] == NOON + timedelta(minutes=1)
    assert state.boss_attacks == (2, NOON + timedelta(seconds=2))
    assert [q.uuid for q in state.queues] == [12]
    assert state.auto_join_until == NOON + timedelta(hours=12)


def test_the_boss_stands_for_three_hours_after_the_reset_and_every_six() -> None:
    def at(hour: int, minute: int = 0) -> datetime:
        return datetime(2026, 12, 24, hour, minute, tzinfo=UTC)

    assert boss_hours(at(2)) == (at(2), at(5))
    assert boss_hours(at(4, 59)) == (at(2), at(5))
    assert boss_hours(at(5)) == (at(8), at(11))
    assert boss_hours(at(23)) == (at(2) + timedelta(days=1), at(5) + timedelta(days=1))
    # Before the reset it is still the day before.
    assert boss_hours(at(1)) == (at(2), at(5))


def _varint(value: int) -> bytes:
    out = bytearray()
    while value > 0x7F:
        out.append(value & 0x7F | 0x80)
        value >>= 7
    return bytes([*out, value])


def _wire(fields: dict[int, int | str | bytes]) -> bytes:
    out = b""
    for number, value in fields.items():
        if isinstance(value, int):
            out += _varint(number << 3) + _varint(value)
        else:
            raw = value.encode() if isinstance(value, str) else value
            out += _varint(number << 3 | 2) + _varint(len(raw)) + raw
    return out


def _tile(point_id: int, kind: int, inside: dict[int, bytes], server: int = 580) -> str:
    body = _wire({1: point_id, 2: kind, **inside, 103: server})
    return "b64:" + base64.b64encode(body).decode()


def test_the_map_tells_where_the_treasures_and_our_shelter_are(tmp_path: Path) -> None:
    journal = sqlite3.connect(":memory:")
    journal.execute(
        "create table raw_observations (source_command text, captured_at text,"
        " collected_from_server_id int, payload_json text)"
    )
    ends = int((NOON + timedelta(hours=6)).timestamp() * 1000)
    lit = int(NOON.timestamp() * 1000)

    def see(*points: str) -> AccountState:
        row = ("world.get.new", NOON.isoformat(), 580, json.dumps({"points": points}))
        journal.execute("insert into raw_observations values (?, ?, ?, ?)", row)
        return follow(journal, tmp_path / "seen.db", ME, 580, 273.0, 0)

    state = see(
        _tile(431400, 3, {3: _wire({1: ME})}),
        _tile(100100, 3, {3: _wire({1: "somebody else"})}),
        _tile(316448, 29, {101: _wire({1: 7, 2: 1551, 3: ends, 8: 3})}),
        # A statue, and a treasure of another server's map.
        _tile(316450, 29, {101: _wire({1: 8, 2: 1412, 3: ends, 8: 3})}),
        _tile(316452, 29, {101: _wire({1: 9, 2: 1551, 3: ends, 8: 3})}, server=579),
    )
    assert state.home == (399, 431)
    assert state.treasures == (Treasure(7, 446, 315, True, NOON + timedelta(hours=6)),)
    # Lit: open for an hour from then, and it says who has been there.
    seen = {1: 7, 2: 1551, 3: ends, 4: lit, 5: 3600, 7: f"5;{ME}", 8: 2}
    state = see(_tile(316448, 29, {101: _wire(seen)}))
    assert state.treasures == (Treasure(7, 446, 315, False, NOON + timedelta(hours=1), ("5", ME)),)


def test_energy_we_counted_ourselves_holds_until_the_game_says_more(tmp_path: Path) -> None:
    journal = sqlite3.connect(":memory:")
    journal.execute(
        "create table raw_observations (source_command text, captured_at text,"
        " collected_from_server_id int, payload_json text)"
    )

    def energy(*rows: tuple[str, datetime, str]) -> float | None:
        for command, at, payload in rows:
            journal.execute(
                "insert into raw_observations values (?, ?, ?, ?)",
                (command, at.isoformat(), 580, payload),
            )
        state = follow(journal, tmp_path / "seen.db", ME, 580, 273.0, 0)
        return state.energy.amount if state.energy is not None else None

    push, march = "push.formation.stamina.update.new", "world.march.formation.new"
    assert energy(_row(push, 0, _energy(80)), _row(march, 0.2, {"ownerUid": ME})) == 80
    at = _row(push, 60, {})[1]
    remember_energy(tmp_path / "seen.db", Energy(70, at), at)
    assert energy() == 70
    assert energy(_row(push, 90, _energy(55)), _row(march, 90.2, {"ownerUid": ME})) == 55


def test_the_radar_says_how_full_its_store_is() -> None:
    at = datetime(2026, 12, 24, 3, tzinfo=UTC)
    refill = datetime(2026, 12, 24, 10, tzinfo=UTC)
    opened = {"detectInfo": {"eventNum": 18, "nextRefreshTime": refill.timestamp() * 1000}}
    rows = [(account_state.RADAR, at, json.dumps(p)) for p in (opened, {"errorCode": "1"})]
    state = account_state.fold(rows, "7", 273.0)
    assert state.radar == account_state.Radar(18, refill, at)


def test_an_ill_resident_is_news_until_the_potion_was_used() -> None:
    at = datetime(2026, 12, 24, 3, tzinfo=UTC)
    ill = (account_state.ILL, at, json.dumps({"residentArr": [{"status": 1}]}))
    nobody = (account_state.ILL, at + timedelta(minutes=1), json.dumps({"residentArr": []}))
    potion = {"skill": {"id": 3, "endTime": 0, "cdTime": 1798100000000}}
    healed = (account_state.ACT_USED, at + timedelta(minutes=2), json.dumps(potion))
    assert account_state.fold([ill, nobody], "7", 273.0).ill_at == at
    state = account_state.fold([ill, nobody, healed], "7", 273.0)
    assert state.ill_at is None
    # The game's third act is the second card down.
    assert [card for card, *_ in state.acts] == [2]
    # Its second is Resource Allocation, seen on 2026-12-24, and heals nobody.
    other = (account_state.ACT_USED, at, json.dumps({"skill": {"id": 2, "cdTime": 1}}))
    assert account_state.fold([ill, other], "7", 273.0).ill_at == at


def test_another_account_in_the_window_starts_from_nothing(tmp_path: Path) -> None:
    kept = tmp_path / "seen.db"
    # From before the file said whose it is: it keeps what it has.
    remember_energy(kept, Energy(50, NOON, 273.0), NOON)
    assert not changed_hands(kept, "1", 580)
    assert not changed_hands(kept, "1", 580)

    def energies() -> int:
        with closing(sqlite3.connect(kept)) as conn:
            return int(conn.execute("select count(*) from own_energy").fetchone()[0])

    assert energies() == 1
    for uid, server in (("1", 579), ("2", 579)):
        remember_energy(kept, Energy(50, NOON, 273.0), NOON)
        assert changed_hands(kept, uid, server)
        assert energies() == 0
        assert not changed_hands(kept, uid, server)


def test_a_schedule_can_forget(tmp_path: Path) -> None:
    schedule = Schedule(tmp_path / "s.db")
    for _ in range(3):
        schedule.failed("a", 0.0, "lost")
    schedule.record("a", 0.0, ok=False, detail="lost")
    schedule.forget()
    assert schedule.is_due("a", 0.0)
    assert schedule.last_runs() == {}
