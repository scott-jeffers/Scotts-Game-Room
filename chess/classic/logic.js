// Classic Chess game state + actions. No Firebase, no DOM. Rules live in ../engine.js.
import {
  START_FEN, parseFEN, legalMoves, play, outcome, posKey, bestMove, botWantsDraw, typeOf, colorOf,
} from "../engine.js";

const START = parseFEN(START_FEN);

export function newState(players, options = {}, rng = Math.random) {
  const order = players.slice(0, 2).map((p) => p.uid);
  if (rng() < 0.5) order.reverse(); // random colors; order[0] is White
  return {
    order, names: Object.fromEntries(players.map((p) => [p.uid, p.name])),
    takebacks: !!options.takebacks,
    board: START.board, turn: 0, castle: START.castle, ep: -1, half: 0, full: 1,
    reps: [], hist: [], undo: [], ply: 0, last: null, caps: { w: "", b: "" },
    check: false, drawOffer: -1,
    finished: false, winner: null, how: null,
  };
}

/** Firebase drops empty strings/arrays and nulls; restore them. */
export function normalize(s) {
  s.names = s.names || {};
  s.board = s.board || START.board;
  s.turn = s.turn || 0;
  s.castle = s.castle || "";
  s.ep = s.ep ?? -1;
  s.half = s.half || 0; s.full = s.full || 1;
  s.reps = s.reps || []; s.hist = s.hist || []; s.undo = s.undo || [];
  s.ply = s.ply || 0;
  s.last = s.last || null;
  if (s.last) { s.last.cap = s.last.cap || ""; s.last.rook = s.last.rook || null; s.last.promo = s.last.promo || ""; }
  s.caps = { w: (s.caps && s.caps.w) || "", b: (s.caps && s.caps.b) || "" };
  s.check = !!s.check; s.drawOffer = s.drawOffer ?? -1;
  s.takebacks = !!s.takebacks;
  s.finished = !!s.finished; s.winner = s.winner || null; s.how = s.how || null;
  return s;
}

export const posOf = (s) => ({ board: s.board, turn: s.turn, castle: s.castle, ep: s.ep, half: s.half, full: s.full });
export const movesOf = (s) => (s.finished ? [] : legalMoves(posOf(s)));

function snapshot(s) {
  const { board, turn, castle, ep, half, full, reps, ply, last, caps, check } = s;
  return JSON.stringify({ board, turn, castle, ep, half, full, reps, ply, last, caps, check, hn: s.hist.length });
}

export function move(s, uid, from, to, promo) {
  normalize(s);
  if (s.finished || s.order[s.turn] !== uid) return undefined;
  const p = posOf(s);
  const m = legalMoves(p).find((x) => x.from === from && x.to === to && (x.promo || "") === (promo || ""));
  if (!m) return undefined;
  if (s.takebacks) { s.undo.push(snapshot(s)); if (s.undo.length > 12) s.undo.shift(); }
  const ch = s.board[from];
  const r = play(p, m);
  const irreversible = typeOf(ch) === "p" || r.info.cap;
  s.reps = irreversible ? [] : [...s.reps, posKey(p)];
  Object.assign(s, r.pos);
  s.ply += 1;
  if (r.info.cap) s.caps[s.turn === 1 ? "w" : "b"] += r.info.cap; // s.turn already flipped
  s.last = { n: s.ply, from, to, c: colorOf(ch), p: ch, cap: r.info.cap, capSq: r.info.capSq, rook: r.info.rook, promo: r.info.promo };
  s.hist.push(r.info.san);
  s.check = r.info.check;
  s.drawOffer = -1;
  const o = outcome(r.pos, s.reps);
  if (o) {
    s.finished = true; s.how = o.result;
    s.winner = o.winner === null ? null : s.order[o.winner];
  }
  return s;
}

export function resign(s, uid) {
  normalize(s);
  if (s.finished || !s.order.includes(uid)) return undefined;
  s.finished = true; s.winner = s.order.find((u) => u !== uid); s.how = "resign";
  return s;
}

export function offerDraw(s, uid) {
  normalize(s);
  const c = s.order.indexOf(uid);
  if (s.finished || c < 0 || s.drawOffer >= 0) return undefined;
  s.drawOffer = c;
  return s;
}

export function answerDraw(s, uid, yes) {
  normalize(s);
  const c = s.order.indexOf(uid);
  if (s.finished || c < 0 || s.drawOffer < 0 || s.drawOffer === c) return undefined;
  if (yes) { s.finished = true; s.winner = null; s.how = "agreed"; }
  s.drawOffer = yes ? s.drawOffer : -1;
  return s;
}

/**
 * Take back. Against a computer: undo your last move (and the bot's reply). Against a person: undo one move,
 * only the player who just moved can ask, and only before the other side has moved.
 */
export function takeback(s, uid, vsBot) {
  normalize(s);
  const c = s.order.indexOf(uid);
  if (!s.takebacks || s.finished || c < 0 || !s.undo.length) return undefined;
  const steps = vsBot ? (s.turn === c ? 2 : 1) : 1;
  if (!vsBot && s.turn === c) return undefined;
  if (s.undo.length < steps) return undefined;
  let snap;
  for (let i = 0; i < steps; i++) snap = s.undo.pop();
  const o = JSON.parse(snap);
  Object.assign(s, o);
  s.hist = s.hist.slice(0, o.hn); delete s.hn;
  s.drawOffer = -1;
  s.last = s.last ? { ...s.last, n: -s.ply - 1 } : null; // new id so the UI doesn't replay the slide
  return s;
}

const memo = { key: "", m: null };

/** One bot action. Returns the new state, or undefined if it isn't the bot's turn. */
export function botMove(s, u, level = "medium", rng = Math.random) {
  normalize(s);
  if (s.finished) return undefined;
  const c = s.order.indexOf(u);
  if (c < 0) return undefined;
  if (s.drawOffer >= 0 && s.drawOffer !== c) return answerDraw(s, u, botWantsDraw(posOf(s), c));
  if (s.turn !== c) return undefined;
  // The lobby calls botMove twice per turn (a dry run, then for real) — think once.
  const key = `${level}|${s.ply}|${s.board}|${s.turn}`;
  const m = memo.key === key ? memo.m : bestMove(posOf(s), level, rng, s.reps);
  memo.key = key; memo.m = m;
  if (!m) return undefined;
  return move(s, u, m.from, m.to, m.promo);
}
