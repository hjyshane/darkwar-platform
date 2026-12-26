"""world.get.new → world_viewport_snapshots + world_city_snapshots
+ season_building_snapshots.

A viewport of up to 657 tiles, of which only the player cities are written.
`protocol/worldmap.py` holds the wire format and the evidence for each
field; this module is the part that decides what goes in a table.

Two types are stored: player cities (3) and members' SEASON BUILDINGS (6).
The second is what the alliance actually asked for, and this module had it
labelled "marches" until 22 buildings were clicked one at a time and every
one came back as type 6.

Type 21 was dropped here for a long time because it looks like a levelled
season building and three tests refuted that. It is the hero DISPATCH MISSION
(0254): f101.f2 is a key of aps_dispatch_tasks in 65,190 of 65,190 sightings,
f101.f5/f6 are start and finish in epoch milliseconds, and they exist only once
the mission has been started. Only started ones are written - an unstarted one
cannot be plundered and would otherwise be most of the rows.

WHAT IS STILL DROPPED, AND WHY THAT IS THE POINT. Resources and alliance
buildings are readable but nothing asks for them yet; the types nobody has
opened are not readable at all.

The raw payload is journalled either way, so a type promoted later needs no
re-capture: `renormalize` replays the stored observations through whatever
the parsers have become. That is not theoretical here — the season boards
were recovered exactly that way after four days of a stale daemon filing
them as unknown.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from dw_collector.models import NormalizedRow, Observation, entry_idempotency_key, idempotency_key
from dw_collector.protocol.worldmap import (
    CITY_TYPE,
    DISPATCH_MISSION_TYPE,
    SEASON_BUILDING_TYPE,
    SEASON_SITE_TYPE,
    Tile,
    decode_viewport,
)
from dw_collector.registry import register

# 1.1.0: the coordinate unpacking was wrong in two ways at once - the two
# halves of point_id were swapped, and the column half is one-based. Rows
# written before this carry each other's axes; 0142 repairs them in place from
# point_id, which is stored raw for exactly this reason.
# 1.2.0: emits a world_viewport_snapshots row per response, so coverage can be
# asked of the map. `renormalize` backfills it from journalled observations.
# 1.3.0: started dispatch missions (type 21) go to dispatch_mission_snapshots.
# 1.4.0: a city row carries when its shield ends (0261).
# 1.5.0: season sites (type 29: the floating lantern and what it reveals) go to
# season_site_snapshots (0315).
# 1.6.0: a city row carries `map_server_id`, the map it was seen on (0318). Its
# `server_id` stays the uid's home server, which a migration does not change.
# 1.7.0: a city row carries the alliance the map draws it in (0334): `in_alliance`
# and, through the alliance entity ref, `alliance_id`. And a mission row's
# `server_id` is the MAP's server, as 0254 always said it was - it had been the
# owner's uid server, which files a migrated owner's mission under the server
# they left (498 of 4,136 sightings on 580 on 2026-11-18).
# 1.8.0: the viewport row's `raw` names the dispatch missions that were in the
# window (`missions`, their uuids). A mission row is stored once a day however
# often it is seen, so nothing said a mission was still there at a later pan, or
# that it was not; 0340 reads this list to drop one that a later pan over its
# tile no longer shows.
# 1.9.0: a city row carries the base skin it wears and when that ends (0428).
PARSER_VERSION = "1.9.0"

_UID_SERVER_SUFFIX = 6


def _server_from_uid(uid: str) -> int:
    """D-1: the uid's trailing six digits are the player's home server."""
    return int(uid[-_UID_SERVER_SUFFIX:])


def _common(observation: Observation, tile: Tile, server_id: int) -> dict[str, Any]:
    return {
        "observation_id": str(observation.observation_id),
        "source_command": observation.source_command,
        "parser_version": PARSER_VERSION,
        "captured_at": observation.captured_at.isoformat(),
        "collector_id": str(observation.collector_id),
        "collected_from_server_id": observation.collected_from_server_id,
        "raw": dict(tile.raw),
        "server_id": server_id,
        "point_id": tile.point_id,
        "x": tile.x,
        "y": tile.y,
    }


def _shield_end(seconds: int | None) -> str | None:
    if seconds is None or seconds <= 0:
        return None
    return datetime.fromtimestamp(seconds, UTC).isoformat()


def _skin_end(milliseconds: int | None) -> str | None:
    """Null for a skin that never ends, and for an end no clock can hold."""
    if milliseconds is None or milliseconds <= 0:
        return None
    try:
        return datetime.fromtimestamp(milliseconds / 1000, UTC).isoformat()
    except (OverflowError, OSError, ValueError):
        return None


def _usable_uid(uid: str | None) -> bool:
    """The uid becomes a bigint and the server is decoded from it, so a uid
    that will not parse is a decode nobody understands — filing it anyway
    would put somebody's building under a made-up server."""
    return uid is not None and uid.isdigit() and len(uid) > _UID_SERVER_SUFFIX


def _map_server(observation: Observation, tile: Tile) -> int | None:
    """The server whose map the response describes: the viewport's own
    `serverId`, else the tile's f103. Never the uid's: that is where the
    player was born, and a migration does not change it."""
    server = observation.payload.get("serverId")
    if isinstance(server, int) and not isinstance(server, bool):
        return server
    return tile.server_id


def _mission_row(observation: Observation, tile: Tile, bucket: str) -> NormalizedRow | None:
    """A started, plunderable dispatch mission; None for anything else."""
    mission = tile.mission
    if mission is None or tile.object_type != DISPATCH_MISSION_TYPE:
        return None
    if mission.uuid is None or mission.mission_id is None:
        return None
    if mission.started_ms is None or mission.finish_ms is None:
        return None
    uid = mission.owner_uid
    owner = int(uid) if uid is not None and _usable_uid(uid) else None
    # The MAP's server, which is where the mission can be plundered. Until 1.7.0
    # this was the owner's uid server whenever the uid parsed, so a mission of
    # somebody who had migrated in was listed on the server they had left.
    server_id = _map_server(observation, tile)
    if server_id is None:
        return None
    return NormalizedRow(
        target_table="dispatch_mission_snapshots",
        # Scoped by the MISSION and hashed over its own tile, so the same state
        # seen from overlapping viewports is one row, not one per pan.
        idempotency_key=entry_idempotency_key(
            observation, f"mission:{mission.uuid}", bucket, tile.raw
        ),
        row={
            **_common(observation, tile, server_id),
            "mission_id": mission.mission_id,
            "mission_uuid": str(mission.uuid),
            "owner_game_uid": owner,
            "alliance_external_id": mission.alliance_id,
            "started_at": datetime.fromtimestamp(mission.started_ms / 1000, UTC).isoformat(),
            "ends_at": datetime.fromtimestamp(mission.finish_ms / 1000, UTC).isoformat(),
        },
    )


def _site_row(observation: Observation, tile: Tile, bucket: str) -> NormalizedRow | None:
    """A season site in whatever state it is in; None for anything else.

    EVERY STATE IS STORED, unlike a mission, where only a started one is of
    use. An unlit lantern is the interesting row here: its cat id already
    says what it will reveal, so the map can point at the lanterns worth
    lighting. The participants are kept as they arrive — a list of uids —
    because a count is all the screens need today and the list is what the
    wire carries.
    """
    site = tile.site
    if site is None or tile.object_type != SEASON_SITE_TYPE:
        return None
    if site.uuid is None or site.cat_id is None or site.expires_ms is None:
        return None
    if site.status is None:
        return None
    # The MAP's server (f103). A site has no owner to take one from, and it
    # stands on exactly one server's ground.
    server_id = tile.server_id
    if server_id is None:
        return None
    revealed = (
        None
        if site.revealed_ms is None
        else datetime.fromtimestamp(site.revealed_ms / 1000, UTC).isoformat()
    )
    return NormalizedRow(
        target_table="season_site_snapshots",
        # Scoped by the SITE and hashed over its own tile, so the same state
        # seen from overlapping viewports is one row, and a lantern being lit
        # (a new status in the tile) is a new one.
        idempotency_key=entry_idempotency_key(observation, f"site:{site.uuid}", bucket, tile.raw),
        row={
            **_common(observation, tile, server_id),
            "site_uuid": str(site.uuid),
            "cat_id": site.cat_id,
            "status": site.status,
            "expires_at": datetime.fromtimestamp(site.expires_ms / 1000, UTC).isoformat(),
            "revealed_at": revealed,
            "limit_seconds": site.limit_s,
            "participant_uids": list(site.participants),
        },
    )


def _viewport_row(observation: Observation, tiles: list[Tile], bucket: str) -> NormalizedRow | None:
    """Where the camera looked, which the city rows cannot say.

    A viewport writes a row per CITY, so ground with nobody on it writes
    nothing and "no rows here" means either "never swept" or "swept, empty".
    A sweeper cannot tell those apart, so it would re-walk the empty half of
    the map forever. This row is the difference.

    Everything needed is in the response itself — it echoes `x`, `y`,
    `viewLvl` and `serverId` — so this needs no correlation with the request
    and `renormalize` reconstructs the whole coverage history from
    observations already journalled.
    """
    payload = observation.payload
    center_x, center_y = payload.get("x"), payload.get("y")
    server_id = payload.get("serverId")
    if not isinstance(center_x, int) or not isinstance(center_y, int):
        return None
    if not isinstance(server_id, int):
        return None

    xs = [tile.x for tile in tiles]
    ys = [tile.y for tile in tiles]
    view_lvl = payload.get("viewLvl")
    return NormalizedRow(
        target_table="world_viewport_snapshots",
        idempotency_key=idempotency_key(observation, "viewport", bucket),
        row={
            "observation_id": str(observation.observation_id),
            "source_command": observation.source_command,
            "parser_version": PARSER_VERSION,
            "captured_at": observation.captured_at.isoformat(),
            "collector_id": str(observation.collector_id),
            "collected_from_server_id": observation.collected_from_server_id,
            # Every dispatch mission in the window, started or not, by uuid.
            # The row is keyed by the whole response, so each pan that differs
            # writes one: this is the only record of what a LATER look at the
            # same ground did and did not show (0340). An empty list is a
            # statement - "looked, none here" - and is written as one.
            "raw": {
                "missions": sorted(
                    str(tile.mission.uuid)
                    for tile in tiles
                    if tile.object_type == DISPATCH_MISSION_TYPE
                    and tile.mission is not None
                    and tile.mission.uuid is not None
                )
            },
            # The MAP's server, from the response's own field. Unlike a city,
            # whose server comes from its uid, the ground being looked at
            # belongs to exactly one server and the response names it.
            "server_id": server_id,
            "center_x": center_x,
            "center_y": center_y,
            "view_lvl": view_lvl if isinstance(view_lvl, int) else None,
            # The box the OBJECTS fell in, not the box the camera saw:
            # `points` carries objects only, so over empty ground this is much
            # smaller than the window. Stored so the coverage view's assumed
            # half-extents can be audited rather than trusted.
            "object_count": len(tiles),
            "min_x": min(xs) if xs else None,
            "max_x": max(xs) if xs else None,
            "min_y": min(ys) if ys else None,
            "max_y": max(ys) if ys else None,
        },
    )


@register("world.get.new")
def normalize(observation: Observation) -> list[NormalizedRow]:
    bucket = observation.captured_at.date().isoformat()

    tiles = decode_viewport(observation.payload)
    rows: list[NormalizedRow] = []
    viewport = _viewport_row(observation, tiles, bucket)
    if viewport is not None:
        rows.append(viewport)
    for tile in tiles:
        mission_row = _mission_row(observation, tile, bucket)
        if mission_row is not None:
            rows.append(mission_row)
            continue
        site_row = _site_row(observation, tile, bucket)
        if site_row is not None:
            rows.append(site_row)
            continue
        building = tile.building
        if tile.object_type == SEASON_BUILDING_TYPE and building is not None:
            uid = building.owner_uid
            if not _usable_uid(uid):
                continue
            assert uid is not None
            server_id = _server_from_uid(uid)
            rows.append(
                NormalizedRow(
                    target_table="season_building_snapshots",
                    # Scoped by the BUILDING, not the tile: a coordinate can be
                    # rebuilt on, and one object's levelling is the history
                    # worth keeping distinct.
                    idempotency_key=idempotency_key(
                        observation, f"building:{building.object_id or tile.point_id}", bucket
                    ),
                    row={
                        **_common(observation, tile, server_id),
                        "game_uid": int(uid),
                        "object_id": building.object_id,
                        "building_type_id": building.type_id,
                        "level": building.level,
                    },
                    entity_refs={
                        "player": {"game_uid": int(uid), "server_id": server_id},
                    },
                )
            )
            continue

        city = tile.city
        if tile.object_type != CITY_TYPE or city is None:
            continue
        # The uid has to be numeric: it becomes `game_uid`, a bigint, and it
        # is what the server is decoded from. A tile whose uid will not parse
        # is a decode nobody understands, and guessing a server for it would
        # file somebody's city under the wrong one.
        uid = city.uid
        if uid is None or not uid.isdigit() or len(uid) <= _UID_SERVER_SUFFIX:
            continue
        server_id = _server_from_uid(uid)
        map_server = _map_server(observation, tile)
        refs: dict[str, dict[str, Any]] = {
            "player": {
                "game_uid": int(uid),
                "server_id": server_id,
                "name": city.name,
            },
        }
        # The alliance the map draws the base in (0334). Filed under the map's
        # server: an alliance is on the server whose ground its bases stand on,
        # which is what a board names too, and a migrated alliance is a new row
        # there exactly as it is when a board first shows it on the new server.
        # Without a map server there is nothing to file it under, so the row says
        # nothing about the alliance rather than something it cannot back.
        in_alliance: bool | None = None
        if map_server is not None:
            in_alliance = city.alliance_id is not None
            if city.alliance_id is not None:
                refs["alliance"] = {
                    "server_id": map_server,
                    "external_id": city.alliance_id,
                    "name": None,
                    "code": city.alliance_tag,
                }
        rows.append(
            NormalizedRow(
                target_table="world_city_snapshots",
                # Scoped by the TILE, not by the player. One viewport can only
                # hold a given coordinate once, and two overlapping pans of the
                # same ground in one day are the same fact — the payload hash
                # in the key is what separates them when the map has moved on.
                idempotency_key=idempotency_key(observation, f"tile:{tile.point_id}", bucket),
                row={
                    **_common(observation, tile, server_id),
                    "map_server_id": map_server,
                    "game_uid": int(uid),
                    "name": city.name,
                    "hq_level": city.hq_level,
                    # Epoch SECONDS; in the past once the shield is down, absent when
                    # the base was never shielded. NOT when the shield really ends:
                    # only `> captured_at`, "up when seen", is true (0443).
                    "shield_end_at": _shield_end(city.shield_end),
                    # The client's `decoration` id; null is the plain HQ tower. Its
                    # end is null for a skin that never does.
                    "skin_id": city.skin_id,
                    "skin_end_at": _skin_end(city.skin_end_ms),
                    # True / false: the map drew it in an alliance / in none.
                    # NULL only on rows from before 1.7.0, which never looked.
                    "in_alliance": in_alliance,
                    # The alliance's tag as the map printed it at this sighting;
                    # the alliance row's own code is only as fresh as the first one.
                    "alliance_code": city.alliance_tag if in_alliance else None,
                },
                entity_refs=refs,
            )
        )
    return rows
