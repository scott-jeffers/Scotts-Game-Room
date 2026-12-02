// Pure Expeditions rules + computer player. No Firebase, no DOM.
//
// A two-player card game of pushing your luck. Five expeditions (colors), each with cards 2–10
// and three 🤝 investment cards. Hand of 8.
//
// Your turn has two steps:
//   1. PLAY a card onto your own expedition of that color (each card must be higher than the
//      last; investments only before any numbers) — OR DISCARD it face-up onto that color's pile.
//   2. DRAW one card: from the deck, or the top of any discard pile (not the card you just discarded).
// The round ends the moment the last deck card is drawn.
//
// Scoring each expedition you started: (sum of numbers − 20) × (1 + investments), and +20 if it
// has 8 or more cards. Expeditions you never started score 0 — starting one costs 20!
//
// Card ids: color letter + value, investments "W1".."W3": "r7", "bW2". Value 0 = investment.

export const COLORS = {
  y: { name: "Desert",  emoji: "🏜️", hex: "#f2c230", ink: "#2a1f00" },
  b: { name: "Ocean",   emoji: "🌊", hex: "#2f8cff", ink: "#fff" },
  w: { name: "Peaks",   emoji: "🏔️", hex: "#e8ecf5", ink: "#1b2140" },
  g: { name: "Jungle",  emoji: "🌿", hex: "#2fae5b", ink: "#fff" },
  r: { name: "Volcano", emoji: "🌋", hex: "#e8442e", ink: "#fff" },
};
export const COLOR_KEYS = Object.keys(COLORS);
export const HAND = 8;
export const COST = 20;
export const BONUS_AT = 8, BONUS = 20;

export const colorOf = (id) => id[0];
export const valueOf = (id) => (id[1] === "W" ? 0 : +id.slice(1));
export const isWager = (id) => id[1] === "W";

export function fullDeck() {
  const d = [];
  for (const c of COLOR_KEYS) {
    for (let k = 1; k <= 3; k++) d.push(`${c}W${k}`);
    for (let v = 2; v <= 10; v++) d.push(`${c}${v}`);
  }
  return d;
}

function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Hand sorted by color then value, so it reads nicely. */
export function sortHand(h) {
  return h.slice().sort((x, y) => COLOR_KEYS.indexOf(colorOf(x)) - COLOR_KEYS.indexOf(colorOf(y)) || valueOf(x) - valueOf(y) || (x < y ? -1 : 1));
}

const emptyLanes = () => Object.fromEntries(COLOR_KEYS.map((c) => [c, []]));

/**
 * players: [{uid, name, total?, matchWins?, ...}]. options.rounds: "1" or "3".
 * Who starts alternates each round; the first round of a match is random (or the last match's loser).
 */
export function newState(players, options = {}, rng = Math.random) {
  const ps = players.slice(0, 2);
  let order = ps.map((p) => p.uid);
  const nextFirst = ps.find((p) => p.first);
  if (nextFirst) order = [nextFirst.uid, ...order.filter((u) => u !== nextFirst.uid)];
  else if (rng() < 0.5) order.reverse();
  const s = {
    order,
    names: Object.fromEntries(ps.map((p) => [p.uid, p.name])),
    rounds: options.rounds === "1" ? 1 : 3,
    round: 0,
    totals: Object.fromEntries(order.map((u) => [u, 0])),
    history: [], // [{uid: score}] per finished round
    wins: Object.fromEntries(ps.map((p) => [p.uid, p.matchWins || 0])),
    match: ps[0] && ps[0].match ? ps[0].match : 1,
  };
  return dealRound(s, rng);
}

/** Deal a fresh round (keeps totals). */
export function dealRound(s, rng = Math.random) {
  const deck = shuffle(fullDeck(), rng);
  s.round += 1;
  s.hands = {};
  for (const u of s.order) s.hands[u] = sortHand(deck.splice(0, HAND));
  s.deck = deck;
  s.exp = Object.fromEntries(s.order.map((u) => [u, emptyLanes()]));
  s.discard = emptyLanes();
  s.turn = (s.round - 1) % 2;
  s.phase = "play";
  s.justDiscarded = null;
  s.last = null;            // {u, kind:"play"|"discard"|"draw", card, from, n}
  s.moves = 0;
  s.roundOver = false;
  s.matchOver = false;
  return s;
}

/** Firebase drops empty arrays/objects; restore them. */
export function normalize(s) {
  s.order = s.order || [];
  s.names = s.names || {};
  s.totals = s.totals || {};
  s.wins = s.wins || {};
  s.history = s.history || [];
  s.hands = s.hands || {};
  s.exp = s.exp || {};
  s.discard = { ...emptyLanes(), ...(s.discard || {}) };
  for (const u of s.order) {
    s.hands[u] = s.hands[u] || [];
    s.exp[u] = { ...emptyLanes(), ...(s.exp[u] || {}) };
    s.totals[u] = s.totals[u] || 0;
    s.wins[u] = s.wins[u] || 0;
  }
  s.deck = s.deck || [];
  s.phase = s.phase || "play";
  s.turn = s.turn || 0;
  s.justDiscarded = s.justDiscarded || null;
  s.last = s.last || null;
  s.moves = s.moves || 0;
  s.roundOver = !!s.roundOver;
  s.matchOver = !!s.matchOver;
  s.rounds = s.rounds || 3;
  s.match = s.match || 1;
  return s;
}

/** Highest number on an expedition (0 if none, so wagers can still go on). */
export function topValue(lane) {
  let t = 0;
  for (const id of lane) t = Math.max(t, valueOf(id));
  return t;
}

/** Can this card go on this expedition lane? */
export function canPlay(lane, id) {
  if (isWager(id)) return lane.every(isWager);
  return valueOf(id) > topValue(lane);
}

export function laneScore(lane) {
  if (!lane.length) return 0;
  const sum = lane.reduce((t, id) => t + valueOf(id), 0);
  const mult = 1 + lane.filter(isWager).length;
  return (sum - COST) * mult + (lane.length >= BONUS_AT ? BONUS : 0);
}

export function score(exp) {
  return COLOR_KEYS.reduce((t, c) => t + laneScore(exp[c] || []), 0);
}

const isTurn = (s, u) => !s.roundOver && s.order[s.turn] === u;

/** Step 1: play a card onto your expedition. */
export function play(s, u, id) {
  normalize(s);
  if (!isTurn(s, u) || s.phase !== "play") return undefined;
  const h = s.hands[u];
  const i = h.indexOf(id);
  if (i < 0) return undefined;
  const lane = s.exp[u][colorOf(id)];
  if (!canPlay(lane, id)) return undefined;
  h.splice(i, 1);
  lane.push(id);
  s.phase = "draw"; s.justDiscarded = null;
  s.last = { u, kind: "play", card: id, n: ++s.moves };
  return s;
}

/** Step 1 (alternative): discard a card onto its color's pile. */
export function discard(s, u, id) {
  normalize(s);
  if (!isTurn(s, u) || s.phase !== "play") return undefined;
  const h = s.hands[u];
  const i = h.indexOf(id);
  if (i < 0) return undefined;
  h.splice(i, 1);
  s.discard[colorOf(id)].push(id);
  s.phase = "draw"; s.justDiscarded = colorOf(id);
  s.last = { u, kind: "discard", card: id, n: ++s.moves };
  return s;
}

/** Step 2: draw from "deck" or a color's discard pile. */
export function draw(s, u, from) {
  normalize(s);
  if (!isTurn(s, u) || s.phase !== "draw") return undefined;
  let card;
  if (from === "deck") {
    if (!s.deck.length) return undefined;
    card = s.deck.pop();
  } else {
    const pile = s.discard[from];
    if (!pile || !pile.length || from === s.justDiscarded) return undefined;
    card = pile.pop();
  }
  s.hands[u] = sortHand([...s.hands[u], card]);
  s.last = { u, kind: "draw", card: from === "deck" ? null : card, from, n: ++s.moves };
  s.justDiscarded = null;
  s.phase = "play";
  if (from === "deck" && !s.deck.length) return endRound(s);
  s.turn = 1 - s.turn;
  return s;
}

function endRound(s) {
  s.roundOver = true;
  const rs = Object.fromEntries(s.order.map((u) => [u, score(s.exp[u])]));
  s.history.push(rs);
  for (const u of s.order) s.totals[u] += rs[u];
  if (s.round >= s.rounds) {
    s.matchOver = true;
    const [a, b] = s.order;
    const w = s.totals[a] === s.totals[b] ? null : s.totals[a] > s.totals[b] ? a : b;
    s.winner = w;
    if (w) s.wins[w] += 1;
  }
  return s;
}

/** Start the next round of the match. */
export function nextRound(s) {
  normalize(s);
  if (!s.roundOver || s.matchOver) return undefined;
  return dealRound(s);
}

/** Players for "Play again" — keeps match wins; the loser starts. */
export function rematchPlayers(s) {
  normalize(s);
  const loser = s.winner ? s.order.find((u) => u !== s.winner) : s.order[1];
  return s.order.map((uid) => ({ uid, name: s.names[uid], matchWins: s.wins[uid], match: s.match + 1, first: uid === loser }));
}

// ===================== computer player =====================
// The bot keeps a plan per color: how much it could score by committing to it with the cards
// it holds now, plus a guess at what it might still draw. It plays cards that fit its plans
// (lowest first, never skipping too far), discards what it won't use (avoiding gifts to the
// opponent), and grabs useful cards from the discard piles.

const NOISE = { easy: 0.9, medium: 0.25, hard: 0.05 };

/** Value of committing to color c: projected lane score if we play our hand's cards there. */
function plan(s, u, c) {
  const lane = s.exp[u][c];
  const top = topValue(lane);
  const cards = s.hands[u].filter((id) => colorOf(id) === c);
  const nums = cards.filter((id) => !isWager(id) && valueOf(id) > top).map(valueOf);
  const canWager = lane.every(isWager);
  const wagers = (lane.filter(isWager).length) + (canWager ? cards.filter(isWager).length : 0);
  const turnsLeft = Math.max(0, s.deck.length / 2);
  // cards of this color we might still get: unseen and above our top
  const seen = new Set([...s.hands[u], ...Object.values(s.exp).flatMap((e) => Object.values(e).flat()), ...Object.values(s.discard).flat()]);
  let unseen = 0;
  for (let v = Math.max(2, top + 1); v <= 10; v++) if (!seen.has(c + v)) unseen += v;
  const hope = unseen * Math.min(1, turnsLeft / 22) * 0.35;
  const sum = lane.reduce((t, id) => t + valueOf(id), 0) + nums.reduce((t, v) => t + v, 0) + hope;
  const count = lane.length + nums.length + (canWager ? cards.filter(isWager).length : 0);
  return (sum - COST) * (1 + wagers) + (count >= BONUS_AT ? BONUS : 0);
}

function chooseAction(s, u, level, rng) {
  const noise = NOISE[level] ?? NOISE.medium;
  const opp = s.order.find((x) => x !== u);
  const hand = s.hands[u];
  const started = (c) => s.exp[u][c].length > 0;
  const want = Object.fromEntries(COLOR_KEYS.map((c) => [c, started(c) ? plan(s, u, c) + 30 : plan(s, u, c)]));
  const late = s.deck.length < 14;

  let best = null;
  const consider = (kind, id, val) => {
    val += (rng() - 0.5) * noise * 20;
    if (!best || val > best.val) best = { kind, id, val };
  };

  for (const id of hand) {
    const c = colorOf(id);
    const lane = s.exp[u][c];
    // ----- play
    if (canPlay(lane, id)) {
      const committed = started(c) || want[c] > (late ? 4 : 0);
      if (committed) {
        if (isWager(id)) {
          // wagers only early and when the color looks strong
          const v = plan(s, u, c);
          consider("play", id, v > 12 && !late ? 40 + v / 2 : -30);
        } else {
          // gap from our top: smaller is better; keep lower cards in hand for later turns? play lowest first
          const gap = valueOf(id) - topValue(lane) - 1;
          const lower = hand.filter((x) => colorOf(x) === c && !isWager(x) && valueOf(x) > topValue(lane) && valueOf(x) < valueOf(id)).length;
          consider("play", id, 50 - gap * 7 - lower * 25 + (started(c) ? 10 : want[c] / 3));
        }
      }
    }
    // ----- discard
    const oppLane = s.exp[opp][c];
    const gift = canPlay(oppLane, id) && (oppLane.length > 0) ? 25 + valueOf(id) * 2 : canPlay(oppLane, id) ? 6 : 0;
    const useless = !canPlay(lane, id) ? 30 : 0; // we can never play it
    const keep = Math.max(0, want[c]) / 2 + (isWager(id) ? 4 : valueOf(id));
    consider("discard", id, 10 + useless - gift - keep);
  }
  return best;
}

function chooseDraw(s, u, level, rng) {
  const noise = NOISE[level] ?? NOISE.medium;
  const opp = s.order.find((x) => x !== u);
  let best = { from: "deck", val: 0 };
  // When ahead late, drawing from the deck hurries the end; when behind, slow it down.
  const lead = score(s.exp[u]) - score(s.exp[opp]);
  if (s.deck.length < 10) best.val += lead > 0 ? 8 : -8;
  for (const c of COLOR_KEYS) {
    const pile = s.discard[c];
    if (!pile.length || c === s.justDiscarded) continue;
    const id = pile[pile.length - 1];
    const lane = s.exp[u][c];
    // Only ever take a card we'd actually play — otherwise two players can trade a card forever.
    if (!canPlay(lane, id) || !(lane.length || plan(s, u, c) > 0)) continue;
    let val = 12 + valueOf(id) - (valueOf(id) - topValue(lane)) * 1.5;
    // deny the opponent a card they want
    if (canPlay(s.exp[opp][c], id) && s.exp[opp][c].length) val += 4;
    val += (rng() - 0.5) * noise * 12;
    if (val > best.val) best = { from: c, val };
  }
  return best.from;
}

/** Make the bot's next move, or return undefined if it isn't the bot's turn. */
export function botMove(s, u, level = "medium", rng = Math.random) {
  normalize(s);
  if (!isTurn(s, u)) return undefined;
  if (s.phase === "draw") return draw(s, u, chooseDraw(s, u, level, rng));
  if (level === "easy" && rng() < 0.3) {
    // easy bot: sometimes just plays whatever looks fine at a glance
    const h = s.hands[u];
    const ok = h.filter((id) => canPlay(s.exp[u][colorOf(id)], id) && !isWager(id));
    const id = ok.length && rng() < 0.6 ? ok[Math.floor(rng() * ok.length)] : h[Math.floor(rng() * h.length)];
    return ok.includes(id) ? play(s, u, id) : discard(s, u, id);
  }
  const a = chooseAction(s, u, level, rng);
  if (!a) return undefined;
  return a.kind === "play" ? play(s, u, a.id) : discard(s, u, a.id);
}
