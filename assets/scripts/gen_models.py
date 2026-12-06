#!/usr/bin/env python3
"""Generate the .forma sources for the random-dice 3D game.

Coordinate convention
---------------------
Everything in this file is authored in three.js space:

    X = right, Y = up, Z = toward the camera (the direction enemies walk)

Forma is Z-up and the glTF exporter maps forma (x, y, z) -> three.js (x, z, -y),
so the conversion applied here is:

    three.js (X, Y, Z)  ->  forma (X, -Z, Y)

That means: up is +Z in forma, and "facing +Z in three.js" is -Y in forma.
All the helpers below take three.js coordinates and emit forma source.

Run directly to (re)write every source file:

    python assets/scripts/gen_models.py
"""
from __future__ import annotations

import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "assets" / "models" / "src"


def f(v) -> str:
    """Format a number compactly for the forma DSL."""
    if isinstance(v, int):
        return str(v)
    s = f"{float(v):.4f}".rstrip("0").rstrip(".")
    return "0" if s in ("", "-0") else s


def T(p):
    """three.js (X, Y, Z) -> forma (x, y, z)."""
    return (p[0], -p[2], p[1])


MAT = {
    # arena
    "board_dark": dict(color=(0.085, 0.095, 0.125), roughness=0.88),
    "slot": dict(color=(0.145, 0.175, 0.235), roughness=0.70),
    "track": dict(color=(0.115, 0.125, 0.165), roughness=0.80),
    "track_glow": dict(color=(0.24, 0.84, 0.95), roughness=0.30,
                       emissive=(0.16, 0.58, 0.68)),
    "gate": dict(color=(0.32, 0.33, 0.40), roughness=0.50, metallic=0.30),
    "ground": dict(color=(0.045, 0.050, 0.075), roughness=0.95),
    "crystal": dict(color=(0.48, 0.34, 0.92), roughness=0.25, metallic=0.10,
                    emissive=(0.17, 0.06, 0.34)),
    # dice
    "dice_body": dict(color=(0.95, 0.92, 0.82), roughness=0.52, metallic=0.05),
    # shared enemy / boss materials
    "body": dict(color=(0.46, 0.68, 0.40), roughness=0.72),
    "accent": dict(color=(0.86, 0.74, 0.32), roughness=0.60),
    "eye": dict(color=(0.97, 0.98, 0.94), roughness=0.28),
    "glow": dict(color=(0.40, 0.92, 0.85), roughness=0.30,
                 emissive=(0.18, 0.62, 0.58)),
    "boss_scale": dict(color=(0.34, 0.52, 0.34), roughness=0.62),
    "boss_belly": dict(color=(0.86, 0.80, 0.56), roughness=0.66),
    "boss_robe": dict(color=(0.20, 0.20, 0.29), roughness=0.86),
    "boss_mask": dict(color=(0.90, 0.88, 0.83), roughness=0.45),
    "boss_steel": dict(color=(0.52, 0.56, 0.64), roughness=0.38, metallic=0.55),
    "boss_plume": dict(color=(0.78, 0.20, 0.24), roughness=0.78),
    "boss_hat": dict(color=(0.27, 0.19, 0.42), roughness=0.80),
    "boss_beast": dict(color=(0.60, 0.40, 0.24), roughness=0.74),
    "boss_mane": dict(color=(0.74, 0.50, 0.20), roughness=0.78),
    "boss_glitch": dict(color=(0.22, 0.85, 0.72), roughness=0.30,
                         emissive=(0.10, 0.45, 0.40)),
    "boss_rock": dict(color=(0.34, 0.36, 0.42), roughness=0.84),
    "boss_horn": dict(color=(0.78, 0.74, 0.62), roughness=0.55),
    "boss_slime": dict(color=(0.38, 0.78, 0.52), roughness=0.28,
                        emissive=(0.06, 0.22, 0.14)),
    "boss_orb": dict(color=(0.30, 0.28, 0.40), roughness=0.34, metallic=0.45),
    "boss_ring": dict(color=(0.72, 0.60, 0.34), roughness=0.26, metallic=0.65),
    "boss_cloud": dict(color=(0.88, 0.91, 0.98), roughness=0.72),
    "boss_dark": dict(color=(0.13, 0.13, 0.19), roughness=0.70),
}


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


def bx(w, h, d, at=None, rot=None):
    """Axis aligned box. w = X size, h = Y size, d = Z size. at = three.js centre."""
    s = f"box({f(w)}, {f(d)}, {f(h)})"
    if rot:
        s += f" | rot({f(rot[0])}, {f(rot[1])}, {f(rot[2])})"
    if at:
        x, y, z = T(at)
        s += f" | move({f(x)}, {f(y)}, {f(z)})"
    return s


def cyl(r, h, segs=8, at=None, rot=None):
    """Cylinder along the up axis. h = Y size."""
    s = f"cyl({f(r)}, {f(h)}, segs={segs})"
    if rot:
        s += f" | rot({f(rot[0])}, {f(rot[1])}, {f(rot[2])})"
    if at:
        x, y, z = T(at)
        s += f" | move({f(x)}, {f(y)}, {f(z)})"
    return s


def cone(r0, h, segs=6, at=None, rot=None):
    """Cone along the up axis (r1 = 0), h = Y size."""
    s = f"cone({f(r0)}, 0, {f(h)}, segs={segs})"
    if rot:
        s += f" | rot({f(rot[0])}, {f(rot[1])}, {f(rot[2])})"
    if at:
        x, y, z = T(at)
        s += f" | move({f(x)}, {f(y)}, {f(z)})"
    return s


def sph(r, segs=6, at=None, rot=None, squash=1.0):
    """Sphere; squash scales the Y axis."""
    s = f"sphere({f(r)}, segs={segs})"
    if squash != 1.0:
        s += f" | scale(1, {f(squash)}, 1)"
    if rot:
        s += f" | rot({f(rot[0])}, {f(rot[1])}, {f(rot[2])})"
    if at:
        x, y, z = T(at)
        s += f" | move({f(x)}, {f(y)}, {f(z)})"
    return s


def rev(profile, segs=10, at=None, rot=None):
    """Lathe about the up axis. profile = [(radius, height), ...] in three.js."""
    pts = ", ".join(f"({f(r)}, {f(y)})" for r, y in profile)
    s = f"revolve([{pts}], segs={segs})"
    if rot:
        s += f" | rot({f(rot[0])}, {f(rot[1])}, {f(rot[2])})"
    if at:
        x, y, z = T(at)
        s += f" | move({f(x)}, {f(y)}, {f(z)})"
    return s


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


class Part:
    def __init__(self, name, material):
        self.name = name
        self.material = material
        self.exprs = []

    def add(self, expr):
        self.exprs.append(expr)
        return self

    def lines(self, palette):
        out = [f"{self.name} = {self.exprs[0]}"]
        for e in self.exprs[1:]:
            out.append(f"{self.name} = {self.name} | add({e})")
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

# --------------------------------------------------------------------------- #
# 1. arena
# --------------------------------------------------------------------------- #

CELL_X = (-2, -1, 0, 1, 2)
CELL_Z = (-1, 0, 1)


def build_arena():
    board = Part("board", "board_dark")
    slot = Part("slot", "slot")
    track = Part("track", "track")
    glow = Part("track_glow", "track_glow")
    gate = Part("gate", "gate")
    ground = Part("ground", "ground")
    decor_near = Part("decor_near", "crystal")
    decor_far = Part("decor_far", "crystal")
    decor_outer = Part("decor_outer", "crystal")

    # board: floor slab, the 15 recess floors sit at y = 0
    board.add(bx(5.8, 0.30, 3.8, at=(0, -0.15, 0)))

    # board: raised top surface (y 0 -> 0.06) with 15 recesses cut out
    board.add(bx(5.8, 0.06, 0.40, at=(0, 0.03, 1.70)))
    board.add(bx(5.8, 0.06, 0.40, at=(0, 0.03, -1.70)))
    board.add(bx(0.40, 0.06, 3.00, at=(-2.70, 0.03, 0)))
    board.add(bx(0.40, 0.06, 3.00, at=(2.70, 0.03, 0)))
    for x in (-1.5, -0.5, 0.5, 1.5):
        board.add(bx(0.14, 0.06, 3.00, at=(x, 0.03, 0)))
    spans = [(-2.50, -1.57), (-1.43, -0.57), (-0.43, 0.43), (0.57, 1.43), (1.57, 2.50)]
    for z in (-0.5, 0.5):
        for x0, x1 in spans:
            board.add(bx(x1 - x0, 0.06, 0.14, at=((x0 + x1) / 2, 0.03, z)))

    # slot: inset plates on the 15 recess floors
    for cx in CELL_X:
        for cz in CELL_Z:
            slot.add(bx(0.80, 0.02, 0.80, at=(cx, 0.01, cz)))

    # track: closed ring, top at y = 0, 0.1 thick
    track.add(ring(
        [(-3.92, -2.92), (3.92, -2.92), (3.92, 2.92), (-3.92, 2.92)],
        [(-3.08, -2.08), (3.08, -2.08), (3.08, 2.08), (-3.08, 2.08)],
        -0.10, 0.0))

    # track_glow: raised centre strip on the ring
    glow.add(ring(
        [(-3.54, -2.54), (3.54, -2.54), (3.54, 2.54), (-3.54, 2.54)],
        [(-3.46, -2.46), (3.46, -2.46), (3.46, 2.46), (-3.46, 2.46)],
        0.0, 0.03))

    # gate: arch over the track at x = -1.5, z = 2.5
    gate.add(bx(0.30, 1.90, 0.28, at=(-1.5, 0.95, 1.90)))
    gate.add(bx(0.30, 1.90, 0.28, at=(-1.5, 0.95, 3.10)))
    gate.add(bx(0.34, 0.35, 1.48, at=(-1.5, 1.875, 2.50)))

    # ground: octagonal base, top at y = -0.06
    ground.add(cyl(7.0, 0.50, segs=8, rot=(0, 0, 22.5), at=(0, -0.31, 0)))

    # decor: 4 crystal clusters + rune stones, split into three groups so the
    # renderer can lay two boards out one behind the other:
    #   decor_near  - crystals on the gate side (z > 0) and the side rune stones
    #   decor_far   - crystals behind the board (z < 0); they end up between the boards
    #   decor_outer - rune stones beyond the far track; hidden, they would sit on the other board's path
    for sx in (-1, 1):
        for sz in (-1, 1):
            cx, cz = 4.7 * sx, 3.7 * sz
            decor = decor_near if sz > 0 else decor_far
            decor.add(cyl(0.24, 0.18, segs=5, at=(cx, 0.02, cz)))
            decor.add(cone(0.13, 0.80, segs=5, rot=(6, -9, 0), at=(cx, 0.50, cz)))
            decor.add(cone(0.10, 0.50, segs=5, rot=(-12, 16, 0),
                           at=(cx + 0.19 * sx, 0.30, cz - 0.14 * sz)))
            decor.add(cone(0.08, 0.34, segs=5, rot=(9, 22, 0),
                           at=(cx - 0.17 * sx, 0.24, cz + 0.16 * sz)))
    for i, (rx, rz, rh) in enumerate([
            (-5.3, 0.6, 0.30), (-4.9, -1.4, 0.24), (-2.2, -5.6, 0.28),
            (1.6, -5.7, 0.26), (5.2, -1.2, 0.30), (5.4, 1.1, 0.22),
            (2.4, 5.6, 0.28), (-1.8, 5.7, 0.24)]):
        decor = decor_outer if rz < -4 else decor_near
        decor.add(bx(0.18, rh, 0.18, rot=(0, i * 11, 0),
                     at=(rx, rh / 2 - 0.02, rz)))

    return [board, slot, track, glow, gate, ground,
            decor_near, decor_far, decor_outer]


# --------------------------------------------------------------------------- #
# 2. dice
# --------------------------------------------------------------------------- #


def build_dice():
    dice = Part("dice", "dice_body")
    dice.add(bx(0.78, 0.72, 0.78) + " | bevel(sharp, 0.07) | align_z0(0)")
    return [dice]


# --------------------------------------------------------------------------- #
# 2b. boulder (the rock dice projectile)
# --------------------------------------------------------------------------- #


def build_boulder():
    rock = Part("rock", "rock")
    seam = Part("seam", "seam")
    rock.add(sph(0.42, segs=8))
    # 几块凸起：滚动时看得出转动
    rock.add(sph(0.15, segs=5, at=(0.27, 0.17, 0.10)))
    rock.add(sph(0.13, segs=5, at=(-0.25, -0.20, 0.14)))
    rock.add(sph(0.14, segs=5, at=(0.04, 0.29, -0.25)))
    rock.add(sph(0.12, segs=5, at=(-0.12, -0.30, -0.20)))
    # 两道方向不同的石缝
    seam.add(torus_ring(0.41, 0.045, segs=10, rot=(90, 0, 0)))
    seam.add(torus_ring(0.41, 0.045, segs=10, rot=(35, 0, 0)))
    return [rock, seam]


# --------------------------------------------------------------------------- #
# 3. small enemies
# --------------------------------------------------------------------------- #


def build_enemy_common():
    body = Part("body", "body")
    accent = Part("accent", "accent")
    eye = Part("eye", "eye")

    body.add(rev([(0, 0), (0.15, 0.03), (0.23, 0.13), (0.25, 0.26),
                   (0.21, 0.37), (0.11, 0.45), (0, 0.48)], segs=12))
    accent.add(cone(0.05, 0.10, segs=4, rot=(0, 22, 0), at=(0.13, 0.38, 0.02)))
    accent.add(cone(0.05, 0.10, segs=4, rot=(0, -22, 0), at=(-0.13, 0.38, 0.02)))
    accent.add(cone(0.05, 0.07, segs=4, at=(0, 0.47, 0)))
    for sx in (-1, 1):
        eye.add(cone(0.07, 0.08, segs=4, rot=(90, 0, 0),
                     at=(0.085 * sx, 0.22, 0.205)))
    return [body, accent, eye]


def build_enemy_speed():
    body = Part("body", "body")
    accent = Part("accent", "accent")
    eye = Part("eye", "eye")

    body.add(rev([(0, 0), (0.14, 0.04), (0.17, 0.11), (0.15, 0.21),
                   (0.09, 0.31), (0.03, 0.40), (0, 0.45)], segs=10,
                 rot=(34, 0, 0), at=(0, 0.041, 0.10)))
    accent.add(cone(0.05, 0.17, segs=6, rot=(95, 0, 0), at=(0, 0.16, 0.33)))
    accent.add(cone(0.05, 0.15, segs=4, rot=(0, 62, 0), at=(0.08, 0.12, -0.07)))
    accent.add(cone(0.05, 0.15, segs=4, rot=(0, -62, 0), at=(-0.08, 0.12, -0.07)))
    for sx in (-1, 1):
        eye.add(cone(0.055, 0.07, segs=4, rot=(95, 0, 0),
                     at=(0.05 * sx, 0.25, 0.325)))
    return [body, accent, eye]


def build_enemy_big():
    body = Part("body", "body")
    accent = Part("accent", "accent")
    eye = Part("eye", "eye")

    body.add(bx(0.50, 0.40, 0.40, at=(0, 0.46, 0)))
    body.add(bx(0.30, 0.22, 0.30, at=(0, 0.75, 0.02)))
    for sx in (-1, 1):
        body.add(bx(0.17, 0.30, 0.20, at=(0.17 * sx, 0.15, 0)))
        body.add(bx(0.15, 0.32, 0.17, at=(0.32 * sx, 0.50, 0.02),
                    rot=(0, 0, -8 * sx)))
    body.add(bx(0.34, 0.10, 0.30, at=(0, 0.62, 0.0)))
    accent.add(cone(0.07, 0.16, segs=4, at=(0.16, 0.76, -0.08)))
    accent.add(cone(0.05, 0.12, segs=4, at=(-0.12, 0.74, -0.10)))
    accent.add(bx(0.10, 0.06, 0.06, at=(0, 0.42, 0.21)))
    for sx in (-1, 1):
        eye.add(bx(0.09, 0.06, 0.05, at=(0.08 * sx, 0.78, 0.15)))
    return [body, accent, eye]


def build_enemy_ghost():
    body = Part("body", "body")
    accent = Part("accent", "accent")
    eye = Part("eye", "eye")

    body.add(rev([(0, 0), (0.11, 0.03), (0.16, 0.11), (0.20, 0.26),
                   (0.18, 0.42), (0.12, 0.54), (0.05, 0.59), (0, 0.60)], segs=10))
    for dx, dz in ((-0.11, -0.03), (0.10, -0.05), (0.0, 0.06)):
        accent.add(cone(0.05, 0.15, segs=4, rot=(180, 0, 0),
                        at=(dx, 0.08, dz)))
    for sx in (-1, 1):
        eye.add(bx(0.055, 0.075, 0.03, at=(0.065 * sx, 0.42, 0.16)))
    return [body, accent, eye]


# --------------------------------------------------------------------------- #
# 4. bosses  (forward = three.js +Z, origin = feet centre)
# --------------------------------------------------------------------------- #


def build_boss_snake():
    body = Part("body", "body")
    head = Part("head", "body")
    jaw = Part("jaw", "accent")
    eye = Part("eye", "eye")
    glow = Part("glow", "glow")

    body.add(torus_ring(0.43, 0.135, segs=12, at=(0, 0.135, 0)))
    body.add(torus_ring(0.24, 0.110, segs=12, at=(0.03, 0.38, -0.05)))
    body.add(tube([(0.00, 0.13, 0.30), (0.07, 0.50, 0.44)], r=0.115))
    body.add(tube([(0.06, 0.48, 0.43), (0.04, 0.92, 0.52)], r=0.100))
    head.add(bx(0.24, 0.20, 0.26, at=(0.04, 0.96, 0.48), rot=(18, 0, 0)))
    head.add(bx(0.16, 0.13, 0.22, at=(0.04, 0.89, 0.66), rot=(18, 0, 0)))
    jaw.add(bx(0.15, 0.07, 0.20, at=(0.04, 0.80, 0.66), rot=(8, 0, 0)))
    for sx in (-1, 1):
        eye.add(cone(0.045, 0.06, segs=4, rot=(108, 0, 0),
                     at=(0.04 + 0.07 * sx, 1.03, 0.55)))
    for i, (gx, gy, gz) in enumerate(((-0.38, 0.24, 0.30), (0.34, 0.26, -0.30),
                                       (-0.14, 0.46, 0.30))):
        glow.add(bx(0.10, 0.06, 0.05, at=(gx, gy, gz), rot=(0, 0, 20 * i)))
    return [body, head, jaw, eye, glow]


def build_boss_silence():
    body = Part("body", "body")
    head = Part("head", "accent")
    jaw = Part("jaw", "body")
    accent = Part("accent", "accent")
    eye = Part("eye", "eye")
    glow = Part("glow", "glow")

    body.add(rev([(0.58, 0), (0.52, 0.08), (0.42, 0.30), (0.34, 0.55),
                  (0.30, 0.78), (0.27, 0.92), (0, 0.96)], segs=12))
    body.add(rev([(0.26, 0), (0.31, 0.08), (0.28, 0.24), (0.16, 0.33), (0, 0.36)],
                 segs=12, at=(0, 0.90, -0.06)))
    body.add(rev([(0.30, 0), (0.33, 0.05), (0.27, 0.10), (0.20, 0.06)],
                 segs=12, at=(0, 1.02, 0.04), rot=(38, 0, 0)))
    head.add(bx(0.28, 0.34, 0.10, at=(0, 0.86, 0.28)) + " | bevel(sharp, 0.05)")
    jaw.add(bx(0.30, 0.10, 0.20, at=(0, 1.02, 0.20)))
    accent.add(bx(0.40, 0.07, 0.34, at=(0, 0.46, 0)))
    accent.add(bx(0.12, 0.10, 0.12, at=(0, 0.46, 0.18)))
    for sx in (-1, 1):
        eye.add(bx(0.08, 0.03, 0.03, at=(0.065 * sx, 0.91, 0.335)))
    glow.add(bx(0.08, 0.08, 0.03, at=(0, 0.79, 0.335), rot=(0, 0, 45)))
    glow.add(bx(0.03, 0.03, 0.03, at=(0, 0.79, 0.345)))
    return [body, head, jaw, accent, eye, glow]


def build_boss_knight():
    body = Part("body", "body")
    head = Part("head", "body")
    jaw = Part("jaw", "accent")
    accent = Part("accent", "accent")
    eye = Part("eye", "eye")
    glow = Part("glow", "glow")

    body.add(rev([(0, 0), (0.30, 0.03), (0.32, 0.10), (0.24, 0.15), (0, 0.17)],
                 segs=10, at=(0, 0.0, 0)))
    body.add(bx(0.86, 0.09, 0.42, at=(0, 0.30, 0)))
    head.add(rev([(0, 0), (0.30, 0.03), (0.38, 0.14), (0.36, 0.30),
                  (0.28, 0.44), (0.14, 0.52), (0, 0.54)], segs=10, at=(0, 0.42, 0)))
    jaw.add(bx(0.52, 0.17, 0.22, at=(0, 0.66, 0.22)))
    accent.add(bx(0.10, 0.22, 0.26, at=(0, 0.94, -0.06)))
    accent.add(bx(0.08, 0.16, 0.20, at=(0, 1.10, -0.12), rot=(-12, 0, 0)))
    accent.add(bx(0.06, 0.12, 0.16, at=(0.05, 1.22, -0.18), rot=(-16, 0, 10)))
    accent.add(bx(0.06, 0.12, 0.16, at=(-0.05, 1.22, -0.18), rot=(-16, 0, -10)))
    wing_l = Part("wing_l", "accent")
    wing_r = Part("wing_r", "accent")
    wing_l.add(bx(0.06, 0.30, 0.22, rot=(18, 0, 34), at=(-0.40, 0.46, -0.10)))
    wing_r.add(bx(0.06, 0.30, 0.22, rot=(18, 0, -34), at=(0.40, 0.46, -0.10)))
    for sx in (-1, 1):
        eye.add(bx(0.08, 0.04, 0.04, at=(0.10 * sx, 0.68, 0.345)))
    glow.add(bx(0.28, 0.035, 0.04, at=(0, 0.78, 0.32)))
    glow.add(bx(0.08, 0.08, 0.08, at=(0, 0.14, 0), rot=(0, 0, 45)))
    return [body, head, jaw, accent, eye, glow, wing_l, wing_r]


def build_boss_magician():
    body = Part("body", "body")
    head = Part("head", "accent")
    jaw = Part("jaw", "accent")
    arm_l = Part("arm_l", "body")
    arm_r = Part("arm_r", "body")
    accent = Part("accent", "accent")
    eye = Part("eye", "eye")
    glow = Part("glow", "glow")

    body.add(rev([(0.52, 0), (0.48, 0.08), (0.38, 0.28), (0.32, 0.52),
                  (0.30, 0.70), (0.24, 0.84), (0, 0.90)], segs=12))
    head.add(cone(0.34, 0.58, segs=8, at=(0, 1.10, 0.02), rot=(-6, 0, 0)))
    head.add(cone(0.11, 0.24, segs=6, at=(0.11, 1.40, 0.09), rot=(28, 0, 0)))
    head.add(rev([(0, 0), (0.38, 0.01), (0.38, 0.05), (0.24, 0.07), (0, 0.07)],
                 segs=12, at=(0, 0.82, 0)))
    jaw.add(bx(0.20, 0.20, 0.16, at=(0, 0.74, 0.17)))
    arm_l.add(cone(0.10, 0.44, segs=6, rot=(0, -38, 0), at=(-0.33, 0.64, 0.20)))
    arm_r.add(cone(0.10, 0.44, segs=6, rot=(0, 38, 0), at=(0.33, 0.64, 0.20)))
    accent.add(bx(0.40, 0.07, 0.34, at=(0, 0.50, 0)))
    accent.add(bx(0.12, 0.10, 0.12, at=(0, 0.50, 0.18)))
    for sx in (-1, 1):
        eye.add(bx(0.055, 0.045, 0.03, at=(0.055 * sx, 0.76, 0.26)))
    glow.add(rev([(0, 0), (0.09, 0.05), (0.11, 0.13), (0.07, 0.19), (0, 0.22)],
                 segs=8, at=(0.54, 1.06, 0.40)))
    return [body, head, jaw, arm_l, arm_r, accent, eye, glow]


def build_boss_leon():
    body = Part("body", "body")
    head = Part("head", "body")
    jaw = Part("jaw", "accent")
    accent = Part("accent", "accent")
    eye = Part("eye", "eye")
    glow = Part("glow", "glow")

    body.add(bx(0.60, 0.46, 0.80, at=(0, 0.66, 0.04)))
    body.add(bx(0.30, 0.30, 0.34, at=(0, 0.84, 0.40)))
    for sx in (-1, 1):
        for sz in (-1, 1):
            body.add(bx(0.16, 0.42, 0.18, at=(0.20 * sx, 0.21, 0.32 * sz)))
        body.add(bx(0.26, 0.34, 0.30, at=(0.40 * sx, 0.76, 0.00)))
    head.add(bx(0.34, 0.34, 0.36, at=(0, 0.90, 0.54)))
    jaw.add(bx(0.28, 0.14, 0.30, at=(0, 0.78, 0.62)))
    hx, hy, hz = 0.0, 0.90, 0.42
    for i in range(9):
        a = -35 + i * 30
        rad = math.radians(a)
        accent.add(cone(0.07, 0.30, segs=4, rot=(0, 90 - a, 0),
                        at=(hx + 0.32 * math.cos(rad), hy + 0.32 * math.sin(rad), hz)))
    for sx in (-1, 1):
        eye.add(bx(0.09, 0.06, 0.05, at=(0.08 * sx, 0.94, 0.71)))
    glow.add(bx(0.11, 0.11, 0.04, at=(0, 0.70, 0.44), rot=(0, 0, 45)))
    return [body, head, jaw, accent, eye, glow]


def build_boss_ix10():
    body = Part("body", "body")
    head = Part("head", "accent")
    arm_l = Part("arm_l", "accent")
    arm_r = Part("arm_r", "accent")
    accent = Part("accent", "accent")
    eye = Part("eye", "eye")
    glow = Part("glow", "glow")

    body.add(cone(0.44, 0.30, segs=6, rot=(180, 0, 0), at=(0, 0.15, 0)))
    for i in range(5):
        a = i * 72
        rad = math.radians(a)
        body.add(bx(0.30, 0.62, 0.07, rot=(0, 0, 90 - a),
                    at=(0.38 * math.cos(rad), 0.62, 0.38 * math.sin(rad))))
    glow.add(cone(0.26, 0.62, segs=6, at=(0, 0.61, 0)))
    head.add(cone(0.18, 0.34, segs=5, at=(0, 1.04, 0)))
    arm_l.add(cone(0.05, 0.44, segs=4, rot=(0, -14, 0), at=(-0.19, 1.12, 0)))
    arm_r.add(cone(0.05, 0.44, segs=4, rot=(0, 14, 0), at=(0.19, 1.12, 0)))
    for i, (ax, ay, az) in enumerate(((-0.56, 0.30, 0.22), (0.52, 0.46, -0.18),
                                      (0.14, 0.86, 0.50), (-0.34, 0.92, -0.42))):
        accent.add(bx(0.13, 0.13, 0.05, rot=(18 * i, 30 * i, 24 * i),
                      at=(ax, ay, az)))
    for sx in (-1, 1):
        eye.add(bx(0.09, 0.035, 0.04, at=(0.08 * sx, 0.74, 0.30)))
    glow.add(bx(0.08, 0.08, 0.08, at=(-0.23, 1.36, 0)))
    glow.add(bx(0.08, 0.08, 0.08, at=(0.23, 1.36, 0)))
    return [body, head, arm_l, arm_r, accent, eye, glow]


def build_boss_basilisk():
    body = Part("body", "body")
    head = Part("head", "body")
    jaw = Part("jaw", "accent")
    accent = Part("accent", "accent")
    eye = Part("eye", "eye")
    glow = Part("glow", "glow")

    body.add(rev([(0, 0.34), (0.38, 0.36), (0.54, 0.50), (0.52, 0.66),
                  (0.28, 0.78), (0, 0.80)], segs=10))
    for sx in (-1, 1):
        for sz in (-1, 1):
            body.add(bx(0.14, 0.36, 0.15, at=(0.38 * sx, 0.18, 0.26 * sz)))
    body.add(tube([(0, 0.48, -0.32), (0.04, 0.42, -0.62), (0.08, 0.30, -0.86)],
                  r=0.11))
    head.add(bx(0.34, 0.28, 0.38, at=(0, 0.86, 0.46), rot=(10, 0, 0)))
    jaw.add(bx(0.28, 0.13, 0.32, at=(0, 0.75, 0.52), rot=(6, 0, 0)))
    for sx in (-1, 1):
        accent.add(cone(0.09, 0.36, segs=5, rot=(-38, 0, 0),
                        at=(0.11 * sx, 1.00, 0.36)))
    for i, z in enumerate((0.14, -0.08, -0.28)):
        accent.add(cone(0.06, 0.20, segs=4, at=(0, 0.80 + 0.02 * i, z)))
    for sx in (-1, 1):
        eye.add(bx(0.07, 0.05, 0.04, at=(0.08 * sx, 0.90, 0.62)))
    glow.add(bx(0.16, 0.05, 0.06, at=(0, 0.70, 0.63)))
    return [body, head, jaw, accent, eye, glow]


def build_boss_slime():
    body = Part("body", "body")
    accent = Part("accent", "accent")
    eye = Part("eye", "eye")
    glow = Part("glow", "glow")

    body.add(rev([(0, 0), (0.58, 0.05), (0.64, 0.22), (0.60, 0.48),
                  (0.48, 0.74), (0.30, 0.95), (0.12, 1.06), (0, 1.08)], segs=12))
    body.add(rev([(0, 0.92), (0.24, 0.96), (0.28, 1.12), (0.14, 1.24), (0, 1.26)],
                 segs=10, at=(0.12, 0, -0.08)))
    for dx, dz in ((-0.50, 0.26), (0.46, -0.22), (0.20, 0.46), (-0.28, -0.42)):
        accent.add(rev([(0, 0), (0.11, 0.03), (0.09, 0.10), (0.05, 0.15), (0, 0.17)],
                       segs=6, at=(dx, 0.01, dz)))
    for sx in (-1, 1):
        eye.add(rev([(0, 0), (0.07, 0.02), (0.08, 0.07), (0.05, 0.11), (0, 0.12)],
                    segs=6, at=(0.19 * sx, 0.56, 0.48)))
    glow.add(bx(0.34, 0.04, 0.04, at=(0, 0.04, 0.50)))
    glow.add(bx(0.04, 0.04, 0.30, at=(0, 0.04, 0.50)))
    return [body, accent, eye, glow]


def build_boss_gravitor():
    body = Part("body", "body")
    accent = Part("accent", "accent")
    eye = Part("eye", "eye")
    glow = Part("glow", "glow")

    body.add(rev([(0, 0), (0.18, 0.08), (0.27, 0.22), (0.18, 0.36), (0, 0.42)],
                 segs=10, at=(0, 0.44, 0)))
    glow.add(torus_ring(0.27, 0.030, segs=12, at=(0, 0.60, 0), rot=(18, 0, 0)))
    glow.add(bx(0.12, 0.045, 0.04, at=(0, 0.50, 0.30)))
    for r, tilt, y in ((0.58, 72, 0.58), (0.48, -48, 0.64), (0.40, 18, 0.54)):
        accent.add(torus_ring(r, 0.032, segs=12, at=(0, y, 0), rot=(tilt, 0, 0)))
    for a in (0, 140):
        accent.add(bx(0.10, 0.10, 0.10, rot=(0, a, 45),
                      at=(0.50, 0.60, 0.10)))
    eye.add(bx(0.12, 0.045, 0.04, at=(0, 0.58, 0.28)))
    return [body, accent, eye, glow]


def build_boss_nimbus():
    body = Part("body", "body")
    accent = Part("accent", "accent")
    eye = Part("eye", "eye")
    glow = Part("glow", "glow")

    puffs = [(0.00, 0.42, 0.00, 0.42, 0.46),
             (-0.38, 0.32, 0.12, 0.34, 0.40),
             (0.36, 0.34, 0.14, 0.35, 0.41),
             (-0.20, 0.17, -0.34, 0.31, 0.36),
             (0.24, 0.19, -0.32, 0.32, 0.37),
             (0.02, 0.86, -0.12, 0.30, 0.44)]
    for px, py, pz, pr, ph in puffs:
        body.add(rev([(0, 0), (pr * 0.72, ph * 0.16), (pr, ph * 0.48),
                      (pr * 0.68, ph * 0.82), (0, ph)], segs=8,
                     at=(px, py - ph * 0.5, pz)))
    accent.add(bx(0.045, 0.16, 0.045, rot=(0, 0, 16), at=(-0.32, 0.44, 0.36)))
    accent.add(bx(0.045, 0.14, 0.045, rot=(0, 0, -20), at=(-0.27, 0.32, 0.36)))
    accent.add(bx(0.045, 0.15, 0.045, rot=(0, 0, -24), at=(0.30, 0.50, 0.38)))
    accent.add(bx(0.045, 0.12, 0.045, rot=(0, 0, 18), at=(0.26, 0.40, 0.38)))
    for sx in (-1, 1):
        eye.add(rev([(0, 0), (0.065, 0.02), (0.07, 0.06), (0.04, 0.10), (0, 0.11)],
                    segs=6, at=(0.17 * sx, 0.46, 0.30)))
    glow.add(rev([(0, 0), (0.18, 0.04), (0.20, 0.10), (0.13, 0.15), (0, 0.17)],
                 segs=8, at=(0, 0.06, 0.06)))
    return [body, accent, eye, glow]



# --------------------------------------------------------------------------- #
# per model material palettes (the palette key is the glTF material name)
# --------------------------------------------------------------------------- #

PALETTES = {
    "arena": {
        "board_dark": M("board_dark", (0.085, 0.095, 0.125), 0.88),
        "slot": M("slot", (0.145, 0.175, 0.235), 0.70),
        "track": M("track", (0.115, 0.125, 0.165), 0.80),
        "track_glow": M("track_glow", (0.24, 0.84, 0.95), 0.30,
                        emissive=(0.16, 0.58, 0.68)),
        "gate": M("gate", (0.32, 0.33, 0.40), 0.50, metallic=0.30),
        "ground": M("ground", (0.045, 0.050, 0.075), 0.95),
        "crystal": M("crystal", (0.48, 0.34, 0.92), 0.25, metallic=0.10,
                     emissive=(0.17, 0.06, 0.34)),
    },
    "dice": {
        "dice_body": M("dice_body", (0.95, 0.92, 0.82), 0.52, metallic=0.05),
    },
    "enemy_common": {
        "body": M("body", (0.46, 0.68, 0.40), 0.72),
        "accent": M("accent", (0.86, 0.74, 0.32), 0.60),
        "eye": M("eye", (0.97, 0.98, 0.94), 0.28),
        "glow": M("glow", (0.40, 0.92, 0.85), 0.30, emissive=(0.18, 0.62, 0.58)),
    },
    "enemy_speed": {
        "body": M("body", (0.85, 0.45, 0.30), 0.70),
        "accent": M("accent", (0.98, 0.85, 0.45), 0.55),
        "eye": M("eye", (0.97, 0.98, 0.94), 0.28),
        "glow": M("glow", (0.40, 0.92, 0.85), 0.30, emissive=(0.18, 0.62, 0.58)),
    },
    "enemy_big": {
        "body": M("body", (0.34, 0.36, 0.42), 0.84),
        "accent": M("accent", (0.30, 0.80, 0.72), 0.35,
                    emissive=(0.08, 0.34, 0.30)),
        "eye": M("eye", (1.0, 0.85, 0.35), 0.25, emissive=(0.40, 0.26, 0.04)),
        "glow": M("glow", (0.40, 0.92, 0.85), 0.30, emissive=(0.18, 0.62, 0.58)),
    },
    "enemy_ghost": {
        "body": M("body", (0.72, 0.76, 0.95), 0.66),
        "accent": M("accent", (0.45, 0.48, 0.62), 0.74),
        "eye": M("eye", (0.12, 0.10, 0.18), 0.40),
        "glow": M("glow", (0.60, 0.70, 1.00), 0.30, emissive=(0.20, 0.26, 0.60)),
    },
    "boss_snake": {
        "body": M("body", (0.34, 0.52, 0.34), 0.62),
        "accent": M("accent", (0.86, 0.80, 0.56), 0.66),
        "eye": M("eye", (1.0, 0.95, 0.45), 0.25, emissive=(0.55, 0.42, 0.06)),
        "glow": M("glow", (0.45, 0.95, 0.75), 0.30, emissive=(0.18, 0.62, 0.52)),
    },
    "boss_silence": {
        "body": M("body", (0.20, 0.20, 0.29), 0.86),
        "accent": M("accent", (0.52, 0.56, 0.64), 0.38, metallic=0.55),
        "eye": M("eye", (0.10, 0.09, 0.14), 0.42),
        "glow": M("glow", (0.58, 0.46, 0.96), 0.28, emissive=(0.26, 0.16, 0.60)),
    },
    "boss_knight": {
        "body": M("body", (0.52, 0.56, 0.64), 0.38, metallic=0.55),
        "accent": M("accent", (0.78, 0.20, 0.24), 0.78),
        "eye": M("eye", (0.35, 0.85, 1.0), 0.25, emissive=(0.10, 0.40, 0.60)),
        "glow": M("glow", (0.40, 0.90, 1.0), 0.28, emissive=(0.12, 0.48, 0.66)),
    },
    "boss_magician": {
        "body": M("body", (0.27, 0.19, 0.42), 0.80),
        "accent": M("accent", (0.52, 0.56, 0.64), 0.38, metallic=0.55),
        "eye": M("eye", (0.90, 0.96, 0.60), 0.25, emissive=(0.40, 0.48, 0.10)),
        "glow": M("glow", (0.96, 0.72, 0.30), 0.28, emissive=(0.60, 0.34, 0.06)),
    },
    "boss_leon": {
        "body": M("body", (0.60, 0.40, 0.24), 0.74),
        "accent": M("accent", (0.74, 0.50, 0.20), 0.78),
        "eye": M("eye", (0.95, 0.85, 0.35), 0.25, emissive=(0.46, 0.32, 0.04)),
        "glow": M("glow", (0.95, 0.45, 0.30), 0.28, emissive=(0.50, 0.12, 0.06)),
    },
    "boss_ix10": {
        "body": M("body", (0.13, 0.13, 0.19), 0.70),
        "accent": M("accent", (0.22, 0.85, 0.72), 0.30,
                    emissive=(0.10, 0.45, 0.40)),
        "eye": M("eye", (0.40, 0.95, 0.90), 0.25, emissive=(0.12, 0.52, 0.48)),
        "glow": M("glow", (0.30, 0.95, 0.85), 0.28, emissive=(0.12, 0.55, 0.50)),
    },
    "boss_basilisk": {
        "body": M("body", (0.34, 0.52, 0.34), 0.62),
        "accent": M("accent", (0.78, 0.74, 0.62), 0.55),
        "eye": M("eye", (1.0, 0.85, 0.30), 0.25, emissive=(0.55, 0.34, 0.04)),
        "glow": M("glow", (0.45, 0.95, 0.60), 0.30, emissive=(0.14, 0.52, 0.26)),
    },
    "boss_slime": {
        "body": M("body", (0.38, 0.78, 0.52), 0.28,
                  emissive=(0.06, 0.22, 0.14)),
        "accent": M("accent", (0.22, 0.85, 0.72), 0.30,
                    emissive=(0.08, 0.34, 0.28)),
        "eye": M("eye", (0.10, 0.12, 0.10), 0.40),
        "glow": M("glow", (0.30, 0.95, 0.85), 0.28, emissive=(0.12, 0.55, 0.50)),
    },
    "boss_gravitor": {
        "body": M("body", (0.30, 0.28, 0.40), 0.34, metallic=0.45),
        "accent": M("accent", (0.72, 0.60, 0.34), 0.26, metallic=0.65),
        "eye": M("eye", (0.40, 0.95, 0.90), 0.25, emissive=(0.12, 0.52, 0.48)),
        "glow": M("glow", (0.30, 0.90, 0.85), 0.28, emissive=(0.10, 0.48, 0.46)),
    },
    "boss_nimbus": {
        "body": M("body", (0.88, 0.91, 0.98), 0.72),
        "accent": M("accent", (0.40, 0.85, 1.0), 0.30,
                    emissive=(0.10, 0.44, 0.66)),
        "eye": M("eye", (0.13, 0.13, 0.19), 0.40),
        "glow": M("glow", (0.98, 0.90, 0.65), 0.30, emissive=(0.55, 0.42, 0.12)),
    },
    "boulder": {
        "rock": M("rock", (0.60, 0.53, 0.44), 0.86),
        "seam": M("seam", (0.26, 0.22, 0.19), 0.92),
    },
}

# --------------------------------------------------------------------------- #
# registry
# --------------------------------------------------------------------------- #

BUILDERS = {
    "arena": ("arena", build_arena),
    "dice": ("dice", build_dice),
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


