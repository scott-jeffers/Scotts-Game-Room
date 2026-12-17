#!/usr/bin/env node
// Checks the trivia question bank and the hand-written questions.  node trivia/tools/test.mjs
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CATS, loadCurated, polish, SOURCES, groupRows, makeQuestions, buildDaily, hasPic } from "./generate.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, "..", "data");
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.error("✗", msg); } };

// Hand-written questions load cleanly (loadCurated throws on malformed entries).
const curated = await loadCurated();
check(curated.length > 0, "no curated questions found");

// Face photo questions only offer wrong answers of the same gender.
{
  const src = SOURCES.find((s) => s.id === "face-music");
  const W = "http://www.wikidata.org/entity/";
  const ppl = [["Ann", "female"], ["Bea", "female"], ["Cat", "female"], ["Dee", "female"], ["Ed", "male"], ["Fred", "male"], ["Gus", "male"], ["Hal", "male"], ["Ian", "male"]];
  const rows = ppl.map(([n, g], i) => ({ s: W + "Q" + (900 + i), sLabel: n, v: W + (g === "male" ? "Q6581097" : "Q6581072"), vLabel: g,
    img: "http://x/" + i + ".jpg", t: "1960-01-01T00:00:00Z", sl: String(100 + i), art: "https://en.wikipedia.org/wiki/" + n }));
  const qs = makeQuestions(src, src.makers[0], groupRows(src, rows));
  const sex = new Map(ppl);
  check(qs.length === ppl.length && qs.every((q) => q.img && q.w.length >= 3 && q.w.every((w) => sex.get(w) === sex.get(q.a))), "face questions mix genders");
}

// polish() behaves.
{
  const base = { c: "music", t: "music-band-country", d: 1, n: 4 };
  const r = polish([
    { ...base, id: "a", q: "The Beatles formed in which country?", a: "United Kingdom", w: ["England", "France", "Italy", "Spain"] },
    { ...base, id: "b", q: "In what year did the War of 1812 begin?", a: "1812", w: ["1810", "1814", "1820"], t: "hist-war" },
    { ...base, id: "c", q: "x?", a: "People's Republic of China", w: ["Japan", "India", "Nepal"] },
    { ...base, id: "d", q: "x?", a: "Bach", w: ["Bach", "Liszt"] },
    { ...base, id: "e", q: "x?", a: "Mozart", w: ["Haydn", "Liszt", "Bach"], t: "music-composer-born" },
    { ...base, id: "f", q: "mozzarella is a cheese from…", a: "Italy", w: ["France", "Spain", "Greece"] },
    { ...base, id: "g", t: "food-dish", q: "Where does samosa come from?", a: "Middle East", w: ["India", "Iran", "China"] },
    { ...base, id: "h", t: "food-dish", q: "Where does baklava come from?", a: "Ottoman Empire", w: ["Levant", "Greece", "Egypt", "Japan"] },
    { ...base, id: "i", t: "food-cheese", q: "Where does Tilsit cheese cheese come from?", a: "Germany", w: ["Italy", "Serbia", "Croatia"] },
    { ...base, id: "j", t: "music-album", q: "Who released the album “Bangerz”?", a: "Miley", w: ["Kesha", "Adele", "Madonna"] },
  ]).qs;
  const by = Object.fromEntries(r.map((q) => [q.id, q]));
  check(by.a && !by.a.w.includes("England"), "polish: overlapping wrong answer kept");
  check(!by.b, "polish: answer-in-question kept");
  check(by.c?.a === "China", "polish: label not cleaned");
  check(!by.d, "polish: question with too few wrong answers kept");
  check(!by.e, "polish: removed template kept");
  check(by.f?.q.startsWith("Mozzarella"), "polish: question not capitalised");
  check(!by.g, "polish: region kept as an origin answer");
  check(by.h?.a === "Turkey" && !by.h.w.includes("Levant"), "polish: food relabel / region wrong answer");
  check(by.i?.q === "Where does Tilsit cheese come from?", "polish: 'cheese cheese' not fixed");
  check(by.j?.a === "Miley Cyrus" && by.j.q.includes("Bangerz"), "polish: short relabel");
}

// The Daily stays a mix: never more than 4 picture questions, even when most of the bank has pictures.
{
  const cats = Object.keys(CATS);
  const bank = [];
  for (let i = 0; i < 800; i++) bank.push({ id: `x${i}`, c: cats[i % cats.length], t: `t${i % 40}`, d: 1 + (i % 3), q: "Q?", a: "A", w: ["B", "C", "D"], n: 4,
    ...(i % 5 ? { img: "/x.jpg" } : {}), ...(i % 2 ? { cur: 1 } : {}) });
  const daily = buildDaily(bank, {}, "2026-01-01");
  for (const [day, qs] of Object.entries(daily.days)) {
    check(qs.length === 10, `daily ${day}: ${qs.length} questions`);
    check(qs.filter(hasPic).length <= 4, `daily ${day}: ${qs.filter(hasPic).length} picture questions`);
  }
}

// The bank on disk.
const meta = JSON.parse(await readFile(join(DATA, "meta.json"), "utf8"));
let total = 0;
const ids = new Set();
for (const c of Object.keys(CATS)) {
  const { questions } = JSON.parse(await readFile(join(DATA, `${c}.json`), "utf8"));
  total += questions.length;
  check(meta.counts[c] === questions.length, `${c}: meta count ${meta.counts[c]} ≠ ${questions.length}`);
  for (const q of questions) {
    const at = `${c} ${q.id}`;
    check(!ids.has(q.id), `${at}: duplicate id`); ids.add(q.id);
    check(q.c === c, `${at}: wrong category`);
    check([1, 2, 3].includes(q.d), `${at}: bad difficulty`);
    check(q.q && q.a && Array.isArray(q.w), `${at}: missing q/a/w`);
    check(q.w.length >= q.n - 1, `${at}: only ${q.w.length} wrong answers for ${q.n} choices`);
    check(!q.w.includes(q.a), `${at}: answer listed as wrong`);
    check(!/^\p{Ll}/u.test(q.q), `${at}: starts lowercase`);
    check(q.t !== "music-composer-born", `${at}: removed template still in bank`);
  }
}
check(meta.total === total, `meta total ${meta.total} ≠ ${total}`);
// Hand-written picture questions point at a picture we actually have, with a credit.
{
  const { access } = await import("node:fs/promises");
  const credits = JSON.parse(await readFile(join(HERE, "..", "pics", "credits.json"), "utf8").catch(() => "{}"));
  for (const c of Object.keys(CATS)) {
    const { questions } = JSON.parse(await readFile(join(DATA, `${c}.json`), "utf8"));
    for (const q of questions.filter((q) => q.cur && (q.img || q.grid || q.ai))) {
      for (const img of [q.img, ...(q.grid || []), ...(q.ai ? [q.ai, ...q.wi] : [])].filter(Boolean)) {
        const key = img.replace(/^\/trivia\/pics\/|\.jpg$/g, "");
        check(credits[key], `${q.id}: picture has no credit`);
        check(await access(join(HERE, "..", "pics", `${key}.jpg`)).then(() => true, () => false), `${q.id}: picture file missing`);
      }
      if (q.grid) check(q.grid.length === 4 && q.n === 4, `${q.id}: put-in-order needs 4 pictures and 4 choices`);
      if (q.ai) check(q.wi.length === q.w.length, `${q.id}: one picture per answer`);
    }
  }
  // No one style crowds out the rest: picture questions under half of any category's hand-written ones
  // (picture packs in curated/packs/ are picture questions by design, so they don't count here).
  const byCat = {};
  for (const q of curated.filter((q) => !q.pk)) { byCat[q.c] ??= [0, 0]; byCat[q.c][0]++; if (q.pic) byCat[q.c][1]++; }
  for (const [c, [n, p]] of Object.entries(byCat)) check(p <= n / 2, `${c}: ${p} of ${n} hand-written questions are picture questions`);
}

const retired = JSON.parse(await readFile(join(HERE, "retired.json"), "utf8"));
for (const id of retired) check(!ids.has(id), `retired question still in bank: ${id}`);

console.log(fails ? `\n${fails} problem(s)` : `ok: ${total} questions, ${curated.length} hand-written`);
process.exit(fails ? 1 : 0);
