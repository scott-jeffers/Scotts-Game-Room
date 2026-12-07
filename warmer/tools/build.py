#!/usr/bin/env python3
"""Build Warmer's word data from Google's word2vec (GoogleNews-vectors-negative300.bin).

The .bin is frequency-ordered, so only its first ~420 MB is needed:
  curl -L -r 0-419999999 -o head.bin \
    https://huggingface.co/NathaNn1111/word2vec-google-news-negative-300-bin/resolve/main/GoogleNews-vectors-negative300.bin
  python3 warmer/tools/build.py head.bin

Writes (all static, no build step for the site):
  warmer/data/v/NNN.bin   guessable words + 8-bit unit vectors, sharded by word hash (see shard() / game.js)
  warmer/data/t/dN.json   daily secret N: its 1,000 nearest words, similarity x10000 (word itself first)
  warmer/data/t/pN.json   practice secret N
  warmer/data/meta.json   counts + start date
Guessable words = word2vec ∩ Word Shake's SCOWL dictionary (lowercase, letters only).
"""
import json, os, random, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DICT = os.path.join(ROOT, "..", "wordshake", "words.txt")
SHARDS = 512
TOP = 1000
START = "2026-12-07"
N_DAILY, N_PRACTICE = 400, 300

STOP = set("""about above across after again against almost alone along already also although always among another
any anybody anyone anything anyway anywhere around away back became because become been before behind being below
beside besides between beyond both cannot could did does doing done down during each either else enough even ever
every everybody everyone everything everywhere except few from further gets give given gives going gone have having
hence here hers herself himself however indeed into itself just keep kept last least less like likely made make
makes many maybe might mine more most mostly much must myself near nearly neither never next nobody none nor not
nothing now nowhere often once only onto other others otherwise ought ours ourselves over perhaps quite rather
really same seem seemed seems shall should since some somebody someone something sometimes somewhat somewhere still
such than that their theirs them themselves then there therefore these they this those though through thus till
together toward towards under unless unlike until upon very want wants was were what whatever when whenever where
whereas wherever whether which while whoever whole whom whose why will with within without would yet your yours
yourself yourselves okay plus versus whilst amid amongst thereby whereby thing things lot lots took taken take
takes came come comes went goes says said tell told get got gotten let lets yeah""".split())
# Keep the daily word friendly: nothing grim, violent, sexual or political.
BLOCK = set("""suicide suicidal abortion kidnap abusive abuse murder rape rapist torture terror terrorist terrorism
genocide massacre slaughter killing killer corpse dead death die dying porn sexual sexy sex naked nude drug drugs
cocaine heroin overdose gun guns shooting shooter bomb bombing slave slavery nazi racist racism hate cancer disease
tumor victim victims hostage assault molest prostitute jihad militant execution lynch incest cult bitch damn hell
penis vagina breast condom fetus pregnant divorce funeral grief mourn widow orphan lesbian gay bisexual
transgender homosexual jewish muslim islamic christian catholic obesity herein thereof hereby""".split())

def shard(w):
    h = 2166136261
    for c in w.encode():
        h ^= c; h = (h * 16777619) & 0xFFFFFFFF
    return h % SHARDS

def load_bin(path):
    data = open(path, "rb").read()
    nl = data.index(b"\n"); _, d = map(int, data[:nl].split()); p = nl + 1
    words, rows = [], []
    while True:
        sp = data.find(b" ", p)
        if sp < 0 or sp + 1 + d * 4 > len(data): break
        words.append(data[p:sp].decode("utf-8", "replace").strip()); p = sp + 1
        rows.append(np.frombuffer(data, "<f4", d, p)); p += d * 4
    V = np.stack(rows).astype(np.float32)
    return words, V / np.linalg.norm(V, axis=1, keepdims=True)

def main(binpath):
    words, V = load_bin(binpath)
    rank = {}
    for i, w in enumerate(words): rank.setdefault(w, i)
    dic = {}
    for l in open(DICT):
        l = l.strip()
        if l and l[0] != "#": dic[l.lstrip("+-")] = l[0]
    vocab = sorted((w for w in rank if w.isalpha() and w.isascii() and w.islower() and w in dic), key=rank.get)
    X = V[[rank[w] for w in vocab]]
    print("guessable words:", len(vocab))

    # --- vectors, sharded
    q = np.round(X / np.abs(X).max(1, keepdims=True) * 127).astype(np.int8)
    vdir = os.path.join(ROOT, "data", "v"); os.makedirs(vdir, exist_ok=True)
    buckets = [[] for _ in range(SHARDS)]
    for i, w in enumerate(vocab): buckets[shard(w)].append(i)
    for s, ids in enumerate(buckets):
        head = " ".join(vocab[i] for i in ids).encode() + b"\n"
        open(os.path.join(vdir, f"{s:03d}.bin"), "wb").write(head + q[ids].tobytes())

    # --- secret words
    cands = []
    for w in vocab:
        i = rank[w]
        if not (dic[w] == "+" and 4 <= len(w) <= 9 and 300 <= i < 25000): continue
        if w in STOP or w in BLOCK or rank.get(w.capitalize(), 10**9) < i: continue
        if w.endswith("s") and (w[:-1] in dic or w[:-2] in dic or w[:-3] + "y" in dic): continue
        if w.endswith(("ed", "ing", "ly", "est")): continue
        cands.append(w)
    random.Random(20261207).shuffle(cands)
    secrets = cands[: N_DAILY + N_PRACTICE]
    print("candidates:", len(cands))

    tdir = os.path.join(ROOT, "data", "t"); os.makedirs(tdir, exist_ok=True)
    for k, w in enumerate(secrets):
        sims = X @ X[vocab.index(w)]
        order = np.argsort(-sims)[:TOP]           # order[0] is the secret itself
        out = {"w": w[::-1], "top": " ".join(vocab[i] for i in order),
               "s": [int(round(float(sims[i]) * 10000)) for i in order]}
        name = f"d{k}" if k < N_DAILY else f"p{k - N_DAILY}"
        json.dump(out, open(os.path.join(tdir, name + ".json"), "w"), separators=(",", ":"))
    json.dump({"start": START, "daily": N_DAILY, "practice": N_PRACTICE, "shards": SHARDS, "words": len(vocab)},
              open(os.path.join(ROOT, "data", "meta.json"), "w"))
    print("daily sample:", secrets[:40])

if __name__ == "__main__":
    main(sys.argv[1])
