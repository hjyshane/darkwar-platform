"""When a server's Oni King fight is (0446)."""

from __future__ import annotations

from typing import Any

import pytest
from pydantic import ValidationError

from dw_collector import registry
from dw_collector.models import Observation
from dw_collector.normalize import oni_king_times
from tests.conftest import load_observation

COMMAND = "get.ghost.king.activity.info"


def _with(observation: Observation, **payload: Any) -> Observation:
    return observation.model_copy(update={"payload": {**observation.payload, **payload}})


def test_registered() -> None:
    assert registry.get(COMMAND) is oni_king_times.normalize_oni_king_info


def test_a_scheduled_fight_is_one_row_for_the_server_that_was_read() -> None:
    rows = oni_king_times.normalize_oni_king_info(load_observation(f"{COMMAND}/scheduled_v1.json"))

    assert [r.target_table for r in rows] == ["oni_king_times"]
    row = rows[0].row
    assert row["server_id"] == 579
    assert row["starts_at"] == "2026-12-27T09:00:00+00:00"
    assert row["ends_at"] == "2026-12-27T09:30:00+00:00"
    assert row["raw"] == {"battleStartTime": 1798362000000, "battleEndTime": 1798363800000}


@pytest.mark.parametrize("name", ["unset_v1", "off_week_v1"])
def test_a_fight_nobody_scheduled_writes_nothing(name: str) -> None:
    observation = load_observation(f"{COMMAND}/{name}.json")

    assert oni_king_times.normalize_oni_king_info(observation) == []


def test_a_start_with_no_end_writes_nothing() -> None:
    observation = load_observation(f"{COMMAND}/scheduled_v1.json")

    assert oni_king_times.normalize_oni_king_info(_with(observation, battleEndTime=0)) == []


def test_a_time_that_is_not_a_number_is_refused() -> None:
    with pytest.raises(ValidationError):
        oni_king_times.normalize_oni_king_info(load_observation(f"{COMMAND}/malformed_v1.json"))


def test_the_same_fight_read_again_is_the_same_row() -> None:
    """Every login asks, and `result` turns to 1 once the king is beaten:
    neither makes another fight."""
    observation = load_observation(f"{COMMAND}/scheduled_v1.json")
    again = _with(observation, _id=99, _time=1, result=1)

    first = oni_king_times.normalize_oni_king_info(observation)[0]
    second = oni_king_times.normalize_oni_king_info(again)[0]

    assert first.idempotency_key == second.idempotency_key


def test_a_moved_fight_and_another_servers_fight_are_other_rows() -> None:
    observation = load_observation(f"{COMMAND}/scheduled_v1.json")
    moved = _with(observation, battleStartTime=1798365600000, battleEndTime=1798367400000)
    other = observation.model_copy(update={"collected_from_server_id": 580})

    keys = {
        oni_king_times.normalize_oni_king_info(o)[0].idempotency_key
        for o in (observation, moved, other)
    }

    assert len(keys) == 3
