// node warmer/tools/test.mjs: checks the data files and logic.js agree.
import { readFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
import { makeLoader, score, hintWord, dayNumber, clean, cosine, posOf, fmtPos, warmth, tip, sameFamily, botStory, TOP } from "../logic.js";

const base = new URL("../data/", import.meta.url);
const L = makeLoader(base.href,
  async (u) => { const b = readFileSync(new URL(u)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); },
  async (u) => JSON.parse(readFileSync(new URL(u), "utf8")));

const meta = await L.meta();
assert.equal(dayNumber(meta.start, meta.start), 0);
assert.equal(dayNumber("2026-12-07", "2027-01-06"), 30);
assert.equal(clean("  Ocean! "), "ocean");
assert.equal((await L.puzzle("d0")).word, "session", "day 1 (already played) must never change");
assert.equal(fmtPos(1234), "#1,234"); assert.equal(fmtPos(23456), "#23k");
assert.ok(sameFamily("vocal", "vocals") && sameFamily("pumping", "pump") && !sameFamily("cat", "category") && !sameFamily("tree", "water"));

let worst = 0, checked = 0, posErr = 0, posN = 0;
const exact = JSON.parse(readFileSync(new URL("./exactpos.json", import.meta.url), "utf8"));
for (const name of ["d0", "d1", "d2", "d5", `d${meta.daily - 1}`, "p0", "p3", `p${meta.practice - 1}`]) {
  const p = await L.puzzle(name);
  const tv = await L.vector(p.word);
  assert.ok(tv, `secret ${p.word} has a vector`);
  assert.equal(p.top.length, TOP);
  assert.equal(p.top[0], p.word);
  assert.equal(p.total, meta.words);
  for (let i = 0; i < TOP; i += 37) {
    const v = await L.vector(p.top[i]);
    assert.ok(v, `${p.top[i]} has a vector`);
    worst = Math.max(worst, Math.abs(cosine(v, tv) * 100 - p.sims[i])); checked++;
  }
  const s = score(p, p.word, tv, tv);
  assert.ok(s.found && s.rank === 1000 && posOf(p, s) === 0 && warmth(p, s).e === "🎯");
  assert.equal(score(p, "qwzxv", null, tv), null);
  // positions: exact in the top list, monotonic outside it, close to the true position
  assert.equal(posOf(p, score(p, p.top[37], null, tv)), 37);
  let prev = -1;
  for (const sim of [p.sims[TOP - 1] - 0.01, 15, 10, 5, 0, -10]) {
    const pos = posOf(p, { sim, rank: 0 });
    assert.ok(pos >= TOP && pos >= prev && pos < p.total, `pos ${pos} for ${sim}`); prev = pos;
  }
  for (const [w, truth] of exact[name] || []) {
    const g = score(p, w, await L.vector(w), tv);
    if (!g || g.rank) continue;
    posErr = Math.max(posErr, Math.abs(posOf(p, g) - truth) / truth); posN++;
  }
  // hints: first one lands just inside the top 1,000 and is never a form of the secret
  const far = { word: "zebra", sim: 1, rank: 0 };
  const h = hintWord(p, [far]);
  assert.ok(p.index.get(h) >= 700 && p.index.get(h) < TOP && !sameFamily(h, p.word), `hint ${h}`);
  const h2 = hintWord(p, [far, score(p, h, null, tv)]);
  assert.ok(p.index.get(h2) < p.index.get(h) && h2 !== p.word, "next hint is closer");
  assert.ok(tip(p, [far]) && tip(p, [far, far, far, far]).includes("different topic"));
  // the computer's solve
  const story = botStory(p);
  assert.ok(story.length > 0 && story.length <= 70 || name === "d0", "has a sensible solve");
  assert.ok(story.at(-1).g.found && story.at(-1).g.word === p.word, "solve ends on the secret");
  assert.equal(new Set(story.map((x) => x.g.word)).size, story.length, "no repeated guesses");
  for (const x of story) assert.ok(x.think && x.result && !/undefined|NaN|null/.test(x.think + x.result), x.think);
  console.log(name.padEnd(5), p.word.padEnd(12), `computer: ${story.length}`.padEnd(14), "hint:", h, "| nearest:", p.top.slice(1, 5).join(", "));
}
console.log(`ok: ${checked} similarities (worst error ${worst.toFixed(3)} pts), ${posN} positions (worst error ${(posErr * 100).toFixed(1)}%)`);

// a story with every kind of move reads cleanly
for (let i = 0; i < meta.daily; i++) {
  const p = await L.puzzle(`d${i}`);
  const st = botStory(p);
  const r = st.find((x) => x.kind === "r"), f = st.find((x) => x.family);
  if (r && f) { console.log(`d${i} "${p.word}":\n  ${r.think} → ${r.result}\n  ${f.think} → ${f.result}`); break; }
}
