// Full chess rules + computer player. No DOM, no Firebase.
// Shared by Classic Chess (chess/classic) and Puzzles (chess/puzzles).
//
// Position: { board, turn, castle, ep, half, full }
//   board  — 64-char string, index 0 = a8 … 63 = h1 (same layout as Dice Chess).
//            Uppercase = White, lowercase = Black, "." = empty.
//   turn   — 0 White, 1 Black.   castle — "KQkq" subset ("" = none).
//   ep     — en-passant target square index, or -1.   half/full — FEN clocks.
// Move: { from, to, promo?: "q"|"r"|"b"|"n", ep?: true, castle?: true }

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
export const GLYPH = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
export const NAME = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };
export const POINTS = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export const colorOf = (ch) => (!ch || ch === "." ? -1 : ch === ch.toUpperCase() ? 0 : 1);
export const typeOf = (ch) => ch.toLowerCase();
export const sqName = (i) => "abcdefgh"[i & 7] + (8 - (i >> 3));
export const sqIndex = (s) => (8 - +s[1]) * 8 + "abcdefgh".indexOf(s[0]);

const KN = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
const KG = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ORTH = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const inb = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
const ROOK = { 62: { from: 63, to: 61 }, 58: { from: 56, to: 59 }, 6: { from: 7, to: 5 }, 2: { from: 0, to: 3 } };
const PROMOS = ["q", "r", "b", "n"];

// ---------------- FEN ----------------
export function parseFEN(fen) {
  const [rows, side, castle, ep, half, full] = fen.trim().split(/\s+/);
  let board = "";
  for (const ch of rows.replace(/\//g, "")) board += /\d/.test(ch) ? ".".repeat(+ch) : ch;
  return {
    board, turn: side === "b" ? 1 : 0, castle: castle && castle !== "-" ? castle : "",
    ep: ep && ep !== "-" ? sqIndex(ep) : -1, half: +half || 0, full: +full || 1,
  };
}

export function toFEN(p) {
  let rows = [];
  for (let r = 0; r < 8; r++) rows.push(p.board.slice(r * 8, r * 8 + 8).replace(/\.+/g, (m) => m.length));
  return `${rows.join("/")} ${p.turn ? "b" : "w"} ${p.castle || "-"} ${p.ep >= 0 ? sqName(p.ep) : "-"} ${p.half} ${p.full}`;
}

// ---------------- attacks & move generation ----------------
/** Is square `sq` attacked by side `by`? Works on a string or an array board. */
export function attacked(b, sq, by) {
  const r = sq >> 3, c = sq & 7;
  const pr = by === 0 ? r + 1 : r - 1, P = by === 0 ? "P" : "p";
  if (pr >= 0 && pr < 8) {
    if (c > 0 && b[pr * 8 + c - 1] === P) return true;
    if (c < 7 && b[pr * 8 + c + 1] === P) return true;
  }
  const N = by === 0 ? "N" : "n", K = by === 0 ? "K" : "k";
  for (const [dr, dc] of KN) if (inb(r + dr, c + dc) && b[(r + dr) * 8 + c + dc] === N) return true;
  for (const [dr, dc] of KG) if (inb(r + dr, c + dc) && b[(r + dr) * 8 + c + dc] === K) return true;
  const B = by === 0 ? "B" : "b", R = by === 0 ? "R" : "r", Q = by === 0 ? "Q" : "q";
  for (const [dirs, X] of [[DIAG, B], [ORTH, R]]) {
    for (const [dr, dc] of dirs) {
      let rr = r + dr, cc = c + dc;
      while (inb(rr, cc)) {
        const ch = b[rr * 8 + cc];
        if (ch !== ".") { if (ch === X || ch === Q) return true; break; }
        rr += dr; cc += dc;
      }
    }
  }
  return false;
}

/** Pseudo-legal moves (may leave own king in check). Castling already checks the king's path. */
function pseudo(b, color, castle, ep, capsOnly = false) {
  const out = [];
  const add = (from, to, extra) => out.push(extra ? { from, to, ...extra } : { from, to });
  for (let i = 0; i < 64; i++) {
    const ch = b[i];
    if (ch === "." || colorOf(ch) !== color) continue;
    const t = typeOf(ch), r = i >> 3, c = i & 7;
    if (t === "p") {
      const dir = color === 0 ? -1 : 1, home = color === 0 ? 6 : 1, last = color === 0 ? 0 : 7, r1 = r + dir;
      const push = (to, extra) => {
        if ((to >> 3) === last) for (const pr of PROMOS) add(i, to, { ...extra, promo: pr });
        else add(i, to, extra);
      };
      if (inb(r1, c) && b[r1 * 8 + c] === ".") {
        if (!capsOnly || r1 === last) push(r1 * 8 + c);
        const r2 = r + 2 * dir;
        if (!capsOnly && r === home && b[r2 * 8 + c] === ".") add(i, r2 * 8 + c);
      }
      for (const dc of [-1, 1]) {
        const cc = c + dc;
        if (!inb(r1, cc)) continue;
        const j = r1 * 8 + cc;
        if (b[j] !== "." && colorOf(b[j]) === 1 - color) push(j);
        else if (j === ep && b[j] === ".") add(i, j, { ep: true });
      }
    } else if (t === "n" || t === "k") {
      for (const [dr, dc] of t === "n" ? KN : KG) {
        if (!inb(r + dr, c + dc)) continue;
        const j = (r + dr) * 8 + c + dc;
        if (b[j] === "." ? !capsOnly : colorOf(b[j]) !== color) add(i, j);
      }
      if (t === "k" && !capsOnly && castle) {
        const op = 1 - color;
        if (color === 0 && i === 60 && !attacked(b, 60, op)) {
          if (castle.includes("K") && b[61] === "." && b[62] === "." && b[63] === "R" && !attacked(b, 61, op) && !attacked(b, 62, op)) add(60, 62, { castle: true });
          if (castle.includes("Q") && b[59] === "." && b[58] === "." && b[57] === "." && b[56] === "R" && !attacked(b, 59, op) && !attacked(b, 58, op)) add(60, 58, { castle: true });
        }
        if (color === 1 && i === 4 && !attacked(b, 4, op)) {
          if (castle.includes("k") && b[5] === "." && b[6] === "." && b[7] === "r" && !attacked(b, 5, op) && !attacked(b, 6, op)) add(4, 6, { castle: true });
          if (castle.includes("q") && b[3] === "." && b[2] === "." && b[1] === "." && b[0] === "r" && !attacked(b, 3, op) && !attacked(b, 2, op)) add(4, 2, { castle: true });
        }
      }
    } else {
      const dirs = t === "b" ? DIAG : t === "r" ? ORTH : [...DIAG, ...ORTH];
      for (const [dr, dc] of dirs) {
        let rr = r + dr, cc = c + dc;
        while (inb(rr, cc)) {
          const j = rr * 8 + cc, ch2 = b[j];
          if (ch2 === ".") { if (!capsOnly) add(i, j); }
          else { if (colorOf(ch2) !== color) add(i, j); break; }
          rr += dr; cc += dc;
        }
      }
    }
  }
  return out;
}

// Mutating make/unmake on an array board (used by legality checks and the search).
function doMove(b, m) {
  const ch = b[m.from];
  let capSq = m.to, cap = b[m.to];
  if (m.ep) { capSq = (m.from & ~7) | (m.to & 7); cap = b[capSq]; b[capSq] = "."; }
  b[m.to] = m.promo ? (colorOf(ch) === 0 ? m.promo.toUpperCase() : m.promo) : ch;
  b[m.from] = ".";
  let rook = null;
  if (m.castle) { rook = ROOK[m.to]; b[rook.to] = b[rook.from]; b[rook.from] = "."; }
  return { ch, cap, capSq, rook };
}
function undoMove(b, m, u) {
  b[m.from] = u.ch; b[m.to] = ".";
  if (u.cap !== ".") b[u.capSq] = u.cap;
  if (u.rook) { b[u.rook.from] = b[u.rook.to]; b[u.rook.to] = "."; }
}
function nextCastle(castle, m, ch) {
  if (!castle) return castle;
  if (ch === "K") castle = castle.replace(/[KQ]/g, "");
  if (ch === "k") castle = castle.replace(/[kq]/g, "");
  for (const sq of [m.from, m.to]) {
    const f = { 63: "K", 56: "Q", 7: "k", 0: "q" }[sq];
    if (f) castle = castle.replace(f, "");
  }
  return castle;
}
const kingOf = (b, color) => b.indexOf(color === 0 ? "K" : "k");

/** All legal moves for the side to move (promotions listed once per piece choice). */
export function legalMoves(p) {
  const b = [...p.board], out = [];
  for (const m of pseudo(b, p.turn, p.castle, p.ep)) {
    const u = doMove(b, m);
    if (!attacked(b, kingOf(b, p.turn), 1 - p.turn)) out.push(m);
    undoMove(b, m, u);
  }
  return out;
}

export const inCheck = (p, color = p.turn) => {
  const k = kingOf(p.board, color);
  return k >= 0 && attacked(p.board, k, 1 - color);
};

/** Apply a legal move. Returns { pos, info } where info has cap, capSq, rook, promo, san, check, mate. */
export function play(p, m) {
  const san = toSAN(p, m);
  const b = [...p.board];
  const u = doMove(b, m);
  const t = typeOf(u.ch);
  const pos = {
    board: b.join(""), turn: 1 - p.turn, castle: nextCastle(p.castle, m, u.ch),
    ep: t === "p" && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : -1,
    half: t === "p" || u.cap !== "." ? 0 : p.half + 1,
    full: p.full + (p.turn === 1 ? 1 : 0),
  };
  const check = inCheck(pos);
  const mate = check && legalMoves(pos).length === 0;
  return {
    pos,
    info: { cap: u.cap === "." ? "" : u.cap, capSq: u.capSq, rook: u.rook, promo: m.promo || "", san: san + (mate ? "#" : check ? "+" : ""), check, mate },
  };
}

function toSAN(p, m) {
  if (m.castle) return (m.to & 7) === 6 ? "O-O" : "O-O-O";
  const ch = p.board[m.from], t = typeOf(ch);
  const cap = p.board[m.to] !== "." || m.ep;
  if (t === "p") return (cap ? "abcdefgh"[m.from & 7] + "x" : "") + sqName(m.to) + (m.promo ? "=" + m.promo.toUpperCase() : "");
  const rivals = legalMoves(p).filter((x) => x.to === m.to && x.from !== m.from && p.board[x.from] === ch);
  let dis = "";
  if (rivals.length) {
    const sameFile = rivals.some((x) => (x.from & 7) === (m.from & 7));
    const sameRank = rivals.some((x) => (x.from >> 3) === (m.from >> 3));
    dis = !sameFile ? sqName(m.from)[0] : !sameRank ? sqName(m.from)[1] : sqName(m.from);
  }
  return t.toUpperCase() + dis + (cap ? "x" : "") + sqName(m.to);
}

export const toUCI = (m) => sqName(m.from) + sqName(m.to) + (m.promo || "");
/** Find the legal move matching a UCI string like "e7e8q", or null. */
export function fromUCI(p, uci) {
  const from = sqIndex(uci.slice(0, 2)), to = sqIndex(uci.slice(2, 4)), promo = uci[4] || undefined;
  return legalMoves(p).find((m) => m.from === from && m.to === to && (m.promo || undefined) === promo) || null;
}

/** Repetition key: placement + side + castling + en passant (only when a capture is actually possible). */
export function posKey(p) {
  const epReal = p.ep >= 0 && legalMoves(p).some((m) => m.ep);
  return `${p.board}${p.turn}${p.castle}${epReal ? p.ep : ""}`;
}

export function insufficient(board) {
  const minors = [];
  for (let i = 0; i < 64; i++) {
    const t = board[i] === "." ? "" : typeOf(board[i]);
    if (t === "p" || t === "r" || t === "q") return false;
    if (t === "b" || t === "n") minors.push({ t, sq: i, c: colorOf(board[i]) });
  }
  if (minors.length <= 1) return true;
  // only bishops, all on the same square color
  if (minors.every((m) => m.t === "b")) {
    const shade = (sq) => ((sq >> 3) + (sq & 7)) % 2;
    return minors.every((m) => shade(m.sq) === shade(minors[0].sq));
  }
  return false;
}

/**
 * Game result for a position. `reps` = keys of earlier positions since the last capture/pawn move.
 * Returns null while play goes on, else { result: "mate"|"stalemate"|"repetition"|"fifty"|"material", winner: 0|1|null }.
 */
export function outcome(p, reps = []) {
  if (!legalMoves(p).length) return inCheck(p) ? { result: "mate", winner: 1 - p.turn } : { result: "stalemate", winner: null };
  if (insufficient(p.board)) return { result: "material", winner: null };
  if (p.half >= 100) return { result: "fifty", winner: null };
  const k = posKey(p);
  if (reps.filter((x) => x === k).length >= 2) return { result: "repetition", winner: null };
  return null;
}

// ---------------- computer player ----------------
const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
// Piece-square tables from White's point of view, a8 first (Simplified Evaluation Function).
const PST = {
  p: [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5,
    0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
  n: [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30,
    -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
  b: [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10,
    -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
  r: [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
  q: [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5,
    0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
  k: [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30,
    -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
  ke: [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30,
    -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50],
};

/** Static score in centipawns from `color`'s point of view. */
export function evaluate(b, color) {
  let mat = 0;
  for (let i = 0; i < 64; i++) { const ch = b[i]; if (ch !== "." && ch !== "p" && ch !== "P" && ch !== "k" && ch !== "K") mat += VAL[typeOf(ch)]; }
  const endgame = mat <= 2600;
  let s = 0;
  for (let i = 0; i < 64; i++) {
    const ch = b[i];
    if (ch === ".") continue;
    const t = typeOf(ch), c = colorOf(ch);
    const idx = c === 0 ? i : i ^ 56;
    const v = VAL[t] + (t === "k" && endgame ? PST.ke[idx] : PST[t][idx]);
    s += c === color ? v : -v;
  }
  return s;
}

const MATE = 100000;
class Abort extends Error {}

function order(b, ms, first) {
  const sc = (m) => {
    if (first && m.from === first.from && m.to === first.to && m.promo === first.promo) return 1e6;
    let s = 0;
    if (b[m.to] !== ".") s += 10 * VAL[typeOf(b[m.to])] - VAL[typeOf(b[m.from])] + 1000;
    if (m.promo) s += VAL[m.promo] + 900;
    return s;
  };
  return ms.map((m) => [sc(m), m]).sort((a, b2) => b2[0] - a[0]).map((x) => x[1]);
}

function searcher(deadline) {
  let nodes = 0;
  const tick = () => { if ((++nodes & 1023) === 0 && Date.now() > deadline) throw new Abort(); };

  function quiesce(S, alpha, beta, qd) {
    tick();
    const stand = evaluate(S.b, S.turn);
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    if (qd > 6) return stand;
    for (const m of order(S.b, pseudo(S.b, S.turn, S.castle, S.ep, true))) {
      const u = doMove(S.b, m);
      if (attacked(S.b, kingOf(S.b, S.turn), 1 - S.turn)) { undoMove(S.b, m, u); continue; }
      const pe = S.ep; S.ep = -1; S.turn ^= 1;
      const sc = -quiesce(S, -beta, -alpha, qd + 1);
      S.turn ^= 1; S.ep = pe; undoMove(S.b, m, u);
      if (sc >= beta) return sc;
      if (sc > alpha) alpha = sc;
    }
    return alpha;
  }

  function negamax(S, depth, alpha, beta, ply) {
    tick();
    const checked = attacked(S.b, kingOf(S.b, S.turn), 1 - S.turn);
    if (depth <= 0 && !checked) return quiesce(S, alpha, beta, 0);
    let legal = 0, best = -Infinity;
    for (const m of order(S.b, pseudo(S.b, S.turn, S.castle, S.ep))) {
      const u = doMove(S.b, m);
      if (attacked(S.b, kingOf(S.b, S.turn), 1 - S.turn)) { undoMove(S.b, m, u); continue; }
      legal++;
      const pc = S.castle, pe = S.ep;
      S.castle = nextCastle(S.castle, m, u.ch);
      S.ep = typeOf(u.ch) === "p" && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : -1;
      S.turn ^= 1;
      const sc = -negamax(S, depth - 1, -beta, -alpha, ply + 1);
      S.turn ^= 1; S.castle = pc; S.ep = pe; undoMove(S.b, m, u);
      if (sc > best) best = sc;
      if (sc > alpha) alpha = sc;
      if (alpha >= beta) break;
    }
    if (!legal) return checked ? -MATE + ply : 0;
    return best;
  }

  /** Scores every root move at `depth`. */
  function root(p, ms, depth, first) {
    const S = { b: [...p.board], turn: p.turn, castle: p.castle, ep: p.ep };
    const out = [];
    let alpha = -Infinity;
    for (const m of order(S.b, ms, first)) {
      const u = doMove(S.b, m);
      const pc = S.castle, pe = S.ep;
      S.castle = nextCastle(S.castle, m, u.ch);
      S.ep = typeOf(u.ch) === "p" && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : -1;
      S.turn ^= 1;
      // full window for every root move so the scores can be compared (and noised) fairly
      const sc = -negamax(S, depth - 1, -Infinity, Infinity, 1);
      S.turn ^= 1; S.castle = pc; S.ep = pe; undoMove(S.b, m, u);
      out.push({ m, sc });
      if (sc > alpha) alpha = sc;
    }
    return out;
  }
  return { root };
}

const LEVEL = {
  easy: { depth: 1, noise: 220, random: 0.2, ms: 400 },
  medium: { depth: 2, noise: 45, random: 0, ms: 900 },
  hard: { depth: 5, noise: 6, random: 0, ms: 1100 },
};

/**
 * Pick a move for the side to move. `reps` (earlier position keys) lets a winning bot avoid repeating.
 * Easy blunders now and then, Medium looks 2 plies ahead, Hard searches as deep as ~1s allows.
 */
export function bestMove(p, level = "medium", rng = Math.random, reps = []) {
  const ms = legalMoves(p);
  if (!ms.length) return null;
  if (ms.length === 1) return ms[0];
  const L = LEVEL[level] || LEVEL.medium;
  if (rng() < L.random) return ms[Math.floor(rng() * ms.length)];
  const { root } = searcher(Date.now() + L.ms);
  let scored = null, first = null;
  for (let d = 1; d <= L.depth; d++) {
    try {
      const s = root(p, ms, d, first);
      scored = s;
      first = s.reduce((a, b) => (b.sc > a.sc ? b : a)).m;
      if (Math.abs(s.find((x) => x.m === first).sc) > MATE - 100) break; // found a mate
    } catch (e) {
      if (!(e instanceof Abort)) throw e;
      break;
    }
  }
  if (!scored) return ms[0];
  // Don't walk into a draw by repetition when ahead.
  const seen = new Set(reps);
  let best = null, bestSc = -Infinity;
  for (const { m, sc } of scored) {
    let v = sc + (Math.abs(sc) > MATE - 100 ? 0 : (rng() - 0.5) * 2 * L.noise);
    if (sc > 50 && seen.size && seen.has(posKey(play(p, m).pos))) v -= 300;
    if (v > bestSc) { bestSc = v; best = m; }
  }
  return best;
}

/** Bot's answer to a draw offer: takes it only when it's clearly worse. */
export function botWantsDraw(p, color) {
  return evaluate(p.board, color) < -150;
}
