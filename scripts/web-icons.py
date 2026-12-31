"""Writes the web edition's icons from the store icon. Run: python3 scripts/web-icons.py"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "www" / "icons"
source = Image.open(ROOT / "store" / "graphics" / "icon-512.png").convert("RGB")
OUT.mkdir(parents=True, exist_ok=True)
for size in (192, 512):
    source.resize((size, size), Image.LANCZOS).save(OUT / f"icon-{size}.png", optimize=True)
# A maskable icon is cut to a circle or a squircle: the drawing is kept well inside it.
masked = Image.new("RGB", (512, 512), source.getpixel((0, 0)))
inner = source.resize((420, 420), Image.LANCZOS)
masked.paste(inner, (46, 46))
masked.save(OUT / "icon-maskable-512.png", optimize=True)
