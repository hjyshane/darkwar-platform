"""The Ragnarok season map, for the dashboard's Capture plan page.

Sites are the `worldcity` rows of season play type 6; Merchant Guilds are the
`trade_post` rows of group 4. The dashboard commits the result as a file
(`features/capturePlan/ragnarokSites.json`), so nothing is uploaded.
"""

from __future__ import annotations

from itertools import pairwise
from typing import Any

from dw_collector.gamedata.luatable import Datatable

RAGNAROK = "6"
GUILD_GROUP = "4"
# `eden_city_type`
KINDS = {0: "altar", 1: "pass", 3: "outpost", 4: "fortress", 5: "temple"}
# `belong_eden_camp` is 3..10 for camps 1..8, and 0 for none.
CAMP_IDS = range(3, 11)


class SeasonMapError(ValueError):
    pass


def _site(row: dict[str, Any]) -> list[Any]:
    try:
        x, y = row["location"]
        camp_id = int(row["belong_eden_camp"] or 0)
        if camp_id and camp_id not in CAMP_IDS:
            raise ValueError(f"camp id {camp_id}")
        return [
            int(row["id"]),
            int(x),
            int(y),
            KINDS[int(row["eden_city_type"])],
            int(row["level"]),
            # The client counts opening days from 0; the page counts from 1.
            int(row["open_time"][0][1]) + 1,
            camp_id - CAMP_IDS.start + 1 if camp_id else 0,
            [int(near) for near in row.get("nearBy") or []],
        ]
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise SeasonMapError(f"worldcity {row.get('id')}: {exc!r}") from exc


def _guild(row_id: str, row: dict[str, Any]) -> list[int]:
    try:
        x, y = str(row["xy"]).split("|")
        return [int(x), int(y)]
    except (KeyError, ValueError) as exc:
        raise SeasonMapError(f"trade_post {row_id}: {exc!r}") from exc


def season_map(cities: Datatable, posts: Datatable, client_version: str) -> dict[str, Any]:
    """`{"client", "sites": [[id, x, y, kind, level, opens, camp, near]], "guilds"}`."""
    sites = sorted(
        (
            _site(row)
            for row in cities.rows.values()
            # Compared as text: the client mixes numbers and strings here.
            if str(row.get("seasonPlayType")) == RAGNAROK and str(row.get("is_delete")) != "1"
        ),
        key=lambda site: site[0],
    )
    for before, after in pairwise(sites):
        if before[0] == after[0]:
            raise SeasonMapError(f"worldcity {after[0]} is listed twice")
    guilds = sorted(
        _guild(row_id, row)
        for row_id, row in posts.rows.items()
        if str(row.get("group")) == GUILD_GROUP
    )
    return {"client": client_version, "sites": sites, "guilds": guilds}
