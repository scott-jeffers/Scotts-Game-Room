// Philly Deal — pure rules (a Philly-themed take on the classic property-trading card game).
// No Firebase, no DOM. State holds card ids; CARDS describes each id.

export const COLORS = {
  brown:  { name: "South Philly", size: 2, rent: [1, 2],       hex: "#8b5a2b", ink: "#fff", value: 1, places: ["Italian Market", "Passyunk Ave"] },
  lblue:  { name: "River Wards",  size: 3, rent: [1, 2, 3],    hex: "#7fd3f7", ink: "#0b2a3a", value: 1, places: ["Fishtown", "Northern Liberties", "Kensington"] },
  pink:   { name: "Northwest",    size: 3, rent: [1, 2, 4],    hex: "#e05aa8", ink: "#fff", value: 2, places: ["Manayunk", "East Falls", "Roxborough"] },
  orange: { name: "South Street", size: 3, rent: [1, 3, 5],    hex: "#f59a23", ink: "#2a1600", value: 2, places: ["South Street", "Queen Village", "Bella Vista"] },
  red:    { name: "Historic",     size: 3, rent: [2, 3, 6],    hex: "#e23b3b", ink: "#fff", value: 3, places: ["Old City", "Society Hill", "Elfreth's Alley"] },
  yellow: { name: "University",   size: 3, rent: [2, 4, 6],    hex: "#f2d533", ink: "#2a2400", value: 3, places: ["University City", "Penn Campus", "30th Street"] },
  green:  { name: "The Park",     size: 3, rent: [2, 4, 7],    hex: "#2fae5b", ink: "#fff", value: 4, places: ["Boathouse Row", "Fairmount Park", "Wissahickon"] },
  dblue:  { name: "Top Shelf",    size: 2, rent: [3, 8],       hex: "#2b4fd8", ink: "#fff", value: 4, places: ["Rittenhouse Square", "Art Museum Steps"] },
  rail:   { name: "SEPTA",        size: 4, rent: [1, 2, 3, 4], hex: "#3b3b46", ink: "#fff", value: 2, places: ["Broad Street Line", "The El", "Regional Rail", "The Trolley"] },
  util:   { name: "Utilities",    size: 2, rent: [1, 2],       hex: "#9fb39a", ink: "#14200f", value: 2, places: ["Water Works", "Gas Works"] },
};
export const COLOR_KEYS = Object.keys(COLORS);
const BUILDABLE = (c) => c !== "rail" && c !== "util";

export const ACTIONS = {
  dealbreaker: { name: "Eagles Parade Heist", emoji: "🦅", value: 5, count: 2, desc: "Steal a complete set (with buildings) from anyone." },
  jsn:         { name: "Yo, Nah!",            emoji: "✋", value: 4, count: 3, desc: "Cancel an action played against you — or cancel a Yo, Nah!" },
  sly:         { name: "PPA Tow Truck",       emoji: "🚔", value: 3, count: 3, desc: "Tow away one property (not from a complete set)." },
  forced:      { name: "Rowhome Swap",        emoji: "🔁", value: 3, count: 3, desc: "Swap one of your properties for one of theirs (not from complete sets)." },
  debt:        { name: "Parking Ticket",      emoji: "🎫", value: 3, count: 3, desc: "One player pays you $5M." },
  birthday:    { name: "Block Party",         emoji: "🎉", value: 2, count: 3, desc: "Everyone pays you $2M." },
  passgo:      { name: "Wawa Run",            emoji: "🥤", value: 1, count: 10, desc: "Draw 2 extra cards." },
  house:       { name: "Rowhome",             emoji: "🏠", value: 3, count: 3, desc: "Add to a complete set: +$3M rent." },
  hotel:       { name: "Skyscraper",          emoji: "🏙️", value: 4, count: 2, desc: "Add to a set with a Rowhome: +$4M rent." },
  double:      { name: "Gritty's Double",     emoji: "🧡", value: 1, count: 2, desc: "Play with a rent card to double it (uses a play)." },
};

// ---------- the deck (106 cards) ----------
export const CARDS = {};
let n = 0;
const add = (c) => { const id = "c" + n++; CARDS[id] = { id, ...c }; };
[[1, 6], [2, 5], [3, 3], [4, 3], [5, 2], [10, 1]].forEach(([v, k]) => { for (let i = 0; i < k; i++) add({ kind: "money", value: v, name: `$${v}M` }); });
for (const [c, info] of Object.entries(COLORS)) info.places.forEach((p) => add({ kind: "prop", color: c, value: info.value, name: p }));
[["dblue", "green", 4], ["green", "rail", 4], ["util", "rail", 2], ["lblue", "rail", 4], ["lblue", "brown", 1],
 ["pink", "orange", 2], ["pink", "orange", 2], ["red", "yellow", 3], ["red", "yellow", 3]]
  .forEach(([a, b, v]) => add({ kind: "wild", colors: [a, b], value: v, name: "Wild" }));
for (let i = 0; i < 2; i++) add({ kind: "wild", colors: COLOR_KEYS, value: 0, name: "Any-Color Wild", any: true });
for (const [k, a] of Object.entries(ACTIONS)) for (let i = 0; i < a.count; i++) add({ kind: "action", action: k, value: a.value, name: a.name });
[["dblue", "green"], ["red", "yellow"], ["pink", "orange"], ["lblue", "brown"], ["rail", "util"]]
  .forEach((cs) => { for (let i = 0; i < 2; i++) add({ kind: "rent", colors: cs, value: 1, name: "Rent Due" }); });
for (let i = 0; i < 3; i++) add({ kind: "rent", colors: COLOR_KEYS, value: 3, name: "Landlord Special", wild: true });
export const DECK_SIZE = n;

// ---------- helpers ----------
const shuffle = (a, rng = Math.random) => {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
export const card = (id) => CARDS[id];
export const isFull = (st) => st.cards.length >= COLORS[st.color].size;
export function rentOf(st) {
  const k = Math.min(st.cards.length, COLORS[st.color].size);
  if (!k) return 0;
  let r = COLORS[st.color].rent[k - 1];
  if (isFull(st)) r += (st.house ? 3 : 0) + (st.hotel ? 4 : 0);
  return r;
}
export const fullColors = (s, u) => new Set(s.sets[u].filter(isFull).map((st) => st.color));
export const bankTotal = (s, u) => s.bank[u].reduce((a, id) => a + CARDS[id].value, 0);
export const stackOf = (s, u, id) => s.sets[u].find((st) => st.cards.includes(id));
export const colorOfCard = (s, u, id) => (stackOf(s, u, id) || {}).color;

/** Everything a player could pay with: [{id, value, where}] */
export function assets(s, u) {
  const out = s.bank[u].map((id) => ({ id, value: CARDS[id].value, where: "bank" }));
  for (const st of s.sets[u]) {
    for (const id of st.cards) if (CARDS[id].value > 0) out.push({ id, value: CARDS[id].value, where: "prop", full: isFull(st), color: st.color });
    if (st.house) out.push({ id: st.house, value: 3, where: "bldg" });
    if (st.hotel) out.push({ id: st.hotel, value: 4, where: "bldg" });
  }
  return out;
}

export function newState(players, options = {}, rng = Math.random) {
  const order = players.map((p) => p.uid);
  const deck = shuffle(Object.keys(CARDS), rng);
  const s = {
    order, names: Object.fromEntries(players.map((p) => [p.uid, p.name])),
    deck, discard: [],
    hands: {}, bank: {}, sets: {},
    turn: 0, playsLeft: 3, pending: null, winner: null, finished: false, log: null, seq: 0, feed: [],
  };
  for (const u of order) { s.hands[u] = []; s.bank[u] = []; s.sets[u] = []; }
  for (let i = 0; i < 5; i++) for (const u of order) s.hands[u].push(s.deck.pop());
  draw(s, order[0], 2);
  feed(s, { as: "draw", u: order[0], k: 2 });
  return s;
}

/** Firebase drops empty arrays / null fields; put them back. */
export function normalize(s) {
  s.deck = s.deck || []; s.discard = s.discard || [];
  s.hands = s.hands || {}; s.bank = s.bank || {}; s.sets = s.sets || {};
  for (const u of s.order) {
    s.hands[u] = s.hands[u] || []; s.bank[u] = s.bank[u] || [];
    s.sets[u] = (s.sets[u] || []).map((st) => ({ color: st.color, cards: st.cards || [], house: st.house || null, hotel: st.hotel || null }));
  }
  s.names = s.names || {};
  s.pending = s.pending ? { ...s.pending, targets: s.pending.targets || [] } : null;
  s.winner = s.winner || null;
  s.log = s.log || null;
  s.feed = (s.feed || []).map((f) => ({ ...f, ids: f.ids || [] }));
  return s;
}

export const current = (s) => s.order[s.turn % s.order.length];

function draw(s, u, k) {
  for (let i = 0; i < k; i++) {
    if (!s.deck.length) { s.deck = shuffle(s.discard); s.discard = []; }
    if (!s.deck.length) return;
    s.hands[u].push(s.deck.pop());
  }
}
const fromHand = (s, u, id) => { const h = s.hands[u]; const i = h.indexOf(id); if (i < 0) return false; h.splice(i, 1); return true; };
/** The turn feed: what's been played this turn, shown on the felt. */
const feed = (s, item) => { s.feed = s.feed || []; s.seq = (s.seq || 0) + 1; s.feed.push({ ...item, n: s.seq }); if (s.feed.length > 12) s.feed.shift(); };
const log = (s, u, text, fx) => { s.log = { uid: u, text, fx: fx || null, n: (s.seq = (s.seq || 0) + 1) }; };

function addProperty(s, u, id, color) {
  let st = s.sets[u].find((x) => x.color === color && !isFull(x));
  if (!st) { st = { color, cards: [], house: null, hotel: null }; s.sets[u].push(st); }
  st.cards.push(id);
}
/** Remove a property card or building from wherever it sits in u's sets. */
function removeFromSets(s, u, id) {
  for (let i = 0; i < s.sets[u].length; i++) {
    const st = s.sets[u][i];
    if (st.house === id) { st.house = null; if (st.hotel) { s.bank[u].push(st.hotel); st.hotel = null; } return; }
    if (st.hotel === id) { st.hotel = null; return; }
    const k = st.cards.indexOf(id);
    if (k >= 0) {
      st.cards.splice(k, 1);
      if (!isFull(st)) { // buildings can't stay on a broken set
        if (st.house) s.bank[u].push(st.house);
        if (st.hotel) s.bank[u].push(st.hotel);
        st.house = st.hotel = null;
      }
      if (!st.cards.length) s.sets[u].splice(i, 1);
      return;
    }
  }
}

function checkWin(s) {
  for (const u of s.order) if (fullColors(s, u).size >= 3) { s.winner = u; s.finished = true; s.pending = null; return true; }
  return false;
}

// ---------- what can be played ----------
export const canSteal = (s, owner, id) => { const st = stackOf(s, owner, id); return !!st && !isFull(st); };
export function rentColors(s, u, id) {
  const c = CARDS[id];
  return c.colors.filter((col) => s.sets[u].some((st) => st.color === col && st.cards.length));
}
export function bestRent(s, u, color) {
  return Math.max(0, ...s.sets[u].filter((st) => st.color === color).map(rentOf));
}
export const buildTargets = (s, u, kind) => s.sets[u].map((st, i) => [st, i]).filter(([st]) =>
  BUILDABLE(st.color) && isFull(st) && (kind === "house" ? !st.house : st.house && !st.hotel)).map(([, i]) => i);
export const others = (s, u) => s.order.filter((v) => v !== u);

/** Can this action card do anything right now? */
export function actionPlayable(s, u, id) {
  const c = CARDS[id];
  if (c.kind === "rent") return rentColors(s, u, id).length > 0;
  switch (c.action) {
    case "passgo": case "birthday": case "debt": return true;
    case "jsn": case "double": return false;
    case "house": case "hotel": return buildTargets(s, u, c.action).length > 0;
    case "sly": return others(s, u).some((v) => s.sets[v].some((st) => !isFull(st)));
    case "forced": return s.sets[u].some((st) => !isFull(st)) && others(s, u).some((v) => s.sets[v].some((st) => !isFull(st)));
    case "dealbreaker": return others(s, u).some((v) => s.sets[v].some(isFull));
  }
  return false;
}

// ---------- moves ----------
/**
 * Play a card from hand.
 * opt.as: "bank" | "prop" | "action"
 *   prop: { color }      (for wilds)
 *   action: { target, color, targetCard, myCard, targetSet, doubles: [ids] }
 */
export function play(s, u, id, opt = {}) {
  normalize(s);
  if (s.finished || s.pending || current(s) !== u || s.playsLeft < 1 || !s.hands[u].includes(id)) return undefined;
  const c = CARDS[id];
  if (opt.as === "bank") {
    if (c.kind !== "money" && c.kind !== "action" && c.kind !== "rent") return undefined;
    fromHand(s, u, id); s.bank[u].push(id); s.playsLeft--;
    log(s, u, `banked $${c.value}M`);
    feed(s, { as: "bank", u, id });
    return s;
  }
  if (opt.as === "prop") {
    if (c.kind === "prop") { fromHand(s, u, id); addProperty(s, u, id, c.color); }
    else if (c.kind === "wild" && c.colors.includes(opt.color)) { fromHand(s, u, id); addProperty(s, u, id, opt.color); }
    else return undefined;
    s.playsLeft--;
    log(s, u, `added ${c.kind === "prop" ? c.name : "a wild"} to ${COLORS[c.color || opt.color].name}`);
    feed(s, { as: "prop", u, id, color: c.color || opt.color });
    checkWin(s);
    return s;
  }
  if (opt.as !== "action" || !actionPlayable(s, u, id)) return undefined;
  const others_ = others(s, u);
  const spend = (extra = {}) => { fromHand(s, u, id); s.discard.push(id); s.playsLeft--; feed(s, { as: "action", u, id, ...extra }); };

  if (c.kind === "rent") {
    const color = opt.color;
    if (!rentColors(s, u, id).includes(color)) return undefined;
    const doubles = (opt.doubles || []).filter((d) => CARDS[d] && CARDS[d].action === "double" && s.hands[u].includes(d));
    if (new Set(doubles).size !== doubles.length || s.playsLeft < 1 + doubles.length) return undefined;
    let amount = bestRent(s, u, color) * 2 ** doubles.length;
    let targets = others_;
    if (c.wild) { if (!others_.includes(opt.target)) return undefined; targets = [opt.target]; }
    spend({ color, amount, target: c.wild ? opt.target : null });
    doubles.forEach((d) => { fromHand(s, u, d); s.discard.push(d); s.playsLeft--; feed(s, { as: "action", u, id: d, amount }); });
    log(s, u, `charged ${COLORS[color].name} rent: $${amount}M${doubles.length ? " (doubled!)" : ""}`, "rent");
    return startPending(s, { kind: "rent", actor: u, amount, targets, card: id });
  }
  switch (c.action) {
    case "passgo": spend(); draw(s, u, 2); feed(s, { as: "draw", u, k: 2 }); log(s, u, "made a Wawa Run 🥤 (+2 cards)", "passgo"); return s;
    case "birthday": spend(); log(s, u, "is throwing a Block Party 🎉 — everyone pays $2M", "birthday");
      return startPending(s, { kind: "birthday", actor: u, amount: 2, targets: others_ });
    case "debt": if (!others_.includes(opt.target)) return undefined; spend({ target: opt.target });
      log(s, u, `wrote ${s.names[opt.target]} a Parking Ticket 🎫 ($5M)`, "debt");
      return startPending(s, { kind: "debt", actor: u, amount: 5, targets: [opt.target] });
    case "house": case "hotel": {
      const i = opt.targetSet;
      if (!buildTargets(s, u, c.action).includes(i)) return undefined;
      spend({ color: s.sets[u][i].color }); s.discard.pop(); s.sets[u][i][c.action] = id; // building stays on the set
      log(s, u, `built a ${c.name} on ${COLORS[s.sets[u][i].color].name}`, "build");
      return s;
    }
    case "sly": {
      const t = opt.target;
      if (!others_.includes(t) || !canSteal(s, t, opt.targetCard)) return undefined;
      spend({ target: t }); log(s, u, `sent the PPA Tow Truck 🚔 after ${s.names[t]}'s ${CARDS[opt.targetCard].name === "Wild" || CARDS[opt.targetCard].any ? "wild" : CARDS[opt.targetCard].name}`, "sly");
      return startPending(s, { kind: "sly", actor: u, targets: [t], targetCard: opt.targetCard });
    }
    case "forced": {
      const t = opt.target;
      if (!others_.includes(t) || !canSteal(s, t, opt.targetCard) || !canSteal(s, u, opt.myCard)) return undefined;
      spend({ target: t }); log(s, u, `wants a Rowhome Swap 🔁 with ${s.names[t]}`, "forced");
      return startPending(s, { kind: "forced", actor: u, targets: [t], targetCard: opt.targetCard, myCard: opt.myCard });
    }
    case "dealbreaker": {
      const t = opt.target, st = others_.includes(t) && s.sets[t][opt.targetSet];
      if (!st || !isFull(st)) return undefined;
      spend({ target: t, color: st.color }); log(s, u, `pulled an Eagles Parade Heist 🦅 on ${s.names[t]}'s ${COLORS[st.color].name}!`, "dealbreaker");
      return startPending(s, { kind: "dealbreaker", actor: u, targets: [t], color: st.color, firstCard: st.cards[0] });
    }
  }
  return undefined;
}

/** Move a wild card between your own sets (free, on your turn). */
export function moveWild(s, u, id, color) {
  normalize(s);
  if (s.finished || s.pending || current(s) !== u) return undefined;
  const c = CARDS[id], st = stackOf(s, u, id);
  if (!st || c.kind !== "wild" || !c.colors.includes(color) || st.color === color) return undefined;
  if (st.house && isFull(st) && st.cards.length === COLORS[st.color].size) return undefined; // would break a built set
  removeFromSets(s, u, id);
  addProperty(s, u, id, color);
  log(s, u, `moved a wild to ${COLORS[color].name}`);
  checkWin(s);
  return s;
}

export function endTurn(s, u, discards = []) {
  normalize(s);
  if (s.finished || s.pending || current(s) !== u) return undefined;
  const extra = s.hands[u].length - 7;
  if (extra > 0 && (discards.length !== extra || new Set(discards).size !== extra || !discards.every((d) => s.hands[u].includes(d)))) return undefined;
  if (extra <= 0 && discards.length) return undefined;
  discards.forEach((d) => { fromHand(s, u, d); s.discard.push(d); });
  s.turn = (s.turn + 1) % s.order.length;
  s.playsLeft = 3;
  const nx = current(s);
  const k = s.hands[nx].length ? 2 : 5;
  draw(s, nx, k);
  s.feed = [];
  feed(s, { as: "draw", u: nx, k });
  log(s, nx, "is up");
  return s;
}

// ---------- reactions (Yo, Nah! chains and paying) ----------
function startPending(s, p) {
  s.pending = { ...p, ti: 0, jsn: 0, stage: "respond" };
  advance(s);
  return s;
}
export const target = (s) => s.pending && s.pending.targets[s.pending.ti];
export const responder = (s) => {
  const p = s.pending;
  if (!p || p.stage !== "respond") return null;
  return p.jsn % 2 === 0 ? target(s) : p.actor;
};
const hasJSN = (s, u) => s.hands[u].find((id) => CARDS[id].action === "jsn");

function nextTarget(s) { const p = s.pending; p.ti++; p.jsn = 0; p.stage = "respond"; }

function applyToTarget(s) {
  const p = s.pending, t = target(s), a = p.actor;
  if (p.kind === "rent" || p.kind === "debt" || p.kind === "birthday") { p.stage = "pay"; return; }
  if (p.kind === "sly" && canSteal(s, t, p.targetCard)) {
    const col = colorOfCard(s, t, p.targetCard);
    removeFromSets(s, t, p.targetCard); addProperty(s, a, p.targetCard, col);
    feed(s, { as: "steal", u: a, from: t, ids: [p.targetCard], kind: "sly" });
    log(s, a, `towed ${CARDS[p.targetCard].kind === "prop" ? CARDS[p.targetCard].name : "a wild"} from ${s.names[t]} 🚔`, "stolen");
  }
  if (p.kind === "forced" && canSteal(s, t, p.targetCard) && canSteal(s, a, p.myCard)) {
    const c1 = colorOfCard(s, t, p.targetCard), c2 = colorOfCard(s, a, p.myCard);
    removeFromSets(s, t, p.targetCard); removeFromSets(s, a, p.myCard);
    addProperty(s, a, p.targetCard, c1); addProperty(s, t, p.myCard, c2);
    feed(s, { as: "steal", u: a, from: t, ids: [p.targetCard, p.myCard], kind: "forced" });
    log(s, a, `swapped rowhomes with ${s.names[t]} 🔁`, "stolen");
  }
  if (p.kind === "dealbreaker") {
    const i = s.sets[t].findIndex((st) => st.cards.includes(p.firstCard));
    if (i >= 0 && isFull(s.sets[t][i])) {
      const [st] = s.sets[t].splice(i, 1);
      s.sets[a].push(st);
      feed(s, { as: "steal", u: a, from: t, ids: st.cards.slice(), kind: "heist", color: st.color });
      log(s, a, `stole ${s.names[t]}'s ${COLORS[st.color].name} set! 🦅`, "heist");
    }
  }
  nextTarget(s);
}

function advance(s) {
  for (let guard = 0; guard < 50; guard++) {
    const p = s.pending;
    if (!p) return;
    if (checkWin(s)) return;
    if (p.ti >= p.targets.length) { s.pending = null; checkWin(s); return; }
    const t = target(s);
    if (p.stage === "respond") {
      const r = responder(s);
      if (hasJSN(s, r)) return; // wait for a decision
      if (p.jsn % 2 === 0) applyToTarget(s); else { feed(s, { as: "blocked", u: t }); nextTarget(s); }
      continue;
    }
    if (p.stage === "pay") {
      const all = assets(s, t);
      const total = all.reduce((a, x) => a + x.value, 0);
      if (total === 0) { feed(s, { as: "broke", u: t }); nextTarget(s); continue; }
      if (total <= p.amount) { transfer(s, t, p.actor, all.map((x) => x.id)); nextTarget(s); continue; }
      return; // wait for the payer to choose
    }
  }
}

function transfer(s, from, to, ids) {
  let total = 0;
  for (const id of ids) {
    total += CARDS[id].value;
    const bi = s.bank[from].indexOf(id);
    if (bi >= 0) { s.bank[from].splice(bi, 1); s.bank[to].push(id); continue; }
    const st = s.sets[from].find((x) => x.cards.includes(id) || x.house === id || x.hotel === id);
    if (!st) continue;
    if (st.cards.includes(id)) { const col = st.color; removeFromSets(s, from, id); addProperty(s, to, id, col); }
    else { removeFromSets(s, from, id); s.bank[to].push(id); }
  }
  log(s, from, `paid ${s.names[to]} $${total}M`, "paid");
  feed(s, { as: "pay", u: from, to, ids: ids.slice(), total });
}

/** Responder decides: play a Yo, Nah! (true) or let it go (false). */
export function respond(s, u, useJSN) {
  normalize(s);
  const p = s.pending;
  if (!p || s.finished || p.stage !== "respond" || responder(s) !== u) return undefined;
  if (useJSN) {
    const j = hasJSN(s, u);
    if (!j) return undefined;
    fromHand(s, u, j); s.discard.push(j);
    p.jsn++;
    feed(s, { as: "jsn", u, id: j });
    log(s, u, "said Yo, Nah! ✋", "jsn");
  } else if (p.jsn % 2 === 0) applyToTarget(s); else { feed(s, { as: "blocked", u: target(s) }); nextTarget(s); }
  advance(s);
  return s;
}

/** Payer chooses which cards to hand over. */
export function pay(s, u, ids) {
  normalize(s);
  const p = s.pending;
  if (!p || s.finished || p.stage !== "pay" || target(s) !== u) return undefined;
  const mine = new Map(assets(s, u).map((x) => [x.id, x]));
  if (new Set(ids).size !== ids.length || !ids.every((id) => mine.has(id))) return undefined;
  const sum = ids.reduce((a, id) => a + mine.get(id).value, 0);
  if (sum < p.amount) return undefined;
  transfer(s, u, p.actor, ids);
  nextTarget(s);
  advance(s);
  return s;
}

// ================= Computer player =================
const progress = (s, u, color) => Math.max(0, ...s.sets[u].filter((st) => st.color === color && !isFull(st)).map((st) => st.cards.length));
const need = (s, u, color) => COLORS[color].size - progress(s, u, color);

/** Pick the cheapest way to pay `amount`. */
export function choosePayment(s, u, amount) {
  const bank = s.bank[u].map((id) => ({ id, value: CARDS[id].value }));
  const bankSum = bank.reduce((a, x) => a + x.value, 0);
  if (bankSum >= amount) {
    // smallest total >= amount (subset-sum over the bank)
    const best = new Map([[0, []]]);
    for (const x of bank) for (const [sum, ids] of [...best]) {
      const ns = sum + x.value;
      if (!best.has(ns)) best.set(ns, [...ids, x.id]);
    }
    const sums = [...best.keys()].filter((k) => k >= amount).sort((a, b) => a - b);
    return best.get(sums[0]);
  }
  const ids = bank.map((x) => x.id);
  let sum = bankSum;
  const rest = assets(s, u).filter((x) => x.where !== "bank")
    .sort((a, b) => (a.full - b.full) || (a.where === "bldg") - (b.where === "bldg") || a.value - b.value);
  for (const x of rest) { if (sum >= amount) break; ids.push(x.id); sum += x.value; }
  return ids;
}

function wantsJSN(s, u, level, rng) {
  const p = s.pending;
  if (level === "easy") return rng() < 0.5;
  const big = p.kind === "dealbreaker" || p.kind === "sly" || p.kind === "forced" || (p.amount || 0) >= (level === "hard" ? 4 : 3);
  if (p.actor === u) return big; // counter only for things worth fighting over
  return big;
}

export function botMove(s, u, level = "medium", rng = Math.random) {
  normalize(s);
  const r = botInner(structuredClone(s), u, level, rng);
  if (r !== undefined || s.finished) return r;
  // Safety net: never get stuck — end the turn if nothing else worked.
  if (!s.pending && current(s) === u) {
    const extra = s.hands[u].length - 7;
    return endTurn(s, u, extra > 0 ? s.hands[u].slice(0, extra) : []);
  }
  return undefined;
}

function botInner(s, u, level, rng) {
  if (s.finished) return undefined;
  const p = s.pending;
  if (p) {
    if (p.stage === "respond" && responder(s) === u) return respond(s, u, wantsJSN(s, u, level, rng));
    if (p.stage === "pay" && target(s) === u) return pay(s, u, choosePayment(s, u, p.amount));
    return undefined;
  }
  if (current(s) !== u) return undefined;
  const hand = s.hands[u];
  const ids = (pred) => hand.filter((id) => pred(CARDS[id]));
  const opp = others(s, u);
  const rich = [...opp].sort((a, b) => bankTotal(s, b) + assets(s, b).length - (bankTotal(s, a) + assets(s, a).length));

  if (s.playsLeft > 0) {
    // 1) Steal a complete set.
    for (const id of ids((c) => c.action === "dealbreaker")) {
      for (const t of opp) { const i = s.sets[t].findIndex(isFull); if (i >= 0) return play(s, u, id, { as: "action", target: t, targetSet: i }); }
    }
    // 2) Properties: the one closest to completing a set first.
    const props = ids((c) => c.kind === "prop").sort((a, b) => need(s, u, CARDS[a].color) - need(s, u, CARDS[b].color));
    if (props.length) return play(s, u, props[0], { as: "prop" });
    for (const id of ids((c) => c.kind === "wild" && !c.any)) {
      const col = [...CARDS[id].colors].sort((a, b) => need(s, u, a) - need(s, u, b))[0];
      return play(s, u, id, { as: "prop", color: col });
    }
    for (const id of ids((c) => c.any)) {
      const owned = s.sets[u].filter((st) => !isFull(st)).sort((a, b) => (COLORS[a.color].size - a.cards.length) - (COLORS[b.color].size - b.cards.length));
      if (owned.length) return play(s, u, id, { as: "prop", color: owned[0].color });
    }
    // 3) Tow a property that helps me most.
    for (const id of ids((c) => c.action === "sly")) {
      let best = null;
      for (const t of opp) for (const st of s.sets[t]) if (!isFull(st)) for (const cid of st.cards) {
        const score = (level === "easy" ? rng() * 5 : 0) + CARDS[cid].value + (progress(s, u, st.color) ? 4 - need(s, u, st.color) : 0) * 3;
        if (!best || score > best.score) best = { score, t, cid };
      }
      if (best) return play(s, u, id, { as: "action", target: best.t, targetCard: best.cid });
    }
    // 4) Swap my weakest loose property for one that helps.
    if (level !== "easy") for (const id of ids((c) => c.action === "forced")) {
      const mine = s.sets[u].filter((st) => !isFull(st)).flatMap((st) => st.cards.map((c) => ({ c, st })))
        .sort((a, b) => a.st.cards.length - b.st.cards.length || CARDS[a.c].value - CARDS[b.c].value)[0];
      let best = null;
      for (const t of opp) for (const st of s.sets[t]) if (!isFull(st)) for (const cid of st.cards) {
        if (mine && st.color === mine.st.color) continue;
        const score = progress(s, u, st.color) * 3 + CARDS[cid].value;
        if (!best || score > best.score) best = { score, t, cid };
      }
      if (mine && best && best.score >= 4) return play(s, u, id, { as: "action", target: best.t, targetCard: best.cid, myCard: mine.c });
    }
    // 5) Build.
    for (const id of ids((c) => c.action === "house" || c.action === "hotel")) {
      const tg = buildTargets(s, u, CARDS[id].action);
      if (tg.length) return play(s, u, id, { as: "action", targetSet: tg[0] });
    }
    // 6) Rent (with Gritty's Double when it's worth it).
    let bestRent = null;
    for (const id of ids((c) => c.kind === "rent")) for (const col of rentColors(s, u, id)) {
      const amt = bestRentOf(s, u, col) * (CARDS[id].wild ? 1 : opp.length);
      if (!bestRent || amt > bestRent.amt) bestRent = { id, col, amt };
    }
    if (bestRent && bestRent.amt >= (level === "easy" ? 1 : 2)) {
      const dbl = level === "hard" && s.playsLeft >= 2 && bestRent.amt >= 3 ? ids((c) => c.action === "double").slice(0, 1) : [];
      return play(s, u, bestRent.id, { as: "action", color: bestRent.col, target: rich[0], doubles: dbl });
    }
    // 7) Money-makers.
    for (const id of ids((c) => c.action === "debt")) return play(s, u, id, { as: "action", target: rich[0] });
    for (const id of ids((c) => c.action === "birthday")) return play(s, u, id, { as: "action" });
    // 8) Draw more cards.
    for (const id of ids((c) => c.action === "passgo")) if (hand.length <= 7) return play(s, u, id, { as: "action" });
    // 9) Bank money, then spare actions if the bank is thin.
    const money = ids((c) => c.kind === "money").sort((a, b) => CARDS[b].value - CARDS[a].value);
    if (money.length) return play(s, u, money[0], { as: "bank" });
    const keep = (c) => c.action === "jsn" && level !== "easy";
    const spare = ids((c) => (c.kind === "action" || c.kind === "rent") && !keep(c)).sort((a, b) => CARDS[b].value - CARDS[a].value);
    if (spare.length && (bankTotal(s, u) < 6 || hand.length > 7)) return play(s, u, spare[0], { as: "bank" });
  }
  // End turn, discarding the least useful cards if over 7.
  const extra = hand.length - 7;
  const rank = (id) => { const c = CARDS[id]; return c.action === "jsn" ? 99 : c.kind === "prop" || c.kind === "wild" ? 50 + c.value : c.value; };
  const discards = extra > 0 ? [...hand].sort((a, b) => rank(a) - rank(b)).slice(0, extra) : [];
  return endTurn(s, u, discards);
}
const bestRentOf = bestRent;
