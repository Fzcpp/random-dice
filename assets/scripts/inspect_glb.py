#!/usr/bin/env python3
"""Inspect exported GLB files: node names, material names, bbox, triangle count.

Usage:
    python assets/scripts/inspect_glb.py [file.glb ...]

With no arguments every GLB in assets/models/generated/ is reported.
"""
from __future__ import annotations

import json
import struct
import sys
from pathlib import Path

COMP = {5120: ("b", 1), 5121: ("B", 1), 5122: ("h", 2),
        5123: ("H", 2), 5125: ("I", 4), 5126: ("f", 4)}
NCOMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def load(path: Path):
    data = path.read_bytes()
    if data[:4] != b"glTF":
        raise ValueError(f"{path} is not a GLB")
    length = struct.unpack_from("<I", data, 8)[0]
    off = 12
    chunks = {}
    while off < length:
        clen, ctype = struct.unpack_from("<II", data, off)
        off += 8
        chunks[ctype] = data[off:off + clen]
        off += clen
    j = json.loads(chunks[0x4E4F534A].decode("utf-8"))
    return j, chunks.get(0x004E4942, b"")


def accessor_points(j, bin_, idx):
    a = j["accessors"][idx]
    bv = j["bufferViews"][a["bufferView"]]
    base = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    nc = NCOMP[a["type"]]
    fmt, _ = COMP[a["componentType"]]
    n = a["count"] * nc
    vals = struct.unpack_from("<" + str(n) + fmt, bin_, base)
    return [tuple(vals[k * nc:k * nc + 3]) for k in range(a["count"])]


def node_matrix(node):
    """Column-major 4x4 of a glTF node (translation/rotation/scale or matrix)."""
    if "matrix" in node:
        return list(node["matrix"])
    t = node.get("translation", [0, 0, 0])
    r = node.get("rotation", [0, 0, 0, 1])
    s = node.get("scale", [1, 1, 1])
    x, y, z, w = r
    r00 = 1 - 2 * (y * y + z * z); r01 = 2 * (x * y - z * w); r02 = 2 * (x * z + y * w)
    r10 = 2 * (x * y + z * w); r11 = 1 - 2 * (x * x + z * z); r12 = 2 * (y * z - x * w)
    r20 = 2 * (x * z - y * w); r21 = 2 * (y * z + x * w); r22 = 1 - 2 * (x * x + y * y)
    return [
        r00 * s[0], r10 * s[0], r20 * s[0], 0,
        r01 * s[1], r11 * s[1], r21 * s[1], 0,
        r02 * s[2], r12 * s[2], r22 * s[2], 0,
        t[0], t[1], t[2], 1,
    ]


def apply(m, p):
    x, y, z = p
    return (m[0] * x + m[4] * y + m[8] * z + m[12],
            m[1] * x + m[5] * y + m[9] * z + m[13],
            m[2] * x + m[6] * y + m[10] * z + m[14])


def report(path: Path, verbose=True):
    j, bin_ = load(path)
    mats = [m.get("name") for m in j.get("materials", [])]
    print(f"== {path.name}")
    print(f"   materials: {mats}")
    tris = 0
    gmin = [float("inf")] * 3
    gmax = [float("-inf")] * 3
    node_rows = []
    for node in j.get("nodes", []):
        if "mesh" not in node:
            node_rows.append((node.get("name"), None, 0, None))
            continue
        mesh = j["meshes"][node["mesh"]]
        m = node_matrix(node)
        nt = 0
        mn_all = [float("inf")] * 3
        mx_all = [float("-inf")] * 3
        prim_mats = []
        for pr in mesh.get("primitives", []):
            pts = accessor_points(j, bin_, pr["attributes"]["POSITION"])
            if "indices" in pr:
                nt += j["accessors"][pr["indices"]]["count"] // 3
            else:
                nt += len(pts) // 3
            prim_mats.append(j["materials"][pr["material"]].get("name")
                             if "material" in pr else None)
            for p in pts:
                wp = apply(m, p)
                for k in range(3):
                    mn_all[k] = min(mn_all[k], wp[k])
                    mx_all[k] = max(mx_all[k], wp[k])
        tris += nt
        for k in range(3):
            gmin[k] = min(gmin[k], mn_all[k])
            gmax[k] = max(gmax[k], mx_all[k])
        node_rows.append((node.get("name"), prim_mats, nt, (mn_all, mx_all)))
    if verbose:
        for name, prim_mats, nt, bb in node_rows:
            if bb is None:
                print(f"   node {name!r} (no mesh)")
                continue
            print(f"   node {name!r} mats={prim_mats} tris={nt} "
                  f"min={[round(v,3) for v in bb[0]]} max={[round(v,3) for v in bb[1]]}")
    size = [round(gmax[k] - gmin[k], 3) for k in range(3)]
    print(f"   TOTAL tris={tris} bbox min={[round(v,3) for v in gmin]} "
          f"max={[round(v,3) for v in gmax]} size={size}")
    return {"tris": tris, "min": gmin, "max": gmax, "size": size,
            "nodes": [n[0] for n in node_rows], "materials": mats}


def main():
    args = sys.argv[1:]
    if not args:
        root = Path(__file__).resolve().parents[1] / "models" / "generated"
        args = [str(p) for p in sorted(root.glob("*.glb"))]
    for a in args:
        report(Path(a))


if __name__ == "__main__":
    main()
