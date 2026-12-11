"""domain.al.war.member.score.his — a past battle's member board (0388)."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from dw_collector import registry
from dw_collector.normalize import furnace_fury, furnace_fury_history
from tests.conftest import load_observation

BOARD = "domain.al.war.member.score.his/board_v1.json"


def test_registered_and_wants_its_request() -> None:
    assert registry.get("domain.al.war.member.score.his") is furnace_fury_history.normalize
    assert registry.wants_request("domain.al.war.member.score.his")
    assert not registry.wants_request("al.fight.act.member.score")


def test_every_member_is_a_row_dated_by_the_battle() -> None:
    """Read on 12-11; the request's flag says the 12-08 04:00 UTC battle."""
    rows = furnace_fury_history.normalize(load_observation(BOARD))

    assert len(rows) == 50
    assert {r.target_table for r in rows} == {"furnace_fury_scores"}
    assert {r.row["held_on"] for r in rows} == {"2026-12-08"}
    assert {r.row["source_command"] for r in rows} == {"domain.al.war.member.score.his"}
    assert {r.row["parser_version"] for r in rows} == {furnace_fury_history.PARSER_VERSION}
    # alInfo.attack 2: CBFW defended that battle, as the battle list says.
    assert {r.row["attacker"] for r in rows} == {False}
    assert rows[0].row["score"] == 11057795
    assert sum(r.row["score"] for r in rows) == 814992540
    assert len({r.idempotency_key for r in rows}) == 50


def test_an_unchanged_member_is_the_row_the_day_board_wrote() -> None:
    """The same battle's board read on the day (04:34:48 UTC, 12-08). 46 of 50
    entries are byte-identical; four members changed country or avatar
    version in between, and those are a second row for the same day — the
    readers take the newest per member per day."""
    history = furnace_fury_history.normalize(load_observation(BOARD))
    day = furnace_fury.normalize(
        load_observation("al.fight.act.member.score/board_2026-12-08_v1.json")
    )

    assert {r.row["held_on"] for r in day} == {"2026-12-08"}
    assert {r.row["game_uid"] for r in day} == {r.row["game_uid"] for r in history}
    shared = {r.idempotency_key for r in day} & {r.idempotency_key for r in history}
    assert len(shared) == 46


def test_a_board_without_its_request_writes_nothing() -> None:
    """No request, no battle: the raw stays journalled for a later backfill."""
    observation = load_observation("domain.al.war.member.score.his/board_unpaired_v1.json")
    assert observation.request is None
    assert furnace_fury_history.normalize(observation) == []


def test_a_battle_nobody_fought_is_an_empty_board() -> None:
    observation = load_observation("domain.al.war.member.score.his/board_empty_v1.json")
    assert observation.request is not None
    assert observation.request["flag"] == 1796130000000  # 12-01 13:00 UTC
    assert furnace_fury_history.normalize(observation) == []


@pytest.mark.parametrize(
    "request_update",
    [
        {"flag": 1796702400},  # seconds, not milliseconds
        {"flag": None},
        {"flag": True},
        {"allianceId": "00000000000000000000000000000000"},  # another alliance
    ],
)
def test_a_request_that_cannot_name_the_battle_writes_nothing(
    request_update: dict[str, object],
) -> None:
    observation = load_observation(BOARD)
    assert observation.request is not None
    odd = observation.model_copy(update={"request": {**observation.request, **request_update}})

    assert furnace_fury_history.normalize(odd) == []


def test_a_malformed_uid_is_refused() -> None:
    with pytest.raises(ValidationError):
        furnace_fury_history.normalize(
            load_observation("domain.al.war.member.score.his/board_malformed_v1.json")
        )


def test_the_same_read_twice_keeps_the_same_keys() -> None:
    first = load_observation(BOARD)
    again = first.model_copy(
        update={
            "observation_id": "00000000-0000-4000-8000-000000038898",
            "captured_at": first.captured_at.replace(minute=50),
        }
    )

    keys = [r.idempotency_key for r in furnace_fury_history.normalize(first)]
    assert keys == [r.idempotency_key for r in furnace_fury_history.normalize(again)]
