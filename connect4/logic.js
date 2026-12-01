// Pure Connect 4 rules + computer player. No Firebase, no DOM.
//
// 7 columns × 6 rows. Players take turns dropping a disc into a column; it falls to the lowest
// empty spot. First to line up four in a row (across, down or diagonal) wins. Full board = draw.
//
// Board: 42-char string, index = row * 7 + col, row 0 = top. "." empty, "0" = order[0] (red), "1" = order[1] (yellow).

export const ROWS = 6, COLS = 7;
const EMPTY = ".".repeat(ROWS * COLS);
const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1]];
const idx = (r, c) => r * COLS + c;

/**
 * players: [{uid, name, score?}] — `score` is carried over by "Play again" so the series tally survives.
 * The previous game's loser (or the other player after a draw) goes first; the very first game is random.
 */
export function newState(players, options = {}, rng = Math.random) {
  const ps = players.slice(0, 2);
  let order = ps.map((p) => p.uid);
  const carried = ps.some((p) => p.score);
  const nextFirst = ps.find((p) => p.first);
  if (nextFirst) order = [nextFirst.uid, ...order.filter((u) => u !== nextFirst.uid)];
  else if (rng() < 0.5) order.reverse();
  return {
    order,
    names: Object.fromEntries(ps.map((p) => [p.uid, p.name])),
    score: Object.fromEntries(ps.map((p) => [p.uid, carried ? p.score || 0 : 0])),
    draws: carried ? ps[0].draws || 0 : 0,
    game: carried ? (ps[0].game || 1) : 1,
    board: EMPTY, turn: 0, ply: 0, last: null,
    finished: false, winner: null, draw: false, line: [], how: null,
  };
}

/** Firebase drops empty strings/arrays and nulls; restore them. */
export function normalize(s) {
  s.names = s.names || {};
  s.score = s.score || {};
  for (const u of s.order || []) s.score[u] = s.score[u] || 0;
  s.draws = s.draws || 0;
  s.game = s.game || 1;
  s.board = s.board || EMPTY;
  s.turn = s.turn || 0;
  s.ply = s.ply || 0;
  s.last = s.last || null;
  s.finished = !!s.finished;
  s.winner = s.winner || null;
  s.draw = !!s.draw;
  s.line = s.line || [];
  s.how = s.how || null;
  return s;
}

/** Row a disc dropped in column c would land in, or -1 if the column is full. */
export function landingRow(board, c) {
  for (let r = ROWS - 1; r >= 0; r--) if (board[idx(r, c)] === ".") return r;
  return -1;
}

export const openCols = (board) => [...Array(COLS).keys()].filter((c) => board[c] === ".");

/** If the disc at (r,c) completes four or more, return those cells; else null. */
export function lineThrough(board, r, c) {
  const p = board[idx(r, c)];
  if (p === ".") return null;
  for (const [dr, dc] of DIRS) {
    const cells = [idx(r, c)];
    for (const sgn of [1, -1]) {
      let rr = r + dr * sgn, cc = c + dc * sgn;
      while (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS && board[idx(rr, cc)] === p) {
        cells.push(idx(rr, cc)); rr += dr * sgn; cc += dc * sgn;
      }
    }
    if (cells.length >= 4) return cells.sort((a, b) => a - b);
  }
  return null;
}

const put = (board, i, ch) => board.slice(0, i) + ch + board.slice(i + 1);

/** Drop a disc for player u in column c. Returns the new state, or undefined if not allowed. */
export function drop(s, u, c) {
  normalize(s);
  if (s.finished || s.order[s.turn] !== u) return undefined;
  if (!(c >= 0 && c < COLS)) return undefined;
  const r = landingRow(s.board, c);
  if (r < 0) return undefined;
  const i = idx(r, c);
  s.board = put(s.board, i, String(s.turn));
  s.ply += 1;
  s.last = { r, c, i, p: s.turn, n: s.ply };
  const line = lineThrough(s.board, r, c);
  if (line) {
    s.finished = true; s.winner = u; s.line = line; s.how = "four";
    s.score[u] = (s.score[u] || 0) + 1;
  } else if (!s.board.includes(".")) {
    s.finished = true; s.draw = true; s.how = "full";
    s.draws += 1;
  } else {
    s.turn = 1 - s.turn;
  }
  return s;
}

export function resign(s, u) {
  normalize(s);
  if (s.finished || !s.order.includes(u)) return undefined;
  const w = s.order.find((x) => x !== u);
  s.finished = true; s.winner = w; s.how = "resign";
  s.score[w] = (s.score[w] || 0) + 1;
  return s;
}

/** Players list for "Play again": keeps the tally and lets the loser go first. */
export function rematchPlayers(s) {
  normalize(s);
  const first = s.draw || !s.winner ? s.order[1] : s.order.find((u) => u !== s.winner);
  return s.order.map((uid) => ({
    uid, name: s.names[uid], score: s.score[uid] || 0, draws: s.draws, game: s.game + 1, first: uid === first,
  }));
}

/** Columns where player p ("0"/"1") would win right now. */
export function winningCols(board, p) {
  const out = [];
  for (const c of openCols(board)) {
    const r = landingRow(board, c);
    if (lineThrough(put(board, idx(r, c), p), r, c)) out.push(c);
  }
  return out;
}

// ---------------- computer player ----------------

const ORDER = [3, 2, 4, 1, 5, 0, 6]; // try the middle first: better pruning, better play

function scoreWindow(a, b, cc, d, me, op) {
  let m = 0, o = 0, e = 0;
  for (const x of [a, b, cc, d]) { if (x === me) m++; else if (x === op) o++; else e++; }
  if (m === 4) return 1000;
  if (m === 3 && e === 1) return 6;
  if (m === 2 && e === 2) return 2;
  if (o === 3 && e === 1) return -5;
  if (o === 2 && e === 2) return -1;
  return 0;
}

function evaluate(board, me) {
  const op = me === "0" ? "1" : "0";
  let score = 0;
  for (let r = 0; r < ROWS; r++) if (board[idx(r, 3)] === me) score += 3; else if (board[idx(r, 3)] === op) score -= 3;
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    for (const [dr, dc] of DIRS) {
      const r3 = r + dr * 3, c3 = c + dc * 3;
      if (r3 < 0 || r3 >= ROWS || c3 < 0 || c3 >= COLS) continue;
      score += scoreWindow(board[idx(r, c)], board[idx(r + dr, c + dc)], board[idx(r + 2 * dr, c + 2 * dc)], board[idx(r3, c3)], me, op);
    }
  }
  return score;
}

const WIN = 100000;
function negamax(board, depth, alpha, beta, me, op, deadline) {
  const cols = ORDER.filter((c) => board[c] === ".");
  if (!cols.length) return 0;
  // immediate win?
  for (const c of cols) {
    const r = landingRow(board, c);
    if (lineThrough(put(board, idx(r, c), me), r, c)) return WIN + depth;
  }
  if (depth === 0 || Date.now() > deadline) return evaluate(board, me);
  let best = -Infinity;
  for (const c of cols) {
    const r = landingRow(board, c);
    const v = -negamax(put(board, idx(r, c), me), depth - 1, -beta, -alpha, op, me, deadline);
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}

/** Pick a column for player p on this board. */
export function chooseCol(board, p, level = "medium", rng = Math.random) {
  const op = p === "0" ? "1" : "0";
  const cols = openCols(board);
  if (!cols.length) return -1;
  const wins = winningCols(board, p);
  const blocks = winningCols(board, op);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];

  if (level === "easy") {
    if (wins.length && rng() < 0.75) return pick(wins);
    if (blocks.length && rng() < 0.5) return pick(blocks);
    // random, leaning a little toward the middle
    const weighted = cols.flatMap((c) => Array(4 - Math.abs(3 - c)).fill(c));
    return pick(weighted);
  }

  if (wins.length) return wins[0];
  if (blocks.length) return blocks[0];

  // Don't hand the opponent a win by playing directly under their winning spot.
  const safe = cols.filter((c) => {
    const r = landingRow(board, c);
    return !winningCols(put(board, idx(r, c), p), op).length;
  });
  const choices = safe.length ? safe : cols;

  const depth = level === "hard" ? 8 : 4;
  const deadline = Date.now() + (level === "hard" ? 900 : 300);
  let best = -Infinity, bestCols = [];
  for (const c of ORDER.filter((x) => choices.includes(x))) {
    const r = landingRow(board, c);
    let v = -negamax(put(board, idx(r, c), p), depth - 1, -Infinity, Infinity, op, p, deadline);
    if (level === "medium") v += (rng() - 0.5) * 6; // a little personality
    if (v > best + 1e-9) { best = v; bestCols = [c]; } else if (Math.abs(v - best) < 1e-9) bestCols.push(c);
  }
  return bestCols.length ? (level === "hard" ? bestCols[0] : pick(bestCols)) : pick(choices);
}

export function botMove(s, u, level = "medium", rng = Math.random) {
  normalize(s);
  if (s.finished || s.order[s.turn] !== u) return undefined;
  const c = chooseCol(s.board, String(s.turn), level, rng);
  if (c < 0) return undefined;
  return drop(s, u, c);
}
