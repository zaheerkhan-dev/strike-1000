"""blender -b --factory-startup -P scripts/weapons/build.py -- <texture tmp dir> [weapon ...] [--nobake]

Writes public/models/weapons/<name>-lod{0,2}.glb and raw atlases to the tmp dir;
scripts/weapons/pack.py turns those into the shipped .webp set.
"""
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from arsenal import WEAPONS                              # noqa: E402
from bake import bake, export                            # noqa: E402
from kit import Kit                                      # noqa: E402

args = sys.argv[sys.argv.index('--') + 1:]
names = [a for a in args[1:] if a in WEAPONS] or list(WEAPONS)
out = HERE.parents[1] / 'public/models/weapons'
for n in names:
    k = Kit()
    fn, low = WEAPONS[n]
    pivot = fn(k)
    o = k.assemble(pivot)
    if '--nobake' not in args:
        bake(o, n, args[0])
    export(o, pivot, str(out / f'{n}-lod0.glb'))
    export(o, pivot, str(out / f'{n}-lod2.glb'), low)
