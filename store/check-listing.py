#!/usr/bin/env python3
"""Checks the Play listing texts against the length limits. Run: python3 store/check-listing.py [folder]"""
import pathlib
import sys

LIMITS = {'title': 30, 'short_description': 80, 'full_description': 4000}
root = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).parent / 'listing'
failed = False
for lang in sorted(p for p in root.iterdir() if p.is_dir()):
    counts = []
    for name, limit in LIMITS.items():
        length = len((lang / f'{name}.txt').read_text(encoding='utf-8').rstrip('\n'))
        failed = failed or not 0 < length <= limit
        counts.append(f'{name} {length}/{limit}' + ('' if 0 < length <= limit else ' TOO LONG OR EMPTY'))
    print(f'{lang.name}: ' + ', '.join(counts))
sys.exit(1 if failed else 0)
