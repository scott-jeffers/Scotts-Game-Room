// Pure Warmer rules. No Firebase, no DOM — fetch is passed in so tests can run in Node.
//
// A Semantle-style word game. There's a secret word. Guess any word and you're told how
// close its MEANING is (word2vec similarity, x100). If your word is one of the 1,000 words
// nearest the secret, you also get its rank: 1000/1000 is the secret, 999/1000 the nearest.
// Data is built by tools/build.py.

export const SHARDS = 512;
export const DIM = 300;
export const TOP = 1000;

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

/** Puzzle file → { word, top: [words], sims: [x100 ints], index: Map(word → position) }. */
export function parsePuzzle(j) {
  const top = j.top.split(" ");
  const index = new Map(top.map((w, i) => [w, i]));
  return { word: [...j.w].reverse().join(""), top, sims: j.s.map((x) => x / 100), index };
}

/**
 * Score a guess. `vec` is the guess's vector (or null if unknown), `target` the secret's vector.
 * Returns { word, sim (x100, 2 dp), rank (1..1000 or 0), found } or null if not a known word.
 */
export function score(p, word, vec, target) {
  const i = p.index.get(word);
  if (i !== undefined) return { word, sim: p.sims[i], rank: TOP - i, found: i === 0 };
  if (!vec) return null;
  let sim = Math.round(cosine(vec, target) * 10000) / 100;
  // 8-bit vectors are ~0.002 off; never let an outsider look closer than the 1000th word.
  const floor = p.sims[TOP - 1];
  if (sim >= floor) sim = Math.round((floor - 0.01) * 100) / 100;
  return { word, sim, rank: 0, found: false };
}

/** Label for words outside the top 1000. */
export function temp(p, sim) {
  const floor = p.sims[TOP - 1];
  if (sim >= floor * 0.8) return { t: "Tepid", e: "😐" };
  if (sim >= floor * 0.5) return { t: "Cool", e: "🌬️" };
  return { t: "Cold", e: "🥶" };
}

/** Emoji for a top-1000 rank. */
export function heat(rank) {
  if (rank >= 1000) return "🎯";
  if (rank >= 990) return "🔥";
  if (rank >= 900) return "🥵";
  if (rank >= 500) return "😎";
  return "🙂";
}

/**
 * Hint: a word closer than your best guess — halfway (by rank) between it and the secret.
 * Never the secret itself, never a word already guessed.
 */
export function hintWord(p, guessed) {
  const seen = new Set(guessed.map((g) => g.word));
  let best = TOP; // position in top list (0 = secret); TOP = not in list
  for (const g of guessed) if (g.rank) best = Math.min(best, TOP - g.rank);
  let at = Math.max(1, Math.floor(best / 2));
  if (best <= 1) at = 1;
  for (let i = at; i < TOP; i++) if (!seen.has(p.top[i])) return p.top[i];
  for (let i = at - 1; i >= 1; i--) if (!seen.has(p.top[i])) return p.top[i];
  return null;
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
