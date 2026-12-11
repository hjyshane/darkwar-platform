"""rank.get type 17 -- the Zombie Siege personal board (0383)."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from dw_collector import pipeline, registry
from dw_collector.normalize import siege_rank
from tests.conftest import load_observation

BOARD = "rank.get/siege_board_v1.json"
NULLS = "rank.get/siege_board_nulls_v1.json"
MALFORMED = "rank.get/siege_board_malformed_v1.json"
ALLIANCE_BOARD = "rank.get/alliance_board_v1.json"
UNKNOWN_BOARD = "rank.get/unknown_board_v1.json"


def _players(observation):  # type: ignore[no-untyped-def]
    """The per-player rows; every read also leaves one read row."""
    return [r for r in siege_rank.normalize(observation) if r.target_table == "siege_scores"]


def test_registered() -> None:
    assert registry.get("rank.get") is siege_rank.normalize


def test_every_player_on_the_board_is_a_row() -> None:
    rows = _players(load_observation(BOARD))

    assert len(rows) == 31
    assert {r.target_table for r in rows} == {"siege_scores"}
    assert [r.row["rank"] for r in rows[:5]] == [1, 2, 3, 4, 5]
    assert [r.row["score"] for r in rows[:3]] == [1867792, 1844728, 1673712]
    # Best first, as the game lists it.
    scores = [r.row["score"] for r in rows]
    assert scores == sorted(scores, reverse=True)
    assert rows[0].row["game_uid"] == 9409201957000580
    assert rows[0].entity_refs["player"]["name"] == "Player001"
    # The siege day is the game day of the read (02:00 UTC turnover).
    assert {r.row["held_on"] for r in rows} == {"2026-12-10"}
    assert rows[0].row["parser_version"] == siege_rank.PARSER_VERSION


def test_server_is_where_the_player_is_now() -> None:
    """A player who migrated in keeps the home server in the uid; serverId wins."""
    migrant = _players(load_observation(BOARD))[-1]

    assert str(migrant.row["game_uid"]).endswith("578")
    assert migrant.row["server_id"] == 580
    assert migrant.entity_refs["player"]["server_id"] == 580


def test_every_read_leaves_one_read_row() -> None:
    rows = siege_rank.normalize(load_observation(BOARD))
    reads = [r for r in rows if r.target_table == "siege_score_reads"]

    assert len(reads) == 1
    assert reads[0].row["entries"] == 31
    assert reads[0].row["top_score"] == 1867792
    assert reads[0].row["held_on"] == "2026-12-10"
    assert reads[0].entity_refs == {}


def test_optional_fields_absent() -> None:
    rows = _players(load_observation(NULLS))

    assert [r.row["rank"] for r in rows] == [None, None]
    assert rows[0].entity_refs["player"]["name"] is None
    # No serverId: the uid's home server is all there is.
    assert [r.row["server_id"] for r in rows] == [580, 578]
    # A zero score is a player on the board, not a missing one.
    assert rows[1].row["score"] == 0


def test_malformed_entry_is_rejected() -> None:
    with pytest.raises(ValidationError):
        siege_rank.normalize(load_observation(MALFORMED))


def test_other_board_types_are_not_stored() -> None:
    """Type 18 is the siege's ALLIANCE board; it is not this table's."""
    assert siege_rank.normalize(load_observation(ALLIANCE_BOARD)) == []


def test_another_board_is_not_held_to_the_siege_schema() -> None:
    """Type 14 has a full rankArr whose entries carry no `score`.

    Validating it as a siege board raised, and both ingest and live capture
    drop an observation whose normalizer raises a ValidationError: the read
    would have vanished from the journal, where it was kept before 0383.
    """
    observation = load_observation(UNKNOWN_BOARD)
    assert observation.payload["type"] == 14
    assert observation.payload["rankArr"]
    assert all("score" not in entry for entry in observation.payload["rankArr"])
    assert siege_rank.normalize(observation) == []
    assert pipeline.observe(observation) == []


def test_a_board_without_a_type_is_skipped() -> None:
    observation = load_observation(UNKNOWN_BOARD)
    payload = {k: v for k, v in observation.payload.items() if k != "type"}
    assert siege_rank.normalize(observation.model_copy(update={"payload": payload})) == []


def test_replay_produces_the_same_keys() -> None:
    first = siege_rank.normalize(load_observation(BOARD))
    second = siege_rank.normalize(load_observation(BOARD))

    assert [r.idempotency_key for r in first] == [r.idempotency_key for r in second]
    keys = [r.idempotency_key for r in first]
    assert len(set(keys)) == len(keys)


def test_key_follows_the_payload_not_the_parser_version(monkeypatch: pytest.MonkeyPatch) -> None:
    before = [r.idempotency_key for r in siege_rank.normalize(load_observation(BOARD))]
    monkeypatch.setattr(siege_rank, "PARSER_VERSION", "9.9.9")
    after = [r.idempotency_key for r in siege_rank.normalize(load_observation(BOARD))]

    assert before == after


def test_a_moved_score_is_a_new_row() -> None:
    observation = load_observation(BOARD)
    payload = dict(observation.payload)
    entries = [dict(e) for e in payload["rankArr"]]
    entries[0]["score"] += 1
    payload["rankArr"] = entries
    moved = observation.model_copy(update={"payload": payload})

    before = _players(observation)
    after = _players(moved)
    assert before[0].idempotency_key != after[0].idempotency_key
    assert before[1].idempotency_key == after[1].idempotency_key
