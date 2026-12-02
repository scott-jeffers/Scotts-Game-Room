// Balance simulator. Run: node backroom/tools/sim.mjs [runs=1000]
import { simulate, CHARACTERS, STANDARD_TARGETS } from "../logic.js";

const N = Number(process.argv[2] || 1000);
const archs = ["flush", "sets", "faces", "econ"];
for (const level of (process.argv[3] || "medium,hard").split(",")) {
  const reach = Array(9).fill(0);
  const wins = {}, byArch = {}, charWins = {};
  const finalScores = [];
  for (let i = 0; i < N; i++) {
    const arch = archs[i % 4];
    const run = simulate(`SIM${i}`, arch, level);
    const got = run.over.won ? 8 : run.over.round - 1;
    for (let r = 0; r <= got; r++) reach[r]++;
    byArch[arch] = byArch[arch] || { n: 0, w: 0 };
    byArch[arch].n++;
    if (run.over.won) {
      byArch[arch].w++;
      finalScores.push(run.stats.rounds.at(-1).score);
      for (const c of run.chars) charWins[c.id] = (charWins[c.id] || 0) + 1;
    }
  }
  const pct = (x) => `${((100 * x) / N).toFixed(1)}%`;
  console.log(`\n== ${level} bot, ${N} runs ==`);
  console.log("cleared round:", STANDARD_TARGETS.map((t, i) => `R${i + 1} ${pct(reach[i + 1])}`).join("  "));
  console.log("by archetype:", Object.entries(byArch).map(([a, v]) => `${a} ${((100 * v.w) / v.n).toFixed(1)}%`).join("  "));
  const totalWins = reach[8] || 1;
  const top = Object.entries(charWins).sort((a, b) => b[1] - a[1]).slice(0, 6)
    .map(([id, n]) => `${CHARACTERS[id].name} ${((100 * n) / totalWins).toFixed(0)}%`);
  console.log("in winning builds:", top.join(", "));
  finalScores.sort((a, b) => a - b);
  if (finalScores.length) console.log("round-8 scores (min/median/max):", finalScores[0], finalScores[finalScores.length >> 1], finalScores.at(-1));
}
