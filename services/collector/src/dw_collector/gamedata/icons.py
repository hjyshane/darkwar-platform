"""Game icons out of the client's asset pack, small enough for a database row.

The data tables name a sprite for each hero, weapon, gear piece and item
(catalog.icon_refs); the sprites live in the install-time asset pack the
Play Store delivers beside the APK, copied off BlueStacks into
C:/DW_data/gamedata/apk and never committed (docs/runbooks/game-data.md).
Each split is a zip of AssetBundles; the images are in the sprite, atlas and
texture bundles. Up to game build 1.250.672 that was one split,
`split_install_time_pack.apk` (~2 GB, about 1,169 image bundles of 4,288);
from 1.250.675 the art is spread over `split_install_time_resources_1/2/3.apk`
(153 / 783 / 315 image bundles), so every split has to be passed.

The art is the game company's. It goes to a members-only table (0232) as a
small WebP, never to a public URL (user, 2026-10-05).

UnityPy and Pillow are the `gamedata` extra, imported here only.
"""

from __future__ import annotations

import base64
import io
import re
from collections.abc import Iterable, Sequence
from contextlib import closing
from pathlib import Path
from typing import Any

from dw_collector.gamedata.bundles import BundleFilter, iter_bundles, strip_prefix

# Long side in pixels. The dashboard draws icons at 24-64 px; 96 keeps them
# sharp on a high-density screen and a hero portrait near 6 KB.
ICON_SIZE = 96
WEBP_QUALITY = 80

# Only these bundles hold images; models, audio and prefabs are most of the
# pack and are never opened.
_IMAGE_BUNDLE = re.compile(r"sprite|atlas|texture|icon")


def is_image_bundle(path: str) -> bool:
    """Whether a pack entry is one of the bundles that can hold a sprite."""
    return bool(_IMAGE_BUNDLE.search(path.rsplit("/", 1)[-1]))


def to_webp(image: Any, size: int = ICON_SIZE) -> tuple[str, int, int]:
    """A PIL image as base64 WebP no larger than `size` on its long side,
    with its width and height."""
    img = image.convert("RGBA")
    img.thumbnail((size, size))
    buf = io.BytesIO()
    img.save(buf, format="WEBP", quality=WEBP_QUALITY, method=6)
    return base64.b64encode(buf.getvalue()).decode("ascii"), img.width, img.height


def extract(
    packs: Sequence[Path],
    wanted: Iterable[str],
    *,
    keep: BundleFilter = is_image_bundle,
    size: int = ICON_SIZE,
) -> dict[str, dict[str, Any]]:
    """{sprite name: {icon_key, image, width, height}} for every wanted
    sprite found in the asset packs. A name in more than one bundle takes the
    first, packs in the order given; reading stops once everything is found.
    `keep` narrows the bundles opened when the caller knows which hold them."""
    import UnityPy

    remaining = set(wanted)
    found: dict[str, dict[str, Any]] = {}
    if not remaining:
        return found
    with closing(iter_bundles(packs, keep)) as entries:
        for _, data in entries:
            env = UnityPy.load(strip_prefix(data))
            for obj in env.objects:
                if obj.type.name != "Sprite":
                    continue
                sprite = obj.read()
                key = sprite.m_Name
                if key not in remaining:
                    continue
                image, width, height = to_webp(sprite.image, size)
                found[key] = {"icon_key": key, "image": image, "width": width, "height": height}
                remaining.discard(key)
            if not remaining:
                break
    return found
