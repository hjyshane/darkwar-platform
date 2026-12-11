"""Monthly pass expiry — a field with two traps in the real payloads."""

from __future__ import annotations

from datetime import UTC, datetime

from dw_collector.fields import (
    month_card_expires_at,
    pass_expires_at,
    pass_frame_expires_at,
    pass_vehicle_expires_at,
    skin_expires_at,
)
from dw_collector.normalize import al_rank, kill_rank, server_rank
from tests.conftest import load_observation


def test_sentinels_are_not_dates() -> None:
    """31 of 93 roster members carried -1. Converting that naively yields
    December 1969 and reads as a long-expired pass."""
    assert month_card_expires_at(-1) is None
    assert month_card_expires_at(0) is None


def test_milliseconds_are_rejected_not_misread() -> None:
    """headSkinET sits in the same object and IS in milliseconds. A value that
    large is not a plausible expiry, so it is refused rather than turned into
    a date in the year 58000."""
    assert month_card_expires_at(1787623200000) is None
    assert (
        month_card_expires_at(1787623200) == datetime.fromtimestamp(1787623200, tz=UTC).isoformat()
    )


def test_non_integers_and_booleans_are_ignored() -> None:
    assert month_card_expires_at(None) is None
    assert month_card_expires_at("1787623200") is None
    assert month_card_expires_at(True) is None


def test_roster_promotes_the_pass() -> None:
    rows = al_rank.normalize(load_observation("al.rank/cbfw_roster_v1.json"))
    values = [r.row["month_card_expires_at"] for r in rows]
    # The real roster is a mix: some members hold a pass, 31 do not.
    assert sum(1 for v in values if v is None) == 31
    assert sum(1 for v in values if v is not None) == 62
    # Every promoted value is a real future-ish date, never 1969.
    for value in values:
        if value is not None:
            assert datetime.fromisoformat(value).year >= 2026
    # The raw sentinel is still there for anyone who needs it.
    assert -1 in [r.row["raw"].get("monthCardEndTime") for r in rows]


def test_rankings_promote_the_pass_too() -> None:
    """The same field arrives from responses that write player_snapshots, so
    the pass survives even when the roster was not opened."""
    for observation, normalize in (
        (load_observation("server.rank/group_top150_v1.json"), server_rank.normalize),
        (load_observation("kill.rank/group_kills_v1.json"), kill_rank.normalize),
    ):
        rows = normalize(observation)
        promoted = [r.row["month_card_expires_at"] for r in rows]
        assert any(v is not None for v in promoted)
        assert all(v is None or datetime.fromisoformat(v).year >= 2026 for v in promoted)


# --- the pass read from the frame and the vehicle (0391) ---------------------


def test_the_pass_frame_expires_with_the_pass() -> None:
    """The evidence the frame rests on: in the 2026-08 roster, from before the
    game stopped sending the pass, every member wearing frame 20002 had a
    frame expiry exactly at the pass end."""
    members = load_observation("al.rank/cbfw_roster_v1.json").payload["list"]
    wearing = [m for m in members if m.get("headSkinId") == 20002]
    assert len(wearing) == 17
    for member in wearing:
        assert member["headSkinET"] == member["monthCardEndTime"] * 1000
        assert pass_frame_expires_at(member) == month_card_expires_at(member["monthCardEndTime"])


def test_skin_expiries_are_milliseconds() -> None:
    assert skin_expires_at(1797991200000) == datetime(2026, 12, 23, 2, tzinfo=UTC).isoformat()
    for value in (0, -1, 1797991200, None, "1797991200000", True, 10**16):
        assert skin_expires_at(value) is None


def test_only_the_pass_frame_and_vehicle_count() -> None:
    end = 1797991200000
    assert pass_frame_expires_at({"headSkinId": 20002, "headSkinET": end}) is not None
    assert pass_frame_expires_at({"headSkinId": "20002", "headSkinET": end}) is not None
    assert pass_frame_expires_at({"headSkinId": 20051, "headSkinET": end}) is None
    assert pass_vehicle_expires_at({"skinId": 40016, "skinExpireTime": end}) is not None
    assert pass_vehicle_expires_at({"skinId": 40030, "skinExpireTime": end}) is None
    assert pass_vehicle_expires_at({"headSkinId": 20002, "headSkinET": end}) is None


def test_the_pass_field_wins_and_the_frame_fills_in() -> None:
    frame = {"headSkinId": 20002, "headSkinET": 1797991200000}
    assert pass_expires_at({**frame, "monthCardEndTime": 0}) == pass_frame_expires_at(frame)
    assert pass_expires_at({**frame, "monthCardEndTime": 1798596000}) == month_card_expires_at(
        1798596000
    )
    assert pass_expires_at({"monthCardEndTime": 0, "headSkinId": 20051}) is None


def test_the_roster_reads_the_frame_once_the_pass_field_is_zero() -> None:
    """What al.rank sends since 2026-10-13: monthCardEndTime 0 for everyone.
    The 17 frame wearers keep their pass end; nobody else gets one."""
    observation = load_observation("al.rank/cbfw_roster_v1.json")
    before = {
        r.row["game_uid"]: r.row["month_card_expires_at"] for r in al_rank.normalize(observation)
    }
    members = [{**m, "monthCardEndTime": 0} for m in observation.payload["list"]]
    zeroed = observation.model_copy(update={"payload": {**observation.payload, "list": members}})
    after = {r.row["game_uid"]: r.row["month_card_expires_at"] for r in al_rank.normalize(zeroed)}
    wearing = {int(m["uid"]) for m in members if m.get("headSkinId") == 20002}
    assert {uid for uid, value in after.items() if value is not None} == wearing
    assert all(after[uid] == before[uid] for uid in wearing)
