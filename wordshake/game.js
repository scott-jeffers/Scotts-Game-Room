import { startRoom, esc } from "../shared/room.js";
import { sfx, toast, confetti, buzz, isMuted } from "../shared/fx.js";
import { db, ref, onValue } from "../shared/firebase.js";
import * as L from "./logic.js";

const RULES = `<h2>🔠 How to play Word Shake</h2>
<ul>
  <li>Everyone gets the same shaken-up letter grid. Find as many words as you can before the clock runs out.</li>
  <li><b>Swipe</b> across touching letters — sideways, up/down or diagonal. Each tile once per word. On a keyboard you can just <b>type</b> and press Enter.</li>
  <li>Tiles turn <b style="color:#4fe39a">green</b> while you're on a real word you haven't found yet.</li>
  <li>Words need <b>3+ letters</b> (4+ on the big 5×5 board). <b>Qu</b> is one tile.</li>
  <li><b>Scoring:</b> 3–4 letters 1 · 5 letters 2 · 6 letters 3 · 7 letters 5 · 8+ letters 11.</li>
  <li><b>Classic rule:</b> if two or more players find the same word, it's crossed out and nobody scores it. Hunt for the words others miss!</li>
  <li>Scores add up across rounds. Tap any word on the results screen to see where it was hiding.</li>
</ul>`;

// ---------- server clock (so every phone agrees on the timer) ----------
let offset = 0;
onValue(ref(db, ".info/serverTimeOffset"), (s) => { offset = s.val() || 0; });
const now = () => Date.now() + offset;

// ---------- dictionary ----------
const D = { all: null, common: null, hidden: null, pre: null };
const dict = { has: (w) => !!D.all && D.all.has(w), hasPrefix: (p) => !!D.pre && (D.pre.has(p) || D.all.has(p)) };
const info = { common: (w) => D.common.has(w), hidden: (w) => D.hidden.has(w) };
const dictReady = fetch("words.txt").then((r) => r.text()).then((txt) => {
  const all = new Set(), common = new Set(), hidden = new Set();
  for (const line of txt.split("\n")) {
    if (!line || line[0] === "#") continue;
    const c = line[0];
    if (c === "+") { const w = line.slice(1); all.add(w); common.add(w); }
    else if (c === "-") { const w = line.slice(1); all.add(w); hidden.add(w); }
    else all.add(line);
  }
  const pre = new Set();
  for (const w of all) for (let i = 1; i < w.length; i++) pre.add(w.slice(0, i));
  Object.assign(D, { all, common, hidden, pre });
}).catch((e) => console.error("word list failed to load", e));

function goodBoard(size) {
  if (!D.pre) return L.rollBoard(size);
  const want = size === 5 ? 110 : 55;
  let best = null, bestN = -1;
  for (let i = 0; i < 40; i++) {
    const b = L.rollBoard(size), n = L.solve(b, size, dict).size;
    if (n >= want) return b;
    if (n > bestN) { best = b; bestN = n; }
  }
  return best;
}
let solvedKey = "", solvedWords = null;
function allWords(s) {
  const k = s.round + ":" + s.board.join("");
  if (k !== solvedKey && D.pre) { solvedKey = k; solvedWords = L.solve(s.board, s.size, dict); }
  return k === solvedKey ? solvedWords : null;
}
const plans = new Map();
function planFor(s, uid) {
  const k = s.round + ":" + s.board.join("") + ":" + uid;
  if (!plans.has(k)) { const w = allWords(s); if (!w) return null; plans.set(k, L.botPlan(s, uid, s.bots[uid], w, info)); }
  return plans.get(k);
}

// ---------- sound: a tiny synth of our own (respects the shared mute button) ----------
let AC = null;
function ac() {
  if (isMuted()) return null;
  try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); if (AC.state === "suspended") AC.resume(); return AC; } catch { return null; }
}
addEventListener("pointerdown", () => { if (!isMuted()) ac(); }, { once: true, capture: true });
function tone(f, d = 0.1, type = "triangle", vol = 0.12, delay = 0) {
  const a = ac(); if (!a) return;
  const t = a.currentTime + delay, o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + d + 0.02);
}
const PENTA = [0, 2, 4, 7, 9];
const note = (i) => 330 * 2 ** ((12 * Math.floor(i / 5) + PENTA[i % 5]) / 12);
const snd = {
  trace: (n) => tone(note(n), 0.09, "triangle", 0.09),
  back: () => tone(220, 0.06, "sine", 0.06),
  good: (pts) => { const k = Math.min(6, 2 + Math.ceil(pts / 2)); for (let i = 0; i < k; i++) tone(note(5 + i * 2), 0.14, "triangle", 0.1, i * 0.055); },
  dup: () => { tone(392, 0.1, "sine", 0.09); tone(370, 0.16, "sine", 0.09, 0.09); },
  bad: () => tone(130, 0.2, "sawtooth", 0.05),
  tick: (hi) => tone(hi ? 1500 : 1100, 0.035, "square", 0.035),
  count: () => tone(587, 0.12, "triangle", 0.12),
  go: () => { tone(880, 0.12, "triangle", 0.14); tone(1175, 0.25, "triangle", 0.14, 0.1); },
  buzzer: () => { tone(110, 0.55, "sawtooth", 0.08); tone(116, 0.55, "square", 0.04); },
  count1: (i) => tone(600 + Math.min(i, 30) * 25, 0.03, "square", 0.025),
};

// ---------- module state ----------
let S = null;          // latest state (normalized)
let C = null;          // latest ctx
let ui = null;         // current screen's elements
let mine = new Set();  // my words this round, including ones still being saved
let trace = [];        // tile indexes being swiped
let typed = "";        // keyboard input
let tracing = false;
let lastPt = null;
let fbTimer = null;

const me = () => (C && !C.spectator && S && S.order.includes(C.uid) ? C.uid : null);
const label = (t) => (t === "qu" ? "Qu" : t.toUpperCase());
const shortName = (u) => esc((S.names[u] || "?").replace(/^🤖\s*/, ""));
const isBot = (u) => !!(S.bots && S.bots[u]);
const canPlay = () => {
  const t = now();
  return me() && S.phase === "play" && t >= S.startAt && t <= S.endAt && ui && ui.mode === "play";
};

startRoom({
  id: "wordshake",
  title: "Word Shake",
  emoji: "🔠",
  minPlayers: 1,
  maxPlayers: 6,
  rules: RULES,
  options: [
    { key: "big", label: "Big board (5×5)", help: "More letters, more words. Words need 4+ letters." },
    { key: "speed", label: "Speed round (1:30)", help: "Half the time. Frantic." },
    { key: "keepShared", label: "Shared words still score", help: "Friendlier: words several players found aren't crossed out." },
  ],
  newState: (players, options) => L.newState(players, options, now(), goodBoard(options && options.big ? 5 : 4)),
  botMove: () => undefined, // bots play in real time from the loop below
  render(el, ctx) {
    C = ctx;
    S = L.normalize(structuredClone(ctx.state));
    if (S.phase === "play") {
      if (!ui || ui.mode !== "play" || ui.round !== S.round || !el.contains(ui.root)) buildPlay(el);
      updatePlay();
    } else if (!ui || ui.mode !== "done" || ui.round !== S.round || !el.contains(ui.root)) {
      buildResults(el, !!ui && ui.mode === "play" && ui.round === S.round);
    }
    startLoop();
  },
});

// =====================================================================
// PLAY SCREEN
// =====================================================================
function buildPlay(el) {
  const n = S.size, t = now();
  const rand = L.rng(L.hash(S.board.join("") + S.round));
  mine = new Set(Object.keys((me() && S.found[me()]) || {}));
  trace = []; typed = ""; tracing = false;
  const landed = t >= S.startAt;
  el.innerHTML = `
    <div class="screen ws">
      <div class="ws-players"></div>
      <div class="ws-timer"><div class="bar"><i></i></div><span class="clock">${clock(S.duration * 1000)}</span></div>
      <div class="ws-word"><span class="txt"></span></div>
      <div class="ws-boardwrap">
        <div class="ws-board ${landed ? "" : "shaking"}" style="--n:${n}">
          ${S.board.map((tile, i) => `<div class="wt" data-i="${i}" style="--r:${((rand() - 0.5) * 7).toFixed(1)}deg;--d:${i * 28}ms">
            <span class="face">${landed ? label(tile) : ""}</span></div>`).join("")}
          <svg class="ws-line" viewBox="0 0 ${n} ${n}" preserveAspectRatio="none"><polyline points=""/></svg>
          <div class="ws-count"></div>
        </div>
      </div>
      <div class="ws-found">
        <div class="head"><b class="nw">0 words</b><span class="pts"></span></div>
        <div class="chips"></div>
      </div>
    </div>`;
  const root = el.querySelector(".ws");
  ui = {
    mode: "play", round: S.round, root, landed, timeUp: false, lastSec: null, lastCount: null, flick: 0, shakeSnd: 0,
    board: root.querySelector(".ws-board"), wrap: root.querySelector(".ws-boardwrap"),
    tiles: [...root.querySelectorAll(".wt")], line: root.querySelector(".ws-line polyline"),
    word: root.querySelector(".ws-word"), wtxt: root.querySelector(".ws-word .txt"),
    bar: root.querySelector(".ws-timer"), fill: root.querySelector(".ws-timer i"), clock: root.querySelector(".ws-timer .clock"),
    count: root.querySelector(".ws-count"), players: root.querySelector(".ws-players"),
    chips: root.querySelector(".chips"), nw: root.querySelector(".nw"), pts: root.querySelector(".pts"),
    chipSet: new Set(), counts: {},
  };
  // keep the board square and as big as the space allows
  const wrap = ui.wrap, board = ui.board;
  const fit = () => { const r = wrap.getBoundingClientRect(); board.style.setProperty("--bs", Math.floor(Math.min(r.width, r.height)) + "px"); };
  const ro = new ResizeObserver(() => { if (!root.isConnected) return ro.disconnect(); fit(); });
  ro.observe(wrap); fit();

  // existing words (e.g. after a reload), oldest first so the newest ends on top
  const f = (me() && S.found[me()]) || {};
  Object.keys(f).sort((a, b) => f[a] - f[b]).forEach((w) => addChip(w, false));
  updateFoundHead();
  idleWord();

  ui.board.addEventListener("pointerdown", onDown);
  ui.board.addEventListener("pointermove", onMove);
  ui.board.addEventListener("pointerup", onUp);
  ui.board.addEventListener("pointercancel", cancelTrace);
  ui.board.addEventListener("contextmenu", (e) => e.preventDefault());
}

function updatePlay() {
  // merge words the server knows about (e.g. saved from another tab)
  const f = (me() && S.found[me()]) || {};
  for (const w of Object.keys(f)) if (!mine.has(w)) { mine.add(w); addChip(w, false); }
  updateFoundHead();
  // player strip with live word counts
  const online = Object.fromEntries(C.players.map((p) => [p.uid, p.online || p.bot]));
  ui.players.innerHTML = S.order.map((u) => {
    const cnt = u === me() ? mine.size : Object.keys(S.found[u] || {}).length;
    const bump = ui.counts[u] != null && cnt > ui.counts[u];
    ui.counts[u] = cnt;
    return `<div class="wp ${u === C.uid ? "me" : ""} ${online[u] === false ? "offline" : ""}">
      <span class="nm">${isBot(u) ? "🤖 " : ""}${shortName(u)}</span>
      <span class="ct ${bump ? "bump" : ""}">${cnt}<small> ${cnt === 1 ? "word" : "words"}</small></span></div>`;
  }).join("");
}

function updateFoundHead() {
  const pts = [...mine].reduce((t, w) => t + L.pointsFor(w), 0);
  ui.nw.textContent = `${mine.size} ${mine.size === 1 ? "word" : "words"}`;
  ui.pts.textContent = mine.size ? `${pts} pts` : "";
}

function addChip(w, fresh) {
  if (ui.chipSet.has(w)) return;
  ui.chipSet.add(w);
  const c = document.createElement("span");
  c.className = "wchip" + (fresh ? " pop" : "") + (w.length >= 6 ? " long" : "");
  c.dataset.w = w;
  c.innerHTML = `${w.toUpperCase()}<sup>${L.pointsFor(w)}</sup>`;
  ui.chips.prepend(c);
  if (fresh) setTimeout(() => c.classList.remove("pop"), 1600);
}

function idleWord() {
  if (!ui || ui.mode !== "play") return;
  ui.word.className = "ws-word idle";
  const t = now();
  ui.wtxt.textContent = !me() ? "👀 Watching" : t < S.startAt ? "Get ready…" : t > S.endAt ? "Pencils down!"
    : mine.size ? "" : (matchMedia("(pointer: fine)").matches ? "Swipe letters — or just type" : "Swipe across letters to make words");
}

// ---------- swiping ----------
function tileAt(x, y, strict) {
  const r = ui.board.getBoundingClientRect(), n = S.size, cell = r.width / n;
  const px = x - r.left, py = y - r.top;
  const col = Math.floor(px / cell), row = Math.floor(py / cell);
  if (col < 0 || row < 0 || col >= n || row >= n) return -1;
  if (strict) { // only the middle of a tile counts, so diagonals don't clip a neighbour
    const dx = px - (col + 0.5) * cell, dy = py - (row + 0.5) * cell;
    if (Math.hypot(dx, dy) > cell * 0.4) return -1;
  }
  return row * n + col;
}
function visit(i) {
  if (i < 0 || trace[trace.length - 1] === i) return;
  if (trace.length >= 2 && trace[trace.length - 2] === i) { trace.pop(); snd.back(); drawTrace(); return; }
  if (trace.includes(i)) return;
  if (trace.length && !L.adjacent(trace[trace.length - 1], i, S.size)) return;
  trace.push(i); snd.trace(trace.length - 1); buzz(4); drawTrace();
}
function onDown(e) {
  if (!canPlay() || e.button > 0) return;
  e.preventDefault();
  try { ui.board.setPointerCapture(e.pointerId); } catch {}
  clearFeedback(); typed = "";
  tracing = true; trace = []; lastPt = { x: e.clientX, y: e.clientY };
  visit(tileAt(e.clientX, e.clientY, false));
}
function onMove(e) {
  if (!tracing) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  const cell = ui.board.getBoundingClientRect().width / S.size;
  for (const ev of (evs.length ? evs : [e])) {
    // fast swipes can jump over a tile: sample along the way
    const dx = ev.clientX - lastPt.x, dy = ev.clientY - lastPt.y;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (cell * 0.2)));
    for (let k = 1; k <= steps; k++) visit(tileAt(lastPt.x + (dx * k) / steps, lastPt.y + (dy * k) / steps, true));
    lastPt = { x: ev.clientX, y: ev.clientY };
  }
}
function onUp() {
  if (!tracing) return;
  tracing = false;
  const path = trace.slice();
  if (path.length <= 1) { cancelTrace(); return; }
  judge(path.map((i) => S.board[i]).join(""), path);
}
function cancelTrace() { tracing = false; trace = []; drawTrace(); idleWord(); }

function wordState(w) {
  if (!D.all || w.length < L.minLen(S.size)) return "";
  if (mine.has(w)) return "dup";
  return D.all.has(w) ? "good" : "";
}
function drawTrace(stateOverride) {
  const n = S.size, sel = new Set(trace);
  ui.tiles.forEach((t, i) => t.classList.toggle("sel", sel.has(i)));
  ui.line.setAttribute("points", trace.map((i) => `${(i % n) + 0.5},${Math.floor(i / n) + 0.5}`).join(" "));
  const w = trace.map((i) => S.board[i]).join("");
  const st = stateOverride ?? wordState(w);
  ui.board.dataset.st = trace.length ? st : "";
  if (trace.length) { ui.word.className = `ws-word live ${st}`; ui.wtxt.textContent = w.toUpperCase(); }
  else if (!typed) idleWord();
}

// ---------- typing (desktop) ----------
addEventListener("keydown", (e) => {
  if (!ui || ui.mode !== "play" || !canPlay() || tracing || e.metaKey || e.ctrlKey || e.altKey) return;
  if (document.querySelector(".modal")) return;
  if (/^[a-z]$/i.test(e.key)) { clearFeedback(); typed += e.key.toLowerCase(); }
  else if (e.key === "Backspace") typed = typed.slice(0, -1);
  else if (e.key === "Escape") typed = "";
  else if (e.key === "Enter") {
    if (!typed) return;
    const w = typed, p = L.findPath(S.board, S.size, w); typed = "";
    if (!p) { feedback("bad", "Not on the board", []); trace = []; drawTrace(); return; }
    judge(w, p); return;
  } else return;
  e.preventDefault();
  const p = typed ? L.findPath(S.board, S.size, typed) : [];
  trace = p || [];
  drawTrace(p ? undefined : "bad");
  if (typed) { ui.word.className = `ws-word live ${p ? wordState(typed) : "bad"}`; ui.wtxt.textContent = typed.toUpperCase(); }
  else idleWord();
});

// ---------- judging a word ----------
function judge(w, path) {
  trace = path; drawTrace();
  if (!D.all) return feedback("dup", "Loading words…", path);
  if (w.length < L.minLen(S.size)) return feedback("bad", `${L.minLen(S.size)}+ letters`, path);
  if (mine.has(w)) {
    const chip = ui.chips.querySelector(`[data-w="${w}"]`);
    if (chip) { chip.classList.remove("again"); void chip.offsetWidth; chip.classList.add("again"); }
    snd.dup(); buzz([10, 40, 10]);
    return feedback("dup", `Already found ${w.toUpperCase()}`, path);
  }
  if (!D.all.has(w)) { snd.bad(); buzz(30); return feedback("bad", `${w.toUpperCase()}?`, path); }
  // a real, new word!
  const pts = L.pointsFor(w);
  mine.add(w); addChip(w, true); updateFoundHead();
  ui.counts[C.uid] = mine.size - 1; updatePlay();
  snd.good(pts); buzz(pts >= 3 ? [15, 30, 25] : 15);
  feedback("good", `${w.toUpperCase()} +${pts}`, path);
  floater(path[path.length - 1], `+${pts}`);
  if (w.length >= 8) { toast(`${w.toUpperCase()}! 🤯`, "gold"); confetti(120); }
  else if (w.length === 7) toast("Huge word! 🔥", "gold");
  C.act((st) => L.submit(st, C.uid, w, now())).catch(console.error);
}

function feedback(kind, text, path) {
  clearTimeout(fbTimer);
  ui.word.className = `ws-word fb ${kind}`;
  ui.wtxt.textContent = text;
  ui.board.dataset.st = kind;
  ui.board.classList.add("result");
  ui.tiles.forEach((t, i) => t.classList.toggle("sel", path.includes(i)));
  fbTimer = setTimeout(() => { trace = []; ui.board.classList.remove("result"); drawTrace(); }, kind === "good" ? 420 : 650);
}
function clearFeedback() { clearTimeout(fbTimer); if (ui && ui.board) ui.board.classList.remove("result"); }

function floater(i, text) {
  const n = S.size, f = document.createElement("div");
  f.className = "ws-float";
  f.style.left = `${((i % n) + 0.5) / n * 100}%`;
  f.style.top = `${(Math.floor(i / n) + 0.2) / n * 100}%`;
  f.textContent = text;
  ui.board.appendChild(f);
  setTimeout(() => f.remove(), 900);
}

const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

// =====================================================================
// THE LOOP: countdown, timer, bots, ending the round
// =====================================================================
let loopId = null, endAsked = "", botBusy = false, lastBot = 0;
function startLoop() { if (!loopId) loopId = setInterval(tick, 100); }

function tick() {
  if (!S || !ui || !C) return;
  const t = now();
  if (S.phase === "play" && ui.mode === "play") {
    if (t < S.startAt) countdown(t);
    else if (!ui.landed) land();
    // timer
    const left = S.endAt - t, total = S.duration * 1000;
    ui.fill.style.transform = `scaleX(${Math.max(0, Math.min(1, left / total))})`;
    ui.clock.textContent = clock(Math.min(left, total));
    ui.bar.classList.toggle("warn", left <= 30000 && left > 10000);
    ui.bar.classList.toggle("panic", left <= 10000 && left > 0);
    const sec = Math.ceil(left / 1000);
    if (t >= S.startAt && left > 0 && sec <= 10 && sec !== ui.lastSec) { ui.lastSec = sec; snd.tick(sec <= 3); if (sec <= 3) buzz(8); }
    if (left <= 0 && !ui.timeUp) timeUp();
    if (t >= S.startAt && left > 0) runBots(t);
    const key = S.round + ":" + S.board.join("");
    if (t > S.endAt + L.GRACE && endAsked !== key) {
      endAsked = key;
      C.act((st) => L.endRound(st, now())).catch(console.error);
    }
  }
}

function countdown(t) {
  const left = S.startAt - t, n = Math.ceil(left / 1000);
  const txt = n > 3 ? "Shake!" : String(n);
  if (txt !== ui.lastCount) {
    ui.lastCount = txt;
    ui.count.innerHTML = `<b class="${n > 3 ? "word" : ""}">${txt}</b>`;
    ui.count.classList.add("on");
    if (n <= 3) snd.count();
  }
  if (t - ui.shakeSnd > 420 && n > 1) { ui.shakeSnd = t; sfx.roll(); }
  // letters tumble while the cubes rattle
  if (t - ui.flick > 90) {
    ui.flick = t;
    const pool = "AEIOURSTLNDCMPBGHKWYQ";
    ui.tiles.forEach((el) => { el.firstElementChild.textContent = pool[Math.floor(Math.random() * pool.length)]; });
  }
}

function land() {
  ui.landed = true;
  ui.board.classList.remove("shaking");
  ui.board.classList.add("landing");
  ui.tiles.forEach((el, i) => { el.firstElementChild.textContent = label(S.board[i]); });
  ui.count.classList.remove("on");
  ui.count.innerHTML = `<b class="go">GO!</b>`;
  snd.go(); buzz([20, 30, 20]);
  setTimeout(() => { if (ui && ui.count) ui.count.innerHTML = ""; if (ui && ui.board) ui.board.classList.remove("landing"); }, 1300);
  idleWord();
}

function timeUp() {
  ui.timeUp = true;
  cancelTrace(); typed = "";
  ui.board.classList.add("locked");
  ui.bar.classList.remove("panic");
  snd.buzzer(); buzz(250);
  toast("Time! ⏰", "pink");
  ui.word.className = "ws-word idle"; ui.wtxt.textContent = "Pencils down! Counting words…";
}

function isRunner() {
  const humans = C.players.filter((p) => !p.bot && p.online);
  const host = C.lobby && C.lobby.meta && C.lobby.meta.host;
  const r = humans.find((p) => p.uid === host) || humans[0];
  return !!r && r.uid === C.uid;
}
function runBots(t) {
  const ids = Object.keys(S.bots || {});
  if (!ids.length || botBusy || t - lastBot < 600 || !isRunner()) return;
  lastBot = t;
  const ps = Object.fromEntries(ids.map((u) => [u, planFor(S, u)]));
  if (ids.some((u) => !ps[u])) return; // word list still loading
  const due = ids.some((u) => ps[u].some((x) => S.startAt + x.at <= t && !(S.found[u] || {})[x.w]));
  if (!due) return;
  botBusy = true;
  C.act((st) => {
    L.normalize(st);
    let changed = false;
    for (const u of ids) if (L.botStep(st, u, ps[u], now())) changed = true;
    return changed ? st : undefined;
  }).catch(console.error).finally(() => { botBusy = false; });
}

// =====================================================================
// RESULTS
// =====================================================================
function buildResults(el, animate) {
  clearFeedback();
  const s = S, n = s.size;
  const res = L.results(s);
  const byUid = Object.fromEntries(res.map((r) => [r.uid, r]));
  const order = L.standings(s);
  const top = Math.max(...res.map((r) => r.score));
  const roundWinners = res.filter((r) => r.score === top && top > 0).map((r) => r.uid);
  let best = null;
  for (const r of res) for (const x of r.words) if (x.pts > 0 && (!best || x.w.length > best.length || (x.w.length === best.length && x.w < best))) best = x.w;
  const anyShared = res.some((r) => r.words.some((x) => x.shared));
  const canAct = !C.spectator && me();
  const headline = roundWinners.length
    ? `🏆 ${roundWinners.map((u) => (S.names[u] || "?").replace(/^🤖\s*/, "")).join(" & ")} win${roundWinners.length > 1 ? "" : "s"} round ${s.round}`
    : `Round ${s.round} — nobody scored!`;

  el.innerHTML = `
    <div class="screen ws ws-res ${animate ? "anim" : "shown"}">
      <div class="statusbar"><span class="headline" data-final="${esc(headline)}">${animate ? `Round ${s.round} — counting up…` : esc(headline)}</span>
        <span class="sub">${anyShared && !s.keepShared ? "Crossed-out words were found by more than one player" : "Tap any word to see it on the board"}</span></div>
      <div class="ws-res-scroll">
        <div class="ws-mini-wrap">
          <div class="ws-board mini" style="--n:${n}">
            ${s.board.map((t, i) => `<div class="wt" data-i="${i}"><span class="face">${label(t)}</span></div>`).join("")}
            <svg class="ws-line" viewBox="0 0 ${n} ${n}" preserveAspectRatio="none"><polyline pathLength="1" points=""/></svg>
          </div>
          <div class="ws-mini-word muted">Tap a word</div>
        </div>
        ${order.map((p, k) => {
          const r = byUid[p.uid];
          return `<div class="ws-pc ${p.uid === C.uid ? "me" : ""} ${roundWinners.includes(p.uid) ? "win" : ""}" style="--k:${k}">
            <div class="pc-head">
              <span class="rank">${(() => { const rk = order.filter((q) => q.total > p.total).length; return ["🥇", "🥈", "🥉"][rk] || rk + 1; })()}</span>
              <span class="pn">${isBot(p.uid) ? "🤖 " : ""}${shortName(p.uid)}${p.uid === C.uid ? " <small class='muted'>(you)</small>" : ""}</span>
              <span class="rs" data-to="${r.score}">${animate ? 0 : r.score}</span>
              <span class="tot">${s.round > 1 ? `total <b data-to="${p.total}" data-from="${p.total - r.score}">${animate ? p.total - r.score : p.total}</b>` : ""}</span>
            </div>
            <div class="chips">${r.words.length ? r.words.map((x, j) => `<button class="wchip ${x.shared ? (s.keepShared ? "both" : "shared") : ""} ${x.w === best ? "best" : ""} ${x.w.length >= 6 ? "long" : ""}" style="--j:${j}" data-w="${x.w}">${x.w === best ? "⭐ " : ""}${x.w.toUpperCase()}<sup>${L.pointsFor(x.w)}</sup></button>`).join("")
              : `<span class="muted small">No words this round</span>`}</div>
          </div>`;
        }).join("")}
        <div class="ws-pc missed"><div class="pc-head"><span class="pn">🔍 Words nobody found</span></div><div class="chips" id="missed"><span class="muted small">Searching…</span></div></div>
      </div>
      ${canAct ? `<div class="endbar"><button id="next" class="primary big">Next round ▸</button><button id="lobby" class="big">Lobby</button></div>` : ""}
    </div>`;
  const root = el.querySelector(".ws");
  ui = { mode: "done", round: s.round, root, mini: root.querySelector(".ws-board.mini"), miniWord: root.querySelector(".ws-mini-word") };
  ui.miniTiles = [...ui.mini.querySelectorAll(".wt")];
  ui.miniLine = ui.mini.querySelector("polyline");

  const fillMissed = () => {
    if (!ui || ui.mode !== "done" || ui.round !== s.round) return;
    const words = allWords(s), box = root.querySelector("#missed");
    if (!words) return;
    const found = new Set(res.flatMap((r) => r.words.map((x) => x.w)));
    const missed = [...words].filter((w) => !found.has(w) && !D.hidden.has(w))
      // everyday words first (more "aw, I should've seen that"), then the obscure ones
      .sort((a, b) => D.common.has(b) - D.common.has(a) || b.length - a.length || a.localeCompare(b)).slice(0, 14);
    box.innerHTML = missed.length ? missed.map((w) => `<button class="wchip miss ${w.length >= 6 ? "long" : ""}" data-w="${w}">${w.toUpperCase()}<sup>${L.pointsFor(w)}</sup></button>`).join("")
      + `<span class="muted small allcount">${words.size} words were hiding in this board</span>`
      : `<span class="muted small">You found everything. Wow.</span>`;
  };
  if (D.pre) fillMissed(); else dictReady.then(fillMissed);

  root.querySelector(".ws-res-scroll").addEventListener("click", (e) => {
    const c = e.target.closest(".wchip"); if (!c) return;
    root.querySelectorAll(".wchip.on").forEach((x) => x.classList.remove("on"));
    c.classList.add("on"); sfx.tap();
    showPath(c.dataset.w);
  });
  root.querySelector("#next")?.addEventListener("click", (e) => {
    e.target.disabled = true;
    const b = goodBoard(s.size);
    C.act((st) => (st.phase === "done" && st.round === s.round ? L.startRound(L.normalize(st), now(), b) : undefined))
      .catch(console.error).finally(() => { e.target.disabled = false; });
  });
  root.querySelector("#lobby")?.addEventListener("click", () => C.backToLobby());

  if (best) showPath(best, true);
  if (animate) reveal(root, roundWinners);
  else sfx.turn();
}

function showPath(w, quiet) {
  const p = L.findPath(S.board, S.size, w) || [], n = S.size;
  ui.miniTiles.forEach((t, i) => {
    const k = p.indexOf(i);
    t.classList.toggle("sel", k >= 0);
    t.style.setProperty("--d", `${Math.max(0, k) * 70}ms`);
  });
  ui.miniLine.setAttribute("points", p.map((i) => `${(i % n) + 0.5},${Math.floor(i / n) + 0.5}`).join(" "));
  ui.mini.classList.remove("draw"); void ui.mini.offsetWidth; ui.mini.classList.add("draw");
  ui.miniWord.innerHTML = `<b>${w.toUpperCase()}</b> · ${L.pointsFor(w)} pt${L.pointsFor(w) > 1 ? "s" : ""}`;
  if (!quiet) p.forEach((_, k) => setTimeout(() => snd.trace(k), k * 70));
}

function reveal(root, winners) {
  // 1) cards slide in (CSS)  2) shared words get crossed out  3) scores count up  4) winner
  const shared = [...root.querySelectorAll(".wchip.shared")];
  setTimeout(() => {
    if (shared.length) { sfx.card(); shared.forEach((c, i) => setTimeout(() => c.classList.add("cut"), i * 40)); }
  }, 1000);
  const countAt = 1000 + (shared.length ? 700 : 0);
  setTimeout(() => {
    let ticks = 0;
    root.querySelectorAll("[data-to]").forEach((el) => {
      const to = +el.dataset.to, from = +(el.dataset.from || 0), steps = Math.min(24, Math.max(1, to - from));
      for (let k = 1; k <= steps; k++) setTimeout(() => {
        el.textContent = Math.round(from + ((to - from) * k) / steps);
        if (el.classList.contains("rs") && ticks++ % 2 === 0) snd.count1(k);
      }, k * 40);
    });
  }, countAt);
  setTimeout(() => {
    root.classList.add("shown");
    const h = root.querySelector(".headline"); h.textContent = h.dataset.final; h.classList.add("pop");
    if (winners.includes(C.uid)) { confetti(200); sfx.win(); toast(winners.length > 1 ? "Tie! 🤝" : "You win the round! 🏆", "gold"); }
    else if (winners.length) { sfx.score(); }
  }, countAt + 1100);
}
