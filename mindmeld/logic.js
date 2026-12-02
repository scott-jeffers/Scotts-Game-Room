// Pure Mind Meld rules. No Firebase, no DOM.
//
// A co-op word game. Everyone secretly types a word, then all words are revealed at once.
// Next round, everyone types a word that connects the words just revealed — trying to land
// on the SAME word as everyone else. Say the same word in the same round and you've melded.
// No word can be used twice. Fewer rounds = a better meld.
//
// Words are compared loosely: case, punctuation, "a/an/the" and simple plurals are ignored.
// If the words are different but basically the same idea ("sea" / "ocean"), everyone can
// vote "Count it" to call it a meld.

export const MAX_LEN = 24;

// Starting words for "Prompt" mode: two random words to connect in round 1.
export const SEEDS = [
  "ocean", "pizza", "rocket", "guitar", "winter", "castle", "coffee", "tiger", "volcano", "library",
  "diamond", "forest", "robot", "candle", "island", "thunder", "bicycle", "garden", "pirate", "snow",
  "camera", "desert", "dragon", "honey", "jungle", "kitchen", "lemon", "moon", "ninja", "orange",
  "piano", "queen", "rainbow", "sandwich", "telescope", "umbrella", "vampire", "whale", "zombie", "airport",
  "balloon", "cactus", "dinosaur", "elevator", "firework", "ghost", "hammer", "igloo", "jellyfish", "ketchup",
  "lighthouse", "magnet", "nest", "octopus", "pumpkin", "quilt", "river", "spider", "tornado", "unicorn",
  "violin", "wizard", "yoga", "zipper", "anchor", "bakery", "circus", "doctor", "engine", "feather",
  "glacier", "hospital", "internet", "jacket", "knight", "lava", "mirror", "noodle", "oven", "parrot",
  "rain", "school", "train", "battery", "beach", "birthday", "bridge", "chocolate", "cloud", "crown",
  "dentist", "football", "fridge", "gold", "hotel", "ice", "map", "mountain", "museum", "music",
  "paint", "planet", "popcorn", "prison", "rose", "shark", "sleep", "space", "storm", "sugar",
  "sun", "teacher", "tree", "wedding", "wind", "wine", "cheese", "taco", "movie", "beer",
  "cat", "dog", "fire", "water", "horse", "farm", "money", "phone", "car", "book",
];

/** "The Dogs!" -> "dog". Used for matching and for the no-repeats rule. */
export function norm(w) {
  let s = String(w || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]+/g, "").replace(/\s+/g, " ").trim()
    .replace(/^(a|an|the) /, "");
  s = s.split(" ").map((t) => {
    if (t.length > 4 && t.endsWith("ies")) return t.slice(0, -3) + "y";
    if (t.length > 4 && /(ches|shes|sses|xes|zes)$/.test(t)) return t.slice(0, -2);
    if (t.length > 3 && t.endsWith("s") && !/(ss|us|is)$/.test(t)) return t.slice(0, -1);
    return t;
  }).join(" ");
  return s.replace(/ /g, "");
}

/** Clean what the player typed for display; returns "" if it isn't a usable word. */
export function cleanWord(w) {
  const s = String(w || "").replace(/[^\p{L}\p{N} '\-]+/gu, "").replace(/\s+/g, " ").trim().slice(0, MAX_LEN);
  return /\p{L}/u.test(s) ? s : "";
}

function pick(arr, rng) { return arr[Math.floor(rng() * arr.length)]; }

/**
 * players: [{uid, name, stats?}] — `stats` is carried by "Play again" so the couple's tally survives.
 * options.start: "free" (round 1 = anything) or "prompt" (round 1 = connect two random words).
 */
export function newState(players, options = {}, rng = Math.random) {
  const ps = players.filter((p) => !p.bot).slice(0, 6);
  const carried = ps.find((p) => p.stats);
  const stats = carried ? { ...carried.stats } : { games: 0, melds: 0, best: 0, rounds: 0 };
  const start = options.start === "free" ? "free" : "prompt";
  const history = [];
  if (start === "prompt") {
    const a = pick(SEEDS, rng);
    let b = pick(SEEDS, rng);
    while (b === a) b = pick(SEEDS, rng);
    history.push({ seed: true, words: [a, b] });
  }
  return {
    order: ps.map((p) => p.uid),
    names: Object.fromEntries(ps.map((p) => [p.uid, p.name])),
    start, round: 1, history, guesses: {},
    finished: false, won: false, how: null, meldWord: null,
    stats,
  };
}

/** Firebase drops empty objects/arrays and nulls; restore them. */
export function normalize(s) {
  s.order = s.order || [];
  s.names = s.names || {};
  s.round = s.round || 1;
  s.history = (s.history || []).map((h) => ({ ...h, words: h.words || (h.seed ? [] : {}), accept: h.accept || {} }));
  s.guesses = s.guesses || {};
  s.finished = !!s.finished;
  s.won = !!s.won;
  s.how = s.how || null;
  s.meldWord = s.meldWord || null;
  s.stats = { games: 0, melds: 0, best: 0, rounds: 0, ...(s.stats || {}) };
  s.giveUp = s.giveUp || {};
  return s;
}

/** Every word said so far (normalized). */
export function usedWords(s) {
  const out = new Set();
  for (const h of s.history) for (const w of Object.values(h.words)) out.add(norm(w));
  return out;
}

/** Why this word can't be played right now, or "" if it's fine. */
export function problem(s, word) {
  const w = cleanWord(word);
  if (!w) return "Type a word first";
  if (!norm(w)) return "Type a word first";
  if (usedWords(s).has(norm(w))) return `"${w}" was already said — pick a new word`;
  return "";
}

function finish(s, won, how, word) {
  s.finished = true; s.won = won; s.how = how; s.meldWord = word || null;
  s.stats.games += 1;
  if (won) {
    s.stats.melds += 1;
    s.stats.rounds += s.round;
    if (!s.stats.best || s.round < s.stats.best) s.stats.best = s.round;
  }
  s.guesses = {};
  return s;
}

/** Lock in a word. Returns the new state, or undefined if not allowed. */
export function submit(s, u, word) {
  normalize(s);
  if (s.finished || !s.order.includes(u)) return undefined;
  if (problem(s, word)) return undefined;
  s.guesses[u] = cleanWord(word);
  s.giveUp = {};
  if (s.order.every((p) => s.guesses[p])) reveal(s);
  return s;
}

/** Take back a locked-in word (only before everyone has answered). */
export function unlock(s, u) {
  normalize(s);
  if (s.finished || !s.guesses[u]) return undefined;
  delete s.guesses[u];
  return s;
}

function reveal(s) {
  const words = Object.fromEntries(s.order.map((p) => [p, s.guesses[p]]));
  s.history.push({ words, accept: {} });
  s.guesses = {};
  const ns = s.order.map((p) => norm(words[p]));
  if (ns.every((n) => n === ns[0])) return finish(s, true, "exact", words[s.order[0]]);
  s.round += 1;
  return s;
}

/** Vote that the last revealed words are close enough. When everyone votes, it's a meld. */
export function acceptClose(s, u) {
  normalize(s);
  if (s.finished || !s.order.includes(u)) return undefined;
  const last = s.history[s.history.length - 1];
  if (!last || last.seed) return undefined;
  if (Object.keys(s.guesses).length) return undefined; // the next round already started
  last.accept[u] = true;
  if (s.order.every((p) => last.accept[p])) {
    s.round -= 1; // the meld happened on the revealed round
    return finish(s, true, "close", s.order.map((p) => last.words[p]).join(" ≈ "));
  }
  return s;
}

/** Take back a "Count it" vote. */
export function unaccept(s, u) {
  normalize(s);
  const last = s.history[s.history.length - 1];
  if (s.finished || !last || !last.accept[u]) return undefined;
  delete last.accept[u];
  return s;
}

/** Everyone has to agree to give up. */
export function giveUp(s, u) {
  normalize(s);
  if (s.finished || !s.order.includes(u)) return undefined;
  s.giveUp[u] = true;
  if (s.order.every((p) => s.giveUp[p])) return finish(s, false, "giveup", null);
  return s;
}

export function cancelGiveUp(s, u) {
  normalize(s);
  if (!s.giveUp[u]) return undefined;
  delete s.giveUp[u];
  return s;
}

/** Players for "Play again", keeping the running stats. */
export function rematchPlayers(s) {
  normalize(s);
  return s.order.map((uid) => ({ uid, name: s.names[uid], stats: s.stats }));
}
