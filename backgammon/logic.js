// Pure Backgammon rules + computer player. No Firebase, no DOM.
//
// Board: `pts` is 24 signed counts, index 0..23. Positive = White (order[0]), negative = Black (order[1]).
// White moves from 23 down to 0 (home board 0-5) and bears off below 0.
// Black moves from 0 up to 23 (home board 18-23) and bears off above 23.
// Moves are { from, to, die } where from is 0..23 or "bar" and to is 0..23 or "off".
//
// Rules: standard backgammon. You must use as many dice as possible; if only one die can be used,
// it must be the larger one when possible. Doubles move four times. Gammon = 2x, backgammon = 3x.
// Optional doubling cube (match play only) with the Crawford rule.

export const START = [-2, 0, 0, 0, 0, 5, 0, 3, 0, 0, 0, -5, 5, 0, 0, 0, -3, 0, -5, 0, 0, 0, 0, 2];
const SGN = [1, -1];

/** Index of a player's relative point r (r = distance from bearing off - 1; 24 = bar). */
export const absIdx = (c, r) => (c === 0 ? r : 23 - r);
export const relIdx = (c, i) => (c === 0 ? i : 23 - i);

// ---------------- state ----------------
export function newState(players, options = {}, rng = Math.random) {
  const order = players.slice(0, 2).map((p) => p.uid);
  if (rng() < 0.5) order.reverse(); // random colors; order[0] is White
  const matchLen = Math.max(1, Number(options.match) || 1);
  const s = {
    order, names: Object.fromEntries(players.map((p) => [p.uid, p.name])),
    matchLen, useCube: options.cube !== false && matchLen > 1,
    score: [0, 0], gameN: 0, crawford: false, crawfordUsed: false,
    finished: false, winner: null, how: null,
  };
  return startGame(s, rng);
}

function startGame(s, rng = Math.random) {
  let a, b;
  do { a = 1 + Math.floor(rng() * 6); b = 1 + Math.floor(rng() * 6); } while (a === b);
  Object.assign(s, {
    pts: START.slice(), bar: [0, 0], off: [0, 0],
    turn: a > b ? 0 : 1, phase: "move",
    dice: [a, b], rolled: [a, b], rollN: (s.rollN || 0) + 1, stuck: 0,
    opening: [a, b], start: null, moves: [], stepN: (s.stepN || 0) + 1, last: null,
    cube: 1, cubeOwner: -1, result: null, gameN: (s.gameN || 0) + 1,
    log: { c: a > b ? 0 : 1, text: `won the opening roll ${Math.max(a, b)}–${Math.min(a, b)}` },
  });
  return s;
}

/** Firebase drops empty arrays and nulls; restore them. */
export function normalize(s) {
  s.names = s.names || {};
  s.matchLen = s.matchLen || 1;
  s.useCube = !!s.useCube;
  s.score = [(s.score && s.score[0]) || 0, (s.score && s.score[1]) || 0];
  s.crawford = !!s.crawford; s.crawfordUsed = !!s.crawfordUsed;
  const p = s.pts || [];
  s.pts = Array.from({ length: 24 }, (_, i) => p[i] || 0);
  s.bar = [(s.bar && s.bar[0]) || 0, (s.bar && s.bar[1]) || 0];
  s.off = [(s.off && s.off[0]) || 0, (s.off && s.off[1]) || 0];
  s.turn = s.turn || 0;
  s.phase = s.phase || "roll";
  s.dice = s.dice || [];
  s.rolled = s.rolled || [];
  s.rollN = s.rollN || 0;
  s.stuck = s.stuck || 0;
  s.opening = s.opening || null;
  s.moves = s.moves || [];
  if (s.start) {
    const sp = s.start.pts || [];
    s.start = {
      pts: Array.from({ length: 24 }, (_, i) => sp[i] || 0),
      bar: [(s.start.bar && s.start.bar[0]) || 0, (s.start.bar && s.start.bar[1]) || 0],
      off: [(s.start.off && s.start.off[0]) || 0, (s.start.off && s.start.off[1]) || 0],
      dice: s.start.dice || [],
    };
  } else s.start = null;
  s.stepN = s.stepN || 0;
  s.last = s.last || null;
  if (s.last) s.last.hit = !!s.last.hit;
  s.cube = s.cube || 1;
  s.cubeOwner = s.cubeOwner ?? -1;
  s.result = s.result || null;
  s.gameN = s.gameN || 1;
  s.finished = !!s.finished; s.winner = s.winner || null; s.how = s.how || null;
  s.log = s.log || null;
  return s;
}

// ---------------- move generation ----------------
const posOf = (s) => ({ pts: s.pts, bar: s.bar, off: s.off });
const keyOf = (p) => p.pts.join(",") + "|" + p.bar.join(",") + "|" + p.off.join(",");
const own = (p, c, i) => p.pts[i] * SGN[c]; // >0 mine, <0 theirs

/** Is every one of c's checkers in the home board (none on the bar)? */
function allHome(p, c) {
  if (p.bar[c]) return false;
  for (let r = 6; r < 24; r++) if (own(p, c, absIdx(c, r)) > 0) return false;
  return true;
}

/** Single-die moves for player c with die d. */
export function stepMoves(p, c, d) {
  const out = [];
  if (p.bar[c] > 0) {
    const t = absIdx(c, 24 - d);
    if (own(p, c, t) >= -1) out.push({ from: "bar", to: t, die: d });
    return out;
  }
  const home = allHome(p, c);
  let highest = -1; // highest relative point holding my checker
  for (let r = 23; r >= 0; r--) if (own(p, c, absIdx(c, r)) > 0) { highest = r; break; }
  for (let r = highest; r >= 0; r--) {
    const i = absIdx(c, r);
    if (own(p, c, i) <= 0) continue;
    const tr = r - d;
    if (tr >= 0) {
      const t = absIdx(c, tr);
      if (own(p, c, t) >= -1) out.push({ from: i, to: t, die: d });
    } else if (home && (tr === -1 || r === highest)) {
      out.push({ from: i, to: "off", die: d });
    }
  }
  return out;
}

/** Apply one move; returns a new position plus whether it hit. */
export function applyStep(p, c, m) {
  const n = { pts: p.pts.slice(), bar: p.bar.slice(), off: p.off.slice(), hit: false };
  const g = SGN[c];
  if (m.from === "bar") n.bar[c]--; else n.pts[m.from] -= g;
  if (m.to === "off") n.off[c]++;
  else {
    if (n.pts[m.to] * g === -1) { n.pts[m.to] = 0; n.bar[1 - c]++; n.hit = true; }
    n.pts[m.to] += g;
  }
  return n;
}

const without = (dice, k) => dice.slice(0, k).concat(dice.slice(k + 1));

function maxDepth(p, c, dice, memo) {
  if (!dice.length) return 0;
  const key = keyOf(p) + "#" + dice.join("");
  if (memo.has(key)) return memo.get(key);
  let best = 0;
  const tried = new Set();
  for (let k = 0; k < dice.length && best < dice.length; k++) {
    if (tried.has(dice[k])) continue;
    tried.add(dice[k]);
    for (const m of stepMoves(p, c, dice[k])) {
      best = Math.max(best, 1 + maxDepth(applyStep(p, c, m), c, without(dice, k), memo));
      if (best === dice.length) break;
    }
  }
  memo.set(key, best);
  return best;
}

/** Legal single steps right now (each is the start of a maximal play). */
export function legalSteps(s) {
  if (s.phase !== "move" || !s.dice.length) return [];
  const p = posOf(s), c = s.turn, memo = new Map();
  const cands = [];
  const tried = new Set();
  s.dice.forEach((d, k) => {
    if (tried.has(d)) return;
    tried.add(d);
    for (const m of stepMoves(p, c, d)) cands.push({ ...m, depth: 1 + maxDepth(applyStep(p, c, m), c, without(s.dice, k), memo) });
  });
  if (!cands.length) return [];
  const L = Math.max(...cands.map((m) => m.depth));
  let ok = cands.filter((m) => m.depth === L);
  // Only one die playable out of two different dice: must play the larger if it can be played.
  if (L === 1 && s.dice.length === 2 && s.dice[0] !== s.dice[1]) {
    const big = Math.max(...ok.map((m) => m.die));
    ok = ok.filter((m) => m.die === big);
  }
  return ok.map(({ from, to, die }) => ({ from, to, die }));
}

/** All distinct end positions of a full legal play: [{ moves, pos }]. */
export function endPlays(s) {
  const c = s.turn, out = new Map();
  let L = 0;
  const seen = new Set();
  const walk = (p, dice, moves) => {
    const k0 = keyOf(p) + "#" + dice.join("");
    if (seen.has(k0)) return;
    seen.add(k0);
    let any = false;
    const tried = new Set();
    dice.forEach((d, k) => {
      if (tried.has(d)) return;
      tried.add(d);
      for (const m of stepMoves(p, c, d)) { any = true; walk(applyStep(p, c, m), without(dice, k), [...moves, m]); }
    });
    if (!any) {
      if (moves.length > L) { L = moves.length; out.clear(); }
      if (moves.length === L) {
        const k = keyOf(p);
        if (!out.has(k)) out.set(k, { moves, pos: p });
      }
    }
  };
  walk(posOf(s), s.dice.slice(), []);
  let plays = [...out.values()];
  if (L === 1 && s.dice.length === 2 && s.dice[0] !== s.dice[1]) {
    const big = Math.max(...plays.map((x) => x.moves[0].die));
    plays = plays.filter((x) => x.moves[0].die === big);
  }
  return plays;
}

// ---------------- helpers for display ----------------
export function pipCount(p, c) {
  let n = p.bar[c] * 25;
  for (let i = 0; i < 24; i++) { const k = own(p, c, i); if (k > 0) n += k * (relIdx(c, i) + 1); }
  return n;
}

export const canDouble = (s) =>
  s.useCube && !s.crawford && !s.finished && s.phase === "roll" &&
  (s.cubeOwner === -1 || s.cubeOwner === s.turn) &&
  s.score[s.turn] + s.cube < s.matchLen; // a dead cube can't be turned

/** Would winning now be a gammon (2) or backgammon (3) for c? */
export function winKind(p, c) {
  const o = 1 - c;
  if (p.off[o] > 0) return 1;
  if (p.bar[o] > 0) return 3;
  for (let r = 0; r < 6; r++) if (own(p, o, absIdx(c, r)) > 0) return 3; // loser checker in winner's home
  return 2;
}

// ---------------- actions ----------------
export function roll(s, uid, rng = Math.random) {
  normalize(s);
  if (s.finished || s.phase !== "roll" || s.order[s.turn] !== uid) return undefined;
  const a = 1 + Math.floor(rng() * 6), b = 1 + Math.floor(rng() * 6);
  s.rolled = [a, b];
  s.dice = a === b ? [a, a, a, a] : [a, b];
  s.rollN += 1;
  s.phase = "move";
  s.opening = null;
  s.moves = []; s.start = null;
  if (!legalSteps(s).length) {
    s.stuck = s.rollN;
    s.log = { c: s.turn, text: `rolled ${a}–${b} — no moves, turn passes` };
    s.turn = 1 - s.turn; s.phase = "roll"; s.dice = [];
  } else {
    s.log = { c: s.turn, text: `rolled ${a}–${b}` };
  }
  return s;
}

export function move(s, uid, from, to) {
  normalize(s);
  if (s.finished || s.phase !== "move" || s.order[s.turn] !== uid) return undefined;
  const opts = legalSteps(s).filter((m) => m.from === from && m.to === to);
  if (!opts.length) return undefined;
  const m = opts.reduce((a, b) => (b.die < a.die ? b : a)); // same move with either die: spend the smaller
  const c = s.turn;
  if (!s.moves.length) s.start = { pts: s.pts.slice(), bar: s.bar.slice(), off: s.off.slice(), dice: s.dice.slice() };
  const n = applyStep(posOf(s), c, m);
  s.pts = n.pts; s.bar = n.bar; s.off = n.off;
  s.dice = without(s.dice, s.dice.indexOf(m.die));
  s.moves.push({ from: m.from, to: m.to, die: m.die, hit: n.hit });
  s.stepN += 1;
  s.last = { n: s.stepN, c, from: m.from, to: m.to, hit: n.hit };
  if (s.off[c] === 15) endGame(s, c, ["", "single", "gammon", "backgammon"][winKind(s, c)], s.cube * winKind(s, c));
  return s;
}

/** Take back this turn's moves. */
export function undo(s, uid) {
  normalize(s);
  if (s.finished || s.phase !== "move" || s.order[s.turn] !== uid || !s.start) return undefined;
  Object.assign(s, { pts: s.start.pts, bar: s.start.bar, off: s.start.off, dice: s.start.dice });
  s.start = null; s.moves = []; s.stepN += 1;
  s.last = { n: s.stepN, undo: true };
  return s;
}

/** Finish the turn once no more dice can be played. */
export function done(s, uid) {
  normalize(s);
  if (s.finished || s.phase !== "move" || s.order[s.turn] !== uid || legalSteps(s).length) return undefined;
  const c = s.turn;
  const hits = s.moves.filter((m) => m.hit).length;
  s.log = { c, text: s.moves.length ? `played ${s.rolled.join("–")}${hits ? ` and hit${hits > 1 ? ` ×${hits}` : ""}` : ""}` : `couldn't play ${s.rolled.join("–")}` };
  s.turn = 1 - c; s.phase = "roll"; s.dice = []; s.moves = []; s.start = null; s.opening = null;
  return s;
}

export function double(s, uid) {
  normalize(s);
  if (!canDouble(s) || s.order[s.turn] !== uid) return undefined;
  s.phase = "double";
  s.log = { c: s.turn, text: `offers the cube at ${s.cube * 2}` };
  return s;
}

export function take(s, uid) {
  normalize(s);
  const r = 1 - s.turn;
  if (s.finished || s.phase !== "double" || s.order[r] !== uid) return undefined;
  s.cube *= 2; s.cubeOwner = r; s.phase = "roll";
  s.log = { c: r, text: `took — cube is now ${s.cube}` };
  return s;
}

export function drop(s, uid) {
  normalize(s);
  const r = 1 - s.turn;
  if (s.finished || s.phase !== "double" || s.order[r] !== uid) return undefined;
  s.log = { c: r, text: "passed the cube" };
  endGame(s, s.turn, "drop", s.cube);
  return s;
}

function endGame(s, wc, kind, pts) {
  s.score[wc] += pts;
  s.result = { c: wc, kind, pts };
  s.dice = []; s.moves = []; s.start = null;
  if (s.score[wc] >= s.matchLen) {
    s.finished = true; s.winner = s.order[wc]; s.how = kind; s.phase = "over";
    return;
  }
  s.phase = "gameover";
  if (s.crawfordUsed) s.crawford = false;
  else if (s.score.some((x) => x === s.matchLen - 1)) { s.crawford = true; s.crawfordUsed = true; }
}

export function nextGame(s, uid, rng = Math.random) {
  normalize(s);
  if (s.finished || s.phase !== "gameover" || !s.order.includes(uid)) return undefined;
  return startGame(s, rng);
}

export function resign(s, uid) {
  normalize(s);
  if (s.finished || !s.order.includes(uid)) return undefined;
  const c = s.order.indexOf(uid);
  s.finished = true; s.winner = s.order[1 - c]; s.how = "resign"; s.phase = "over";
  s.result = { c: 1 - c, kind: "resign", pts: 0 };
  s.log = { c, text: "resigned 🏳️" };
  return s;
}

// ---------------- computer player ----------------
// All 21 distinct rolls with their weights out of 36.
const ROLLS = [];
for (let a = 1; a <= 6; a++) for (let b = a; b <= 6; b++) ROLLS.push([a, b, a === b ? 1 : 2]);

/** Chance (0..1) that the opponent of c can hit a c blot at relative point r. */
function hitChance(p, c, r, exact) {
  const o = 1 - c;
  const blotO = 23 - r; // the blot as seen from the opponent's side
  const shooters = [];
  if (p.bar[o]) shooters.push(24); // a checker on the bar must enter first, so only it can hit
  else for (let q = 0; q < 24; q++) if (own(p, o, absIdx(o, q)) > 0 && q > blotO) shooters.push(q);
  if (!shooters.length) return 0;
  const blocked = (q) => q >= 0 && q < 24 && own(p, c, absIdx(o, q)) >= 2; // made point of mine, in o's coords
  if (!exact) { // cheap estimate: count rolls that hit directly or with a simple combo
    let n = 0;
    for (const [a, b, w] of ROLLS) {
      if (shooters.some((q) => { const d = q - blotO; return d === a || d === b || d === a + b || (a === b && (d === 3 * a || d === 4 * a)); })) n += w;
    }
    return n / 36;
  }
  let n = 0;
  for (const [a, b, w] of ROLLS) {
    const hit = shooters.some((q) => {
      const d = q - blotO;
      if (a === b) {
        for (let k = 1; k <= 4; k++) {
          if (blocked(q - k * a) && q - k * a !== blotO) return false;
          if (d === k * a) return true;
        }
        return false;
      }
      if (d === a || d === b) return true;
      if (d === a + b) return !blocked(q - a) || !blocked(q - b);
      return false;
    });
    if (hit) n += w;
  }
  return n / 36;
}

const PT_VAL = [0.4, 1.2, 1.6, 2.0, 2.3, 2.7, 2.2, 1.0, 0.8, 0.6, 0.5, 0.5, 0.3, 0.3, 0.3, 0.3, 0.4, 0.6, 1.0, 1.4, 1.8, 1.5, 1.0, 0.8];

/** Raw features of a position from c's side: race flag, pip counts and a contact score. */
function judge(p, c, level) {
  const o = 1 - c;
  const exact = level === "hard";
  const pipC = pipCount(p, c), pipO = pipCount(p, o);
  // Contact: does any of my checkers still have to get past one of theirs?
  let myBack = p.bar[c] ? 24 : -1, theirBack = p.bar[o] ? -1 : 24;
  for (let i = 0; i < 24; i++) {
    const k = own(p, c, i);
    if (k > 0) myBack = Math.max(myBack, relIdx(c, i));
    if (k < 0) theirBack = Math.min(theirBack, relIdx(c, i));
  }
  if (myBack < theirBack) { // pure race
    let waste = 0;
    for (let r = 0; r < 6; r++) { const k = own(p, c, absIdx(c, r)); if (k > 3) waste += (k - 3) * 0.6; }
    return { race: true, pipC: pipC + waste, pipO };
  }
  let score = (pipO - pipC) * 0.12;
  let run = 0, prime = 0, homePts = 0;
  for (let r = 0; r < 24; r++) {
    const i = absIdx(c, r), k = own(p, c, i);
    if (k >= 2) {
      score += PT_VAL[r];
      run++; prime = Math.max(prime, run);
      if (r < 6) homePts++;
      if (k > 4) score -= (k - 4) * 0.25;
    } else run = 0;
    if (k === 1) {
      const risk = hitChance(p, c, r, exact);
      score -= risk * (2.2 + (24 - r) * 0.18 + homePts * 0.25);
    }
  }
  if (prime >= 3) score += (prime - 2) * (prime - 2) * 0.8;
  score += p.bar[o] * (2.5 + homePts * 0.8);
  score -= p.bar[c] * 3;
  if (exact && myBack >= 18) score -= Math.max(0, homePointsOf(p, o) - 3) * 0.6; // trapped back checkers
  score += (p.off[c] - p.off[o]) * 0.6;
  return { race: false, score, pipC, pipO };
}

const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const raceChance = (pipMe, pipThem) => sigmoid(((pipThem - pipMe) / Math.max(10, pipThem)) * 18);

/** Rough chance (0..1) that c wins. `onRoll` says whether c rolls next (worth ~4 pips). */
export function winChance(p, c, level = "medium", onRoll = true) {
  const j = judge(p, c, level);
  if (j.race) return onRoll ? raceChance(j.pipC - 4, j.pipO) : raceChance(j.pipC, j.pipO - 4);
  return sigmoid((j.score + (onRoll ? 1 : -1)) / 6);
}

/** Score a position for player c after c's move (opponent to roll); higher is better. */
export const evaluate = (p, c, level = "hard") => winChance(p, c, level, false);

const homePointsOf = (p, c) => { let n = 0; for (let r = 0; r < 6; r++) if (own(p, c, absIdx(c, r)) >= 2) n++; return n; };

function choosePlay(s, level, rng) {
  const plays = endPlays(s);
  if (!plays.length) return null;
  if (level === "easy") {
    if (rng() < 0.3) return plays[Math.floor(rng() * plays.length)];
    level = "medium"; // otherwise play a reasonable move
  }
  const c = s.turn;
  const scored = plays.map((pl) => ({ pl, sc: evaluate(pl.pos, c, level) + (pl.pos.off[c] === 15 ? 1000 : 0) + rng() * (level === "hard" ? 0.002 : 0.09) }));
  scored.sort((a, b) => b.sc - a.sc);
  if (level !== "hard" || scored.length === 1 || scored[0].sc >= 1000) return scored[0].pl;
  // Hard: look one roll ahead for the best few candidates — average over all 21 replies,
  // assuming the opponent answers with their best (medium-eval) play.
  let best = scored[0].pl, bestScore = -Infinity;
  for (const { pl } of scored.slice(0, 6)) {
    let total = 0;
    for (const [a, b, w] of ROLLS) {
      const st = { pts: pl.pos.pts, bar: pl.pos.bar, off: pl.pos.off, turn: 1 - c, dice: a === b ? [a, a, a, a] : [a, b] };
      const replies = endPlays(st);
      // My chance after their best reply (I'm on roll then).
      let worst = replies.length ? Infinity : winChance(pl.pos, c, "medium", true);
      for (const r of replies) {
        if (r.pos.off[1 - c] === 15) { worst = 0; break; }
        worst = Math.min(worst, 1 - evaluate(r.pos, 1 - c, "hard"));
      }
      total += worst * w;
    }
    const sc = total / 36;
    if (sc > bestScore) { bestScore = sc; best = pl; }
  }
  return best;
}

/** One bot action. Returns the new state, or undefined if the bot has nothing to do. */
export function botMove(s, u, level = "medium", rng = Math.random) {
  normalize(s);
  if (s.finished) return undefined;
  const me = s.order.indexOf(u);
  if (me < 0) return undefined;
  if (s.phase === "double") {
    if (me !== 1 - s.turn) return undefined;
    const p = winChance(posOf(s), me, level === "easy" ? "medium" : level, false); // the doubler is on roll
    return p >= (level === "easy" ? 0.12 : 0.24) ? take(s, u) : drop(s, u);
  }
  if (me !== s.turn) return undefined;
  if (s.phase === "roll") {
    if (level !== "easy" && canDouble(s)) {
      const p = winChance(posOf(s), me, level);
      if (p >= 0.7 && p < 0.97) return double(s, u);
    }
    return roll(s, u, rng);
  }
  if (s.phase !== "move") return undefined;
  if (!legalSteps(s).length) return done(s, u);
  const pl = choosePlay(s, level, rng);
  const m = pl.moves[0];
  return move(s, u, m.from, m.to);
}
