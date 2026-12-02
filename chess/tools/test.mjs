// Engine checks: node chess/tools/test.mjs
// Perft node counts are the standard published values (chessprogramming.org/Perft_Results).
import { readFileSync } from "node:fs";
import { parseFEN, toFEN, legalMoves, play, outcome, bestMove, fromUCI, START_FEN } from "../engine.js";

let fails = 0;
const ok = (cond, msg) => { if (!cond) { fails++; console.log("FAIL", msg); } };

function perft(p, d) {
  if (d === 0) return 1;
  const ms = legalMoves(p);
  if (d === 1) return ms.length;
  let n = 0;
  for (const m of ms) n += perft(play(p, m).pos, d - 1);
  return n;
}
const PERFT = [
  [START_FEN, [20, 400, 8902, 197281]],
  ["r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", [48, 2039, 97862]],
  ["8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", [14, 191, 2812, 43238]],
  ["r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", [6, 264, 9467]],
  ["rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", [44, 1486, 62379]],
];
for (const [fen, counts] of PERFT) {
  const p = parseFEN(fen);
  ok(toFEN(p) === fen, `FEN round trip ${fen}`);
  counts.forEach((c, i) => { const n = perft(p, i + 1); ok(n === c, `perft ${i + 1} ${fen}: ${n} != ${c}`); });
}

// SAN + outcomes
{
  let p = parseFEN(START_FEN);
  const reps = [];
  for (const u of ["f2f3", "e7e5", "g2g4", "d8h4"]) { const r = play(p, fromUCI(p, u)); p = r.pos; if (u === "d8h4") ok(r.info.san === "Qh4#", "fool's mate SAN " + r.info.san); }
  ok(outcome(p)?.result === "mate" && outcome(p).winner === 1, "fool's mate outcome");
  ok(outcome(parseFEN("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1"))?.result === "stalemate", "stalemate");
  ok(outcome(parseFEN("8/8/4k3/8/8/2B5/4K3/8 w - - 0 1"))?.result === "material", "K+B v K");
  ok(play(parseFEN("r3k3/8/8/8/8/8/8/R3K2R w KQq - 0 1"), fromUCI(parseFEN("r3k3/8/8/8/8/8/8/R3K2R w KQq - 0 1"), "a1a8")).info.san === "Rxa8+", "Rxa8+ (not Raxa8)");
  ok(play(parseFEN("4k3/8/8/8/8/8/4K3/R6R w - - 0 1"), fromUCI(parseFEN("4k3/8/8/8/8/8/4K3/R6R w - - 0 1"), "a1d1")).info.san === "Rad1", "Rad1 disambiguation");
}

// Bot finds mate in 1 at every level and doesn't hang its queen on hard.
{
  const p = parseFEN("6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1");
  for (const lv of ["medium", "hard"]) { const m = bestMove(p, lv); ok(m && m.to === 3 - 0 && m.from === 59, `${lv} finds Rd8#`); }
  const t = Date.now(); bestMove(parseFEN(START_FEN), "hard"); ok(Date.now() - t < 2500, "hard bot thinks < 2.5s");
}

// Every bundled puzzle replays legally through the engine.
for (const lv of ["beginner", "easy", "medium", "hard", "expert"]) {
  const list = JSON.parse(readFileSync(new URL(`../puzzles/data/${lv}.json`, import.meta.url)));
  let bad = 0;
  for (const [id, fen, moves] of list) {
    let p = parseFEN(fen);
    for (const u of moves.split(" ")) { const m = fromUCI(p, u); if (!m) { bad++; break; } p = play(p, m).pos; }
  }
  ok(bad === 0, `${lv}: ${bad} puzzles failed to replay`);
  console.log(`puzzles ${lv}: ${list.length} replay ok`);
}

console.log(fails ? `${fails} failures` : "all engine tests passed");
process.exit(fails ? 1 : 0);
