#!/usr/bin/env python3
"""Generate the .forma sources for the random-dice 3D game.

Coordinate convention
---------------------
Everything in this file is authored in three.js space:

    X = right, Y = up, Z = toward the camera (the direction enemies walk)

Sculta is Z-up and the glTF exporter maps sculta (x, y, z) -> three.js (x, z, -y),
so the conversion applied here is:

    three.js (X, Y, Z)  ->  sculta (X, -Z, Y)

That means: up is +Z in sculta, and "facing +Z in three.js" is -Y in sculta.
All the helpers below take three.js coordinates and emit sculta source.

Node contract (the runtime picks materials by node name)
-------------------------------------------------------
    dice_common   : dice_body
    dice_rare     : dice_body, dice_frame
    dice_unique   : dice_body, dice_stud
    dice_legendary: dice_body, dice_frame, dice_stud, dice_glow
    enemy_*       : body, dark, core, halo
    boss_*        : body, dark, core, halo, accent (boss_magician + accent2)
    boulder       : rock, crack
    arena         : ground, ground_step, base_trim, env_floor, env_pylon,
                    env_crystal_a, env_crystal_b, board, board_edge, slot,
                    track, track_glow, track_rail, board_trim, gate, gate_tube,
                    curtain, lamp, lamp_glow

One variable = one node = one material, so every node below is a single
sculta variable with a single mat() at the end.

Run directly to (re)write every source file:

    python assets/scripts/gen_models.py
"""
from __future__ import annotations

import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "assets" / "models" / "src"


def f(v) -> str:
    """Format a number compactly for the Sculta DSL."""
    if isinstance(v, int):
        return str(v)
    s = f"{float(v):.4f}".rstrip("0").rstrip(".")
    return "0" if s in ("", "-0") else s


def T(p):
    """three.js (X, Y, Z) -> sculta (x, y, z)."""
    return (p[0], -p[2], p[1])


def rot3(rx, ry, rz):
    """three.js euler (degrees) -> sculta rot() argument.

    three.js X = sculta X, three.js Y (up) = sculta Z, three.js Z = -sculta Y.
    Only single-axis rotations are used so the euler order never matters.
    """
    return (rx, -rz, ry)

# --------------------------------------------------------------------------- #
# primitives (all arguments are three.js space)
# --------------------------------------------------------------------------- #


def _place(s, at, rot):
    if rot:
        r = rot3(*rot)
        s += f" | rot({f(r[0])}, {f(r[1])}, {f(r[2])})"
    if at:
        x, y, z = T(at)
        s += f" | move({f(x)}, {f(y)}, {f(z)})"
    return s


def bx(w, h, d, at=None, rot=None):
    """Axis aligned box. w = X size, h = Y size (height), d = Z size."""
    return _place(f"box({f(w)}, {f(d)}, {f(h)})", at, rot)


def bevel_box(w, h, d, b=0.04, at=None, rot=None):
    """Axis aligned box with a sharp chamfer; the bounding box is unchanged."""
    return _place(f"box({f(w)}, {f(d)}, {f(h)}) | bevel(sharp, {f(b)})", at, rot)


def cyl(r, h, segs=8, at=None, rot=None):
    """Cylinder along the up axis, centred on the origin."""
    return _place(f"cyl({f(r)}, {f(h)}, segs={segs})", at, rot)


def cone(r0, h, segs=6, at=None, rot=None, r1=None):
    """Cone along the up axis, centred. r1 = top radius (0 = a point)."""
    if r1 is None:
        r1 = 0
    return _place(f"cone({f(r0)}, {f(r1)}, {f(h)}, segs={segs})", at, rot)


def cone_down(r, h, segs=5, at=None, rot=None):
    """Cone with the apex pointing down."""
    return _place(f"cone({f(r)}, 0, {f(h)}, segs={segs}) | rot(180, 0, 0)", at, rot)


def rev(profile, segs=8, at=None, rot=None):
    """Lathe about the up axis. profile = [(radius, height), ...] in three.js."""
    pts = ", ".join(f"({f(r)}, {f(y)})" for r, y in profile)
    return _place(f"revolve([{pts}], segs={segs})", at, rot)


def torus_ring(R, r, segs=12, at=None, rot=None):
    """Flat ring lying in the ground plane, axis = up.

    The profile must repeat its first point: an unclosed lathe profile is
    capped to the axis and comes out as a solid disc instead of a ring.
    """
    return rev([(R - r, 0.0), (R, r), (R + r, 0.0), (R, -r), (R - r, 0.0)],
               segs=segs, at=at, rot=rot)


def tube(points, r):
    """Tube through a list of three.js points."""
    pts = ", ".join(f"({f(p[0])}, {f(-p[2])}, {f(p[1])})" for p in points)
    return f"tube([{pts}], r={f(r)})"


def ring(outer, inner, z0, z1):
    """Flat rectangular ring (annulus). outer/inner = [(x, z), ...] in three.js."""
    o = ", ".join(f"({f(x)}, {f(-z)})" for x, z in outer)
    h = ", ".join(f"({f(x)}, {f(-z)})" for x, z in inner)
    return f"extrude2d([{o}], z0={f(z0)}, z1={f(z1)}, holes=[[{h}]])"


def plate(points, y0, y1, off=None):
    """Extrude a three.js XZ polygon between two heights."""
    ox, oz = off if off else (0.0, 0.0)
    s = ", ".join(f"({f(x + ox)}, {f(-(z + oz))})" for x, z in points)
    return f"extrude2d([{s}], z0={f(y0)}, z1={f(y1)})"


def oct_outline(hx, hz, cx, cz):
    """Corner-cut rectangle (octagon) outline; hx/hz = half sizes."""
    return [(-hx + cx, -hz), (hx - cx, -hz), (hx, -hz + cz), (hx, hz - cz),
            (hx - cx, hz), (-hx + cx, hz), (-hx, hz - cz), (-hx, -hz + cz)]


def octa(r, at=None, rot=None, flat=1.0, h=None):
    """Low-poly bipyramid: square equator of radius r, tips at +/- h/2."""
    hh = r if h is None else h
    s = f"revolve([(0, {f(-hh / 2)}), ({f(r)}, 0), (0, {f(hh / 2)})], segs=4)"
    if flat != 1.0:
        s += f" | scale(1, 1, {f(flat)})"
    return _place(s, at, rot)


def gem(r, h, at=None, rot=None, flat=1.0):
    """Faceted crystal: a squat bipyramid with a wide belt."""
    s = (f"revolve([(0, {f(-h / 2)}), ({f(r * 0.62)}, {f(-h * 0.16)}), "
         f"({f(r)}, 0), ({f(r * 0.62)}, {f(h * 0.16)}), (0, {f(h / 2)})], segs=4)")
    if flat != 1.0:
        s += f" | scale(1, 1, {f(flat)})"
    return _place(s, at, rot)


# --------------------------------------------------------------------------- #
# parts
# --------------------------------------------------------------------------- #


class Part:
    """One sculta variable = one node = one material."""

    def __init__(self, name, material):
        self.name = name
        self.material = material
        self.exprs = []
        self.cuts = []

    def add(self, expr):
        self.exprs.append(expr)
        return self

    def cut(self, expr):
        self.cuts.append(expr)
        return self

    def lines(self, palette):
        out = [f"{self.name} = {self.exprs[0]}"]
        for e in self.exprs[1:]:
            out.append(f"{self.name} = {self.name} | add({e})")
        for e in self.cuts:
            out.append(f"{self.name} = {self.name} | cut({e})")
        out.append(f"{self.name} = {self.name} | {mat(palette[self.material])}")
        return out


def render(parts, header, palette):
    lines = [f"# {header}",
             "# Generated by assets/scripts/gen_models.py -- do not edit by hand.",
             "# Authored in three.js space (X right, Y up, Z toward the camera).",
             ""]
    for p in parts:
        lines.extend(p.lines(palette))
        lines.append("")
    return "\n".join(lines)


def M(name, color, roughness=0.6, metallic=None, emissive=None):
    """Material spec; the spec name becomes the glTF material name."""
    d = {"name": name, "color": color, "roughness": roughness}
    if metallic is not None:
        d["metallic"] = metallic
    if emissive is not None:
        d["emissive"] = emissive
    return d


def mat(spec) -> str:
    m = spec
    s = (f'mat("{m["name"]}", color=({f(m["color"][0])}, {f(m["color"][1])}, '
         f'{f(m["color"][2])}), roughness={f(m.get("roughness", 0.6))}')
    if "metallic" in m:
        s += f', metallic={f(m["metallic"])}'
    if "emissive" in m:
        e = m["emissive"]
        s += f', emissive=({f(e[0])}, {f(e[1])}, {f(e[2])})'
    return s + ")"


def hexc(h):
    """#RRGGBB -> rgb triple in 0..1."""
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))


def scaled(c, k):
    return tuple(min(1.0, v * k) for v in c)


# --------------------------------------------------------------------------- #
# 调色板
# --------------------------------------------------------------------------- #

BODY_HEX = "#5B6196"      # 哑光紫灰：怪物身体
DARK_HEX = "#3A3F6B"      # 暗部
CORE_HEX = "#FF2E4D"      # 危险红：小怪核心
DICE_HEX = "#5A6A9A"      # 骰胚哑光蓝灰
SIDE_HEX = "#2EE6FF"      # 玩家侧色青
RIM_HEX = "#8F7BFF"       # 轮廓光紫

# 各 Boss 的技能色（ART.md 3.3）
SKILL = {
    "snake": "#FF2E4D",
    "silence": "#9AA0C8",
    "knight": "#C3CEE0",
    "magician": "#FF7A3D",
    "leon": "#FF2E4D",
    "ix10": "#FF3D9A",
    "basilisk": "#8F9C92",
    "slime": "#8CFF3D",
    "gravitor": "#B45CFF",
    "nimbus": "#E6ECF8",
}


def _std(name, hexv, rough=0.85):
    return M(name, hexc(hexv), rough)


def _glow(name, hexv, k=0.55, rough=0.40):
    return M(name, hexc(hexv), rough, emissive=scaled(hexc(hexv), k))


def _mob_palette():
    return {
        "body": _std("body", BODY_HEX, 0.85),
        "dark": _std("dark", DARK_HEX, 0.88),
        "core": _glow("core", CORE_HEX, 0.6),
        "halo": _glow("halo", CORE_HEX, 0.3),
    }


def _boss_palette(key, dark=DARK_HEX):
    c = SKILL[key]
    p = {
        "body": _std("body", BODY_HEX, 0.85),
        "dark": _std("dark", dark, 0.88),
        "core": _glow("core", c, 0.6),
        "halo": _glow("halo", c, 0.3),
        "accent": _glow("accent", c, 0.6),
    }
    if key == "magician":
        p["accent2"] = _glow("accent2", "#7DDC6A", 0.6)
    return p


PALETTES = {
    "dice_common": {"body": _std("body", DICE_HEX, 0.85)},
    "dice_rare": {
        "body": _std("body", DICE_HEX, 0.85),
        "frame": M("frame", hexc("#C3CEE0"), 0.40, metallic=0.70),
    },
    "dice_unique": {
        "body": _std("body", DICE_HEX, 0.85),
        "stud": M("stud", hexc("#B45CFF"), 0.25, metallic=0.10),
    },
    "dice_legendary": {
        "body": _std("body", DICE_HEX, 0.85),
        "frame": M("frame", hexc("#C3CEE0"), 0.40, metallic=0.70),
        "stud": M("stud", hexc("#B45CFF"), 0.25, metallic=0.10),
        "glow": _glow("glow", "#FFC53D", 0.65),
    },
    "enemy_common": _mob_palette(),
    "enemy_speed": _mob_palette(),
    "enemy_big": _mob_palette(),
    "enemy_ghost": _mob_palette(),
    "boss_snake": _boss_palette("snake"),
    "boss_silence": _boss_palette("silence"),
    "boss_knight": _boss_palette("knight"),
    "boss_magician": _boss_palette("magician"),
    "boss_leon": _boss_palette("leon"),
    "boss_ix10": _boss_palette("ix10"),
    "boss_basilisk": _boss_palette("basilisk"),
    "boss_slime": _boss_palette("slime"),
    "boss_gravitor": _boss_palette("gravitor"),
    "boss_nimbus": _boss_palette("nimbus", "#3B4166"),
    "boulder": {
        "rock": _std("rock", "#4A4F78", 0.85),
        "crack": _glow("crack", "#FF7B3D", 0.6),
    },
    "arena": {
        "ground": _std("ground", "#0C1026", 0.95),
        "ground_step": _std("ground_step", "#0E1330", 0.92),
        "board": _std("board", "#101632", 0.85),
        "board_edge": _glow("board_edge", SIDE_HEX, 0.6),
        "slot": _std("slot", "#1A2148", 0.80),
        "track": _std("track", "#161D40", 0.85),
        "track_glow": _glow("track_glow", SIDE_HEX, 0.6),
        "gate": _std("gate", "#2A2F4A", 0.50),
        "gate_tube": _glow("gate_tube", SIDE_HEX, 0.6),
        "curtain": _glow("curtain", "#0B0F24", 0.25),
        "lamp": _std("lamp", "#232845", 0.80),
        "lamp_glow": _glow("lamp_glow", SIDE_HEX, 0.7),
        "base_trim": _glow("base_trim", RIM_HEX, 0.5),
        "env_floor": _std("env_floor", "#0B1030", 0.90),
        "env_pylon": _std("env_pylon", "#1C2350", 0.70),
        "env_crystal_a": _glow("env_crystal_a", SIDE_HEX, 0.6),
        "env_crystal_b": _glow("env_crystal_b", "#FF3D9A", 0.6),
        "track_rail": _std("track_rail", "#3A4170", 0.55),
        "board_trim": _glow("board_trim", SIDE_HEX, 0.6),
    },
}

# --------------------------------------------------------------------------- #
# 1. 骰胚（四个稀有度，轮廓一致，只改边框与角钉）
# --------------------------------------------------------------------------- #

DICE_W, DICE_H, DICE_D = 0.78, 0.72, 0.78
DICE_BEVEL = 0.07
STUD_POS = 0.35
FRAME_OUT, FRAME_IN, FRAME_Y0, FRAME_Y1 = 0.415, 0.35, 0.03, 0.11
GLOW_OUT, GLOW_IN = 0.42, 0.385


def _square(half):
    return [(-half, -half), (half, -half), (half, half), (-half, half)]


def _dice_body():
    body = Part("dice_body", "body")
    body.add(bevel_box(DICE_W, DICE_H, DICE_D, DICE_BEVEL, at=(0.0, DICE_H / 2, 0.0)))
    return body


def _dice_frame():
    frame = Part("dice_frame", "frame")
    frame.add(ring(_square(FRAME_OUT), _square(FRAME_IN), FRAME_Y0, FRAME_Y1))
    return frame


def _dice_studs():
    stud = Part("dice_stud", "stud")
    for sx in (-1, 1):
        for sz in (-1, 1):
            stud.add(octa(0.055, h=0.11,
                          at=(STUD_POS * sx, DICE_H, STUD_POS * sz)))
    return stud


def _dice_glow():
    glow = Part("dice_glow", "glow")
    glow.add(ring(_square(GLOW_OUT), _square(GLOW_IN), 0.0, FRAME_Y0))
    return glow


def build_dice_common():
    return [_dice_body()]


def build_dice_rare():
    return [_dice_body(), _dice_frame()]


def build_dice_unique():
    return [_dice_body(), _dice_studs()]


def build_dice_legendary():
    return [_dice_body(), _dice_frame(), _dice_studs(), _dice_glow()]


# --------------------------------------------------------------------------- #
# 2. 小怪（四种剪影）
# --------------------------------------------------------------------------- #


def build_enemy_common():
    """矮水滴，底宽顶尖。"""
    body = Part("body", "body")
    dark = Part("dark", "dark")
    core = Part("core", "core")
    halo = Part("halo", "halo")

    dark.add(rev([(0.25, 0.0), (0.235, 0.07), (0.205, 0.16)], segs=8))
    body.add(rev([(0.205, 0.16), (0.175, 0.30), (0.105, 0.44), (0.0, 0.55)], segs=8))
    core.add(octa(0.075, h=0.09, at=(0.0, 0.32, 0.15)))
    halo.add(octa(0.11, h=0.13, at=(0.0, 0.32, 0.145)))
    return [body, dark, core, halo]


def build_enemy_speed():
    """前倾楔形，身后两片尾翼。"""
    body = Part("body", "body")
    dark = Part("dark", "dark")
    core = Part("core", "core")
    halo = Part("halo", "halo")

    wedge = [(-0.21, -0.26), (0.21, -0.26), (0.0, 0.26)]
    body.add(plate(wedge, -0.065, 0.065) + " | rot(20, 0, 0) | move(0, 0, 0.15)")
    for sx in (-1, 1):
        dark.add(bx(0.03, 0.22, 0.26, at=(0.115 * sx, 0.258, -0.245),
                    rot=(-16, 30 * sx, 0)))
    core.add(octa(0.06, h=0.07, at=(0.0, 0.185, 0.20)))
    halo.add(octa(0.09, h=0.11, at=(0.0, 0.185, 0.19)))
    return [body, dark, core, halo]


def build_enemy_big():
    """六棱柱躯干 + 两侧肩甲。"""
    body = Part("body", "body")
    dark = Part("dark", "dark")
    core = Part("core", "core")
    halo = Part("halo", "halo")

    dark.add(cyl(0.24, 0.26, segs=6, at=(0.0, 0.13, 0.0)))
    body.add(cyl(0.27, 0.42, segs=6, at=(0.0, 0.47, 0.0)))
    body.add(bx(0.30, 0.17, 0.28, at=(0.0, 0.765, 0.0)))
    for sx in (-1, 1):
        body.add(bx(0.155, 0.20, 0.32, at=(0.2825 * sx, 0.60, 0.0)))
    core.add(octa(0.085, h=0.10, at=(0.0, 0.765, 0.155)))
    halo.add(octa(0.12, h=0.14, at=(0.0, 0.765, 0.15)))
    return [body, dark, core, halo]


def build_enemy_ghost():
    """无腿悬浮菱形，下方拖三片碎片。"""
    body = Part("body", "body")
    dark = Part("dark", "dark")
    core = Part("core", "core")
    halo = Part("halo", "halo")

    body.add(octa(0.23, h=0.32, at=(0.0, 0.46, 0.0)))
    for dx, dz, h in ((-0.10, -0.02, 0.30), (0.10, 0.04, 0.22), (0.0, -0.11, 0.15)):
        dark.add(cone_down(0.075, h, segs=4, at=(dx, 0.30 - h / 2, dz)))
    core.add(octa(0.09, h=0.11, at=(0.0, 0.45, 0.085)))
    halo.add(octa(0.155, h=0.19, at=(0.0, 0.45, 0.085)))
    return [body, dark, core, halo]


# --------------------------------------------------------------------------- #
# 3. Boss（十个剪影）
# --------------------------------------------------------------------------- #


def spike(r, h, ang, at=None, segs=4):
    """锥体，尖端指向 three.js XY 平面上角度为 ang 度的方向。"""
    r3 = rot3(0, 0, ang - 90)
    return _place(f"cone({f(r)}, 0, {f(h)}, segs={segs}) | "
                  f"rot({f(r3[0])}, {f(r3[1])}, {f(r3[2])})", at, None)


def build_boss_snake():
    """盘成塔形的蛇身 + 三角头。"""
    body = Part("body", "body")
    dark = Part("dark", "dark")
    core = Part("core", "core")
    halo = Part("halo", "halo")
    accent = Part("accent", "accent")

    body.add(torus_ring(0.25, 0.075, segs=10, at=(0.0, 0.075, 0.0)))
    body.add(torus_ring(0.22, 0.070, segs=10, at=(0.0, 0.27, -0.03)))
    body.add(torus_ring(0.175, 0.062, segs=10, at=(0.0, 0.44, 0.02)))
    body.add(tube([(0.0, 0.48, 0.02), (0.02, 0.72, 0.07), (0.0, 1.00, 0.11)], r=0.075))
    body.add(cone(0.13, 0.22, segs=4, at=(0.0, 1.16, 0.20), rot=(90, 0, 0)))
    dark.add(cyl(0.14, 0.46, segs=8, at=(0.0, 0.25, 0.0)))
    core.add(octa(0.05, h=0.07, at=(0.06, 1.20, 0.16)))
    core.add(octa(0.05, h=0.07, at=(-0.06, 1.20, 0.16)))
    core.add(octa(0.08, h=0.10, at=(0.0, 0.63, 0.12)))
    halo.add(octa(0.11, h=0.14, at=(0.0, 0.63, 0.12)))
    accent.add(cone_down(0.028, 0.10, segs=4, at=(0.045, 1.10, 0.28)))
    accent.add(cone_down(0.028, 0.10, segs=4, at=(-0.045, 1.10, 0.28)))
    return [body, dark, core, halo, accent]


def build_boss_silence():
    """修长长袍 + 深兜帽，无面。"""
    body = Part("body", "body")
    dark = Part("dark", "dark")
    core = Part("core", "core")
    halo = Part("halo", "halo")
    accent = Part("accent", "accent")

    body.add(rev([(0.30, 0.0), (0.285, 0.10), (0.245, 0.42), (0.205, 0.80),
                  (0.175, 1.02), (0.15, 1.14)], segs=10))
    dark.add(rev([(0.0, 1.10), (0.15, 1.19), (0.175, 1.36), (0.10, 1.50),
                  (0.0, 1.55)], segs=10))
    for sx in (-1, 1):
        body.add(rev([(0.09, 0.0), (0.105, 0.12), (0.075, 0.34), (0.0, 0.44)],
                     segs=6, at=(0.17 * sx, 0.60, 0.02), rot=(0, 0, -8 * sx)))
    accent.add(torus_ring(0.185, 0.028, segs=10, at=(0.0, 1.00, 0.0)))
    core.add(octa(0.065, h=0.09, at=(0.0, 0.92, 0.185)))
    halo.add(octa(0.088, h=0.11, at=(0.0, 0.92, 0.185)))
    return [body, dark, core, halo, accent]


def build_boss_knight():
    """方肩甲 + 桶盔 + 旗枪。"""
    body = Part("body", "body")
    dark = Part("dark", "dark")
    core = Part("core", "core")
    halo = Part("halo", "halo")
    accent = Part("accent", "accent")

    dark.add(bx(0.34, 0.50, 0.26, at=(0.0, 0.25, 0.0)))
    body.add(bx(0.42, 0.46, 0.30, at=(0.0, 0.73, 0.0)))
    body.add(cyl(0.145, 0.26, segs=8, at=(0.0, 1.18, 0.0)))
    for sx in (-1, 1):
        body.add(bevel_box(0.18, 0.15, 0.34, 0.03, at=(0.30 * sx, 1.02, 0.0)))
    accent.add(bx(0.035, 1.50, 0.035, at=(0.33, 0.75, -0.07)))
    accent.add(bx(0.02, 0.26, 0.20, at=(0.33, 1.34, -0.18)))
    accent.add(bx(0.14, 0.045, 0.05, at=(0.0, 1.16, 0.135)))
    core.add(octa(0.07, h=0.09, at=(0.0, 0.86, 0.16)))
    halo.add(octa(0.095, h=0.12, at=(0.0, 0.86, 0.16)))
    return [body, dark, core, halo, accent]


def build_boss_magician():
    """高礼帽 + 披肩。"""
    body = Part("body", "body")
    dark = Part("dark", "dark")
    core = Part("core", "core")
    halo = Part("halo", "halo")
    accent = Part("accent", "accent")
    accent2 = Part("accent2", "accent2")

    body.add(rev([(0.24, 0.0), (0.225, 0.12), (0.195, 0.45), (0.17, 0.75),
                  (0.155, 0.88)], segs=10))
    accent.add(rev([(0.26, 0.0), (0.25, 0.06), (0.17, 0.20), (0.0, 0.26)],
                   segs=10, at=(0.0, 0.72, 0.0)))
    body.add(cyl(0.31, 0.035, segs=10, at=(0.0, 0.925, 0.0)))
    dark.add(cyl(0.165, 0.10, segs=10, at=(0.0, 1.005, 0.0)))
    body.add(cyl(0.155, 0.56, segs=10, at=(0.0, 1.28, 0.0)))
    body.add(rev([(0.085, 0.0), (0.10, 0.10), (0.075, 0.26), (0.0, 0.34)],
                 segs=6, at=(0.13, 0.70, 0.10), rot=(0, 0, -22)))
    core.add(octa(0.06, h=0.08, at=(0.0, 0.70, 0.17)))
    halo.add(octa(0.085, h=0.11, at=(0.0, 0.70, 0.19)))
    accent2.add(gem(0.075, 0.13, at=(0.19, 1.02, 0.13)))
    return [body, dark, core, halo, accent, accent2]


def build_boss_leon():
    """四足兽形，鬃毛炸开。"""
    body = Part("body", "body")
    dark = Part("dark", "dark")
    core = Part("core", "core")
    halo = Part("halo", "halo")
    accent = Part("accent", "accent")

    dark.add(bx(0.34, 0.24, 0.78, at=(0.0, 0.40, 0.02)))
    body.add(bx(0.36, 0.32, 0.78, at=(0.0, 0.64, 0.02)))
    for sx in (-1, 1):
        for sz in (-1, 1):
            body.add(bx(0.10, 0.44, 0.12, at=(0.14 * sx, 0.22, 0.30 * sz)))
    body.add(bx(0.30, 0.26, 0.30, at=(0.0, 0.66, 0.52)))
    body.add(bx(0.22, 0.14, 0.22, at=(0.0, 0.56, 0.64)))
    hx, hy, hz = 0.0, 0.66, 0.50
    for i in range(10):
        ang = -180 + i * 36
        rad = math.radians(ang)
        accent.add(spike(0.05, 0.22, ang,
                         at=(hx + 0.29 * math.cos(rad), hy + 0.29 * math.sin(rad), hz)))
    core.add(octa(0.08, h=0.09, at=(0.0, 0.66, 0.60)))
    halo.add(octa(0.11, h=0.13, at=(0.0, 0.66, 0.60)))
    return [body, dark, core, halo, accent]


def build_boss_ix10():
    """悬浮石板 + 扫描晶体。"""
    body = Part("body", "body")
    dark = Part("dark", "dark")
    core = Part("core", "core")
    halo = Part("halo", "halo")
    accent = Part("accent", "accent")

    body.add(bevel_box(0.46, 0.62, 0.13, 0.03, at=(0.0, 0.85, 0.0)))
    body.add(bevel_box(0.40, 0.30, 0.11, 0.03, at=(0.0, 1.315, 0.0), rot=(0, 0, 12)))
    for sx in (-1, 1):
        body.add(bevel_box(0.16, 0.30, 0.09, 0.02,
                           at=(0.232 * sx, 0.80, -0.02), rot=(0, 0, 18 * sx)))
    dark.add(bevel_box(0.34, 0.22, 0.09, 0.02, at=(0.0, 0.14, 0.0), rot=(0, 0, -8)))
    accent.add(gem(0.11, 0.26, at=(0.0, 1.37, 0.0)))
    accent.add(octa(0.05, h=0.08, at=(0.13, 1.18, 0.10)))
    accent.add(octa(0.05, h=0.08, at=(-0.13, 1.18, 0.10)))
    core.add(octa(0.075, h=0.10, at=(0.0, 0.88, 0.09)))
    halo.add(octa(0.10, h=0.12, at=(0.0, 0.88, 0.09)))
    return [body, dark, core, halo, accent]


def build_boss_basilisk():
    """蛇身 + 石质冠。"""
    body = Part("body", "body")
    dark = Part("dark", "dark")
    core = Part("core", "core")
    halo = Part("halo", "halo")
    accent = Part("accent", "accent")

    body.add(torus_ring(0.29, 0.10, segs=10, at=(0.0, 0.11, 0.0)))
    body.add(torus_ring(0.235, 0.085, segs=10, at=(0.0, 0.32, -0.05)))
    body.add(tube([(0.0, 0.38, -0.04), (0.0, 0.72, 0.08), (0.0, 1.02, 0.22)], r=0.085))
    body.add(tube([(0.0, 0.16, -0.26), (0.12, 0.13, -0.46), (-0.10, 0.11, -0.60)], r=0.07))
    body.add(cone(0.145, 0.30, segs=4, at=(0.0, 1.00, 0.38), rot=(104, 0, 0)))
    dark.add(cyl(0.16, 0.34, segs=8, at=(0.0, 0.17, 0.0)))
    for i in range(4):
        ang = 40 + i * 30
        rad = math.radians(ang)
        accent.add(spike(0.028, 0.20, ang,
                         at=(0.24 * math.cos(rad), 1.12 + 0.24 * math.sin(rad), 0.32)))
    core.add(octa(0.05, h=0.07, at=(0.07, 1.02, 0.48)))
    core.add(octa(0.05, h=0.07, at=(-0.07, 1.02, 0.48)))
    halo.add(octa(0.10, h=0.12, at=(0.0, 0.74, 0.13)))
    return [body, dark, core, halo, accent]


def build_boss_slime():
    """半透明凝胶球 + 内核。"""
    body = Part("body", "body")
    dark = Part("dark", "dark")
    core = Part("core", "core")
    halo = Part("halo", "halo")
    accent = Part("accent", "accent")

    body.add(rev([(0.0, 0.0), (0.36, 0.05), (0.40, 0.22), (0.36, 0.48),
                  (0.26, 0.70), (0.13, 0.88), (0.0, 0.95)], segs=10))
    dark.add(rev([(0.40, 0.0), (0.40, 0.05), (0.28, 0.08), (0.0, 0.09)], segs=10))
    core.add(octa(0.17, h=0.22, at=(0.0, 0.30, 0.27)))
    halo.add(octa(0.21, h=0.27, at=(0.0, 0.30, 0.27)))
    for dx, dz, h in ((-0.30, 0.10, 0.22), (0.28, -0.12, 0.26), (0.06, 0.30, 0.18)):
        accent.add(rev([(0.0, 0.0), (0.09, 0.03), (0.07, 0.12), (0.0, h)],
                       segs=6, at=(dx, 0.02, dz)))
    return [body, dark, core, halo, accent]


def build_boss_gravitor():
    """悬浮球体 + 环。"""
    body = Part("body", "body")
    dark = Part("dark", "dark")
    core = Part("core", "core")
    halo = Part("halo", "halo")
    accent = Part("accent", "accent")

    dark.add(cone_down(0.09, 0.88, segs=5, at=(0.0, 0.44, 0.0)))
    body.add(rev([(0.0, 0.0), (0.16, 0.06), (0.235, 0.17), (0.235, 0.31),
                  (0.16, 0.42), (0.0, 0.48)], segs=10, at=(0.0, 0.88, 0.0)))
    accent.add(torus_ring(0.322, 0.028, segs=12, at=(0.0, 1.06, 0.0), rot=(72, 0, 0)))
    accent.add(torus_ring(0.28, 0.024, segs=12, at=(0.0, 0.98, 0.0), rot=(-46, 0, 0)))
    accent.add(octa(0.05, h=0.08, at=(0.29, 1.12, 0.08)))
    core.add(octa(0.09, h=0.12, at=(0.0, 1.10, 0.20)))
    halo.add(octa(0.125, h=0.16, at=(0.0, 1.10, 0.20)))
    return [body, dark, core, halo, accent]


def build_boss_nimbus():
    """云团 + 独眼。"""
    body = Part("body", "body")
    dark = Part("dark", "dark")
    core = Part("core", "core")
    halo = Part("halo", "halo")
    accent = Part("accent", "accent")

    puffs = [(0.00, 0.40, 0.00, 0.24, 0.46),
             (-0.23, 0.33, 0.04, 0.17, 0.38),
             (0.23, 0.31, 0.06, 0.17, 0.38),
             (-0.15, 0.16, -0.16, 0.16, 0.32),
             (0.16, 0.15, -0.14, 0.16, 0.32),
             (0.02, 0.66, -0.04, 0.15, 0.34)]
    for px, py, pz, pr, ph in puffs:
        body.add(rev([(0.0, 0.0), (pr * 0.72, ph * 0.18), (pr, ph * 0.5),
                      (pr * 0.68, ph * 0.82), (0.0, ph)], segs=8, at=(px, py, pz)))
    dark.add(rev([(0.0, 0.0), (0.22, 0.05), (0.17, 0.16), (0.0, 0.20)],
                 segs=8, at=(0.0, 0.0, -0.14)))
    core.add(octa(0.13, h=0.15, at=(0.0, 0.44, 0.20)))
    halo.add(octa(0.155, h=0.18, at=(0.0, 0.44, 0.20)))
    accent.add(bx(0.035, 0.18, 0.035, at=(-0.22, 0.40, 0.20), rot=(0, 0, 18)))
    accent.add(bx(0.035, 0.12, 0.035, at=(0.22, 0.46, 0.21), rot=(0, 0, -20)))
    return [body, dark, core, halo, accent]


# --------------------------------------------------------------------------- #
# 4. 滚石
# --------------------------------------------------------------------------- #


def build_boulder():
    rock = Part("rock", "rock")
    crack = Part("crack", "crack")

    rock.add(rev([(0.0, 0.0), (0.20, 0.10), (0.30, 0.26), (0.28, 0.44),
                  (0.16, 0.60), (0.0, 0.68)], segs=6))
    rock.add(octa(0.11, h=0.12, at=(0.24, 0.30, 0.10)))
    rock.add(octa(0.10, h=0.11, at=(-0.22, 0.18, 0.14)))
    crack.add(torus_ring(0.31, 0.022, segs=6, at=(0.0, 0.30, 0.0), rot=(90, 0, 0)))
    crack.add(bx(0.30, 0.035, 0.035, at=(0.0, 0.44, 0.10), rot=(0, 0, 26)))
    return [rock, crack]


# --------------------------------------------------------------------------- #
# 5. 场地
# --------------------------------------------------------------------------- #

CELL_X = (-2, -1, 0, 1, 2)
CELL_Z = (-1, 0, 1)
CELL_HALF = 0.4
CELL_CUT = 0.12
BOARD_TOP = 0.06
FLOOR_Y = -0.56      # 世界地面顶面 = ground 台阶的底面
PYLONS = ((-8.3, -6.2, 2.3), (-9.1, -2.6, 1.7), (-8.0, 1.9, 2.0), (-8.9, 6.1, 1.6),
          (8.4, -6.0, 2.1), (9.2, -2.2, 1.8), (8.1, 2.3, 2.4), (8.8, 6.3, 1.5))


def strip(p0, p1, y0, y1, w=0.05):
    """沿 XZ 平面上 p0→p1 的细长条（发光描边）。"""
    dx, dz = p1[0] - p0[0], p1[1] - p0[1]
    ang = math.degrees(math.atan2(-dz, dx))
    return bx(math.hypot(dx, dz), y1 - y0, w,
              at=((p0[0] + p1[0]) / 2, (y0 + y1) / 2, (p0[1] + p1[1]) / 2), rot=(0, ang, 0))


def outline_strips(outline, y0, y1, w=0.05):
    """闭合轮廓每一段一条描边。"""
    n = len(outline)
    return [strip(outline[i], outline[(i + 1) % n], y0, y1, w) for i in range(n)]


def build_arena():
    ground = Part("ground", "ground")
    ground_step = Part("ground_step", "ground_step")
    board = Part("board", "board")
    board_edge = Part("board_edge", "board_edge")
    slot = Part("slot", "slot")
    track = Part("track", "track")
    track_glow = Part("track_glow", "track_glow")
    track_rail = Part("track_rail", "track_rail")
    board_trim = Part("board_trim", "board_trim")
    gate = Part("gate", "gate")
    gate_tube = Part("gate_tube", "gate_tube")
    curtain = Part("curtain", "curtain")
    lamp = Part("lamp", "lamp")
    lamp_glow = Part("lamp_glow", "lamp_glow")
    base_trim = Part("base_trim", "base_trim")
    env_floor = Part("env_floor", "env_floor")
    env_pylon = Part("env_pylon", "env_pylon")
    env_crystal_a = Part("env_crystal_a", "env_crystal_a")
    env_crystal_b = Part("env_crystal_b", "env_crystal_b")

    # 世界层：大地面 + 两层八边形台阶，只显示一份，中心在世界原点
    env_floor.add(plate(oct_outline(24.0, 22.0, 6.0, 6.0), FLOOR_Y - 0.14, FLOOR_Y))
    ground.add(plate(oct_outline(6.8, 9.4, 1.6, 2.2), -0.56, -0.06))
    ground_step.add(plate(oct_outline(5.4, 8.4, 1.3, 1.8), -0.12, -0.02))

    # 两层台阶顶面的发光描边
    for e in outline_strips(oct_outline(5.3, 8.3, 1.3, 1.8), -0.02, 0.0, 0.05):
        base_trim.add(e)
    for e in outline_strips(oct_outline(6.7, 9.3, 1.6, 2.2), -0.06, -0.04, 0.05):
        base_trim.add(e)

    # 盘面：厚 0.3，顶面 y = 0.06，十五个凹槽切到 y = 0
    board.add(bevel_box(5.8, 0.36, 3.8, 0.04, at=(0.0, -0.12, 0.0)))
    pocket = oct_outline(CELL_HALF, CELL_HALF, CELL_CUT, CELL_CUT)
    for cx in CELL_X:
        for cz in CELL_Z:
            board.cut(plate(pocket, 0.0, 0.12, off=(cx, cz)))

    # 格位底板：暗色内框
    inner = oct_outline(CELL_HALF - 0.02, CELL_HALF - 0.02, CELL_CUT, CELL_CUT)
    for cx in CELL_X:
        for cz in CELL_Z:
            slot.add(plate(inner, 0.0, 0.015, off=(cx, cz)))

    # 盘面外沿的侧色灯带
    for sz in (-1, 1):
        board_edge.add(bx(5.64, 0.02, 0.05, at=(0.0, 0.07, 1.83 * sz)))
    for sx in (-1, 1):
        board_edge.add(bx(0.05, 0.02, 3.64, at=(2.83 * sx, 0.07, 0.0)))

    # 环形路径：中心线 7 x 5，路宽 0.84，顶面 y = 0；两侧金属护栏，外沿一圈侧色描边
    track.add(ring([(-3.92, -2.92), (3.92, -2.92), (3.92, 2.92), (-3.92, 2.92)],
                   [(-3.08, -2.08), (3.08, -2.08), (3.08, 2.08), (-3.08, 2.08)],
                   -0.10, 0.0))
    track_glow.add(ring([(-3.54, -2.54), (3.54, -2.54), (3.54, 2.54), (-3.54, 2.54)],
                        [(-3.46, -2.46), (3.46, -2.46), (3.46, 2.46), (-3.46, 2.46)],
                        0.0, 0.03))
    track_rail.add(ring([(-3.92, -2.92), (3.92, -2.92), (3.92, 2.92), (-3.92, 2.92)],
                        [(-3.84, -2.84), (3.84, -2.84), (3.84, 2.84), (-3.84, 2.84)],
                        0.0, 0.05))
    track_rail.add(ring([(-3.16, -2.16), (3.16, -2.16), (3.16, 2.16), (-3.16, 2.16)],
                        [(-3.08, -2.08), (3.08, -2.08), (3.08, 2.08), (-3.08, 2.08)],
                        0.0, 0.05))
    board_trim.add(ring([(-4.0, -3.0), (4.0, -3.0), (4.0, 3.0), (-4.0, 3.0)],
                        [(-3.95, -2.95), (3.95, -2.95), (3.95, 2.95), (-3.95, 2.95)],
                        -0.02, 0.012))

    # 门：倒角方柱门框（带柱础）+ 内侧灯管 + 幕面
    for z in (1.9, 3.1):
        gate.add(bevel_box(0.30, 1.90, 0.28, 0.04, at=(-1.5, 0.95, z)))
        gate.add(bevel_box(0.46, 0.14, 0.44, 0.03, at=(-1.5, 0.07, z)))
    gate.add(bevel_box(0.34, 0.35, 1.48, 0.04, at=(-1.5, 1.875, 2.5)))
    for z in (2.06, 2.94):
        gate_tube.add(bx(0.08, 1.60, 0.05, at=(-1.5, 0.85, z)))
    gate_tube.add(bx(0.08, 0.05, 1.20, at=(-1.5, 1.68, 2.5)))
    # 朝镜头的灯条：立柱外侧面与横梁端面（±z 两侧对称，远侧场地镜像后同样朝向镜头）、横梁顶面
    for sz in (-1, 1):
        zf = 2.5 + sz * 0.755
        gate_tube.add(bx(0.12, 1.50, 0.03, at=(-1.5, 0.90, zf)))
        gate_tube.add(bx(0.24, 0.10, 0.03, at=(-1.5, 1.875, zf)))
    gate_tube.add(bx(0.14, 0.03, 1.30, at=(-1.5, 2.065, 2.5)))
    curtain.add(bx(0.04, 1.65, 1.10, at=(-1.5, 0.85, 2.5)))

    # 四角灯柱：柱础 + 六棱柱 + 悬浮晶体
    for sx in (-1, 1):
        for sz in (-1, 1):
            x, z = 4.25 * sx, 3.25 * sz
            lamp.add(cyl(0.21, 0.08, segs=6, at=(x, 0.04, z)))
            lamp.add(cone(0.13, 0.86, segs=6, at=(x, 0.51, z), r1=0.09))
            lamp.add(cyl(0.16, 0.06, segs=6, at=(x, 0.97, z)))
            lamp_glow.add(torus_ring(0.2, 0.025, segs=6, at=(x, 1.03, z)))
            lamp_glow.add(gem(0.16, 0.42, at=(x, 1.38, z)))

    # 场边能量塔与晶簇：立在世界地面上，近侧青、远侧品红；线缆从塔基通向台阶
    for x, z, h in PYLONS:
        top = FLOOR_Y + 0.14 + h
        crystal = env_crystal_b if z < 0 else env_crystal_a
        env_pylon.add(cyl(0.46, 0.14, segs=6, at=(x, FLOOR_Y + 0.07, z)))
        env_pylon.add(cone(0.31, h, segs=6, at=(x, FLOOR_Y + 0.14 + h / 2, z), r1=0.20))
        env_pylon.add(cyl(0.31, 0.08, segs=6, at=(x, top + 0.04, z)))
        base_trim.add(torus_ring(0.39, 0.05, segs=6, at=(x, FLOOR_Y + 0.14 + h * 0.35, z)))
        base_trim.add(torus_ring(0.33, 0.045, segs=6, at=(x, top + 0.1, z)))
        crystal.add(gem(0.26, 0.64, at=(x, top + 0.6, z)))
        for ox, oz, r, hh, tilt in ((0.55, 0.25, 0.16, 0.42, 12), (-0.42, 0.5, 0.12, 0.3, -18), (0.1, -0.6, 0.14, 0.36, 8)):
            crystal.add(gem(r, hh, at=(x + ox, FLOOR_Y + hh * 0.42, z + oz), rot=(tilt, 0, 0)))
        sgn = 1 if x > 0 else -1
        env_pylon.add(tube([(x - sgn * 0.3, FLOOR_Y + 0.08, z), (x - sgn * 0.9, FLOOR_Y + 0.05, z + 0.35),
                            (x - sgn * 1.45, FLOOR_Y + 0.08, z + 0.1)], 0.05))

    return [env_floor, ground, ground_step, base_trim, env_pylon, env_crystal_a, env_crystal_b,
            board, board_edge, slot, track, track_glow, track_rail, board_trim,
            gate, gate_tube, curtain, lamp, lamp_glow]


# --------------------------------------------------------------------------- #
# registry
# --------------------------------------------------------------------------- #

BUILDERS = {
    "arena": ("arena", build_arena),
    "dice_common": ("dice_common", build_dice_common),
    "dice_rare": ("dice_rare", build_dice_rare),
    "dice_unique": ("dice_unique", build_dice_unique),
    "dice_legendary": ("dice_legendary", build_dice_legendary),
    "enemy_common": ("enemy_common", build_enemy_common),
    "enemy_speed": ("enemy_speed", build_enemy_speed),
    "enemy_big": ("enemy_big", build_enemy_big),
    "enemy_ghost": ("enemy_ghost", build_enemy_ghost),
    "boss_snake": ("boss_snake", build_boss_snake),
    "boss_silence": ("boss_silence", build_boss_silence),
    "boss_knight": ("boss_knight", build_boss_knight),
    "boss_magician": ("boss_magician", build_boss_magician),
    "boss_leon": ("boss_leon", build_boss_leon),
    "boss_ix10": ("boss_ix10", build_boss_ix10),
    "boss_basilisk": ("boss_basilisk", build_boss_basilisk),
    "boss_slime": ("boss_slime", build_boss_slime),
    "boss_gravitor": ("boss_gravitor", build_boss_gravitor),
    "boss_nimbus": ("boss_nimbus", build_boss_nimbus),
    "boulder": ("boulder", build_boulder),
}


def generate() -> list:
    SRC.mkdir(parents=True, exist_ok=True)
    written = []
    for name, (title, fn) in BUILDERS.items():
        parts = fn()
        path = SRC / f"{name}.forma"
        path.write_text(render(parts, title, PALETTES[name]),
                        encoding="utf-8", newline="\n")
        written.append(path)
    return written


if __name__ == "__main__":
    for p in generate():
        print(f"wrote {p.relative_to(ROOT)}")
