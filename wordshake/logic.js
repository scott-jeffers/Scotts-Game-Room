// Word Shake — pure rules (a take on the classic shake-the-letter-cubes word hunt).
// No Firebase, no DOM. Times are server-clock milliseconds passed in by the caller.

// Letter cubes. "Q" faces are the two-letter tile "Qu".
export const DICE4 = ["AAEEGN", "ABBJOO", "ACHOPS", "AFFKPS", "AOOTTW", "CIMOTU", "DEILRX", "DELRVY",
  "DISTTY", "EEGHNW", "EEINSU", "EHRTVW", "EIOSST", "ELRTTY", "HIMNUQ", "HLNNRZ"];
export const DICE5 = ["AAAFRS", "AAEEEE", "AAFIRS", "ADENNN", "AEEEEM", "AEEGMU", "AEGMNN", "AFIRSY", "BJKQXZ",
  "CCENST", "CEIILT", "CEILPT", "CEIPST", "DDHNOT", "DHHLOR", "DHLNOR", "DHLNOR", "EIIITT", "EMOTTT", "ENSSSU",
  "FIPRSY", "GORRVW", "IPRRRY", "NOOTUW", "OOOTTU"];

export const COUNTDOWN = 3600; // ms of "shaking" before the clock starts
export const GRACE = 1500;     // late submissions accepted (network lag)

// Big board always needs 4+. The "no 3-letter words" option raises the 4×4 board to 4+ as well.
export const minLen = (size, no3 = false) => (size === 5 || no3 ? 4 : 3);
export const letters = (w) => w.length; // "qu" is stored as two letters, so length is already right
export function pointsFor(word) {
  const n = word.length;
  if (n <= 4) return 1;
  if (n === 5) return 2;
  if (n === 6) return 3;
  if (n === 7) return 5;
  return 11;
}

// ---------- randomness ----------
export function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Shake the cubes: returns tiles like ["t","qu","e",...] */
export function rollBoard(size, rand = Math.random) {
  const dice = (size === 5 ? DICE5 : DICE4).slice();
  for (let i = dice.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [dice[i], dice[j]] = [dice[j], dice[i]]; }
  return dice.map((d) => { const c = d[Math.floor(rand() * 6)].toLowerCase(); return c === "q" ? "qu" : c; });
}

export function neighbors(i, size) {
  const r = Math.floor(i / size), c = i % size, out = [];
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    if (!dr && !dc) continue;
    const rr = r + dr, cc = c + dc;
    if (rr >= 0 && cc >= 0 && rr < size && cc < size) out.push(rr * size + cc);
  }
  return out;
}
export const adjacent = (a, b, size) =>
  a !== b && Math.abs(Math.floor(a / size) - Math.floor(b / size)) <= 1 && Math.abs((a % size) - (b % size)) <= 1;

/** A path of tile indexes spelling `word`, or null. Used for typed words and for "show me" hints. */
export function findPath(board, size, word) {
  const used = new Array(board.length).fill(false);
  const go = (i, pos, path) => {
    const t = board[i];
    if (used[i] || !word.startsWith(t, pos)) return null;
    used[i] = true; path.push(i);
    const next = pos + t.length;
    if (next === word.length) return path.slice();
    for (const n of neighbors(i, size)) { const p = go(n, next, path); if (p) return p; }
    used[i] = false; path.pop();
    return null;
  };
  for (let i = 0; i < board.length; i++) { const p = go(i, 0, []); if (p) return p; }
  return null;
}

/** Every dictionary word on the board. dict = { has(w), hasPrefix(p) } */
export function solve(board, size, dict, min = minLen(size)) {
  const found = new Set(), used = new Array(board.length).fill(false);
  const go = (i, sofar) => {
    const w = sofar + board[i];
    if (!dict.hasPrefix(w)) return;
    used[i] = true;
    if (w.length >= min && dict.has(w)) found.add(w);
    for (const n of neighbors(i, size)) if (!used[n]) go(n, w);
    used[i] = false;
  };
  for (let i = 0; i < board.length; i++) go(i, "");
  return found;
}

// ---------- modes ----------
// classic: everyone hunts their own list; shared words are crossed out at the end.
// royale:  Battle Royale — one shared pool. The first player to find a word claims it; it's gone for everyone else.
// turns:   Last Word Standing — take turns playing one unused word each. Run out of time and you're out.
export const MODES = ["classic", "royale", "turns"];
export const TURN_MIN = 6;                             // seconds: the turn clock never shrinks below this
export const turnBase = (s) => (s.speed ? 12 : 20);   // seconds per turn on the first lap

// ---------- state ----------
export function newState(players, options = {}, now = Date.now(), board = null) {
  const size = options.big ? 5 : 4;
  const s = {
    v: 1,
    mode: MODES.includes(options.mode) ? options.mode : "classic",
    size,
    speed: !!options.speed,
    duration: options.speed ? 90 : 180,
    keepShared: !!options.keepShared,
    no3: !!options.no3,
    order: players.map((p) => p.uid),
    names: Object.fromEntries(players.map((p) => [p.uid, p.name])),
    bots: Object.fromEntries(players.filter((p) => p.bot).map((p) => [p.uid, p.level || "medium"])),
    totals: Object.fromEntries(players.map((p) => [p.uid, 0])),
    round: 0,
  };
  return startRound(s, now, board);
}

export function startRound(s, now, board = null) {
  s.round = (s.round || 0) + 1;
  s.board = board || rollBoard(s.size);
  s.startAt = now + COUNTDOWN;
  s.endAt = s.startAt + s.duration * 1000;
  s.phase = "play";
  s.found = {};
  s.claims = {}; // word -> uid (royale + turns)
  delete s.result;
  delete s.winner;
  if (s.mode === "turns") {
    s.alive = s.order.slice();
    s.out = [];               // knocked-out players, first out first
    s.plays = 0;              // words played this round
    s.turnNo = 0;             // bumps on every turn change (play or knock-out)
    s.turn = s.order[(s.round - 1) % s.order.length]; // a different player starts each round
    s.turnSecs = turnBase(s);
    s.turnStart = s.startAt;
    s.turnEnd = s.startAt + s.turnSecs * 1000;
    s.endAt = s.startAt;      // unused in turns mode
  }
  return s;
}

export function normalize(s) {
  s.mode = s.mode || "classic";
  s.found = s.found || {};
  s.claims = s.claims || {};
  s.totals = s.totals || {};
  s.bots = s.bots || {};
  if (s.mode === "turns") { s.alive = s.alive || []; s.out = s.out || []; s.plays = s.plays || 0; s.turnNo = s.turnNo || 0; }
  for (const u of s.order) { s.found[u] = s.found[u] || {}; s.totals[u] = s.totals[u] || 0; }
  return s;
}

/** Add a word for uid (classic + royale). Returns the new state, or undefined if it doesn't count. */
export function submit(s, uid, word, now) {
  normalize(s);
  if (s.mode === "turns" || s.phase !== "play" || !s.order.includes(uid)) return undefined;
  if (now < s.startAt - 500 || now > s.endAt + GRACE) return undefined;
  if (!/^[a-z]+$/.test(word) || word.length < minLen(s.size, s.no3) || s.found[uid][word]) return undefined;
  if (s.mode === "royale" && s.claims[word]) return undefined; // somebody beat you to it
  if (!findPath(s.board, s.size, word)) return undefined;
  s.found[uid][word] = Math.max(0, Math.round((now - s.startAt) / 100)); // tenths of a second into the round
  if (s.mode === "royale") s.claims[word] = uid;
  return s;
}

// ---------- Last Word Standing (turns) ----------
/** Turn length: shrinks by a second for every full lap of the table (at least 3 words per "lap"). */
export function turnSecsFor(s) {
  const lap = Math.floor((s.plays || 0) / Math.max(3, s.alive.length));
  return Math.max(TURN_MIN, turnBase(s) - lap);
}
/** Next living player after `from` in seat order (`from` may already be out). */
export function nextAlive(s, from) {
  const n = s.order.length, i = s.order.indexOf(from);
  for (let k = 1; k <= n; k++) { const u = s.order[(i + k) % n]; if (s.alive.includes(u)) return u; }
  return null;
}
function nextTurn(s, from, now) {
  s.turn = nextAlive(s, from);
  s.turnNo += 1;
  s.turnSecs = turnSecsFor(s);
  s.turnStart = now;
  s.turnEnd = now + s.turnSecs * 1000;
}

/** Play a word on your turn. */
export function play(s, uid, word, now) {
  normalize(s);
  if (s.mode !== "turns" || s.phase !== "play" || s.turn !== uid) return undefined;
  if (now < s.turnStart - 500 || now > s.turnEnd + GRACE) return undefined;
  if (!/^[a-z]+$/.test(word) || word.length < minLen(s.size, s.no3) || s.claims[word]) return undefined;
  if (!findPath(s.board, s.size, word)) return undefined;
  s.claims[word] = uid;
  s.found[uid][word] = Math.max(0, Math.round((now - s.startAt) / 100));
  s.plays += 1;
  nextTurn(s, uid, now);
  return s;
}

function knockOut(s, uid, now) {
  s.alive = s.alive.filter((u) => u !== uid);
  s.out.push(uid);
  const solo = s.order.length === 1;
  if (s.alive.length <= (solo ? 0 : 1)) return finishTurns(s);
  nextTurn(s, uid, now);
  return s;
}

/** The player whose clock ran out is knocked out. Idempotent: anyone may call it. */
export function timeout(s, now) {
  normalize(s);
  if (s.mode !== "turns" || s.phase !== "play" || now < s.turnEnd + GRACE) return undefined;
  return knockOut(s, s.turn, now);
}

/** Give up on your own turn ("I'm stuck"). */
export function forfeit(s, uid, now) {
  normalize(s);
  if (s.mode !== "turns" || s.phase !== "play" || s.turn !== uid || now < s.turnStart - 500) return undefined;
  return knockOut(s, uid, now);
}

function finishTurns(s) {
  s.phase = "done";
  const r = turnResults(s);
  s.result = Object.fromEntries(r.map((p) => [p.uid, p.score]));
  if (s.order.length === 1) {
    const u = s.order[0];
    s.totals[u] = Math.max(s.totals[u] || 0, r[0].score); // solo: best run
  } else if (s.alive[0]) {
    s.totals[s.alive[0]] += 1; // multiplayer: rounds won
    s.winner = s.alive[0];
  }
  return s;
}

/** Turns-mode ranking: survivor first, then most recently knocked out. Score = words played. */
export function turnResults(s) {
  const base = Object.fromEntries(results(s).map((r) => [r.uid, r]));
  const rank = [...s.alive, ...s.out.slice().reverse()];
  for (const u of s.order) if (!rank.includes(u)) rank.push(u);
  return rank.map((u) => base[u]);
}

/** Per-player results for the current round. */
export function results(s) {
  normalize(s);
  const count = {};
  for (const u of s.order) for (const w of Object.keys(s.found[u])) count[w] = (count[w] || 0) + 1;
  return s.order.map((uid) => {
    const words = Object.keys(s.found[uid]).map((w) => {
      const shared = count[w] > 1;
      return { w, shared, pts: shared && !s.keepShared ? 0 : pointsFor(w), at: s.found[uid][w] };
    }).sort((a, b) => b.pts - a.pts || b.w.length - a.w.length || a.w.localeCompare(b.w));
    const score = s.mode === "turns" ? words.length : words.reduce((t, x) => t + x.pts, 0);
    return { uid, name: s.names[uid], words, score };
  });
}

/** Close the round once the clock runs out. Idempotent. */
export function endRound(s, now) {
  normalize(s);
  if (s.mode === "turns" || s.phase !== "play" || now < s.endAt + GRACE) return undefined;
  const r = results(s);
  s.result = Object.fromEntries(r.map((p) => [p.uid, p.score]));
  for (const p of r) s.totals[p.uid] = (s.totals[p.uid] || 0) + p.score;
  s.phase = "done";
  return s;
}

export function standings(s) {
  return s.order.map((uid) => ({ uid, name: s.names[uid], total: s.totals[uid] || 0, round: (s.result || {})[uid] || 0 }))
    .sort((a, b) => b.total - a.total);
}

// ---------- bots ----------
// How many words each level finds in a 3-minute round on a 4x4 board.
const BOT = {
  easy:   { n: 9,  maxLen: 5, rare: 0.0 },
  medium: { n: 17, maxLen: 7, rare: 0.12 },
  hard:   { n: 28, maxLen: 16, rare: 0.3 },
};

/**
 * A bot's plan for this round: [{ w, at }] with `at` in ms after startAt.
 * Deterministic per board + bot, so whichever browser runs the bots gets the same plan.
 * words = solver output; info.common(w) / info.hidden(w) come from the word list.
 */
export function botPlan(s, uid, level, words, info) {
  const cfg = BOT[level] || BOT.medium;
  const rand = rng(hash(uid + s.round + s.board.join("")));
  const pool = [...words].filter((w) => !info.hidden(w) && w.length <= cfg.maxLen)
    .filter((w) => info.common(w) || rand() < cfg.rare)
    .sort();
  // Short, common words are much more likely to be spotted.
  const weighted = pool.map((w) => ({ w, k: rand() ** (1 / (w.length <= 4 ? 3 : w.length === 5 ? 2 : 1)) }))
    .sort((a, b) => b.k - a.k);
  const scale = (s.duration / 180) * (s.size === 5 ? 1.35 : 1);
  const n = Math.min(pool.length, Math.max(2, Math.round(cfg.n * scale * (0.8 + rand() * 0.4))));
  const chosen = weighted.slice(0, n);
  const span = s.duration * 1000;
  // Front-loaded timing: quick finds early, slower later on.
  const times = chosen.map(() => rand() ** 1.35).sort((a, b) => a - b);
  // Longer words tend to come later.
  const picked = chosen.sort((a, b) => a.w.length - b.w.length || b.k - a.k).map((x) => x.w);
  return picked.map((w, i) => ({ w, at: Math.round(2500 + times[i] * (span - 4500)) }));
}

/** Add every planned word that's due by `now`. Returns new state or undefined. */
export function botStep(s, uid, plan, now) {
  normalize(s);
  if (s.phase !== "play" || now > s.endAt) return undefined;
  let changed = false;
  for (const { w, at } of plan) {
    if (s.startAt + at > now || s.found[uid][w]) continue;
    if (s.mode === "royale") { if (s.claims[w]) continue; s.claims[w] = uid; } // already grabbed by someone else
    s.found[uid][w] = Math.round(at / 100); changed = true;
  }
  return changed ? s : undefined;
}

// Last Word Standing bots. `base` = chance of finding something on a fresh board; it drops once fewer
// than `k` words they'd know are left. `think` = seconds before they play.
const TBOT = {
  easy:   { maxLen: 5,  rare: 0.0,  base: 0.85, k: 14, think: [4, 12] },
  medium: { maxLen: 7,  rare: 0.12, base: 0.93, k: 7,  think: [2.5, 9] },
  hard:   { maxLen: 16, rare: 0.35, base: 0.98, k: 3,  think: [1.5, 6] },
};

/** A bot's move for the current turn: { w, at } (ms after turnStart), or null if it's stumped. Deterministic. */
export function botTurn(s, uid, level, words, info) {
  const cfg = TBOT[level] || TBOT.medium;
  const rand = rng(hash(uid + ":" + s.round + ":" + s.turnNo + s.board.join("")));
  const pool = [...words].filter((w) => !s.claims[w] && !info.hidden(w) && w.length <= cfg.maxLen && w.length >= minLen(s.size, s.no3))
    .sort().filter((w) => info.common(w) || rand() < cfg.rare);
  const chance = pool.length ? cfg.base * Math.min(1, pool.length / cfg.k) : 0;
  if (rand() >= chance) return null;
  const w = pool.map((x) => ({ x, k: rand() ** (1 / (x.length <= 4 ? 3 : x.length === 5 ? 2 : 1)) }))
    .sort((a, b) => b.k - a.k)[0].x;
  const [lo, hi] = cfg.think;
  const at = Math.min((lo + rand() * (hi - lo)) * 1000, s.turnSecs * 1000 - 1200);
  return { w, at: Math.max(800, Math.round(at)) };
}
