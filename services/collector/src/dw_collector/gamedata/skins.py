"""Base skins: what a player's base can wear on the world map in place of its
HQ tower.

`decoration.bytes` lists every cosmetic the client knows; type 1 is the base
skin, and its id is what a city tile carries in 3.23 (protocol/worldmap.py).
Each names a 2D picture (`dress_icon_NNN`) in the item-icon atlas, drawn from
the same corner the map is seen from, so nothing has to be rendered.

The default shelter has no `model_world`: it is the HQ tower, which has its own
pictures (towers.py), and is left out.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from contextlib import closing
from pathlib import Path
from typing import Any

from dw_collector.gamedata.bundles import iter_bundles, text_assets
from dw_collector.gamedata.luatable import decode
from dw_collector.gamedata.names import datatable_bytes, localisation

# The sprites are 128 px, and the map draws a base larger than an icon.
SKIN_SIZE = 128

_BASE_SKIN = "1"
_ICON_BUNDLE = "atlas__itemicons_"
_TABLE_BUNDLES = ("datatable_config", "datatable_langslice_localization_dialog_")


def is_table_bundle(path: str) -> bool:
    """The bundles holding the data tables and the names."""
    return any(name in path for name in _TABLE_BUNDLES)


def is_skin_icon_bundle(path: str) -> bool:
    return _ICON_BUNDLE in path


def read_tables(packs: Sequence[Path]) -> dict[str, bytes]:
    """The data tables and localisation files of every pack given."""
    assets: dict[str, bytes] = {}
    with closing(iter_bundles(packs, is_table_bundle)) as entries:
        for _, bundle in entries:
            for key, data in text_assets(bundle).items():
                assets.setdefault(key, data)
    return assets


def base_skins(assets: Mapping[str, bytes]) -> list[dict[str, Any]]:
    """{skin_id, name, name_ko, sprite} for every skin a base can wear.

    Raises KeyError when the assets hold no `decoration` table.
    """
    rows = decode(datatable_bytes(assets, "decoration"), "decoration").rows
    english, korean = localisation(assets, "English"), localisation(assets, "Korean")
    skins: list[dict[str, Any]] = []
    for row_id, row in rows.items():
        sprite = str(row.get("icon") or "").strip()
        if str(row.get("type")) != _BASE_SKIN or not row.get("model_world") or not sprite:
            continue
        key = str(row.get("name") or "").strip()
        skins.append(
            {
                "skin_id": int(row_id),
                "name": english.get(key, "").strip() or None,
                "name_ko": korean.get(key, "").strip() or None,
                "sprite": sprite,
            }
        )
    return sorted(skins, key=lambda skin: skin["skin_id"])


def skin_icon_key(skin_id: int) -> str:
    """`icon_key` of a skin's picture. Not the sprite's own name: an item that
    unlocks the skin is drawn with the same sprite, and `game-icons` would
    write its smaller copy over this one."""
    return f"base_skin_{skin_id}"
