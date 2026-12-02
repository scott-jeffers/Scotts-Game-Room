// Deep balance analysis. Run: node backroom/tools/analyze.mjs [runs=600]
// Reports where runs die, score headroom per round, each Character's pick and win rates,
// hand-type use, the economy, and an estimate of real play time.
import * as L from "../logic.js";

const N = Number(process.argv[2] || 600);
const archs = ["flush", "sets", "faces", "econ"];
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + "%" : "–");

const reach = Array(10).fill(0);
const ratio = Array.from({ length: 9 }, () => []);       // best score / target, per round
const owned = {}, ownedWin = {}, offered = {};
const hands = {}, death = {};
let moneyEnd = 0, moneyPeak = 0, bought = 0, rerolls = 0, wins = 0, plays = 0, discards = 0, steps = 0, scoredHands = 0;
const finalScores = [];
for (let i = 0; i < N; i++) {
  const arch = archs[i % 4];
  const run = L.newRun({ seed: `AN${i}` });
  let guard = 0, peak = 0;
  const seen = new Set();
  while ((run.phase === "pick" || run.phase === "play" || run.phase === "shop") && guard++ < 3000) {
    if (run.phase === "shop") for (const o of run.shop.offers) if (o.kind === "char" && !seen.has(`${run.round}:${o.id}`)) { seen.add(`${run.round}:${o.id}`); offered[o.id] = (offered[o.id] || 0) + 1; }
    const before = run.phase === "play" ? run.rnd.playsUsed : 0;
    const act = L.botStep(run, arch, "hard");
    if (act.a === "buy") bought++;
    if (act.a === "discard") discards++;
    if (act.a === "play") {
      plays++;
      const res = L.scorePlay; // steps counted below from the log
      hands[act.type] = (hands[act.type] || 0) + 1;
    }
    peak = Math.max(peak, run.money);
  }
  for (const r of run.stats.rounds) {
    if (!r.failed) ratio[r.round - 1].push(r.score / r.target);
  }
  const won = run.over && run.over.won;
  const got = won ? 8 : run.over.round - 1;
  for (let r = 0; r <= got; r++) reach[r]++;
  if (!won) { const tw = run.rnd.twist ? run.rnd.twist.id : "none"; const k = `R${run.round}${tw !== "none" ? ` (${tw})` : ""}`; death[k] = (death[k] || 0) + 1; }
  if (won) { wins++; finalScores.push(run.stats.rounds.at(-1).score); }
  for (const c of run.chars) { owned[c.id] = (owned[c.id] || 0) + 1; if (won) ownedWin[c.id] = (ownedWin[c.id] || 0) + 1; }
  moneyEnd += run.money; moneyPeak += peak;
}

// Play time estimate: replay a few runs counting scoring steps (each step ~ 200 ms at 1x)
for (let i = 0; i < 60; i++) {
  const run = L.newRun({ seed: `T${i}` });
  let guard = 0;
  while ((run.phase === "pick" || run.phase === "play" || run.phase === "shop") && guard++ < 3000) {
    if (run.phase === "play") {
      const best = L.bestPlay(run);
      steps += L.scorePlay(run, best.ids, { preview: true }).steps.length;
      scoredHands++;
    }
    L.botStep(run, archs[i % 4], "hard");
  }
}

console.log(`\n== Hard bot, ${N} runs ==  win ${pct(wins, N)}`);
console.log("Cleared round:", Array.from({ length: 8 }, (_, i) => `R${i + 1} ${pct(reach[i + 1], N)}`).join("  "));
console.log("Median score/target when cleared:", ratio.slice(0, 8).map((a, i) => { a.sort((x, y) => x - y); return `R${i + 1} ${a.length ? a[a.length >> 1].toFixed(2) : "–"}`; }).join("  "));
console.log("Where runs die:", Object.entries(death).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, v]) => `${k}: ${v}`).join(", "));
const charRows = Object.keys(L.CHARACTERS).map((id) => ({ id, own: owned[id] || 0, win: ownedWin[id] || 0, off: offered[id] || 0 }))
  .map((r) => ({ ...r, wr: r.own ? r.win / r.own : 0 })).sort((a, b) => b.wr - a.wr);
const base = wins / N;
console.log(`\nCharacter win rate when held at the end (run average ${pct(wins, N)}):`);
for (const r of charRows) console.log(`  ${L.CHARACTERS[r.id].name.padEnd(17)} ${L.CHARACTERS[r.id].rarity}  held ${String(r.own).padStart(4)}  wins ${pct(r.win, r.own).padStart(6)}  lift ${(r.own ? r.wr / (base || 1) : 0).toFixed(2)}  offered ${r.off}`);
console.log("\nHands played:", Object.entries(hands).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${L.HANDS[k].name} ${pct(v, plays)}`).join(", "));
console.log(`Economy: avg money at end $${(moneyEnd / N).toFixed(1)}, avg peak $${(moneyPeak / N).toFixed(1)}, buys per run ${(bought / N).toFixed(1)}, discards per run ${(discards / N).toFixed(1)}`);
if (finalScores.length) { finalScores.sort((a, b) => a - b); console.log("Round-8 winning scores min/median/max:", finalScores[0], finalScores[finalScores.length >> 1], finalScores.at(-1)); }
const secPerHand = (steps / scoredHands) * 0.2 + 1.6; // steps + fly-in, count-up, clear
console.log(`Play time: ~${(steps / scoredHands).toFixed(1)} scoring steps per hand, ~${secPerHand.toFixed(1)}s of animation per hand at 1x`);
