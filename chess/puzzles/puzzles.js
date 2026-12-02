// Chess Puzzles — solo, no Firebase. Modes: Train (adapts to your rating, or pick a level), Daily, Rush.
// Puzzles come from the Lichess puzzle database (CC0, database.lichess.org), curated into data/<level>.json:
//   [id, fen, "uci moves", rating, "themes"]. The first move is the opponent's; you play the next one.
import { sfx, toast, confetti, buzz, modal, isMuted, setMuted } from "../../shared/fx.js";
import { parseFEN, play, fromUCI, toUCI, legalMoves, inCheck, sqIndex } from "../engine.js";
import { boardHTML, pickPromotion, G } from "../board.js";

const app = document.getElementById("app");
export const LEVELS = [
  { id: "beginner", label: "Beginner", emoji: "🌱", lo: 400, hi: 1000 },
  { id: "easy", label: "Easy", emoji: "🙂", lo: 1000, hi: 1400 },
  { id: "medium", label: "Medium", emoji: "🤔", lo: 1400, hi: 1800 },
  { id: "hard", label: "Hard", emoji: "🔥", lo: 1800, hi: 2200 },
  { id: "expert", label: "Expert", emoji: "🧠", lo: 2200, hi: 3200 },
];
const KEY = { stats: "chess:puzzles", daily: "chess:daily", rush: "chess:rush-best", seen: "chess:seen" };
const RUSH_MS = 180000;

const RULES = `<h2>🧩 Chess Puzzles</h2>
<p class="muted">Find the best move. Every puzzle has one winning idea.</p>
<ul>
  <li>The board turns so <b>your side is at the bottom</b>. The other side moves first — watch it, then find your reply.</li>
  <li>Some puzzles take a few moves. Keep going until it says <b>Solved!</b> Any checkmate counts.</li>
  <li>💡 <b>Hint</b> lights up the piece to move. Tap again to see where it goes.</li>
  <li>🧩 <b>Train</b> picks puzzles near your puzzle rating. Solve one on the first try and your rating goes up.</li>
  <li>📅 <b>Daily</b>: one puzzle a day, the same for everyone. Keep your streak going.</li>
  <li>⚡ <b>Rush</b>: solve as many as you can in 3 minutes. They get harder as you go, and 3 misses ends it.</li>
</ul>
<p class="muted small">Puzzles are from the free <a href="https://database.lichess.org/#puzzles" target="_blank" rel="noopener">Lichess puzzle database</a>.</p>`;

const loadJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const saveJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const cache = {};
async function loadLevel(id) {
  if (!cache[id]) cache[id] = fetch(new URL(`./data/${id}.json`, import.meta.url)).then((r) => r.json());
  return cache[id];
}
const levelFor = (rating) => LEVELS.find((l) => rating < l.hi) || LEVELS[LEVELS.length - 1];

export function getStats() {
  return { rating: 800, solved: 0, tried: 0, streak: 0, best: 0, ...loadJSON(KEY.stats, {}) };
}
export function dailyStats() {
  const d = loadJSON(KEY.daily, { history: {} });
  d.history = d.history || {};
  let streak = 0;
  const day = new Date();
  if (!d.history[localDate(day)]) day.setDate(day.getDate() - 1); // today not played yet: streak still alive
  while (d.history[localDate(day)] === "solved") { streak++; day.setDate(day.getDate() - 1); }
  return { ...d, streak, today: d.history[localDate()] || null };
}
export const rushBest = () => loadJSON(KEY.rush, 0);

const THEME = {
  mateIn1: "Mate in 1", mateIn2: "Mate in 2", mateIn3: "Mate in 3", mateIn4: "Mate in 4", fork: "Fork", pin: "Pin", skewer: "Skewer",
  discoveredAttack: "Discovered attack", doubleCheck: "Double check", sacrifice: "Sacrifice", hangingPiece: "Free piece",
  trappedPiece: "Trapped piece", backRankMate: "Back-rank mate", smotheredMate: "Smothered mate", promotion: "Promotion",
  underPromotion: "Under-promotion", enPassant: "En passant", castling: "Castling", deflection: "Deflection", attraction: "Attraction",
  clearance: "Clearance", interference: "Interference", xRayAttack: "X-ray", zugzwang: "Zugzwang", quietMove: "Quiet move",
  defensiveMove: "Defense", intermezzo: "In-between move", capturingDefender: "Remove the defender", exposedKing: "Exposed king",
  kingsideAttack: "Kingside attack", queensideAttack: "Queenside attack", anastasiaMate: "Anastasia's mate", arabianMate: "Arabian mate",
  bodenMate: "Boden's mate", doubleBishopMate: "Two-bishop mate", dovetailMate: "Dovetail mate", hookMate: "Hook mate",
  endgame: "Endgame", middlegame: "Middlegame", opening: "Opening",
};
const SKIP = new Set(["advantage", "crushing", "equality", "mate", "short", "long", "oneMove", "veryLong", "rookEndgame", "pawnEndgame", "queenEndgame", "bishopEndgame", "knightEndgame"]);
const themes = (t) => t.split(" ").filter((x) => x && !SKIP.has(x)).map((x) => THEME[x] || x).slice(0, 3);

function header(title) {
  return `<header class="topbar">
    <a class="home" href="../" aria-label="Back to Chess">‹ <span>Chess</span></a>
    <div class="title">${title}</div>
    <div class="extra">
      <button class="icon" data-help aria-label="How to play">?</button>
      <button class="icon" data-mute aria-label="Sound">${isMuted() ? "🔇" : "🔊"}</button>
    </div>
  </header>`;
}
app.addEventListener("click", (e) => {
  if (e.target.closest("[data-help]")) modal(RULES);
  const m = e.target.closest("[data-mute]");
  if (m) { setMuted(!isMuted()); m.textContent = isMuted() ? "🔇" : "🔊"; }
});

// ===================================================================== picking puzzles
const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
const toPuzzle = ([id, fen, moves, rating, th], level) => ({ id, fen, moves: moves.split(" "), rating, themes: th || "", level });

async function pickNear(rating, levelId = null) {
  const lv = levelId ? LEVELS.find((l) => l.id === levelId) : levelFor(rating);
  const list = await loadLevel(lv.id);
  const seen = new Set(loadJSON(KEY.seen, []));
  let pool = list.filter((p) => !seen.has(p[0]));
  if (pool.length < 20) { // seen nearly everything at this level: start over
    saveJSON(KEY.seen, [...seen].filter((id) => !list.some((p) => p[0] === id)));
    pool = list;
  }
  if (!levelId) { // adaptive: prefer puzzles within ±150 of your rating
    const near = pool.filter((p) => Math.abs(p[3] - rating) <= 150);
    if (near.length >= 10) pool = near;
  }
  return toPuzzle(pool[Math.floor(Math.random() * pool.length)], lv.id);
}
function markSeen(id) {
  const seen = loadJSON(KEY.seen, []);
  seen.push(id);
  saveJSON(KEY.seen, seen.slice(-3000));
}
export async function dailyPuzzle(date = localDate()) {
  const list = await loadLevel("medium");
  return toPuzzle(list[hash("daily:" + date) % list.length], "medium");
}

// ===================================================================== screens
let session = null; // current mode controller

async function startTrain(levelId) {
  if (levelId && !LEVELS.some((l) => l.id === levelId)) levelId = null;
  session = {
    mode: "train", levelId,
    title: levelId ? `${LEVELS.find((l) => l.id === levelId).emoji} ${LEVELS.find((l) => l.id === levelId).label} puzzles` : "🧩 Puzzles",
    async next() { load(await pickNear(getStats().rating, levelId)); },
    done(p, clean) {
      const st = getStats();
      const exp = 1 / (1 + 10 ** ((p.rating - st.rating) / 400));
      const k = st.tried < 20 ? 60 : 24; // settle faster at the start
      const delta = Math.round(k * ((clean ? 1 : 0) - exp));
      st.rating = Math.max(400, st.rating + delta);
      st.tried++;
      if (clean) { st.solved++; st.streak++; st.best = Math.max(st.best, st.streak); } else st.streak = 0;
      saveJSON(KEY.stats, st);
      markSeen(p.id);
      return { delta, st };
    },
  };
  await session.next();
}

async function startDaily() {
  const p = await dailyPuzzle();
  const d = dailyStats();
  session = {
    mode: "daily", title: "📅 Daily puzzle", already: d.today,
    done(_, clean) {
      const dd = loadJSON(KEY.daily, { history: {} });
      dd.history = dd.history || {};
      if (!dd.history[localDate()]) dd.history[localDate()] = clean ? "solved" : "failed";
      saveJSON(KEY.daily, dd);
      return { st: dailyStats() };
    },
  };
  load(p);
}

function showRushIntro() {
  document.body.classList.remove("in-game");
  app.innerHTML = `${header("⚡ Puzzle Rush")}
    <main class="card ch-intro">
      <div class="ch-big">⚡</div>
      <h1>Puzzle Rush</h1>
      <p class="muted">Solve as many puzzles as you can in <b>3 minutes</b>. They start easy and get harder. <b>3 misses</b> and you're out.</p>
      <p>Your best: <b>${rushBest()}</b></p>
      <button class="primary big" id="go">Start</button>
    </main>`;
  app.querySelector("#go").onclick = startRush;
}

async function startRush() {
  const R = { score: 0, strikes: 0, n: 0, end: Date.now() + RUSH_MS, timer: null, marks: [] };
  const rushLevel = (n) => LEVELS[Math.min(4, Math.floor(n / 5))].id;
  session = {
    mode: "rush", title: "⚡ Rush", rush: R,
    async next() {
      if (R.strikes >= 3 || Date.now() >= R.end) return rushOver();
      const lv = await loadLevel(rushLevel(R.n));
      const p = lv[Math.floor(Math.random() * lv.length)];
      R.n++;
      load(toPuzzle(p, rushLevel(R.n - 1)));
    },
    done(_, clean) {
      if (clean) R.score++; else R.strikes++;
      R.marks.push(clean);
      return {};
    },
  };
  R.timer = setInterval(() => {
    const t = app.querySelector(".ch-rushclock");
    const left = Math.max(0, R.end - Date.now());
    if (t) { t.textContent = `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, "0")}`; t.classList.toggle("low", left < 20000); }
    if (left <= 0) { clearInterval(R.timer); rushOver(); }
  }, 250);
  await session.next();
}

function rushOver() {
  const R = session.rush;
  if (R.over) return;
  R.over = true;
  clearInterval(R.timer);
  cancel();
  const best = rushBest();
  const record = R.score > best;
  if (record) saveJSON(KEY.rush, R.score);
  document.body.classList.remove("in-game");
  if (record && R.score) { confetti(220); sfx.win(); } else sfx.big();
  app.innerHTML = `${header("⚡ Puzzle Rush")}
    <main class="card ch-intro">
      <div class="ch-big">${R.strikes >= 3 ? "💥" : "⏱️"}</div>
      <h1>${R.score} solved</h1>
      <p class="muted">${R.strikes >= 3 ? "Three misses — out!" : "Time's up!"}</p>
      <div class="ch-marks">${R.marks.map((m) => (m ? "✅" : "❌")).join("")}</div>
      <p>${record ? "🏆 <b>New best!</b>" : `Best: <b>${Math.max(best, R.score)}</b>`}</p>
      <button class="primary big" id="go">Play again</button>
      <a class="ch-link" href="../">Back to Chess</a>
    </main>`;
  app.querySelector("#go").onclick = startRush;
}

// ===================================================================== the puzzle board
let P = null; // { puzzle, pos, idx, me, sel, state, clean, hint, last, slide, bad, good, msg, result }
let timers = [];
const later = (fn, ms) => { const t = setTimeout(fn, ms); timers.push(t); return t; };
function cancel() { timers.forEach(clearTimeout); timers = []; }

function load(puzzle) {
  cancel();
  const pos = parseFEN(puzzle.fen);
  P = {
    puzzle, pos, start: pos, idx: 0, me: 1 - pos.turn, sel: -1, state: "intro", clean: true, hint: 0,
    last: null, slide: false, bad: -1, good: -1, msg: "", result: null,
  };
  render();
  later(() => opponent(), 700);
}

function apply(uci, animate = true) {
  const m = fromUCI(P.pos, uci);
  const r = play(P.pos, m);
  P.last = { from: m.from, to: m.to, cap: r.info.cap, capSq: r.info.capSq, rook: r.info.rook, promo: r.info.promo };
  P.slide = animate;
  P.pos = r.pos;
  P.idx++;
  if (r.info.cap) sfx.score(); else sfx.card();
  if (r.info.check) buzz(15);
  return r;
}

function opponent() {
  apply(P.puzzle.moves[P.idx]);
  P.state = "play"; P.hint = 0;
  P.msg = P.idx === 1 ? `Your turn — find the best move for ${P.me === 0 ? "White" : "Black"}` : "Good — keep going!";
  render();
}

function tryMove(m) {
  const want = P.puzzle.moves[P.idx];
  const r = play(P.pos, m);
  const right = toUCI(m) === want || (r.info.mate && P.idx === P.puzzle.moves.length - 1);
  if (!right) {
    P.clean = false;
    P.bad = m.to; P.sel = -1;
    sfx.zero(); buzz([20, 40, 20]);
    if (session.mode === "rush") {
      P.state = "done";
      P.msg = "❌ Not that one";
      finish(false);
      later(() => session.next(), 1100);
      return render();
    }
    P.state = "wrong";
    P.msg = `❌ ${esc(r.info.san)} isn't it`;
    render();
    later(() => { if (P.state === "wrong") { P.bad = -1; P.state = "play"; P.msg = "Try again — or ask for a hint"; render(); } }, 1100);
    return;
  }
  P.sel = -1; P.bad = -1;
  apply(toUCI(m));
  P.good = m.to;
  if (P.idx >= P.puzzle.moves.length) {
    P.state = "done";
    P.msg = r.info.mate ? "♚ Checkmate! Solved!" : "✅ Solved!";
    sfx.win(); buzz([20, 30, 40]);
    if (P.clean) confetti(session.mode === "rush" ? 40 : 120);
    finish(P.clean);
    if (session.mode === "rush") later(() => session.next(), 700);
    return render();
  }
  P.state = "wait";
  P.msg = "✅ Right!";
  render();
  later(() => { P.good = -1; opponent(); }, 650);
}

function finish(clean) {
  if (P.result) return;
  P.result = session.done(P.puzzle, clean) || {};
  if (session.mode === "train" && P.result.delta !== undefined) {
    const d = P.result.delta;
    later(() => toast(`${d >= 0 ? "📈 +" : "📉 "}${d} · rating ${P.result.st.rating}`, d >= 0 ? "gold" : "pink"), 300);
  }
  if (session.mode === "daily" && clean && !session.already) later(() => toast(`🔥 ${P.result.st.streak}-day streak!`, "gold"), 400);
}

function showSolution() {
  if (P.state === "done") return;
  P.clean = false;
  finish(false);
  P.state = "solution"; P.sel = -1; P.bad = -1;
  P.msg = "Here's the solution…";
  render();
  const step = () => {
    if (P.idx >= P.puzzle.moves.length) { P.state = "done"; P.msg = "That's the solution 👀"; return render(); }
    apply(P.puzzle.moves[P.idx]); render();
    later(step, 900);
  };
  later(step, 400);
}

function retry() {
  cancel();
  const keep = P.result;
  load(P.puzzle);
  P.result = keep; P.clean = false;
}

function render() {
  document.body.classList.add("in-game");
  const pz = P.puzzle;
  const myTurn = P.state === "play";
  const legal = myTurn ? legalMoves(P.pos) : [];
  const movable = new Set(legal.map((m) => m.from));
  if (P.sel >= 0 && !movable.has(P.sel)) P.sel = -1;
  const targets = new Map();
  if (P.sel >= 0) for (const m of legal) if (m.from === P.sel && !targets.has(m.to)) targets.set(m.to, m);
  const want = P.puzzle.moves[P.idx];
  const hint = new Set();
  if (myTurn && P.hint >= 1 && want) hint.add(sqIndex(want.slice(0, 2)));
  const hintTo = myTurn && P.hint >= 2 && want ? sqIndex(want.slice(2, 4)) : -1;
  const kingSq = P.pos.board.indexOf(P.pos.turn === 0 ? "K" : "k");
  const check = inCheck(P.pos) ? kingSq : -1;

  const board = boardHTML({
    board: P.pos.board, flip: P.me === 1, last: P.last, slide: P.slide, sel: P.sel, targets,
    movable: myTurn && P.sel < 0 && !P.hint ? movable : null, hint, check,
    bad: P.bad, good: hintTo >= 0 ? hintTo : P.good,
  });
  P.slide = false;

  const S = session;
  const done = P.state === "done";
  const th = themes(pz.themes);
  let top = "";
  if (S.mode === "train") {
    const st = getStats();
    top = `<div class="ch-pbar"><span>⭐ <b>${st.rating}</b><small>your rating</small></span><span>🧩 <b>${pz.rating}</b><small>${LEVELS.find((l) => l.id === pz.level).label}</small></span><span>🔥 <b>${st.streak}</b><small>streak</small></span></div>`;
  } else if (S.mode === "daily") {
    const d = dailyStats();
    top = `<div class="ch-pbar"><span>📅 <b>${new Date().toLocaleDateString(undefined, { month: "short", day: "numeric" })}</b><small>today</small></span><span>🧩 <b>${pz.rating}</b><small>rating</small></span><span>🔥 <b>${d.streak}</b><small>day streak</small></span></div>`;
  } else {
    const R = S.rush;
    top = `<div class="ch-pbar rush"><span>✅ <b>${R.score}</b><small>solved</small></span><span class="ch-rushclock">3:00</span><span class="strikes">${[0, 1, 2].map((k) => (k < R.strikes ? "❌" : "⚪")).join("")}</span></div>`;
  }

  const toMove = `<span class="ch-tomove ${P.me ? "b" : "w"}">${G("k")}</span>`;
  const buttons = [];
  if (S.mode !== "rush") {
    if (!done && P.state !== "solution") {
      buttons.push(`<button class="ghost small" data-a="hint" ${myTurn ? "" : "disabled"}>${P.hint === 0 ? "💡 Hint" : P.hint === 1 ? "💡 Show move" : "💡 Hint"}</button>`);
      buttons.push(`<button class="ghost small" data-a="solve">👀 Solution</button>`);
    } else if (done) {
      if (!P.clean || S.mode === "daily") buttons.push(`<button class="ghost small" data-a="retry">↩️ Retry</button>`);
      buttons.push(`<a class="ghost small btnlink" href="https://lichess.org/training/${encodeURIComponent(pz.id)}" target="_blank" rel="noopener">Lichess ↗</a>`);
      if (S.mode === "train") buttons.push(`<button class="primary" data-a="next">Next puzzle ›</button>`);
      else buttons.push(`<a class="primary btnlink" href="./">More puzzles ›</a>`);
    }
  }
  const sub = done && th.length ? `Theme: ${th.map(esc).join(" · ")}`
    : S.mode === "daily" && session.already ? `You already ${session.already === "solved" ? "solved" : "tried"} today's — replay for fun`
    : `${P.me === 0 ? "White" : "Black"} to play`;

  app.innerHTML = `${header(S.title)}
    <main id="game">
      <div class="screen dch ch chp">
        ${top}
        <div class="dch-wrap">
          <div class="dch-board ${myTurn ? "live" : ""} ${P.state === "wrong" ? "shake" : ""}">${board}</div>
        </div>
        <div class="statusbar ${done && P.clean ? "win" : ""}">${toMove} ${P.msg}<span class="sub">${sub}</span></div>
        <div class="dk-actions">${buttons.join("")}</div>
      </div>
    </main>`;

  const boardEl = app.querySelector(".dch-board");
  boardEl.addEventListener("pointerdown", async (e) => {
    const sq = e.target.closest(".sq");
    if (!sq || e.button !== 0 || P.state !== "play") return;
    e.preventDefault();
    const i = +sq.dataset.i;
    if (P.sel >= 0 && targets.has(i)) {
      let m = targets.get(i);
      if (m.promo) {
        const pr = await pickPromotion(boardEl, P.me);
        if (!pr) return;
        m = legal.find((x) => x.from === m.from && x.to === m.to && x.promo === pr);
      }
      return tryMove(m);
    }
    if (movable.has(i)) { P.sel = P.sel === i ? -1 : i; sfx.tap(); buzz(6); return render(); }
    if (P.sel >= 0) { P.sel = -1; render(); }
  });
  app.querySelectorAll("[data-a]").forEach((b) => b.addEventListener("click", () => {
    const a = b.dataset.a;
    if (a === "hint") {
      if (P.hint < 2) { P.hint++; P.clean = false; sfx.tap(); }
      if (P.hint === 2) P.sel = sqIndex(want.slice(0, 2));
      render();
    }
    if (a === "solve") showSolution();
    if (a === "retry") retry();
    if (a === "next") session.next();
  }));
  if (S.mode === "rush") {
    const R = S.rush, left = Math.max(0, R.end - Date.now()), t = app.querySelector(".ch-rushclock");
    t.textContent = `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, "0")}`;
  }

}

// ===================================================================== start
const params = new URLSearchParams(location.search);
const mode = params.get("mode") || "train";
if (mode === "daily") startDaily();
else if (mode === "rush") showRushIntro();
else startTrain(params.get("level"));
