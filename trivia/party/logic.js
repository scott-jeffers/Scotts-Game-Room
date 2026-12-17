// Pure Trivia Party rules: no Firebase, no DOM.
// Everyone answers the same question at once; one browser (the "runner") moves the game along.
import { prepare, pickSet, points, hash, rng, CAT_IDS } from "../common.js";

export const LIMIT = 20000;      // ms to answer
export const REVEAL_MS = 6000;   // how long the answer stays up
const BOT_SKILL = { easy: 0.45, medium: 0.65, hard: 0.85 };

/** options: { long: bool, cat_geo: bool, ... } — no categories ticked means "everything". */
export function chosenCats(options = {}) {
  const c = CAT_IDS.filter((id) => options["cat_" + id]);
  return c.length ? c : CAT_IDS;
}

export function newState(players, options = {}, bank = []) {
  const count = options.long ? 20 : 10;
  const cats = chosenCats(options);
  const r = rng();
  // Image questions can't wait for slow pictures here, so prefer text-only for party play on big sets.
  const qs = pickSet(bank, count, { cats, r }).map((q) => prepare(q, r));
  const order = players.map((p) => p.uid);
  return {
    order,
    names: Object.fromEntries(players.map((p) => [p.uid, p.name])),
    qs, i: 0, phase: "q", seq: 1,
    picks: {}, scores: Object.fromEntries(order.map((u) => [u, 0])),
    streaks: Object.fromEntries(order.map((u) => [u, 0])),
    right: Object.fromEntries(order.map((u) => [u, 0])),
    last: {}, limit: LIMIT, ...(options.zoom ? { zoom: 1 } : {}),
  };
}

/** Firebase drops empty objects; put them back. */
export function normalize(s) {
  s.picks = s.picks || {};
  s.scores = s.scores || {};
  s.streaks = s.streaks || {};
  s.right = s.right || {};
  s.last = s.last || {};
  s.names = s.names || {};
  s.order = s.order || [];
  s.qs = s.qs || [];
  return s;
}

export const current = (s) => s.qs[s.i];

export function answer(s, uid, choice, ms) {
  normalize(s);
  if (s.phase !== "q" || !s.order.includes(uid) || s.picks[uid]) return undefined;
  s.picks[uid] = { c: choice, ms: Math.max(0, Math.min(s.limit, Math.round(ms))) };
  return s;
}

/** Everyone who can answer has answered. `active` = uids that are online or bots. */
export function allIn(s, active) {
  normalize(s);
  const need = s.order.filter((u) => active.has(u));
  return need.length > 0 && need.every((u) => s.picks[u]);
}

export function reveal(s, expectI) {
  normalize(s);
  if (s.phase !== "q" || s.i !== expectI) return undefined;
  const q = current(s);
  s.last = {};
  for (const u of s.order) {
    const p = s.picks[u];
    const ok = !!p && p.c === q.ans;
    s.streaks[u] = ok ? (s.streaks[u] || 0) + 1 : 0;
    const pts = ok ? points(true, p.ms, s.limit, s.streaks[u]) : 0;
    s.scores[u] = (s.scores[u] || 0) + pts;
    if (ok) s.right[u] = (s.right[u] || 0) + 1;
    s.last[u] = { pts, ok, c: p ? p.c : -1 };
  }
  s.phase = "r"; s.seq++;
  return s;
}

export function next(s, expectI) {
  normalize(s);
  if (s.phase !== "r" || s.i !== expectI) return undefined;
  s.i++;
  s.picks = {};
  s.phase = s.i >= s.qs.length ? "end" : "q";
  s.seq++;
  return s;
}

export function ranking(s) {
  normalize(s);
  return s.order.map((u) => ({ uid: u, name: s.names[u], score: s.scores[u] || 0, right: s.right[u] || 0 }))
    .sort((a, b) => b.score - a.score || b.right - a.right);
}

/** Bots: decide (deterministically per question) whether they know it, and how fast. */
export function botMove(s, uid, level = "medium") {
  normalize(s);
  if (s.phase !== "q" || s.picks[uid]) return undefined;
  const q = current(s);
  const r = rng(hash(`${uid}:${s.i}:${q.id}`));
  const skill = (BOT_SKILL[level] ?? 0.65) - ((q.d || 2) - 2) * 0.1;
  const knows = r() < skill;
  let c = q.ans;
  if (!knows) {
    const wrong = q.choices.map((_, i) => i).filter((i) => i !== q.ans);
    c = r() < 1 / q.choices.length ? q.ans : wrong[Math.floor(r() * wrong.length)];
  }
  const ms = (knows ? 2500 + r() * 8000 : 6000 + r() * 11000) * (level === "hard" ? 0.7 : 1);
  return answer(s, uid, c, ms);
}
