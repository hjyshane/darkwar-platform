"""How fast a squad walks, from the world marches the map draws (0394)."""

from __future__ import annotations

from typing import Any

from dw_collector.models import Observation
from dw_collector.normalize import march_speeds, world_trucks
from tests.conftest import load_observation

FIXTURE = "push.world.march.world.get.new/march_speeds_v1.json"
NULLS = "push.world.march.world.get.new/march_speeds_nulls_v1.json"


def _speeds(rows: list[Any]) -> list[Any]:
    return [r for r in rows if r.target_table == "player_march_speeds"]


def _march(index: int = 0, **changes: Any) -> dict[str, Any]:
    march = dict(load_observation(FIXTURE).payload["marchInfos"][index])
    march.update(changes)
    return march


def _observation(command: str, payload: dict[str, Any]) -> Observation:
    base = load_observation(FIXTURE)
    return base.model_copy(update={"source_command": command, "payload": payload})


def test_only_marches_on_the_move_of_type_0_or_1_give_a_row() -> None:
    rows = _speeds(world_trucks.normalize_viewport_marches(load_observation(FIXTURE)))
    got = sorted((r.row["game_uid"], r.row["march_type"], r.row["speed"]) for r in rows)
    # Alpha's reinforcement (drawn twice: one row) and rally join; Bravo
    # walking home beaten. Charlie gathers (status 3), Delta's march is type 13.
    assert got == [
        (9100000001000580, 0, 0.6359999775886536),
        (9100000001000580, 1, 1.7087999582290649),
        (9100000002000581, 0, 0.8999999761581421),
    ]


def test_a_row_carries_the_leg_and_the_formation() -> None:
    rows = _speeds(world_trucks.normalize_viewport_marches(load_observation(FIXTURE)))
    (leg,) = [r for r in rows if r.row["march_uuid"] == "1448573405000000010"]
    assert leg.row["formation_uuid"] == "1357000000000000011"
    assert leg.row["march_status"] == 1
    assert (leg.row["from_pos"], leg.row["to_pos"]) == (438405, 441400)
    assert leg.row["started_at"] == "2026-12-11T14:40:00+00:00"
    assert leg.row["parser_version"] == march_speeds.PARSER_VERSION
    assert leg.row["raw"]["targetPos"] == 441400
    assert "headSkinId" not in leg.row["raw"]


def test_a_row_is_the_owner_s_and_on_the_owner_s_server() -> None:
    rows = _speeds(world_trucks.normalize_viewport_marches(load_observation(FIXTURE)))
    (bravo,) = [r for r in rows if r.row["game_uid"] == 9100000002000581]
    assert bravo.row["server_id"] == 581
    assert bravo.row["collected_from_server_id"] == 580
    assert bravo.entity_refs["player"] == {
        "game_uid": 9100000002000581,
        "server_id": 581,
        "name": "Bravo",
    }


def test_both_pushes_key_one_leg_alike() -> None:
    march = _march()
    viewport = _speeds(
        world_trucks.normalize_viewport_marches(
            _observation("push.world.march.world.get.new", {"marchInfos": [march]})
        )
    )
    own = _speeds(world_trucks.normalize_march(_observation("push.world.march.new", march)))
    assert len(viewport) == len(own) == 1
    assert viewport[0].idempotency_key == own[0].idempotency_key


def test_the_key_is_the_leg_not_the_moment_it_was_drawn() -> None:
    first = march_speeds.speed_rows(load_observation(FIXTURE), _march())
    later = load_observation(FIXTURE).model_copy(
        update={"observation_id": load_observation(NULLS).observation_id}
    )
    again = march_speeds.speed_rows(later, _march(endTime=1797000099999, inBattle=True))
    assert first[0].idempotency_key == again[0].idempotency_key
    other_leg = march_speeds.speed_rows(load_observation(FIXTURE), _march(startTime=1797000500000))
    assert other_leg[0].idempotency_key != first[0].idempotency_key


def test_unknown_fields_are_null_not_guessed() -> None:
    (row,) = _speeds(world_trucks.normalize_viewport_marches(load_observation(NULLS)))
    assert row.row["formation_uuid"] is None
    assert row.row["from_pos"] is None
    assert row.row["to_pos"] == 441400
    assert row.row["started_at"] is None
    assert row.row["speed"] == 1.0
    assert row.entity_refs["player"]["name"] is None


def test_malformed_marches_give_nothing() -> None:
    obs = load_observation(FIXTURE)
    bad: list[object] = [
        None,
        "march",
        _march(uuid=None),
        _march(uuid="not a number"),
        _march(ownerUid=0),
        _march(speed=0),
        _march(speed=True),
        _march(speed="0.6"),
        _march(status=True),
        _march(type=None),
    ]
    for march in bad:
        assert march_speeds.speed_rows(obs, march) == [], march
