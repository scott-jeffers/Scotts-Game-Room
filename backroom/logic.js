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
  gold:  { name: "Gold",  desc: "+$1 every time you play a hand while it stays in your hand, and +$3 if it's in your hand when the round ends." },
  glass: { name: "Glass", desc: "x2 mult when scored. 1 in 4 chance to shatter." },
  steel: { name: "Steel", desc: "x1.5 mult while held in hand." },
  lucky: { name: "Lucky", desc: "1 in 5 chance of +20 mult when scored." },
  wild:  { name: "Wild",  desc: "Counts as every suit." },
  stone: { name: "Stone", desc: "+50 chips. No rank or suit, but Stones match each other (two Stones are a Pair). Always scores." },
};

function baseDeck(deck = "classic") {
  const cards = {};
  if (deck === "twotone") {
    for (const s of ["H", "S"]) for (let r = 2; r <= 14; r++) for (const k of ["", "~b"]) cards[`${r}${s}${k}`] = { id: `${r}${s}${k}`, r, s, upg: null };
    return cards;
  }
  for (const s of SUITS) for (let r = 2; r <= 14; r++) {
    if (deck === "nofaces" && r >= 11 && r <= 13) continue;
    cards[`${r}${s}`] = { id: `${r}${s}`, r, s, upg: null };
  }
  return cards;
}

// ------------------------------------------------------------------ hands
// Hands level up in FAMILIES, so Pair and Two Pair grow together, and so on.
export const HANDS = {
  high:     { name: "High Card",       chips: 5,   mult: 1,  fam: ["high"] },
  pair:     { name: "Pair",            chips: 10,  mult: 2,  fam: ["pairs"] },
  twopair:  { name: "Two Pair",        chips: 20,  mult: 2,  fam: ["pairs"] },
  trips:    { name: "Three of a Kind", chips: 30,  mult: 3,  fam: ["sets"] },
  straight: { name: "Straight",        chips: 30,  mult: 4,  fam: ["straights"] },
  flush:    { name: "Flush",           chips: 40,  mult: 5,  fam: ["flushes"] },
  full:     { name: "Full House",      chips: 40,  mult: 4,  fam: ["sets"] },
  quads:    { name: "Four of a Kind",  chips: 60,  mult: 7,  fam: ["sets"] },
  sflush:   { name: "Straight Flush",  chips: 100, mult: 8,  fam: ["straights", "flushes"] },
  five:     { name: "Five of a Kind",  chips: 120, mult: 12, fam: ["sets"] },
};
export const HAND_ORDER = ["high", "pair", "twopair", "trips", "straight", "flush", "full", "quads", "sflush", "five"];
/** Each family: what one level adds to every hand in it, and its mastery milestones. */
export const FAMILIES = {
  pairs:     { name: "Pairs",            short: "Pair · Two Pair",                      hands: ["pair", "twopair"],               up: [15, 1], color: "#3a8dde" },
  sets:      { name: "Three of a Kind+", short: "Three of a Kind · Full House · Four or Five of a Kind", hands: ["trips", "full", "quads", "five"], up: [25, 2], color: "#c8242f" },
  straights: { name: "Straights",        short: "Straight · Straight Flush",            hands: ["straight", "sflush"],            up: [30, 2], color: "#2e9d55" },
  flushes:   { name: "Flushes",          short: "Flush · Straight Flush",               hands: ["flush", "sflush"],               up: [25, 3], color: "#8f2b5c" },
  high:      { name: "High Card",        short: "No matching cards",                    hands: ["high"],                          up: [15, 1], color: "#6b6b6b" },
};
export const FAMILY_ORDER = ["pairs", "sets", "straights", "flushes", "high"];
/** Mastery: at these levels every hand in the family gets a multiplier on top. */
export const MASTERY = [[12, 4], [8, 3], [5, 2], [3, 1.5]];
export const masteryX = (lv) => { for (const [at, x] of MASTERY) if (lv >= at) return x; return 1; };
export const nextMastery = (lv) => { const m = MASTERY.slice().reverse().find(([at]) => lv < at); return m ? { at: m[0], x: m[1] } : null; };
export const famLevel = (run, f) => (run.levels && run.levels[f]) || 1;
export const familyOf = (type) => HANDS[type].fam[0];

export function handValues(run, type) {
  const h = HANDS[type];
  let chips = h.chips, mult = h.mult, level = 1;
  for (const f of h.fam) {
    const lv = famLevel(run, f), up = FAMILIES[f].up;
    chips += up[0] * (lv - 1); mult += up[1] * (lv - 1); level = Math.max(level, lv);
  }
  return { chips, mult, level, mastery: masteryX(level) };
}
/** Level a family up by n. Returns { family, from, to, mastered: x|null }. */
export function levelUp(run, f, n = 1) {
  const from = famLevel(run, f), to = from + n;
  run.levels[f] = to;
  const mastered = masteryX(to) > masteryX(from) ? masteryX(to) : null;
  return { family: f, from, to, mastered };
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
  // Stones have no rank or suit, but they match each other: two Stones are a Pair,
  // three are Three of a Kind, and so on. They rank below a 2 when breaking ties.
  const groups = new Map();
  for (const c of real) { if (!groups.has(c.r)) groups.set(c.r, []); groups.get(c.r).push(c); }
  if (stones.length) groups.set(0, stones);
  const gr = (g) => (g[0].stone ? 0 : g[0].r);
  const gs = [...groups.values()].sort((a, b) => b.length - a.length || gr(b) - gr(a));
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
  if (!real.length) return { type: "high", scoring: ids(stones) };
  const top = real.slice().sort((a, b) => b.r - a.r)[0];
  return { type: "high", scoring: withStones([top]) };
}
/** True when any two played cards match: same rank, or two Stones. */
const hasPair = (cards) => {
  const seen = new Set();
  for (const c of cards) { const k = c.stone ? "stone" : c.r; if (seen.has(k)) return true; seen.add(k); }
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
  // ---- Generalist
  regular:   { name: "The Regular", rarity: "C", price: 4, arch: "Generalist", desc: "+4 mult.",
    after: (x) => x.mult(4) },
  stack:     { name: "The Stack", rarity: "C", price: 4, arch: "Generalist", desc: "+30 chips.",
    after: (x) => x.chips(30) },
  nephew:    { name: "Dealer's Nephew", rarity: "C", price: 6, arch: "Generalist", desc: "+1 hand every round." },
  nightowl:  { name: "Night Owl", rarity: "U", price: 7, arch: "Generalist", desc: "x3 mult on the last hand of a round.",
    after: (x) => { if (x.lastPlay) x.xmult(3); } },
  purist:    { name: "The Purist", rarity: "U", price: 7, arch: "Generalist", desc: "x2 mult if you haven't discarded this round.",
    after: (x) => { if (!x.discarded) x.xmult(2); } },
  // ---- Flush
  florist:   { name: "The Florist", rarity: "C", price: 5, arch: "Flush", desc: "+4 mult for each ♥ scored.",
    onCard: (x, c) => { if (x.suitIs(c, "H")) x.mult(4); } },
  jeweller:  { name: "The Jeweller", rarity: "C", price: 5, arch: "Flush", desc: "+4 mult for each ♦ scored.",
    onCard: (x, c) => { if (x.suitIs(c, "D")) x.mult(4); } },
  groundskeeper: { name: "Groundskeeper", rarity: "C", price: 5, arch: "Flush", desc: "+4 mult for each ♣ scored.",
    onCard: (x, c) => { if (x.suitIs(c, "C")) x.mult(4); } },
  undertaker:{ name: "The Undertaker", rarity: "C", price: 5, arch: "Flush", desc: "+4 mult for each ♠ scored.",
    onCard: (x, c) => { if (x.suitIs(c, "S")) x.mult(4); } },
  tailor:    { name: "The Tailor", rarity: "C", price: 5, arch: "Flush", desc: "+15 mult on a Flush.",
    after: (x) => { if (x.contains("flush")) x.mult(15); } },
  duchess:   { name: "The Duchess", rarity: "U", price: 7, arch: "Flush", desc: "x2.5 mult on a Flush.",
    after: (x) => { if (x.contains("flush")) x.xmult(2.5); } },
  matchmaker:{ name: "The Matchmaker", rarity: "U", price: 7, arch: "Flush", desc: "x1.5 mult if every scored card is the same colour.",
    after: (x) => { if (x.oneColour) x.xmult(1.5); } },
  heiress:   { name: "The Heiress", rarity: "R", price: 9, arch: "Flush", desc: "x4 mult on a Flush.",
    after: (x) => { if (x.contains("flush")) x.xmult(4); } },
  // ---- Sets
  twins:     { name: "Twins", rarity: "C", price: 4, arch: "Matching ranks", desc: "+8 mult if your hand has a pair in it. Two Pair, Three of a Kind, Full House and two Stones all count.",
    after: (x) => { if (x.pair) x.mult(8); } },
  landlord:  { name: "The Landlord", rarity: "C", price: 5, arch: "Matching ranks", desc: "+80 chips on Three of a Kind, Full House, or Four or Five of a Kind.",
    after: (x) => { if (["trips", "full", "quads", "five"].includes(x.type)) x.chips(80); } },
  pitboss:   { name: "Pit Boss", rarity: "U", price: 6, arch: "Matching ranks", desc: "x1.5 mult if your hand has a pair in it. Two Pair, Three of a Kind, Full House and two Stones all count.",
    after: (x) => { if (x.pair) x.xmult(1.5); } },
  bookie:    { name: "The Bookie", rarity: "U", price: 6, arch: "Matching ranks", desc: "x2 mult on Two Pair or Full House.",
    after: (x) => { if (x.type === "twopair" || x.type === "full") x.xmult(2); } },
  syndicate: { name: "The Syndicate", rarity: "U", price: 7, arch: "Matching ranks", desc: "x2 mult on Three of a Kind, Full House, or Four or Five of a Kind.",
    after: (x) => { if (["trips", "full", "quads", "five"].includes(x.type)) x.xmult(2); } },
  godfather: { name: "The Godfather", rarity: "R", price: 9, arch: "Matching ranks", desc: "x3 mult on Full House, Four or Five of a Kind.",
    after: (x) => { if (["full", "quads", "five"].includes(x.type)) x.xmult(3); } },
  // ---- Straights
  shooter:   { name: "Straight Shooter", rarity: "C", price: 5, arch: "Straights", desc: "+16 mult on a Straight.",
    after: (x) => { if (x.contains("straight")) x.mult(16); } },
  marathoner:{ name: "The Marathoner", rarity: "U", price: 7, arch: "Straights", desc: "x2.5 mult on a Straight.",
    after: (x) => { if (x.contains("straight")) x.xmult(2.5); } },
  conductor: { name: "The Conductor", rarity: "U", price: 7, arch: "Straights", desc: "x3 mult on a Straight that includes a face card.",
    after: (x) => { if (x.contains("straight") && x.faces > 0) x.xmult(3); } },
  climber:   { name: "The Climber", rarity: "R", price: 8, arch: "Straights", desc: "Gains x0.25 mult for every Straight played this run.",
    stat: (ch) => `x${(1 + 0.25 * ((ch.st && ch.st.n) || 0)).toFixed(2)}`,
    onPlay: (run, ch, type) => { if (type === "straight" || type === "sflush") { ch.st = ch.st || {}; ch.st.n = (ch.st.n || 0) + 1; } },
    after: (x, ch) => { const n = (ch.st && ch.st.n) || 0; if (n) x.xmult(1 + 0.25 * n); } },
  shortdeck: { name: "Short Deck", rarity: "R", price: 10, arch: "Straights", desc: "Straights and Flushes can be made with 4 cards." },
  // ---- Faces
  sharp:     { name: "The Sharp", rarity: "C", price: 5, arch: "Faces", desc: "Face cards give +40 chips when scored.",
    onCard: (x, c) => { if (isFace(c)) x.chips(40); } },
  royals:    { name: "The Royals", rarity: "U", price: 7, arch: "Faces", desc: "x2 mult if at least 2 face cards score.",
    after: (x) => { if (x.faces >= 2) x.xmult(2); } },
  courtier:  { name: "The Courtier", rarity: "U", price: 7, arch: "Faces", desc: "x1.25 mult for each face card left in your hand.",
    after: (x) => { if (x.facesHeld) x.xmult(Math.pow(1.25, x.facesHeld)); } },
  society:   { name: "High Society", rarity: "R", price: 9, arch: "Faces", desc: "Face cards give x1.5 mult when scored.",
    onCard: (x, c) => { if (isFace(c)) x.xmult(1.5); } },
  // ---- Economy
  tipjar:    { name: "Tip Jar", rarity: "C", price: 4, arch: "Economy", desc: "+$2 for each face card discarded.",
    onDiscard: (run, cards, ch, out) => { const n = cards.filter(isFace).length; if (n) out.money += 2 * n; } },
  banker:    { name: "The Banker", rarity: "U", price: 6, arch: "Economy", desc: "+1 mult for every $2 you hold.",
    after: (x) => { const n = Math.floor(Math.max(0, x.run.money) / 2); if (n) x.mult(n); } },
  loanshark: { name: "Loan Shark", rarity: "U", price: 5, arch: "Economy", desc: "Pays you $12 when hired. You pay $2 when each round ends.",
    onBuy: (run) => { run.money += 12; }, payout: () => -2 },
  tycoon:    { name: "The Tycoon", rarity: "R", price: 9, arch: "Economy", desc: "x1 mult plus x0.1 for every $5 you hold.",
    stat: (ch, run) => `x${(1 + 0.1 * Math.floor(Math.max(0, run.money) / 5)).toFixed(1)}`,
    after: (x) => { const n = Math.floor(Math.max(0, x.run.money) / 5); if (n) x.xmult(1 + 0.1 * n); } },
  // ---- Scaling
  hotstreak: { name: "Hot Streak", rarity: "U", price: 6, arch: "Scaling", desc: "Gains +3 mult each time you play the same kind of hand again (Pair and Two Pair are the same kind). Resets otherwise.",
    stat: (ch) => `+${(ch.st && ch.st.m) || 0} mult`,
    onPlay: (run, ch, type) => { ch.st = ch.st || {}; const f = familyOf(type); ch.st.m = ch.st.last === f || ch.st.last === type ? (ch.st.m || 0) + 3 : 0; ch.st.last = f; },
    after: (x, ch) => { const m = (ch.st && ch.st.m) || 0; if (m) x.mult(m); } },
  collector: { name: "The Collector", rarity: "R", price: 8, arch: "Scaling", desc: "+2 mult for every level your hands have gained this run.",
    stat: (ch, run) => `+${2 * totalLevels(run)} mult`,
    after: (x) => { const n = totalLevels(x.run); if (n) x.mult(2 * n); } },
  counter:   { name: "Card Counter", rarity: "R", price: 8, arch: "Scaling", desc: "Gains x0.05 mult for every Ace scored this run.",
    stat: (ch, run) => `x${(1 + 0.05 * (run.stats.aces || 0)).toFixed(2)}`,
    after: (x) => { const n = x.run.stats.aces || 0; if (n) x.xmult(1 + 0.05 * n); } },
  lastcall:  { name: "Last Call", rarity: "R", price: 8, arch: "Scaling", desc: "Gains x0.25 mult for each round cleared using 2 hands or fewer.",
    stat: (ch) => `x${(1 + 0.25 * ((ch.st && ch.st.n) || 0)).toFixed(2)}`,
    onRoundEnd: (run, ch, usedPlays) => { if (usedPlays <= 2) { ch.st = ch.st || {}; ch.st.n = (ch.st.n || 0) + 1; } },
    after: (x, ch) => { const n = (ch.st && ch.st.n) || 0; if (n) x.xmult(1 + 0.25 * n); } },
  // ---- Deck shaping
  bouncer:   { name: "The Bouncer", rarity: "U", price: 6, arch: "Thin deck", desc: "+25 chips for each card removed from your deck this run.",
    stat: (ch, run) => `+${25 * (run.stats.removed || 0)} chips`,
    after: (x) => { const n = x.run.stats.removed || 0; if (n) x.chips(25 * n); } },
  glasscutter: { name: "Glass Cutter", rarity: "U", price: 6, arch: "Enhancements", desc: "Glass cards never shatter and give x2.5 instead of x2." },
  mason:     { name: "The Mason", rarity: "U", price: 6, arch: "Stones", desc: "+4 mult for each Stone card in your deck.",
    stat: (ch, run) => `+${4 * stonesIn(run)} mult`,
    after: (x) => { const n = stonesIn(x.run); if (n) x.mult(4 * n); } },
  bottom:    { name: "Bottom Dealer", rarity: "R", price: 8, arch: "Low cards", desc: "Scored 2s to 6s trigger twice, and each gives +5 mult.",
    onCard: (x, c) => { if (!c.stone && c.r >= 2 && c.r <= 6) x.mult(5); } },
};
const stonesIn = (run) => run.deck.filter((id) => run.cards[id] && run.cards[id].stone).length;
const totalLevels = (run) => Object.values(run.levels || {}).reduce((s, v) => s + (v - 1), 0);
/** Editions make a Character better on top of its own effect. */
export const EDITIONS = {
  foil:   { name: "Foil",   desc: "+50 chips", price: 2 },
  holo:   { name: "Holo",   desc: "+10 mult",  price: 3 },
  gilded: { name: "Gilded", desc: "x1.5 mult", price: 5 },
};
export const RARITY = { C: { name: "Common", w: 60 }, U: { name: "Uncommon", w: 32 }, R: { name: "Rare", w: 8 } };
const hasChar = (run, id) => run.chars.some((c) => c.id === id);

// ------------------------------------------------------------------ Tips & Tricks
export const ITEMS = {};
for (const f of FAMILY_ORDER) {
  const F = FAMILIES[f];
  ITEMS[`tip:${f}`] = { kind: "tip", fam: f, name: `${F.name} Tip`, price: 3,
    desc: `Level up ${F.name} (${F.hands.map((h) => HANDS[h].name).join(", ")}): +${F.up[0]} chips, +${F.up[1]} mult.` };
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
  demote:   { name: "Demotion",   desc: "Lower up to 2 selected cards by one rank.", max: 2 },
  mirror:   { name: "Mirror",     desc: "Pick 2 cards: the first becomes an exact copy of the second.", max: 2, min: 2 },
  pawn:     { name: "Pawn Shop",  desc: "Destroy 1 selected card for $4 ($8 if it has an upgrade).", max: 1, min: 1 },
};
for (const [k, t] of Object.entries(TRICKS)) ITEMS[`trick:${k}`] = { kind: "trick", trick: k, price: 2, min: 1, ...t };

// ------------------------------------------------------------------ rounds
export const STANDARD_TARGETS = [300, 800, 2000, 4500, 9000, 16000, 32000, 65000];
export const QUICK_TARGETS = [300, 1000, 3000, 8000, 20000];
export const BASE_PAYOUT = [4, 5, 6, 5, 6, 7, 7, 8];
export const TWISTS = {
  suit:      { name: "Cold Suit",     desc: (t) => `${SUIT_SYM[t.suit]} ${SUIT_NAME[t.suit]} score nothing this round.` },
  plays3:    { name: "Short Night",   desc: () => "Only 3 plays this round." },
  firstzero: { name: "House Cut",     desc: () => "Your first play scores nothing." },
  discards1: { name: "No Mulligans",  desc: () => "Only 1 discard this round." },
  faces:     { name: "Faceless",      desc: () => "Face cards score nothing this round." },
  small:     { name: "Tight Table",   desc: () => "Hand size is 7 this round." },
  halfhand:  { name: "Light Hands",   desc: () => "Hands of 3 cards or fewer score half." },
};
export const HAND_SIZE = 8, PLAYS = 4, DISCARDS = 3, MAX_CHARS = 5, MAX_ITEMS = 2;

/** House Perks: permanent upgrades, each bought once per run. One is offered in every shop. */
export const PERKS = {
  hands:    { name: "Extra Hand",     desc: "+1 hand every round.", price: 10 },
  discards: { name: "Extra Discard",  desc: "+1 discard every round.", price: 8 },
  seat:     { name: "Extra Seat",     desc: "+1 Character slot.", price: 12 },
  bighand:  { name: "Bigger Hand",    desc: "Hold 9 cards instead of 8.", price: 10 },
  discount: { name: "House Discount", desc: "Everything in the shop costs $1 less.", price: 8 },
  vault:    { name: "The Vault",      desc: "Interest cap +$5.", price: 8 },
  rerolls:  { name: "Reroll Deal",    desc: "Rerolls cost $2 less.", price: 6 },
};
/** Starting decks. `unlock` says how to earn one; Classic, Red and Blue are open from the start. */
export const DECKS = {
  classic: { name: "Classic Deck", desc: "The standard 52.", unlock: null },
  red:     { name: "Red Deck",     desc: "+1 discard every round.", unlock: null },
  blue:    { name: "Blue Deck",    desc: "+1 hand every round.", unlock: null },
  gold:    { name: "Gold Deck",    desc: "Start with $10. Interest cap +$5.", unlock: "Reach round 5 in any run" },
  twotone: { name: "Two-Tone Deck",desc: "Only ♥ and ♠, two of each card. Flushes everywhere.", unlock: "Win a Standard run" },
  nofaces: { name: "No Faces Deck",desc: "No Jacks, Queens or Kings: 40 cards, all numbers and Aces.", unlock: "Win a Standard run on Red Stake" },
};
/** Stakes: harder settings unlocked one at a time by winning a Standard run on the one before. */
export const STAKES = [
  { name: "White Stake", desc: "The standard game." },
  { name: "Red Stake",   desc: "Targets are 30% higher." },
  { name: "Green Stake", desc: "Targets +30%, and 1 fewer discard each round." },
  { name: "Black Stake", desc: "Targets +30%, 1 fewer discard, and $1 less for each round cleared." },
  { name: "Gold Stake",  desc: "Targets +60%, 1 fewer discard, and $1 less for each round cleared." },
];
const stakeTargetMult = (stake) => (stake >= 5 ? 1.6 : stake >= 2 ? 1.3 : 1);
const nice = (n) => { const m = Math.pow(10, Math.max(0, Math.floor(Math.log10(n)) - 1)); return Math.round(n / m) * m; };

export function isHighRoller(run, round) {
  if (run.length === "quick") return round === 3 || round === 5;
  return round === 3 || round === 6 || round === 8 || (round > 8 && round % 3 === 0);
}
export function targetFor(run, round) {
  const list = run.length === "quick" ? QUICK_TARGETS : STANDARD_TARGETS;
  let t;
  if (round <= list.length) t = list[round - 1];
  else { t = list[list.length - 1]; for (let r = list.length; r < round; r++) t *= 2.2; }
  return nice(t * stakeTargetMult(run.stake || 1));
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
export function addChar(run, id, ed = null) {
  const ch = { id, st: {} };
  if (ed) ch.ed = ed;
  const firstX = run.chars.findIndex((c) => charKind(c) === "x");
  if (charKind(ch) === "x" || firstX < 0) run.chars.push(ch);
  else run.chars.splice(firstX, 0, ch);
  const d = CHARACTERS[id];
  if (d && d.onBuy) d.onBuy(run, ch);
  return run.chars.indexOf(ch);
}
export const maxChars = (run) => MAX_CHARS + (hasPerk(run, "seat") ? 1 : 0);
const hasPerk = (run, p) => (run.perks || []).includes(p);

/**
 * opts: { seed, mode: 'free'|'daily', length: 'standard'|'quick', endless, startRound, money,
 *         sandbox, breakdown }
 */
export function newRun(opts = {}) {
  const deckId = DECKS[opts.deck] ? opts.deck : "classic";
  const run = {
    v: 2, seed: opts.seed || randomSeed(), mode: opts.mode || "free",
    length: opts.length || "standard", endless: !!opts.endless,
    sandbox: !!opts.sandbox, breakdown: !!opts.breakdown,
    stake: Math.max(1, Math.min(STAKES.length, opts.stake || 1)), deckId,
    round: Math.max(1, opts.startRound || 1), money: opts.money ?? (deckId === "gold" ? 10 : 4),
    cards: baseDeck(deckId), deck: [], chars: [], items: [], levels: {}, perks: [],
    stats: { removed: 0, aces: 0, tips: 0, plays: 0, best: null, rounds: [], hands: {}, copies: 0 },
    phase: "pick", rnd: null, shop: null, over: null, pick: null, tipChoice: null,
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
  const handSize = HAND_SIZE + (hasPerk(run, "bighand") ? 1 : 0) - (twist && twist.id === "small" ? 1 : 0);
  let plays = PLAYS + (hasChar(run, "nephew") ? 1 : 0) + (hasPerk(run, "hands") ? 1 : 0) + (run.deckId === "blue" ? 1 : 0);
  let discards = DISCARDS + (hasPerk(run, "discards") ? 1 : 0) + (run.deckId === "red" ? 1 : 0) - ((run.stake || 1) >= 3 ? 1 : 0);
  if (twist && twist.id === "plays3") plays = Math.min(plays, 3);
  if (twist && twist.id === "discards1") discards = Math.min(discards, 1);
  const order = shuffle(run.deck.slice().sort(), rng(run.seed, "draw", run.round));
  run.rnd = {
    target: targetFor(run, run.round), twist, handSize,
    plays, discards, discStart: discards, playsUsed: 0, score: 0,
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
  const scoredLive = ev.scoring.map((id) => run.cards[id]).filter((c) => c && !c.stone && !debuffed(run, c));
  const colours = new Set(scoredLive.filter((c) => c.upg !== "wild").map((c) => (c.s === "H" || c.s === "D" ? "red" : "black")));
  const out = { money: 0, broken: [], aces: 0 };
  const playIndex = R.playsUsed;
  const lastPlay = R.plays - R.playsUsed === 1;
  const live = cards.filter((c) => !debuffed(run, c));
  const containsSet = new Set([type]);
  if (type === "sflush") { containsSet.add("straight"); containsSet.add("flush"); }
  const ctx = {
    run, type, lastPlay, pair: hasPair(live),
    faces: ev.scoring.map((id) => run.cards[id]).filter((c) => isFace(c) && !debuffed(run, c)).length,
    facesHeld: R.held.filter((id) => !ids.includes(id) && run.cards[id] && isFace(run.cards[id]) && !debuffed(run, run.cards[id])).length,
    oneColour: scoredLive.length >= 2 && colours.size <= 1,
    discarded: R.discards < (R.discStart ?? R.discards),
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
    const times = hasChar(run, "bottom") && !c.stone && c.r >= 2 && c.r <= 6 ? 2 : 1;
    for (let k = 0; k < times; k++) {
      if (k) steps.push({ t: "retrigger", src: { card: c.id }, chips, mult });
      ctx.src = { card: c.id };
      ctx.chips(c.stone ? 50 : cardChips(c.r));
      if (c.upg === "glass") ctx.xmult(hasChar(run, "glasscutter") ? 2.5 : 2);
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
  run.chars.forEach((ch, i) => {
    const def = CHARACTERS[ch.id];
    ctx.src = { char: i };
    if (def && def.after) def.after(ctx, ch);
    if (ch.ed === "foil") ctx.chips(50);
    else if (ch.ed === "holo") ctx.mult(10);
    else if (ch.ed === "gilded") ctx.xmult(1.5);
  });
  if (base.mastery > 1) { ctx.src = { mastery: familyOf(type) }; ctx.xmult(base.mastery); }

  let total = Math.floor(chips * mult);
  const t = R.twist;
  let zeroed = null;
  if (t && t.id === "firstzero" && playIndex === 0) zeroed = "House Cut";
  if (zeroed) { total = 0; steps.push({ t: "zero", why: zeroed, chips, mult }); }
  else if (t && t.id === "halfhand" && cards.length <= 3) { total = Math.floor(total / 2); steps.push({ t: "zero", why: "Light Hands: half", chips, mult, half: true }); }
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
  // Gold cards pay $1 for every hand played while they stay in your hand.
  const gold = R.held.filter((id) => !ids.includes(id) && run.cards[id] && run.cards[id].upg === "gold");
  run.money += gold.length;
  R.goldEarned = (R.goldEarned || 0) + gold.length;
  R.held = R.held.filter((id) => !ids.includes(id));
  R.log.push({ a: "play", ids: ids.slice(), score: res.total, type: res.type });
  drawUp(run);
  const cleared = R.score >= R.target;
  if (cleared) endRound(run);
  else if (R.playsUsed >= R.plays || (!R.held.length && !R.pile.length)) failRound(run);
  return { ...res, gold, cleared, failed: run.phase === "over" || run.phase === "failed" };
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
  const base = BASE_PAYOUT[Math.min(run.round, BASE_PAYOUT.length) - 1] + (run.round > BASE_PAYOUT.length ? 2 : 0) - ((run.stake || 1) >= 4 ? 1 : 0)
    + (isHighRoller(run, run.round) ? 3 : 0);
  lines.push({ label: isHighRoller(run, run.round) ? "High Roller cleared" : "Round cleared", amt: base });
  const unused = R.plays - R.playsUsed;
  if (unused > 0) lines.push({ label: `${unused} unused hand${unused > 1 ? "s" : ""}`, amt: unused });
  const gold = R.held.filter((id) => run.cards[id] && run.cards[id].upg === "gold").length;
  if (R.goldEarned) lines.push({ label: "Gold paid during play", amt: 0, paid: R.goldEarned });
  if (gold) lines.push({ label: `${gold} Gold card${gold > 1 ? "s" : ""} in hand at the end`, amt: 3 * gold });
  const cap = 5 + (hasPerk(run, "vault") ? 5 : 0) + (run.deckId === "gold" ? 5 : 0);
  const interest = Math.min(cap, Math.floor(Math.max(0, run.money) / 5));
  if (interest) lines.push({ label: `Interest (cap $${cap})`, amt: interest });
  for (const ch of run.chars) {
    const d = CHARACTERS[ch.id];
    if (d && d.payout) { const a = d.payout(run, ch); if (a) lines.push({ label: d.name, amt: a }); }
  }
  return lines;
}

/** The hand family played most this round (ties: the later one). */
export function houseTipFamily(run) {
  const n = {}; let best = null;
  for (const l of run.rnd.log) if (l.a === "play" && l.type) {
    const f = familyOf(l.type);
    n[f] = (n[f] || 0) + 1; if (!best || n[f] >= n[best]) best = f;
  }
  return best;
}
/** After a round the house offers 3 families to level: the one you played most, plus two others. */
function makeTipChoice(run) {
  const most = houseTipFamily(run) || "pairs";
  const others = shuffle(FAMILY_ORDER.filter((f) => f !== most && f !== "high"), rng(run.seed, "housetip", run.round));
  return [most, others[0], others[1]];
}
export function chooseTip(run, idx) {
  if (!run.tipChoice) return { error: "No tip to choose." };
  const f = run.tipChoice[idx]; if (!f) return { error: "Pick one." };
  run.tipChoice = null;
  run.stats.tips++;
  const res = levelUp(run, f);
  run.lastTip = res;
  return res;
}
function endRound(run) {
  const R = run.rnd;
  const lines = payoutFor(run);
  const total = lines.reduce((s, l) => s + l.amt, 0);
  run.money += total;
  run.chars.forEach((ch) => { const d = CHARACTERS[ch.id]; if (d && d.onRoundEnd) d.onRoundEnd(run, ch, R.playsUsed); });
  run.stats.rounds.push({ round: run.round, score: R.score, target: R.target, plays: R.playsUsed });
  run.lastPayout = { lines, total };
  run.lastTip = null;
  if (run.round >= lastRound(run)) { run.phase = "won"; run.over = { won: true, round: run.round }; return; }
  run.tipChoice = makeTipChoice(run);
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
  const kind = pickWeighted(r, [{ k: "char", w: 55 }, { k: "tip", w: 20 }, { k: "trick", w: 25 }]).k;
  if (kind === "char") {
    const rar = pickWeighted(r, Object.entries(RARITY).map(([k, v]) => ({ k, w: v.w }))).k;
    let pool = Object.keys(CHARACTERS).filter((id) => CHARACTERS[id].rarity === rar && !hasChar(run, id) && !taken.has(id));
    if (!pool.length) pool = Object.keys(CHARACTERS).filter((id) => !hasChar(run, id) && !taken.has(id));
    if (pool.length) {
      const id = pool[Math.floor(r() * pool.length)];
      taken.add(id);
      const e = r(), boost = Math.min(0.06, run.round * 0.006);
      const ed = e < 0.02 + boost * 0.4 ? "gilded" : e < 0.06 + boost * 0.8 ? "holo" : e < 0.13 + boost ? "foil" : null;
      return { kind: "char", id, ed, price: priceOf(run, CHARACTERS[id].price + (ed ? EDITIONS[ed].price : 0)) };
    }
  }
  const pool = Object.keys(ITEMS).filter((k) => ITEMS[k].kind === (kind === "char" ? "tip" : kind));
  const id = pool[Math.floor(r() * pool.length)];
  return { kind: "item", id, price: priceOf(run, ITEMS[id].price) };
}
const priceOf = (run, p) => Math.max(1, p - (hasPerk(run, "discount") ? 1 : 0));
/** Card packs: 5 cards on a theme. Plain packs let you take 2; the Upgraded pack lets you take 1. */
export const PACKS = {
  suit:     { name: "Suit pack",     desc: (p) => `Five ${SUIT_NAME[p.suit]}. Take up to 2.`, price: 2, pick: 2, w: 30 },
  run:      { name: "Run pack",      desc: () => "Five cards in a row, for straights. Take up to 2.", price: 2, pick: 2, w: 25 },
  faces:    { name: "Court pack",    desc: () => "Jacks, Queens, Kings and Aces. Take up to 2.", price: 2, pick: 2, w: 15 },
  upgraded: { name: "Upgraded pack", desc: () => "Five upgraded cards. Take 1.", price: 5, pick: 1, w: 30 },
};
function rollPack(run, r) {
  const theme = pickWeighted(r, Object.entries(PACKS).map(([k, v]) => ({ k, w: v.w }))).k;
  const ups = ["gold", "glass", "steel", "lucky", "wild", "stone"];
  const suit = SUITS[Math.floor(r() * 4)];
  const lo = 2 + Math.floor(r() * 9);
  const cards = [];
  for (let i = 0; i < 5; i++) {
    let s = SUITS[Math.floor(r() * 4)], rank = 2 + Math.floor(r() * 13), upg = null;
    if (theme === "suit") s = suit;
    else if (theme === "run") rank = lo + i;
    else if (theme === "faces") rank = 11 + Math.floor(r() * 4);
    else upg = ups[Math.floor(r() * ups.length)];
    cards.push({ r: rank, s, upg, stone: upg === "stone" || undefined });
  }
  return { theme, suit: theme === "suit" ? suit : undefined, price: priceOf(run, PACKS[theme].price), pick: PACKS[theme].pick, got: [], cards, taken: false };
}
function rollTrickPack(run, r) {
  const pool = shuffle(Object.keys(ITEMS).filter((k) => ITEMS[k].kind === "trick").sort(), r);
  return { price: priceOf(run, 4), tricks: pool.slice(0, 3), taken: false };
}
/** Eight cards dealt from your deck so Tricks can be used between rounds. */
function dealShopHand(run, n = 0) {
  return shuffle(run.deck.slice().sort(), rng(run.seed, "shophand", run.round, n)).slice(0, 8);
}
function rollTipPack(run, r) {
  const fams = shuffle(FAMILY_ORDER.slice(), r).slice(0, 3);
  return { price: priceOf(run, 4), fams, taken: false };
}
function rollPerk(run, r) {
  const pool = Object.keys(PERKS).filter((k) => !hasPerk(run, k));
  if (!pool.length) return null;
  const id = pool[Math.floor(r() * pool.length)];
  return { id, price: priceOf(run, PERKS[id].price), sold: false };
}
function makeShop(run, rerolls = 0) {
  const r = rng(run.seed, "shop", run.round, rerolls);
  const taken = new Set();
  const keep = rerolls && run.shop;
  return {
    offers: [0, 1, 2, 3].map(() => rollOffer(run, r, taken)),
    pack: keep ? run.shop.pack : rollPack(run, r),
    tippack: keep ? run.shop.tippack : rollTipPack(run, r),
    perk: keep ? run.shop.perk : rollPerk(run, rng(run.seed, "perk", run.round)),
    trickpack: keep ? run.shop.trickpack : rollTrickPack(run, rng(run.seed, "trickpack", run.round)),
    table: keep ? run.shop.table : { used: 0 },
    hand: keep ? run.shop.hand : dealShopHand(run),
    rerolls, rerollCost: Math.max(1, 5 + rerolls - (hasPerk(run, "rerolls") ? 2 : 0)),
  };
}

export function buy(run, idx) {
  const S = run.shop; if (!S) return { error: "The shop is closed." };
  const o = S.offers[idx];
  if (!o || o.sold) return { error: "Already sold." };
  if (!run.sandbox && run.money < o.price) return { error: "Not enough money." };
  if (o.kind === "char" && run.chars.length >= maxChars(run)) return { error: "Character slots are full. Sell one first." };
  if (o.kind === "item" && run.items.length >= MAX_ITEMS) return { error: "Item slots are full. Use one first." };
  if (!run.sandbox) run.money -= o.price;
  if (o.kind === "char") addChar(run, o.id, o.ed || null);
  else run.items.push(o.id);
  o.sold = true;
  return {};
}
export function buyPack(run, cardIdx) {
  const S = run.shop; if (!S || !S.pack) return { error: "No pack." };
  const P = S.pack;
  P.got = P.got || [];
  if (P.taken) return { error: "Already opened." };
  const c = P.cards[cardIdx]; if (!c) return { error: "Pick a card." };
  if (P.got.includes(cardIdx)) return { error: "Already taken." };
  const first = !P.got.length;
  if (first && !run.sandbox && run.money < P.price) return { error: "Not enough money." };
  if (first && !run.sandbox) run.money -= P.price;
  const id = addCard(run, c);
  P.got.push(cardIdx);
  if (P.got.length >= (P.pick || 1)) P.taken = true;
  return { id, left: (P.pick || 1) - P.got.length };
}
function addCard(run, c) {
  run.stats.copies++;
  const id = `${c.r}${c.s}~${run.stats.copies}`;
  run.cards[id] = { id, r: c.r, s: c.s, upg: c.upg || null, stone: c.upg === "stone" || undefined };
  run.deck.push(id);
  return id;
}
export function buyTrickPack(run, idx) {
  const S = run.shop; if (!S || !S.trickpack) return { error: "No Trick pack." };
  const P = S.trickpack;
  if (P.taken) return { error: "Already opened." };
  if (run.items.length >= MAX_ITEMS) return { error: "Item slots are full. Use one first." };
  if (!run.sandbox && run.money < P.price) return { error: "Not enough money." };
  const k = P.tricks[idx]; if (!k) return { error: "Pick a Trick." };
  if (!run.sandbox) run.money -= P.price;
  P.taken = true;
  run.items.push(k);
  return { item: k };
}

// ---- The Card Table: one free deck change every shop; more cost a little.
export const TABLE = {
  cut:   { name: "Cut",   desc: "Remove 1 card from your deck.", pick: 1 },
  dye:   { name: "Dye",   desc: "Change up to 2 cards to a suit you choose.", pick: 2 },
  nudge: { name: "Nudge", desc: "Move 1 card's rank up or down by one.", pick: 1 },
  add:   { name: "Add",   desc: "Add a plain card of any rank and suit.", pick: 0 },
};
export const COPY_PRICE = 5, MIN_DECK = 20;
/** What the next Card Table change costs: the first each shop is free. */
export function tableCost(run) {
  const S = run.shop; if (!S || !S.table) return 0;
  return S.table.used ? priceOf(run, 1) : 0;
}
export function copyCost(run) { return priceOf(run, COPY_PRICE); }
/**
 * act: cut | dye | nudge | add | copy.
 * o: { ids, suit, dir: 1|-1, r, s }.
 */
export function tableAction(run, act, o = {}) {
  const S = run.shop; if (!S || run.phase !== "shop") return { error: "The Card Table is in the shop." };
  S.table = S.table || { used: 0 };
  const ids = (o.ids || []).filter((id) => run.cards[id] && run.deck.includes(id));
  const cost = act === "copy" ? copyCost(run) : tableCost(run);
  if (!run.sandbox && run.money < cost) return { error: "Not enough money." };
  const res = { act, ids: ids.slice() };
  if (act === "cut") {
    if (ids.length !== 1) return { error: "Pick 1 card." };
    if (run.deck.length <= MIN_DECK) return { error: `Your deck can't go below ${MIN_DECK} cards.` };
    removeCard(run, ids[0]);
    S.hand = (S.hand || []).filter((id) => id !== ids[0]);
  } else if (act === "dye") {
    if (!ids.length || ids.length > 2) return { error: "Pick 1 or 2 cards." };
    if (!SUITS.includes(o.suit)) return { error: "Pick a suit." };
    if (ids.some((id) => run.cards[id].stone)) return { error: "Stones have no suit." };
    ids.forEach((id) => { run.cards[id].s = o.suit; });
  } else if (act === "nudge") {
    if (ids.length !== 1) return { error: "Pick 1 card." };
    const c = run.cards[ids[0]];
    if (c.stone) return { error: "Stones have no rank." };
    const to = c.r + (o.dir < 0 ? -1 : 1);
    if (to < 2 || to > 14) return { error: o.dir < 0 ? "Twos can't go lower." : "Aces can't go higher." };
    c.r = to;
  } else if (act === "add") {
    const r = Number(o.r);
    if (!(r >= 2 && r <= 14) || !SUITS.includes(o.s)) return { error: "Pick a rank and suit." };
    res.added = addCard(run, { r, s: o.s });
  } else if (act === "copy") {
    if (ids.length !== 1) return { error: "Pick 1 card." };
    res.added = addCard(run, run.cards[ids[0]]);
  } else return { error: "Unknown." };
  if (!run.sandbox) run.money -= cost;
  if (act !== "copy") S.table.used++;
  res.cost = cost;
  return res;
}

export function buyTipPack(run, idx) {
  const S = run.shop; if (!S || !S.tippack) return { error: "No Tip pack." };
  const P = S.tippack;
  if (P.taken) return { error: "Already opened." };
  if (!run.sandbox && run.money < P.price) return { error: "Not enough money." };
  const f = P.fams[idx]; if (!f) return { error: "Pick a hand." };
  if (!run.sandbox) run.money -= P.price;
  P.taken = true;
  run.stats.tips++;
  return levelUp(run, f);
}
export function buyPerk(run) {
  const S = run.shop; if (!S || !S.perk) return { error: "No perk today." };
  const P = S.perk;
  if (P.sold) return { error: "Already bought." };
  if (!run.sandbox && run.money < P.price) return { error: "Not enough money." };
  if (!run.sandbox) run.money -= P.price;
  run.perks = run.perks || [];
  run.perks.push(P.id);
  P.sold = true;
  return { perk: P.id };
}
export function reroll(run) {
  const S = run.shop; if (!S) return { error: "The shop is closed." };
  if (!run.sandbox && run.money < S.rerollCost) return { error: "Not enough money." };
  if (!run.sandbox) run.money -= S.rerollCost;
  run.shop = makeShop(run, S.rerolls + 1);
  return {};
}
export const sellPrice = (ch) => Math.max(1, Math.floor((CHARACTERS[ch.id].price + (ch.ed ? EDITIONS[ch.ed].price : 0)) / 2));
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
    run.stats.tips++;
    run.items.splice(idx, 1);
    return levelUp(run, it.fam);
  }
  const inShop = run.phase === "shop" && run.shop;
  if (run.phase !== "play" && !inShop) return { error: "Use Tricks in a round or in the shop." };
  const pool = inShop ? (run.shop.hand = (run.shop.hand || dealShopHand(run)).filter((id) => run.cards[id])) : run.rnd.held;
  const min = it.min || 1;
  if (ids.length < min || ids.length > it.max) return { error: it.max === 1 ? "Select 1 card." : min === it.max ? `Select ${it.max} cards.` : `Select 1 to ${it.max} cards.` };
  if (!ids.every((id) => pool.includes(id))) return { error: inShop ? "Select cards from the ones dealt." : "Select cards in your hand." };
  const res = { changed: ids.slice() };
  if (it.suit) ids.forEach((id) => { const c = run.cards[id]; if (!c.stone) c.s = it.suit; });
  else if (it.upg) ids.forEach((id) => { const c = run.cards[id]; c.upg = it.upg; c.stone = it.upg === "stone" || undefined; });
  else if (it.trick === "rankup") ids.forEach((id) => { const c = run.cards[id]; if (!c.stone && c.r < 14) c.r++; });
  else if (it.trick === "demote") ids.forEach((id) => { const c = run.cards[id]; if (!c.stone && c.r > 2) c.r--; });
  else if (it.trick === "copy") { const c = run.cards[ids[0]]; res.added = addCard(run, c); }
  else if (it.trick === "mirror") { const [a, b] = ids.map((id) => run.cards[id]); a.r = b.r; a.s = b.s; a.upg = b.upg; a.stone = b.stone; res.changed = [a.id]; }
  else if (it.trick === "burn" || it.trick === "pawn") {
    if (it.trick === "pawn") { res.money = run.cards[ids[0]].upg ? 8 : 4; run.money += res.money; }
    ids.forEach((id) => removeCard(run, id));
    if (inShop) run.shop.hand = run.shop.hand.filter((id) => !ids.includes(id));
    else drawUp(run);
    res.removed = ids.slice(); res.changed = [];
  }
  run.items.splice(idx, 1);
  return res;
}

// ------------------------------------------------------------------ sandbox (Free Run testing)
export function sandboxAddChar(run, id) {
  if (!CHARACTERS[id] || hasChar(run, id) || run.chars.length >= maxChars(run)) return { error: "Can't add that." };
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
export const XMULT_AFTER = new Set(["pitboss", "nightowl", "purist", "counter", "lastcall", "duchess", "matchmaker", "heiress",
  "syndicate", "bookie", "godfather", "marathoner", "conductor", "climber", "royals", "courtier", "tycoon"]);
export const ADDMULT_AFTER = new Set(["regular", "tailor", "twins", "shooter", "hotstreak", "banker", "collector", "mason"]);
/** "x" multiplies after the cards, "+" adds mult after the cards, "card" scores as cards are counted.
 *  A Gilded edition makes anyone a multiplier; Holo makes anyone an adder. Accepts an id or a seat. */
export function charKind(ch) {
  const id = typeof ch === "string" ? ch : ch.id, ed = typeof ch === "string" ? null : ch.ed;
  if (XMULT_AFTER.has(id) || ed === "gilded") return "x";
  if (ADDMULT_AFTER.has(id) || ed === "holo") return "+";
  return "card";
}
/** The first multiplier sitting left of an adder, or null when the order is already best. */
export function orderProblem(run) {
  const k = run.chars.map(charKind);
  for (let i = 0; i < k.length; i++) {
    if (k[i] !== "x") continue;
    const j = k.findIndex((v, n) => n > i && v === "+");
    if (j > i) return { x: i, add: j };
  }
  return null;
}
/** Move every multiplier to the right, keeping everything else in order. */
export function bestOrder(run) {
  run.chars = [...run.chars.filter((c) => charKind(c) !== "x"), ...run.chars.filter((c) => charKind(c) === "x")];
  return {};
}
export function charStat(run, ch) { const d = CHARACTERS[ch.id]; return d && d.stat ? d.stat(ch, run) : ""; }

// ------------------------------------------------------------------ bot (simulator + future seats)
const ARCH_PREF = {
  flush: ["heiress", "duchess", "matchmaker", "florist", "jeweller", "groundskeeper", "undertaker", "tailor", "shortdeck", "nightowl", "regular", "collector"],
  sets: ["godfather", "syndicate", "bookie", "twins", "pitboss", "landlord", "nightowl", "purist", "regular", "stack", "hotstreak", "collector"],
  faces: ["society", "royals", "courtier", "sharp", "tipjar", "regular", "nightowl", "pitboss", "purist"],
  econ: ["tycoon", "banker", "loanshark", "tipjar", "regular", "nightowl", "counter", "lastcall", "hotstreak"],
};
const ARCH_FAM = { flush: "flushes", sets: "sets", faces: "pairs", econ: "pairs" };
export function botArch(run) { return Object.keys(ARCH_PREF)[Math.floor(rng(run.seed, "arch")() * 4)]; }

/** The family played most across the whole run (for bots choosing what to level). */
function houseTipFamilyAll(run) {
  const n = {}; let best = null;
  for (const [t, k] of Object.entries(run.stats.hands)) { const f = familyOf(t); n[f] = (n[f] || 0) + k; if (f !== "high" && (!best || n[f] > n[best])) best = f; }
  return best;
}
/** Bring a saved run from an older version up to date. */
export function migrate(run) {
  if (run && run.shop) {
    const S = run.shop, r = rng(run.seed, "migrate3", run.round);
    S.table = S.table || { used: 0 };
    S.hand = S.hand || dealShopHand(run);
    if (!S.trickpack) S.trickpack = rollTrickPack(run, r);
    if (S.pack && !S.pack.pick) { S.pack.pick = 1; S.pack.got = S.pack.taken ? [0] : []; }
  }
  if (!run || run.v >= 2) return run;
  const old = run.levels || {};
  run.levels = {};
  for (const [h, lv] of Object.entries(old)) { if (HANDS[h]) { const f = familyOf(h); run.levels[f] = Math.max(run.levels[f] || 1, lv); } }
  run.items = (run.items || []).map((k) => { if (!k.startsWith("tip:") || ITEMS[k]) return k; const h = k.slice(4); return HANDS[h] ? `tip:${familyOf(h)}` : null; }).filter(Boolean);
  run.perks = run.perks || []; run.deckId = run.deckId || "classic"; run.stake = run.stake || 1; run.tipChoice = null;
  if (run.rnd && run.rnd.discStart == null) run.rnd.discStart = run.rnd.discards;
  if (run.shop && !run.shop.tippack) { const r = rng(run.seed, "migrate", run.round); run.shop.tippack = rollTipPack(run, r); run.shop.perk = rollPerk(run, r); }
  run.v = 2;
  return run;
}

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
  if (run.phase === "shop" && run.tipChoice) {
    // take the family we actually play, else the archetype's family
    const i = run.tipChoice.indexOf(houseTipFamilyAll(run) || ARCH_FAM[arch]);
    chooseTip(run, Math.max(0, i)); return { a: "housetip" };
  }
  if (run.phase === "shop") {
    const S = run.shop, pref = ARCH_PREF[arch];
    if (level !== "easy" && S.table && !S.table.used && !S.botTried) {
      S.botTried = true;
      const t = botTable(run, arch);
      if (t && !tableAction(run, t.act, t).error) return { a: "table", act: t.act };
    }
    if (level !== "easy") {
      for (let i = 0; i < run.items.length; i++) {
        const k = run.items[i]; if (ITEMS[k].kind !== "trick") continue;
        const ids = botTrickTargets(run, arch, k);
        if (ids && !useItem(run, i, ids).error) return { a: "trick", id: k };
      }
    }
    // In simulation, paid packs and Tricks lost to spending the same money on regulars,
    // so the bot only takes the free Card Table change and uses Tricks it already holds.
    const want = houseTipFamilyAll(run) || ARCH_FAM[arch];
    if (S.perk && !S.perk.sold && ["hands", "discards", "seat", "bighand"].includes(S.perk.id) && run.money - S.perk.price >= (level === "hard" ? 4 : 0) && run.round >= 2) {
      buyPerk(run); return { a: "perk" };
    }
    if (S.tippack && !S.tippack.taken && S.tippack.fams.includes(want) && run.money - S.tippack.price >= 6) {
      buyTipPack(run, S.tippack.fams.indexOf(want)); return { a: "tippack" };
    }
    const keepMoney = level === "hard" && run.round >= 3 ? 5 : 0;
    // buy characters in our preference list, best first
    const offers = S.offers.map((o, i) => ({ o, i })).filter(({ o }) => !o.sold);
    offers.sort((a, b) => score(b.o) - score(a.o));
    function score(o) {
      if (o.kind === "char") { const p = pref.indexOf(o.id); return (p >= 0 ? 100 - p : CHARACTERS[o.id].rarity === "R" ? 60 : 20) + (o.ed === "gilded" ? 30 : o.ed ? 12 : 0); }
      return ITEMS[o.id].kind === "tip" ? 40 : 0;
    }
    for (const { o, i } of offers) {
      if (score(o) < 20) continue;
      if (o.kind === "char" && run.chars.length >= maxChars(run)) {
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
/** The suit your deck has most of. */
function topSuit(run) {
  const n = {}; for (const id of run.deck) for (const s of suitsOf(run.cards[id])) n[s] = (n[s] || 0) + 1;
  return SUITS.slice().sort((a, b) => (n[b] || 0) - (n[a] || 0))[0];
}
/** The bot's free Card Table use: dye toward its flush suit, otherwise cut its lowest card. */
function botTable(run, arch) {
  const C = run.cards;
  if (arch === "flush") {
    const s = topSuit(run);
    const off = run.deck.filter((id) => !C[id].stone && !suitsOf(C[id]).includes(s)).sort((a, b) => C[a].r - C[b].r);
    return off.length ? { act: "dye", ids: off.slice(0, 2), suit: s } : null;
  }
  if (run.deck.length <= 40) return null;
  const low = run.deck.filter((id) => !C[id].stone && !C[id].upg && (arch !== "faces" || !isFace(C[id]))).sort((a, b) => C[a].r - C[b].r);
  return low.length ? { act: "cut", ids: [low[0]] } : null;
}
/** Which dealt cards the bot would use a Trick on in the shop, or null to skip it. */
function botTrickTargets(run, arch, key) {
  const it = ITEMS[key], C = run.cards;
  const hand = ((run.shop && run.shop.hand) || []).filter((id) => C[id] && !C[id].stone);
  const byLow = hand.slice().sort((a, b) => C[a].r - C[b].r), byHigh = byLow.slice().reverse();
  const pick = (list) => (list.length >= (it.min || 1) ? list.slice(0, it.max) : null);
  if (it.suit) return arch === "flush" && it.suit === topSuit(run) ? pick(hand.filter((id) => C[id].s !== it.suit)) : null;
  if (it.trick === "burn" || it.trick === "pawn") return run.deck.length > 36 ? pick(byLow.filter((id) => !C[id].upg && !isFace(C[id]))) : null;
  if (it.trick === "wild") return arch === "flush" ? pick(byHigh.filter((id) => !C[id].upg)) : null;
  if (["glass", "lucky", "steel", "gold"].includes(it.trick)) return pick(byHigh.filter((id) => !C[id].upg));
  if (it.trick === "copy") return arch === "faces" ? pick(byHigh.filter((id) => isFace(C[id]))) : arch === "flush" ? pick(hand.filter((id) => C[id].s === topSuit(run))) : null;
  return null;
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
