"""The monthly pass a world march shows: the pass frame and the pass vehicle (0391)."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from dw_collector.models import Observation
from dw_collector.normalize import pass_sightings, world_trucks
from tests.conftest import load_observation

FIXTURE = "push.world.march.world.get.new/pass_skins_v1.json"
PASS_END = datetime(2026, 12, 23, 2, 0, tzinfo=UTC).isoformat()


def _sightings(rows: list[Any]) -> list[Any]:
    return [r for r in rows if r.target_table == "player_pass_sightings"]


def _observation(command: str, payload: dict[str, Any]) -> Observation:
    base = load_observation(FIXTURE)
    return base.model_copy(update={"source_command": command, "payload": payload})


def _march(**changes: Any) -> dict[str, Any]:
    march = dict(load_observation(FIXTURE).payload["marchInfos"][0])
    march.update(changes)
    return march


def test_the_viewport_push_gives_one_row_per_owner_and_evidence() -> None:
    rows = _sightings(world_trucks.normalize_viewport_marches(load_observation(FIXTURE)))
    got = sorted((r.row["game_uid"], r.row["evidence"]) for r in rows)
    # Alpha shows both (drawn twice: still one row each); Bravo drives the
    # vehicle in another frame; Charlie wears the frame in another vehicle;
    # Delta shows neither.
    assert got == [
        (9100000001000580, "frame"),
        (9100000001000580, "vehicle"),
        (9100000002000580, "vehicle"),
        (9100000003000581, "frame"),
    ]
    alpha = [r for r in rows if r.row["game_uid"] == 9100000001000580]
    assert {r.row["expires_at"] for r in alpha} == {PASS_END}


def test_a_row_is_the_owner_s_and_on_the_owner_s_server() -> None:
    rows = _sightings(world_trucks.normalize_viewport_marches(load_observation(FIXTURE)))
    (charlie,) = [r for r in rows if r.row["game_uid"] == 9100000003000581]
    assert charlie.row["server_id"] == 581
    assert charlie.row["collected_from_server_id"] == 580
    assert charlie.entity_refs["player"] == {
        "game_uid": 9100000003000581,
        "server_id": 581,
        "name": "Charlie",
    }
    assert charlie.row["raw"] == {
        "ownerUid": "9100000003000581",
        "headSkinId": 20002,
        "headSkinET": 1798596000000,
    }
    assert charlie.row["parser_version"] == pass_sightings.PARSER_VERSION
    assert charlie.row["snapshot_id"]


def test_both_pushes_key_one_sighting_the_same() -> None:
    """The same march reaches us as push.world.march.new and inside a viewport
    push: one fact, one key."""
    march = _march()
    single = _sightings(world_trucks.normalize_march(_observation("push.world.march.new", march)))
    viewport = _sightings(
        world_trucks.normalize_viewport_marches(
            _observation("push.world.march.world.get.new", {"marchInfos": [march]})
        )
    )
    assert sorted(r.idempotency_key for r in single) == sorted(r.idempotency_key for r in viewport)
    assert len(single) == 2


def test_a_redraw_is_the_same_row_and_a_renewal_is_a_new_one() -> None:
    first = pass_sightings.sighting_rows(load_observation(FIXTURE), _march(startPos=1, status=3))
    redrawn = pass_sightings.sighting_rows(load_observation(FIXTURE), _march(startPos=2, status=1))
    assert [r.idempotency_key for r in first] == [r.idempotency_key for r in redrawn]
    renewed = pass_sightings.sighting_rows(
        load_observation(FIXTURE),
        _march(headSkinET=1800583200000, skinExpireTime=1800583200000),
    )
    assert not {r.idempotency_key for r in first} & {r.idempotency_key for r in renewed}


def test_other_skins_and_sentinels_say_nothing() -> None:
    observation = load_observation(FIXTURE)
    for march in (
        _march(headSkinId=20051, skinId=40030),
        _march(headSkinET=0, skinExpireTime=-1),
        _march(headSkinET=1797991200, skinExpireTime=None),  # seconds: not a skin expiry
        _march(headSkinId=True, skinId="40016", skinExpireTime="1797991200000"),
    ):
        assert pass_sightings.sighting_rows(observation, march) == []


def test_a_march_without_a_usable_owner_is_skipped() -> None:
    observation = load_observation(FIXTURE)
    for owner in (None, "", 0, "abc", "580", True):
        assert pass_sightings.sighting_rows(observation, _march(ownerUid=owner)) == []
    assert pass_sightings.sighting_rows(observation, "junk") == []


def test_trucks_still_come_out_beside_the_sightings() -> None:
    rows = world_trucks.normalize_viewport_marches(
        load_observation("push.world.march.world.get.new/truck_marches_v1.json")
    )
    assert any(r.target_table == "world_truck_snapshots" for r in rows)
