// Pure Durak rules (Podkidnoy + optional Perevodnoy/transfer). No Firebase, no DOM.
// Cards are 2-char strings: rank + suit, e.g. "6S", "TH" (ten of hearts), "AD".

// Full ranks 2..A. A standard Durak deck uses 6..A; the "full deck" option uses all 13.
export const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"];
const STANDARD = RANKS.slice(4);
export const SUITS = ["S", "H", "D", "C"];
export const SUIT_SYM = { S: "♠", H: "♥", D: "♦", C: "♣" };
export const rankOf = (c) => c[0];
export const suitOf = (c) => c[1];
export const rv = (c) => RANKS.indexOf(c[0]);
export const label = (c) => (c[0] === "T" ? "10" : c[0]) + SUIT_SYM[c[1]];
export const HAND = 6;
export const MAX_TABLE = 6;

export function beats(def, att, trump) {
  if (suitOf(def) === suitOf(att)) return rv(def) > rv(att);
  return suitOf(def) === trump && suitOf(att) !== trump;
}

function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function newState(players, options = {}, rng = Math.random) {
  const order = players.map((p) => p.uid);
  const full = String(options.deck) === "52";
  const deck = shuffle(SUITS.flatMap((s) => (full ? RANKS : STANDARD).map((r) => r + s)), rng);
  // Optionally remove some random cards nobody will ever see (keep enough to deal everyone 6).
  const removed = Math.max(0, Math.min(+options.remove || 0, deck.length - order.length * HAND));
  deck.splice(0, removed);
  const hands = Object.fromEntries(order.map((u) => [u, []]));
  for (let i = 0; i < HAND; i++) for (const u of order) if (deck.length) hands[u].push(deck.pop());
  // Bottom card of the talon shows trumps. (With an empty talon: use the last card dealt.)
  const trumpCard = deck.length ? deck[0] : hands[order[order.length - 1]][HAND - 1];
  const trump = suitOf(trumpCard);
  // Lowest trump leads first.
  let attacker = order[0], low = 99;
  for (const u of order) for (const c of hands[u]) if (suitOf(c) === trump && rv(c) < low) { low = rv(c); attacker = u; }
  const s = {
    order, names: Object.fromEntries(players.map((p) => [p.uid, p.name])),
    transfer: !!options.transfer,
    announcer: options.announcer !== false,
    full, removed, seed: Math.floor(rng() * 1e9),
    deck, trump, trumpCard, hands,
    table: [], passed: {}, taking: false, discard: 0,
    out: [], finished: false, loser: null,
    attacker, defender: null, bout: 1, log: null,
    events: [], evn: 0, lastBout: null,
  };
  s.defender = nextActive(s, attacker);
  ev(s, { t: "start", u: attacker });
  return s;
}

/** Event feed for animations and the announcer (last few only). */
function ev(s, e) {
  s.evn = (s.evn || 0) + 1;
  s.events = [...(s.events || []), { ...e, n: s.evn }].slice(-8);
}

/** Firebase drops empty arrays/objects and nulls; restore them. */
export function normalize(s) {
  s.deck = s.deck || [];
  s.table = (s.table || []).map((p) => ({ a: p.a, d: p.d || null }));
  s.passed = s.passed || {};
  s.out = s.out || [];
  s.hands = s.hands || {};
  for (const u of s.order) s.hands[u] = s.hands[u] || [];
  s.names = s.names || {};
  s.taking = !!s.taking;
  s.loser = s.loser || null;
  s.log = s.log || null;
  s.events = s.events || [];
  s.lastBout = s.lastBout ? { ...s.lastBout, pairs: (s.lastBout.pairs || []).map((p) => ({ a: p.a, d: p.d || null })),
    draws: s.lastBout.draws || {}, order: s.lastBout.order || [] } : null;
  return s;
}

export const isActive = (s, u) => !s.out.includes(u);
export function nextActive(s, u) {
  const n = s.order.length, i = s.order.indexOf(u);
  for (let k = 1; k <= n; k++) {
    const v = s.order[(i + k) % n];
    if (isActive(s, v) && v !== u) return v;
  }
  return null;
}
export const attackers = (s) => s.order.filter((u) => isActive(s, u) && u !== s.defender);
const undefended = (s) => s.table.filter((p) => !p.d).length;
export const tableRanks = (s) => new Set(s.table.flatMap((p) => (p.d ? [rankOf(p.a), rankOf(p.d)] : [rankOf(p.a)])));

/** Is there room for another attack card? */
export function roomToAttack(s) {
  return s.table.length < MAX_TABLE && undefended(s) < s.hands[s.defender].length;
}

export function canAttack(s, u, c) {
  if (s.finished || u === s.defender || !isActive(s, u) || !s.hands[u].includes(c)) return false;
  if (s.table.length === 0) return u === s.attacker; // only the main attacker leads
  return roomToAttack(s) && tableRanks(s).has(rankOf(c));
}

export function canTransfer(s, u, c) {
  if (!s.transfer || s.finished || u !== s.defender || s.taking || !s.hands[u].includes(c)) return false;
  if (!s.table.length || s.table.some((p) => p.d)) return false;
  if (!s.table.every((p) => rankOf(p.a) === rankOf(c))) return false;
  const next = nextActive(s, u);
  return next != null && s.hands[next].length >= s.table.length + 1;
}

const take1 = (arr, c) => arr.splice(arr.indexOf(c), 1);

export function attack(s, u, c) {
  normalize(s);
  if (!canAttack(s, u, c)) return undefined;
  const lead = s.table.length === 0;
  take1(s.hands[u], c);
  s.table.push({ a: c, d: null });
  s.passed = {};
  s.log = { uid: u, text: `played ${label(c)}` };
  ev(s, { t: lead ? "lead" : "throw", u, c, x: s.defender });
  return settle(s);
}

export function defend(s, u, c, idx) {
  normalize(s);
  const p = s.table[idx];
  if (s.finished || u !== s.defender || s.taking || !p || p.d || !s.hands[u].includes(c) || !beats(c, p.a, s.trump)) return undefined;
  take1(s.hands[u], c);
  p.d = c;
  s.passed = {};
  s.log = { uid: u, text: `beat ${label(p.a)} with ${label(c)}` };
  ev(s, { t: "beat", u, c, a: p.a });
  return settle(s);
}

export function transfer(s, u, c) {
  normalize(s);
  if (!canTransfer(s, u, c)) return undefined;
  take1(s.hands[u], c);
  s.table.push({ a: c, d: null });
  s.attacker = u;
  s.defender = nextActive(s, u);
  s.passed = {};
  s.log = { uid: u, text: `transferred with ${label(c)}!` };
  ev(s, { t: "transfer", u, c, x: s.defender });
  return settle(s);
}

export function takeCards(s, u) {
  normalize(s);
  if (s.finished || u !== s.defender || s.taking || !s.table.length) return undefined;
  s.taking = true;
  s.passed = {};
  s.log = { uid: u, text: "is taking the cards" };
  ev(s, { t: "take", u, k: s.table.reduce((a, p) => a + (p.d ? 2 : 1), 0) });
  return settle(s);
}

export function pass(s, u) {
  normalize(s);
  if (s.finished || u === s.defender || !isActive(s, u) || !s.table.length || s.passed[u]) return undefined;
  if (!s.taking && undefended(s) > 0) return undefined; // wait for the defender first
  s.passed[u] = true;
  ev(s, { t: "pass", u });
  return settle(s);
}

/**
 * An attacker is "done" if they passed, or if nobody could add anything for reasons everyone
 * can see (the table is full / the defender can't take more, or they have no cards).
 * We deliberately do NOT peek at whether their cards match — waiting on everyone to pass keeps
 * bluffing possible, instead of the bout ending instantly and revealing that nobody had a match.
 */
function attackerDone(s, u) {
  if (s.passed[u]) return true;
  return !roomToAttack(s) || s.hands[u].length === 0;
}

/** End the bout if everyone is done. */
function settle(s) {
  if (!s.table.length) return s;
  const allDone = attackers(s).every((u) => attackerDone(s, u));
  if (!allDone) return s;
  if (s.taking) {
    for (const p of s.table) { s.hands[s.defender].push(p.a); if (p.d) s.hands[s.defender].push(p.d); }
    endBout(s, true);
  } else if (undefended(s) === 0) {
    s.discard += s.table.length * 2;
    endBout(s, false);
  }
  return s;
}

function endBout(s, took) {
  const def = s.defender;
  const pairs = s.table.map((p) => ({ a: p.a, d: p.d || null }));
  const count = pairs.reduce((a, p) => a + (p.d ? 2 : 1), 0);
  ev(s, { t: took ? "took" : "beaten", u: def, k: count });
  s.table = []; s.passed = {}; s.taking = false; s.bout += 1;
  // Refill: main attacker, then others clockwise, defender last.
  const seq = [];
  for (let i = 0, n = s.order.length, a = s.order.indexOf(s.attacker); i < n; i++) {
    const u = s.order[(a + i) % n];
    if (u !== def && isActive(s, u)) seq.push(u);
  }
  seq.push(def);
  const draws = {};
  const hadDeck = s.deck.length > 0;
  for (const u of seq) while (s.hands[u].length < HAND && s.deck.length) { s.hands[u].push(s.deck.pop()); draws[u] = (draws[u] || 0) + 1; }
  s.lastBout = { n: s.bout - 1, took, defender: def, pairs, draws, order: seq.filter((u) => draws[u]) };
  if (hadDeck && !s.deck.length) ev(s, { t: "deckempty" });
  // Out of cards with an empty talon = safe.
  if (!s.deck.length) for (const u of s.order) if (isActive(s, u) && !s.hands[u].length) { s.out.push(u); ev(s, { t: "out", u }); }
  const left = s.order.filter((u) => isActive(s, u));
  if (left.length <= 1) {
    s.finished = true;
    s.loser = left[0] || null; // null = draw
    s.defender = null;
    ev(s, { t: "finish", u: s.loser });
    return;
  }
  let next = took ? nextActive(s, def) : (isActive(s, def) ? def : nextActive(s, def));
  if (!isActive(s, next)) next = left[0];
  s.attacker = next;
  s.defender = nextActive(s, next);
}

/**
 * How long a bot waits before acting (the room calls this with the raw state).
 * Long after a round ends so the sweep + dealing animations can play; random during throw-in
 * windows so a bot's timing never reveals whether it holds a matching card.
 */
export function botDelay(raw) {
  const s = normalize(structuredClone(raw || {}));
  if (!s.order) return 1000;
  if (!s.table.length) return s.bout > 1 ? 3000 : 1400;
  const open = s.table.some((p) => !p.d);
  if (s.taking || !open) return 1300 + Math.random() * 1500;
  return 1100 + Math.random() * 800;
}

// ---------------- Computer player ----------------
const cost = (c, trump) => rv(c) + (suitOf(c) === trump ? 10 : 0);
const cheapest = (cards, trump) => [...cards].sort((a, b) => cost(a, trump) - cost(b, trump))[0];

/** One bot action. Returns new state, or undefined if the bot has nothing to do right now. */
export function botMove(s, u, level = "medium", rng = Math.random) {
  normalize(s);
  if (s.finished || !isActive(s, u)) return undefined;
  const hand = s.hands[u];
  const T = s.trump;

  if (u === s.defender) {
    if (s.taking || undefended(s) === 0) return undefined;
    // Transfer if it's cheap.
    if (s.transfer && level !== "easy") {
      const tr = hand.filter((c) => canTransfer(s, u, c) && suitOf(c) !== T);
      if (tr.length) return transfer(s, u, cheapest(tr, T));
    } else if (s.transfer && rng() < 0.5) {
      const tr = hand.filter((c) => canTransfer(s, u, c));
      if (tr.length) return transfer(s, u, tr[0]);
    }
    // Plan a defense for every open card, using the cheapest beater each time.
    const pool = [...hand];
    const open = s.table.map((p, i) => [p, i]).filter(([p]) => !p.d)
      .sort((x, y) => cost(y[0].a, T) - cost(x[0].a, T)); // hardest first
    const plan = [];
    for (const [p, i] of open) {
      const options = pool.filter((c) => beats(c, p.a, T));
      if (!options.length) return takeCards(s, u);
      const c = level === "easy" ? options[Math.floor(rng() * options.length)] : cheapest(options, T);
      pool.splice(pool.indexOf(c), 1);
      plan.push([c, i]);
    }
    // Hard bots won't burn big trumps early on a small table — they'd rather take.
    if (level === "hard" && s.deck.length > 8 && s.table.length <= 2 &&
        plan.some(([c]) => suitOf(c) === T && rv(c) >= RANKS.indexOf("Q"))) return takeCards(s, u);
    return defend(s, u, plan[0][0], plan[0][1]);
  }

  // Attacking / throwing in.
  if (!s.table.length) {
    if (u !== s.attacker) return undefined;
    if (level === "easy") return attack(s, u, hand[Math.floor(rng() * hand.length)]);
    // Lead the cheapest card; prefer a rank we hold several of.
    const byRank = {};
    hand.forEach((c) => (byRank[rankOf(c)] = (byRank[rankOf(c)] || 0) + 1));
    const sorted = [...hand].sort((a, b) =>
      cost(a, T) - (level === "hard" ? byRank[rankOf(a)] * 1.5 : 0) - (cost(b, T) - (level === "hard" ? byRank[rankOf(b)] * 1.5 : 0)));
    return attack(s, u, sorted[0]);
  }
  const legal = hand.filter((c) => canAttack(s, u, c));
  if (legal.length) {
    const c = cheapest(legal, T);
    const endgame = s.deck.length === 0;
    const limit = level === "easy" ? 99 : level === "medium" ? RANKS.indexOf("J") : RANKS.indexOf("Q");
    const worth = suitOf(c) !== T ? rv(c) <= limit : endgame && level === "hard";
    if (worth || (endgame && level !== "easy" && suitOf(c) !== T)) return attack(s, u, c);
  }
  return pass(s, u);
}
