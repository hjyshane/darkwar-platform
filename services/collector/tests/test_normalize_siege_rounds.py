"""push.battle.round.batch, Zombie Siege rounds -- siege_wave_sightings (0415)."""

from __future__ import annotations

import base64

import pytest
from pydantic import ValidationError

from dw_collector import pipeline, registry
from dw_collector.battle_report import parse
from dw_collector.models import Observation
from dw_collector.normalize import siege_rounds
from dw_collector.sanitize import pb_read, pb_write
from tests.conftest import load_observation

ROUNDS = "push.battle.round.batch/siege_rounds_v1.json"
OTHER = "push.battle.round.batch/other_rounds_v1.json"
NULLS = "push.battle.round.batch/siege_rounds_nulls_v1.json"
MALFORMED = "push.battle.round.batch/siege_rounds_malformed_v1.json"


def _by_city(rows):  # type: ignore[no-untyped-def]
    return {r.row["city_game_uid"]: r.row for r in rows}


def test_registered() -> None:
    assert registry.get("push.battle.round.batch") is siege_rounds.normalize


def test_one_row_per_wave_seen_in_the_batch() -> None:
    """A real batch from 2026-12-10 16:27 UTC: wave 18, at 19 cities."""
    rows = siege_rounds.normalize(load_observation(ROUNDS))

    assert len(rows) == 19
    assert {r.target_table for r in rows} == {"siege_wave_sightings"}
    # One wave: every city's monster shares its uuid's high bits, and strength.
    assert {r.row["wave_seq"] for r in rows} == {1446080794979353606 >> 24}
    assert {r.row["wave_start"] for r in rows} == {3_564_000}
    assert len({r.row["wave_uuid"] for r in rows}) == 19
    assert {r.row["held_on"] for r in rows} == {"2026-12-10"}
    assert {r.row["server_id"] for r in rows} == {580}
    assert rows[0].row["parser_version"] == siege_rounds.PARSER_VERSION
    # Every row names its city, and the city's owner is the player ref.
    assert all(r.row["city_game_uid"] for r in rows)
    assert all(r.entity_refs["player"]["game_uid"] == r.row["city_game_uid"] for r in rows)


def test_a_cleared_wave_has_nothing_left() -> None:
    """Protobuf leaves a zero out: a cleared wave's unit has no field 2."""
    cities = _by_city(siege_rounds.normalize(load_observation(ROUNDS)))

    assert sorted(c for c, row in cities.items() if row["wave_left"] == 0) == [
        9205231670000580,
        9406261743000578,
    ]
    assert cities[9524943646000578]["wave_left"] == 974_194


def test_the_garrison_is_the_owners_own_squad() -> None:
    cities = _by_city(siege_rounds.normalize(load_observation(ROUNDS)))

    near_the_end = cities[9669598351000578]
    assert near_the_end["garrison_start"] == 8_523_812
    assert near_the_end["garrison_left"] == 818_215
    assert near_the_end["wave_left"] == 2_217_964
    assert near_the_end["reinforcements"] == []


def test_reinforcements_are_somebody_elses_marches() -> None:
    rows = siege_rounds.normalize(load_observation(ROUNDS))
    cities = _by_city(rows)

    helped = {c: row["reinforcements"] for c, row in cities.items() if row["reinforcements"]}
    assert sorted(helped) == [
        9025525944000580,
        9406261743000578,
        9852818523000580,
        9932615234000580,
    ]
    assert cities[9406261743000578]["reinforcements"] == [
        # The march uuid is text: it is past what JSON numbers hold exactly.
        {
            "march": "1446080794962576475",
            "uid": "9480014536000580",
            "start": 5323908,
            "left": 877270,
        }
    ]
    # One player reinforcing two cities with two marches.
    assert [h["uid"] for h in cities[9025525944000580]["reinforcements"]] == ["9480014536000580"]
    for city, helpers in helped.items():
        assert all(int(h["uid"]) != city for h in helpers)


def test_a_wave_seen_only_in_march_rounds_takes_the_garrisons_owner() -> None:
    """Two waves in the batch have no city round; the garrison names the city."""
    cities = _by_city(siege_rounds.normalize(load_observation(ROUNDS)))

    assert cities[9808480940000580]["garrison_start"] == 30_666_577
    assert cities[9661819465000580]["wave_left"] == 2_755_024


def test_a_pair_without_its_wave_takes_the_holders() -> None:
    """A march round may name the wave once, on the holder, not in the pair."""
    observation = load_observation(ROUNDS)
    blob = next(
        r["contentBytes"]
        for r in observation.payload["reports"]
        if _kind(r["contentBytes"]) == siege_rounds.MARCH_ROUND
        and _pair_has_wave(r["contentBytes"])
    )
    moved = _move_wave_to_holder(blob)
    single = observation.model_copy(update={"payload": {"reports": [{"contentBytes": moved}]}})
    original = observation.model_copy(update={"payload": {"reports": [{"contentBytes": blob}]}})

    [row] = siege_rounds.normalize(single)
    [expected] = siege_rounds.normalize(original)
    assert row.row["wave_uuid"] == expected.row["wave_uuid"]
    assert row.row["garrison_left"] == expected.row["garrison_left"]


def test_other_rounds_are_not_this_tables() -> None:
    """Monster rounds of other kinds (here 6 and 38, the same evening) and PvP
    rounds stay in the journal; the battle report pipeline is not built."""
    observation = load_observation(OTHER)
    assert {_kind(r["contentBytes"]) for r in observation.payload["reports"]} == {6, 38}
    assert siege_rounds.normalize(observation) == []
    assert pipeline.observe(observation) == []


def test_reports_without_a_round_are_skipped() -> None:
    assert siege_rounds.normalize(load_observation(NULLS)) == []
    observation = load_observation(NULLS)
    assert siege_rounds.normalize(observation.model_copy(update={"payload": {}})) == []


def test_malformed_payload_is_rejected() -> None:
    with pytest.raises(ValidationError):
        siege_rounds.normalize(load_observation(MALFORMED))


def _live(observation: Observation) -> Observation:
    """The observation as the capture decodes it: the blobs still bytes."""
    reports = [
        {**r, "contentBytes": base64.b64decode(r["contentBytes"][4:])}
        for r in observation.payload["reports"]
    ]
    return observation.model_copy(update={"payload": {**observation.payload, "reports": reports}})


def test_a_live_capture_reads_as_its_replay_does() -> None:
    """The journal turns bytes into text, so a fixture from it never showed that
    every live batch was rejected, and lost (2026-12-23)."""
    replayed = load_observation(ROUNDS)
    live = _live(replayed)
    assert all(isinstance(r["contentBytes"], bytes) for r in live.payload["reports"])

    rows = pipeline.observe(live)
    assert len(rows) == 19
    assert rows == siege_rounds.normalize(replayed)


def test_live_rounds_of_other_kinds_are_not_rejected() -> None:
    """A rejected observation is not journalled, so this must return nothing
    rather than raise."""
    assert pipeline.observe(_live(load_observation(OTHER))) == []


def test_replay_produces_the_same_keys() -> None:
    first = siege_rounds.normalize(load_observation(ROUNDS))
    second = siege_rounds.normalize(load_observation(ROUNDS))

    keys = [r.idempotency_key for r in first]
    assert keys == [r.idempotency_key for r in second]
    assert len(set(keys)) == len(keys)


def test_key_follows_the_rounds_not_the_parser_version(monkeypatch: pytest.MonkeyPatch) -> None:
    before = [r.idempotency_key for r in siege_rounds.normalize(load_observation(ROUNDS))]
    monkeypatch.setattr(siege_rounds, "PARSER_VERSION", "9.9.9")
    after = [r.idempotency_key for r in siege_rounds.normalize(load_observation(ROUNDS))]

    assert before == after


def test_the_same_rounds_in_another_batch_are_the_same_fact() -> None:
    """A wave's key hashes only the rounds about it: a second batch carrying the
    same rounds beside others does not store it twice."""
    observation = load_observation(ROUNDS)
    reports = observation.payload["reports"]
    split = observation.model_copy(update={"payload": {"reports": reports[:10]}})

    whole = {r.row["wave_uuid"]: r.idempotency_key for r in siege_rounds.normalize(observation)}
    part = {r.row["wave_uuid"]: r.idempotency_key for r in siege_rounds.normalize(split)}
    same = [uuid for uuid in part if whole[uuid] == part[uuid]]
    assert same, "a wave whose rounds all sit in the first ten keeps its key"


def test_round_blobs_reencode_byte_for_byte() -> None:
    """The sanitizer decodes and re-writes every blob; untouched fields must
    come back exactly, or the fixture would not be the protocol."""
    for report in load_observation(ROUNDS).payload["reports"]:
        raw = base64.b64decode(report["contentBytes"][4:])
        fields = pb_read(raw)
        assert fields is not None
        assert pb_write(fields) == raw


def _kind(blob: str) -> int | None:
    msg = parse(base64.b64decode(blob[4:]))
    value = siege_rounds._first(msg or [], 1)
    return value if isinstance(value, int) else None


def _pair_has_wave(blob: str) -> bool:
    holder = siege_rounds._sub(parse(base64.b64decode(blob[4:])), 3)
    pairs = [parse(v) for f, v in holder or [] if f == 1 and isinstance(v, bytes)]
    return len(pairs) == 1 and siege_rounds._first(pairs[0] or [], 2) is not None


def _move_wave_to_holder(blob: str) -> str:
    raw = base64.b64decode(blob[4:])
    top = pb_read(raw)
    assert top is not None
    out = []
    for number, wire, value in top:
        if number == 3 and wire == 2:
            holder = pb_read(value)
            assert holder is not None
            pair_fields = None
            rest = []
            for f, w, v in holder:
                if f == 1 and w == 2:
                    pair_fields = pb_read(v)
                elif f != 2:
                    rest.append((f, w, v))
            assert pair_fields is not None
            wave = next(v for f, w, v in pair_fields if f == 2)
            pair = pb_write([(f, w, v) for f, w, v in pair_fields if f != 2])
            value = pb_write([(1, 2, pair), *rest, (2, 2, wave)])
        out.append((number, wire, value))
    return "b64:" + base64.b64encode(pb_write(out)).decode()
