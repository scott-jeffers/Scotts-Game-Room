#!/usr/bin/env python3
"""Add (or refresh) the human clues ("h") in every warmer/data/t/*.json without a full rebuild.
NLTK_DATA must hold corpora/wordnet.  python3 warmer/tools/add_clues.py"""
import glob, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build import human_clues

for f in sorted(glob.glob(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "t", "*.json"))):
    d = json.load(open(f))
    d["h"] = human_clues(d["w"][::-1], d.get("t") or "n")
    json.dump(d, open(f, "w"), separators=(",", ":"))
print("updated", len(glob.glob(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "t", "*.json"))))
