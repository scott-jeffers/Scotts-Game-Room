#!/usr/bin/env python3
"""Swap out individual secret words without touching any other day.

  python3 warmer/tools/replace_secrets.py head.bin --audit          # list secrets that fail today's checks
  python3 warmer/tools/replace_secrets.py head.bin d185 e206 ...    # replace those files with fresh words

A daily (dN) or easy (eN) file gets the next unused word from the easy pool; a hard (pN) file from the
hard pool. Replacements pass the same checks as a full build (base form, sense matches the model,
computer solves it in <= BOT_MAX). Never replace a daily word that has already been played (FIXED).
NLTK_DATA must hold corpora/wordnet."""
import glob, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build

TDIR = os.path.join(build.ROOT, "data", "t")

def secrets():
    return {os.path.basename(f)[:-5]: json.load(open(f))["w"][::-1] for f in glob.glob(os.path.join(TDIR, "*.json"))}

def main(binpath, names, audit=False):
    ctx = build.load_vocab(binpath)
    cur = secrets()
    if audit:
        bad = []
        for name, w in sorted(cur.items()):
            why = [r for r, ok in (("not a base form", build.base_form(w)), ("model sees another sense", build.sense_ok(w, ctx))) if not ok]
            if why: bad.append(name); print(f"{name:6} {w:12} {', '.join(why)}")
        print(len(bad), "flagged:", " ".join(bad))
        return
    easy, hard = build.pools(ctx)
    used = set(cur.values())
    for name in names:
        old = cur[name]
        if name.startswith("d") and old in build.FIXED: print(f"{name} {old}: already played, keeping"); continue
        for w in (hard if name.startswith("p") else easy):
            if w in used: continue
            out = build.make_puzzle(w, ctx)
            if out:
                json.dump(out, open(os.path.join(TDIR, name + ".json"), "w"), separators=(",", ":"))
                used.add(w); print(f"{name}: {old} -> {w}  (coach {len(out['bot'])}, rival {len(out['rival'])})"); break

if __name__ == "__main__":
    args = sys.argv[2:]
    main(sys.argv[1], [a for a in args if not a.startswith("--")], audit="--audit" in args)
