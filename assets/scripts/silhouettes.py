#!/usr/bin/env python3
"""Render the models as filled front-view silhouettes (ART.md 3.5 / 第 8 节).

    python assets/scripts/silhouettes.py

Reads assets/models/generated/*.glb, projects every triangle orthographically
onto the XY plane (the front view: X right, Y up), fills the projection with
black and writes three contact sheets:

    assets/models/previews/silhouette-dice.svg
    assets/models/previews/silhouette-mobs.svg
    assets/models/previews/silhouette-bosses.svg

Every model keeps its true relative size and stands on a common baseline, so
the sheets show both the shape and the size difference. The script also
reports the pairwise overlap (IoU) of the silhouettes, which is the number to
watch for the "两两可分" check: a pair whose IoU approaches 1.0 cannot be told
apart by shape alone.
"""
from __future__ import annotations

import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from inspect_glb import apply, load, node_matrix  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
GEN = ROOT / "assets" / "models" / "generated"
PREV = ROOT / "assets" / "models" / "previews"

COMP = {5120: ("b", 1), 5121: ("B", 1), 5122: ("h", 2),
        5123: ("H", 2), 5125: ("I", 4), 5126: ("f", 4)}
NCOMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def accessor_indices(j, bin_, idx):
    """Index buffer as a flat list of vertex indices."""
    a = j["accessors"][idx]
    bv = j["bufferViews"][a["bufferView"]]
    base = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    fmt, _ = COMP[a["componentType"]]
    n = a["count"]
    return list(struct.unpack_from("<" + str(n) + fmt, bin_, base))


def accessor_positions(j, bin_, idx):
    a = j["accessors"][idx]
    bv = j["bufferViews"][a["bufferView"]]
    base = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    fmt, _ = COMP[a["componentType"]]
    nc = NCOMP[a["type"]]
    n = a["count"]
    vals = struct.unpack_from("<" + str(n * nc) + fmt, bin_, base)
    return [tuple(vals[k * nc:k * nc + 3]) for k in range(n)]


def triangles(path: Path):
    """All triangles of a GLB in three.js space (Y up)."""
    j, bin_ = load(path)
    out = []
    for node in j.get("nodes", []):
        if "mesh" not in node:
            continue
        m = node_matrix(node)
        mesh = j["meshes"][node["mesh"]]
        for pr in mesh.get("primitives", []):
            pts = accessor_positions(j, bin_, pr["attributes"]["POSITION"])
            if "indices" in pr:
                idx = accessor_indices(j, bin_, pr["indices"])
            else:
                idx = list(range(len(pts)))
            for k in range(0, len(idx), 3):
                tri = [apply(m, pts[i]) for i in idx[k:k + 3]]
                if len(tri) == 3:
                    out.append(tri)
    return out


def signed_area(tri):
    """Area of the XY projection; the sign tells the winding."""
    (x0, y0, _), (x1, y1, _), (x2, y2, _) = tri
    return (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)


def project(tris):
    """Projected, winding-normalised triangles (CCW in the XY plane)."""
    out = []
    for t in tris:
        if signed_area(t) < 0:
            t = [t[0], t[2], t[1]]
        out.append([(p[0], p[1]) for p in t])
    return out


def bounds(tris):
    xs = [p[0] for t in tris for p in t]
    ys = [p[1] for t in tris for p in t]
    return min(xs), min(ys), max(xs), max(ys)


def raster(tris, scale, offset=(0.0, 0.0)):
    """Fill the projected triangles into a boolean mask (numpy, row 0 = bottom)."""
    import numpy as np
    from PIL import Image, ImageDraw

    x0, y0, x1, y1 = bounds(tris)
    w = max(1, int((x1 - x0) * scale) + 2)
    h = max(1, int((y1 - y0) * scale) + 2)
    img = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(img)
    for t in tris:
        pts = [((p[0] - x0) * scale, (p[1] - y0) * scale) for p in t]
        draw.polygon(pts, fill=255)
    mask = np.array(img) > 0
    return mask, x0, y0


def iou(a, b):
    """Overlap of two masks after aligning their bounding boxes."""
    import numpy as np

    def norm(m):
        ys, xs = np.nonzero(m)
        if len(xs) == 0:
            return m
        sub = m[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        return sub

    a, b = norm(a), norm(b)
    h = max(a.shape[0], b.shape[0])
    w = max(a.shape[1], b.shape[1])
    pa = np.zeros((h, w), dtype=bool)
    pb = np.zeros((h, w), dtype=bool)
    pa[:a.shape[0], :a.shape[1]] = a
    pb[:b.shape[0], :b.shape[1]] = b
    union = (pa | pb).sum()
    return float((pa & pb).sum()) / union if union else 0.0


def iou_raw(ma, mb):
    """Overlap of two silhouettes at their true relative size (bottom aligned)."""
    import numpy as np

    (a, ax, ay), (b, bx, by) = ma, mb
    h = max(a.shape[0], b.shape[0])
    w = max(a.shape[1], b.shape[1])
    pa = np.zeros((h, w), dtype=bool)
    pb = np.zeros((h, w), dtype=bool)
    pa[:a.shape[0], :a.shape[1]] = a
    pb[:b.shape[0], :b.shape[1]] = b
    union = (pa | pb).sum()
    return float((pa & pb).sum()) / union if union else 0.0


SHEETS = {
    "silhouette-dice": (
        ["dice_common", "dice_rare", "dice_unique", "dice_legendary"],
        {"dice_common": "普通", "dice_rare": "稀有",
         "dice_unique": "独特", "dice_legendary": "传说"},
        1180, 430, False,
    ),
    "silhouette-mobs": (
        ["enemy_common", "enemy_speed", "enemy_big", "enemy_ghost"],
        {"enemy_common": "普通", "enemy_speed": "快速",
         "enemy_big": "大型", "enemy_ghost": "幽灵"},
        1180, 430, True,
    ),
    "silhouette-bosses": (
        ["boss_snake", "boss_silence", "boss_knight", "boss_magician",
         "boss_leon", "boss_ix10", "boss_basilisk", "boss_slime",
         "boss_gravitor", "boss_nimbus"],
        {"boss_snake": "蛇", "boss_silence": "沉默", "boss_knight": "随机骑士",
         "boss_magician": "魔术师", "boss_leon": "莱昂", "boss_ix10": "篡改者",
         "boss_basilisk": "蛇怪", "boss_slime": "史莱姆",
         "boss_gravitor": "引力者", "boss_nimbus": "云魔"},
        1700, 520, True,
    ),
}


def esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def sheet(name, models, labels, max_w, max_h):
    """Build one contact sheet; returns (svg text, {model: projected tris})."""
    data = {}
    for m in models:
        data[m] = project(triangles(GEN / f"{m}.glb"))

    margin = 44
    gap = 26
    label_h = 54
    widths = [bounds(data[m])[2] - bounds(data[m])[0] for m in models]
    heights = [bounds(data[m])[3] - bounds(data[m])[1] for m in models]
    total_w = sum(widths)
    scale = min((max_w - margin * 2 - gap * (len(models) - 1)) / total_w,
                (max_h - margin * 2 - label_h) / max(heights))

    out = []
    out.append(f'<svg xmlns="http://www.w3.org/2000/svg" width="{max_w}" '
               f'height="{max_h}" viewBox="0 0 {max_w} {max_h}">')
    out.append(f'<rect width="{max_w}" height="{max_h}" fill="#ffffff"/>')
    out.append(f'<g fill="#000000" fill-rule="nonzero" stroke="none">')

    x = margin
    for m in models:
        tris = data[m]
        bx0, by0, bx1, by1 = bounds(tris)
        baseline = max_h - margin - label_h
        d = []
        for t in tris:
            pts = []
            for px, py in t:
                sx = x + (px - bx0) * scale
                sy = baseline - (py - by0) * scale
                pts.append(f"{sx:.2f},{sy:.2f}")
            d.append("M" + "L".join(pts) + "Z")
        out.append(f'<path d="{"".join(d)}"/>')
        cx = x + (bx1 - bx0) * scale / 2
        out.append(f'<text x="{cx:.1f}" y="{baseline + 26:.1f}" text-anchor="middle" '
                   f'font-family="Microsoft YaHei, PingFang SC, Noto Sans SC, sans-serif" '
                   f'font-size="19" fill="#111111">{esc(labels.get(m, m))}</text>')
        out.append(f'<text x="{cx:.1f}" y="{baseline + 45:.1f}" text-anchor="middle" '
                   f'font-family="Consolas, Menlo, monospace" font-size="13" '
                   f'fill="#8a8a8a">{esc(m)}</text>')
        x += (bx1 - bx0) * scale + gap
    out.append("</g>")
    out.append("</svg>")
    return "\n".join(out) + "\n", data


def main() -> None:
    PREV.mkdir(parents=True, exist_ok=True)
    for name, (models, labels, max_w, max_h, strict) in SHEETS.items():
        svg, data = sheet(name, models, labels, max_w, max_h)
        path = PREV / f"{name}.svg"
        path.write_text(svg, encoding="utf-8", newline="\n")
        print(f"wrote {path.relative_to(ROOT)}")

        masks = {m: raster(data[m], 160.0) for m in models}
        worst = []
        raw = []
        for i, a in enumerate(models):
            for b in models[i + 1:]:
                worst.append((iou(masks[a][0], masks[b][0]), a, b))
                raw.append((iou_raw(masks[a], masks[b]), a, b))
        worst.sort(reverse=True)
        raw.sort(reverse=True)
        print(f"  {name}: 归一化轮廓 IoU 最高的五对")
        for v, a, b in worst[:5]:
            print(f"    {v:.3f}  {a}  vs  {b}")
        print(f"  {name}: 真实比例 IoU 最高的三对")
        for v, a, b in raw[:3]:
            print(f"    {v:.3f}  {a}  vs  {b}")
        if strict and worst and worst[0][0] > 0.85:
            print(f"  ! {name}: 有一对轮廓几乎重合，需要改造型")
        if not strict:
            print("  （骰胚四个稀有度的轮廓按 ART.md 3.1 要求保持一致，不做两两可分判定）")


if __name__ == "__main__":
    main()
