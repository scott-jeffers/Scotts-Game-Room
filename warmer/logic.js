// Pure Warmer rules. No Firebase, no DOM — fetch is passed in so tests can run in Node.
//
// A Semantle-style word game. There's a secret word. Guess any word and you're told how
// close its MEANING is (word2vec similarity, x100) and its POSITION among all words by
// closeness to the secret: #1 is the nearest word, #1,000 the edge of the "top 1,000".
// Exact inside the top 1,000; interpolated outside it from per-secret marks ("q").
// Internally g.rank keeps Semantle's scale (1000 = secret, 999 = nearest, 0 = outside).
// Data is built by tools/build.py.

export const SHARDS = 512;
export const DIM = 300;
export const TOP = 1000;   // exact list per secret
export const HOT = 2000;   // the "hot zone": guesses closer than this get a 🔥 bar

/** FNV-1a hash of the word → vector shard number. Must match shard() in tools/build.py. */
export function shardOf(w) {
  let h = 2166136261;
  for (const c of new TextEncoder().encode(w)) { h ^= c; h = Math.imul(h, 16777619) >>> 0; }
  return h % SHARDS;
}

/** Guess text → lookup form, or "" if it can't be a word. */
export function clean(s) {
  return String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").trim().replace(/[^a-z]/g, "");
}

/** Parse a shard file: "w1 w2 w3\n" then n×300 int8. */
export function parseShard(buf) {
  const bytes = new Uint8Array(buf);
  const nl = bytes.indexOf(10);
  const words = new TextDecoder().decode(bytes.subarray(0, nl)).split(" ");
  const vecs = new Int8Array(buf, nl + 1, words.length * DIM);
  const map = new Map();
  words.forEach((w, i) => map.set(w, vecs.subarray(i * DIM, (i + 1) * DIM)));
  return map;
}

export function cosine(a, b) {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < DIM; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return d / Math.sqrt(na * nb);
}

/** Puzzle file → { word, top, sims (x100), index: Map(word → position), q: [[position, sim]], total, bot }. */
export function parsePuzzle(j) {
  const top = j.top.split(" ");
  const index = new Map(top.map((w, i) => [w, i]));
  const q = (j.q || []).map(([m, s]) => [m, s / 100]);
  const human = j.h || null;
  const word = [...j.w].reverse().join("");
  // Other forms of the secret (plurals, -ing, -er, mice for mouse) count as finding it.
  const forms = new Set(j.f || []);
  const cut = (steps) => { const i = (steps || []).findIndex(([x]) => x === word || forms.has(x)); return i < 0 ? steps || [] : steps.slice(0, i + 1); };
  return {
    word, forms, top, sims: j.s.map((x) => x / 100), index, q,
    total: q.length ? q[q.length - 1][0] + 1 : 0, bot: cut(j.bot), rival: cut(j.rival), type: j.t || "",
    common: j.c ? [...j.c].map((x) => x === "1") : top.map(() => true), human,
  };
}

/**
 * Score a guess. `vec` is the guess's vector (or null if unknown), `target` the secret's vector.
 * Returns { word, sim (x100, 2 dp), rank (1..1000 or 0), found } or null if not a known word.
 */
export function score(p, word, vec, target) {
  if (p.forms?.has(word)) return { word, sim: 100, rank: TOP, found: true, form: true };
  const i = p.index.get(word);
  if (i !== undefined) return { word, sim: p.sims[i], rank: TOP - i, found: i === 0 };
  if (!vec) return null;
  let sim = Math.round(cosine(vec, target) * 10000) / 100;
  // 8-bit vectors are ~0.002 off; never let an outsider look closer than the 1000th word.
  const floor = p.sims[TOP - 1];
  if (sim >= floor) sim = Math.round((floor - 0.01) * 100) / 100;
  return { word, sim, rank: 0, found: false };
}

/** Position among all words by closeness to the secret: 0 = the secret, 1 = nearest word. null if unknown. */
export function posOf(p, g) {
  if (g.rank) return TOP - g.rank;
  const q = p.q;
  if (!q.length) return null;
  const sim = g.sim;
  if (sim >= q[0][1]) return q[0][0];
  for (let j = 0; j + 1 < q.length; j++) {
    const [m0, s0] = q[j], [m1, s1] = q[j + 1];
    if (sim > s1) return Math.round(m0 + ((s0 - sim) / (s0 - s1)) * (m1 - m0));
  }
  return q[q.length - 1][0];
}

/** Is this guess in the hot zone (top 2,000)? */
export function isHot(p, g) {
  const pos = posOf(p, g);
  return g.found || (pos === null ? g.rank > 0 : pos < HOT);
}

/** "#1,234" / "#12k". */
export function fmtPos(n) {
  return n < 10000 ? `#${n.toLocaleString("en-US")}` : `#${Math.round(n / 1000)}k`;
}

/** How warm a guess is: { e: emoji, t: label } by position (falls back to similarity for old data). */
export function warmth(p, g) {
  if (g.found) return { e: "🎯", t: "Got it" };
  const pos = posOf(p, g);
  if (pos === null) { const f = p.sims[TOP - 1]; return g.sim >= f * 0.8 ? { e: "😐", t: "Tepid" } : g.sim >= f * 0.5 ? { e: "🌬️", t: "Cool" } : { e: "🥶", t: "Cold" }; }
  if (pos <= 10) return { e: "🔥", t: "On fire" };
  if (pos <= 100) return { e: "🥵", t: "Hot" };
  if (pos <= 500) return { e: "😎", t: "Warm" };
  if (pos < HOT) return { e: "🙂", t: "Warmish" };
  if (pos < 5000) return { e: "😐", t: "Tepid" };
  if (pos < 12000) return { e: "🌬️", t: "Cool" };
  if (pos < 25000) return { e: "🥶", t: "Cold" };
  return { e: "🧊", t: "Freezing" };
}

/** Are a and b forms of the same word? (vocal/vocals, pump/pumping, decide/decision) */
export function sameFamily(a, b) {
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  const k = Math.max(4, s.length - 2);
  return s.length >= 4 && l.startsWith(s.slice(0, k)) && l.length - s.length <= 5;
}

/**
 * Hint: a word closer than your best guess. Not in the top 1,000 yet → a word around #800 (just
 * inside it). In it → halfway between your best and the secret. Never the secret, a form of the
 * secret (unless nothing else is left), or a word already guessed.
 */
export function hintWord(p, guessed) {
  if (!p.common) p.common = p.top.map(() => true);
  const seen = new Set(guessed.map((g) => g.word));
  let best = TOP;
  for (const g of guessed) if (g.rank) best = Math.min(best, TOP - g.rank);
  const at = best >= TOP ? 800 : Math.max(1, Math.floor(best / 2));
  const order = [];
  for (let i = at; i < TOP; i++) order.push(i);
  for (let i = at - 1; i >= 1; i--) order.push(i);
  const free = order.filter((i) => !seen.has(p.top[i]));
  const ok = (i) => !sameFamily(p.top[i], p.word);
  // Prefer an everyday word, as long as it's not much further away than the target spot.
  const i = free.find((i) => ok(i) && p.common[i] && (best >= TOP ? i < TOP : i <= Math.max(at * 1.5, at + 3)))
    ?? free.find(ok) ?? free[0];
  return i === undefined ? null : p.top[i];
}

/**
 * A coaching tip for where the player is right now ("" if none). Text uses **word** for bold.
 */
export function tip(p, guesses, hints = 0, freeClues = true) {
  const c = clues(p, freeClues ? guesses.length : 0, hints);
  if (c.justUnlocked) return `🔓 New clue: the secret word ${c.justUnlocked.say}`;
  if (!guesses.length) return "";
  const best = guesses.reduce((b, g) => (g.sim > b.sim ? g : b));
  const pos = posOf(p, best) ?? (best.rank ? TOP - best.rank : TOP * 5);
  const n = guesses.length;
  if (best.found) return "";
  if (pos <= 10) return `So close! **${best.word}** is one of the very nearest words. Think of things that go with it, or its opposite.`;
  if (pos < HOT) return `**${best.word}** is in the hot zone. Every guess now should aim to beat ${fmtPos(pos)}: words close in meaning to your best ones.`;
  if (n < 3) return `Try a few very different words first: an object, a feeling, an action, a place. Then see which is warmest.`;
  if (pos > 5000) return `Everything's still far away (best ${fmtPos(pos)}). Small score differences mean little down here, so try a totally different topic.`;
  return `**${best.word}** is your best lead (${fmtPos(pos)}). Try words related to it, and drop directions that came back cold.`;
}

/** Free clues that unlock as you guess (same for everyone, so the leaderboard stays fair). */
/**
 * Free clues unlock as you guess, like 20 Questions (the same for everyone, so the leaderboard stays fair):
 * a broad category at 2 guesses ("a thing people make"), the kind of thing at 5 ("a kind of case"),
 * the length at 8, the first letter at 11, the dictionary definition at 15, then one more letter every
 * 3 guesses, stopping one letter short of the whole word. Each Hint reveals the next clue early.
 * Category, kind and definition come from WordNet (tools/build.py human_clues), not the word model.
 */
export const CLUE_AT = [2, 5, 8, 11, 15];
export const LETTER_EVERY = 3;

/** Related word from the word model's list (kept for old data files without WordNet clues). */
export function clueWord(p) {
  for (let i = 300; i < TOP; i++) if (p.common?.[i] !== false && !sameFamily(p.top[i], p.word)) return p.top[i];
  return p.top[300];
}

/** The whole clue ladder for a secret, in order. */
export function clueList(p) {
  const W = p.word.toUpperCase();
  const h = p.human || {};
  const type = { n: "noun", v: "verb", a: "adjective" }[p.type] || "";
  const list = [];
  const at = (i) => CLUE_AT[i];
  list.push({ kind: "cat", label: "category", value: h.cat || type || "a word", say: `is **${h.cat || type}**` });
  if (h.kind) list.push({ kind: "kind", label: "what kind", value: h.kind, say: `is **${h.kind}**` });
  list.push({ kind: "length", label: "length", value: `${W.length} letters`, say: `has **${W.length} letters**` });
  list.push({ kind: "letter", label: "first letter", value: W[0], say: `starts with **${W[0]}**` });
  list.push(h.def
    ? { kind: "def", label: "definition", value: h.def, say: `means: “${h.def}”` }
    : { kind: "related", label: "related word", value: clueWord(p), say: `is related to **${clueWord(p)}**` });
  list.forEach((c, i) => { c.at = at(i); });
  for (let k = 2; k < W.length; k++) {
    const ord = ["", "", "2nd", "3rd"][k] || `${k}th`;
    list.push({ kind: "letter", label: `${ord} letter`, value: W[k - 1], at: list[list.length - 1].at + LETTER_EVERY, say: `starts with **${W.slice(0, k)}**` });
  }
  return list;
}

/**
 * Clues after n guesses and h hints: the first (scheduled + h) clues are open.
 * → { list, open (count), letters, cat, kindText, length (0 if hidden), def, related, next: { at, label, inGuesses } | null,
 *     justUnlocked (the clue that just opened on guess n, if any) }
 */
export function clues(p, n, h = 0) {
  const list = clueList(p);
  const due = list.filter((c) => c.at <= n).length;
  const open = Math.min(list.length, due + h);
  list.forEach((c, i) => { c.open = i < open; });
  const got = (k) => list.find((c) => c.open && c.kind === k);
  const nextNatural = list[open - h] && open < list.length ? list[open - h] : null;   // hints shift the schedule
  const nextClue = open < list.length ? list[open] : null;
  return {
    list, open, letters: list.filter((c) => c.open && c.kind === "letter").length,
    cat: got("cat")?.value || "", kindText: got("kind")?.value || "",
    length: got("length") ? p.word.length : 0,
    def: got("def")?.value || "", related: got("related")?.value || "",
    next: nextClue && nextNatural ? { at: nextNatural.at, label: nextClue.label, inGuesses: nextNatural.at - n } : null,
    justUnlocked: open > Math.min(list.length, list.filter((c) => c.at <= n - 1).length + h) ? list[open - 1] : null,
  };
}

/** Day number (0-based) since the first Warmer, from two YYYY-MM-DD dates. */
export function dayNumber(start, date) {
  return Math.round((Date.parse(date + "T12:00:00Z") - Date.parse(start + "T12:00:00Z")) / 864e5);
}

/** Sort guesses closest first. */
export const byCloseness = (a, b) => b.sim - a.sim;

/** Small loader with caching. fetchBuf(url) → ArrayBuffer, fetchJSON(url) → object. */
export function makeLoader(base, fetchBuf, fetchJSON) {
  const shards = new Map();
  const loadShard = (n) => {
    if (!shards.has(n)) shards.set(n, fetchBuf(`${base}v/${String(n).padStart(3, "0")}.bin`).then(parseShard)
      .catch((e) => { shards.delete(n); throw e; }));
    return shards.get(n);
  };
  return {
    meta: () => fetchJSON(`${base}meta.json`),
    puzzle: async (name) => parsePuzzle(await fetchJSON(`${base}t/${name}.json`)),
    vector: async (w) => (await loadShard(shardOf(w))).get(w) || null,
  };
}

/**
 * The computer's solve (built by tools/build.py) as a story: one entry per guess with what it was
 * thinking before ("think") and what it learned after ("result"). Text uses **word** for bold.
 * kind: p opening probe · r fresh topic when stuck · n near its best · b fits its two best.
 * Returns [] for older data files without a solve.
 */
export function botStory(p, which = "bot") {
  const steps = p[which] || [];
  const out = [];
  const byWord = new Map();
  let best = null, hot = false, lastKey = "";
  const fx = (n) => Number(n).toFixed(2);
  const at = (g) => { const pos = posOf(p, g); return pos === null ? fx(g.sim) : `${fx(g.sim)}, ${fmtPos(pos)}`; };
  steps.forEach(([w, s, r, r1, r2, sk, cw], i) => {
    const sim = s / 100;
    const ix = p.index.get(w);
    const found = ix === 0 || !!p.forms?.has(w);
    const g = { word: w, sim: found ? 100 : sim, rank: found ? TOP : ix === undefined ? 0 : TOP - ix, found, n: i + 1 };
    let think, family = false;
    if (r === "p") {
      think = i === 0
        ? `I know nothing yet, so I'll start wide with very different everyday topics. Whichever scores best tells me where to head. First: **${w}**.`
        : [`A totally different topic: **${w}**.`, `Another wide shot: **${w}**.`, `Still exploring. Try **${w}**.`][i % 3];
    } else if (r === "r") {
      think = `I've been circling **${best.word}** (${at(best)}) for a while and I'm still far away. Time to try a fresh topic: **${w}**.`;
    } else {
      const key = r + r1 + r2;
      const b1 = byWord.get(r1), b2 = byWord.get(r2);
      family = Boolean((b1?.rank && sameFamily(w, r1)) || (b2?.rank && sameFamily(w, r2)));
      if (out.length && out[out.length - 1].kind === "p") {
        think = `**${r1}** scored best of my opening guesses (${at(b1)}). I'll follow it: what means something close to **${r1}**? Try **${w}**.`;
      } else if (family) {
        think = `**${r1}** is very close. Try a word right next to it: **${w}**.`;
      } else if (r === "n") {
        think = key === lastKey ? `**${r1}** is still my best. Another word near it: **${w}**.`
          : `New best is **${r1}** (${at(b1)}). Look around that word: **${w}**.`;
      } else {
        think = key === lastKey ? `Still hunting for a word that fits both **${r1}** and **${r2}**: **${w}**.`
          : `My two best are **${r1}** (${at(b1)}) and **${r2}** (${at(b2)}). What fits both? **${w}**.`;
      }
      if (sk) think += ` (I'd usually try **${sk}**, but it's a lot like **${cw}**, which scored low, so I'll skip that direction.)`;
      lastKey = key;
    }
    const pos = posOf(p, g);
    let result;
    if (g.found) result = w === p.word ? `🎯 Got it! The word is **${w}**.` : `🎯 Got it! **${w}** counts: the word is **${p.word}**.`;
    else if (isHot(p, g) && !hot) result = `🔥 Into the hot zone at ${fmtPos(pos)}! Now every step closer counts.`;
    else if (!best) result = `First clue: ${at(g)}. On its own that means little. I need something to compare it with.`;
    else if (r === "p" || r === "r") result = sim > best.sim ? `⬆️ Warmest topic so far (${pos === null ? fx(sim) : fmtPos(pos)}).` : `Not this topic either. **${best.word}** is still warmer.`;
    else if (sim > best.sim) result = `⬆️ Warmer! New best${pos === null ? "" : `: ${fmtPos(posOf(p, best))} → ${fmtPos(pos)}`}.`;
    else if (sim > best.sim - 5) result = `↔️ About as warm as my best. A clue, but not a step forward.`;
    else result = `⬇️ Colder. That's a clue too: steer away from words like **${w}**.`;
    if (isHot(p, g)) hot = true;
    if (!best || sim > best.sim) best = g;
    byWord.set(w, g);
    out.push({ g, kind: r, think, result, family, skipped: sk ? { word: sk, cold: cw } : null });
  });
  return out;
}
