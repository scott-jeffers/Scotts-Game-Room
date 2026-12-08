#!/usr/bin/env python3
"""Build Warmer's word data from Google's word2vec (GoogleNews-vectors-negative300.bin).

The .bin is frequency-ordered, so only its first ~420 MB is needed:
  curl -L -r 0-419999999 -o head.bin \
    https://huggingface.co/NathaNn1111/word2vec-google-news-negative-300-bin/resolve/main/GoogleNews-vectors-negative300.bin
  python3 warmer/tools/build.py head.bin

Writes (all static, no build step for the site):
  warmer/data/v/NNN.bin   guessable words + 8-bit unit vectors, sharded by word hash (see shard() / game.js)
  warmer/data/t/dN.json   daily secret N (eN = easy practice, pN = hard practice): its 1,000 nearest words + similarity x10000 (word itself first),
                          "q": similarity at fixed positions (to place any guess among all words),
                          "c": 1 per top word that is an everyday word (hints prefer these),
                          "t": part of speech (n/v/a, for clues), "h": human clues (category, kind, definition),
                          "f": other forms that also count as a win (plurals, -ing, -er…),
                          "bot": the Coach's solve, step by step (see bot_solve); "rival": the Rival's
  warmer/data/meta.json   counts + start date
Guessable words = word2vec ∩ Word Shake's SCOWL dictionary (lowercase, letters only).
Secret words also need WordNet (pip install nltk; NLTK_DATA=<dir holding corpora/wordnet>).
"""
import json, os, random, re, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DICT = os.path.join(ROOT, "..", "wordshake", "words.txt")
SHARDS = 512
TOP = 1000
START = "2026-12-07"
FIXED = ["session", "mouse"]   # daily secrets already played (d0 = 2026-12-07, d1 = 2026-12-08); never change these
BOT_MAX = 70          # skip secrets the computer needs more than this many guesses for (too odd for a daily)
RIVAL = {"fuzz": 20, "cold": 0.5}   # the beatable Rival: picks among its top 20 ideas, uses cold clues less
CONCRETE = {"noun.artifact", "noun.food", "noun.animal", "noun.plant", "noun.body", "noun.object",
            "noun.substance", "noun.location", "noun.person"}
N_DAILY, N_EASY, N_HARD = 400, 250, 300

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
transgender homosexual jewish muslim islamic christian catholic obesity herein thereof hereby mistress gunfire
mortality cemetery militia tragedy wreck vicious corpse casualty casualties wounded injury disaster crash""".split())

# --- The computer player ("Watch the computer solve it") ---------------------------------
# Plays like a careful human, seeing only the scores of its own guesses:
#  1. probe very different everyday topics until something is warm,
#  2. guess the word that best fits its warmest few guesses (weighted toward the best),
#  3. steer away from words that sit close to its cold guesses,
#  4. don't waste guesses on other forms of a word already tried (car → cars) until it's very hot.
PROBES = "person time water money food animal house music war science feeling sport color body car tree computer weather school city".split()
# New topics to try when it has been stuck far from the secret for a while.
PROBES2 = "problem plan family light power game business health travel nature art fire language energy price idea law change".split()
SUFFIXES = ("ization", "ation", "ments", "ment", "ness", "ings", "ing", "ers", "ies", "ied", "ed", "es", "er", "ly", "s", "e", "y")

def stem(w):
    for suf in SUFFIXES:
        if len(w) - len(suf) >= 3 and w.endswith(suf): return w[: -len(suf)]
    return w

def bot_solve(secret, vocab, X, botids, k=3, temp=4.0, cold=1.0, warm=5000, minp=5, maxg=300, stuck=8, far=2000, fuzz=0, seed=0):
    """Returns steps [word, sim x10000, reason, ref1, ref2, skipped, coldword].
    reason: p probe / r re-probe (stuck) / n near ref1 / b blend ref1+ref2.
    It sees what a player sees: each guess's score and its position among all words.
    fuzz > 0 makes it play more like a person (the Rival): instead of the model's single best next
    word it picks at random among its top `fuzz` ideas, since people don't know the model's exact neighbours."""
    rng = random.Random(f"{seed}:{secret}")
    idx = {w: i for i, w in enumerate(vocab)}
    t = X[idx[secret]]; XB = X[botids]; stems_b = [stem(vocab[i]) for i in botids]
    allsims = np.sort(X @ t)[::-1]
    pos = lambda sim: int(np.searchsorted(-allsims, -sim))   # 0 = the secret; < 1000 = top 1000
    g, seen, stems = [], set(), set()  # g: (vocab idx, sim)
    steps = []
    def add(i, reason, r1="", r2="", sk="", cw=""):
        sim = float(X[i] @ t); g.append((i, sim)); seen.add(i); stems.add(stem(vocab[i]))
        steps.append([vocab[i], int(round(sim * 10000)), reason, r1, r2, sk, cw])
        return vocab[i] == secret
    for w in PROBES:
        if add(idx[w], "p"): return steps
        if len(g) >= minp and pos(max(s for _, s in g)) < warm: break   # found a lead: best probe is near-ish
    extra = iter(PROBES2); since = 0
    while len(g) < maxg:
        since += 1
        # Stuck: many follow-ups and still nowhere near the top 1,000 → try a fresh topic.
        if since > stuck and pos(max(s for _, s in g)) > far:
            w2 = next((w for w in extra if w in idx and idx[w] not in seen), None)
            if w2:
                since = stuck - 3
                if add(idx[w2], "r"): return steps
                continue
        srt = sorted(g, key=lambda x: -x[1]); top = srt[:k]
        s = np.array([x[1] for x in top]); wts = np.exp((s - s.max()) * 100 / temp); wts /= wts.sum()
        q = sum(wi * X[x[0]] for wi, x in zip(wts, top))
        raw = XB @ q; sc = raw.copy()
        colds = [x[0] for x in srt[len(srt) // 2:]] if len(srt) >= 6 else []
        if colds:
            near_cold = XB @ X[colds].T
            sc = raw - cold * near_cold.max(1)
        hot = pos(s.max()) < 1000
        def ok(j):
            i = botids[j]
            return i not in seen and (hot or stems_b[j] not in stems)
        if fuzz:
            ideas = [j for j in np.argsort(-sc)[: fuzz * 4] if ok(j)][:fuzz]
            pick = rng.choice(ideas) if ideas else next(j for j in np.argsort(-sc) if ok(j))
        else:
            pick = next(j for j in np.argsort(-sc) if ok(j))
        naive = next(j for j in np.argsort(-raw) if ok(j))
        sk = cw = ""
        if colds and naive != pick:   # it passed over the obvious word because it sits near a cold guess
            c = int(np.argmax(near_cold[naive])); csim = float(X[colds[c]] @ t)
            if near_cold[naive, c] >= 0.4 and csim < s.max() * 0.6:   # only note clear cases
                sk = vocab[botids[naive]]; cw = vocab[colds[c]]
        r1 = vocab[top[0][0]]
        if wts[0] > 0.7: done = add(botids[pick], "n", r1, "", sk, cw)
        else: done = add(botids[pick], "b", r1, vocab[top[1][0]], sk, cw)
        if done: return steps
    raise RuntimeError(f"bot failed on {secret}")

# Words the computer player and the hints never use (they come from news text, which is grim).
GRIM = BLOCK | set("""stab stabs stabbing stabbed corpses bodies murdered murders murderer killed kills kill killing killings
killers shot shots shooting shootings gunman gunmen raped beheaded bombs bomber bombers bombings suicides homicide
homicides slain deaths dying wounds wounded strangled molested assaulted dismembered decapitated gruesome bloody
blood mutilated victim's""".split())

# --- Human clues (WordNet): broad category, what kind of thing it is, and its definition ---------
CATEGORY = {
    "noun.artifact": "a thing people make", "noun.food": "food or drink", "noun.animal": "an animal",
    "noun.plant": "a plant", "noun.body": "part of the body", "noun.object": "a natural thing",
    "noun.substance": "a material or substance", "noun.location": "a place", "noun.person": "a kind of person",
    "noun.act": "an action or activity", "noun.attribute": "a quality", "noun.cognition": "an idea or kind of knowledge",
    "noun.communication": "something said, written or shown", "noun.event": "an event", "noun.feeling": "a feeling",
    "noun.group": "a group", "noun.state": "a state or condition", "noun.time": "a time or period",
    "noun.quantity": "an amount or measure", "noun.process": "a process", "noun.possession": "money or property",
    "noun.relation": "a relationship", "noun.shape": "a shape", "noun.phenomenon": "something that happens",
    "noun.motive": "a reason or goal", "noun.Tops": "a basic concept",
    "verb.motion": "an action involving movement", "verb.communication": "an action about communicating",
    "verb.change": "an action that changes something", "verb.cognition": "an action about thinking",
    "verb.social": "something people do together", "verb.possession": "an action about having or giving",
    "verb.creation": "an action that makes something", "verb.consumption": "an action about using or eating",
    "verb.competition": "an action about competing or fighting", "verb.contact": "an action involving touch",
    "verb.perception": "an action about sensing", "verb.emotion": "an action about feelings",
    "verb.body": "an action of the body", "verb.stative": "a state of being", "verb.weather": "about the weather",
    "adj.all": "a describing word (adjective)", "adj.pert": "a describing word (adjective)", "adj.ppl": "a describing word (adjective)",
}
VAGUE = set("""entity physical_entity abstraction object whole artifact instrumentality causal_agent organism matter thing
unit part group act attribute state event psychological_feature relation measure being living_thing person people
content communication activity cognition location region area way""".split())

def best_synset(w, pos):
    from nltk.corpus import wordnet as wn
    syns = [x for x in wn.synsets(w) if {"s": "a"}.get(x.pos(), x.pos()) == pos] or wn.synsets(w)
    if not syns: return None
    return max(syns, key=lambda x: (sum(l.count() for l in x.lemmas() if l.name() == w), -syns.index(x)))

def human_clues(w, pos):
    """→ {"cat": broad category, "kind": "a kind of case" / "a way to move" / "the opposite of weak", "def": definition with the word blanked}."""
    s = best_synset(w, pos)
    if not s: return {}
    out = {"cat": CATEGORY.get(s.lexname(), {"n": "a thing", "v": "an action (verb)", "a": "a describing word (adjective)"}.get(pos, ""))}
    fam = lambda x: x.startswith(w[:max(4, len(w) - 2)]) or w.startswith(x[:max(4, len(x) - 2)])
    if re.search(r"\b" + re.escape(w), out["cat"]):   # "body" → "part of the body" would give it away
        out["cat"] = {"n": "a thing", "v": "an action (verb)", "a": "a describing word (adjective)"}.get(pos, "a word")
    if s.pos() == "n" or s.pos() == "v":
        chain = s.hypernyms() + [h2 for h in s.hypernyms() for h2 in h.hypernyms()]
        for h in chain:
            name = h.lemma_names()[0]
            if name.lower() in VAGUE or fam(name.lower()) or re.search(r"\b" + re.escape(w), name.lower().replace("_", " ")): continue
            name = name.replace("_", " ")
            out["kind"] = f"a kind of {name}" if s.pos() == "n" else f"a way to {name}"
            break
    else:
        ants = [a.name() for l in s.lemmas() for a in l.antonyms()]
        sims = [x.lemma_names()[0] for x in s.similar_tos()]
        if ants: out["kind"] = f"the opposite of {ants[0].replace('_', ' ')}"
        elif sims: out["kind"] = f"similar to {sims[0].replace('_', ' ')}"
    d = s.definition()
    d = re.sub(r"^\([^)]*\)\s*", "", d)                       # drop "(computer science) "
    d = re.sub(r"\b\w+\b", lambda m: "___" if m.group(0).lower() == w or (len(m.group(0)) >= 4 and fam(m.group(0).lower())) else m.group(0), d)
    out["def"] = d[:1].upper() + d[1:]
    return out

_IRREG = None
def _irregular():
    """base word -> its irregular forms, from WordNet's exception lists (mouse: mice, foot: feet, run: ran)."""
    global _IRREG
    if _IRREG is None:
        from nltk.corpus import wordnet as wn
        wn.ensure_loaded()
        _IRREG = {}
        for p in ("n", "v"):
            for form, bases in wn._exception_map[p].items():
                for b in bases: _IRREG.setdefault(b, set()).add(form)
    return _IRREG

def forms_of(w, index):
    """Guessable words that are just another form of w and count as finding it: plurals and irregular forms
    (mice, feet), -s/-es/-ies, -ed/-d/-ied, -ing (dropped e, doubled consonant), and -er/-ers only when the
    dictionary ties the -er word back to w (teacher, player; never caper for cap). Follows English spelling
    (cap: caps, capped, capping; never capes or caped, which belong to cape), and rejects a word that is
    really another dictionary word (news is not a form of new)."""
    from nltk.corpus import wordnet as wn
    V = "aeiou"
    syllables = len(re.findall(r"[aeiouy]+", w))
    cvc = len(w) >= 3 and w[-1] not in V + "wxy" and w[-2] in V and w[-3] not in V
    short = cvc and syllables == 1          # hat, cap, tip: double the last letter (hatting, capped), never hating
    plain = {w + "s"} | (set() if short else {w + "ing", w + "ings"})
    if w.endswith(("s", "x", "z", "ch", "sh", "o")): plain.add(w + "es")
    if w.endswith("e"): plain |= {w + "d", w[:-1] + "ing", w[:-1] + "ings"}
    elif not short: plain.add(w + "ed")
    if w.endswith("y") and w[-2:-1] not in V: plain |= {w[:-1] + "ies", w[:-1] + "ied"}
    agent = {w + "er", w + "ers"} if not w.endswith("e") else {w + "r", w + "rs"}
    if short:
        plain |= {w + w[-1] + "ing", w + w[-1] + "ed"}; agent = {w + w[-1] + "er", w + w[-1] + "ers"}
    if w.endswith("y") and w[-2:-1] not in V: agent |= {w[:-1] + "ier", w[:-1] + "iers"}
    irregular = _irregular().get(w, set())
    def belongs(x):
        """x is unknown to the dictionary, or one of its possible base words is w."""
        known = [b for p in "nva" for b in wn._morphy(x, p)]
        return not known or w in known
    out = {x for x in irregular if x in index}
    out |= {x for x in plain if x in index and x != w and belongs(x)}
    stem = w[:-1] if w.endswith("e") else w
    pat = re.compile(r"\b" + re.escape(stem) + r"(s|es|ed|d|ing|e)?\b")
    for x in agent:
        if x not in index: continue
        one = x[:-1] if x.endswith("s") else x
        if w in wn._morphy(one, "a"): out.add(x); continue                  # comparative: cooler for cool
        syn = best_synset(one, "n")
        if syn and pat.search(syn.definition()): out.add(x)                  # teacher: "…whose occupation is teaching"
    return sorted(out)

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

def load_vocab(binpath):
    """Everything the builders share: vocab (guessable words), X (unit vectors), rank, dic, bot vocabulary…"""
    words, V = load_bin(binpath)
    rank = {}
    for i, w in enumerate(words): rank.setdefault(w, i)
    dic = {}
    for l in open(DICT):
        l = l.strip()
        if l and l[0] != "#": dic[l.lstrip("+-")] = l[0]
    vocab = sorted((w for w in rank if w.isalpha() and w.isascii() and w.islower() and w in dic), key=rank.get)
    X = V[[rank[w] for w in vocab]]
    botids = np.array([i for i, w in enumerate(vocab) if dic[w] == "+" and rank[w] < 30000 and len(w) >= 3 and w not in GRIM])
    common = np.zeros(len(vocab), bool); common[botids] = True
    for i, w in enumerate(vocab):
        if len(w) < 4 or w in STOP: common[i] = False
    marks = sorted(set(int(round(x)) for x in np.geomspace(1000, len(vocab) - 2, 40)))   # log-spaced positions
    return {"vocab": vocab, "X": X, "rank": rank, "dic": dic, "botids": botids, "common": common, "marks": marks,
            "index": {w: i for i, w in enumerate(vocab)}}

def primary(w):
    """Most common sense of w: (part of speech n/v/a, WordNet lexical file)."""
    from nltk.corpus import wordnet as wn
    from collections import Counter
    c = Counter()
    for syn in wn.synsets(w):
        if syn.pos() == "r": continue
        for l in syn.lemmas():
            if l.name() == w: c[({"s": "a"}.get(syn.pos(), syn.pos()), syn.lexname())] += l.count() + 0.1
    return c.most_common(1)[0][0] if c else (None, None)

def base_form(w):
    """Not an inflected verb ("tore", "chosen"), comparative ("lighter") or other non-base form."""
    from nltk.corpus import wordnet as wn
    if not any(wn.morphy(w, p) == w for p in "nva"): return False
    if wn.morphy(w, "v") not in (None, w): return False
    if wn.morphy(w, "a") not in (None, w): return False
    return True

def nounish(x):
    """x has at least as many noun meanings as verb or adjective meanings (handles plurals and verb forms)."""
    from nltk.corpus import wordnet as wn
    n = len(wn.synsets(x, "n"))
    return n > 0 and n >= len(wn.synsets(x, "v")) and n >= len(wn.synsets(x, "a")) + len(wn.synsets(x, "s"))

def sense_ok(w, ctx, k=12, need=0.3):
    """For a noun secret: the word model must also see a noun (enough of its nearest words are nouns).
    Catches words like "rose", which the model only knows as "prices rose" while the clues say "a plant".
    Known bad words score <= 0.08 here, good ones >= 0.5."""
    if primary(w)[0] != "n": return True
    X, vocab = ctx["X"], ctx["vocab"]
    near = [vocab[i] for i in np.argsort(-(X @ X[ctx["index"][w]]))[1:k + 1]]
    return sum(1 for x in near if nounish(x)) / k >= need

def pools(ctx):
    """Candidate secrets, shuffled: easy (concrete everyday nouns, for the daily word) and hard (any familiar word)."""
    from nltk.corpus import wordnet as wn
    rank, dic = ctx["rank"], ctx["dic"]
    def familiar(w):
        c = sum(l.count() for syn in wn.synsets(w) if syn.pos() != "r" for l in syn.lemmas() if l.name() == w)
        return c >= 2 or rank[w] < 6000
    def plain(w, lo, hi, minlen):
        i = rank[w]
        if not (dic[w] == "+" and minlen <= len(w) <= 9 and lo <= i < hi): return False
        if w in STOP or w in GRIM or w in FIXED or rank.get(w.capitalize(), 10**9) < i: return False
        if w.endswith(("ed", "ing", "ly", "est")): return False
        if w.endswith("s") and (w[:-1] in dic or w[:-2] in dic or w[:-3] + "y" in dic): return False   # plurals
        return base_form(w)
    easy = [w for w in ctx["vocab"] if plain(w, 200, 12000, 3) and wn.morphy(w, "n") == w
            and primary(w)[0] == "n" and primary(w)[1] in CONCRETE]
    hard = [w for w in ctx["vocab"] if plain(w, 200, 15000, 4) and familiar(w)]
    random.Random(20261207).shuffle(easy); random.Random(20261208).shuffle(hard)
    return easy, hard

def make_puzzle(w, ctx, check=True):
    """One secret's data file contents, or None if it fails the checks (sense, computer solvable in <= BOT_MAX)."""
    if check and not sense_ok(w, ctx): return None
    vocab, X = ctx["vocab"], ctx["X"]
    try:
        coach = bot_solve(w, vocab, X, ctx["botids"])
        rival = bot_solve(w, vocab, X, ctx["botids"], **RIVAL)
    except RuntimeError: return None
    if check and len(coach) > BOT_MAX: return None
    sims = X @ X[ctx["index"][w]]
    order = np.argsort(-sims); srt = sims[order]
    pos = primary(w)[0] or "n"
    return {"w": w[::-1], "t": pos, "h": human_clues(w, pos),
            "top": " ".join(vocab[i] for i in order[:TOP]),
            "s": [int(round(float(x) * 10000)) for x in srt[:TOP]],
            # similarity at fixed positions, so the game can place any guess: "#2,300 of 54,182"
            "q": [[m, int(round(float(srt[m]) * 10000))] for m in ctx["marks"]] + [[len(vocab) - 1, int(round(float(srt[-1]) * 10000))]],
            "c": "".join("1" if ctx["common"][i] else "0" for i in order[:TOP]),   # everyday words (hints, clues)
            "f": forms_of(w, ctx["index"]),   # other forms of the word that also count as finding it
            "bot": coach, "rival": rival}

def main(binpath):
    """Full rebuild. NOTE: this re-deals every future daily word; days already played are pinned in FIXED."""
    ctx = load_vocab(binpath)
    vocab, X = ctx["vocab"], ctx["X"]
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
    easy, hard = pools(ctx)
    print("candidates: easy %d, hard %d" % (len(easy), len(hard)))
    tdir = os.path.join(ROOT, "data", "t"); os.makedirs(tdir, exist_ok=True)
    for f in os.listdir(tdir): os.remove(os.path.join(tdir, f))
    used = set(); stats = {"coach": [], "rival": []}

    def make(pool, n, prefix, fixed=()):
        out_words = []
        for w in list(fixed) + pool:
            if len(out_words) == n: break
            if w in used: continue
            out = make_puzzle(w, ctx, check=w not in fixed)
            if not out: continue
            json.dump(out, open(os.path.join(tdir, f"{prefix}{len(out_words)}.json"), "w"), separators=(",", ":"))
            used.add(w); out_words.append(w)
            stats["coach"].append(len(out["bot"])); stats["rival"].append(len(out["rival"]))
        return out_words

    daily = make(easy, N_DAILY, "d", FIXED)
    peasy = make(easy, N_EASY, "e")
    phard = make(hard, N_HARD, "p")
    json.dump({"start": START, "daily": len(daily), "easy": len(peasy), "practice": len(phard),
               "shards": SHARDS, "words": len(vocab)}, open(os.path.join(ROOT, "data", "meta.json"), "w"))
    print("daily %d, easy %d, hard %d" % (len(daily), len(peasy), len(phard)))
    print("daily sample:", daily[:30])
    print("hard sample:", phard[:20])
    for k, L in stats.items(): print("%s guesses: median %d, mean %.1f, max %d" % (k, np.median(L), np.mean(L), max(L)))

if __name__ == "__main__":
    main(sys.argv[1])
