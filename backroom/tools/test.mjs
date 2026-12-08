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
  run.levels.pairs = 2; // 25 chips, 3 mult → (25+22)*3 = 141
  assert.equal(L.scorePlay(run, ids).total, 141);
});
t("characters in order: +mult before xMult beats after", () => {
  const a = runWith("AS AH", ["regular", "pitboss"]);
  const b = runWith("AS AH", ["pitboss", "regular"]);
  assert.equal(L.scorePlay(a.run, a.ids).total, Math.floor(32 * (2 + 4) * 1.5));
  assert.equal(L.scorePlay(b.run, b.ids).total, Math.floor(32 * (2 * 1.5 + 4)));
});
t("suit characters, face characters", () => {
  const { run, ids } = runWith("2H 7H 9H JH KH", ["florist", "society"]);
  // flush 40+2+7+9+10+10 = 78 chips; mult 5 → each heart +4, J and K x1.5
  // 5+4=9, +4=13, +4=17, +4=21 then x1.5=31.5, +4=35.5 then x1.5=53.25
  assert.equal(L.scorePlay(run, ids).total, Math.floor(78 * 53.25));
});
t("bottom dealer retriggers 2-6 with +5 mult each", () => {
  const { run, ids } = runWith("3S 3H", ["bottom"]);
  // pair 10 + (3+3)*2 = 22 chips; mult 2 + 5 x 4 triggers = 22
  assert.equal(L.scorePlay(run, ids).total, 22 * 22);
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
  assert.equal(run.money, m + 6);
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
  run.items = ["trick:hearts", "tip:pairs"];
  const ids = run.rnd.held.slice(0, 3);
  assert.ok(!L.useItem(run, 0, ids).error);
  ids.forEach((id) => assert.equal(run.cards[id].s, "H"));
  L.useItem(run, 0);
  assert.equal(run.levels.pairs, 2);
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
t("families: Pair and Two Pair level together; Straight Flush uses both", () => {
  const run = NR({ seed: "FAM" });
  L.levelUp(run, "pairs", 2);
  assert.equal(L.handValues(run, "pair").chips, 10 + 30);
  assert.equal(L.handValues(run, "twopair").mult, 2 + 2);
  L.levelUp(run, "straights"); L.levelUp(run, "flushes");
  const sf = L.handValues(run, "sflush");
  assert.equal(sf.chips, 100 + 30 + 25);
});
t("mastery multiplies from level 3", () => {
  const { run, ids } = runWith("AS AH");
  const plain = L.scorePlay(run, ids).total;
  const up = L.levelUp(run, "pairs", 2);
  assert.equal(up.mastered, 1.5);
  const hv = L.handValues(run, "pair");
  assert.equal(L.scorePlay(run, ids).total, Math.floor((hv.chips + 22) * hv.mult * 1.5));
  assert.ok(L.scorePlay(run, ids).steps.some((s) => s.src && s.src.mastery));
  assert.ok(plain < L.scorePlay(run, ids).total);
});
t("house tip: choose 1 of 3 after a round", () => {
  const run = NR({ seed: "TIPC" });
  run.rnd.target = 1;
  L.play(run, run.rnd.held.slice(0, 1));
  assert.equal(run.tipChoice.length, 3);
  assert.equal(new Set(run.tipChoice).size, 3);
  const f = run.tipChoice[1];
  const r = L.chooseTip(run, 1);
  assert.equal(r.family, f);
  assert.equal(run.levels[f], 2);
  assert.equal(run.tipChoice, null);
});
t("perks, tip packs and editions", () => {
  const run = NR({ seed: "PERK", money: 200 });
  run.rnd.target = 1; L.play(run, run.rnd.held.slice(0, 1));
  const perk = run.shop.perk.id;
  assert.ok(!L.buyPerk(run).error);
  assert.ok(run.perks.includes(perk));
  const f = run.shop.tippack.fams[0];
  L.buyTipPack(run, 0);
  assert.equal(run.levels[f], 2);
  run.perks = ["hands", "discards", "bighand", "seat"];
  L.nextRound(run);
  assert.equal(run.rnd.plays, 5); assert.equal(run.rnd.discards, 4); assert.equal(run.rnd.held.length, 9);
  assert.equal(L.maxChars(run), 6);
  run.chars = [{ id: "stack", st: {}, ed: "gilded" }, { id: "regular", st: {} }];
  assert.deepEqual(L.orderProblem(run), { x: 0, add: 1 });
});
t("decks and stakes", () => {
  assert.equal(L.newRun({ seed: "D", deck: "nofaces" }).deck.length, 40);
  const two = L.newRun({ seed: "D", deck: "twotone" });
  assert.equal(two.deck.length, 52);
  assert.ok(two.deck.every((id) => two.cards[id].s === "H" || two.cards[id].s === "S"));
  const red = NR({ seed: "D", deck: "red" }); assert.equal(red.rnd.discards, 4);
  const g = NR({ seed: "D", stake: 3 }); assert.equal(g.rnd.discards, 2);
  assert.ok(L.targetFor(g, 1) > L.targetFor(NR({ seed: "D" }), 1));
});
t("loan shark pays on hire; old saves migrate", () => {
  const run = NR({ seed: "LS" }); const m = run.money;
  L.addChar(run, "loanshark"); assert.equal(run.money, m + 12);
  const old = { v: 1, seed: "X", levels: { pair: 3, twopair: 2, flush: 2 }, items: ["tip:twopair", "trick:copy"], round: 2, rnd: { discards: 3 }, stats: { hands: {} }, chars: [] };
  L.migrate(old);
  assert.equal(old.levels.pairs, 3); assert.equal(old.levels.flushes, 2);
  assert.deepEqual(old.items, ["tip:pairs", "trick:copy"]);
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
t("stones match each other", () => {
  assert.equal(ev("5D*stone 9C*stone"), "pair");
  assert.equal(ev("5D*stone 9C*stone 3H*stone"), "trips");
  assert.equal(ev("AS AH 5D*stone 9C*stone"), "twopair");
  assert.equal(ev("AS AH AD 5D*stone 9C*stone"), "full");
  assert.equal(ev("2D*stone 3D*stone 4D*stone 5D*stone 6D*stone"), "five");
  assert.equal(ev("5D*stone"), "high");
  assert.equal(ev("KS 5D*stone"), "high");
  const r = L.evaluate(C("KS 5D*stone 9C*stone"));
  assert.equal(r.type, "pair"); assert.equal(r.scoring.length, 2); // the King is a kicker
});
t("pair characters fire on any hand with a pair in it", () => {
  for (const [spec, type] of [["9S 9H", "pair"], ["9S 9H 4D 4C", "twopair"], ["9S 9H 9D", "trips"], ["9S 9H 9D 4D 4C", "full"], ["5D*stone 9C*stone", "pair"]]) {
    const a = runWith(spec, ["twins"]), b = runWith(spec, []);
    const sa = L.scorePlay(a.run, a.ids, { preview: true }), sb = L.scorePlay(b.run, b.ids, { preview: true });
    assert.equal(sa.type, type);
    assert.ok(sa.total > sb.total, spec);
  }
  // Two Pair always beats Pair with the pair regulars.
  const p = runWith("9S 9H 4D 4C", ["twins", "pitboss"]);
  assert.ok(L.scorePlay(p.run, p.ids, { preview: true }).total > L.scorePlay(p.run, p.ids.slice(0, 2), { preview: true }).total);
});
t("hot streak treats Pair and Two Pair as the same kind", () => {
  const ch = { id: "hotstreak", st: {} }, d = L.CHARACTERS.hotstreak;
  d.onPlay(null, ch, "pair"); d.onPlay(null, ch, "twopair"); assert.equal(ch.st.m, 3);
  d.onPlay(null, ch, "flush"); assert.equal(ch.st.m, 0);
});
t("gold pays per hand held", () => {
  const { run, ids } = runWith("9S 9H 2D*gold 3C*gold KD");
  run.rnd.target = 1e9; run.money = 0;
  L.play(run, ids.slice(0, 2));
  assert.equal(run.money, 2);
  L.play(run, [run.rnd.held.find((id) => run.cards[id].upg === "gold")]);
  assert.equal(run.money, 3);
});
t("card table: first change free, then it costs", () => {
  const run = NR({ seed: "TBL" });
  run.rnd.target = 1; L.play(run, [run.rnd.held[0]]); L.chooseTip(run, 0);
  assert.equal(run.phase, "shop");
  run.money = 10;
  const id = run.deck[0], n = run.deck.length;
  assert.equal(L.tableCost(run), 0);
  assert.ok(!L.tableAction(run, "cut", { ids: [id] }).error);
  assert.equal(run.deck.length, n - 1); assert.equal(run.money, 10); assert.equal(run.stats.removed, 1);
  assert.equal(L.tableCost(run), 1);
  const d = run.deck[0];
  assert.ok(!L.tableAction(run, "dye", { ids: [d], suit: "H" }).error);
  assert.equal(run.cards[d].s, "H"); assert.equal(run.money, 9);
  const k = run.deck.find((x) => run.cards[x].r === 7);
  L.tableAction(run, "nudge", { ids: [k], dir: 1 }); assert.equal(run.cards[k].r, 8);
  const a = L.tableAction(run, "add", { r: 14, s: "S" }); assert.ok(run.deck.includes(a.added));
  assert.ok(L.tableAction(run, "nudge", { ids: [a.added], dir: 1 }).error);
});
t("tricks work in the shop on the dealt cards; packs give 2 or 1", () => {
  const run = NR({ seed: "SHOPTRICK" });
  run.rnd.target = 1; L.play(run, [run.rnd.held[0]]); L.chooseTip(run, 0);
  run.money = 50;
  assert.equal(run.shop.hand.length, 8);
  run.items = ["trick:demote", "trick:pawn"];
  const c = run.shop.hand.find((id) => run.cards[id].r > 2), r0 = run.cards[c].r;
  assert.ok(!L.useItem(run, 0, [c]).error); assert.equal(run.cards[c].r, r0 - 1);
  const m = run.money, v = run.shop.hand[0];
  assert.ok(!L.useItem(run, 0, [v]).error); assert.equal(run.money, m + 4); assert.ok(!run.deck.includes(v));
  assert.ok(L.useItem.length);
  const P = run.shop.pack, before = run.deck.length;
  L.buyPack(run, 0);
  if (P.pick === 2) { assert.ok(!P.taken); L.buyPack(run, 1); }
  assert.ok(P.taken); assert.equal(run.deck.length, before + P.pick);
});
console.log(`✓ ${n} tests passed`);
