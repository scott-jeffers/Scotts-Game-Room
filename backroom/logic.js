// Back Room — pure rules for a poker roguelike. No DOM, no Firebase.
// Every random event is keyed off the run seed + a label, so the same choices on the
// same seed always give the same result (that is what makes Daily and "same deal" fair).

// ------------------------------------------------------------------ RNG
function xmur3(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** A random-number function for one purpose: rng(seed, "draw", 3)(). */
export function rng(...labels) { return mulberry32(xmur3(labels.join(":"))()); }
export function shuffle(arr, r) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export function randomSeed() {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 6; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s;
}

// ------------------------------------------------------------------ cards
export const SUITS = ["S", "H", "D", "C"];
export const SUIT_NAME = { S: "Spades", H: "Hearts", D: "Diamonds", C: "Clubs" };
export const SUIT_SYM = { S: "♠", H: "♥", D: "♦", C: "♣" };
export const RANK_LABEL = { 11: "J", 12: "Q", 13: "K", 14: "A" };
export const rankLabel = (r) => RANK_LABEL[r] || String(r);
export const rankName = (r) => ({ 11: "Jack", 12: "Queen", 13: "King", 14: "Ace" })[r] || String(r);
export const cardChips = (r) => (r === 14 ? 11 : r >= 11 ? 10 : r);
export const isFace = (c) => !c.stone && c.r >= 11 && c.r <= 13;

export const UPGRADES = {
  gold:  { name: "Gold",  desc: "+$3 if held in hand when the round ends." },
  glass: { name: "Glass", desc: "x2 mult when scored. 1 in 4 chance to shatter." },
  steel: { name: "Steel", desc: "x1.5 mult while held in hand." },
  lucky: { name: "Lucky", desc: "1 in 5 chance of +20 mult when scored." },
  wild:  { name: "Wild",  desc: "Counts as every suit." },
  stone: { name: "Stone", desc: "+50 chips. No rank or suit; always scores." },
};

function baseDeck() {
  const cards = {};
  for (const s of SUITS) for (let r = 2; r <= 14; r++) cards[`${r}${s}`] = { id: `${r}${s}`, r, s, upg: null };
  return cards;
}

// ------------------------------------------------------------------ hands
export const HANDS = {
  high:     { name: "High Card",       chips: 5,   mult: 1,  up: [10, 1] },
  pair:     { name: "Pair",            chips: 10,  mult: 2,  up: [15, 1] },
  twopair:  { name: "Two Pair",        chips: 20,  mult: 2,  up: [20, 1] },
  trips:    { name: "Three of a Kind", chips: 30,  mult: 3,  up: [20, 2] },
  straight: { name: "Straight",        chips: 30,  mult: 4,  up: [30, 3] },
  flush:    { name: "Flush",           chips: 35,  mult: 4,  up: [15, 2] },
  full:     { name: "Full House",      chips: 40,  mult: 4,  up: [25, 2] },
  quads:    { name: "Four of a Kind",  chips: 60,  mult: 7,  up: [30, 3] },
  sflush:   { name: "Straight Flush",  chips: 100, mult: 8,  up: [40, 4] },
  five:     { name: "Five of a Kind",  chips: 120, mult: 12, up: [35, 3] },
};
export const HAND_ORDER = ["high", "pair", "twopair", "trips", "straight", "flush", "full", "quads", "sflush", "five"];

export function handValues(run, type) {
  const h = HANDS[type], lv = (run.levels && run.levels[type]) || 1;
  return { chips: h.chips + h.up[0] * (lv - 1), mult: h.mult + h.up[1] * (lv - 1), level: lv };
}

/** Which suits a card counts as (wild = all, stone = none). */
const suitsOf = (c) => (c.stone ? [] : c.upg === "wild" ? SUITS : [c.s]);

function findStraight(cards, need) {
  // cards: non-stone. Returns cards forming the longest run (>= need), one per rank.
  const byRank = new Map();
  for (const c of cards) { if (!byRank.has(c.r)) byRank.set(c.r, c); }
  const has = (r) => byRank.has(r === 1 ? 14 : r);
  let best = null;
  for (let lo = 1; lo <= 10; lo++) {
    let len = 0;
    while (lo + len <= 14 && has(lo + len)) len++;
    if (len >= need && (!best || len > best.len)) best = { lo, len: Math.min(len, 5) };
  }
  if (!best) return null;
  const out = [];
  for (let r = best.lo; r < best.lo + best.len; r++) out.push(byRank.get(r === 1 ? 14 : r));
  return out;
}
function findFlush(cards, need) {
  let best = null;
  for (const s of SUITS) {
    const m = cards.filter((c) => suitsOf(c).includes(s));
    if (m.length >= need && (!best || m.length > best.length)) best = m;
  }
  return best;
}

/**
 * Evaluate up to 5 played cards. Returns { type, scoring: [cardIds] }.
 * opts.short = straights and flushes can be made with 4 cards.
 */
export function evaluate(cards, opts = {}) {
  const need = opts.short ? 4 : 5;
  const stones = cards.filter((c) => c.stone);
  const real = cards.filter((c) => !c.stone);
  const ids = (arr) => arr.map((c) => c.id);
  const withStones = (arr) => [...new Set([...ids(arr), ...ids(stones)])];
  if (!real.length) return { type: "high", scoring: ids(stones) };

  const groups = new Map();
  for (const c of real) { if (!groups.has(c.r)) groups.set(c.r, []); groups.get(c.r).push(c); }
  const gs = [...groups.values()].sort((a, b) => b.length - a.length || b[0].r - a[0].r);
  const flush = real.length >= need ? findFlush(real, need) : null;
  const straight = real.length >= need ? findStraight(real, need) : null;
  let sflush = null;
  if (flush && straight) {
    const sf = findStraight(flush, need);
    if (sf) sflush = sf;
  }

  if (gs[0].length >= 5) return { type: "five", scoring: withStones(gs[0]) };
  if (sflush) return { type: "sflush", scoring: withStones([...new Set([...sflush, ...flush])]) };
  if (gs[0].length === 4) return { type: "quads", scoring: withStones(gs[0]) };
  if (gs[0].length === 3 && gs[1] && gs[1].length >= 2) return { type: "full", scoring: withStones([...gs[0], ...gs[1]]) };
  if (flush) return { type: "flush", scoring: withStones(flush) };
  if (straight) return { type: "straight", scoring: withStones(straight) };
  if (gs[0].length === 3) return { type: "trips", scoring: withStones(gs[0]) };
  if (gs[0].length === 2 && gs[1] && gs[1].length === 2) return { type: "twopair", scoring: withStones([...gs[0], ...gs[1]]) };
  if (gs[0].length === 2) return { type: "pair", scoring: withStones(gs[0]) };
  const top = real.slice().sort((a, b) => b.r - a.r)[0];
  return { type: "high", scoring: withStones([top]) };
}
const hasPair = (cards) => {
  const seen = new Set();
  for (const c of cards) { if (c.stone) continue; if (seen.has(c.r)) return true; seen.add(c.r); }
  return false;
};

// ------------------------------------------------------------------ Characters
// Each Character may define hooks; all are pure and push steps through `ctx`.
//   onCard(ctx, card)   — once per scored card (and again on a retrigger)
//   onHeld(ctx, card)   — once per card still in hand
//   after(ctx)          — after all cards, left to right
//   payout(run)         — money at round end
//   onPlay / onDiscard / onRoundEnd — bookkeeping on run.chars[i].st
export const CHARACTERS = {
  regular:   { name: "The Regular", rarity: "C", price: 4, arch: "Generalist", desc: "+4 mult.",
    after: (x) => x.mult(4) },
  stack:     { name: "The Stack", rarity: "C", price: 4, arch: "Generalist", desc: "+30 chips.",
    after: (x) => x.chips(30) },
  florist:   { name: "The Florist", rarity: "C", price: 5, arch: "Flush", desc: "+3 mult for each ♥ scored.",
    onCard: (x, c) => { if (x.suitIs(c, "H")) x.mult(3); } },
  jeweller:  { name: "The Jeweller", rarity: "C", price: 5, arch: "Flush", desc: "+3 mult for each ♦ scored.",
    onCard: (x, c) => { if (x.suitIs(c, "D")) x.mult(3); } },
  groundskeeper: { name: "Groundskeeper", rarity: "C", price: 5, arch: "Flush", desc: "+3 mult for each ♣ scored.",
    onCard: (x, c) => { if (x.suitIs(c, "C")) x.mult(3); } },
  undertaker:{ name: "The Undertaker", rarity: "C", price: 5, arch: "Flush", desc: "+3 mult for each ♠ scored.",
    onCard: (x, c) => { if (x.suitIs(c, "S")) x.mult(3); } },
  tailor:    { name: "The Tailor", rarity: "C", price: 5, arch: "Flush", desc: "+10 mult on a Flush.",
    after: (x) => { if (x.contains("flush")) x.mult(10); } },
  twins:     { name: "Twins", rarity: "C", price: 4, arch: "Sets", desc: "+8 mult if the hand contains a pair.",
    after: (x) => { if (x.pair) x.mult(8); } },
  landlord:  { name: "The Landlord", rarity: "C", price: 5, arch: "Sets", desc: "+80 chips on Three of a Kind or better sets.",
    after: (x) => { if (["trips", "full", "quads", "five"].includes(x.type)) x.chips(80); } },
  shooter:   { name: "Straight Shooter", rarity: "C", price: 5, arch: "Straights", desc: "+12 mult on a Straight.",
    after: (x) => { if (x.contains("straight")) x.mult(12); } },
  tipjar:    { name: "Tip Jar", rarity: "C", price: 4, arch: "Economy", desc: "+$1 for each face card discarded.",
    onDiscard: (run, cards, ch, out) => { const n = cards.filter(isFace).length; if (n) out.money += n; } },
  nephew:    { name: "Dealer's Nephew", rarity: "C", price: 5, arch: "Control", desc: "+1 discard every round." },
  sharp:     { name: "The Sharp", rarity: "C", price: 5, arch: "Faces", desc: "Face cards give +30 chips when scored.",
    onCard: (x, c) => { if (isFace(c)) x.chips(30); } },
  pitboss:   { name: "Pit Boss", rarity: "U", price: 6, arch: "Sets", desc: "x2 mult if the hand contains a pair.",
    after: (x) => { if (x.pair) x.xmult(2); } },
  nightowl:  { name: "Night Owl", rarity: "U", price: 7, arch: "Generalist", desc: "x3 mult on the last play of a round.",
    after: (x) => { if (x.lastPlay) x.xmult(3); } },
  duchess:   { name: "The Duchess", rarity: "U", price: 7, arch: "Flush", desc: "x2 mult on a Flush.",
    after: (x) => { if (x.contains("flush")) x.xmult(2); } },
  syndicate: { name: "The Syndicate", rarity: "U", price: 7, arch: "Sets", desc: "x2 mult on Three of a Kind, Full House or better sets.",
    after: (x) => { if (["trips", "full", "quads", "five"].includes(x.type)) x.xmult(2); } },
  conductor: { name: "The Conductor", rarity: "U", price: 7, arch: "Straights", desc: "x2.5 mult on a Straight.",
    after: (x) => { if (x.contains("straight")) x.xmult(2.5); } },
  royals:    { name: "The Royals", rarity: "U", price: 7, arch: "Faces", desc: "x1.5 mult if at least 2 face cards score.",
    after: (x) => { if (x.faces >= 2) x.xmult(1.5); } },
  hotstreak: { name: "Hot Streak", rarity: "U", price: 6, arch: "Scaling", desc: "Gains +2 mult each time you repeat your last hand type. Resets otherwise.",
    stat: (ch) => `+${(ch.st && ch.st.m) || 0} mult`,
    onPlay: (run, ch, type) => { ch.st = ch.st || {}; ch.st.m = ch.st.last === type ? (ch.st.m || 0) + 2 : 0; ch.st.last = type; },
    after: (x, ch) => { const m = (ch.st && ch.st.m) || 0; if (m) x.mult(m); } },
  bouncer:   { name: "The Bouncer", rarity: "U", price: 6, arch: "Thin deck", desc: "+15 chips for each card removed from your deck this run.",
    stat: (ch, run) => `+${15 * (run.stats.removed || 0)} chips`,
    after: (x) => { const n = x.run.stats.removed || 0; if (n) x.chips(15 * n); } },
  loanshark: { name: "Loan Shark", rarity: "U", price: 6, arch: "Economy", desc: "Interest cap +$5. You pay $1 when each round ends.",
    payout: () => -1 },
  glasscutter: { name: "Glass Cutter", rarity: "U", price: 6, arch: "Enhancements", desc: "Glass cards never shatter." },
  banker:    { name: "The Banker", rarity: "U", price: 7, arch: "Economy", desc: "+1 mult for every $5 you hold.",
    after: (x) => { const n = Math.floor(Math.max(0, x.run.money) / 5); if (n) x.mult(n); } },
  collector: { name: "The Collector", rarity: "U", price: 6, arch: "Scaling", desc: "+2 mult for every Tip used this run.",
    stat: (ch, run) => `+${2 * (run.stats.tips || 0)} mult`,
    after: (x) => { const n = x.run.stats.tips || 0; if (n) x.mult(2 * n); } },
  counter:   { name: "Card Counter", rarity: "R", price: 8, arch: "Scaling", desc: "Gains x0.1 mult for every Ace scored this run.",
    stat: (ch, run) => `x${(1 + 0.1 * (run.stats.aces || 0)).toFixed(1)}`,
    after: (x) => { const n = x.run.stats.aces || 0; if (n) x.xmult(1 + 0.1 * n); } },
  society:   { name: "High Society", rarity: "R", price: 9, arch: "Faces", desc: "Face cards give x1.5 mult when scored.",
    onCard: (x, c) => { if (isFace(c)) x.xmult(1.5); } },
  bottom:    { name: "Bottom Dealer", rarity: "R", price: 8, arch: "Low cards", desc: "Scored 2s to 5s trigger twice." },
  shortdeck: { name: "Short Deck", rarity: "R", price: 8, arch: "Straights, Flush", desc: "Straights and Flushes can be made with 4 cards." },
  lastcall:  { name: "Last Call", rarity: "R", price: 8, arch: "Scaling", desc: "Gains x0.25 mult for each round cleared using 2 plays or fewer.",
    stat: (ch) => `x${(1 + 0.25 * ((ch.st && ch.st.n) || 0)).toFixed(2)}`,
    onRoundEnd: (run, ch, usedPlays) => { if (usedPlays <= 2) { ch.st = ch.st || {}; ch.st.n = (ch.st.n || 0) + 1; } },
    after: (x, ch) => { const n = (ch.st && ch.st.n) || 0; if (n) x.xmult(1 + 0.25 * n); } },
};
export const RARITY = { C: { name: "Common", w: 60 }, U: { name: "Uncommon", w: 32 }, R: { name: "Rare", w: 8 } };
const hasChar = (run, id) => run.chars.some((c) => c.id === id);

// ------------------------------------------------------------------ Tips & Tricks
export const ITEMS = {};
for (const t of HAND_ORDER) {
  if (t === "five") continue;
  ITEMS[`tip:${t}`] = { kind: "tip", hand: t, name: `${HANDS[t].name} Tip`, price: 3,
    desc: `Level up ${HANDS[t].name}: +${HANDS[t].up[0]} chips, +${HANDS[t].up[1]} mult.` };
}
const TRICKS = {
  hearts:   { name: "Red Pen",    desc: "Up to 3 selected cards become ♥.", max: 3, suit: "H" },
  diamonds: { name: "Rhinestone", desc: "Up to 3 selected cards become ♦.", max: 3, suit: "D" },
  clubs:    { name: "Chalk",      desc: "Up to 3 selected cards become ♣.", max: 3, suit: "C" },
  spades:   { name: "Black Ink",  desc: "Up to 3 selected cards become ♠.", max: 3, suit: "S" },
  copy:     { name: "Photocopy",  desc: "Add a copy of 1 selected card to your deck.", max: 1, min: 1 },
  burn:     { name: "Shredder",   desc: "Remove up to 2 selected cards from your deck.", max: 2 },
  rankup:   { name: "Promotion",  desc: "Raise up to 2 selected cards by one rank.", max: 2 },
  gold:     { name: "Gilding",    desc: "Make 1 selected card Gold.", max: 1, min: 1, upg: "gold" },
  glass:    { name: "Glassblower",desc: "Make 1 selected card Glass.", max: 1, min: 1, upg: "glass" },
  steel:    { name: "Forge",      desc: "Make 1 selected card Steel.", max: 1, min: 1, upg: "steel" },
  lucky:    { name: "Horseshoe",  desc: "Make up to 2 selected cards Lucky.", max: 2, upg: "lucky" },
  wild:     { name: "Joker Ink",  desc: "Make 1 selected card Wild.", max: 1, min: 1, upg: "wild" },
  stone:    { name: "Quarry",     desc: "Make 1 selected card Stone.", max: 1, min: 1, upg: "stone" },
};
for (const [k, t] of Object.entries(TRICKS)) ITEMS[`trick:${k}`] = { kind: "trick", trick: k, price: 3, min: 1, ...t };

// ------------------------------------------------------------------ rounds
export const STANDARD_TARGETS = [300, 700, 1400, 2600, 4500, 7000, 10000, 14000];
export const QUICK_TARGETS = [300, 900, 2500, 6000, 12000];
export const BASE_PAYOUT = [4, 5, 6, 5, 6, 7, 7, 8];
export const TWISTS = {
  suit:      { name: "Cold Suit",     desc: (t) => `${SUIT_SYM[t.suit]} ${SUIT_NAME[t.suit]} score nothing this round.` },
  plays3:    { name: "Short Night",   desc: () => "Only 3 plays this round." },
  firstzero: { name: "House Cut",     desc: () => "Your first play scores nothing." },
  discards1: { name: "No Mulligans",  desc: () => "Only 1 discard this round." },
  faces:     { name: "Faceless",      desc: () => "Face cards score nothing this round." },
  small:     { name: "Tight Table",   desc: () => "Hand size is 7 this round." },
  pairsout:  { name: "Odd Ones",      desc: () => "Pair and Two Pair score nothing this round." },
};
export const HAND_SIZE = 8, PLAYS = 4, DISCARDS = 3, MAX_CHARS = 5, MAX_ITEMS = 2;

export function isHighRoller(run, round) {
  if (run.length === "quick") return round === 3 || round === 5;
  return round === 3 || round === 6 || round === 8 || (round > 8 && round % 3 === 0);
}
export function targetFor(run, round) {
  const list = run.length === "quick" ? QUICK_TARGETS : STANDARD_TARGETS;
  if (round <= list.length) return list[round - 1];
  let t = list[list.length - 1];
  for (let r = list.length; r < round; r++) t *= 1.8;
  return Math.round(t / 1000) * 1000;
}
export function lastRound(run) { return run.endless ? Infinity : run.length === "quick" ? QUICK_TARGETS.length : STANDARD_TARGETS.length; }
function twistFor(run, round) {
  if (!isHighRoller(run, round)) return null;
  const r = rng(run.seed, "twist", round);
  // Twists escalate: the first High Roller is mild, the last can be anything.
  const mild = ["small", "discards1", "firstzero"];
  const first = run.length === "quick" ? 3 : 3;
  const keys = round <= first ? mild : round < lastRound(run) && round <= 8 ? [...mild, "suit", "plays3"] : Object.keys(TWISTS);
  const t = { id: keys[Math.floor(r() * keys.length)] };
  if (t.id === "suit") t.suit = SUITS[Math.floor(r() * 4)];
  return t;
}

// ------------------------------------------------------------------ run
/** Seat a new Character where it scores best: multipliers on the far right,
 *  everyone else just left of the first multiplier. Existing order is kept. */
export function addChar(run, id) {
  const ch = { id, st: {} };
  const firstX = run.chars.findIndex((c) => XMULT_AFTER.has(c.id));
  if (XMULT_AFTER.has(id) || firstX < 0) run.chars.push(ch);
  else run.chars.splice(firstX, 0, ch);
  return run.chars.indexOf(ch);
}

/**
 * opts: { seed, mode: 'free'|'daily', length: 'standard'|'quick', endless, startRound, money,
 *         sandbox, breakdown }
 */
export function newRun(opts = {}) {
  const run = {
    v: 1, seed: opts.seed || randomSeed(), mode: opts.mode || "free",
    length: opts.length || "standard", endless: !!opts.endless,
    sandbox: !!opts.sandbox, breakdown: !!opts.breakdown,
    round: Math.max(1, opts.startRound || 1), money: opts.money ?? 4,
    cards: baseDeck(), deck: [], chars: [], items: [], levels: {},
    stats: { removed: 0, aces: 0, tips: 0, plays: 0, best: null, rounds: [], hands: {}, copies: 0 },
    phase: "pick", rnd: null, shop: null, over: null, pick: null,
  };
  run.deck = Object.keys(run.cards);
  const r = rng(run.seed, "pick");
  const commons = shuffle(Object.keys(CHARACTERS).filter((id) => CHARACTERS[id].rarity === "C").sort(), r);
  run.pick = commons.slice(0, 3);
  return run;
}

/** The free opening pick: take 1 of 3 Commons (or skip), then round 1 deals. */
export function choosePick(run, idx) {
  if (run.phase !== "pick") return { error: "No pick now." };
  const id = run.pick[idx];
  if (id) addChar(run, id);
  run.pick = null;
  startRound(run);
  return {};
}

export function startRound(run) {
  const twist = twistFor(run, run.round);
  const handSize = HAND_SIZE - (twist && twist.id === "small" ? 1 : 0);
  let plays = PLAYS, discards = DISCARDS + (hasChar(run, "nephew") ? 1 : 0);
  if (twist && twist.id === "plays3") plays = 3;
  if (twist && twist.id === "discards1") discards = Math.min(discards, 1);
  const order = shuffle(run.deck.slice().sort(), rng(run.seed, "draw", run.round));
  run.rnd = {
    target: targetFor(run, run.round), twist, handSize,
    plays, discards, playsUsed: 0, score: 0,
    held: order.slice(0, handSize), pile: order.slice(handSize), log: [],
  };
  run.phase = "play";
  run.shop = null;
  return run;
}

function drawUp(run) {
  const R = run.rnd;
  while (R.held.length < R.handSize && R.pile.length) R.held.push(R.pile.shift());
}

// ------------------------------------------------------------------ scoring
/** Is this card switched off by the round's twist? */
function debuffed(run, c) {
  const t = run.rnd && run.rnd.twist;
  if (!t) return false;
  if (t.id === "suit") return !c.stone && c.upg !== "wild" && c.s === t.suit;
  if (t.id === "faces") return isFace(c);
  return false;
}

/**
 * Score a play without changing the run. Returns
 * { type, name, scoring, total, chips, mult, steps, broken, money, debuffed }.
 * Steps drive the scoring animation; each carries the running chips and mult.
 */
export function scorePlay(run, ids, opts = {}) {
  const R = run.rnd;
  const cards = ids.map((id) => run.cards[id]).filter(Boolean);
  const short = hasChar(run, "shortdeck");
  const ev = evaluate(cards, { short });
  const type = ev.type;
  const base = handValues(run, type);
  let chips = base.chips, mult = base.mult;
  const steps = [{ t: "base", type, chips, mult, level: base.level }];
  const out = { money: 0, broken: [], aces: 0 };
  const playIndex = R.playsUsed;
  const lastPlay = R.plays - R.playsUsed === 1;
  const live = cards.filter((c) => !debuffed(run, c));
  const containsSet = new Set([type]);
  if (type === "sflush") { containsSet.add("straight"); containsSet.add("flush"); }
  const ctx = {
    run, type, lastPlay, pair: hasPair(live),
    faces: ev.scoring.map((id) => run.cards[id]).filter((c) => isFace(c) && !debuffed(run, c)).length,
    contains: (t) => containsSet.has(t),
    suitIs: (c, s) => suitsOf(c).includes(s),
    src: null,
    chips(n) { chips += n; steps.push({ t: "chips", src: this.src, n, chips, mult }); },
    mult(n) { mult += n; steps.push({ t: "mult", src: this.src, n, chips, mult }); },
    xmult(n) { mult = mult * n; steps.push({ t: "xmult", src: this.src, n, chips, mult }); },
  };
  const scoring = ev.scoring.map((id) => run.cards[id]);
  const charsWith = (hook) => run.chars.map((ch, i) => ({ ch, i, def: CHARACTERS[ch.id] })).filter((o) => o.def && o.def[hook]);

  for (const c of scoring) {
    if (debuffed(run, c)) { steps.push({ t: "debuff", src: { card: c.id }, chips, mult }); continue; }
    const times = hasChar(run, "bottom") && !c.stone && c.r >= 2 && c.r <= 5 ? 2 : 1;
    for (let k = 0; k < times; k++) {
      if (k) steps.push({ t: "retrigger", src: { card: c.id }, chips, mult });
      ctx.src = { card: c.id };
      ctx.chips(c.stone ? 50 : cardChips(c.r));
      if (c.upg === "glass") ctx.xmult(2);
      if (c.upg === "lucky" && !opts.preview) {
        const r = rng(run.seed, "lucky", run.round, playIndex, c.id, k)();
        if (r < 0.2) ctx.mult(20);
      }
      if (!c.stone && c.r === 14) out.aces++;
      for (const { ch, i, def } of charsWith("onCard")) { ctx.src = { char: i, card: c.id }; def.onCard(ctx, c, ch); }
    }
    if (c.upg === "glass" && !hasChar(run, "glasscutter") && !opts.preview) {
      if (rng(run.seed, "glass", run.round, playIndex, c.id)() < 0.25) out.broken.push(c.id);
    }
  }
  for (const id of R.held) {
    if (ids.includes(id)) continue;
    const c = run.cards[id];
    if (!c || debuffed(run, c)) continue;
    if (c.upg === "steel") { ctx.src = { held: c.id }; ctx.xmult(1.5); }
  }
  for (const { ch, i, def } of charsWith("after")) { ctx.src = { char: i }; def.after(ctx, ch); }

  let total = Math.floor(chips * mult);
  const t = R.twist;
  let zeroed = null;
  if (t && t.id === "firstzero" && playIndex === 0) zeroed = "House Cut";
  if (t && t.id === "pairsout" && (type === "pair" || type === "twopair")) zeroed = "Odd Ones";
  if (zeroed) { total = 0; steps.push({ t: "zero", why: zeroed, chips, mult }); }
  return { type, name: HANDS[type].name, scoring: ev.scoring, total, chips, mult, steps,
    broken: out.broken, aces: out.aces };
}

// ------------------------------------------------------------------ actions
// Each action changes `run` in place and returns a result (or { error }).

export function play(run, ids) {
  const R = run.rnd;
  if (run.phase !== "play") return { error: "Not in a round." };
  if (!ids.length || ids.length > 5) return { error: "Play 1 to 5 cards." };
  if (!ids.every((id) => R.held.includes(id))) return { error: "Those cards aren't in your hand." };
  if (R.playsUsed >= R.plays) return { error: "No plays left." };
  const res = scorePlay(run, ids);
  R.playsUsed++;
  R.score += res.total;
  run.stats.plays++;
  run.stats.aces += res.aces;
  run.stats.hands[res.type] = (run.stats.hands[res.type] || 0) + 1;
  if (!run.stats.best || res.total > run.stats.best.score)
    run.stats.best = { score: res.total, type: res.type, round: run.round, cards: ids.slice() };
  run.chars.forEach((ch) => { const d = CHARACTERS[ch.id]; if (d && d.onPlay) d.onPlay(run, ch, res.type); });
  for (const id of res.broken) removeCard(run, id, false);
  R.held = R.held.filter((id) => !ids.includes(id));
  R.log.push({ a: "play", ids: ids.slice(), score: res.total, type: res.type });
  drawUp(run);
  const cleared = R.score >= R.target;
  if (cleared) endRound(run);
  else if (R.playsUsed >= R.plays || (!R.held.length && !R.pile.length)) failRound(run);
  return { ...res, cleared, failed: run.phase === "over" || run.phase === "failed" };
}

export function discard(run, ids) {
  const R = run.rnd;
  if (run.phase !== "play") return { error: "Not in a round." };
  if (!ids.length || ids.length > 5) return { error: "Discard 1 to 5 cards." };
  if (R.discards <= 0) return { error: "No discards left." };
  if (!ids.every((id) => R.held.includes(id))) return { error: "Those cards aren't in your hand." };
  R.discards--;
  const cards = ids.map((id) => run.cards[id]);
  const out = { money: 0 };
  run.chars.forEach((ch) => { const d = CHARACTERS[ch.id]; if (d && d.onDiscard) d.onDiscard(run, cards, ch, out); });
  run.money += out.money;
  R.held = R.held.filter((id) => !ids.includes(id));
  R.log.push({ a: "discard", ids: ids.slice() });
  drawUp(run);
  return { money: out.money };
}

function removeCard(run, id, countIt = true) {
  run.deck = run.deck.filter((d) => d !== id);
  if (run.rnd) {
    run.rnd.held = run.rnd.held.filter((d) => d !== id);
    run.rnd.pile = run.rnd.pile.filter((d) => d !== id);
  }
  delete run.cards[id];
  if (countIt) run.stats.removed++;
}

export function payoutFor(run) {
  const R = run.rnd;
  const lines = [];
  const base = BASE_PAYOUT[Math.min(run.round, BASE_PAYOUT.length) - 1] + (run.round > BASE_PAYOUT.length ? 2 : 0);
  lines.push({ label: isHighRoller(run, run.round) ? "High Roller cleared" : "Round cleared", amt: base });
  const unused = R.plays - R.playsUsed;
  if (unused > 0) lines.push({ label: `${unused} unused play${unused > 1 ? "s" : ""}`, amt: unused });
  const gold = R.held.filter((id) => run.cards[id] && run.cards[id].upg === "gold").length;
  if (gold) lines.push({ label: `${gold} Gold card${gold > 1 ? "s" : ""} held`, amt: 3 * gold });
  const cap = 5 + (hasChar(run, "loanshark") ? 5 : 0);
  const interest = Math.min(cap, Math.floor(Math.max(0, run.money) / 5));
  if (interest) lines.push({ label: `Interest (cap $${cap})`, amt: interest });
  for (const ch of run.chars) {
    const d = CHARACTERS[ch.id];
    if (d && d.payout) { const a = d.payout(run, ch); if (a) lines.push({ label: d.name, amt: a }); }
  }
  return lines;
}

/** The hand played most this round (ties: the later one). */
export function houseTipHand(run) {
  const n = {}; let best = null;
  for (const l of run.rnd.log) if (l.a === "play" && l.type) { n[l.type] = (n[l.type] || 0) + 1; if (!best || n[l.type] >= n[best]) best = l.type; }
  return best;
}
function endRound(run) {
  const R = run.rnd;
  const tip = houseTipHand(run);
  if (tip) { run.levels[tip] = (run.levels[tip] || 1) + 1; run.lastTip = { hand: tip, level: run.levels[tip] }; }
  const lines = payoutFor(run);
  const total = lines.reduce((s, l) => s + l.amt, 0);
  run.money += total;
  run.chars.forEach((ch) => { const d = CHARACTERS[ch.id]; if (d && d.onRoundEnd) d.onRoundEnd(run, ch, R.playsUsed); });
  run.stats.rounds.push({ round: run.round, score: R.score, target: R.target, plays: R.playsUsed });
  run.lastPayout = { lines, total };
  if (run.round >= lastRound(run)) { run.phase = "won"; run.over = { won: true, round: run.round }; return; }
  run.phase = "shop";
  run.shop = makeShop(run);
}
function failRound(run) {
  const R = run.rnd;
  run.stats.rounds.push({ round: run.round, score: R.score, target: R.target, plays: R.playsUsed, failed: true });
  run.phase = "over";
  run.over = { won: false, round: run.round, score: R.score, target: R.target };
}

/** Free Run only: replay the round you just lost, from the same deal. */
export function retryRound(run) {
  if (run.mode !== "free" || run.phase !== "over" || run.over.won) return { error: "Retry is only in Free Run." };
  run.stats.rounds.pop();
  run.over = null;
  startRound(run);
  return {};
}

/** Endless: after winning the last round, carry on. */
export function continueEndless(run) {
  if (run.phase !== "won") return { error: "Run isn't won yet." };
  run.endless = true;
  run.over = null;
  run.phase = "shop";
  run.shop = makeShop(run);
  return {};
}

// ------------------------------------------------------------------ shop
function pickWeighted(r, list) {
  const total = list.reduce((s, x) => s + x.w, 0);
  let n = r() * total;
  for (const x of list) { if ((n -= x.w) < 0) return x; }
  return list[list.length - 1];
}
function rollOffer(run, r, taken) {
  const kind = pickWeighted(r, [{ k: "char", w: 60 }, { k: "tip", w: 25 }, { k: "trick", w: 15 }]).k;
  if (kind === "char") {
    const rar = pickWeighted(r, Object.entries(RARITY).map(([k, v]) => ({ k, w: v.w }))).k;
    let pool = Object.keys(CHARACTERS).filter((id) => CHARACTERS[id].rarity === rar && !hasChar(run, id) && !taken.has(id));
    if (!pool.length) pool = Object.keys(CHARACTERS).filter((id) => !hasChar(run, id) && !taken.has(id));
    if (pool.length) {
      const id = pool[Math.floor(r() * pool.length)];
      taken.add(id);
      return { kind: "char", id, price: CHARACTERS[id].price };
    }
  }
  const pool = Object.keys(ITEMS).filter((k) => ITEMS[k].kind === (kind === "char" ? "tip" : kind));
  const id = pool[Math.floor(r() * pool.length)];
  return { kind: "item", id, price: ITEMS[id].price };
}
function rollPack(run, r) {
  const ups = ["gold", "glass", "steel", "lucky", "wild", "stone", null, null];
  const cards = [];
  for (let i = 0; i < 3; i++) {
    const s = SUITS[Math.floor(r() * 4)], rank = 2 + Math.floor(r() * 13);
    const upg = ups[Math.floor(r() * ups.length)];
    cards.push({ r: rank, s, upg, stone: upg === "stone" || undefined });
  }
  return { price: 4, cards, taken: false };
}
function makeShop(run, rerolls = 0) {
  const r = rng(run.seed, "shop", run.round, rerolls);
  const taken = new Set();
  return {
    offers: [0, 1, 2, 3].map(() => rollOffer(run, r, taken)),
    pack: rerolls ? (run.shop && run.shop.pack) : rollPack(run, r),
    rerolls, rerollCost: 5 + rerolls,
  };
}

export function buy(run, idx) {
  const S = run.shop; if (!S) return { error: "The shop is closed." };
  const o = S.offers[idx];
  if (!o || o.sold) return { error: "Already sold." };
  if (!run.sandbox && run.money < o.price) return { error: "Not enough money." };
  if (o.kind === "char" && run.chars.length >= MAX_CHARS) return { error: "Character slots are full. Sell one first." };
  if (o.kind === "item" && run.items.length >= MAX_ITEMS) return { error: "Item slots are full. Use one first." };
  if (!run.sandbox) run.money -= o.price;
  if (o.kind === "char") addChar(run, o.id);
  else run.items.push(o.id);
  o.sold = true;
  return {};
}
export function buyPack(run, cardIdx) {
  const S = run.shop; if (!S || !S.pack) return { error: "No pack." };
  const P = S.pack;
  if (P.taken) return { error: "Already opened." };
  if (!run.sandbox && run.money < P.price) return { error: "Not enough money." };
  const c = P.cards[cardIdx]; if (!c) return { error: "Pick a card." };
  if (!run.sandbox) run.money -= P.price;
  addCard(run, c);
  P.taken = true;
  return {};
}
function addCard(run, c) {
  run.stats.copies++;
  const id = `${c.r}${c.s}~${run.stats.copies}`;
  run.cards[id] = { id, r: c.r, s: c.s, upg: c.upg || null, stone: c.upg === "stone" || undefined };
  run.deck.push(id);
  return id;
}
export function reroll(run) {
  const S = run.shop; if (!S) return { error: "The shop is closed." };
  if (!run.sandbox && run.money < S.rerollCost) return { error: "Not enough money." };
  if (!run.sandbox) run.money -= S.rerollCost;
  run.shop = makeShop(run, S.rerolls + 1);
  return {};
}
export const sellPrice = (ch) => Math.max(1, Math.floor(CHARACTERS[ch.id].price / 2));
export function sell(run, idx) {
  const ch = run.chars[idx]; if (!ch) return { error: "No Character there." };
  run.money += sellPrice(ch);
  run.chars.splice(idx, 1);
  return {};
}
export function moveChar(run, from, to) {
  if (from === to || !run.chars[from] || to < 0 || to >= run.chars.length) return {};
  const [c] = run.chars.splice(from, 1);
  run.chars.splice(to, 0, c);
  return {};
}
export function nextRound(run) {
  if (run.phase !== "shop") return { error: "Not in the shop." };
  run.round++;
  startRound(run);
  return {};
}

/** Use a Tip (any time) or a Trick (during a round, on selected cards). */
export function useItem(run, idx, ids = []) {
  const key = run.items[idx]; if (!key) return { error: "No item there." };
  const it = ITEMS[key];
  if (it.kind === "tip") {
    run.levels[it.hand] = (run.levels[it.hand] || 1) + 1;
    run.stats.tips++;
    run.items.splice(idx, 1);
    return { leveled: it.hand, level: run.levels[it.hand] };
  }
  if (run.phase !== "play") return { error: "Use Tricks during a round, on cards in your hand." };
  const min = it.min || 1;
  if (ids.length < min || ids.length > it.max) return { error: it.max === 1 ? "Select 1 card." : `Select 1 to ${it.max} cards.` };
  if (!ids.every((id) => run.rnd.held.includes(id))) return { error: "Select cards in your hand." };
  const res = { changed: ids.slice() };
  if (it.suit) ids.forEach((id) => { const c = run.cards[id]; if (!c.stone) c.s = it.suit; });
  else if (it.upg) ids.forEach((id) => { const c = run.cards[id]; c.upg = it.upg; c.stone = it.upg === "stone" || undefined; });
  else if (it.trick === "rankup") ids.forEach((id) => { const c = run.cards[id]; if (!c.stone && c.r < 14) c.r++; });
  else if (it.trick === "copy") { const c = run.cards[ids[0]]; res.added = addCard(run, c); }
  else if (it.trick === "burn") { ids.forEach((id) => removeCard(run, id)); drawUp(run); res.removed = ids.slice(); }
  run.items.splice(idx, 1);
  return res;
}

// ------------------------------------------------------------------ sandbox (Free Run testing)
export function sandboxAddChar(run, id) {
  if (!CHARACTERS[id] || hasChar(run, id) || run.chars.length >= MAX_CHARS) return { error: "Can't add that." };
  addChar(run, id); return {};
}
export function sandboxAddItem(run, id) {
  if (!ITEMS[id] || run.items.length >= MAX_ITEMS) return { error: "Item slots are full." };
  run.items.push(id); return {};
}

// ------------------------------------------------------------------ helpers for UI and bots
export function subsets(arr, max = 5) {
  const out = [];
  const n = arr.length;
  for (let m = 1; m < 1 << n; m++) {
    let bits = 0, x = m; while (x) { bits += x & 1; x >>= 1; }
    if (bits > max) continue;
    const s = []; for (let i = 0; i < n; i++) if (m & (1 << i)) s.push(arr[i]);
    out.push(s);
  }
  return out;
}
/** Best play by raw score (used by the hint, the bot and the simulator). */
export function bestPlay(run) {
  let best = null;
  for (const ids of subsets(run.rnd.held)) {
    const s = scorePlay(run, ids, { preview: true });
    if (!best || s.total > best.total || (s.total === best.total && ids.length < best.ids.length)) best = { ids, total: s.total, type: s.type };
  }
  return best;
}
export function sortHeld(run, by) {
  const C = run.cards;
  const sv = (id) => (C[id].stone ? -1 : C[id].r);
  run.rnd.held.sort((a, b) => by === "suit"
    ? (SUITS.indexOf(C[a].s) - SUITS.indexOf(C[b].s)) || sv(b) - sv(a)
    : sv(b) - sv(a) || SUITS.indexOf(C[a].s) - SUITS.indexOf(C[b].s));
}
// Order only matters between Characters that add mult after the cards (+) and those
// that multiply it after the cards (x): adders should sit to the left of multipliers.
export const XMULT_AFTER = new Set(["pitboss", "nightowl", "counter", "lastcall", "duchess", "syndicate", "conductor", "royals"]);
export const ADDMULT_AFTER = new Set(["regular", "tailor", "twins", "shooter", "hotstreak", "banker", "collector"]);
export const charKind = (id) => (XMULT_AFTER.has(id) ? "x" : ADDMULT_AFTER.has(id) ? "+" : "card");
/** The first multiplier sitting left of an adder, or null when the order is already best. */
export function orderProblem(run) {
  const ids = run.chars.map((c) => c.id);
  for (let i = 0; i < ids.length; i++) {
    if (!XMULT_AFTER.has(ids[i])) continue;
    const j = ids.findIndex((id, k) => k > i && ADDMULT_AFTER.has(id));
    if (j > i) return { x: i, add: j };
  }
  return null;
}
/** Move every after-multiplier to the right, keeping everything else in order. */
export function bestOrder(run) {
  run.chars = [...run.chars.filter((c) => !XMULT_AFTER.has(c.id)), ...run.chars.filter((c) => XMULT_AFTER.has(c.id))];
  return {};
}
export function charStat(run, ch) { const d = CHARACTERS[ch.id]; return d && d.stat ? d.stat(ch, run) : ""; }

// ------------------------------------------------------------------ bot (simulator + future seats)
const ARCH_PREF = {
  flush: ["duchess", "florist", "jeweller", "groundskeeper", "undertaker", "tailor", "shortdeck", "nightowl", "regular"],
  sets: ["syndicate", "twins", "pitboss", "landlord", "nightowl", "regular", "stack", "hotstreak"],
  faces: ["royals", "sharp", "society", "tipjar", "regular", "nightowl", "pitboss"],
  econ: ["banker", "loanshark", "tipjar", "regular", "nightowl", "counter", "lastcall"],
};
export function botArch(run) { return Object.keys(ARCH_PREF)[Math.floor(rng(run.seed, "arch")() * 4)]; }

/** One bot decision. Returns the action taken (for logs). */
export function botStep(run, arch = "sets", level = "medium") {
  if (run.phase === "pick") {
    const pref = ARCH_PREF[arch];
    const ranked = run.pick.map((id, i) => ({ i, p: pref.indexOf(id) < 0 ? 99 : pref.indexOf(id) })).sort((a, b) => a.p - b.p);
    choosePick(run, ranked[0].i); return { a: "pick" };
  }
  if (run.phase === "play") {
    const R = run.rnd;
    // use tips immediately
    const tipIdx = run.items.findIndex((k) => ITEMS[k].kind === "tip");
    if (tipIdx >= 0) { useItem(run, tipIdx); return { a: "tip" }; }
    const best = bestPlay(run);
    const need = R.target - R.score;
    const left = R.plays - R.playsUsed;
    if (best.total >= need || R.discards <= 0 || left <= 1 || level === "easy") { play(run, best.ids); return { a: "play", ...best }; }
    // can the best play times plays left reach it? if comfortably, play.
    if (best.total * left >= need * 1.2) { play(run, best.ids); return { a: "play", ...best }; }
    const C = run.cards;
    if (level === "hard") {
      const pick = smartDiscard(run, best);
      if (!pick) { play(run, best.ids); return { a: "play", ...best }; }
      discard(run, pick); return { a: "discard", ids: pick };
    }
    // discard: keep cards that help the archetype
    const keep = new Set(best.ids);
    if (arch === "flush") {
      const counts = {}; R.held.forEach((id) => suitsOf(C[id]).forEach((s) => { counts[s] = (counts[s] || 0) + 1; }));
      const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      if (top) R.held.forEach((id) => { if (suitsOf(C[id]).includes(top[0])) keep.add(id); });
    } else if (arch === "faces") R.held.forEach((id) => { if (isFace(C[id])) keep.add(id); });
    const toss = R.held.filter((id) => !keep.has(id)).sort((a, b) => (C[a].stone ? 99 : C[a].r) - (C[b].stone ? 99 : C[b].r)).slice(0, 5);
    if (!toss.length) { play(run, best.ids); return { a: "play", ...best }; }
    discard(run, toss); return { a: "discard", ids: toss };
  }
  if (run.phase === "shop") {
    const S = run.shop, pref = ARCH_PREF[arch];
    const keepMoney = level === "hard" && run.round >= 3 ? 5 : 0;
    // buy characters in our preference list, best first
    const offers = S.offers.map((o, i) => ({ o, i })).filter(({ o }) => !o.sold);
    offers.sort((a, b) => score(b.o) - score(a.o));
    function score(o) {
      if (o.kind === "char") { const p = pref.indexOf(o.id); return p >= 0 ? 100 - p : CHARACTERS[o.id].rarity === "R" ? 60 : 20; }
      return ITEMS[o.id].kind === "tip" ? 40 : 0;
    }
    for (const { o, i } of offers) {
      if (score(o) < 20) continue;
      if (o.kind === "char" && run.chars.length >= MAX_CHARS) {
        // replace the weakest if this is better
        const worst = run.chars.map((c, j) => ({ j, s: score({ kind: "char", id: c.id }) })).sort((a, b) => a.s - b.s)[0];
        if (worst.s + 10 < score(o)) sell(run, worst.j); else continue;
      }
      if (run.money - o.price >= keepMoney * (o.kind === "char" && score(o) > 90 ? 0 : 1)) {
        const r = buy(run, i); if (!r.error) return { a: "buy", id: o.id };
      }
    }
    if (level === "hard") {
      bestOrder(run);
    }
    nextRound(run); return { a: "next" };
  }
  return { a: "none" };
}
/**
 * Hard bot discards: try a few "keep" plans (sets, each suit, best straight run),
 * sample redraws, and pick the plan whose expected best play beats playing now.
 * Returns ids to discard, or null to play instead.
 */
function smartDiscard(run, best) {
  const R = run.rnd, C = run.cards;
  const held = R.held;
  const plans = [];
  const counts = {};
  held.forEach((id) => { const c = C[id]; if (!c.stone) counts[c.r] = (counts[c.r] || 0) + 1; });
  plans.push(held.filter((id) => C[id].stone || counts[C[id].r] >= 2));
  for (const s of SUITS) {
    const keep = held.filter((id) => suitsOf(C[id]).includes(s));
    if (keep.length >= 3) plans.push(keep);
  }
  const ranks = [...new Set(held.filter((id) => !C[id].stone).map((id) => C[id].r))];
  for (let lo = 1; lo <= 10; lo++) {
    const want = [0, 1, 2, 3, 4].map((k) => (lo + k === 1 ? 14 : lo + k));
    const hit = want.filter((r) => ranks.includes(r));
    if (hit.length >= 3) plans.push(hit.map((r) => held.find((id) => C[id].r === r)));
  }
  plans.push(best.ids.slice());
  const left = R.plays - R.playsUsed;
  let choice = null, choiceEV = best.total * 1.08; // a small bias to just play
  const seen = new Set();
  for (const keep of plans) {
    const toss = held.filter((id) => !keep.includes(id)).slice(0, 5);
    const key = toss.slice().sort().join();
    if (!toss.length || seen.has(key)) continue;
    seen.add(key);
    let sum = 0;
    const N = 8;
    for (let i = 0; i < N; i++) {
      const r = rng(run.seed, "botmc", run.round, R.log.length, i);
      const pile = shuffle(R.pile, r);
      const sim = { ...run, rnd: { ...R, held: [...held.filter((id) => !toss.includes(id)), ...pile.slice(0, toss.length)] } };
      sum += bestPlay(sim).total;
    }
    const ev = sum / N;
    if (ev > choiceEV) { choiceEV = ev; choice = toss; }
  }
  // Only discard when a play now won't get us there anyway.
  if (choice && best.total * left >= (R.target - R.score) * 1.5) return null;
  return choice;
}

/** Run a bot to the end; returns the run. */
export function simulate(seed, arch, level = "medium", opts = {}) {
  const run = newRun({ seed, ...opts });
  arch = arch || botArch(run);
  let guard = 0;
  while ((run.phase === "pick" || run.phase === "play" || run.phase === "shop") && guard++ < 2000) botStep(run, arch, level);
  return run;
}
