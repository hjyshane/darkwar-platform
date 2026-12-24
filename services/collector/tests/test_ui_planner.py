"""The owner's rules for when a routine may act, and what the journal says of an account."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

from dw_collector.ui_worker.account_state import fold, follow
from dw_collector.ui_worker.auto import event_windows
from dw_collector.ui_worker.planner import (
    MONDAY,
    SATURDAY,
    WEDNESDAY,
    Energy,
    Window,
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
