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
  // Holding after the last roll does nothing, but it helps people plan — so allow it.
  if (s.finished || currentUid(s) !== uid || s.rollsLeft === 3) return undefined;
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

// ---------------- Computer player ----------------
const FACE = { ones: 1, twos: 2, threes: 3, fours: 4, fives: 5, sixes: 6 };
// How much it "hurts" to put a zero in each box.
const ZERO_COST = { ones: 1, twos: 3, threes: 6, fours: 9, fives: 12, sixes: 15, threeKind: 14, fourKind: 10,
  fullHouse: 18, smStraight: 20, lgStraight: 22, yahtzee: 16, chance: 30 };

/** How good is it to score these dice in `cat` right now? */
function utility(cat, dice, card) {
  const pts = scoreFor(cat, dice, card);
  if (pts === 0) return -ZERO_COST[cat];
  if (FACE[cat]) {
    // Reward progress toward the 63-point upper bonus (3 of each face).
    const par = FACE[cat] * 3;
    const upperSoFar = UPPER.reduce((a, k) => a + (card[k] || 0), 0);
    const bonusBoost = upperSoFar < 63 && upperSoFar + pts >= 63 ? 30 : 0;
    return pts + (pts - par) * 1.2 + bonusBoost;
  }
  if (cat === "chance") return pts - 14;            // save Chance for bad luck
  if (cat === "threeKind" || cat === "fourKind") return pts - 6;
  return pts;
}

function bestChoice(dice, card) {
  let best = null, bestU = -Infinity;
  for (const cat of CATEGORIES) {
    if (card[cat] != null) continue;
    const u = utility(cat, dice, card);
    if (u > bestU) { bestU = u; best = cat; }
  }
  return { cat: best, u: bestU };
}

/** Simple "keep the most common face" holds (used by easy bots). */
function greedyHold(dice) {
  const c = [0, 0, 0, 0, 0, 0, 0];
  dice.forEach((v) => c[v]++);
  let face = 6;
  for (let v = 6; v >= 1; v--) if (c[v] > c[face]) face = v;
  return dice.map((v) => v === face);
}

/** Monte-Carlo: try every way to hold dice, simulate the rest, pick the best average. */
function smartHold(dice, card, rollsLeft, samples, rng) {
  let bestMask = dice.map(() => true);
  let bestVal = bestChoice(dice, card).u; // value of stopping now
  for (let m = 0; m < 31; m++) { // 31 = hold everything, already counted
    const held = dice.map((_, i) => !!(m & (1 << i)));
    let total = 0;
    for (let k = 0; k < samples; k++) {
      let d = dice.map((v, i) => (held[i] ? v : 1 + Math.floor(rng() * 6)));
      if (rollsLeft > 1) { // one more greedy reroll after this one
        const h2 = greedyHold(d);
        const stop = bestChoice(d, card).u;
        const d2 = d.map((v, i) => (h2[i] ? v : 1 + Math.floor(rng() * 6)));
        d = bestChoice(d2, card).u > stop ? d2 : d;
      }
      total += bestChoice(d, card).u;
    }
    const avg = total / samples;
    if (avg > bestVal) { bestVal = avg; bestMask = held; }
  }
  return bestMask;
}

/** One bot action (roll, hold+reroll, or score). Returns new state, or undefined if not its turn. */
export function botMove(s, uid, level = "medium", rng = Math.random) {
  normalize(s);
  if (s.finished || currentUid(s) !== uid) return undefined;
  if (s.rollsLeft === 3) return roll(s, uid, rng);
  const card = s.scores[uid] || {};
  if (s.rollsLeft > 0) {
    let held;
    if (level === "easy") held = rng() < 0.3 ? s.dice.map(() => true) : greedyHold(s.dice);
    else held = smartHold(s.dice, card, s.rollsLeft, level === "hard" ? 60 : 12, rng);
    if (!held.every(Boolean)) {
      s.held = held;
      return roll(s, uid, rng);
    }
  }
  let cat;
  if (level === "easy") {
    // Highest raw score, no planning.
    cat = CATEGORIES.filter((c) => card[c] == null)
      .sort((a, b) => scoreFor(b, s.dice, card) - scoreFor(a, s.dice, card))[0];
  } else cat = bestChoice(s.dice, card).cat;
  return choose(s, uid, cat);
}
