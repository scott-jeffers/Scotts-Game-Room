#!/usr/bin/env node
// Finds hand-written questions that repeat each other or a question already in the bank.
//   node trivia/tools/dupes.mjs                 → every suspicious pair in the curated files + live bank
//   node trivia/tools/dupes.mjs --since=main    → only pairs that involve a question added since that git ref
// A pair is suspicious when the answers match and the questions share most of their key words,
// or when the questions are near-identical whatever the answer. Exit code 1 if any are found.
import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CATS, loadCurated } from "./generate.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const since = process.argv.find((a) => a.startsWith("--since="))?.split("=")[1];

const STOP = new Set(("a an the of in on at to for by with from and or is are was were be been it its this that these those which what who whom " +
  "whose where when why how did does do has have had you your they their them he she his her we our one two three four than then there here " +
  "into over under about after before most more many much famous called known name named pictured photo picture " +
  "world country city first ever only also still not no yes can could would will just").split(" "));
const norm = (s) => String(s).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const words = (s) => new Set(norm(s).split(" ").filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/s$/, "")));
const shared = (a, b) => { let n = 0; for (const w of a) if (b.has(w)) n++; return n; };
const overlap = (a, b) => shared(a, b) / Math.max(1, Math.min(a.size, b.size));      // the shorter question is mostly inside the longer
const same = (a, b) => shared(a, b) / Math.max(1, Math.max(a.size, b.size));         // both say mostly the same thing

const curated = await loadCurated();
const bank = [];
for (const c of Object.keys(CATS)) {
  const { questions } = JSON.parse(await readFile(join(HERE, "..", "data", `${c}.json`), "utf8"));
  bank.push(...questions.filter((q) => !q.cur));
}
let isNew = (q) => !!q.cur;
if (since) {
  const old = new Set();
  for (const c of Object.keys(CATS)) {
    try {
      const list = JSON.parse(execFileSync("git", ["-C", ROOT, "show", `${since}:trivia/curated/${c}.json`], { encoding: "utf8", maxBuffer: 64e6 }));
      for (const q of list) old.add(`cur-${c}:${q.id}`);
    } catch { /* category file didn't exist then */ }
  }
  isNew = (q) => q.cur && !old.has(q.id);
}

const all = [...curated.map((q) => ({ ...q, cur: 1 })), ...bank].map((q) => ({ q, a: norm(q.a), kw: words(q.q), qn: norm(q.q) }));
// Words that turn up in lots of questions ("come", "border", "bigger") are template boilerplate, not content.
const df = new Map();
for (const x of all) for (const w of x.kw) df.set(w, (df.get(w) || 0) + 1);
for (const x of all) x.kw = new Set([...x.kw].filter((w) => df.get(w) <= 25));
const byAnswer = new Map();
for (const x of all) (byAnswer.get(x.a) || byAnswer.set(x.a, []).get(x.a)).push(x);

const found = [];
const seen = new Set();
const report = (x, y, why) => {
  const key = [x.q.id, y.q.id].sort().join("|");
  if (seen.has(key)) return;
  seen.add(key);
  found.push(`${why}\n  ${x.q.id}: ${x.q.q} → ${x.q.a}\n  ${y.q.id}: ${y.q.q} → ${y.q.a}`);
};
for (const x of all) {
  if (!isNew(x.q)) continue;
  // Same answer, mostly the same key words.
  for (const y of byAnswer.get(x.a) || []) {
    if (y === x || x.a.length < 2) continue;
    if (Math.min(x.kw.size, y.kw.size) >= 2 && overlap(x.kw, y.kw) >= 0.5) report(x, y, "same answer, similar question");
  }
  // Near-identical question text, any answer.
  for (const y of all) {
    if (y === x) continue;
    if ((x.qn === y.qn && x.q.w.length > 1) || (x.kw.size >= 4 && y.kw.size >= 4 && same(x.kw, y.kw) >= 0.8 && x.q.c === y.q.c)) report(x, y, "near-identical question");
  }
}
console.log(found.join("\n\n"));
console.log(`\n${found.length} suspicious pair(s)`);
process.exit(found.length ? 1 : 0);
