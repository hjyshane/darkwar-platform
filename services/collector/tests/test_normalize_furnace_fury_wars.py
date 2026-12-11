"""domain.al.his / domain.al.war.result — the Furnace Fury battles (0388)."""

from __future__ import annotations

from collections import Counter

import pytest
from pydantic import ValidationError

from dw_collector import registry
from dw_collector.normalize import furnace_fury_wars
from tests.conftest import load_observation

# Sanitized stand-ins (sanitize._sanitize_board_alliance): CBFW and its 12-08
# and 12-01 opponents.
OURS = "f8516dc0aa8fbaeee1998d518e36e478"


def history_rows():  # type: ignore[no-untyped-def]
    return furnace_fury_wars.normalize_history(load_observation("domain.al.his/history_v1.json"))


def results_rows():  # type: ignore[no-untyped-def]
    return furnace_fury_wars.normalize_results(
        load_observation("domain.al.war.result/results_v1.json")
    )


def test_registered() -> None:
    assert registry.get("domain.al.his") is furnace_fury_wars.normalize_history
    assert registry.get("domain.al.war.result") is furnace_fury_wars.normalize_results
    assert not registry.wants_request("domain.al.his")


def test_each_battle_is_a_row_per_side() -> None:
    rows = history_rows()

    assert len(rows) == 4
    assert {r.target_table for r in rows} == {"furnace_fury_wars"}
    assert [r.row["alliance_external_id"] == OURS for r in rows] == [True, False, True, False]
    # Each side's own server, not the server the screen was read from.
    assert [r.row["server_id"] for r in rows] == [580, 579, 580, 571]
    assert rows[0].row["opponent_external_id"] == rows[1].row["alliance_external_id"]
    assert rows[0].row["opponent_server_id"] == 579
    assert rows[1].entity_refs["alliance"]["server_id"] == 579
    assert len({r.idempotency_key for r in rows}) == 4


def test_times_are_milliseconds_and_match_the_game() -> None:
    """12-08: 04:00 to 05:00 UTC, decided by the third centre at 04:34:12 — the
    day's member board was read 36 s later. 12-01 went the full hour."""
    latest, _, first, _ = history_rows()

    assert latest.row["started_at"] == "2026-12-08T04:00:00+00:00"
    assert latest.row["ready_at"] == "2026-12-08T04:00:00+00:00"
    assert latest.row["ended_at"] == "2026-12-08T05:00:00+00:00"
    assert latest.row["decided_at"] == "2026-12-08T04:34:12.624000+00:00"
    assert latest.row["knockout"] is True
    assert latest.row["held_on"] == "2026-12-08"
    assert first.row["started_at"] == "2026-12-01T13:00:00+00:00"
    assert first.row["decided_at"] == "2026-12-01T14:00:03.021000+00:00"
    assert first.row["knockout"] is False


def test_a_side_says_how_it_fought() -> None:
    ours, theirs, *_ = history_rows()

    assert (ours.row["attacker"], ours.row["won"]) == (False, False)
    assert (theirs.row["attacker"], theirs.row["won"]) == (True, True)
    assert ours.row["fighters"] == 50
    assert theirs.row["fighters"] == 46
    assert (ours.row["centres_destroyed"], theirs.row["centres_destroyed"]) == (0, 3)
    # Season points: the winner takes, the loser's row says 0.
    assert (ours.row["season_points"], theirs.row["season_points"]) == (0, 1334905)
    assert ours.row["war_score"] == 94250663
    assert ours.row["season_score"] == 13349051
    assert ours.row["rank_change"] == -2
    # The whole battle, both sides, is the raw.
    assert len(ours.row["raw"]["vsInfo"]) == 2


def test_the_two_screens_meet_on_one_key_per_side() -> None:
    """The 12-08 battle is in both lists, sides in opposite order and with
    opposite seasonChangeScore signs; it is still one row per side."""
    history = {r.row["alliance_external_id"]: r for r in history_rows()[:2]}
    results = [r for r in results_rows() if r.row["started_at"] == "2026-12-08T04:00:00+00:00"]
    ours = [r for r in results if r.row["alliance_external_id"] in history]

    assert len(ours) == 2
    for row in ours:
        assert row.idempotency_key == history[row.row["alliance_external_id"]].idempotency_key


def test_the_results_list_is_the_whole_season_group() -> None:
    rows = results_rows()

    assert len(rows) == 20
    assert Counter(r.row["started_at"][11:16] for r in rows) == {
        "04:00": 6,
        "13:00": 12,
        "22:00": 2,
    }
    assert {r.row["server_id"] for r in rows} == {570, 571, 579, 580}
    # The winner comes first in this list.
    assert all(rows[i].row["won"] for i in range(0, 20, 2))


def test_an_empty_history_writes_nothing() -> None:
    observation = load_observation("domain.al.his/history_empty_v1.json")
    assert furnace_fury_wars.normalize_history(observation) == []


def test_missing_optional_fields_are_nulls() -> None:
    rows = furnace_fury_wars.normalize_history(
        load_observation("domain.al.his/history_nulls_v1.json")
    )

    assert len(rows) == 2
    row = rows[0].row
    assert row["decided_at"] is None
    assert row["knockout"] is False
    assert row["attacker"] is None
    assert row["won"] is None
    assert row["fighters"] is None
    # No serverId: the server the screen was read from.
    assert row["server_id"] == 580
    assert rows[0].entity_refs["alliance"]["code"] is None


@pytest.mark.parametrize(
    "fixture",
    ["domain.al.his/history_malformed_v1.json", "domain.al.his/history_one_side_v1.json"],
)
def test_malformed_battles_are_refused(fixture: str) -> None:
    """A start time in seconds would date the battle in 1970; a battle with
    one side has no opponent."""
    with pytest.raises(ValidationError):
        furnace_fury_wars.normalize_history(load_observation(fixture))


def test_reading_the_history_again_keeps_the_keys() -> None:
    first = load_observation("domain.al.his/history_v1.json")
    again = first.model_copy(
        update={
            "observation_id": "00000000-0000-4000-8000-000000038899",
            "captured_at": first.captured_at.replace(minute=46),
        }
    )
    changed = first.model_copy(deep=True)
    changed.payload["warHis"][0]["vsInfo"][0]["alScore"] = 1

    keys = [r.idempotency_key for r in furnace_fury_wars.normalize_history(first)]
    assert keys == [r.idempotency_key for r in furnace_fury_wars.normalize_history(again)]
    changed_keys = [r.idempotency_key for r in furnace_fury_wars.normalize_history(changed)]
    # Both sides of the changed battle hash it (as side or as opponent).
    assert changed_keys[:2] != keys[:2]
    assert changed_keys[2:] == keys[2:]
