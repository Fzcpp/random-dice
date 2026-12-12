#!/usr/bin/env python3
"""Rebuild every random-dice model: .forma source -> GLB + iso preview PNG.

    python assets/scripts/build_models.py

Regenerates the .forma sources with gen_models.py, then exports each one with
the global sculta CLI into assets/models/generated/*.glb and renders a preview
into assets/models/previews/*.png.
"""
from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gen_models  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "assets" / "models" / "src"
OUT = ROOT / "assets" / "models" / "generated"
PREV = ROOT / "assets" / "models" / "previews"


def sculta_command() -> str:
    for name in ("sculta", "sculta.cmd"):
        found = shutil.which(name)
        if found:
            return found
    print("sculta not found on PATH", file=sys.stderr)
    sys.exit(1)


def main() -> None:
    gen_models.generate()
    OUT.mkdir(parents=True, exist_ok=True)
    PREV.mkdir(parents=True, exist_ok=True)
    cmd = sculta_command()
    files = sorted(SRC.glob("*.forma"))
    if not files:
        print("no .forma sources found", file=sys.stderr)
        sys.exit(1)
    for src in files:
        target = OUT / f"{src.stem}.glb"
        render = PREV / f"{src.stem}.png"
        print(f"> {src.name} -> {target.name}")
        result = subprocess.run(
            [cmd, "eval", "--scene", "--out", str(target),
             "--render", str(render), "--view", "iso", "--size", "512", str(src)],
            cwd=ROOT, text=True, capture_output=True)
        if result.returncode != 0:
            print(result.stdout)
            print(result.stderr, file=sys.stderr)
            sys.exit(result.returncode)
    print(f"built {len(files)} models into {OUT}")


if __name__ == "__main__":
    main()
