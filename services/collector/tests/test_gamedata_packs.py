"""Reading the client's install-time asset packs, one APK split or several.

Until game build 1.250.672 the Play Store delivered one asset pack,
`split_install_time_pack.apk`. From 1.250.675 the same bundles come in four:
`split_install_time_resources_1/2/3.apk` (art) and
`split_install_time_scripts.apk` (data tables and Lua). A reader given one of
them sees a fraction of the art and says nothing, so every reader takes a list
and walks it in order.

The packs here are tiny zips written by the test; UnityPy and lupa, which the
real readers use to open a bundle, are replaced by fakes so these run without
the `gamedata` extra.
"""

from __future__ import annotations

import re
import sys
import types
import zipfile
from pathlib import Path
from typing import Any

import pytest

from dw_collector.gamedata.bundles import count_bundles, first_bundle, iter_bundles


def _pack(path: Path, entries: dict[str, bytes]) -> Path:
    with zipfile.ZipFile(path, "w") as z:
        for name, data in entries.items():
            z.writestr(name, data)
    return path


@pytest.fixture
def split_packs(tmp_path: Path) -> list[Path]:
    """Two splits as 1.250.675 ships them: art in one, data tables in the other."""
    resources = _pack(
        tmp_path / "split_install_time_resources_1.apk",
        {
            "AndroidManifest.xml": b"manifest",
            "assets/AssetBundles/ui_sprite_hero_abc.bundle": b"hero",
            "assets/AssetBundles/gameres_art_buildings_a_build_daben_all_123.bundle": b"tower",
        },
    )
    scripts = _pack(
        tmp_path / "split_install_time_scripts.apk",
        {
            "assets/AssetBundles/datatable_config_luatxt_55_b_456.bundle": b"tables",
            "assets/AssetBundles/ui_sprite_item_def.bundle": b"item",
            "assets/AssetBundles/lua_scripts_net_55_789.bundle": b"lua",
        },
    )
    return [resources, scripts]


def test_iter_bundles_walks_every_pack_in_the_order_given(split_packs: list[Path]) -> None:
    names = [path.rsplit("/", 1)[-1] for path, _ in iter_bundles(split_packs)]

    assert names == [
        "ui_sprite_hero_abc.bundle",
        "gameres_art_buildings_a_build_daben_all_123.bundle",
        "datatable_config_luatxt_55_b_456.bundle",
        "ui_sprite_item_def.bundle",
        "lua_scripts_net_55_789.bundle",
    ]


def test_iter_bundles_skips_what_is_not_a_bundle_and_what_keep_refuses(
    split_packs: list[Path],
) -> None:
    got = dict(iter_bundles(split_packs, lambda path: "sprite" in path))

    assert got == {
        "assets/AssetBundles/ui_sprite_hero_abc.bundle": b"hero",
        "assets/AssetBundles/ui_sprite_item_def.bundle": b"item",
    }


def test_first_bundle_finds_it_in_whichever_pack_holds_it(split_packs: list[Path]) -> None:
    assert first_bundle(split_packs, lambda path: "datatable_config" in path) == b"tables"
    assert first_bundle(split_packs, lambda path: "daben_all" in path) == b"tower"
    assert first_bundle(split_packs, lambda path: "no_such_bundle" in path) is None


def test_count_bundles_says_what_each_pack_holds(split_packs: list[Path]) -> None:
    """The per-pack count the CLI prints, so a split left out shows as a zero
    or a missing line instead of a quietly smaller result."""
    counts = count_bundles(split_packs, lambda path: "sprite" in path)

    assert counts == {split_packs[0]: 1, split_packs[1]: 1}


class _FakeSprite:
    def __init__(self, name: str) -> None:
        self.m_Name = name
        self.image = name


class _FakeObject:
    def __init__(self, kind: str, name: str) -> None:
        self.type = types.SimpleNamespace(name=kind)
        self._name = name

    def read(self) -> _FakeSprite:
        return _FakeSprite(self._name)


def _fake_unitypy(monkeypatch: pytest.MonkeyPatch, sprites: dict[bytes, list[str]]) -> list[bytes]:
    """UnityPy whose `load` returns the sprites listed for a bundle's bytes;
    returns the list of bundles it was asked to open."""
    opened: list[bytes] = []

    def load(data: bytes) -> Any:
        opened.append(data)
        return types.SimpleNamespace(
            objects=[_FakeObject("Sprite", name) for name in sprites.get(data, [])]
        )

    monkeypatch.setitem(sys.modules, "UnityPy", types.SimpleNamespace(load=load))
    return opened


def test_extract_finds_sprites_spread_over_several_packs(
    split_packs: list[Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    from dw_collector.gamedata import icons

    opened = _fake_unitypy(monkeypatch, {b"hero": ["hero_icon_1"], b"item": ["item_icon_7"]})
    monkeypatch.setattr(icons, "to_webp", lambda image, size=96: (f"webp:{image}", 1, 1))

    found = icons.extract(split_packs, {"hero_icon_1", "item_icon_7"})

    assert sorted(found) == ["hero_icon_1", "item_icon_7"]
    assert found["item_icon_7"]["image"] == "webp:item_icon_7"
    # Only image bundles are opened: not the tower model, tables or Lua.
    assert opened == [b"hero", b"item"]


def test_extract_takes_the_first_pack_when_a_sprite_is_in_two(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from dw_collector.gamedata import icons

    first = _pack(tmp_path / "a.apk", {"assets/AssetBundles/ui_sprite_a.bundle": b"one"})
    second = _pack(tmp_path / "b.apk", {"assets/AssetBundles/ui_sprite_b.bundle": b"two"})
    opened = _fake_unitypy(monkeypatch, {b"one": ["shared"], b"two": ["shared"]})
    monkeypatch.setattr(icons, "to_webp", lambda image, size=96: ("webp", 1, 1))

    found = icons.extract([first, second], {"shared"})

    assert list(found) == ["shared"]
    # Everything wanted was found in the first pack; the second is not opened.
    assert opened == [b"one"]


def test_tower_levels_come_from_the_scripts_split(
    split_packs: list[Path], monkeypatch: pytest.MonkeyPatch
) -> None:
    from dw_collector.gamedata import towers

    seen: list[bytes] = []

    def text_assets(data: bytes) -> dict[str, bytes]:
        seen.append(data)
        return {"assets/main/datatable/luatxt_55/luadatatable/building.bytes": data}

    table = types.SimpleNamespace(
        rows={"400001": {"model_world": "building_400001_world"}, "100001": {"model_world": "x"}}
    )
    monkeypatch.setattr(towers, "text_assets", text_assets)
    monkeypatch.setattr(towers, "decode", lambda data, key: table)

    assert towers.read_level_models(split_packs) == {1: "building_400001_world"}
    assert seen == [b"tables"]


def test_render_tiers_names_the_packs_when_none_holds_the_tower_bundle(tmp_path: Path) -> None:
    from dw_collector.gamedata import towers

    scripts_only = _pack(
        tmp_path / "split_install_time_scripts.apk",
        {"assets/AssetBundles/datatable_config_luatxt_55_b_456.bundle": b"tables"},
    )

    with pytest.raises(LookupError, match=re.escape("split_install_time_scripts.apk")):
        towers.render_tiers([scripts_only], {1})


def test_game_towers_stops_when_the_data_table_split_is_left_out(split_packs: list[Path]) -> None:
    """Given only the art split, no `building.bytes` is found. That used to be
    a successful run that drew nothing; it exits 2 and says which split."""
    from typer.testing import CliRunner

    from dw_collector.cli import app

    resources_only = split_packs[0]
    result = CliRunner().invoke(app, ["game-towers", "--dry-run", "--pack", str(resources_only)])

    assert result.exit_code == 2
    assert "split_install_time_resources_1.apk: 0 data-table bundles" in result.output
    assert "split_install_time_scripts.apk" in result.output
