#!/usr/bin/env python3
"""Add (or refresh) "f", the other forms of each secret that also count as a win, in every
warmer/data/t/*.json without a full rebuild. Needs the guessable word list, read from the vector shards.
NLTK_DATA must hold corpora/wordnet.  python3 warmer/tools/add_forms.py"""
import glob, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build import forms_of, ROOT

vocab = set()
for f in glob.glob(os.path.join(ROOT, "data", "v", "*.bin")):
    vocab |= set(open(f, "rb").read().split(b"\n", 1)[0].decode().split(" "))
files = sorted(glob.glob(os.path.join(ROOT, "data", "t", "*.json")))
for f in files:
    d = json.load(open(f))
    d["f"] = forms_of(d["w"][::-1], vocab)
    json.dump(d, open(f, "w"), separators=(",", ":"))
print("updated", len(files), "from", len(vocab), "guessable words")
