"""Whom each side of the Alliance Duel faces, and the kill day's hours (0423)."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from dw_collector import registry
from dw_collector.models import Observation
from dw_collector.normalize import duel_matchups
from tests.conftest import load_observation

COMMAND = "hero.event.info.get"


def _load(name: str) -> Observation:
    return load_observation(f"{COMMAND}/{name}.json")


def test_registered() -> None:
    assert registry.get(COMMAND) is duel_matchups.normalize


def test_each_side_gets_a_row_naming_the_other() -> None:
    rows = duel_matchups.normalize(_load("duel_v1"))

    assert {r.target_table for r in rows} == {"duel_matchups"}
    assert len({r.idempotency_key for r in rows}) == 2
    faces = {r.row["server_id"]: r.row for r in rows}
    assert {s: r["opponent_server_id"] for s, r in faces.items()} == {579: 583, 583: 579}
    ours = faces[579]
    assert ours["alliance_code"] == "AAA"
    assert ours["opponent_code"] == "BBB"
    assert ours["opponent_name"] == "Bravo"
    assert ours["opponent_external_id"] == "0000000000000000000000000000a583"
    # The kill day: Saturday 02:00 to Sunday 02:00 UTC.
    assert ours["fight_starts_at"] == "2026-12-26T02:00:00+00:00"
    assert ours["fight_ends_at"] == "2026-12-27T02:00:00+00:00"
    # The reader's uid and score are not this table's business.
    assert "userScore" not in ours["raw"]


def test_reading_it_again_with_another_score_is_the_same_pairing() -> None:
    first = _load("duel_v1")
    again = first.model_copy(deep=True)
    again.payload["eventList"][0]["userScore"]["score"] = "9999999"
    again.payload["eventList"][0]["vsAllianceInfo"][1]["alName"] = "Renamed"
    # The payload lists the reader's side first; the other account sees it swapped.
    again.payload["eventList"][0]["vsAllianceInfo"].reverse()

    assert {r.idempotency_key for r in duel_matchups.normalize(first)} == {
        r.idempotency_key for r in duel_matchups.normalize(again)
    }


def test_a_new_opponent_or_a_new_week_is_a_new_row() -> None:
    first = _load("duel_v1")
    week = first.model_copy(deep=True)
    week.payload["eventList"][0]["fightStartTime"] += 7 * 86_400_000
    other = first.model_copy(deep=True)
    other.payload["eventList"][0]["vsAllianceInfo"][1]["serverId"] = 566

    keys = {r.idempotency_key for r in duel_matchups.normalize(first)}
    assert keys.isdisjoint(r.idempotency_key for r in duel_matchups.normalize(week))
    assert keys.isdisjoint(r.idempotency_key for r in duel_matchups.normalize(other))


def test_a_duel_with_no_opponent_yet_writes_nothing() -> None:
    assert duel_matchups.normalize(_load("duel_nulls_v1")) == []


def test_other_activities_of_the_command_write_nothing() -> None:
    observation = _load("duel_malformed_v1")
    observation.payload["activityId"] = "100004"

    assert duel_matchups.normalize(observation) == []


def test_a_side_without_a_server_is_refused() -> None:
    with pytest.raises(ValidationError):
        duel_matchups.normalize(_load("duel_malformed_v1"))
