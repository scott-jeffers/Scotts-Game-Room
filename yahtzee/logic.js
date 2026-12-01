// Pure Yahtzee rules — no Firebase, no DOM — so it's easy to test.

export const UPPER = ["ones", "twos", "threes", "fours", "fives", "sixes"];
export const LOWER = ["threeKind", "fourKind", "fullHouse", "smStraight", "lgStraight", "yahtzee", "chance"];
export const CATEGORIES = [...UPPER, ...LOWER];
export const LABELS = {
  ones: "Ones", twos: "Twos", threes: "Threes", fours: "Fours", fives: "Fives", sixes: "Sixes",
  threeKind: "3 of a kind", fourKind: "4 of a kind", fullHouse: "Full house",
  smStraight: "Sm. straight", lgStraight: "Lg. straight", yahtzee: "Yahtzee", chance: "Chance",
};
export const HINTS = {
  ones: "Sum of 1s", twos: "Sum of 2s", threes: "Sum of 3s", fours: "Sum of 4s", fives: "Sum of 5s", sixes: "Sum of 6s",
  threeKind: "Sum of all dice", fourKind: "Sum of all dice", fullHouse: "25", smStraight: "30",
  lgStraight: "40", yahtzee: "50", chance: "Sum of all dice",
};

const sum = (d) => d.reduce((a, b) => a + b, 0);
const counts = (d) => { const c = [0, 0, 0, 0, 0, 0, 0]; d.forEach((v) => c[v]++); return c; };
export const isYahtzee = (d) => d.length === 5 && d[0] > 0 && d.every((v) => v === d[0]);

function hasRun(d, len) {
  const s = new Set(d);
  for (let start = 1; start + len - 1 <= 6; start++) {
    let ok = true;
    for (let v = start; v < start + len; v++) if (!s.has(v)) { ok = false; break; }
    if (ok) return true;
  }
  return false;
}

/** Score `dice` in `cat`, given this player's card so far (for Joker rules). */
export function scoreFor(cat, dice, card = {}) {
  const c = counts(dice);
  const max = Math.max(...c);
  // Joker: a second Yahtzee once the Yahtzee box is used counts as any straight / full house.
  const joker = isYahtzee(dice) && card.yahtzee != null;
  const ui = UPPER.indexOf(cat);
  if (ui >= 0) return c[ui + 1] * (ui + 1);
  switch (cat) {
    case "threeKind": return max >= 3 ? sum(dice) : 0;
    case "fourKind": return max >= 4 ? sum(dice) : 0;
    case "fullHouse": return joker || (c.includes(3) && c.includes(2)) ? 25 : 0;
    case "smStraight": return joker || hasRun(dice, 4) ? 30 : 0;
    case "lgStraight": return joker || hasRun(dice, 5) ? 40 : 0;
    case "yahtzee": return isYahtzee(dice) ? 50 : 0;
    case "chance": return sum(dice);
  }
  return 0;
}

export function totals(card = {}, yahtzeeBonus = 0) {
  const upper = UPPER.reduce((a, k) => a + (card[k] || 0), 0);
  const upperBonus = upper >= 63 ? 35 : 0;
  const lower = LOWER.reduce((a, k) => a + (card[k] || 0), 0);
  return { upper, upperBonus, lower, yahtzeeBonus, grand: upper + upperBonus + lower + yahtzeeBonus };
}

export const cardFull = (card = {}) => CATEGORIES.every((k) => card[k] != null);

export function newState(players) {
  return {
    order: players.map((p) => p.uid),
    names: Object.fromEntries(players.map((p) => [p.uid, p.name])),
    turn: 0,
    dice: [1, 2, 3, 4, 5],
    held: [false, false, false, false, false],
    rollsLeft: 3,
    rollId: 0,
    scores: {},  // uid -> { category: points }
    bonus: {},   // uid -> extra Yahtzee bonus points
    finished: false,
    last: null,  // { uid, cat, pts }
  };
}

/** Firebase drops empty objects/arrays; put the defaults back. */
export function normalize(s) {
  s.scores = s.scores || {};
  s.bonus = s.bonus || {};
  s.held = Array.from({ length: 5 }, (_, i) => !!(s.held && s.held[i]));
  s.dice = Array.from({ length: 5 }, (_, i) => (s.dice && s.dice[i]) || 1);
  s.names = s.names || {};
  return s;
}

export const currentUid = (s) => s.order[s.turn % s.order.length];

export function roll(s, uid, rng = Math.random) {
  normalize(s);
  if (s.finished || currentUid(s) !== uid || s.rollsLeft <= 0) return undefined;
  s.dice = s.dice.map((v, i) => (s.held[i] ? v : 1 + Math.floor(rng() * 6)));
  s.rollsLeft -= 1;
  s.rollId = (s.rollId || 0) + 1;
  return s;
}

export function toggleHold(s, uid, i) {
  normalize(s);
  if (s.finished || currentUid(s) !== uid || s.rollsLeft === 3 || s.rollsLeft === 0) return undefined;
  s.held[i] = !s.held[i];
  return s;
}

export function choose(s, uid, cat) {
  normalize(s);
  if (s.finished || currentUid(s) !== uid || s.rollsLeft === 3) return undefined;
  const card = s.scores[uid] || {};
  if (card[cat] != null || !CATEGORIES.includes(cat)) return undefined;
  // Extra Yahtzee bonus: +100 if you already scored 50 in the Yahtzee box.
  if (isYahtzee(s.dice) && card.yahtzee === 50) s.bonus[uid] = (s.bonus[uid] || 0) + 100;
  const pts = scoreFor(cat, s.dice, card);
  card[cat] = pts;
  s.scores[uid] = card;
  s.last = { uid, cat, pts };
  // Next player who still has open boxes.
  if (s.order.every((u) => cardFull(s.scores[u]))) {
    s.finished = true;
  } else {
    do { s.turn = (s.turn + 1) % s.order.length; } while (cardFull(s.scores[currentUid(s)]));
  }
  s.held = [false, false, false, false, false];
  s.rollsLeft = 3;
  return s;
}

export function ranking(s) {
  normalize(s);
  return s.order
    .map((uid) => ({ uid, name: s.names[uid] || "?", total: totals(s.scores[uid], s.bonus[uid] || 0).grand }))
    .sort((a, b) => b.total - a.total);
}
