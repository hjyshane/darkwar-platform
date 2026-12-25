"""The viewport tile decoder.

Tiles are built here from the wire format rather than pasted as base64, so
a failure names the field that broke instead of a blob nobody can read.
"""

from __future__ import annotations

import base64

import pytest

from dw_collector.protocol.worldmap import (
    B64_PREFIX,
    CITY_TYPE,
    MAP_WIDTH,
    WorldMapDecodeError,
    decode_point,
    decode_viewport,
    mask_people,
)


def _varint(value: int) -> bytes:
    out = bytearray()
    while True:
        byte = value & 0x7F
        value >>= 7
        out.append(byte | (0x80 if value else 0))
        if not value:
            return bytes(out)


def _tag(number: int, wire: int) -> bytes:
    return _varint((number << 3) | wire)


def _vfield(number: int, value: int) -> bytes:
    return _tag(number, 0) + _varint(value)


def _bfield(number: int, payload: bytes) -> bytes:
    return _tag(number, 2) + _varint(len(payload)) + payload


def _city(uid: str, name: str, hq: int, shield_end: int | None = None) -> bytes:
    body = _bfield(1, uid.encode()) + _vfield(4, hq)
    if shield_end is not None:
        body += _vfield(11, shield_end)
    return body + _bfield(14, name.encode())


def _point(point_id: int, object_type: int, city: bytes | None = None, server: int = 580) -> str:
    body = _vfield(1, point_id) + _vfield(2, object_type)
    if city is not None:
        body += _bfield(3, city)
    body += _vfield(103, server)
    return B64_PREFIX + base64.b64encode(body).decode()


def test_the_coordinate_unpacks_as_row_first_with_a_one_based_column() -> None:
    # `y * 1000 + (x + 1)`, so 610381 is row 610, column 380.
    tile = decode_point(_point(610381, 7))

    assert tile.point_id == 610381
    assert (tile.x, tile.y) == (380, 610)
    assert MAP_WIDTH == 1000


def test_the_two_positions_members_read_off_their_own_screens() -> None:
    """The ground truth this packing was corrected against.

    Both halves were wrong at once until 22 August — the components were
    swapped AND the column is one-based — and neither showed as an error. A
    swapped pair is still on the map and still moves with the base; it is
    just somebody else's square. These two pairs are the only thing that
    would have caught it, so they are pinned here by name.
    """
    assert (decode_point(_point(515554, 7)).x, decode_point(_point(515554, 7)).y) == (553, 515)
    assert (decode_point(_point(557547, 7)).x, decode_point(_point(557547, 7)).y) == (546, 557)


def test_the_column_is_one_based_at_the_low_edge() -> None:
    # Column 1 in the packing is x = 0, the left edge of the map. Reading it
    # without the offset put every tile one square to the right.
    assert decode_point(_point(500001, 7)).x == 0
    assert decode_point(_point(500001, 7)).y == 500


def test_a_city_carries_uid_name_and_hq_level() -> None:
    tile = decode_point(_point(491444, CITY_TYPE, _city("1190060554000580", "Ranger", 35)))

    assert tile.object_type == CITY_TYPE
    assert tile.city is not None
    assert tile.city.uid == "1190060554000580"
    assert tile.city.name == "Ranger"
    assert tile.city.hq_level == 35
    assert (tile.x, tile.y) == (443, 491)


def test_a_city_reads_its_shield_end_from_field_eleven() -> None:
    """Pinned to the 2026-10-08 sighting: the screen read 7:54:51 and the
    tile's 3.11 sat 7:54:43 past the viewport clock (names are synthetic)."""
    viewport_clock = 1791492504
    shield_end = viewport_clock + 7 * 3600 + 54 * 60 + 43

    tile = decode_point(
        _point(389450, CITY_TYPE, _city("1000000000000580", "Shielded", 36, shield_end))
    )

    assert tile.city is not None
    assert tile.city.shield_end == shield_end
    assert tile.city.shield_end - viewport_clock == 28483


def test_a_city_that_was_never_shielded_has_no_shield_end() -> None:
    tile = decode_point(_point(395450, CITY_TYPE, _city("1000000000000580", "NeverShielded", 40)))

    assert tile.city is not None
    assert tile.city.shield_end is None


def test_a_shield_end_in_the_past_is_kept_not_dropped() -> None:
    """3.11 stays after the shield lapses, as the end of the LAST one. Four
    of the five unshielded players opened on 2026-10-08 carried one."""
    tile = decode_point(
        _point(392450, CITY_TYPE, _city("1000000000000580", "Lapsed", 35, 1791492504 - 412654))
    )

    assert tile.city is not None
    assert tile.city.shield_end == 1791079850


FOREVER = 2**63 - 1


def _worn(decoration_id: int, kind: int, end_ms: int = FOREVER) -> bytes:
    return _bfield(23, _vfield(1, decoration_id) + _vfield(2, kind) + _vfield(3, end_ms))


def _dressed(*worn: bytes) -> str:
    city = _city("1000000000000580", "Dressed", 36) + b"".join(worn)
    return _point(389450, CITY_TYPE, city)


def test_a_city_reads_the_skin_it_wears() -> None:
    """The bytes of a base wearing Hankster for good, seen 2026-12-24."""
    worn = bytes.fromhex("08a04e100118ffffffffffffffff7f")
    tile = decode_point(_dressed(_bfield(23, worn)))

    assert tile.city is not None
    assert (tile.city.skin_id, tile.city.skin_end_ms) == (10016, None)


def test_a_skin_on_loan_says_when_it_ends() -> None:
    tile = decode_point(_dressed(_worn(10029, 1, 1798291272802)))

    assert tile.city is not None
    assert (tile.city.skin_id, tile.city.skin_end_ms) == (10029, 1798291272802)


def test_a_title_is_not_a_skin() -> None:
    """The same field carries both, in either order."""
    title_only = decode_point(_dressed(_worn(30040, 3))).city
    both = decode_point(_dressed(_worn(30040, 3), _worn(10020, 1))).city

    assert title_only is not None and title_only.skin_id is None
    assert both is not None and both.skin_id == 10020


def test_a_city_without_decorations_wears_no_skin() -> None:
    city = decode_point(_dressed()).city

    assert city is not None
    assert (city.skin_id, city.skin_end_ms) == (None, None)


def test_a_decoration_that_will_not_parse_costs_the_skin_and_not_the_base() -> None:
    truncated = _bfield(23, b"\x08\xa0")
    not_a_message = _vfield(23, 7)

    for worn in (truncated, not_a_message):
        city = decode_point(_dressed(worn)).city
        assert city is not None
        assert (city.name, city.skin_id) == ("Dressed", None)


def test_a_non_city_type_is_not_given_city_fields() -> None:
    """Type 21 looks like a levelled building and is not one. Interpreting
    its fields here is exactly the guess the decoder must not make."""
    tile = decode_point(_point(4004, 21))

    assert tile.object_type == 21
    assert tile.city is None
    # The fields are still there for whoever confirms what they mean.
    assert "1" in tile.raw and "2" in tile.raw


def test_missing_optional_city_fields_stay_none() -> None:
    tile = decode_point(_point(7009, CITY_TYPE, _bfield(1, b"1190060554000580")))

    assert tile.city is not None
    assert tile.city.uid == "1190060554000580"
    assert tile.city.name is None
    assert tile.city.hq_level is None


def test_server_id_is_read_when_present_and_optional_when_not() -> None:
    assert decode_point(_point(1, 3, server=584)).server_id == 584
    body = _vfield(1, 1) + _vfield(2, 3)
    bare = B64_PREFIX + base64.b64encode(body).decode()
    assert decode_point(bare).server_id is None


def test_a_point_with_no_coordinate_is_refused() -> None:
    """A tile that cannot say where it is would land at (0, 0) and put a
    stranger's city on the corner of the map."""
    body = _vfield(2, 3)
    entry = B64_PREFIX + base64.b64encode(body).decode()

    with pytest.raises(WorldMapDecodeError):
        decode_point(entry)


def test_all_three_serializations_agree() -> None:
    """The wire form, the journal form and the fixture form are the same
    bytes written three ways. A reader that knows one of them handles part
    of the corpus and looks correct while doing it."""
    body = _vfield(1, 4004) + _vfield(2, CITY_TYPE) + _bfield(3, _city("1190060554000580", "R", 9))

    from_wire = decode_point(body)
    from_journal = decode_point(B64_PREFIX + base64.b64encode(body).decode())
    from_fixture = decode_point(base64.urlsafe_b64encode(body).decode())

    assert from_wire == from_journal == from_fixture
    assert from_wire.city is not None
    assert from_wire.city.hq_level == 9


def test_the_wire_form_is_raw_bytes_not_a_string() -> None:
    """THE PRODUCTION PATH. Live capture and pcap replay hand over SFS type
    10 as `bytes`; only a journal or a fixture ever holds the b64: string.
    An earlier version accepted the string alone and so decoded every stored
    observation while decoding nothing at all off a socket."""
    body = (
        _vfield(1, 491444)
        + _vfield(2, CITY_TYPE)
        + _bfield(3, _city("1190060554000580", "Ranger", 35))
    )

    tile = decode_point(body)

    assert (tile.x, tile.y) == (443, 491)
    assert tile.city is not None
    assert tile.city.hq_level == 35
    # Both forms must agree, or the journal and the socket disagree about
    # what the same viewport contained.
    assert decode_point(B64_PREFIX + base64.b64encode(body).decode()) == tile


def test_rewriting_returns_the_form_it_was_given() -> None:
    body = (
        _vfield(1, 1) + _vfield(2, CITY_TYPE) + _bfield(3, _city("1190060554000580", "Ranger", 35))
    )
    as_text = B64_PREFIX + base64.b64encode(body).decode()

    assert isinstance(
        mask_people(body, uid_for=lambda _: "9" * 16, name_for=lambda _: "City001"), bytes
    )
    assert isinstance(
        mask_people(as_text, uid_for=lambda _: "9" * 16, name_for=lambda _: "City001"), str
    )
    masked = decode_point(
        mask_people(body, uid_for=lambda _: "9" * 16, name_for=lambda _: "City001")
    )
    assert masked.city is not None
    assert masked.city.uid == "9" * 16
    assert masked.city.name == "City001"
    assert masked.city.hq_level == 35


@pytest.mark.parametrize(
    "entry",
    [
        "",
        "b64:",
        "not-a-point",
        "b64:!!!!not-base64!!!!",
        # A length-delimited field claiming more bytes than remain.
        f"b64:{base64.b64encode(_tag(3, 2) + _varint(50) + b'short').decode()}",
        # Field number zero is illegal in the wire format.
        f"b64:{base64.b64encode(_varint(0) + b'x').decode()}",
    ],
)
def test_malformed_points_raise_rather_than_decoding_to_nonsense(entry: str) -> None:
    with pytest.raises(WorldMapDecodeError):
        decode_point(entry)


def test_a_viewport_keeps_its_good_tiles_when_one_point_is_bad() -> None:
    """657 tiles is a normal viewport. Losing all of them to one bad entry
    would turn a decoder gap into a hole in the map."""
    payload = {
        "points": [
            _point(1001, CITY_TYPE, _city("1190060554000580", "Ranger", 35)),
            "b64:!!!broken!!!",
            _point(1002, 7),
        ]
    }
    tiles = decode_viewport(payload)

    assert [t.point_id for t in tiles] == [1001, 1002]


def test_a_viewport_without_points_yields_nothing() -> None:
    assert decode_viewport({}) == []
    assert decode_viewport({"points": None}) == []
    assert decode_viewport({"points": []}) == []


def test_decoding_is_deterministic() -> None:
    entry = _point(491444, CITY_TYPE, _city("1190060554000580", "Ranger", 35))

    assert decode_point(entry) == decode_point(entry)


def _city_in(uid: str, name: str, alliance: str | None, tag: str | None) -> bytes:
    """A city as the client's `BuildInfo` lays it out: id at 7, tag at 15, and a
    two-letter country at 27 that is not an alliance."""
    body = _bfield(1, uid.encode()) + _vfield(3, 400000) + _vfield(4, 25)
    if alliance is not None:
        body += _bfield(7, alliance.encode())
    body += _bfield(14, name.encode())
    if tag is not None:
        body += _bfield(15, tag.encode())
    return body + _bfield(27, b"VN")


def test_a_city_carries_the_alliance_the_map_draws_it_in() -> None:
    city = _city_in("1034779077000567", "Tam", "629d85b816d846f797868277ac8228fa", "35VN")
    tile = decode_point(_point(318405, CITY_TYPE, city, server=567))

    assert tile.city is not None
    assert tile.city.alliance_id == "629d85b816d846f797868277ac8228fa"
    assert tile.city.alliance_tag == "35VN"


def test_a_city_in_no_alliance_has_neither_and_the_country_is_not_one() -> None:
    tile = decode_point(_point(318405, CITY_TYPE, _city_in("1034779077000567", "Tam", None, None)))

    assert tile.city is not None
    assert (tile.city.alliance_id, tile.city.alliance_tag) == (None, None)


def test_a_tag_without_an_alliance_id_is_not_an_alliance() -> None:
    """The two travel together; a tag alone would be a guess at which alliance."""
    tile = decode_point(_point(318405, CITY_TYPE, _city_in("1034779077000567", "Tam", "", "35VN")))

    assert tile.city is not None
    assert (tile.city.alliance_id, tile.city.alliance_tag) == (None, None)
