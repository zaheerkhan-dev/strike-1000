"""python scripts/weapons/pack.py <texture tmp dir>  -> public/textures/weapons/*.webp"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image

src, dst = Path(sys.argv[1]), Path(__file__).resolve().parents[2] / 'public/textures/weapons'
for f in sorted(src.glob('*-*.npy')):
    q = {'albedo': 84, 'normal': 86, 'orm': 82, 'zones': 90}[f.stem.split('-')[1]]
    Image.fromarray(np.load(f)).save(dst / f'{f.stem}.webp', quality=q, method=6)
    print(f.stem, (dst / f'{f.stem}.webp').stat().st_size)
