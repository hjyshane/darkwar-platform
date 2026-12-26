"""The season map export: client tables in, the dashboard's site file out.

Tables are written by hand here; no bundle is read.
"""

from __future__ import annotations

from typing import Any

import pytest

from dw_collector.gamedata.luatable import Datatable
from dw_collector.gamedata.season_map import SeasonMapError, season_map


def _table(rows: dict[str, dict[str, Any]]) -> Datatable:
    columns = tuple(sorted({column for row in rows.values() for column in row}))
    return Datatable(columns, rows)


def _site(**changes: Any) -> dict[str, Any]:
    row: dict[str, Any] = {
        "id": 1046,
        "location": [76, 976],
        "eden_city_type": 3,
        "level": 1,
        "open_time": [[1, 0]],
        "belong_eden_camp": 3,
        "nearBy": [1025],
        "seasonPlayType": 6,
        "is_delete": 0,
    }
    row.update(changes)
    return row


def _export(
    cities: dict[str, dict[str, Any]], posts: dict[str, dict[str, Any]] | None = None
) -> dict[str, Any]:
    return season_map(_table(cities), _table(posts or {}), "1.2.3")


def test_normal_row() -> None:
    result = _export({"1046": _site()})

    assert result["client"] == "1.2.3"
    assert result["sites"] == [[1046, 76, 976, "outpost", 1, 1, 1, [1025]]]


def test_sites_are_sorted_by_id() -> None:
    result = _export({"2": _site(id=2000), "1": _site(id=999)})

    assert [site[0] for site in result["sites"]] == [999, 2000]


def test_missing_neighbours_is_empty() -> None:
    row = _site()
    del row["nearBy"]

    assert _export({"1046": row})["sites"][0][7] == []


def test_no_camp_is_zero() -> None:
    assert _export({"1046": _site(belong_eden_camp=0)})["sites"][0][6] == 0


def test_other_seasons_and_deleted_rows_are_left_out() -> None:
    result = _export(
        {
            "1": _site(id=1, seasonPlayType=5),
            "2": _site(id=2, is_delete=1),
            "3": _site(id=3, seasonPlayType="6", is_delete=""),
        }
    )

    assert [site[0] for site in result["sites"]] == [3]


@pytest.mark.parametrize(
    "changes",
    [{"location": [76]}, {"eden_city_type": 9}, {"belong_eden_camp": 11}, {"open_time": None}],
)
def test_malformed_row_names_the_site(changes: dict[str, Any]) -> None:
    with pytest.raises(SeasonMapError, match="1046"):
        _export({"1046": _site(**changes)})


def test_same_site_twice_is_refused() -> None:
    with pytest.raises(SeasonMapError, match="1046"):
        _export({"1": _site(), "2": _site()})


def test_guilds() -> None:
    result = _export(
        {},
        {
            "32004": {"group": 4, "xy": "500|500"},
            "31000": {"group": 3, "xy": "100|100"},
        },
    )

    assert result["guilds"] == [[500, 500]]


def test_malformed_guild_names_the_row() -> None:
    with pytest.raises(SeasonMapError, match="32004"):
        _export({}, {"32004": {"group": 4, "xy": "500"}})
