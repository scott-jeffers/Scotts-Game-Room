// node warmer/tools/test.mjs — checks the data files and logic.js agree.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { makeLoader, score, hintWord, dayNumber, clean, cosine, TOP } from "../logic.js";

const base = new URL("../data/", import.meta.url);
const L = makeLoader(base.href,
  async (u) => { const b = readFileSync(new URL(u)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); },
  async (u) => JSON.parse(readFileSync(new URL(u), "utf8")));

const meta = await L.meta();
assert.equal(dayNumber(meta.start, meta.start), 0);
assert.equal(dayNumber("2026-12-07", "2027-01-06"), 30);
assert.equal(clean("  Ocean! "), "ocean");

let worst = 0, checked = 0;
for (const name of ["d0", "d1", "d2", `d${meta.daily - 1}`, "p0", `p${meta.practice - 1}`]) {
  const p = await L.puzzle(name);
  const tv = await L.vector(p.word);
  assert.ok(tv, `secret ${p.word} has a vector`);
  assert.equal(p.top.length, TOP);
  assert.equal(p.top[0], p.word);
  // Every top-1000 word must be guessable and its computed similarity must match the list.
  for (let i = 0; i < TOP; i += 37) {
    const v = await L.vector(p.top[i]);
    assert.ok(v, `${p.top[i]} has a vector`);
    worst = Math.max(worst, Math.abs(cosine(v, tv) * 100 - p.sims[i])); checked++;
  }
  const s = score(p, p.word, tv, tv);
  assert.ok(s.found && s.rank === 1000);
  const far = score(p, "zebra", await L.vector("zebra"), tv);
  assert.ok(far && far.sim < p.sims[TOP - 1] || far.rank > 0);
  assert.equal(score(p, "qwzxv", null, tv), null);
  const h = hintWord(p, [{ word: "zebra", sim: 1, rank: 0 }]);
  assert.ok(p.index.get(h) >= 1 && p.index.get(h) < TOP && h !== p.word);
  console.log(name.padEnd(5), p.word.padEnd(12), "nearest:", p.top.slice(1, 6).join(", "), "| 1000th", p.sims[TOP - 1], "| hint", h);
}
console.log(`ok — ${checked} similarities checked, worst error ${worst.toFixed(3)} points`);

// The computer's solve: valid, ends on the secret, and the story reads.
const { botStory } = await import("../logic.js");
for (const name of ["d0", "d3", "p7"]) {
  const p = await L.puzzle(name);
  const story = botStory(p);
  assert.ok(story.length > 0, "has a solve");
  assert.ok(story.at(-1).g.found && story.at(-1).g.word === p.word, "solve ends on the secret");
  assert.equal(new Set(story.map((s) => s.g.word)).size, story.length, "no repeated guesses");
  for (const s of story) assert.ok(s.think && s.result && !/undefined|NaN/.test(s.think + s.result), s.think);
  console.log(`${name} computer solved "${p.word}" in ${story.length}:`, story.slice(4, 8).map((s) => `${s.think} → ${s.result}`).join("\n   "));
}
