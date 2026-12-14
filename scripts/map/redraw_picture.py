"""Redraw the map picture so its buildings sit where the game has them.

WHY. The dashboard draws a game coordinate with one uniform rule
(packages/ui/src/mapProjection.ts, MAP_INSET in mapLayout.ts): the frame is
the world's edge and every tile is the same size. The picture was drawn by
hand, and on 2026-12-14 the owner saw GNSQ, ES_1, GAR7 and BaO inside the
Capital on #/map/580 when in the game they sit on its border. Measured:

- The game's 60 fixed buildings (world type 11, game_cities.json) land
  25-35 px from their icons in the picture, in no single direction: the
  icons were placed by eye.
- The Capital is drawn about 20% too big and pushed north-west. The block
  no base stands in is x 449-551, y 446-549; the picture's square, read
  with the uniform rule, is x 430-550, y 463-584. No change of scale or
  offset fixes it without moving everything else further off.

So the PICTURE moves, not the rule. A thin-plate spline takes every output
pixel back to the pixel of the drawn picture it should show, with these held:
each building's icon and label onto its game position (as a rigid block, so
text does not bend), the Capital's square onto its real block, and the frame
still. Icons with no city in game_cities.json move with their neighbours.
Three icons whose badge touches the frame stay where they are: the frame is
copied as is, so moving them would tear the badge. One of them has a city,
(33, 369), which is left about 41 px (13 tiles) right of its icon.

WHAT IT DOES NOT DO. It does not change MAP_INSET, the projection or the
picture's size: the frame stays 55 px and the picture 3164 x 2664, so
checkMapImageSize and every caller are untouched.

USAGE. The input must be the picture as drawn, not this script's output:
the script refuses anything else, so it cannot warp twice.

    git show 16486469:apps/dashboard/public/map.webp > /tmp/map-drawn.webp
    uv run --with pillow --with numpy python scripts/map/redraw_picture.py \\
        /tmp/map-drawn.webp scripts/map/game_cities.json apps/dashboard/public/map.webp
    cp apps/dashboard/public/map.webp apps/desktop/public/map.webp
"""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

DRAWN_SHA256 = "c4fb96258dd298d296a68e5cf665e961e7c98ae20458e6cca1034d1891252ed0"
WIDTH, HEIGHT = 3164, 2664
FRAME = 55.0  # MAP_INSET: the world starts 55 px in on every side
TILE_X, TILE_Y = 3054 / 1000, 2554 / 1000

# The drawn Capital square: centres of its border lines, read off the pixels
# (left line 1360-1366, right 1735-1741, top 1111-1117, bottom 1422-1428).
DRAWN_CAPITAL_X = (1363.0, 1738.0)
DRAWN_CAPITAL_Y = (1114.0, 1425.0)

# Anchors that make an icon and its label move as one block.
SPRITE = [(0, 0), (-28, -18), (28, -18), (-28, 32), (28, 32)]
CAPITAL_SPRITE = [(0, 0), (-45, -78), (45, -78)]
EDGE_MARGIN = 12  # anchors closer than this to the frame line are dropped
CROWD = 45  # a label anchor this close to another icon's anchor gives way
CAPITAL_CLEARANCE = 30
GRID_STEP = 4


def to_px(u: np.ndarray | float, v: np.ndarray | float) -> tuple:
    """Continuous game coordinate (a tile's centre is x + 0.5) to picture px."""
    return FRAME + np.asarray(u) * TILE_X, FRAME + (1000 - np.asarray(v)) * TILE_Y


def detect_icons(rgb: np.ndarray) -> np.ndarray:
    """Centres of the building sprites: lavender-grey blobs of icon size."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    bright = (r + g + b) / 3
    mask = (b >= g - 2) & (bright > 120) & (np.abs(r - b) < 45) & (bright < 250)
    h, w = mask.shape
    seen = np.zeros_like(mask)
    centres = []
    for y0, x0 in zip(*np.nonzero(mask), strict=True):
        if seen[y0, x0]:
            continue
        stack = [(y0, x0)]
        seen[y0, x0] = True
        pts = []
        while stack:
            y, x = stack.pop()
            pts.append((y, x))
            for dy in (-2, -1, 0, 1, 2):
                for dx in (-2, -1, 0, 1, 2):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not seen[ny, nx]:
                        seen[ny, nx] = True
                        stack.append((ny, nx))
        if len(pts) < 400:
            continue
        p = np.array(pts)
        bw = p[:, 1].max() - p[:, 1].min() + 1
        bh = p[:, 0].max() - p[:, 0].min() + 1
        if 35 <= bw <= 140 and 35 <= bh <= 140 and 0.5 <= bw / bh <= 1.6:
            centres.append((p[:, 1].mean(), p[:, 0].mean()))
    return np.array(centres)


def detect_labels(rgb: np.ndarray, icons: np.ndarray) -> list[tuple[int, int, int] | None]:
    """Each icon's badge-and-label row above it: (left, right, y) in px."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    orange = (r > 190) & (g > 80) & (g < 190) & (b < 90)
    grey = (np.abs(r - g) < 15) & (b > 120) & (b >= g - 45) & ((r + g + b) / 3 > 145)
    label = orange | grey
    out: list[tuple[int, int, int] | None] = []
    for cx_f, cy_f in icons:
        cx, cy = round(cx_f), round(cy_f)
        best = None
        for dy in range(-110, -40, 3):
            y = cy + dy
            base = max(0, cx - 220)
            xs = np.nonzero(label[y, base : cx + 320])[0]
            if len(xs) == 0:
                continue
            runs, start, prev = [], xs[0], xs[0]
            for x in xs[1:]:
                if x - prev > 6:
                    runs.append((start, prev))
                    start = x
                prev = x
            runs.append((start, prev))
            for a, b_ in runs:
                left, right = a + base, b_ + base
                over_icon = left <= cx + 40 and right >= cx - 40 and right - left > 80
                if over_icon and (best is None or right - left > best[1] - best[0]):
                    best = (int(left), int(right), int(y))
        out.append(best)
    return out


def pair_cities(cities: np.ndarray, icons: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Each city's icon: nearest under a per-axis straight-line fit."""
    guess = np.c_[to_px(cities[:, 0] + 0.5, cities[:, 1] + 0.5)]
    limit = 160.0
    for _ in range(4):
        d = np.linalg.norm(guess[:, None, :] - icons[None, :, :], axis=2)
        j = d.argmin(1)
        ok = d[np.arange(len(cities)), j] < limit
        ax, bx = np.polyfit(cities[ok, 0], icons[j[ok], 0], 1)
        ay, by = np.polyfit(cities[ok, 1], icons[j[ok], 1], 1)
        guess = np.c_[ax * cities[:, 0] + bx, ay * cities[:, 1] + by]
        limit = 80.0
    d = np.linalg.norm(guess[:, None, :] - icons[None, :, :], axis=2)
    j = d.argmin(1)
    ok = d[np.arange(len(cities)), j] < limit
    if len(set(j[ok])) != ok.sum():
        raise SystemExit("an icon matched two cities")
    return j, ok


def kernel(r2: np.ndarray) -> np.ndarray:
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.nan_to_num(0.5 * r2 * np.log(r2))


def thin_plate(dst: np.ndarray, src: np.ndarray, scale: float = 1000.0):
    """The spline taking dst points onto src points, as a function."""
    _, first = np.unique(np.round(dst, 2), axis=0, return_index=True)
    keep = np.sort(first)
    p = dst[keep] / scale
    n = len(p)
    a = np.zeros((n + 3, n + 3))
    a[:n, :n] = kernel(((p[:, None, :] - p[None, :, :]) ** 2).sum(-1))
    a[:n, n:] = np.c_[np.ones(n), p]
    a[n:, :n] = a[:n, n:].T
    rhs = np.zeros((n + 3, 2))
    rhs[:n] = src[keep] / scale
    coef = np.linalg.solve(a, rhs)

    def evaluate(points: np.ndarray) -> np.ndarray:
        parts = []
        for i in range(0, len(points), 8000):
            q = points[i : i + 8000] / scale
            k = kernel(((q[:, None, :] - p[None, :, :]) ** 2).sum(-1))
            parts.append((k @ coef[:n] + np.c_[np.ones(len(q)), q] @ coef[n:]) * scale)
        return np.vstack(parts)

    return evaluate


def frame_points() -> np.ndarray:
    lo, hi_x, hi_y = FRAME, WIDTH - FRAME, HEIGHT - FRAME
    pts = [(x, y) for x in np.arange(lo, hi_x + 1, 30.0) for y in (lo, hi_y)]
    pts += [(x, y) for y in np.arange(lo + 30.0, hi_y, 30.0) for x in (lo, hi_x)]
    return np.array(pts)


def capital_points(zone: dict) -> tuple[np.ndarray, np.ndarray]:
    """The drawn square's border (src) and the real block's (dst)."""
    dst_x = (to_px(zone["x"][0], 0)[0], to_px(zone["x"][1], 0)[0])
    dst_y = (to_px(0, zone["y"][1])[1], to_px(0, zone["y"][0])[1])
    (sx0, sx1), (sy0, sy1) = DRAWN_CAPITAL_X, DRAWN_CAPITAL_Y
    src, dst = [], []
    for t in np.linspace(0, 1, 7):
        for side in (0, 1):
            src.append((DRAWN_CAPITAL_X[side], sy0 + t * (sy1 - sy0)))
            dst.append((dst_x[side], dst_y[0] + t * (dst_y[1] - dst_y[0])))
            src.append((sx0 + t * (sx1 - sx0), DRAWN_CAPITAL_Y[side]))
            dst.append((dst_x[0] + t * (dst_x[1] - dst_x[0]), dst_y[side]))
    return np.array(src), np.array(dst)


def inside_capital(x: float, y: float, pad: float = 5.0) -> bool:
    return (
        DRAWN_CAPITAL_X[0] - pad <= x <= DRAWN_CAPITAL_X[1] + pad
        and DRAWN_CAPITAL_Y[0] - pad <= y <= DRAWN_CAPITAL_Y[1] + pad
    )


def near_frame(x: float, y: float, margin: float) -> bool:
    return (
        x < FRAME + margin
        or x > WIDTH - FRAME - margin
        or y < FRAME + margin
        or y > HEIGHT - FRAME - margin
    )


def upsample(field: np.ndarray, step: int) -> np.ndarray:
    """Bilinear, with grid point i at pixel i * step exactly."""
    ys, xs = np.arange(HEIGHT) / step, np.arange(WIDTH) / step
    y0, x0 = np.floor(ys).astype(int), np.floor(xs).astype(int)
    fy, fx = (ys - y0)[:, None], (xs - x0)[None, :]
    top = field[y0][:, x0] * (1 - fx) + field[y0][:, x0 + 1] * fx
    bottom = field[y0 + 1][:, x0] * (1 - fx) + field[y0 + 1][:, x0 + 1] * fx
    return top * (1 - fy) + bottom * fy


def main(drawn: Path, data: Path, out: Path) -> None:
    if hashlib.sha256(drawn.read_bytes()).hexdigest() != DRAWN_SHA256:
        raise SystemExit(f"{drawn} is not the picture as drawn (see USAGE)")
    picture = np.asarray(Image.open(drawn).convert("RGBA")).astype(np.float32)
    if picture.shape[:2] != (HEIGHT, WIDTH):
        raise SystemExit(f"unexpected size {picture.shape[1]}x{picture.shape[0]}")
    rgb = picture[..., :3].astype(int)
    facts = json.loads(data.read_text(encoding="utf-8"))
    cities = np.array(facts["cities"]["points"], dtype=float)

    icons = detect_icons(rgb)
    labels = detect_labels(rgb, icons)
    j, ok = pair_cities(cities, icons)
    city_src = icons[j[ok]]
    city_dst = np.c_[to_px(cities[ok, 0] + 0.5, cities[ok, 1] + 0.5)]
    cap_src, cap_dst = capital_points(facts["capital_zone"])
    frame = frame_points()

    # Pass 1 places the icons that have no city: wherever their neighbours go.
    first = thin_plate(np.vstack([city_dst, cap_dst, frame]), np.vstack([city_src, cap_src, frame]))
    icon_dst = icons.copy()
    for _ in range(6):
        icon_dst = icon_dst - (first(icon_dst) - icons)
    for i, k in enumerate(j[ok]):
        icon_dst[k] = city_dst[i]
    pinned = []
    for k, lab in enumerate(labels):
        if lab and (
            min(lab[0], icons[k][0] - 80) < FRAME + 8
            or lab[1] > WIDTH - FRAME - 8
            or lab[2] - 24 < FRAME + 8
        ):
            pinned.append(k)
            icon_dst[k] = icons[k]

    # Pass 2: every icon and its label as a block.
    a_src, a_dst, owner, sprite = [], [], [], []
    for k, (cx, cy) in enumerate(icons):
        move = icon_dst[k] - icons[k]
        is_capital = inside_capital(cx, cy)
        offsets = list(CAPITAL_SPRITE if is_capital else SPRITE)
        lab = None if is_capital else labels[k]
        if lab:
            left, right, ly = min(lab[0], cx - 80) - cx, lab[1] - cx, lab[2] - cy
            for x in (left + 12, (left + right) / 2, right - 12):
                offsets += [(x, ly - 14), (x, ly + 14)]
        for ox, oy in offsets:
            x, y = cx + ox, cy + oy
            if (not is_capital and inside_capital(x, y)) or near_frame(x, y, EDGE_MARGIN):
                continue
            a_src.append((x, y))
            a_dst.append((x + move[0], y + move[1]))
            owner.append(k)
            sprite.append((ox, oy) in SPRITE or is_capital)
    a_src, a_dst = np.array(a_src), np.array(a_dst)
    owner, sprite = np.array(owner), np.array(sprite)
    to_capital = np.linalg.norm(a_src[:, None] - cap_src[None], axis=2).min(1)
    to_frame = np.linalg.norm(a_src[:, None] - frame[None], axis=2).min(1)
    crowd = np.linalg.norm(a_src[:, None] - a_src[None], axis=2)
    crowd[owner[:, None] == owner[None, :]] = np.inf
    keep = sprite | ~(
        (to_capital < CAPITAL_CLEARANCE) | (to_frame < EDGE_MARGIN) | (crowd.min(1) < CROWD)
    )
    warp = thin_plate(
        np.vstack([a_dst[keep], cap_dst, frame]), np.vstack([a_src[keep], cap_src, frame])
    )

    gx = np.arange(0, WIDTH + 2 * GRID_STEP, GRID_STEP, dtype=float)
    gy = np.arange(0, HEIGHT + 2 * GRID_STEP, GRID_STEP, dtype=float)
    mesh_x, mesh_y = np.meshgrid(gx, gy)
    mapped = warp(np.c_[mesh_x.ravel(), mesh_y.ravel()])
    map_x = mapped[:, 0].reshape(mesh_x.shape)
    map_y = mapped[:, 1].reshape(mesh_x.shape)
    jac = (np.diff(map_x, axis=1)[:-1] * np.diff(map_y, axis=0)[:, :-1]) - (
        np.diff(map_x, axis=0)[:, :-1] * np.diff(map_y, axis=1)[:-1]
    )
    jac /= GRID_STEP**2
    if jac.min() <= 0:
        raise SystemExit(f"the warp folds (jacobian {jac.min():.3f})")

    sx = np.clip(upsample(map_x, GRID_STEP), 0, WIDTH - 1.001)
    sy = np.clip(upsample(map_y, GRID_STEP), 0, HEIGHT - 1.001)
    x0, y0 = np.floor(sx).astype(int), np.floor(sy).astype(int)
    fx, fy = (sx - x0)[..., None], (sy - y0)[..., None]
    drawn_px = (
        picture[y0, x0] * (1 - fx) * (1 - fy)
        + picture[y0, x0 + 1] * fx * (1 - fy)
        + picture[y0 + 1, x0] * (1 - fx) * fy
        + picture[y0 + 1, x0 + 1] * fx * fy
    )
    inner = np.zeros((HEIGHT, WIDTH), dtype=bool)
    edge = int(FRAME)
    inner[edge : HEIGHT - edge, edge : WIDTH - edge] = True
    result = np.where(inner[..., None], drawn_px, picture)
    Image.fromarray(np.clip(result + 0.5, 0, 255).astype(np.uint8), mode="RGBA").save(
        out, "WEBP", quality=92, method=6
    )

    moved = np.array([k not in pinned for k in j[ok]])
    print(
        json.dumps(
            {
                "icons": len(icons),
                "labels": sum(1 for lab in labels if lab),
                "cities_paired": int(ok.sum()),
                "cities_unpaired": cities[~ok].tolist(),
                "icons_left_in_place": [[round(icons[k][0]), round(icons[k][1])] for k in pinned],
                "city_error_px_max": float(
                    np.hypot(*(warp(city_dst[moved]) - city_src[moved]).T).max()
                ),
                "capital_error_px_max": float(np.hypot(*(warp(cap_dst) - cap_src).T).max()),
                "jacobian": [round(float(jac.min()), 3), round(float(jac.max()), 3)],
                "largest_move_px": float(np.hypot(map_x - mesh_x, map_y - mesh_y).max()),
            },
            indent=1,
        )
    )


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]))
