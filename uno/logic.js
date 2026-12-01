// Pure Uno rules. No Firebase, no DOM.
// Cards are 2-char strings: color + value.
//   color: R Y G B, or W for wilds
//   value: 0-9, S (skip), R (reverse), D (draw two); wilds are "WW" (wild) and "W4" (wild draw four)

export const COLORS = ["R", "Y", "G", "B"];
export const COLOR_NAME = { R: "Red", Y: "Yellow", G: "Green", B: "Blue" };
export const HAND = 7;
export const colorOf = (c) => c[0];
export const valOf = (c) => c[1];
export const isWild = (c) => c[0] === "W";
export const isAction = (c) => "SRD4".includes(c[1]);
export const label = (c) => {
  if (c === "WW") return "Wild";
  if (c === "W4") return "Wild +4";
  const v = { S: "Skip", R: "Reverse", D: "+2" }[c[1]] || c[1];
  return `${COLOR_NAME[c[0]]} ${v}`;
};
/** End-of-round points, for the fun of it. */
export const points = (c) => (isWild(c) ? 50 : "SRD".includes(c[1]) ? 20 : +c[1]);

function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function makeDeck() {
  const d = [];
  for (const c of COLORS) {
    d.push(c + "0");
    for (const v of "123456789SRD") d.push(c + v, c + v);
  }
  for (let i = 0; i < 4; i++) d.push("WW", "W4");
  return d; // 108 cards
}

export function newState(players, options = {}, rng = Math.random) {
  const order = players.map((p) => p.uid);
  const deck = shuffle(makeDeck(), rng);
  const hands = Object.fromEntries(order.map((u) => [u, []]));
  for (let i = 0; i < HAND; i++) for (const u of order) hands[u].push(deck.pop());
  // Flip until the starting card is a plain number card (house rule: simpler, no surprise opening).
  let top = deck.pop();
  while (isWild(top) || isAction(top)) { deck.unshift(top); top = deck.pop(); }
  return {
    order, names: Object.fromEntries(players.map((p) => [p.uid, p.name])),
    stack: !!options.stack, drawUntil: !!options.drawUntil,
    deck, discard: [top], hands,
    color: colorOf(top), dir: 1, turn: order[Math.floor(rng() * order.length)],
    drawn: null, pending: 0, uno: {}, unoRisk: null,
    finished: false, winner: null, score: 0, log: null, seq: 0,
  };
}

/** Firebase drops empty arrays/objects and nulls; restore them. */
export function normalize(s) {
  s.deck = s.deck || [];
  s.discard = s.discard || [];
  s.hands = s.hands || {};
  for (const u of s.order) s.hands[u] = s.hands[u] || [];
  s.names = s.names || {};
  s.uno = s.uno || {};
  s.drawn = s.drawn || null;
  s.unoRisk = s.unoRisk || null;
  s.pending = s.pending || 0;
  s.winner = s.winner || null;
  s.log = s.log || null;
  s.seq = s.seq || 0;
  s.dir = s.dir || 1;
  return s;
}

export const top = (s) => s.discard[s.discard.length - 1];
export function nextPlayer(s, u, steps = 1) {
  const n = s.order.length, i = s.order.indexOf(u);
  return s.order[(((i + s.dir * steps) % n) + n) % n];
}

/** Could card c legally go on the pile right now (ignoring whose turn it is)? */
export function matches(s, c) {
  const t = top(s);
  if (s.pending > 0) {
    // Stacking: +2 on +2, and +4 on anything pending. Never +2 on a +4.
    return c === "W4" || (valOf(c) === "D" && valOf(t) === "D");
  }
  if (isWild(c)) return true;
  return colorOf(c) === s.color || (!isWild(t) && valOf(c) === valOf(t));
}

export function canPlay(s, u, c) {
  if (s.finished || s.turn !== u || !s.hands[u].includes(c)) return false;
  if (s.drawn && c !== s.drawn) return false; // after drawing, only the drawn card may be played
  return matches(s, c);
}
export const playable = (s, u) => s.hands[u].filter((c) => canPlay(s, u, c));

function reshuffle(s, rng) {
  if (s.discard.length <= 1) return;
  const t = s.discard.pop();
  s.deck = shuffle(s.discard, rng);
  s.discard = [t];
}
function drawCards(s, u, n, rng = Math.random) {
  const got = [];
  for (let i = 0; i < n; i++) {
    if (!s.deck.length) reshuffle(s, rng);
    if (!s.deck.length) break;
    const c = s.deck.pop();
    s.hands[u].push(c);
    got.push(c);
  }
  if (s.hands[u].length > 1) s.uno[u] = false;
  return got;
}
const take1 = (arr, c) => arr.splice(arr.indexOf(c), 1);
/** The catch window for a forgotten UNO closes as soon as someone else acts. */
function closeCatch(s, u) { if (s.unoRisk && s.unoRisk !== u) s.unoRisk = null; }
function bump(s, u, text) { s.seq += 1; s.log = { uid: u, text }; }

export function play(s, u, c, color = null) {
  normalize(s);
  if (!canPlay(s, u, c)) return undefined;
  if (isWild(c) && !COLORS.includes(color)) return undefined;
  closeCatch(s, u);
  take1(s.hands[u], c);
  s.discard.push(c);
  s.color = isWild(c) ? color : colorOf(c);
  s.drawn = null;
  const left = s.hands[u].length;
  if (left === 1) s.unoRisk = s.uno[u] ? null : u;
  else { s.uno[u] = false; if (s.unoRisk === u) s.unoRisk = null; }
  bump(s, u, `played ${label(c)}${isWild(c) ? ` → ${COLOR_NAME[color]}` : ""}`);

  if (left === 0) {
    // Last card's draw penalty still lands (it counts toward the winner's points).
    if (valOf(c) === "D" || c === "W4") drawCards(s, nextPlayer(s, u), s.pending + (c === "W4" ? 4 : 2));
    s.finished = true;
    s.winner = u;
    s.unoRisk = null;
    s.pending = 0;
    s.score = s.order.reduce((t, v) => t + s.hands[v].reduce((a, x) => a + points(x), 0), 0);
    return s;
  }

  const n = s.order.length;
  const v = valOf(c);
  if (v === "S") s.turn = nextPlayer(s, u, 2);
  else if (v === "R") { s.dir = -s.dir; s.turn = n === 2 ? u : nextPlayer(s, u); }
  else if (v === "D" || c === "W4") {
    const amt = v === "D" ? 2 : 4;
    if (s.stack) { s.pending += amt; s.turn = nextPlayer(s, u); }
    else {
      const victim = nextPlayer(s, u);
      drawCards(s, victim, amt);
      s.turn = nextPlayer(s, u, 2);
    }
  } else s.turn = nextPlayer(s, u);
  return s;
}

/** Tap the deck: take a stacked penalty, or draw a card. */
export function draw(s, u, rng = Math.random) {
  normalize(s);
  if (s.finished || s.turn !== u || s.drawn) return undefined;
  closeCatch(s, u);
  if (s.pending > 0) {
    const n = s.pending;
    drawCards(s, u, n, rng);
    s.pending = 0;
    s.turn = nextPlayer(s, u);
    bump(s, u, `drew ${n} 😬`);
    return s;
  }
  let got = [];
  for (;;) {
    const g = drawCards(s, u, 1, rng);
    if (!g.length) break;
    got.push(g[0]);
    if (matches(s, g[0]) || !s.drawUntil) break;
  }
  const last = got[got.length - 1];
  if (last && matches(s, last)) {
    s.drawn = last; // may play it, or keep it
    bump(s, u, got.length > 1 ? `drew ${got.length}` : "drew a card");
  } else {
    s.turn = nextPlayer(s, u);
    bump(s, u, got.length > 1 ? `drew ${got.length}` : got.length ? "drew a card" : "couldn't draw — deck empty");
  }
  return s;
}

/** Keep the card you just drew and end your turn. */
export function keep(s, u) {
  normalize(s);
  if (s.finished || s.turn !== u || !s.drawn) return undefined;
  s.drawn = null;
  s.turn = nextPlayer(s, u);
  bump(s, u, "kept it");
  return s;
}

/** Shout UNO: before playing your second-to-last card, or right after (if nobody caught you yet). */
export function canCallUno(s, u) {
  if (s.finished || !s.order.includes(u) || s.uno[u]) return false;
  const n = s.hands[u].length;
  return s.unoRisk === u || (n === 2 && s.turn === u && playable(s, u).length > 0);
}
export function callUno(s, u) {
  normalize(s);
  if (!canCallUno(s, u)) return undefined;
  s.uno[u] = true;
  if (s.unoRisk === u) s.unoRisk = null;
  bump(s, u, "yelled UNO! 📣");
  return s;
}

export const canCatch = (s, u) => !s.finished && !!s.unoRisk && s.unoRisk !== u && s.order.includes(u);
export function catchUno(s, u, rng = Math.random) {
  normalize(s);
  if (!canCatch(s, u)) return undefined;
  const v = s.unoRisk;
  s.unoRisk = null;
  drawCards(s, v, 2, rng);
  bump(s, u, `caught ${s.names[v] || "someone"} — +2! 🚨`);
  return s;
}

// ---------------- Computer player ----------------
function bestColor(hand, rng, level) {
  if (level === "easy") return COLORS[Math.floor(rng() * 4)];
  const cnt = { R: 0, Y: 0, G: 0, B: 0 };
  for (const c of hand) if (!isWild(c)) cnt[colorOf(c)] += 1 + points(c) / 40;
  return COLORS.reduce((a, b) => (cnt[b] > cnt[a] ? b : a));
}

function choose(s, u, opts, level, rng) {
  if (level === "easy") return opts[Math.floor(rng() * opts.length)];
  if (level === "medium") {
    // Plays any colored card it can, saving wilds for when it's stuck.
    const plain = opts.filter((c) => !isWild(c));
    const pool = plain.length ? plain : opts;
    return pool[Math.floor(rng() * pool.length)];
  }
  const hand = s.hands[u];
  const nextN = s.hands[nextPlayer(s, u)].length;
  const prevN = s.hands[nextPlayer(s, u, -1)].length;
  const colorCount = (col) => hand.filter((x) => colorOf(x) === col).length;
  const score = (c) => {
    let v = 0;
    if (isWild(c)) v -= 30;                                   // save wilds
    if (c === "W4") v -= 10;
    v += isWild(c) ? 0 : colorCount(colorOf(c)) * 5;          // stay in our strong color
    v += points(c) / 4;                                       // dump high cards
    if (nextN <= 2 && (isAction(c) || c === "W4")) v += 60;   // attack someone close to winning
    else if (isAction(c) && hand.length > 2) v -= 12;        // otherwise save attacks for later
    if (valOf(c) === "R" && prevN <= 2 && s.order.length > 2) v -= 40; // don't hand the turn to a leader
    if (nextN <= 1 && c === "W4") v += 30;
    if (hand.length <= 3 && isWild(c)) v += 25;               // wilds close out the game
    return v + rng() * 0.5;
  };
  return [...opts].sort((a, b) => score(b) - score(a))[0];
}

/** One bot action. Returns new state, or undefined if the bot has nothing to do right now. */
export function botMove(s, u, level = "medium", rng = Math.random) {
  normalize(s);
  if (s.finished || !s.order.includes(u)) return undefined;
  // Catch a human who forgot to call UNO.
  if (canCatch(s, u) && level !== "easy" && (level === "hard" || rng() < 0.6)) return catchUno(s, u, rng);
  if (s.unoRisk === u) return callUno(s, u); // oops, remembered late
  if (s.turn !== u) return undefined;

  const hand = s.hands[u];
  if (canCallUno(s, u) && (level !== "easy" || rng() < 0.7)) return callUno(s, u);
  if (s.drawn) {
    const c = s.drawn;
    return play(s, u, c, isWild(c) ? bestColor(hand.filter((x) => x !== c), rng, level) : null);
  }
  const opts = playable(s, u);
  if (!opts.length) return draw(s, u, rng);
  const c = choose(s, u, opts, level, rng);
  return play(s, u, c, isWild(c) ? bestColor(hand.filter((x) => x !== c), rng, level) : null);
}
