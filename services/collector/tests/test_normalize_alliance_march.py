"""push.alliance.march.create / .refresh -- a rally and the marches joining it (0386)."""

from __future__ import annotations

import base64
import math

import pytest
from pydantic import ValidationError

from dw_collector import pipeline, registry
from dw_collector.models import NormalizedRow, Observation
from dw_collector.normalize import alliance_march
from tests.conftest import load_observation

CREATED = "push.alliance.march.create/rally_created_v1.json"
MARCHING = "push.alliance.march.refresh/rally_marching_v1.json"
ARRIVED = "push.alliance.march.refresh/rally_arrived_v1.json"
NULLS = "push.alliance.march.refresh/rally_nulls_v1.json"
MALFORMED = "push.alliance.march.refresh/rally_malformed_v1.json"
BAD_ARMY = "push.alliance.march.refresh/rally_bad_army_v1.json"

LEADER_UID = 9008291043000578


def _rows(name: str) -> list:  # type: ignore[type-arg]
    return pipeline.process(load_observation(name))


def _xy(point: int) -> tuple[int, int]:
    return point % 1000 - 1, point // 1000


def test_registered() -> None:
    assert registry.get("push.alliance.march.create") is alliance_march.normalize_create
    assert registry.get("push.alliance.march.refresh") is alliance_march.normalize_refresh


def test_every_march_with_a_lineup_is_a_row() -> None:
    rows = _rows(MARCHING)

    assert len(rows) == 7
    assert {r.target_table for r in rows} == {"alliance_march_snapshots"}
    assert len({r.idempotency_key for r in rows}) == 7
    leader = rows[0].row
    assert leader["is_leader"] is True
    assert leader["game_uid"] == LEADER_UID
    assert leader["march_target"] == 7
    assert [r.row["is_leader"] for r in rows[1:]] == [False] * 6
    assert {r.row["march_target"] for r in rows[1:]} == {6}
    assert {r.row["march_status"] for r in rows[1:]} == {1}
    assert rows[0].row["parser_version"] == alliance_march.PARSER_VERSION


def test_a_lineup_is_five_heroes_units_and_the_factor() -> None:
    member = _rows(MARCHING)[1].row

    assert [h["hero_id"] for h in member["heroes"]] == [21001, 1018, 11001, 1003, 1019]
    assert {h["star"] for h in member["heroes"]} <= {1, 2, 3, 4, 5, 6}
    assert all(h["power"] > 0 for h in member["heroes"])
    assert member["units"] == 2591738
    assert member["troop_factor"] == pytest.approx(257.628, abs=1e-3)
    # Units are troops x factor: a whole number of troops.
    troops = member["units"] / member["troop_factor"]
    assert abs(troops - round(troops)) < 0.01 * troops


def test_a_joining_march_is_a_journey_from_home() -> None:
    """Status 1: own city to the leader's, with both times. 0.81-0.86 s a tile
    is what 1,000 such legs measured; this fixture must say the same."""
    rows = _rows(MARCHING)
    leader_city = rows[0].row["from_pos"]
    for row in (r.row for r in rows[1:]):
        assert row["to_pos"] == leader_city
        assert row["from_pos"] != leader_city
        (x1, y1), (x2, y2) = _xy(row["from_pos"]), _xy(row["to_pos"])
        seconds = _instant(row["arrives_at"]) - _instant(row["started_at"])
        assert 0.78 < seconds / math.hypot(x2 - x1, y2 - y1) < 0.9


def test_an_arrived_march_is_stored_as_its_own_state() -> None:
    """Once there the game rewrites the march: it starts at the leader's city,
    at the arrival time, with no end. A new state is a new row; its lineup is
    the same."""
    marching = {r.row["march_uuid"]: r for r in _rows(MARCHING)}
    arrived = [r for r in _rows(ARRIVED) if not r.row["is_leader"]]

    assert len(arrived) == 5
    for row in arrived:
        before = marching[row.row["march_uuid"]]
        assert row.row["march_status"] == 7
        assert row.row["arrives_at"] is None
        assert row.row["from_pos"] == row.row["to_pos"]
        assert row.idempotency_key != before.idempotency_key
        assert row.row["heroes"] == before.row["heroes"]
        assert row.row["started_at"] == before.row["arrives_at"]


def test_server_is_the_rally_s_not_the_uid_s() -> None:
    """Three of these players carry another server in their uid (571, 578,
    588) and march on 580's map: they play on 580."""
    rows = _rows(MARCHING)
    suffixes = {str(r.row["game_uid"])[-3:] for r in rows}

    assert {"571", "578", "588"} <= suffixes
    assert {r.row["server_id"] for r in rows} == {580}
    assert {r.entity_refs["player"]["server_id"] for r in rows} == {580}


def test_the_same_march_repeated_is_one_key() -> None:
    """A rally is re-pushed whenever anybody joins and repeats every march.
    Replaying a push, or the march arriving in another push unchanged, must
    land on the same key."""
    first = _rows(MARCHING)
    again = _rows(MARCHING)

    assert [r.idempotency_key for r in first] == [r.idempotency_key for r in again]
    assert [r.row["snapshot_id"] for r in first] == [r.row["snapshot_id"] for r in again]


def _as_wire(observation: Observation) -> Observation:
    """The observation as live capture and pcap ingest hand it over: SFS
    type 10 decoded to bytes, not yet the journal's `b64:` text."""
    payload = dict(observation.payload)

    def raw(march: dict) -> dict:  # type: ignore[type-arg]
        blob = march.get("armyBytes")
        if isinstance(blob, str) and blob.startswith("b64:"):
            return {**march, "armyBytes": base64.b64decode(blob[4:])}
        return march

    payload["leaderMarch"] = raw(payload["leaderMarch"])
    payload["members"] = [raw(m) for m in payload["members"]]
    return observation.model_copy(update={"payload": payload})


def test_live_bytes_parse_key_and_store_like_the_journal_text() -> None:
    """Off the wire `armyBytes` is bytes. Rejecting that would drop every
    live rally push, observation and all (ingest skips the journal on a
    ValidationError)."""
    stored = load_observation(MARCHING)
    wire = _as_wire(stored)
    assert isinstance(wire.payload["members"][0]["armyBytes"], bytes)

    from_journal = pipeline.process(stored)
    from_wire = pipeline.process(wire)

    assert len(from_wire) == len(from_journal) == 7
    assert [r.idempotency_key for r in from_wire] == [r.idempotency_key for r in from_journal]
    assert [r.row for r in from_wire] == [r.row for r in from_journal]
    assert all(r.row["raw"]["armyBytes"].startswith("b64:") for r in from_wire)


def test_create_and_refresh_share_one_key_namespace() -> None:
    """The leader's march arrives in both commands: an unchanged state must not
    be stored twice because the command differed."""
    observation = load_observation(CREATED)
    as_refresh = Observation.model_validate(
        {**observation.model_dump(), "source_command": "push.alliance.march.refresh"}
    )

    created = pipeline.process(observation)
    refreshed = pipeline.process(as_refresh)
    assert len(created) == 1
    assert created[0].idempotency_key == refreshed[0].idempotency_key
    assert alliance_march.KEY_NAMESPACE in created[0].idempotency_key


def test_key_hashes_the_raw_march_not_the_row() -> None:
    """A parser version bump must keep every key (CLAUDE.md)."""
    row = _rows(MARCHING)[1]

    assert row.row["raw"]["uuid"] == int(row.row["march_uuid"])
    assert "armyBytes" in row.row["raw"]
    assert alliance_march.PARSER_VERSION not in row.idempotency_key


def test_created_rally_has_no_arrival_yet() -> None:
    (leader,) = _rows(CREATED)

    assert leader.row["march_status"] == 0
    assert leader.row["arrives_at"] is None
    assert leader.row["started_at"] is not None


def _with_pass(*values: object) -> list[NormalizedRow]:
    observation = load_observation(MARCHING)
    payload = dict(observation.payload)
    members = [dict(m) for m in payload["members"]]
    for member, value in zip(members, values, strict=False):
        member["monthCardEndTime"] = value
    payload["members"] = members
    return pipeline.process(observation.model_copy(update={"payload": payload}))


def test_monthly_pass_end_is_in_seconds() -> None:
    """The game sends seconds (fields.month_card_expires_at); 1.0.0 read
    milliseconds and stored 1970 for every real pass."""
    rows = _with_pass(1799373600)

    assert rows[1].row["month_card_until"] == "2027-01-08T02:00:00+00:00"
    assert rows[2].row["month_card_until"] is None


def test_monthly_pass_sentinels_and_milliseconds_are_no_pass() -> None:
    """0 is what every player has read since 2026-10-13; -1 is "none"; a
    millisecond value is not a date this field carries."""
    rows = _with_pass(0, -1)
    assert rows[1].row["month_card_until"] is None
    assert rows[2].row["month_card_until"] is None

    (_, first, *_) = _with_pass(1799373600000)
    assert first.row["month_card_until"] is None


def test_optional_fields_absent_and_empty_armies() -> None:
    """No name, tag, target or status; no position; an end of 0; a leader with
    an empty army and a member with none. Only the march with a lineup is a row."""
    (row,) = _rows(NULLS)

    assert row.row["player_name"] is None
    assert row.row["alliance_tag"] is None
    assert row.row["march_target"] is None
    assert row.row["march_status"] is None
    assert row.row["from_pos"] is None
    assert row.row["arrives_at"] is None
    assert row.row["month_card_until"] is None
    assert len(row.row["heroes"]) == 5
    # No `server` in the payload: the uid's suffix.
    assert row.row["server_id"] == 580


def test_malformed_uid_is_rejected() -> None:
    with pytest.raises(ValidationError):
        _rows(MALFORMED)


def test_undecodable_army_is_rejected() -> None:
    with pytest.raises(ValidationError):
        _rows(BAD_ARMY)


def _instant(value: str) -> float:
    from datetime import datetime

    return datetime.fromisoformat(value).timestamp()
