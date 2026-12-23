"""push.battle.round.batch, Zombie Siege rounds only -> siege_wave_sightings (0415).

Asked for on 2026-12-21: the siege tab's "waves survived" and "reinforced"
columns were empty because the only place the game says either is the battle
stream. This reads the siege's rounds out of it and nothing else: PvP, Frankie
and every other monster round in the same batches is skipped, so the battle
report pipeline (§15) is still not built.

WHAT A SIEGE ROUND IS. Read off the 2026-12-10 siege on the Mac journal
(1,542 batches, 41,739 rounds, 84 cities), with the layout `battle_report`
already decodes (`unit` / `march` / pair):

    round 26   {1: 26, 2: pair}              a wave against a city
               pair {1: the wave (march kind 26), 2: the city (kind 7, its
               owner's uid in the unit)}
    round 7    {1: 7, 3: {1: pair..., 2: the wave}}
               pair {1: a player's march (kind 1), 2: the wave (may be absent:
               then it is the holder's field 2)}

A player march in a siege round is one of two things, and field 5 of the march
says which: 3 is the city owner's own garrison squad (19,661 of 19,661 were
the owner's), absent is a REINFORCEMENT from somebody else (8,790 of 8,790
were not). A wave is one monster per city per wave: its uuid's high bits
(`uuid >> 24`) count the siege's waves, one per 90 seconds -- every wave's
monsters share one value, and consecutive waves differ by one.

WHAT IS KEPT, per wave seen in this batch: the wave's strength and the least
it was seen to have left (0 = the city cleared it), the city's owner, the
garrison squad's start and least troops left, and every reinforcing march
(owner, start, least left). A batch shows a few ticks of a fight, so one wave
is seen across several batches; the database takes the least of each.

WHAT IS NOT: the wave's number. The high bits count waves but do not say which
one was first; the page numbers them against the siege's start time
(`alliance_event_times`, 0249). Nor whether a wave was LOST: a garrison is
never seen at exactly 0 (the fight ends a little above), so a fall is decided
in SQL from the squad's share left, where the threshold is visible and can
change without a replay. The effect logs (field 5 of a round: who hit with
which skill) and the tick counters are not kept either; the journal keeps the
batch.

The key hashes the raw round blobs that mention the wave, never this row.
"""

from __future__ import annotations

import base64
import binascii
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Any

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field

from dw_collector.battle_report import parse
from dw_collector.models import (
    NormalizedRow,
    Observation,
    entry_idempotency_key,
    json_default,
    stable_uuid,
)
from dw_collector.registry import register

PARSER_VERSION = "1.0.0"

TARGET_TABLE = "siege_wave_sightings"

CITY_ROUND = 26  # a wave against a city
MARCH_ROUND = 7  # a player's march against a monster
SIEGE_WAVE = 26  # the march kind of a siege wave
PLAYER_MARCH = 1
CITY = 7
GARRISON_SLOT = 3
# A wave's uuid >> 24 is the same for every city's monster of one wave.
WAVE_SEQ_SHIFT = 24

_B64_PREFIX = "b64:"
_UUID_FLOOR = 10**15  # a march uuid is ~1.4e18; a count or a pool is far below
# The game day turns over at 02:00 UTC (midnight server time, UTC-2).
_DAY_TURNS = timedelta(hours=2)

_Msg = list[tuple[int, Any]]


def _as_journalled(value: Any) -> Any:
    """A live capture hands the blob over as bytes; the journal, and so a replay,
    as the text `json_default` makes of it. One spelling, so both read alike and
    make the same keys."""
    return json_default(value) if isinstance(value, bytes) else value


class _Report(BaseModel):
    model_config = ConfigDict(extra="allow")

    content: Annotated[str | None, BeforeValidator(_as_journalled)] = Field(
        default=None, alias="contentBytes"
    )


class _Payload(BaseModel):
    model_config = ConfigDict(extra="allow")

    reports: list[_Report] = Field(default_factory=list)


@dataclass(frozen=True)
class _March:
    kind: int | None
    uuid: int
    start: int
    left: int
    uid: str | None
    slot: int | None


@dataclass
class _Seen:
    """One march's sightings in this batch: its start and the least left."""

    uid: str | None
    start: int
    left: int

    def see(self, march: _March) -> None:
        self.left = min(self.left, march.left)


@dataclass
class _Wave:
    uuid: int
    start: int
    left: int
    city_uid: str | None = None
    garrison: dict[int, _Seen] = field(default_factory=dict)
    reinforcements: dict[int, _Seen] = field(default_factory=dict)
    blobs: set[str] = field(default_factory=set)

    def see(self, wave: _March, blob: str) -> None:
        self.left = min(self.left, wave.left)
        self.blobs.add(blob)

    def fought(self, march: _March) -> None:
        squads = self.garrison if march.slot == GARRISON_SLOT else self.reinforcements
        seen = squads.get(march.uuid)
        if seen is None:
            squads[march.uuid] = _Seen(march.uid, march.start, march.left)
        else:
            seen.see(march)


def _first(msg: _Msg, number: int) -> Any:
    for f, v in msg:
        if f == number:
            return v
    return None


def _sub(msg: _Msg | None, number: int) -> _Msg | None:
    if msg is None:
        return None
    raw = _first(msg, number)
    return parse(raw) if isinstance(raw, bytes) else None


def _march(msg: _Msg | None) -> _March | None:
    """{1: unit {1: start, 2: left, 3: uuid, 4: uid}, 2: kind, 5: slot}."""
    unit = _sub(msg, 1)
    if msg is None or unit is None:
        return None
    start, left, uuid = _first(unit, 1), _first(unit, 2), _first(unit, 3)
    # A zero is not written at all (protobuf drops a field at its default), so
    # a wave that was cleared, or a squad that was wiped, has no field 2.
    if left is None:
        left = 0
    if not (isinstance(start, int) and isinstance(left, int) and isinstance(uuid, int)):
        return None
    if uuid < _UUID_FLOOR:
        return None
    raw_uid = _first(unit, 4)
    uid = raw_uid.decode("ascii", "replace") if isinstance(raw_uid, bytes) else None
    kind, slot = _first(msg, 2), _first(msg, 5)
    return _March(
        kind if isinstance(kind, int) else None,
        uuid,
        start,
        left,
        uid if uid and uid.isdigit() else None,
        slot if isinstance(slot, int) else None,
    )


def _siege_fights(raw: bytes) -> list[tuple[_March, _March | None]]:
    """(wave, opponent) for every siege fight in one round; [] for any other."""
    msg = parse(raw)
    if msg is None:
        return []
    kind = _first(msg, 1)
    fights: list[tuple[_March, _March | None]] = []
    if kind == CITY_ROUND:
        pair = _sub(msg, 2)
        wave, city = _march(_sub(pair, 1)), _march(_sub(pair, 2))
        if wave is not None and wave.kind == SIEGE_WAVE:
            fights.append((wave, city if city is not None and city.kind == CITY else None))
    elif kind == MARCH_ROUND:
        holder = _sub(msg, 3)
        if holder is None:
            return []
        outer = _march(_sub(holder, 2))
        for number, value in holder:
            if number != 1 or not isinstance(value, bytes):
                continue
            pair = parse(value)
            a, b = _march(_sub(pair, 1)), _march(_sub(pair, 2)) or outer
            if a is not None and a.kind == SIEGE_WAVE:
                a, b = b, a
            if (
                a is not None
                and b is not None
                and a.kind == PLAYER_MARCH
                and b.kind == SIEGE_WAVE
                and a.uid is not None
            ):
                fights.append((b, a))
    return fights


def _game_day(captured_at: datetime) -> date:
    return (captured_at.astimezone(UTC) - _DAY_TURNS).date()


def _fold(blobs: list[str]) -> dict[int, _Wave]:
    waves: dict[int, _Wave] = {}
    for blob in blobs:
        try:
            raw = base64.b64decode(blob[len(_B64_PREFIX) :], validate=True)
        except (binascii.Error, ValueError):
            continue
        for wave_march, other in _siege_fights(raw):
            wave = waves.get(wave_march.uuid)
            if wave is None:
                wave = waves[wave_march.uuid] = _Wave(
                    wave_march.uuid, wave_march.start, wave_march.left
                )
            wave.see(wave_march, blob)
            if other is None:
                continue
            if other.kind == CITY:
                wave.city_uid = other.uid or wave.city_uid
            else:
                wave.fought(other)
    return waves


def _city_of(wave: _Wave) -> str | None:
    """The city's owner: named by a city round, else the garrison squad's."""
    if wave.city_uid is not None:
        return wave.city_uid
    owners = sorted({s.uid for s in wave.garrison.values() if s.uid is not None})
    return owners[0] if len(owners) == 1 else None


@register("push.battle.round.batch")
def normalize(observation: Observation) -> list[NormalizedRow]:
    payload = _Payload.model_validate(observation.payload)
    blobs = sorted(
        {
            report.content
            for report in payload.reports
            if isinstance(report.content, str) and report.content.startswith(_B64_PREFIX)
        }
    )
    waves = _fold(blobs)
    held_on = _game_day(observation.captured_at)

    rows: list[NormalizedRow] = []
    for wave in sorted(waves.values(), key=lambda w: w.uuid):
        city_uid = _city_of(wave)
        helpers = sorted(wave.reinforcements.items())
        # The server the city stands on, which is the one being watched: a
        # siege is fought on the alliance's own map, and the client is only
        # sent the rounds of cities around it. NOT the uid's suffix, which is
        # the home server: 7 of the 19 cities in the fixture's batch belong to
        # players who moved to 580 from 578 or 588.
        server_id = observation.collected_from_server_id
        garrison = list(wave.garrison.values())
        key = entry_idempotency_key(
            observation,
            f"siege_wave:{wave.uuid}",
            held_on.isoformat(),
            {"reports": sorted(wave.blobs)},
        )
        rows.append(
            NormalizedRow(
                target_table=TARGET_TABLE,
                idempotency_key=key,
                row={
                    "observation_id": str(observation.observation_id),
                    "source_command": observation.source_command,
                    "parser_version": PARSER_VERSION,
                    "captured_at": observation.captured_at.isoformat(),
                    "collector_id": str(observation.collector_id),
                    "collected_from_server_id": observation.collected_from_server_id,
                    # The rounds are protobuf blobs of ~600 bytes each, effect
                    # logs mostly; everything read from them is a column.
                    "raw": {"rounds": len(wave.blobs)},
                    "snapshot_id": str(stable_uuid(key)),
                    "server_id": server_id,
                    "held_on": held_on.isoformat(),
                    "wave_uuid": wave.uuid,
                    "wave_seq": wave.uuid >> WAVE_SEQ_SHIFT,
                    "wave_start": wave.start,
                    "wave_left": wave.left,
                    "city_game_uid": int(city_uid) if city_uid else None,
                    "garrison_start": sum(s.start for s in garrison) if garrison else None,
                    "garrison_left": sum(s.left for s in garrison) if garrison else None,
                    "reinforcements": [
                        {"march": str(uuid), "uid": s.uid, "start": s.start, "left": s.left}
                        for uuid, s in helpers
                    ],
                },
                entity_refs=(
                    {
                        "player": {
                            "game_uid": int(city_uid),
                            "server_id": server_id,
                            "name": None,
                        }
                    }
                    if city_uid
                    else {}
                ),
            )
        )
    return rows
