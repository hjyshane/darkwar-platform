"""The times the alliance chose for the siege, Frankie and Black Gold.

What this pins: the numbers the alliance set on 2026-10-08 come out as the
server-time clock the members read (server time is UTC-2, so the game's
"00:30" is 02:30 UTC). The siege fixture is the real response of that day,
the boss one has the members' own damage removed.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from dw_collector import registry
from dw_collector.normalize import alliance_event_times, black_gold_activity
from tests.conftest import load_observation

SIEGE = "monster.siege.activity.info/siege_v1.json"
BOSS = "get.alliance.boss.activity.info.new/boss_v1.json"
WAR = "get.declare.war.info/war_v1.json"
CITY_WARS = "alliance.declare.war.get/declarations_v1.json"
BLACK_GOLD = "dragon.activity.info/team_a_not_yet_fought_v1.json"
SERVER = timedelta(hours=-2)


def server_clock(iso: str) -> str:
    """`MM-DD HH:MM` on the clock the members read."""
    return (datetime.fromisoformat(iso).astimezone(UTC) + SERVER).strftime("%m-%d %H:%M")


def test_registered() -> None:
    assert registry.get("monster.siege.activity.info") is alliance_event_times.normalize_siege
    assert (
        registry.get("get.alliance.boss.activity.info.new") is alliance_event_times.normalize_boss
    )


def test_the_war_is_read_before_it_is_fought_and_names_no_event() -> None:
    observation = load_observation(WAR)
    (row,) = alliance_event_times.normalize_war(observation)

    assert registry.get("get.declare.war.info") is alliance_event_times.normalize_war
    assert row.target_table == "alliance_event_times"
    assert (row.row["event_key"], row.row["slot"]) == ("alliance_war", 1)
    assert server_clock(row.row["starts_at"]) == "12-22 20:00"
    assert server_clock(row.row["ends_at"]) == "12-22 21:00"
    assert datetime.fromisoformat(row.row["starts_at"]) > observation.captured_at
    assert row.entity_refs == {}
    assert row.row["raw"]["avoid_set_at"] == 1700000000123


def test_every_reading_of_a_war_is_its_own_row_and_a_replay_is_not() -> None:
    """An unplaced first reading must not swallow the one that has its login."""
    observation = load_observation(WAR)

    def key(**later: int) -> str:
        at = observation.captured_at + timedelta(**later)
        moved = observation.model_copy(update={"captured_at": at})
        return alliance_event_times.normalize_war(moved)[0].idempotency_key

    first = alliance_event_times.normalize_war(observation)[0].idempotency_key
    assert key() == first
    assert key(minutes=10) != first


def test_a_war_with_little_or_nothing_to_read() -> None:
    (row,) = alliance_event_times.normalize_war(
        load_observation("get.declare.war.info/war_nulls_v1.json")
    )
    assert row.row["ends_at"] is None
    assert row.row["raw"]["avoid_set_at"] is None
    malformed = load_observation("get.declare.war.info/war_malformed_v1.json")
    assert alliance_event_times.normalize_war(malformed) == []


def test_last_seasons_war_is_not_news() -> None:
    """Between seasons the game keeps sending the last war it had."""
    observation = load_observation(WAR)
    stale = observation.model_copy(
        update={"captured_at": observation.captured_at + timedelta(days=30)}
    )
    assert alliance_event_times.normalize_war(stale) == []


def test_every_city_declaration_is_a_row_named_by_who_declared_it() -> None:
    observation = load_observation(CITY_WARS)
    rows = alliance_event_times.normalize_city_wars(observation)

    assert registry.get("alliance.declare.war.get") is alliance_event_times.normalize_city_wars
    assert {r.target_table for r in rows} == {"alliance_event_times"}
    # The slot is the city, so two cities never move each other's entry.
    assert [(r.row["event_key"], r.row["slot"]) for r in rows] == [
        ("city_war", 84),
        ("city_war", 86),
        ("city_war", 9),
        ("city_war", 47),
    ]
    assert len({r.idempotency_key for r in rows}) == 4
    assert server_clock(rows[0].row["starts_at"]) == "11-12 00:00"
    assert server_clock(rows[0].row["ends_at"]) == "11-12 12:00"
    assert datetime.fromisoformat(rows[0].row["starts_at"]) > observation.captured_at
    ids = [info["aId"] for info in observation.payload["infos"]]
    assert [r.row["alliance_external_id"] for r in rows] == ids
    # A reference would make the sync create an alliance for every stranger.
    assert all(r.entity_refs == {} for r in rows)
    assert rows[0].row["raw"]["tag"] == "OURS"


def test_a_declaration_is_one_row_until_the_city_is_declared_on_again() -> None:
    observation = load_observation(CITY_WARS)
    later = observation.model_copy(
        update={"captured_at": observation.captured_at + timedelta(hours=1)}
    )
    keys = [r.idempotency_key for r in alliance_event_times.normalize_city_wars(observation)]
    assert [r.idempotency_key for r in alliance_event_times.normalize_city_wars(later)] == keys

    first = observation.payload["infos"][0]
    again = {"infos": [{**first, "uuid": first["uuid"] + 1}, {**first, "aId": "f" * 32}]}
    others = alliance_event_times.normalize_city_wars(
        observation.model_copy(update={"payload": again})
    )
    # Declared again at the same hour, and by another alliance at the same hour.
    assert len({keys[0], *(r.idempotency_key for r in others)}) == 3


def test_a_declaration_with_little_or_nothing_to_read() -> None:
    (row,) = alliance_event_times.normalize_city_wars(
        load_observation("alliance.declare.war.get/declarations_nulls_v1.json")
    )
    assert row.row["ends_at"] is None
    assert row.row["raw"]["declaration"] is None
    malformed = load_observation("alliance.declare.war.get/declarations_malformed_v1.json")
    assert len(malformed.payload["infos"]) == 8
    assert alliance_event_times.normalize_city_wars(malformed) == []
    for payload in ({"infos": []}, {"infos": None}, {}):
        empty = malformed.model_copy(update={"payload": payload})
        assert alliance_event_times.normalize_city_wars(empty) == []


def test_the_siege_starts_when_the_alliance_said() -> None:
    (row,) = alliance_event_times.normalize_siege(load_observation(SIEGE))

    assert row.target_table == "alliance_event_times"
    assert (row.row["event_key"], row.row["slot"]) == ("zombie_siege", 1)
    assert server_clock(row.row["starts_at"]) == "10-08 11:30"
    # An open siege has no end yet.
    assert row.row["ends_at"] is None
    # Nothing in the response names the alliance: the database resolves it.
    assert row.entity_refs == {}


def test_frankie_has_two_battles_a_day() -> None:
    rows = alliance_event_times.normalize_boss(load_observation(BOSS))

    assert [(r.row["event_key"], r.row["slot"]) for r in rows] == [
        ("bio_mutant", 1),
        ("bio_mutant", 2),
    ]
    assert [server_clock(r.row["starts_at"]) for r in rows] == ["10-08 00:30", "10-08 13:00"]
    assert all(r.row["ends_at"] is not None for r in rows)


def test_a_boss_response_without_battles_writes_nothing() -> None:
    observation = load_observation(BOSS)
    bare = observation.model_copy(update={"payload": {"lastChangeTime": 0}})

    assert alliance_event_times.normalize_boss(bare) == []


def test_a_start_that_is_not_a_date_the_game_meant_writes_nothing() -> None:
    observation = load_observation(SIEGE)
    for value in (0, -5, True, "1791466200000", 17914662):
        payload = {**observation.payload, "siegeST": value}
        assert (
            alliance_event_times.normalize_siege(
                observation.model_copy(update={"payload": payload})
            )
            == []
        )


def test_the_same_pick_is_one_key_however_often_it_is_seen() -> None:
    observation = load_observation(SIEGE)
    later = observation.model_copy(
        update={"captured_at": observation.captured_at + timedelta(hours=1)}
    )
    (a,) = alliance_event_times.normalize_siege(observation)
    (b,) = alliance_event_times.normalize_siege(later)
    moved = {**observation.payload, "siegeST": observation.payload["siegeST"] + 1_800_000}
    (c,) = alliance_event_times.normalize_siege(observation.model_copy(update={"payload": moved}))

    assert a.idempotency_key == b.idempotency_key
    assert c.idempotency_key != a.idempotency_key


def test_two_servers_that_picked_the_same_hour_are_two_rows() -> None:
    """One collector reads accounts on several servers. With one key for both,
    whichever came second was dropped and that alliance got no entry."""
    for fixture, normalize in (
        (SIEGE, alliance_event_times.normalize_siege),
        (BOSS, alliance_event_times.normalize_boss),
    ):
        observation = load_observation(fixture)
        other = observation.model_copy(
            update={"collected_from_server_id": observation.collected_from_server_id + 1}
        )
        ours = {r.idempotency_key for r in normalize(observation)}
        theirs = {r.idempotency_key for r in normalize(other)}
        assert ours and not ours & theirs


def test_black_gold_teams_come_with_the_alliance_that_fields_them() -> None:
    rows = [
        r
        for r in black_gold_activity.normalize(load_observation(BLACK_GOLD))
        if r.target_table == "alliance_event_times"
    ]

    assert {r.row["slot"] for r in rows} == {1, 2}
    assert all(r.row["event_key"] == "black_gold" for r in rows)
    assert all(r.entity_refs["alliance"]["external_id"] for r in rows)
    assert all(r.row["prep_at"] is not None and r.row["ends_at"] is not None for r in rows)
    # The battle opens five minutes after the preparation hour.
    for r in rows:
        opens = datetime.fromisoformat(r.row["starts_at"])
        prep = datetime.fromisoformat(r.row["prep_at"])
        assert opens - prep == timedelta(minutes=5)


def test_teams_whose_opponent_is_not_drawn_yet_still_give_their_times() -> None:
    """The response before the match-up names only our alliance; the opponent is
    `""` in both teams. That used to read as two alliances in common and wrote
    nothing, so the times were missing exactly when they are announced."""
    observation = load_observation("dragon.activity.info/teams_not_matched_yet_v1.json")

    rows = black_gold_activity.normalize(observation)

    schedule = [r for r in rows if r.target_table == "alliance_event_times"]
    assert {r.row["slot"] for r in schedule} == {1, 2}
    # Nothing has been fought: no battle row.
    assert [r for r in rows if r.target_table == "black_money_battle_snapshots"] == []
