// Pure Dice Chess rules + computer player. No Firebase, no DOM.
//
// Classic dice chess:
//  - Each turn you roll a die; the face says which piece type you must move:
//      1 pawn · 2 knight · 3 bishop · 4 rook · 5 queen · 6 king
//  - No legal move for that piece? Your turn passes.
//  - No check or checkmate. Kings may walk into danger — capture the enemy king to win.
//  - Castling (as a king move) and en passant are allowed; pawns promote to a queen.
//  - Optional "double dice": roll two dice and move a piece matching either one.
//
// Board: 64-char string, index 0 = a8 … 63 = h1. Uppercase = White, lowercase = Black, "." = empty.

export const DIE = [null, "p", "n", "b", "r", "q", "k"];
export const FACE = { p: 1, n: 2, b: 3, r: 4, q: 5, k: 6 };
export const GLYPH = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
export const NAME = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };
export const POINTS = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }; // for the captured-material display
const VAL = { p: 1, n: 3, b: 3.2, r: 5, q: 9, k: 60 };        // for the bot
const START = "rnbqkbnr" + "pppppppp" + ".".repeat(32) + "PPPPPPPP" + "RNBQKBNR";

export const colorOf = (ch) => (!ch || ch === "." ? -1 : ch === ch.toUpperCase() ? 0 : 1);
export const typeOf = (ch) => ch.toLowerCase();
export const sqName = (i) => "abcdefgh"[i & 7] + (8 - (i >> 3));

const KN = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KG = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ORTH = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const inb = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;

export function newState(players, options = {}, rng = Math.random) {
  const order = players.slice(0, 2).map((p) => p.uid);
  if (rng() < 0.5) order.reverse(); // random colors; order[0] is White
  return {
    order, names: Object.fromEntries(players.map((p) => [p.uid, p.name])),
    double: !!options.double,
    board: START, castle: "KQkq", ep: -1,
    turn: 0, phase: "roll", dice: [], rollN: 0, roll: null,
    ply: 0, last: null, caps: { w: "", b: "" },
    finished: false, winner: null, how: null, log: null,
  };
}

/** Firebase drops empty strings/arrays and nulls; restore them. */
export function normalize(s) {
  s.names = s.names || {};
  s.board = s.board || START;
  s.castle = s.castle || "";
  s.ep = s.ep ?? -1;
  s.turn = s.turn || 0;
  s.phase = s.phase || "roll";
  s.dice = s.dice || [];
  s.rollN = s.rollN || 0;
  s.roll = s.roll || null;
  if (s.roll) { s.roll.dice = s.roll.dice || []; s.roll.stuck = !!s.roll.stuck; }
  s.ply = s.ply || 0;
  s.last = s.last || null;
  if (s.last) { s.last.cap = s.last.cap || ""; s.last.rook = s.last.rook || null; s.last.promo = !!s.last.promo; }
  s.caps = { w: (s.caps && s.caps.w) || "", b: (s.caps && s.caps.b) || "" };
  s.finished = !!s.finished; s.winner = s.winner || null; s.how = s.how || null; s.log = s.log || null;
  s.double = !!s.double;
  return s;
}

/** Pseudo-legal moves for `color`, optionally only for piece types in `types` (e.g. ["n","b"]). */
export function genMoves(pos, color, types = null) {
  const { board, castle, ep } = pos;
  const out = [];
  for (let i = 0; i < 64; i++) {
    const ch = board[i];
    if (colorOf(ch) !== color) continue;
    const t = typeOf(ch);
    if (types && !types.includes(t)) continue;
    const r = i >> 3, c = i & 7;
    const add = (to, extra) => out.push({ from: i, to, ...extra });
    if (t === "p") {
      const dir = color === 0 ? -1 : 1, home = color === 0 ? 6 : 1, r1 = r + dir;
      if (inb(r1, c) && board[r1 * 8 + c] === ".") {
        add(r1 * 8 + c);
        const r2 = r + 2 * dir;
        if (r === home && board[r2 * 8 + c] === ".") add(r2 * 8 + c);
      }
      for (const dc of [-1, 1]) {
        const cc = c + dc;
        if (!inb(r1, cc)) continue;
        const j = r1 * 8 + cc;
        if (colorOf(board[j]) === 1 - color) add(j);
        else if (j === ep && board[j] === ".") add(j, { ep: true });
      }
    } else if (t === "n" || t === "k") {
      for (const [dr, dc] of t === "n" ? KN : KG) {
        if (!inb(r + dr, c + dc)) continue;
        const j = (r + dr) * 8 + c + dc;
        if (colorOf(board[j]) !== color) add(j);
      }
      if (t === "k") {
        if (color === 0 && i === 60) {
          if (castle.includes("K") && board[61] === "." && board[62] === "." && board[63] === "R") add(62, { castle: true });
          if (castle.includes("Q") && board[57] === "." && board[58] === "." && board[59] === "." && board[56] === "R") add(58, { castle: true });
        }
        if (color === 1 && i === 4) {
          if (castle.includes("k") && board[5] === "." && board[6] === "." && board[7] === "r") add(6, { castle: true });
          if (castle.includes("q") && board[1] === "." && board[2] === "." && board[3] === "." && board[0] === "r") add(2, { castle: true });
        }
      }
    } else {
      const dirs = t === "b" ? DIAG : t === "r" ? ORTH : [...DIAG, ...ORTH];
      for (const [dr, dc] of dirs) {
        let rr = r + dr, cc = c + dc;
        while (inb(rr, cc)) {
          const j = rr * 8 + cc, oc = colorOf(board[j]);
          if (oc === color) break;
          add(j);
          if (oc !== -1) break;
          rr += dr; cc += dc;
        }
      }
    }
  }
  return out;
}

/** Apply a move to a position; returns the new position plus what happened. */
export function applyMove(pos, m) {
  const b = pos.board.split("");
  const ch = b[m.from], t = typeOf(ch), color = colorOf(ch);
  let cap = b[m.to] !== "." ? b[m.to] : "";
  let capSq = m.to;
  if (t === "p" && m.to === pos.ep && !cap) { // en passant
    capSq = (m.from & ~7) | (m.to & 7);
    cap = b[capSq]; b[capSq] = ".";
  }
  b[m.to] = ch; b[m.from] = ".";
  let rook = null;
  if (t === "k" && Math.abs((m.to & 7) - (m.from & 7)) === 2) {
    rook = { 62: { from: 63, to: 61 }, 58: { from: 56, to: 59 }, 6: { from: 7, to: 5 }, 2: { from: 0, to: 3 } }[m.to];
    b[rook.to] = b[rook.from]; b[rook.from] = ".";
  }
  let promo = false;
  if (t === "p" && (m.to >> 3) === (color === 0 ? 0 : 7)) { b[m.to] = color === 0 ? "Q" : "q"; promo = true; }
  let castle = pos.castle;
  if (ch === "K") castle = castle.replace(/[KQ]/g, "");
  if (ch === "k") castle = castle.replace(/[kq]/g, "");
  for (const sq of [m.from, m.to]) {
    const f = { 63: "K", 56: "Q", 7: "k", 0: "q" }[sq];
    if (f) castle = castle.replace(f, "");
  }
  const ep = t === "p" && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : -1;
  return { board: b.join(""), castle, ep, cap, capSq, rook, promo };
}

export const diceTypes = (dice) => [...new Set(dice.map((d) => DIE[d]))];
export const movesFor = (s, dice, color = s.turn) => genMoves(s, color, diceTypes(dice));
export const kingSq = (board, color) => board.indexOf(color === 0 ? "K" : "k");

/** Which of `color`'s pieces could capture the enemy king right now (if they rolled the right face)? */
export function kingThreats(s, color) {
  const sq = kingSq(s.board, 1 - color);
  if (sq < 0) return { sq, from: [], types: [] };
  const hits = genMoves(s, color).filter((m) => m.to === sq);
  return { sq, from: hits.map((m) => m.from), types: [...new Set(hits.map((m) => typeOf(s.board[m.from])))] };
}

/** Faces (1–6) that give `color` at least one legal move. */
export const movableFaces = (s, color = s.turn) => [1, 2, 3, 4, 5, 6].filter((f) => genMoves(s, color, [DIE[f]]).length);

/** Chance (0–1) that a roll lets you use one of `faces`. */
export function chanceOf(faces, double) {
  const p = faces.length / 6;
  return double ? 1 - (1 - p) * (1 - p) : p;
}

// ---------------- actions ----------------
export function roll(s, uid, rng = Math.random) {
  normalize(s);
  if (s.finished || s.phase !== "roll" || s.order[s.turn] !== uid) return undefined;
  const dice = (s.double ? [0, 0] : [0]).map(() => 1 + Math.floor(rng() * 6));
  s.rollN += 1;
  s.roll = { n: s.rollN, dice, c: s.turn, stuck: false };
  if (!movesFor(s, dice).length) {
    s.roll.stuck = true;
    s.log = { c: s.turn, text: `rolled ${dice.map((d) => GLYPH[DIE[d]]).join(" ")} — no moves, turn passes` };
    s.turn = 1 - s.turn; s.dice = [];
  } else {
    s.phase = "move"; s.dice = dice;
  }
  return s;
}

export function move(s, uid, from, to) {
  normalize(s);
  if (s.finished || s.phase !== "move" || s.order[s.turn] !== uid) return undefined;
  const m = movesFor(s, s.dice).find((x) => x.from === from && x.to === to);
  if (!m) return undefined;
  const ch = s.board[from];
  const r = applyMove(s, m);
  s.board = r.board; s.castle = r.castle; s.ep = r.ep; s.ply += 1;
  const side = s.turn === 0 ? "w" : "b";
  if (r.cap) s.caps[side] += r.cap;
  s.last = { n: s.ply, from, to, c: s.turn, p: ch, cap: r.cap, capSq: r.capSq, rook: r.rook, promo: r.promo };
  const t = typeOf(ch);
  let text = `${GLYPH[t]} ${sqName(from)}→${sqName(to)}`;
  if (r.rook) text = `castled ${GLYPH.k}`;
  if (r.cap) text += ` takes ${GLYPH[typeOf(r.cap)]}`;
  if (r.promo) text += ` → ${GLYPH.q}`;
  s.log = { c: s.turn, text };
  if (r.cap && typeOf(r.cap) === "k") {
    s.finished = true; s.winner = s.order[s.turn]; s.how = "king"; s.phase = "over";
  } else {
    s.turn = 1 - s.turn; s.phase = "roll"; s.dice = [];
  }
  return s;
}

export function resign(s, uid) {
  normalize(s);
  if (s.finished || !s.order.includes(uid)) return undefined;
  s.finished = true; s.winner = s.order.find((u) => u !== uid); s.how = "resign"; s.phase = "over";
  s.log = { c: s.order.indexOf(uid), text: "resigned 🏳️" };
  return s;
}

// ---------------- computer player ----------------
function evalPos(board, color) {
  let score = 0;
  for (let i = 0; i < 64; i++) {
    const ch = board[i];
    if (ch === ".") continue;
    const t = typeOf(ch), c = colorOf(ch), r = i >> 3, f = i & 7;
    let v = VAL[t];
    if (t === "p") v += 0.08 * (c === 0 ? 6 - r : r - 1);
    else if (t === "n" || t === "b") v += 0.06 * (3.5 - Math.max(Math.abs(3.5 - r), Math.abs(3.5 - f)));
    score += c === color ? v : -v;
  }
  return score;
}

/** Expected best gain for `color` to move in `pos`, averaged over the dice. */
function expectedReply(pos, color, double) {
  const base = evalPos(pos.board, color);
  const best = [0];
  for (let f = 1; f <= 6; f++) {
    let b = null;
    for (const m of genMoves(pos, color, [DIE[f]])) {
      const g = evalPos(applyMove(pos, m).board, color) - base;
      if (b === null || g > b) b = g;
    }
    best[f] = b ?? 0;
  }
  let sum = 0;
  if (double) { for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) sum += Math.max(best[a], best[b]); return sum / 36; }
  for (let f = 1; f <= 6; f++) sum += best[f];
  return sum / 6;
}

function chooseMove(s, ms, level, rng) {
  const me = s.turn;
  const enemyKing = kingSq(s.board, 1 - me);
  const kill = ms.find((m) => m.to === enemyKing);
  if (kill) return kill;
  if (level === "easy") {
    const caps = ms.filter((m) => s.board[m.to] !== ".");
    if (caps.length && rng() < 0.5) return caps[Math.floor(rng() * caps.length)];
    return ms[Math.floor(rng() * ms.length)];
  }
  let best = null, bestScore = -Infinity;
  for (const m of ms) {
    const after = applyMove(s, m);
    let score = evalPos(after.board, me);
    if (level === "hard") {
      score -= expectedReply(after, 1 - me, s.double);
      score += 0.5 * expectedReply(after, me, s.double); // threats I set up for next turn
      score += rng() * 0.05;
    } else {
      // Medium: one-ply greedy, worried only about the piece it just moved and its king.
      const threats = genMoves(after, 1 - me);
      const hitBy = (sq) => [...new Set(threats.filter((t) => t.to === sq).map((t) => typeOf(after.board[t.from])))];
      const moved = typeOf(after.board[m.to]);
      const hit = hitBy(m.to);
      if (hit.length) score -= VAL[moved] * chanceOf(hit.map((t) => FACE[t]), s.double) * 0.8;
      const kh = hitBy(kingSq(after.board, me));
      if (kh.length) score -= VAL.k * chanceOf(kh.map((t) => FACE[t]), s.double);
      score += rng() * 0.4;
    }
    if (score > bestScore) { bestScore = score; best = m; }
  }
  return best;
}

/** One bot action. Returns the new state, or undefined if it isn't the bot's turn. */
export function botMove(s, u, level = "medium", rng = Math.random) {
  normalize(s);
  if (s.finished || s.order[s.turn] !== u) return undefined;
  if (s.phase === "roll") return roll(s, u, rng);
  if (s.phase !== "move") return undefined;
  const ms = movesFor(s, s.dice);
  if (!ms.length) return undefined;
  const m = chooseMove(s, ms, level, rng);
  return move(s, u, m.from, m.to);
}
