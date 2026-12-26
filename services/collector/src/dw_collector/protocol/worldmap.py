"""The `world.get.new` viewport: map tiles as base64 protobuf.

A viewport response carries `points`, and each point is a protobuf with no
`.proto` anywhere, decoded from the wire format the same way `army.py`
decodes a lineup.

A POINT ARRIVES AS BYTES AND IS STORED AS TEXT, and both forms reach this
module. The game sends SFS type 10, which decodes to `bytes` — that is what
live capture and a pcap replay hand over. Writing an observation to the
journal or to a fixture serializes it through `models.json_default`, which
prefixes `b64:` and base64-encodes, so anything read back out of a journal
or a fixture is a string.

The prefix is OURS, not the game's. An earlier version of this module took
it for a key the protocol sends and accepted only the string form, which
decoded every stored observation and nothing at all from a live socket —
the one path that matters in production.

Meanings come from 8,016 viewports and 41,298 distinct tiles in a real
journal, cross-checked against two things the viewport cannot say on its
own — `world.get.detail.new`, which returns an opened object as plain JSON,
and the roster's own `hq_level`.

    1        THE COORDINATE, packed `y * 1000 + x + 1` — row first, column
             one-based. `world.get.detail.new` returns `point` and `pointId`
             and they are equal in 543/543; both equal this field for every
             opened tile (27/27). Every viewport reports `maxAreaSize` 1000.

             THIS LINE READ `x * 1000 + y` FOR MONTHS and the decoder agreed
             with it, so every stored tile had its axes swapped and its
             column off by one. Two sightings the operator could check by
             eye caught it; the axis ranges confirmed it, since a square map
             should make them symmetric and instead `% 1000` ran 2..998
             while `// 1000` ran 1..997. Migration 0142 repaired the rows,
             0145 repaired what the un-restarted writers wrote after it.

             ANYTHING MEASURED BEFORE THAT FIX HAS ITS AXES TRANSPOSED,
             including numbers quoted in other modules' docstrings. Re-derive
             rather than trusting a figure of this vintage.
    2        object type. 14 seen: 3, 4, 6, 7, 11, 13, 14, 15, 21, 22, 23,
             25, 28, 29
    3        the CITY sub-message, present on type 3 only
    3.1      player uid, 16 digits
    3.4      HQ LEVEL. Equals the roster's `hq_level` exactly in 349/394
             players; the remainder differ by 1-2, which is a player
             levelling between the roster snapshot and the pan
    3.11     SHIELD UP OR NOT, and no longer when it ends. Still epoch
             seconds, and past the capture time exactly while a shield is up,
             but the time itself is DAYS LATER than the real end. Checked
             2026-12-26 against the real end the game sends each account about
             itself: 8 of 8 shields were late, by 38 to 161 hours, each by a
             different amount, and no rule was found to undo it. Compare it
             with the capture time only, never with the clock (0444).
             What follows is how it read before; the 21.6h to 212.9h spread
             of 2026-11-18 was probably this already.
             Confirmed 2026-10-08 against a screen
             reading: one test account's shield read 7:54:51 and the tile's 3.11
             minus the viewport clock was 7:54:43. Of eight players whose
             detail was opened, exactly the three the operator counted as
             shielded had a 3.11 in the future; the others had one in the
             past (the end of their last shield) or none (never shielded).
             Across 2,720 cities, 45 were in the future and the largest
             remainder was 68.47h. The game has three shield items, 8h, 24h
             and 72h, and using one while shielded RESTARTS the timer rather
             than adding to it, so this is always last use + item length and
             it can DECREASE. Compare snapshots with !=, not >. A remainder
             does not identify the item (5h left fits all three).
             Not in `world.get.detail.new`, which has no shield field.
             NAMED BY THE CLIENT ITSELF (2026-11-18, build 1.250.672): the
             `BuildInfo` message in `net/proto/worldpointinfo` declares
             ownerUid, uuid, buildId, level, buildState, queueState, allianceId,
             updateEndTime, updateStartTime, lastHpTime, protectEndTime,
             inside, currentHp, name, alAbbr - fields 1-15 in that order, so
             3.11 is `protectEndTime`, 3.7 `allianceId`, 3.15 `alAbbr`, and
             3.3 (400000 on every city) the HQ's `buildId`. 3.8 / 3.9 are
             `updateEndTime` / `updateStartTime`, an upgrade in progress.
             That night 133 of 39,063 bases were protected, with 21.6h to
             212.9h left: longer than any one item, so the end time also
             covers protection that is not a bought shield. It is what the
             game counts down either way, and the dashboard shows it as such
    3.8,3.9  NOT a shield. They were the first candidates; 3.8 is 17.85h
             ahead on the shielded city and 38.4h ahead on one whose shield
             ended four days earlier. Some other duration; unnamed.
    3.14     PLAYER NAME. Equals the opened detail's `name` in 288/294 and
             its `afn` (the alliance tag) in 0/294. An earlier note in the
             runbook called this the alliance tag, from a small sample where
             the values happened to be short
    3.7      ALLIANCE ID, the 32-hex id every board and roster calls the
             alliance's `external_id`. Checked 2026-11-18 over 23,013 distinct
             bases on 566-588: equal to the newest `al.rank` roster's alliance
             in 1,033 of 1,037 players read both ways. The 4 others are newer
             on the map than on the roster: two have no 3.7 any more (left),
             two show a different alliance (moved). ABSENT when the player is
             in no alliance - 15,967 of 106,848 city tiles carried one.
    3.15     ALLIANCE TAG, the code the game prints in brackets. Equal to the
             alliance's `code` in 1,076 of 1,076. Present exactly when 3.7 is
    3.23     WHAT THE BASE WEARS, repeated: one sub-message each, {1: the
             client's `decoration` id, 2: its type there, 3: when it ends in
             epoch MILLISECONDS, or the largest int64 for one that never does}.
             Type 1 is the BASE SKIN, type 3 the title over the name; no other
             type was seen. Checked 2026-12-24 over 10,139 distinct bases:
             1,369 carried a skin, never two, each a type-1 id of that table,
             and four bases read off one screenshot matched, two with a skin
             and two without. ABSENT means the HQ tower
    3.27     a two-letter COUNTRY code (UN, VN, US…), not an alliance: it
             matched no roster code in 4,168 checks
    102,103  server id, 580 on every tile of the sweep

    101      the SEASON BUILDING sub-message, present on type 6
    101.1    owner uid. Equal to the opened detail's `uid` in 22/22 buildings
             clicked one by one in `season_building.pcapng`
    101.2    the object's own id, stable across days
    101.3    BUILDING TYPE, immutable — 0 changes across 1,720 objects
             re-observed on more than one day
    101.4    BUILDING LEVEL. 1,536 increases and ZERO decreases across those
             same 1,720 objects. Monotonic is what makes it a level, and it
             is the test type 21 failed three times

    101      on type 29, the SEASON SITE: `luckyCat` in the detail, the
             floating lantern and what it reveals in the Kitsune season
    101.1    the site's uuid
    101.2    cat id, the client's `lucky_cats` key; 15xx is a Large Treasure
             Spot. Fixed from spawn
    101.3    expiry, epoch ms; the whole spawned batch shares one
    101.4    revealed at, epoch ms, once lit
    101.5    seconds the open site lasts (3600)
    101.7    participant uids, `;`-joined
    101.8    status: 3 unlit, 0 lit, 1 revealing, 2 open

    THE GAME'S COORDINATE FOR A SITE IS ONE LESS ON BOTH AXES than this
    decoder's. Both share links checked read (x-1, y-1) of the tile; the
    object has `size` 3 in `lucky_cats`, so the game is naming a different
    square of the same footprint. Two samples, not a derivation: anything
    shown to a player as a coordinate to type into the game should use the
    game's form — `game_x` / `game_y` on the season_sites_live view (0315),
    the one place the rule is written — and anything drawn on our own map
    the tile's.

WHAT IS DELIBERATELY NOT INTERPRETED. Type 21 carries an owner uid and a
spec whose trailing digits run 1-4, and it looks like a levelled building.
It is not: keyed on object id the spec never changed across days (0 of
19,983 re-observed), and keyed on coordinate with the owner held fixed the
transitions were symmetric (457 up, 396 down) where an upgrade is
monotonic. 563 of those objects also move. Its fields stay raw until
something opens one.

TYPE 6 IS THE MEMBER SEASON BUILDING. It was recorded here as "marches"
because one uid appears at one type-3 coordinate and at many scattered
type-6 ones at once — which looked like an army on the move and is in fact
a player's several buildings, sitting at DIFFERENT alliance centres. A
capture of 22 buildings clicked one at a time settled it: every clicked tile
was type 6, every one matched its owner's uid, and they clustered around two
of the alliance's three centres.

Each player holds several; 554 owners averaged 5.1 buildings, up to 18.

The wire-format primitives below mirror `army.py` rather than importing
its private helpers. Thirty lines of duplication is the cheaper of the two:
the alternative is refactoring a decoder that is finished and tested to
share a base that only these two callers want.
"""

from __future__ import annotations

import base64
import binascii
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

#: The marker `models.json_default` writes in front of base64-encoded bytes.
#: Points read back from a journal or a fixture carry it; points off the
#: wire do not exist as strings at all.
B64_PREFIX = "b64:"

# `maxAreaSize` on every observed viewport. The coordinate packing depends
# on it, so it is named here rather than written as a bare 1000.
MAP_WIDTH = 1000

_WIRE_VARINT = 0
_WIRE_F64 = 1
_WIRE_BYTES = 2
_WIRE_F32 = 5

_COORDINATE = 1
_OBJECT_TYPE = 2
_CITY = 3
_SERVER_ID = 103

_CITY_UID = 1
_CITY_HQ_LEVEL = 4
_CITY_ALLIANCE_ID = 7
_CITY_SHIELD_END = 11
_CITY_NAME = 14
_CITY_ALLIANCE_TAG = 15
_CITY_DECORATION = 23

_DECORATION_ID = 1
_DECORATION_TYPE = 2
_DECORATION_END_MS = 3

#: `3.23.2` of a base skin, the client's `decoration.type`. 3 is a title.
BASE_SKIN_TYPE = 1

#: `3.23.3` of a decoration that never ends: the largest int64.
_NEVER_ENDS = 2**63 - 1

#: `f2` of a player's city tile.
CITY_TYPE = 3

#: `f2` of a member's season building. Confirmed by clicking 22 of them.
SEASON_BUILDING_TYPE = 6

#: `f2` of a hero dispatch mission. 65,190 of 65,190 sightings carried a mission
#: id that is a key of the client's aps_dispatch_tasks in f101.f2.
DISPATCH_MISSION_TYPE = 21

_MISSION_UUID = 1
_MISSION_ID = 2
_MISSION_OWNER_UID = 3
_MISSION_ALLIANCE_ID = 4
_MISSION_STARTED_MS = 5
_MISSION_FINISH_MS = 6

#: `f2` of a season site: the client's WorldLuckyCatStatueObject, which the
#: server calls `luckyCat` in world.get.detail.new and which each season skins
#: anew. In the Kitsune season (from 2026-11-09) it is the FLOATING LANTERN and
#: what the lantern reveals. Confirmed 2026-11-10 against two in-game share
#: links: an unlit "Seek Divine Treasures" lantern and an open "Large Treasure
#: Spot" were both type 29, one tile apart from where the game said.
SEASON_SITE_TYPE = 29

_SITE_UUID = 1
#: Key into the client's `lucky_cats` table, FIXED FROM SPAWN. Its hundreds
#: name the content: 11xx Pile of Scrap, 12xx Large Jizo Statue, 13xx Large
#: Kitsune Statue, 14xx Large Daruma Statue, 15xx Large Treasure Spot; the
#: tens and units pick a reward variant. So what an unlit lantern hides is
#: known before anybody lights it.
_SITE_CAT_ID = 2
_SITE_EXPIRES_MS = 3
#: Present once the site has been revealed: when that happened.
_SITE_REVEALED_MS = 4
#: Seconds the revealed site stays open (3600 on every open one seen).
_SITE_LIMIT_S = 5
#: The uids of everybody taking part, one string joined with `;`.
_SITE_PARTICIPANTS = 7
#: 3 unlit lantern, 0 lit, 1 revealing (about 100 s), 2 open. Read off one
#: object followed through all four on 2026-11-10; the batch of 45 that
#: spawned together at 22:23 UTC was all 3 with one shared expiry.
_SITE_STATUS = 8

_BUILDING = 101
_BUILDING_OWNER_UID = 1
_BUILDING_OBJECT_ID = 2
_BUILDING_TYPE_ID = 3
_BUILDING_LEVEL = 4


class WorldMapDecodeError(ValueError):
    """A point string that is not a viewport tile."""


@dataclass(frozen=True)
class City:
    """The interpreted part of a type-3 tile."""

    uid: str | None = None
    name: str | None = None
    hq_level: int | None = None
    #: Epoch seconds when the last shield ends; in the past once it has. None
    #: means the city has never been shielded, not that it is unshielded.
    shield_end: int | None = None
    #: The alliance the player is in AT THIS SIGHTING, as the map draws it:
    #: its 32-hex id and its tag. Both None means no alliance, not unknown.
    alliance_id: str | None = None
    alliance_tag: str | None = None
    #: The base skin it wears, the client's `decoration` id; None is the plain
    #: HQ tower. Kept after it has ended, as the shield is: compare the end.
    skin_id: int | None = None
    #: Epoch milliseconds when the skin ends. None with a `skin_id` is a skin
    #: that never does.
    skin_end_ms: int | None = None


@dataclass(frozen=True)
class SeasonBuilding:
    """The interpreted part of a type-6 tile.

    `type_id` is the game's own building id and is NOT translated here. The
    map shows 18 distinct values while the alliance describes eleven
    buildings, so any naming would be a guess; the id travels as-is and a
    catalogue can name it once somebody reads the id off the screen.
    """

    owner_uid: str | None = None
    object_id: int | None = None
    type_id: int | None = None
    level: int | None = None


@dataclass(frozen=True)
class DispatchMission:
    """The interpreted part of a type-21 tile.

    `started_ms` / `finish_ms` are present only once the owner has started the
    mission; an unstarted one has neither and cannot be plundered. They are
    epoch milliseconds, and `finish_ms - started_ms` equals the catalogue's
    duration for the mission id.
    """

    uuid: int | None = None
    mission_id: int | None = None
    owner_uid: str | None = None
    alliance_id: str | None = None
    started_ms: int | None = None
    finish_ms: int | None = None


#: A season site's `status` while it is still a lantern nobody has lit.
SITE_UNLIT = 3
#: A season site's `status` once it is open to explore.
SITE_OPEN = 2


@dataclass(frozen=True)
class SeasonSite:
    """The interpreted part of a type-29 tile.

    `cat_id` is the client's `lucky_cats` key and never changes for one
    object; `status` walks 3 → 0 → 1 → 2 as a lantern is lit and its site
    opens. `expires_ms` is on every state; `revealed_ms`, `limit_s` and the
    participants arrive with the reveal.
    """

    uuid: int | None = None
    cat_id: int | None = None
    status: int | None = None
    expires_ms: int | None = None
    revealed_ms: int | None = None
    limit_s: int | None = None
    participants: tuple[str, ...] = ()


@dataclass(frozen=True)
class Tile:
    """One map object at one coordinate.

    `raw` keeps every top-level field as decoded, including the ones no
    reader understands yet, so a type promoted later needs no re-capture —
    the same reason the snapshot tables carry a `raw` column.
    """

    point_id: int
    object_type: int | None
    x: int
    y: int
    server_id: int | None = None
    city: City | None = None
    building: SeasonBuilding | None = None
    mission: DispatchMission | None = None
    site: SeasonSite | None = None
    raw: dict[str, Any] = field(default_factory=dict)


def _read_varint(buf: bytes, i: int) -> tuple[int, int]:
    result = 0
    shift = 0
    while True:
        if i >= len(buf):
            msg = "truncated varint"
            raise WorldMapDecodeError(msg)
        byte = buf[i]
        i += 1
        result |= (byte & 0x7F) << shift
        if not byte & 0x80:
            return result, i
        shift += 7
        if shift > 63:
            msg = "varint longer than 64 bits"
            raise WorldMapDecodeError(msg)


def _fields(buf: bytes) -> dict[int, list[int | bytes]]:
    """One level of the wire format, repeated fields kept as lists.

    Every branch checks bounds: a fixed-width field running off the end has
    to raise here, or a blob that is not this message decodes to something
    that looks like a tile.
    """
    out: dict[int, list[int | bytes]] = {}
    i = 0
    while i < len(buf):
        key, i = _read_varint(buf, i)
        number, wire = key >> 3, key & 7
        if number == 0:
            msg = "field number 0"
            raise WorldMapDecodeError(msg)
        value: int | bytes
        if wire == _WIRE_VARINT:
            value, i = _read_varint(buf, i)
        elif wire == _WIRE_BYTES:
            length, i = _read_varint(buf, i)
            if i + length > len(buf):
                msg = "length-delimited field runs past the end"
                raise WorldMapDecodeError(msg)
            value = buf[i : i + length]
            i += length
        elif wire == _WIRE_F32:
            if i + 4 > len(buf):
                msg = "32-bit field runs past the end"
                raise WorldMapDecodeError(msg)
            value = int.from_bytes(buf[i : i + 4], "little")
            i += 4
        elif wire == _WIRE_F64:
            if i + 8 > len(buf):
                msg = "64-bit field runs past the end"
                raise WorldMapDecodeError(msg)
            value = int.from_bytes(buf[i : i + 8], "little")
            i += 8
        else:
            msg = f"unsupported wire type {wire}"
            raise WorldMapDecodeError(msg)
        out.setdefault(number, []).append(value)
    return out


def _varint(values: dict[int, list[int | bytes]], number: int) -> int | None:
    got = values.get(number)
    if not got or not isinstance(got[0], int):
        return None
    return got[0]


def _text(values: dict[int, list[int | bytes]], number: int) -> str | None:
    got = values.get(number)
    if not got or not isinstance(got[0], bytes):
        return None
    try:
        return got[0].decode("utf-8")
    except UnicodeDecodeError:
        # Not every length-delimited field is text. A name that will not
        # decode is dropped rather than guessed at with errors="replace",
        # which would store mojibake as if it were somebody's name.
        return None


def _jsonable(value: int | bytes) -> int | str:
    return value if isinstance(value, int) else value.hex()


def _building(values: dict[int, list[int | bytes]]) -> SeasonBuilding | None:
    got = values.get(_BUILDING)
    if not got or not isinstance(got[0], bytes):
        return None
    sub = _fields(got[0])
    return SeasonBuilding(
        owner_uid=_text(sub, _BUILDING_OWNER_UID),
        object_id=_varint(sub, _BUILDING_OBJECT_ID),
        type_id=_varint(sub, _BUILDING_TYPE_ID),
        level=_varint(sub, _BUILDING_LEVEL),
    )


def _mission(values: dict[int, list[int | bytes]]) -> DispatchMission | None:
    got = values.get(_BUILDING)
    if not got or not isinstance(got[0], bytes):
        return None
    sub = _fields(got[0])
    return DispatchMission(
        uuid=_varint(sub, _MISSION_UUID),
        mission_id=_varint(sub, _MISSION_ID),
        owner_uid=_text(sub, _MISSION_OWNER_UID),
        alliance_id=_text(sub, _MISSION_ALLIANCE_ID),
        started_ms=_varint(sub, _MISSION_STARTED_MS),
        finish_ms=_varint(sub, _MISSION_FINISH_MS),
    )


def _site(values: dict[int, list[int | bytes]]) -> SeasonSite | None:
    got = values.get(_BUILDING)
    if not got or not isinstance(got[0], bytes):
        return None
    sub = _fields(got[0])
    joined = _text(sub, _SITE_PARTICIPANTS)
    return SeasonSite(
        uuid=_varint(sub, _SITE_UUID),
        cat_id=_varint(sub, _SITE_CAT_ID),
        status=_varint(sub, _SITE_STATUS),
        expires_ms=_varint(sub, _SITE_EXPIRES_MS),
        revealed_ms=_varint(sub, _SITE_REVEALED_MS),
        limit_s=_varint(sub, _SITE_LIMIT_S),
        participants=tuple(p for p in joined.split(";") if p) if joined else (),
    )


def _skin(sub: dict[int, list[int | bytes]]) -> tuple[int | None, int | None]:
    """The base skin among a city's decorations, and when it ends.

    One that will not parse is passed over: a base without its skin is still a
    base, and raising here would take the whole tile off the map.
    """
    for entry in sub.get(_CITY_DECORATION, []):
        if not isinstance(entry, bytes):
            continue
        try:
            worn = _fields(entry)
        except WorldMapDecodeError:
            continue
        skin_id = _varint(worn, _DECORATION_ID)
        if skin_id is None or _varint(worn, _DECORATION_TYPE) != BASE_SKIN_TYPE:
            continue
        end = _varint(worn, _DECORATION_END_MS)
        return skin_id, None if end is None or end >= _NEVER_ENDS else end
    return None, None


def _city(values: dict[int, list[int | bytes]]) -> City | None:
    got = values.get(_CITY)
    if not got or not isinstance(got[0], bytes):
        return None
    sub = _fields(got[0])
    alliance_id = _text(sub, _CITY_ALLIANCE_ID)
    skin_id, skin_end_ms = _skin(sub)
    return City(
        uid=_text(sub, _CITY_UID),
        name=_text(sub, _CITY_NAME),
        hq_level=_varint(sub, _CITY_HQ_LEVEL),
        shield_end=_varint(sub, _CITY_SHIELD_END),
        # An empty id is no alliance, the same as an absent one.
        alliance_id=alliance_id or None,
        alliance_tag=_text(sub, _CITY_ALLIANCE_TAG) if alliance_id else None,
        skin_id=skin_id,
        skin_end_ms=skin_end_ms,
    )


def _emit_varint(value: int) -> bytes:
    out = bytearray()
    while True:
        byte = value & 0x7F
        value >>= 7
        out.append(byte | (0x80 if value else 0))
        if not value:
            return bytes(out)


def _split(buf: bytes) -> list[tuple[int, int, bytes]]:
    """Fields in wire order, each with its value bytes exactly as they came.

    `_fields` loses order and the distinction between two encodings of the
    same number. Rewriting a payload needs both back, or a re-encoded point
    stops being byte-comparable with the original and the round-trip test
    below cannot mean anything.
    """
    out: list[tuple[int, int, bytes]] = []
    i = 0
    while i < len(buf):
        start = i
        key, i = _read_varint(buf, i)
        number, wire = key >> 3, key & 7
        if number == 0:
            msg = "field number 0"
            raise WorldMapDecodeError(msg)
        if wire == _WIRE_VARINT:
            _, i = _read_varint(buf, i)
        elif wire == _WIRE_BYTES:
            length, i = _read_varint(buf, i)
            i += length
        elif wire == _WIRE_F32:
            i += 4
        elif wire == _WIRE_F64:
            i += 8
        else:
            msg = f"unsupported wire type {wire}"
            raise WorldMapDecodeError(msg)
        if i > len(buf):
            msg = "field runs past the end"
            raise WorldMapDecodeError(msg)
        out.append((number, wire, buf[start:i]))
    return out


def _replace_text(buf: bytes, replacements: dict[int, str]) -> bytes:
    """Rewrite named length-delimited fields, leaving every other byte alone."""
    out = bytearray()
    for number, wire, chunk in _split(buf):
        if wire == _WIRE_BYTES and number in replacements:
            payload = replacements[number].encode("utf-8")
            out += _emit_varint((number << 3) | _WIRE_BYTES)
            out += _emit_varint(len(payload))
            out += payload
        else:
            out += chunk
    return bytes(out)


#: A player uid is sixteen digits. Used to find one wherever it hides.
UID_LENGTH = 16


def _looks_like_uid(raw: bytes) -> bool:
    return len(raw) == UID_LENGTH and raw.isdigit()


def _looks_like_uid_list(raw: bytes) -> bool:
    """A `;`-joined list of uids, as a type-29 site names its participants.

    Two or more, each a uid: a single uid is already caught by
    `_looks_like_uid`, and an empty string or a lone `;` is nobody.
    """
    parts = raw.split(b";")
    return len(parts) > 1 and all(_looks_like_uid(part) for part in parts)


def _mask_uids_anywhere(buf: bytes, uid_for: Callable[[str], str]) -> tuple[bytes, bool]:
    """Replace every 16-digit numeric string in one sub-message.

    BY SHAPE, NOT BY FIELD NUMBER, and that is deliberate. The owner uid sits
    at `101.1` on a season building and at `101.3` on a type-21 object, and
    those same numbers hold an object id and a building type on the other —
    masking by position would blank a type on one tile and leak a person on
    the next. Sixteen numeric digits is what a uid is.

    A `;`-JOINED LIST OF THEM IS PEOPLE TOO. A type-29 site names everybody
    taking part in one string, and a rule that only knew a uid on its own
    would have passed twelve of them through the first time a fixture was
    taken over an open site.
    """
    out = bytearray()
    changed = False
    for number, wire, chunk in _split(buf):
        if wire == _WIRE_BYTES:
            body = _fields_body(chunk)
            payload: bytes | None = None
            if _looks_like_uid(body):
                payload = uid_for(body.decode("ascii")).encode("ascii")
            elif _looks_like_uid_list(body):
                payload = ";".join(
                    uid_for(part.decode("ascii")) for part in body.split(b";")
                ).encode("ascii")
            if payload is not None:
                out += _emit_varint((number << 3) | _WIRE_BYTES)
                out += _emit_varint(len(payload))
                out += payload
                changed = True
                continue
        out += chunk
    return bytes(out), changed


def mask_people(
    entry: str | bytes,
    *,
    uid_for: Callable[[str], str],
    name_for: Callable[[str], str],
) -> str | bytes:
    """A point with the city's uid and name replaced, everything else intact.

    This exists for the fixture sanitizer. The alternative was dropping the
    `points` list from the fixture, which would leave the parser's whole
    reason for existing untested against a real payload — the coordinates,
    the type ids and the field numbering are exactly what a fixture is for,
    and none of them identify anybody.

    A point carrying nobody comes back unchanged rather than raising: a
    viewport is mostly terrain and resources, and the caller should not have
    to know which entries carry a person.

    THREE TYPES CARRY ONE. The city (type 3) holds a uid and a name; a season
    building (type 6) and a type-21 object each hold their owner's uid inside
    the `101` sub-message. An earlier version masked only the city, which
    would have published every building owner's uid the first time a fixture
    was taken over ground that had any — the committed one escaped it only
    because that viewport happened to contain no buildings.
    """
    raw = point_bytes(entry)
    out = bytearray()
    changed = False
    for number, wire, chunk in _split(raw):
        if wire == _WIRE_BYTES:
            body = _fields_body(chunk)
            masked: bytes = b""
            touched = False
            if number == _CITY:
                sub = _fields(body)
                real = _text(sub, _CITY_UID)
                if real is not None:
                    masked = _replace_text(
                        body, {_CITY_UID: uid_for(real), _CITY_NAME: name_for(real)}
                    )
                    touched = True
            else:
                # EVERY other sub-message, not a named few. Types 13 and 14
                # keep their owner at `8.1` and `7.1`, and a list of field
                # numbers is a list that goes stale the next time the game
                # adds an object type.
                try:
                    masked, touched = _mask_uids_anywhere(body, uid_for)
                except WorldMapDecodeError:
                    touched = False
            if touched:
                out += _emit_varint((number << 3) | _WIRE_BYTES)
                out += _emit_varint(len(masked))
                out += masked
                changed = True
                continue
        out += chunk
    if not changed:
        return entry
    # Same form in as out. A sanitizer works on whichever the caller had,
    # and handing back a string where bytes went in would quietly change
    # what the fixture writer serializes.
    if isinstance(entry, bytes):
        return bytes(out)
    return B64_PREFIX + base64.b64encode(bytes(out)).decode()


def _fields_body(chunk: bytes) -> bytes:
    """The value bytes of a single length-delimited field's raw chunk."""
    i = 0
    _, i = _read_varint(chunk, i)
    length, i = _read_varint(chunk, i)
    return chunk[i : i + length]


def point_bytes(entry: str | bytes) -> bytes:
    """The protobuf behind a point, in any of the three forms it arrives in.

    THIS PROJECT SERIALIZES THE SAME BYTES TWO DIFFERENT WAYS, and a reader
    that knows only one of them silently handles half the corpus:

      bytes            off the wire — live capture and pcap replay. SFS type
                       10 decodes to bytes and never becomes a string
      "b64:<standard>" the JOURNAL, via `models.json_default`
      "<base64url>"    a FIXTURE, via `Observation.model_dump_json` and
                       pydantic's `ser_json_bytes="base64"`, which uses the
                       URL-safe alphabet and writes no prefix

    The bare form is accepted rather than refused because both string forms
    are ours; there is no third-party string a point could be confused with.
    """
    if isinstance(entry, bytes):
        return entry
    blob = entry[len(B64_PREFIX) :] if entry.startswith(B64_PREFIX) else entry
    if not blob:
        msg = "point carries no payload"
        raise WorldMapDecodeError(msg)
    # URL-safe first: it is what the fixture writer emits, and a payload
    # containing `-` or `_` is only valid under that alphabet.
    for decode in (base64.urlsafe_b64decode, base64.b64decode):
        try:
            return decode(blob)
        except (binascii.Error, ValueError):
            continue
    msg = "point is not valid base64"
    raise WorldMapDecodeError(msg)


def decode_point(entry: str | bytes) -> Tile:
    """Decode one `points` entry into a tile.

    The coordinate is required: a tile that cannot say where it is has
    nothing the map can use, and accepting it would put a row at (0, 0).
    """
    raw = point_bytes(entry)
    top = _fields(raw)
    point_id = _varint(top, _COORDINATE)
    if point_id is None:
        msg = "point carries no coordinate"
        raise WorldMapDecodeError(msg)

    object_type = _varint(top, _OBJECT_TYPE)
    return Tile(
        point_id=point_id,
        object_type=object_type,
        # ROW FIRST, AND THE COLUMN IS ONE-BASED: the packing is
        # `y * 1000 + (x + 1)`, not `x * 1000 + y`.
        #
        # Both halves of that were wrong until 22 August, and neither showed
        # up as an error. A swapped pair still lands on the map, still moves
        # when the base moves, and still looks like a plausible coordinate —
        # it is simply somebody else's square. Two members read their own
        # position off the game and both differed the same way:
        #
        #   we said 515, 554   the game said 553, 515
        #   we said 557, 547   the game said 546, 557
        #
        # Corroborated across 19,720 stored tiles rather than on two samples.
        # Cities sit roughly symmetrically about the middle, so the two
        # components should span similar ranges; instead `point_id % 1000`
        # ran 2..998 while `point_id // 1000` ran 1..997 — the same off-by-one
        # at BOTH ends of one axis only, which is what a 1-based column looks
        # like from the outside.
        x=(point_id % MAP_WIDTH) - 1,
        y=point_id // MAP_WIDTH,
        server_id=_varint(top, _SERVER_ID),
        city=_city(top) if object_type == CITY_TYPE else None,
        building=_building(top) if object_type == SEASON_BUILDING_TYPE else None,
        mission=_mission(top) if object_type == DISPATCH_MISSION_TYPE else None,
        site=_site(top) if object_type == SEASON_SITE_TYPE else None,
        raw={str(n): [_jsonable(v) for v in vs] for n, vs in top.items()},
    )


def decode_viewport(payload: dict[str, Any]) -> list[Tile]:
    """Every decodable tile in one `world.get.new` response.

    A single bad point does not lose the viewport. One malformed entry among
    657 is a decoder gap worth finding, not a reason to drop 656 good tiles
    — and the count of what was skipped is what makes the gap visible, so
    callers get the tiles and the caller's own logging reports the rest.
    """
    points = payload.get("points")
    if not isinstance(points, list):
        return []
    tiles: list[Tile] = []
    for entry in points:
        if not isinstance(entry, (str, bytes)):
            continue
        try:
            tiles.append(decode_point(entry))
        except WorldMapDecodeError:
            continue
    return tiles
