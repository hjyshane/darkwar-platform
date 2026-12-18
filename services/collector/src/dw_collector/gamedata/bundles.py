"""The game client's downloaded data bundles → their text assets.

The client keeps its datatables and localisation as Unity AssetBundles under
`/sdcard/Android/data/com.readygo.dark.gp/files/AssetBundles` (copied out
with adb; docs/runbooks/game-data.md). Two things stand between a bundle
and a reader:

- Every bundle file starts with eight bytes, `UnityRaw`, glued in front of an
  otherwise ordinary `UnityFS` bundle. UnityPy reads the bundle fine once
  they are gone, and finds nothing at all while they are there.
- The assets inside are TextAssets whose names collide — every language's
  `Dialog_1` is called `Dialog_1` — so they are keyed by container path
  (`assets/main/datatable/localization/english/dictionaries/dialog_1.txt`),
  which does not.

The full set of bundles is not on the device but in the install-time asset
pack the Play Store delivers beside the APK. That was one split,
`split_install_time_pack.apk`, up to game build 1.250.672; from 1.250.675 it
is four — `split_install_time_resources_1/2/3.apk` (art) and
`split_install_time_scripts.apk` (data tables and Lua). `iter_bundles` reads
any number of them, in the order given, so a reader never has to know which
split holds what.

UnityPy is the `gamedata` extra, imported here and nowhere else, so the
collector itself never needs it.
"""

from __future__ import annotations

import zipfile
from collections.abc import Callable, Generator, Iterable, Sequence
from contextlib import closing
from pathlib import Path

PREFIX = b"UnityRaw"

BundleFilter = Callable[[str], bool]


def _every_bundle(_path: str) -> bool:
    return True


def iter_bundles(
    packs: Iterable[Path], keep: BundleFilter = _every_bundle
) -> Generator[tuple[str, bytes], None, None]:
    """(entry path, bytes) of every `.bundle` in the packs that `keep` accepts.

    Packs are read in the order given and each in its own entry order, so when
    two packs hold a bundle of the same name the first one given comes first.
    A pack is a zip opened only while its entries are being read.
    """
    for pack in packs:
        with zipfile.ZipFile(pack) as z:
            for path in z.namelist():
                if path.endswith(".bundle") and keep(path):
                    yield path, z.read(path)


def first_bundle(packs: Iterable[Path], keep: BundleFilter) -> bytes | None:
    """The bytes of the first bundle `keep` accepts across the packs, or None."""
    with closing(iter_bundles(packs, keep)) as entries:
        for _, data in entries:
            return data
    return None


def count_bundles(packs: Sequence[Path], keep: BundleFilter) -> dict[Path, int]:
    """How many bundles `keep` accepts in each pack, read from the zip index
    alone. The commands print it so a split that was left out, or one that
    holds none of what they need, is visible instead of a smaller result."""
    counts: dict[Path, int] = {}
    for pack in packs:
        with zipfile.ZipFile(pack) as z:
            counts[pack] = sum(
                1 for path in z.namelist() if path.endswith(".bundle") and keep(path)
            )
    return counts


def strip_prefix(data: bytes) -> bytes:
    """The bundle without the client's eight-byte prefix, if it has one."""
    return data[len(PREFIX) :] if data.startswith(PREFIX) else data


def text_assets(data: bytes) -> dict[str, bytes]:
    """Every TextAsset in one bundle, keyed by lower-cased container path."""
    import UnityPy

    env = UnityPy.load(strip_prefix(data))
    # A container entry is a pointer; UnityPy's types call its id m_PathID,
    # the object it points at calls it path_id.
    by_id = {
        getattr(ptr, "m_PathID", None) or getattr(ptr, "path_id", None): path
        for path, ptr in (env.container or {}).items()
    }
    out: dict[str, bytes] = {}
    for obj in env.objects:
        if obj.type.name != "TextAsset":
            continue
        asset = obj.read()
        script = getattr(asset, "m_Script", None)
        if script is None:
            script = asset.script
        if isinstance(script, str):
            script = script.encode("utf-8", "surrogateescape")
        key = by_id.get(obj.path_id) or f"{asset.m_Name}#{obj.path_id}"
        out[key.lower()] = bytes(script)
    return out


def read_dir(directory: Path) -> dict[str, bytes]:
    """All text assets from every `*.bundle` in a directory."""
    assets: dict[str, bytes] = {}
    for path in sorted(directory.glob("*.bundle")):
        assets.update(text_assets(path.read_bytes()))
    return assets
