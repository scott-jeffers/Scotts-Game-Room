// Rules tests for Back Room. Run: node backroom/tools/test.mjs
import assert from "node:assert/strict";
import * as L from "../logic.js";

let n = 0;
const NR = (o) => { const r = L.newRun(o); L.choosePick(r, -1); return r; };
const t = (name, fn) => { fn(); n++; };
const C = (spec) => spec.split(" ").map((s, i) => {
  const m = s.match(/^(\d+|[JQKA])([SHDC])(\*\w+)?$/);
  const r = { J: 11, Q: 12, K: 13, A: 14 }[m[1]] || Number(m[1]);
  const upg = m[3] ? m[3].slice(1) : null;
  return { id: `${s}#${i}`, r, s: m[2], upg, stone: upg === "stone" || undefined };
});
const ev = (spec, o) => L.evaluate(C(spec), o).type;

t("hand types", () => {
  assert.equal(ev("AS"), "high");
  assert.equal(ev("AS AH"), "pair");
  assert.equal(ev("AS AH KS KH 2C"), "twopair");
  assert.equal(ev("AS AH AD"), "trips");
  assert.equal(ev("2S 3H 4D 5C 6S"), "straight");
  assert.equal(ev("AS 2H 3D 4C 5S"), "straight");
  assert.equal(ev("10S JH QD KC AS"), "straight");
  assert.equal(ev("JS QH KD AC 2S"), "high");
  assert.equal(ev("2S 7S 9S JS KS"), "flush");
  assert.equal(ev("AS AH AD KS KH"), "full");
  assert.equal(ev("AS AH AD AC 2S"), "quads");
  assert.equal(ev("9H 10H JH QH KH"), "sflush");
  assert.equal(ev("AS AH AD AC AS"), "five");
});
t("scoring cards", () => {
  const r = L.evaluate(C("AS AH 7D 3C 2S"));
  assert.equal(r.scoring.length, 2);
  const h = L.evaluate(C("2S 9H KD"));
  assert.deepEqual(h.scoring, ["KD#2"]);
});
t("wild and stone", () => {
  assert.equal(ev("2S 7S 9S JS KH*wild"), "flush");
  const s = L.evaluate(C("AS AH 5D*stone"));
  assert.equal(s.type, "pair");
  assert.equal(s.scoring.length, 3);
});
t("short deck", () => {
  assert.equal(ev("2S 7S 9S JS", { short: true }), "flush");
  assert.equal(ev("5H 6D 7C 8S", { short: true }), "straight");
  assert.equal(ev("5H 6D 7C 8S"), "high");
});

// A run with a known hand for scoring tests.
function runWith(spec, chars = [], extra = {}) {
  const run = NR({ seed: "TEST" });
  const cards = C(spec);
  for (const c of cards) run.cards[c.id] = c;
  run.rnd.held = cards.map((c) => c.id);
  run.chars = chars.map((id) => ({ id, st: {} }));
  Object.assign(run, extra);
  return { run, ids: cards.map((c) => c.id) };
}

t("pair score", () => {
  const { run, ids } = runWith("AS AH");
  // (10 + 11 + 11) * 2 = 64
  assert.equal(L.scorePlay(run, ids).total, 64);
});
t("levels", () => {
  const { run, ids } = runWith("AS AH");
  run.levels.pair = 2; // 25 chips, 3 mult → (25+22)*3 = 141
  assert.equal(L.scorePlay(run, ids).total, 141);
});
t("characters in order: +mult before xMult beats after", () => {
  const a = runWith("AS AH", ["regular", "pitboss"]);
  const b = runWith("AS AH", ["pitboss", "regular"]);
  assert.equal(L.scorePlay(a.run, a.ids).total, 32 * (2 + 4) * 2);
  assert.equal(L.scorePlay(b.run, b.ids).total, 32 * (2 * 2 + 4));
});
t("suit characters, face characters", () => {
  const { run, ids } = runWith("2H 7H 9H JH KH", ["florist", "society"]);
  // flush 35+2+7+9+10+10 = 73 chips; mult 4 → each heart +3, J and K x1.5
  // 4+3=7, +3=10, +3=13, +3=16 then x1.5=24, +3=27 then x1.5=40.5
  assert.equal(L.scorePlay(run, ids).total, Math.floor(73 * 40.5));
});
t("bottom dealer retriggers 2-5", () => {
  const { run, ids } = runWith("3S 3H", ["bottom"]);
  // pair 10 + (3+3)*2 = 22 chips, mult 2
  assert.equal(L.scorePlay(run, ids).total, 44);
});
t("steel in hand", () => {
  const { run, ids } = runWith("AS AH 5D*steel");
  assert.equal(L.scorePlay(run, ids.slice(0, 2)).total, Math.floor(32 * 3));
});
t("glass is deterministic and shatters about a quarter of the time", () => {
  let broke = 0;
  for (let i = 0; i < 400; i++) {
    const run = NR({ seed: "G" + i });
    const c = { id: "AX", r: 14, s: "S", upg: "glass" };
    run.cards.AX = c; run.rnd.held = ["AX"];
    const a = L.scorePlay(run, ["AX"]), b = L.scorePlay(run, ["AX"]);
    assert.deepEqual(a.broken, b.broken);
    if (a.broken.length) broke++;
  }
  assert.ok(broke > 60 && broke < 140, `glass broke ${broke}/400`);
});
t("same seed, same deal", () => {
  const a = NR({ seed: "SAME" }), b = NR({ seed: "SAME" }), c = NR({ seed: "OTHER" });
  assert.deepEqual(a.rnd.held, b.rnd.held);
  assert.notDeepEqual(a.rnd.held, c.rnd.held);
  assert.deepEqual(a.rnd.twist, b.rnd.twist);
});
t("round flow: clear → shop → next round", () => {
  const run = NR({ seed: "FLOW" });
  run.rnd.target = 1;
  const r = L.play(run, run.rnd.held.slice(0, 1));
  assert.ok(r.cleared);
  assert.equal(run.phase, "shop");
  assert.ok(run.money > 4);
  assert.equal(run.shop.offers.length, 4);
  L.nextRound(run);
  assert.equal(run.round, 2);
  assert.equal(run.rnd.held.length, 8);
});
t("fail and free-run retry", () => {
  const run = NR({ seed: "FAIL" });
  run.rnd.target = 1e12;
  for (let i = 0; i < 4; i++) L.play(run, run.rnd.held.slice(0, 1));
  assert.equal(run.phase, "over");
  const held = NR({ seed: "FAIL" }).rnd.held;
  assert.ok(!L.retryRound(run).error);
  assert.deepEqual(run.rnd.held, held);
  const daily = NR({ seed: "FAIL", mode: "daily" });
  daily.rnd.target = 1e12;
  for (let i = 0; i < 4; i++) L.play(daily, daily.rnd.held.slice(0, 1));
  assert.ok(L.retryRound(daily).error);
});
t("discards draw back up, tip jar pays", () => {
  const { run } = runWith("JS QH KD 2C 3C 4C 5C 6C", ["tipjar"]);
  run.rnd.pile = ["2S", "3S", "4S"].map((id) => { run.cards[id] = { id, r: +id[0], s: "S" }; return id; });
  const m = run.money;
  L.discard(run, run.rnd.held.slice(0, 3));
  assert.equal(run.money, m + 3);
  assert.equal(run.rnd.held.length, 8);
  assert.equal(run.rnd.discards, 2);
});
t("shop: buy, sell, reroll, items, pack", () => {
  const run = NR({ seed: "SHOP", money: 100 });
  run.rnd.target = 1; L.play(run, run.rnd.held.slice(0, 1));
  const before = run.money;
  for (let i = 0; i < 4; i++) L.buy(run, i);
  assert.ok(run.money < before);
  const r = L.reroll(run); assert.ok(!r.error);
  assert.ok(!L.buyPack(run, 0).error);
  assert.equal(run.deck.length, 53);
  if (run.chars.length) { const m = run.money; L.sell(run, 0); assert.ok(run.money > m); }
});
t("tricks change cards; tips level hands", () => {
  const run = NR({ seed: "TRICK" });
  run.items = ["trick:hearts", "tip:pair"];
  const ids = run.rnd.held.slice(0, 3);
  assert.ok(!L.useItem(run, 0, ids).error);
  ids.forEach((id) => assert.equal(run.cards[id].s, "H"));
  L.useItem(run, 0);
  assert.equal(run.levels.pair, 2);
  run.items = ["trick:burn"];
  const n = run.deck.length;
  L.useItem(run, 0, run.rnd.held.slice(0, 2));
  assert.equal(run.deck.length, n - 2);
  assert.equal(run.stats.removed, 2);
  assert.equal(run.rnd.held.length, 8);
});
t("high roller twists", () => {
  const run = NR({ seed: "TW", startRound: 3 });
  assert.ok(run.rnd.twist, "round 3 has a twist");
  const r1 = NR({ seed: "TW" });
  assert.equal(r1.rnd.twist, null);
});
t("opening pick", () => {
  const run = L.newRun({ seed: "PICK" });
  assert.equal(run.phase, "pick");
  assert.equal(run.pick.length, 3);
  L.choosePick(run, 1);
  assert.equal(run.chars.length, 1);
  assert.equal(run.phase, "play");
});
t("order problems and best order", () => {
  const run = NR({ seed: "ORD" });
  run.chars = [{ id: "pitboss", st: {} }, { id: "florist", st: {} }, { id: "regular", st: {} }];
  assert.deepEqual(L.orderProblem(run), { x: 0, add: 2 });
  L.bestOrder(run);
  assert.deepEqual(run.chars.map((c) => c.id), ["florist", "regular", "pitboss"]);
  assert.equal(L.orderProblem(run), null);
});
t("new regulars are seated in the best spot", () => {
  const run = NR({ seed: "SEAT" });
  L.addChar(run, "pitboss"); L.addChar(run, "regular"); L.addChar(run, "florist"); L.addChar(run, "nightowl"); L.addChar(run, "twins");
  assert.deepEqual(run.chars.map((c) => c.id), ["regular", "florist", "twins", "pitboss", "nightowl"]);
  assert.equal(L.orderProblem(run), null);
});
t("every character has valid fields", () => {
  for (const [id, c] of Object.entries(L.CHARACTERS)) {
    assert.ok(c.name && c.desc && L.RARITY[c.rarity] && c.price > 0, id);
  }
});
t("bot finishes runs", () => {
  for (let i = 0; i < 20; i++) {
    const run = L.simulate("BOT" + i);
    assert.ok(["over", "won"].includes(run.phase));
  }
});
console.log(`✓ ${n} tests passed`);
