import { startRoom, esc } from "../shared/room.js";
import { sfx, toast, confetti, buzz, isMuted } from "../shared/fx.js";
import { db, ref, onValue } from "../shared/firebase.js";
import * as L from "./logic.js";

const RULES = `<h2>🔠 How to play Word Shake</h2>
<ul>
  <li>Everyone gets the same shaken-up letter grid. Find as many words as you can before the clock runs out.</li>
  <li><b>Swipe</b> across touching letters — sideways, up/down or diagonal. Each tile once per word. On a keyboard you can just <b>type</b> and press Enter.</li>
  <li>Tiles turn <b style="color:#4fe39a">green</b> while you're on a real word you haven't found yet.</li>
  <li>Words need <b>3+ letters</b> (4+ on the big 5×5 board, or with <b>No 3-letter words</b> on). <b>Qu</b> is one tile.</li>
  <li><b>Scoring:</b> 3–4 letters 1 · 5 letters 2 · 6 letters 3 · 7 letters 5 · 8+ letters 11.</li>
  <li><b>Classic rule:</b> if two or more players find the same word, it's crossed out and nobody scores it. Hunt for the words others miss!</li>
  <li>Scores add up across rounds. Tap any word on the results screen to see where it was hiding.</li>
</ul>
<h3>⚔️ Battle Royale</h3>
<ul>
  <li>One shared pool of words. The <b>first</b> player to find a word claims it — it's gone for everyone else.</li>
  <li>Every claim scores (no crossing out). Grab the long ones before anyone else does!</li>
</ul>
<h3>💀 Last Word Standing</h3>
<ul>
  <li>Take turns. On your turn, find one word nobody has played yet before your clock runs out.</li>
  <li>Can't find one? You're out. The last player still standing wins the round.</li>
  <li>The turn clock starts at 20 seconds (12 on Speed) and gets a second shorter every lap.</li>
  <li>Playing solo? See how many words you can chain before you get stuck.</li>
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

function goodBoard(size, no3) {
  if (!D.pre) return L.rollBoard(size);
  const min = L.minLen(size, no3);
  const want = size === 5 ? 110 : no3 ? 40 : 55;
  let best = null, bestN = -1;
  for (let i = 0; i < 40; i++) {
    const b = L.rollBoard(size), n = L.solve(b, size, dict, min).size;
    if (n >= want) return b;
    if (n > bestN) { best = b; bestN = n; }
  }
  return best;
}
let solvedKey = "", solvedWords = null;
function allWords(s) {
  const k = s.round + ":" + s.board.join("");
  if (k !== solvedKey && D.pre) { solvedKey = k; solvedWords = L.solve(s.board, s.size, dict, L.minLen(s.size, s.no3)); }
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
const isRoyale = () => !!S && S.mode === "royale";
const isTurns = () => !!S && S.mode === "turns";
const shared = () => isRoyale() || isTurns(); // one pool of words for the whole table
const myTurn = () => isTurns() && !!me() && S.phase === "play" && S.turn === me();
const COLORS = ["#ffc145", "#4fd1ff", "#ff7ab6", "#8be36b", "#b28bff", "#ff9f43"];
const colorOf = (u) => COLORS[Math.max(0, S.order.indexOf(u)) % COLORS.length];
const canPlay = () => {
  const t = now();
  if (!me() || S.phase !== "play" || t < S.startAt || !ui || ui.mode !== "play") return false;
  if (isTurns()) return S.turn === me() && t <= S.turnEnd && !ui.pending;
  return t <= S.endAt;
};

startRoom({
  id: "wordshake",
  title: "Word Shake",
  emoji: "🔠",
  minPlayers: 1,
  maxPlayers: 6,
  rules: RULES,
  options: [
    { key: "mode", label: "Game mode", help: "Classic: everyone hunts alone. Battle Royale: first to find a word claims it. Last Word Standing: take turns — stuck means you're out.",
      choices: [{ v: "classic", label: "🔠 Classic" }, { v: "royale", label: "⚔️ Battle Royale" }, { v: "turns", label: "💀 Last Word Standing" }] },
    { key: "big", label: "Big board (5×5)", help: "More letters, more words. Words need 4+ letters." },
    { key: "no3", label: "No 3-letter words", help: "Words need 4+ letters on the 4×4 board too. Fewer easy pickings, more hunting." },
    { key: "speed", label: "Speed round", help: "1:30 rounds instead of 3:00 (12-second turns in Last Word Standing). Frantic." },
    { key: "keepShared", label: "Shared words still score", help: "Classic mode only. Friendlier: words several players found aren't crossed out." },
  ],
  newState: (players, options) => L.newState(players, options, now(), goodBoard(options && options.big ? 5 : 4, !!(options && options.no3))),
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
    <div class="screen ws ws-${S.mode}">
      <div class="ws-players"></div>
      <div class="ws-timer"><div class="bar"><i></i></div><span class="clock">${clock((isTurns() ? S.turnSecs : S.duration) * 1000)}</span></div>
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
        <div class="head"><b class="nw">0 words</b><span class="pts"></span>${isTurns() ? `<button class="ghost small giveup" hidden>🏳️ I'm stuck</button>` : ""}</div>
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
    chipSet: new Set(), counts: {}, pending: false, turnKey: null, outN: null,
    giveup: root.querySelector(".giveup"),
  };
  // keep the board square and as big as the space allows
  const wrap = ui.wrap, board = ui.board;
  const fit = () => { const r = wrap.getBoundingClientRect(); board.style.setProperty("--bs", Math.floor(Math.min(r.width, r.height)) + "px"); };
  const ro = new ResizeObserver(() => { if (!root.isConnected) return ro.disconnect(); fit(); });
  ro.observe(wrap); fit();

  // existing words (e.g. after a reload), oldest first so the newest ends on top
  if (shared()) claimsInOrder().forEach(({ w, u }) => addChip(w, false, u));
  else { const f = (me() && S.found[me()]) || {}; Object.keys(f).sort((a, b) => f[a] - f[b]).forEach((w) => addChip(w, false)); }
  if (ui.giveup) ui.giveup.addEventListener("click", () => {
    if (!myTurn()) return;
    ui.giveup.disabled = true;
    C.act((st) => L.forfeit(L.normalize(st), C.uid, now())).catch(console.error).finally(() => { if (ui.giveup) ui.giveup.disabled = false; });
  });
  updateFoundHead();
  idleWord();

  ui.board.addEventListener("pointerdown", onDown);
  ui.board.addEventListener("pointermove", onMove);
  ui.board.addEventListener("pointerup", onUp);
  ui.board.addEventListener("pointercancel", cancelTrace);
  ui.board.addEventListener("contextmenu", (e) => e.preventDefault());
}

/** Every claimed word, oldest first: [{ w, u, at }] */
function claimsInOrder() {
  return Object.entries(S.claims || {}).map(([w, u]) => ({ w, u, at: ((S.found[u] || {})[w]) ?? 0 })).sort((a, b) => a.at - b.at);
}

function updatePlay() {
  if (isTurns()) return updateTurns();
  // merge words the server knows about (e.g. saved from another tab)
  const f = (me() && S.found[me()]) || {};
  for (const w of Object.keys(f)) if (!mine.has(w)) { mine.add(w); if (!shared()) addChip(w, false); }
  if (isRoyale()) {
    // words other players just grabbed: add them to the feed, and flash them on the board
    for (const { w, u } of claimsInOrder()) if (!ui.chipSet.has(w)) {
      addChip(w, true, u);
      if (u !== me()) { snipeFlash(w, u); tone(520, 0.06, "sine", 0.05); }
    }
  }
  updateFoundHead();
  // player strip with live word counts
  const online = Object.fromEntries(C.players.map((p) => [p.uid, p.online || p.bot]));
  ui.players.innerHTML = S.order.map((u) => {
    const ws = u === me() ? [...mine] : Object.keys(S.found[u] || {});
    const cnt = isRoyale() ? ws.reduce((t, w) => t + L.pointsFor(w), 0) : ws.length;
    const unit = isRoyale() ? (cnt === 1 ? "pt" : "pts") : (cnt === 1 ? "word" : "words");
    const bump = ui.counts[u] != null && cnt > ui.counts[u];
    ui.counts[u] = cnt;
    return `<div class="wp ${u === C.uid ? "me" : ""} ${online[u] === false ? "offline" : ""}" style="--pc:${colorOf(u)}">
      <span class="nm">${isBot(u) ? "🤖 " : ""}${shortName(u)}</span>
      <span class="ct ${bump ? "bump" : ""}">${cnt}<small> ${unit}</small></span></div>`;
  }).join("");
}

function updateFoundHead() {
  if (isTurns()) {
    const n = Object.keys(S.claims).length;
    ui.nw.textContent = `${n} ${n === 1 ? "word" : "words"} played`;
    ui.pts.textContent = mine.size ? `you: ${mine.size}` : "";
    if (ui.giveup) ui.giveup.hidden = !myTurn() || now() < S.startAt;
    return;
  }
  const pts = [...mine].reduce((t, w) => t + L.pointsFor(w), 0);
  if (isRoyale()) {
    const n = Object.keys(S.claims).length + [...mine].filter((w) => !S.claims[w]).length;
    ui.nw.textContent = `${n} ${n === 1 ? "word" : "words"} claimed`;
    ui.pts.textContent = mine.size ? `yours: ${mine.size} · ${pts} pts` : "";
    return;
  }
  ui.nw.textContent = `${mine.size} ${mine.size === 1 ? "word" : "words"}`;
  ui.pts.textContent = mine.size ? `${pts} pts` : "";
}

/** owner: set in Battle Royale / Last Word Standing, where the panel is a feed of everyone's words. */
function addChip(w, fresh, owner) {
  if (ui.chipSet.has(w)) return;
  ui.chipSet.add(w);
  const c = document.createElement("span");
  const theirs = owner && owner !== me();
  c.className = "wchip" + (fresh ? (theirs ? " pop theirs-pop" : " pop") : "") + (w.length >= 6 ? " long" : "")
    + (owner ? (theirs ? " theirs" : " mine") : "");
  c.dataset.w = w;
  if (owner) c.style.setProperty("--pc", colorOf(owner));
  const who = owner ? `<i title="${shortName(owner)}">${theirs ? shortName(owner).slice(0, 1) : "★"}</i>` : "";
  c.innerHTML = `${who}${w.toUpperCase()}${isTurns() ? "" : `<sup>${L.pointsFor(w)}</sup>`}`;
  ui.chips.prepend(c);
  if (fresh) setTimeout(() => c.classList.remove("pop", "theirs-pop"), 1600);
}
function removeChip(w) {
  ui.chipSet.delete(w);
  ui.chips.querySelector(`[data-w="${w}"]`)?.remove();
}

/** Briefly outline where another player's word was, so you see it vanish from the pool. */
function snipeFlash(w, u) {
  if (tracing || trace.length || !ui.landed) return;
  const p = L.findPath(S.board, S.size, w);
  if (!p) return;
  p.forEach((i) => { const t = ui.tiles[i]; t.style.setProperty("--pc", colorOf(u)); t.classList.remove("snipe"); void t.offsetWidth; t.classList.add("snipe"); });
  setTimeout(() => p.forEach((i) => ui.tiles[i] && ui.tiles[i].classList.remove("snipe")), 900);
}

// ---------- Last Word Standing ----------
function updateTurns() {
  for (const { w, u } of claimsInOrder()) {
    if (u === me()) mine.add(w);
    if (!ui.chipSet.has(w)) { addChip(w, ui.turnKey != null, u); if (ui.turnKey != null && u !== me()) floaterWord(w, u); }
  }
  // turn changes and knock-outs
  const key = S.round + ":" + S.turnNo;
  if (ui.outN != null && S.out.length > ui.outN) {
    const gone = S.out[S.out.length - 1];
    if (gone === me()) { snd.buzzer(); buzz(250); toast("You're out! 💀", "pink"); }
    else { sfx.lose(); toast(`${shortName(gone)} is out! 💀`, "pink"); }
  }
  ui.outN = S.out.length;
  if (key !== ui.turnKey) {
    const first = ui.turnKey == null;
    ui.turnKey = key; ui.pending = false; ui.lastSec = null;
    cancelTrace(); typed = "";
    if (myTurn() && !first && now() >= S.startAt) { snd.go(); buzz([20, 30, 20]); toast("Your turn! ✋", "gold"); }
  }
  ui.board.classList.toggle("waiting", !myTurn() && now() >= S.startAt);
  updateFoundHead();
  const online = Object.fromEntries(C.players.map((p) => [p.uid, p.online || p.bot]));
  ui.players.innerHTML = S.order.map((u) => {
    const out = !S.alive.includes(u), cnt = Object.keys(S.found[u] || {}).length;
    const bump = ui.counts[u] != null && cnt > ui.counts[u];
    ui.counts[u] = cnt;
    return `<div class="wp ${u === C.uid ? "me" : ""} ${u === S.turn ? "turn" : ""} ${out ? "out" : ""} ${online[u] === false ? "offline" : ""}" style="--pc:${colorOf(u)}">
      <span class="nm">${out ? "💀 " : isBot(u) ? "🤖 " : ""}${shortName(u)}</span>
      <span class="ct ${bump ? "bump" : ""}">${out ? "out" : cnt}<small>${out ? "" : cnt === 1 ? " word" : " words"}</small></span></div>`;
  }).join("");
  ui.players.querySelector(".turn")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  idleWord();
}
/** Show an opponent's word on the board for a moment. */
function floaterWord(w, u) {
  const p = L.findPath(S.board, S.size, w);
  if (!p) return;
  snipeFlash(w, u);
  tone(520, 0.06, "sine", 0.05);
  if (!myTurn()) { ui.word.className = "ws-word fb other"; ui.word.style.setProperty("--pc", colorOf(u)); ui.wtxt.textContent = `${shortName(u)}: ${w.toUpperCase()}`; clearTimeout(fbTimer); fbTimer = setTimeout(idleWord, 1300); }
}

function idleWord() {
  if (!ui || ui.mode !== "play") return;
  ui.word.className = "ws-word idle";
  const t = now();
  if (isTurns()) {
    const who = shortName(S.turn);
    ui.wtxt.textContent = t < S.startAt ? "Get ready…" : !S.alive.includes(me()) && me() ? `💀 You're out — ${who}'s turn`
      : myTurn() ? (ui.pending ? "…" : "Your turn! Find a new word") : `${isBot(S.turn) ? "🤖 " : ""}${who} is thinking…`;
    return;
  }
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
  if (!D.all || w.length < L.minLen(S.size, S.no3)) return "";
  if (mine.has(w)) return "dup";
  if (shared() && S.claims[w]) return "taken";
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
  if (w.length < L.minLen(S.size, S.no3)) return feedback("bad", `${L.minLen(S.size, S.no3)}+ letters`, path);
  if (shared() && S.claims[w] && S.claims[w] !== me()) {
    const chip = ui.chips.querySelector(`[data-w="${w}"]`);
    if (chip) { chip.classList.remove("again"); void chip.offsetWidth; chip.classList.add("again"); }
    snd.dup(); buzz([10, 40, 10]);
    return feedback("taken", isTurns() ? `${w.toUpperCase()} was played` : `${shortName(S.claims[w])} got ${w.toUpperCase()}`, path);
  }
  if (mine.has(w)) {
    const chip = ui.chips.querySelector(`[data-w="${w}"]`);
    if (chip) { chip.classList.remove("again"); void chip.offsetWidth; chip.classList.add("again"); }
    snd.dup(); buzz([10, 40, 10]);
    return feedback("dup", `Already found ${w.toUpperCase()}`, path);
  }
  if (!D.all.has(w)) { snd.bad(); buzz(30); return feedback("bad", `${w.toUpperCase()}?`, path); }
  if (isTurns()) return playTurn(w, path);
  // a real, new word!
  const pts = L.pointsFor(w);
  mine.add(w); addChip(w, true, isRoyale() ? me() : undefined); updateFoundHead();
  ui.counts[C.uid] = mine.size - 1; updatePlay();
  snd.good(pts); buzz(pts >= 3 ? [15, 30, 25] : 15);
  feedback("good", `${w.toUpperCase()} +${pts}`, path);
  floater(path[path.length - 1], `+${pts}`);
  if (w.length >= 8) { toast(`${w.toUpperCase()}! 🤯`, "gold"); confetti(120); }
  else if (w.length === 7) toast("Huge word! 🔥", "gold");
  C.act((st) => L.submit(st, C.uid, w, now())).then((r) => {
    if (r.committed || !isRoyale() || !ui || ui.mode !== "play") return;
    // lost the race: someone else's claim landed first
    mine.delete(w); removeChip(w);
    const by = S.claims[w] && S.claims[w] !== me() ? shortName(S.claims[w]) : "Someone";
    toast(`Sniped! ${by} got ${w.toUpperCase()} first 😤`, "pink"); snd.dup();
    updatePlay();
  }).catch(console.error);
}

function playTurn(w, path) {
  ui.pending = true;
  snd.good(L.pointsFor(w)); buzz(15);
  feedback("good", `${w.toUpperCase()} ✓`, path);
  floater(path[path.length - 1], "✓");
  C.act((st) => L.play(st, C.uid, w, now())).then((r) => {
    if (r.committed || !ui || ui.mode !== "play") return;
    ui.pending = false;
    if (myTurn()) { snd.bad(); feedback("taken", "Didn't count — try another", path); }
    else toast("Too slow! ⏰", "pink");
  }).catch((e) => { console.error(e); if (ui) ui.pending = false; });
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
  if (S.phase === "play" && ui.mode === "play" && isTurns()) return turnTick(t);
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

let timeoutAsked = "", turnBotBusy = false;
const turnPlans = new Map();
function turnTick(t) {
  if (t < S.startAt) return countdown(t);
  if (!ui.landed) { land(); updateTurns(); }
  const left = S.turnEnd - t, total = S.turnSecs * 1000;
  ui.fill.style.transform = `scaleX(${Math.max(0, Math.min(1, left / total))})`;
  ui.clock.textContent = clock(Math.min(left, total));
  ui.bar.classList.toggle("warn", left <= 8000 && left > 4000);
  ui.bar.classList.toggle("panic", left <= 4000 && left > 0);
  const sec = Math.ceil(left / 1000);
  if (left > 0 && sec <= 5 && sec !== ui.lastSec) { ui.lastSec = sec; if (myTurn()) { snd.tick(sec <= 3); if (sec <= 3) buzz(8); } }
  if (left <= 0 && myTurn() && !ui.pending && (trace.length || typed)) { cancelTrace(); typed = ""; }
  // clock ran out: anyone can knock the player out (the transaction makes it happen once)
  const key = S.round + ":" + S.turnNo;
  if (t > S.turnEnd + L.GRACE && timeoutAsked !== key) {
    timeoutAsked = key;
    C.act((st) => L.timeout(L.normalize(st), now())).catch(console.error);
  }
  // a bot's turn: the runner plays for it
  if (isBot(S.turn) && isRunner() && !turnBotBusy && D.pre) {
    const pk = key + ":" + S.board.join("");
    if (!turnPlans.has(pk)) { const w = allWords(S); if (w) turnPlans.set(pk, L.botTurn(S, S.turn, S.bots[S.turn], w, info)); }
    const mv = turnPlans.get(pk);
    if (mv && t >= S.turnStart + mv.at) {
      turnBotBusy = true; const u = S.turn;
      turnPlans.set(pk, null); // only once
      C.act((st) => L.play(L.normalize(st), u, mv.w, now())).catch(console.error).finally(() => { turnBotBusy = false; });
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
  if (isTurns()) return buildTurnResults(el, animate);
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
        <span class="sub">${isRoyale() ? "⚔️ Battle Royale — every word went to whoever grabbed it first" : anyShared && !s.keepShared ? "Crossed-out words were found by more than one player" : "Tap any word to see it on the board"}</span></div>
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
  wireResults(el, s, res, best, animate, roundWinners);
}

function wireResults(el, s, res, best, animate, roundWinners) {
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
    box.innerHTML = missed.length ? missed.map((w) => `<button class="wchip miss ${w.length >= 6 ? "long" : ""}" data-w="${w}">${w.toUpperCase()}${isTurns() ? "" : `<sup>${L.pointsFor(w)}</sup>`}</button>`).join("")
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
    const b = goodBoard(s.size, s.no3);
    C.act((st) => (st.phase === "done" && st.round === s.round ? L.startRound(L.normalize(st), now(), b) : undefined))
      .catch(console.error).finally(() => { e.target.disabled = false; });
  });
  root.querySelector("#lobby")?.addEventListener("click", () => C.backToLobby());

  if (best) showPath(best, true);
  if (animate) reveal(root, roundWinners);
  else sfx.turn();
}

function buildTurnResults(el, animate) {
  const s = S, n = s.size, solo = s.order.length === 1;
  const res = L.turnResults(s);
  const winners = s.winner ? [s.winner] : [];
  let best = null;
  for (const r of res) for (const x of r.words) if (!best || x.w.length > best.length || (x.w.length === best.length && x.w < best)) best = x.w;
  const canAct = !C.spectator && me();
  const nm = (u) => (S.names[u] || "?").replace(/^🤖\s*/, "");
  const headline = solo ? `💀 You chained ${res[0].score} word${res[0].score === 1 ? "" : "s"}${res[0].score >= (s.totals[s.order[0]] || 0) && res[0].score > 0 ? " — new best!" : ""}`
    : s.winner ? `🏆 ${nm(s.winner)} is the last word standing!` : `Round ${s.round} — nobody survived!`;
  const sub = solo ? `Best run: ${s.totals[s.order[0]] || 0} words · tap any word to see it`
    : `${Object.keys(s.claims).length} words played · tap any word to see it`;
  el.innerHTML = `
    <div class="screen ws ws-res ws-turns ${animate ? "anim" : "shown"}">
      <div class="statusbar"><span class="headline" data-final="${esc(headline)}">${animate ? `Round ${s.round} — and the survivor is…` : esc(headline)}</span>
        <span class="sub">${esc(sub)}</span></div>
      <div class="ws-res-scroll">
        <div class="ws-mini-wrap">
          <div class="ws-board mini" style="--n:${n}">
            ${s.board.map((t, i) => `<div class="wt" data-i="${i}"><span class="face">${label(t)}</span></div>`).join("")}
            <svg class="ws-line" viewBox="0 0 ${n} ${n}" preserveAspectRatio="none"><polyline pathLength="1" points=""/></svg>
          </div>
          <div class="ws-mini-word muted">Tap a word</div>
        </div>
        ${res.map((r, k) => {
          const f = s.found[r.uid] || {};
          const words = r.words.slice().sort((a, b) => f[a.w] - f[b.w]); // in the order they were played
          const place = solo ? "💀" : k === 0 && s.winner ? "🏆" : ["🥇", "🥈", "🥉"][k] || k + 1;
          return `<div class="ws-pc ${r.uid === C.uid ? "me" : ""} ${winners.includes(r.uid) ? "win" : ""}" style="--k:${k};--pc:${colorOf(r.uid)}">
            <div class="pc-head">
              <span class="rank">${place}</span>
              <span class="pn">${isBot(r.uid) ? "🤖 " : ""}${shortName(r.uid)}${r.uid === C.uid ? " <small class='muted'>(you)</small>" : ""}</span>
              <span class="rs words" data-to="${r.score}">${animate ? 0 : r.score}</span>
              <span class="tot">${solo ? `best <b>${s.totals[r.uid] || 0}</b>` : `wins <b>${s.totals[r.uid] || 0}</b>`}</span>
            </div>
            <div class="chips">${words.length ? words.map((x, j) => `<button class="wchip ${x.w === best ? "best" : ""} ${x.w.length >= 6 ? "long" : ""}" style="--j:${j}" data-w="${x.w}">${x.w === best ? "⭐ " : ""}${x.w.toUpperCase()}</button>`).join("")
              : `<span class="muted small">No words this round</span>`}</div>
          </div>`;
        }).join("")}
        <div class="ws-pc missed"><div class="pc-head"><span class="pn">🔍 Words still on the board</span></div><div class="chips" id="missed"><span class="muted small">Searching…</span></div></div>
      </div>
      ${canAct ? `<div class="endbar"><button id="next" class="primary big">Next round ▸</button><button id="lobby" class="big">Lobby</button></div>` : ""}
    </div>`;
  wireResults(el, s, res, best, animate, winners);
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
  ui.miniWord.innerHTML = isTurns() ? `<b>${w.toUpperCase()}</b>${S.claims[w] ? ` played by ${shortName(S.claims[w])}` : "never played"}`
    : `<b>${w.toUpperCase()}</b> · ${L.pointsFor(w)} pt${L.pointsFor(w) > 1 ? "s" : ""}`;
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
