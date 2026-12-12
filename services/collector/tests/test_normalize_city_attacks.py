"""Marches aimed at a player's city - attacks, scouts, rallies (0397)."""

from __future__ import annotations

from typing import Any

from dw_collector.models import Observation
from dw_collector.normalize import city_attacks, world_trucks
from tests.conftest import load_observation

FIXTURE = "push.world.march.world.get.new/city_attacks_v1.json"
NULLS = "push.world.march.world.get.new/city_attacks_nulls_v1.json"
MALFORMED = "push.world.march.world.get.new/city_attacks_malformed_v1.json"


def _attacks(rows: list[Any]) -> list[Any]:
    return [r for r in rows if r.target_table == "world_attack_marches"]


def _march(index: int = 0, **changes: Any) -> dict[str, Any]:
    march = dict(load_observation(FIXTURE).payload["marchInfos"][index])
    march.update(changes)
    return march


def _observation(command: str, payload: dict[str, Any], **changes: Any) -> Observation:
    base = load_observation(FIXTURE)
    return base.model_copy(update={"source_command": command, "payload": payload, **changes})


def test_only_marches_aimed_at_a_city_give_a_row() -> None:
    rows = _attacks(world_trucks.normalize_viewport_marches(load_observation(FIXTURE)))
    got = sorted((r.row["march_uuid"], r.row["kind"]) for r in rows)
    # The attack (drawn twice: one row), the scout and the rally. Gathering
    # (0, 1), reinforcing (0, 3) and a truck (15) are not kept.
    assert got == [
        ("1446000000000000001", "attack"),
        ("1446000000000000002", "scout"),
        ("1446000000000000003", "rally"),
    ]


def test_an_attack_row_names_the_city_and_who_hit_it() -> None:
    rows = _attacks(world_trucks.normalize_viewport_marches(load_observation(FIXTURE)))
    (attack,) = [r for r in rows if r.row["kind"] == "attack"]
    row = attack.row
    assert row["target_uuid"] == 1357000000000000501
    assert row["server_id"] == 580
    assert row["collected_from_server_id"] == 580
    assert (row["march_type"], row["march_target"], row["march_status"]) == (0, 11, 1)
    assert row["owner_game_uid"] == 9200000001000585
    assert row["owner_name"] == "Raider"
    assert row["owner_alliance_code"] == "ENM"
    assert row["owner_alliance_name"] == "Enemy Alliance"
    assert row["owner_server_id"] == 585
    assert (row["from_pos"], row["target_pos"]) == (434426, 434426)
    assert row["army_weight"] == 37438486
    assert row["in_battle"] is True
    # The first drawing: endTime 0 is no end yet.
    assert row["ends_at"] is None
    assert row["started_at"] == "2026-12-05T02:00:22.371000+00:00"
    assert row["parser_version"] == city_attacks.PARSER_VERSION
    assert row["raw"]["targetUuid"] == 1357000000000000501
    assert "allianceUid" not in row["raw"]


def test_a_rally_carries_the_moment_it_sets_off() -> None:
    rows = _attacks(world_trucks.normalize_viewport_marches(load_observation(FIXTURE)))
    (rally,) = [r for r in rows if r.row["kind"] == "rally"]
    assert rally.row["march_status"] == 6
    assert rally.row["target_uuid"] == 1357000000000000502
    assert rally.row["ends_at"] == "2026-12-05T02:11:34.042000+00:00"


def test_a_scout_has_no_army() -> None:
    rows = _attacks(world_trucks.normalize_viewport_marches(load_observation(FIXTURE)))
    (scout,) = [r for r in rows if r.row["kind"] == "scout"]
    assert scout.row["army_weight"] == 0
    assert scout.row["owner_game_uid"] == 9200000002000587
    assert scout.row["owner_server_id"] == 585


def test_both_pushes_key_one_march_alike() -> None:
    march = _march()
    viewport = _attacks(
        world_trucks.normalize_viewport_marches(
            _observation("push.world.march.world.get.new", {"marchInfos": [march]})
        )
    )
    own = _attacks(world_trucks.normalize_march(_observation("push.world.march.new", march)))
    assert len(viewport) == len(own) == 1
    assert viewport[0].idempotency_key == own[0].idempotency_key


def test_the_key_is_the_march_not_the_moment_it_was_drawn() -> None:
    """Gathering, marching and fighting are one rally: one row, the first sighting."""
    first = city_attacks.attack_rows(load_observation(FIXTURE), _march(3))
    later = city_attacks.attack_rows(
        load_observation(FIXTURE).model_copy(
            update={"captured_at": load_observation(FIXTURE).captured_at.replace(minute=9)}
        ),
        _march(3, status=1, startTime=1796436694042, endTime=1796436720000, inBattle=True),
    )
    assert len(first) == len(later) == 1
    assert first[0].idempotency_key == later[0].idempotency_key


def test_another_march_at_the_same_city_is_another_row() -> None:
    one = city_attacks.attack_rows(load_observation(FIXTURE), _march())
    two = city_attacks.attack_rows(load_observation(FIXTURE), _march(uuid=1446000000000000099))
    assert one[0].idempotency_key != two[0].idempotency_key


def test_the_key_hashes_the_raw_march_not_the_row() -> None:
    """A parser version bump must not mint new keys for old marches."""
    march = _march()
    before = city_attacks.attack_rows(load_observation(FIXTURE), march)[0].idempotency_key
    original = city_attacks.PARSER_VERSION
    try:
        city_attacks.PARSER_VERSION = "9.9.9"
        after = city_attacks.attack_rows(load_observation(FIXTURE), march)[0].idempotency_key
    finally:
        city_attacks.PARSER_VERSION = original
    assert before == after


def test_optional_fields_fall_back_or_stay_null() -> None:
    rows = _attacks(world_trucks.normalize_viewport_marches(load_observation(NULLS)))
    # No target id, no owner: nothing to tie to a city or to a player.
    (only,) = rows
    row = only.row
    assert row["march_uuid"] == "1446000000000000007"
    # No targetServer: the map's server. No originServer: the uid's suffix.
    assert row["server_id"] == 580
    assert row["owner_server_id"] == 586
    assert row["owner_name"] is None
    assert row["owner_alliance_code"] is None
    assert row["owner_alliance_name"] is None
    assert row["target_pos"] is None
    assert row["from_pos"] is None
    assert row["army_weight"] is None
    assert row["in_battle"] is None
    assert row["started_at"] is None
    assert row["ends_at"] is None


def test_malformed_marches_are_skipped_not_raised() -> None:
    rows = _attacks(world_trucks.normalize_viewport_marches(load_observation(MALFORMED)))
    # Only the march whose numbers came as digit strings is read; a list for a
    # type, a bool for a uuid, a negative target and a server name are not.
    (only,) = rows
    assert only.row["march_uuid"] == "1446000000000000013"
    assert only.row["target_uuid"] == 1357000000000000505
    assert only.row["army_weight"] is None
    assert only.row["in_battle"] is None


def test_attack_rows_ignores_what_is_not_a_march() -> None:
    assert city_attacks.attack_rows(load_observation(FIXTURE), None) == []
    assert city_attacks.attack_rows(load_observation(FIXTURE), ["a", "list"]) == []
    assert city_attacks.attack_rows(load_observation(FIXTURE), {}) == []


def test_the_same_observation_twice_gives_the_same_keys() -> None:
    first = _attacks(world_trucks.normalize_viewport_marches(load_observation(FIXTURE)))
    second = _attacks(world_trucks.normalize_viewport_marches(load_observation(FIXTURE)))
    assert [r.idempotency_key for r in first] == [r.idempotency_key for r in second]
    assert len({r.idempotency_key for r in first}) == len(first)
