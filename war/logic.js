// Pure War rules (classic + Scott's Chip Upgrades). No Firebase, no DOM.
// Cards are 2-char strings: rank + suit, e.g. "2S", "TH" (ten of hearts), "AD".
//
// Chip Upgrades (Scott's rules):
//  - Win a battle (plain or a big war) -> +1 chip.
//  - Once both cards are face up, either player may spend chips: 1 chip = +1 rank on their face-up card.
//  - If someone upgrades, the other player can counter-upgrade. Never above an Ace.
//  - Upgrades only last for that battle; the card keeps its real rank when won.
//  - Still tied after upgrades -> classic war (3 face down + 1 face up).

export const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"];
export const SUITS = ["S", "H", "D", "C"];
export const SUIT_SYM = { S: "♠", H: "♥", D: "♦", C: "♣" };
export const ACE = RANKS.length - 1;
export const QUICK_BATTLES = 100;
export const rv = (c) => RANKS.indexOf(c[0]);
export const suitOf = (c) => c[1];
export const rankName = (i) => (RANKS[i] === "T" ? "10" : RANKS[i]);
export const label = (c) => rankName(rv(c)) + SUIT_SYM[suitOf(c)];

function shuffle(a, rng = Math.random) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function newState(players, options = {}, rng = Math.random) {
  const order = players.slice(0, 2).map((p) => p.uid);
  const deck = shuffle(SUITS.flatMap((s) => RANKS.map((r) => r + s)), rng);
  const decks = Object.fromEntries(order.map((u) => [u, []]));
  deck.forEach((c, i) => decks[order[i % order.length]].push(c));
  return {
    order, names: Object.fromEntries(players.map((p) => [p.uid, p.name])),
    chips: !!options.chips, quick: !!options.quick,
    decks, table: {}, flipped: {}, war: 0,
    phase: "flip", up: {}, done: {}, coins: Object.fromEntries(order.map((u) => [u, 0])),
    battle: 1, last: null, finished: false, winner: null, log: null,
  };
}

/** Firebase drops empty arrays/objects and nulls; restore them. */
export function normalize(s) {
  s.decks = s.decks || {}; s.table = s.table || {}; s.flipped = s.flipped || {};
  s.up = s.up || {}; s.done = s.done || {}; s.coins = s.coins || {}; s.names = s.names || {};
  for (const u of s.order) {
    s.decks[u] = s.decks[u] || [];
    s.table[u] = (s.table[u] || []).map((e) => ({ c: e.c, down: !!e.down, up: e.up || 0 }));
    s.up[u] = s.up[u] || 0;
    s.coins[u] = s.coins[u] || 0;
  }
  if (s.last) {
    s.last.piles = s.last.piles || {};
    for (const u of s.order) s.last.piles[u] = (s.last.piles[u] || []).map((e) => ({ c: e.c, down: !!e.down, up: e.up || 0 }));
  }
  s.war = s.war || 0;
  s.phase = s.phase || "flip";
  s.last = s.last || null; s.log = s.log || null; s.winner = s.winner || null;
  return s;
}

export const other = (s, u) => s.order.find((v) => v !== u);
/** Total cards a player owns right now (deck + what they have on the table). */
export const owned = (s, u) => s.decks[u].length + s.table[u].length;
export const faceUp = (s, u) => { const t = s.table[u] || []; return t.length ? t[t.length - 1] : null; };
/** Face-up rank including this battle's upgrades (capped at Ace). */
export const eff = (s, u) => { const f = faceUp(s, u); return f ? Math.min(ACE, rv(f.c) + s.up[u]) : -1; };

/**
 * Upgrading only makes sense when you're tied or behind AND have enough chips to at least tie
 * (a tie forces a war). Already ahead, or too far behind to catch up → no option.
 */
export function canUpgrade(s, u) {
  if (!s.chips || s.finished || s.phase !== "upgrade" || !s.order.includes(u)) return false;
  const me = eff(s, u), them = eff(s, other(s, u));
  return me < ACE && me <= them && s.coins[u] >= Math.max(1, them - me);
}
/** Does this player still have a meaningful decision (tied or behind, enough chips to catch up)? */
export function needsInput(s, u) {
  return canUpgrade(s, u) && !s.done[u] && eff(s, u) <= eff(s, other(s, u));
}

export function canFlip(s, u) {
  return !s.finished && s.phase === "flip" && s.order.includes(u) && !s.flipped[u] && s.decks[u].length > 0;
}

export function flip(s, u) {
  normalize(s);
  if (!canFlip(s, u)) return undefined;
  const deck = s.decks[u];
  const n = Math.min(s.war ? 4 : 1, deck.length);
  const cards = deck.splice(0, n);
  cards.forEach((c, i) => s.table[u].push({ c, down: i < n - 1, up: 0 }));
  s.flipped[u] = true;
  if (s.order.every((v) => s.flipped[v])) afterFlip(s);
  return s;
}

function afterFlip(s) {
  s.up = Object.fromEntries(s.order.map((u) => [u, 0]));
  s.done = {};
  s.phase = "upgrade";
  if (s.chips && s.order.some((u) => needsInput(s, u))) return;
  resolve(s);
}

export function upgrade(s, u) {
  normalize(s);
  if (!canUpgrade(s, u)) return undefined;
  s.coins[u] -= 1;
  s.up[u] += 1;
  s.done[other(s, u)] = false; // they get a chance to counter
  s.log = { uid: u, text: `upgraded to ${rankName(eff(s, u))} 🪙` };
  if (!s.order.some((v) => needsInput(s, v))) resolve(s);
  return s;
}

export function ready(s, u) {
  normalize(s);
  if (s.finished || s.phase !== "upgrade" || !s.order.includes(u)) return undefined;
  s.done[u] = true;
  if (!s.order.some((v) => needsInput(s, v))) resolve(s);
  return s;
}

function resolve(s) {
  const [a, b] = s.order;
  // Bake this round's upgrades into the face-up cards so the table/reveal can show them.
  for (const u of s.order) { const f = faceUp(s, u); if (f) f.up = s.up[u]; }
  const ea = eff(s, a), eb = eff(s, b);
  s.up = {}; s.done = {}; s.flipped = {}; s.phase = "flip";

  if (ea === eb) {
    s.war += 1;
    s.log = { uid: null, text: `${rankName(ea)} vs ${rankName(eb)} — WAR!` };
    // Someone with no cards left can't fight the war: they lose.
    const empty = s.order.filter((u) => !s.decks[u].length);
    if (empty.length) finishWith(s, empty.length === 2 ? null : other(s, empty[0]));
    return;
  }
  const w = ea > eb ? a : b;
  const piles = Object.fromEntries(s.order.map((u) => [u, s.table[u]]));
  const spoils = s.order.flatMap((u) => s.table[u].map((e) => e.c));
  s.decks[w].push(...shuffle(spoils));
  if (s.chips) s.coins[w] += 1;
  s.last = { n: s.battle, winner: w, wars: s.war, piles, count: spoils.length };
  s.log = { uid: w, text: `won ${spoils.length} cards${s.war ? ` in a ${s.war > 1 ? `${s.war}x ` : ""}war` : ""}` };
  s.table = {}; s.war = 0; s.battle += 1;

  const l = other(s, w);
  if (!s.decks[l].length) return finishWith(s, w);
  if (s.quick && s.battle > QUICK_BATTLES) {
    const ca = s.decks[a].length, cb = s.decks[b].length;
    finishWith(s, ca === cb ? null : ca > cb ? a : b);
  }
}

function finishWith(s, winner) {
  s.finished = true;
  s.winner = winner;
  s.phase = "over";
}

// ---------------- Computer player ----------------
/** One bot action. Returns new state, or undefined if the bot has nothing to do right now. */
export function botMove(s, u, level = "medium", rng = Math.random) {
  normalize(s);
  if (s.finished || !s.order.includes(u)) return undefined;
  if (s.phase === "flip") return canFlip(s, u) ? flip(s, u) : undefined;
  if (s.phase !== "upgrade" || !needsInput(s, u)) return undefined;

  const o = other(s, u);
  const me = eff(s, u), them = eff(s, o);
  const chips = s.coins[u];
  const pot = s.order.reduce((n, v) => n + s.table[v].length, 0);
  const toWin = them >= ACE ? Infinity : them - me + 1; // chips needed to pull ahead
  const toTie = them - me;

  if (level === "easy") return rng() < 0.35 ? upgrade(s, u) : ready(s, u);

  if (toWin <= chips) {
    // Winning a battle refunds a chip, so small upgrades are nearly free.
    const budget = level === "hard"
      ? Math.max(2, Math.ceil(pot / 2)) + (s.coins[o] === 0 ? 2 : 0)
      : Math.max(2, Math.floor(pot / 3));
    if (toWin <= budget) return upgrade(s, u);
  } else if (toTie > 0 && toTie <= chips && them >= ACE) {
    // Can't beat an Ace — but forcing a war can save a big pot.
    if (pot >= (level === "hard" ? 4 : 8) && toTie <= 3) return upgrade(s, u);
  }
  return ready(s, u);
}
