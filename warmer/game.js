// Warmer: hub (Daily + Practice), game screen, result + daily leaderboard. Firebase only for the leaderboard.
import { sfx, toast, confetti, buzz, modal, isMuted, setMuted } from "../shared/fx.js";
import { makeLoader, clean, score, warmth, posOf, fmtPos, tip, clues, isHot, dayNumber, byCloseness, botStory, TOP, HOT } from "./logic.js";

const app = document.getElementById("app");
const L = makeLoader(new URL("data/", import.meta.url).href,
  (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`Couldn't load ${u}`); return r.arrayBuffer(); }),
  (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`Couldn't load ${u}`); return r.json(); }));

const NAME_KEY = "sgr:name";
// Free clues on/off (home screen switch). On unless turned off. Hint still reveals clues either way.
const CLUES_KEY = "warmer:clues";
const cluesOn = () => { try { return localStorage.getItem(CLUES_KEY) !== "off"; } catch { return true; } };
const STATS_KEY = "warmer:stats";
const DAY_KEY = (d) => `warmer:day:${d}`;
const PRACTICE_KEY = (level) => `warmer:practice:${level}`;
const PRACTICE = { easy: { prefix: "e", count: "easy", title: "Easy practice" }, hard: { prefix: "p", count: "practice", title: "Hard practice" } };

const RULES = `<h2>How to play Warmer</h2>
<ul class="wm-rules">
  <li>Find the secret word. Every guess tells you how close its <b>meaning</b> is.</li>
  <li><b>Position</b> ranks your word among all 54,000 by closeness to the secret. <b>#1</b> is the closest word there is.</li>
  <li>Every guess is colored by how close it is, from ice blue (far) to ember red (very close). Your guesses line up closest first.</li>
  <li><b>Free clues</b> (switch them off on the Warmer home screen for a harder game) unlock as you guess, like 20 Questions, the same for everyone: what sort of thing it is after 2 guesses, what kind after 5, its length after 8, the first letter after 11, the dictionary definition after 15, then one more letter every 3 guesses.</li>
  <li><b>Far scores are noisy.</b> If everything is blue, jump to a totally different topic instead of fine-tuning.</li>
  <li><b>Any form of the word counts:</b> if the secret is <i>mouse</i>, guessing <i>mice</i> wins too (plurals, -ing, -ed, -er…). Opposites and related things often score high; similar isn't the same as synonym.</li>
  <li><b>Hint</b> reveals the next clue right away (each hint counts as 5 guesses on the leaderboard). <b>Give up</b> shows the answer.</li>
  <li><b>The Rival</b> is a computer player at about the pace of a good human. Beat it. After a game, watch <b>the Coach</b>, the computer at its best, solve the word and explain every guess.</li>
  <li><b>Daily</b> is an everyday thing, the same for everyone. <b>Practice</b> as much as you like: Easy (everyday things) or Hard (any word).</li>
</ul>
<p class="muted small">Inspired by Semantle. Closeness comes from Google's word2vec model, trained on news articles, so it reflects how words are used, and it can be odd.</p>`;

const loadJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const saveJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const localDate = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
const prettyDate = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
const f2 = (n) => Number(n).toFixed(2);

// ---------------------------------------------------------------------  heat: the visual language
// Every guess gets a temperature t from 0 (ice) to 1 (the secret), from its position on a log scale,
// anchored so the hot zone (#2,000) sits just past the middle. Color follows t.
const T_AT = [[0, 1], [1, 0.99], [10, 0.92], [100, 0.8], [500, 0.68], [2000, 0.55], [5000, 0.42], [12000, 0.28], [25000, 0.14], [60000, 0]];
function heatT(g) {
  if (g.found) return 1;
  const pos = posOf(G.p, g);
  if (pos === null) return Math.max(0, Math.min(1, g.sim / 100));
  for (let i = 1; i < T_AT.length; i++) {
    const [p1, t1] = T_AT[i], [p0, t0] = T_AT[i - 1];
    if (pos <= p1) { const a = Math.log1p(p0), b = Math.log1p(p1); return t0 + (t1 - t0) * ((Math.log1p(pos) - a) / (b - a)); }
  }
  return 0;
}
const STOPS = [[0, [76, 141, 255]], [0.28, [124, 196, 255]], [0.42, [207, 227, 242]], [0.55, [255, 214, 120]], [0.72, [255, 165, 61]], [0.86, [255, 112, 56]], [1, [255, 59, 48]]];
function heatColor(t) {
  for (let i = 1; i < STOPS.length; i++) {
    const [t1, c1] = STOPS[i], [t0, c0] = STOPS[i - 1];
    if (t <= t1) { const k = (t - t0) / (t1 - t0 || 1); return `rgb(${c0.map((v, j) => Math.round(v + (c1[j] - v) * k)).join(",")})`; }
  }
  return "rgb(255,59,48)";
}
const heatStyle = (g) => { const t = heatT(g); return `--t:${t.toFixed(3)};--h:${heatColor(t)}`; };
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "es"}`;

/** The thermometer: mercury up to the best guess, a tick at the latest. */
function gauge(guesses, latest) {
  const best = guesses.reduce((b, g) => (!b || g.sim > b.sim ? g : b), null);
  const tb = best ? heatT(best) : 0, tl = latest ? heatT(latest) : null;
  return `<div class="wm-gauge" role="img" aria-label="${best ? `Best guess ${esc(best.word)}, ${posLabel(best)}` : "No guesses yet"}">
    <span class="end cold" aria-hidden="true">❄</span>
    <div class="tube"><i class="mercury" style="width:${(tb * 100).toFixed(1)}%;--w:${Math.max(tb, 0.01).toFixed(3)};--h:${heatColor(tb)}"></i>
      <i class="zone" style="left:55%"></i>
      ${tl !== null && latest !== best ? `<i class="tick" style="left:${(tl * 100).toFixed(1)}%"></i>` : ""}</div>
    <span class="end hot" aria-hidden="true">🔥</span>
  </div>
  <p class="wm-best">${!best ? "Your best guess will show here" : best.found ? `Found: <b style="color:${heatColor(1)}">${esc(best.word)}</b>`
      : `Best: <b style="color:${heatColor(tb)}">${esc(best.word)}</b> <span>${posLabel(best)}</span> · ${warmth(G.p, best).t}`}</p>`;
}

// ‹ goes up one level: from the Warmer hub to the games list, from a game, result or replay back to
// the Warmer hub (a reload: progress is already saved, and it stops any running replay).
function header(title = "Warmer", inside = title !== "Warmer") {
  return `<header class="topbar">
    ${inside ? `<a class="home" href="./" aria-label="Back to Warmer">‹ <span>Warmer</span></a>`
      : `<a class="home" href="../" aria-label="Back to Nightly Table">‹ <span>Games</span></a>`}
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

let META = null;
const meta = async () => (META ||= await L.meta());
const dailyName = (m, date) => `d${((dayNumber(m.start, date) % m.daily) + m.daily) % m.daily}`;
const dailyNo = (m, date) => dayNumber(m.start, date) + 1;

function liveStreak(stats) {
  if (!stats.last) return 0;
  const y = localDate(new Date(Date.now() - 864e5));
  return stats.last === localDate() || stats.last === y ? stats.streak || 0 : 0;
}

// Any screen other than the game drops the cached game frame.
new MutationObserver(() => { if (!app.querySelector("#guess")) delete app.dataset.screen; }).observe(app, { childList: true });

// =====================================================================  HUB
async function showHub() {
  document.body.classList.remove("in-game");
  document.title = "Warmer · Nightly Table";
  app.innerHTML = `${header()}<main class="wm-page wm-hub"><p class="muted">Loading…</p></main>`;
  let m;
  try { m = await meta(); } catch (e) { return showError(e); }
  const today = localDate();
  const st = loadJSON(DAY_KEY(today), null);
  const stats = loadJSON(STATS_KEY, {});
  const yDate = localDate(new Date(Date.now() - 864e5));
  const yName = dayNumber(m.start, yDate) >= 0 ? dailyName(m, yDate) : null;
  const avg = stats.won ? Math.round(stats.totalGuesses / stats.won) : "–";

  const played = st && st.guesses.length;
  app.innerHTML = `${header()}
    <main class="wm-page wm-hub">
      <section class="wm-hero">
        <h1 class="wm-mark" aria-label="Warmer">${[..."warmer"].map((c, i) => `<span style="color:${heatColor(0.12 + i * 0.17)}">${c}</span>`).join("")}</h1>
        <p class="wm-day">Daily #${dailyNo(m, today)} · ${prettyDate(today)}</p>
        <p class="wm-lede">${!played ? "Today's secret word is an everyday thing. Guess by meaning and follow the heat."
          : st.done === "won" ? `Solved in <b>${plural(st.guesses.length, "guess")}</b>${st.hints ? ` with ${st.hints} hint${st.hints > 1 ? "s" : ""}` : ""}.`
          : st.done === "gave" ? `You gave up after ${plural(st.guesses.length, "guess")}.`
          : `In progress: ${plural(st.guesses.length, "guess")} so far.`}</p>
        <button class="wm-cta" id="daily">${!played ? "Play today's word" : st.done ? "See today's result" : "Keep going"}</button>
        <p class="wm-next" id="next-in"></p>
        <div class="wm-toggle">
          <span><b>Clues</b><small id="clues-sub"></small></span>
          <button type="button" role="switch" id="clues-toggle" aria-label="Clues"><i></i></button>
        </div>
      </section>
      <dl class="wm-stats">
        <div><dt>Solved</dt><dd>${stats.won || 0}</dd></div>
        <div><dt>Streak</dt><dd>${liveStreak(stats)}</dd></div>
        <div><dt>Best streak</dt><dd>${stats.bestStreak || 0}</dd></div>
        <div><dt>Average</dt><dd>${avg}</dd></div>
      </dl>
      <section class="wm-practice">
        <h2>Practice</h2>
        <div class="wm-prac">
          <button id="practice-easy" class="easy"><b>Easy</b><span>Everyday things</span></button>
          <button id="practice-hard" class="hard"><b>Hard</b><span>Any word, abstract too</span></button>
        </div>
      </section>
      <section class="wm-boardwrap">
        <h2>Today's leaderboard</h2>
        <div id="board"><p class="muted small">Loading…</p></div>
      </section>
      <p class="wm-foot"><button class="wm-link" id="rules">How to play</button><span id="yday"></span></p>
    </main>`;
  app.querySelector("#daily").onclick = () => startDaily();
  const tg = app.querySelector("#clues-toggle");
  const syncToggle = () => {
    tg.setAttribute("aria-checked", String(cluesOn()));
    app.querySelector("#clues-sub").textContent = cluesOn() ? "Free clues unlock as you guess" : "Off: only Hint reveals clues";
  };
  tg.onclick = () => { try { localStorage.setItem(CLUES_KEY, cluesOn() ? "off" : "on"); } catch {} syncToggle(); sfx.tap(); };
  syncToggle();
  app.querySelector("#practice-easy").onclick = () => startPractice("easy");
  app.querySelector("#practice-hard").onclick = () => startPractice("hard");
  app.querySelector("#rules").onclick = () => modal(RULES);
  L.puzzle(dailyName(m, today)).then((p) => p.rival.length).catch(() => 0)
    .then((rival) => renderBoard(today, app.querySelector("#board"), rival));
  tickNextIn();
  if (yName) L.puzzle(yName).then((p) => { const el = app.querySelector("#yday"); if (el) el.innerHTML = `Yesterday's word: <b>${esc(p.word)}</b>`; }).catch(() => {});
}

function tickNextIn() {
  const el = app.querySelector("#next-in");
  if (!el) return;
  const et = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" }));
  const ms = 864e5 - (et.getHours() * 3600 + et.getMinutes() * 60 + et.getSeconds()) * 1000;
  el.textContent = `New word in ${Math.floor(ms / 3600e3)}h ${Math.floor((ms % 3600e3) / 60e3)}m`;
  clearTimeout(tickNextIn.t);
  tickNextIn.t = setTimeout(tickNextIn, 30e3);
}

function showError(e) {
  console.error(e);
  app.innerHTML = `${header()}<main class="wm-page"><p class="error">${esc(e.message || e)}</p><button class="wm-cta" id="back">Back</button></main>`;
  app.querySelector("#back").onclick = showHub;
}

// =====================================================================  LEADERBOARD
let fb = null;
const firebase = () => (fb ||= import("../shared/firebase.js").then(async (m) => ({ ...m, user: await m.getUser() })));
const boardPath = (date) => `lobbies/warmer-daily/d-${date}/players`;

async function renderBoard(date, el, rival = 0) {
  if (!el) return;
  const rivalRow = rival ? [{ uid: "rival", name: "Rival (computer)", guesses: rival, hints: 0, at: 0, bot: true }] : [];
  const score = (r) => r.guesses + (r.hints || 0) * 5;
  try {
    const f = await firebase();
    const snap = await f.get(f.ref(f.db, boardPath(date)));
    const people = Object.entries(snap.val() || {}).map(([uid, v]) => ({ uid, ...v }))
      .filter((r) => typeof r.guesses === "number");
    const rows = [...people, ...rivalRow].sort((a, b) => score(a) - score(b) || a.at - b.at);
    if (!people.length) {
      el.innerHTML = `<p class="muted small">Nobody has solved it yet today. Be the first!${rival ? ` The Rival needed <b>${rival}</b>.` : ""}</p>`; return;
    }
    let place = 0;
    el.innerHTML = `<ol class="wm-board">${rows.slice(0, 16).map((r) => `
      <li class="${r.uid === f.user.uid ? "me" : ""} ${r.bot ? "bot" : ""}">
        <span class="rank">${r.bot ? "–" : ++place}</span>
        <span class="who">${esc(r.name || "Someone")}${r.noclues ? ` <small class="tag">no clues</small>` : ""}${r.hints ? ` <small>+${r.hints} hint${r.hints > 1 ? "s" : ""}</small>` : ""}</span>
        <b>${r.guesses}</b></li>`).join("")}</ol>
      <p class="muted small">Fewest guesses wins; each hint counts as 5.</p>`;
  } catch (e) {
    console.warn(e);
    el.innerHTML = `<p class="muted small">Leaderboard is offline right now.</p>`;
  }
}

async function submitScore(date, st) {
  const name = localStorage.getItem(NAME_KEY);
  if (!name || st.done !== "won") return false;
  try {
    const f = await firebase();
    await f.set(f.ref(f.db, `${boardPath(date)}/${f.user.uid}`), {
      name: name.slice(0, 20), guesses: st.guesses.length, hints: st.hints || 0, at: Date.now(),
      ...(st.freeClues === false ? { noclues: true } : {}),
    });
    return true;
  } catch (e) { console.warn(e); return false; }
}

// =====================================================================  GAME
let G = null; // { mode, date?, name, p, target, st, key }

async function load(mode, name, key, extra = {}) {
  app.innerHTML = `${header("Warmer", true)}<main class="wm-page"><p class="muted">Loading the secret word…</p></main>`;
  try {
    const p = await L.puzzle(name);
    const target = await L.vector(p.word);
    const sw = [...p.word].reverse().join("");
    let st = loadJSON(key, null);
    // Word lists can be rebuilt; a saved game only counts if it was for this same secret.
    if (!st || st.name !== name || (st.sw ? st.sw !== sw : mode === "practice")) st = { name, guesses: [], hints: 0, done: null };
    // freeClues: false until a free clue is shown. Older saves don't have it: treat those as having used clues.
    if (!st.guesses.length && !st.done) st.freeClues = false;
    st.sw = sw;
    G = { mode, name, p, target, st, key, ...extra };
    if (st.done) showResult(); else renderGame();
  } catch (e) { showError(e); }
}

async function startDaily() {
  const m = await meta().catch(showError);
  if (!m) return;
  const date = localDate();
  load("daily", dailyName(m, date), DAY_KEY(date), { date, no: dailyNo(m, date) });
}

async function startPractice(level = "easy", fresh = false) {
  const m = await meta().catch(showError);
  if (!m) return;
  const P = PRACTICE[level];
  const key = PRACTICE_KEY(level), playedKey = `warmer:played:${level}`;
  let cur = loadJSON(key, null);
  if (fresh || !cur || cur.done) {
    const all = Array.from({ length: m[P.count] || 0 }, (_, i) => `${P.prefix}${i}`);
    const played = new Set(loadJSON(playedKey, []));
    const left = all.filter((n) => !played.has(n));
    const pool = left.length ? left : all;
    cur = { name: pool[(Math.random() * pool.length) | 0], guesses: [], hints: 0, done: null };
    saveJSON(key, cur);
  }
  load("practice", cur.name, key, { level, playedKey });
}

const save = () => saveJSON(G.key, G.st);

// The game screen ("color pills"): an ordinary scrolling page like Semantle's. Above the text box sit
// two regions with FIXED heights (the latest-guess card and the clue row), so nothing above the text
// box ever changes size and the box never moves when you guess or when the phone keyboard opens.
// Everything that grows (messages, tips, your guesses as colored pills) lives below it. The page is
// built once per word and updated in place, so the text box and the keyboard stay put.
function renderGame(last = null, msg = "", note = "") {
  document.body.classList.remove("in-game");
  const { p, st } = G;
  if (app.dataset.screen !== `game:${G.name}` || !app.querySelector("#guess")) buildGame();
  const n = st.guesses.length;
  const sorted = [...st.guesses].sort(byCloseness);
  const lastG = last ? st.guesses.find((g) => g.word === last) : st.guesses[n - 1];
  const best = sorted[0];
  const h = st.hints || 0;
  const free = cluesOn();
  const c = clues(p, free ? n : 0, h);
  const t = tip(p, st.guesses, h, free);
  if (c.open > h && !st.freeClues) { st.freeClues = true; save(); }   // saw at least one free clue
  const $ = (q) => app.querySelector(q);
  app.querySelector(".wm-play").classList.toggle("no-clues", !free);
  $("#wcard").innerHTML = card(lastG);
  $("#wcard").style.cssText = lastG ? `--h:${heatColor(heatT(lastG))}` : "";
  $("#wcard").classList.toggle("cold", !!lastG && heatT(lastG) < 0.5);
  $("#wcard").classList.toggle("empty", !lastG);
  $("#wclue").innerHTML = free ? clueRow(p, n, c) : "";
  $("#wdef").innerHTML = !free && c.open ? `<b>Clues:</b> ${esc(clueSummary(p, c))}`
    : c.def ? `<b>Definition:</b> ${esc(c.def)}` : c.related ? `<b>Related word:</b> ${esc(c.related)}` : "";
  const hintBtn = $("#hint");
  hintBtn.disabled = !c.next && c.open >= c.list.length;
  hintBtn.textContent = hintBtn.disabled ? "No more clues" : "Hint";
  $("#wcount").innerHTML = !n ? "" : `${plural(n, "guess")}${best ? ` · best <b style="color:${heatColor(heatT(best))}">${esc(best.word)}</b> ${posLabel(best)}` : ""}`;
  $("#wmsg").innerHTML = msg ? `<span class="warn">${msg}</span>` : note ? md(note) : t ? md(t) : "";
  const list = $("#wlist");
  list.classList.toggle("wm-empty", !n);
  list.innerHTML = n ? sorted.map((g) => pill(g, lastG && g.word === lastG.word)).join("")
    : `<p>Start with a few very different words (an object, a feeling, an action, a place) and follow whichever is warmest. Most first guesses are ice cold. That's normal.</p>`;
  $("#guess").placeholder = n ? "Another word" : "Type any word";
}

function buildGame() {
  const title = G.mode === "daily" ? `Daily #${G.no}` : PRACTICE[G.level].title;
  document.title = `${title} · Warmer`;
  app.dataset.screen = `game:${G.name}`;
  app.innerHTML = `${header(title)}
    <main class="wm-page wm-play">
      <section class="wm-card" id="wcard" aria-live="polite"></section>
      <section class="wm-clue" id="wclue"></section>
      <form class="wm-form" autocomplete="off">
        <input id="guess" aria-label="Your guess" enterkeyhint="go" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false" maxlength="30">
        <button type="submit">Guess</button>
      </form>
      <div class="wm-under"><span id="wcount"></span>
        <span class="wm-acts"><button type="button" class="wm-link" id="hint" title="Reveal the next clue now (counts as 5 guesses on the leaderboard)">Hint</button><button type="button" class="wm-link" id="giveup">Give up</button></span>
      </div>
      <p class="wm-note wm-def" id="wdef"></p>
      <p class="wm-note" id="wmsg"></p>
      <div class="wm-pills" id="wlist" aria-label="Your guesses, closest first"></div>
    </main>`;
  const input = app.querySelector("#guess");
  app.querySelector(".wm-form").onsubmit = (e) => { e.preventDefault(); guess(input.value); };
  app.querySelector("#hint").onclick = useHint;
  app.querySelector("#giveup").onclick = giveUp;
  // On desktop, focus straight away. On phones, wait for a tap (opening the keyboard uninvited is jarring).
  if (!matchMedia("(pointer: coarse)").matches) input.focus({ preventScroll: true });
}

/** The card above the text box: your latest guess, colored by its temperature. Same height when empty. */
function card(g) {
  if (!g) return `<small>Find the secret word</small><b>Guess anything</b><span class="pos"></span>`;
  return `<small>${g.hint ? "Hint" : "You guessed"} · ${warmth(G.p, g).t}</small><b>${esc(g.word)}</b><span class="pos">${posLabel(g)}</span>`;
}

/** Clue row: letter tiles (or placeholders) and one short line. Fixed height from the start. */
function clueRow(p, n, c) {
  const tiles = c.length
    ? [...p.word.toUpperCase()].map((ch, i) => `<i class="${i < c.letters ? "on" : ""}">${i < c.letters ? ch : ""}</i>`).join("")
    : `<i></i><i></i><i></i><i class="q">?</i><i></i><i></i>`;
  const what = c.kindText || c.cat;
  const next = c.next ? (c.open === 0 ? `first clue in ${plural(c.next.inGuesses, "guess")}` : `next clue in ${c.next.inGuesses}`) : "";
  return `<div class="wm-tiles ${c.length ? "" : "unknown"}" aria-label="${c.length ? `${c.length} letters${c.letters ? `, starts with ${p.word.slice(0, c.letters).toUpperCase()}` : ""}` : "Length not revealed yet"}">${tiles}</div>
    <p title="${esc([c.cat, c.kindText].filter(Boolean).join(" · "))}">${what ? `<b>${esc(what)}</b>` : ""}${what && next ? " · " : ""}${next}</p>`;
}

/** Clues as one line, for when free clues are off and Hint revealed some. */
function clueSummary(p, c) {
  const W = p.word.toUpperCase();
  return [c.cat, c.kindText, c.length ? `${c.length} letters` : "", c.letters ? `starts with ${W.slice(0, c.letters)}` : "",
    c.def ? `“${c.def}”` : "", c.related ? `related to ${c.related}` : ""].filter(Boolean).join(" · ");
}

/** A guess as a pill, colored by heat. */
function pill(g, isLast) {
  const t = heatT(g);
  return `<span class="wm-pill ${t < 0.5 ? "cold" : ""} ${isLast ? "last" : ""}" style="--h:${heatColor(t)}" title="Similarity ${f2(g.sim)}">${esc(g.word)}${g.hint ? "<em>hint</em>" : ""}<small>${posLabel(g)}</small></span>`;
}

const posLabel = (g) => { if (g.found) return "found"; const pos = posOf(G.p, g); return pos === null ? f2(g.sim) : fmtPos(pos); };

function row(g, isLast, extra = "") {
  return `<div class="wm-row ${isLast ? "last" : ""} ${g.found ? "found" : ""} ${extra}" style="${heatStyle(g)}">
    <span class="w">${esc(g.word)}${g.hint ? `<small>hint</small>` : ""}</span>
    <span class="s" title="Similarity">${f2(g.sim)}</span>
    <span class="p">${posLabel(g)}</span></div>`;
}

let busy = false;
async function guess(raw) {
  if (busy || G.st.done) return;
  const w = clean(raw);
  const input = app.querySelector("#guess");
  if (!w) return renderGame(null, "Type a single word, letters only.");
  const dup = G.st.guesses.find((g) => g.word === w);
  if (dup) { buzz(); if (input) input.value = ""; return renderGame(w, `Already guessed: <b>${esc(w)}</b> is ${posLabel(dup)}.`); }
  busy = true;
  try {
    const vec = await L.vector(w);
    const s = score(G.p, w, vec, G.target);
    if (!s) { buzz(); sfx.zero(); input?.select(); return renderGame(null, `<b>${esc(w)}</b> isn't in Warmer's word list. Try a plain dictionary word (no names).`); }
    if (input) input.value = "";
    const g = { ...s, n: G.st.guesses.length + 1 };
    G.st.guesses.push(g);
    if (g.found) return win();
    save();
    if (cluesOn() && clues(G.p, G.st.guesses.length, G.st.hints || 0).justUnlocked) sfx.score();
    if (g.rank >= 990) sfx.big();
    else if (g.rank) sfx.score();
    else sfx.tap();
    renderGame(w);
  } catch (e) {
    console.warn(e);
    renderGame(null, "Couldn't check that word — are you online?");
  } finally { busy = false; }
}

/** Hint: reveal the next clue now. Counts as 5 guesses on the daily leaderboard. */
function useHint() {
  if (G.st.done) return;
  const before = clues(G.p, cluesOn() ? G.st.guesses.length : 0, G.st.hints || 0);
  if (before.open >= before.list.length) return;
  G.st.hints = (G.st.hints || 0) + 1;
  save();
  sfx.score();
  const clue = before.list[before.open];
  renderGame(null, "", `💡 Hint: the secret word ${clue.say}`);
}

function giveUp() {
  modal(`<h2>Give up?</h2><p>You'll see the secret word${G.mode === "daily" ? " and today won't count as solved" : ""}.</p>
    <button class="big" id="confirm-giveup">Show me the word</button>`, "Keep guessing");
  document.querySelector("#confirm-giveup").onclick = () => {
    document.querySelector(".modal")?.remove();
    G.st.done = "gave"; save(); finish(); sfx.lose(); showResult();
  };
}

function win() {
  G.st.done = "won"; save(); finish();
  sfx.win(); confetti(200); buzz(40);
  showResult();
}

function finish() {
  if (G.mode === "practice") {
    const played = new Set(loadJSON(G.playedKey, []));
    played.add(G.name); saveJSON(G.playedKey, [...played]);
    return;
  }
  const stats = loadJSON(STATS_KEY, {});
  stats.days = stats.days || {};
  if (stats.days[G.date]) return;
  stats.days[G.date] = { g: G.st.guesses.length, h: G.st.hints || 0, won: G.st.done === "won" ? 1 : 0 };
  for (const k of Object.keys(stats.days).sort().slice(0, -120)) delete stats.days[k];
  stats.played = (stats.played || 0) + 1;
  if (G.st.done === "won") {
    const y = localDate(new Date(Date.parse(G.date + "T12:00:00Z") - 864e5));
    stats.streak = stats.last === y ? (stats.streak || 0) + 1 : 1;
    stats.bestStreak = Math.max(stats.bestStreak || 0, stats.streak);
    stats.last = G.date;
    stats.won = (stats.won || 0) + 1;
    stats.totalGuesses = (stats.totalGuesses || 0) + G.st.guesses.length;
  } else stats.streak = 0;
  saveJSON(STATS_KEY, stats);
}

// =====================================================================  RESULT
function showResult() {
  document.body.classList.remove("in-game");
  const { p, st } = G;
  const won = st.done === "won";
  const n = st.guesses.length;
  const daily = G.mode === "daily";
  const name = localStorage.getItem(NAME_KEY) || "";
  const firstHot = st.guesses.find((g) => isHot(p, g));
  const rival = p.rival.length;
  const vsRival = !rival ? "" : !won ? `The Rival found it in ${rival}.`
    : n < rival ? `You beat the Rival (${rival}).` : n === rival ? `Tied with the Rival (${rival}).`
    : `The Rival found it in ${rival}. Next time.`;
  app.innerHTML = `${header(daily ? `Daily #${G.no}` : PRACTICE[G.level].title)}
    <main class="wm-page wm-result">
      <section class="wm-reveal ${won ? "won" : "gave"}">
        <p class="wm-kicker">${won ? (n <= 15 ? "Incredible" : n <= 40 ? "Nailed it" : "Got it") : "The word was"}</p>
        <h1 class="wm-secret">${esc(p.word)}</h1>
        <p class="wm-sum">${won && st.freeClues === false ? `<span class="beat">No free clues used</span>` : ""}${won && st.guesses[n - 1]?.form ? `<span>You guessed <i>${esc(st.guesses[n - 1].word)}</i>, which counts.</span>` : ""}${won ? `${plural(n, "guess")}${st.hints ? `, ${st.hints} hint${st.hints > 1 ? "s" : ""}` : ""}` : `You gave up after ${plural(n, "guess")}`}${vsRival ? `<span class="${won && n < rival ? "beat" : ""}">${vsRival}</span>` : ""}</p>
        ${journey(st.guesses)}
        <p class="wm-journey-cap">${firstHot ? `Into the hot zone on guess ${firstHot.n}` : "Never reached the hot zone"}</p>
      </section>
      <div class="wm-actions">
        ${daily ? (won ? `<button id="share" class="wm-cta">Share result</button>` : "") : `<button class="wm-cta" id="again">Another ${G.level} word</button>`}
        ${p.bot.length ? `<button class="wm-coach" id="watch"><b>Watch the Coach solve it</b><span>The computer at its best, explaining every guess</span></button>` : ""}
        ${rival ? `<button class="wm-link" id="watch-rival">Watch the Rival (${rival} guesses)</button>` : ""}
      </div>
      ${daily && won ? `<div class="namebox ${name ? "hide" : ""}">
          <label>Your name for the leaderboard<input id="name" maxlength="20" value="${esc(name)}" placeholder="e.g. Scott"></label>
          <button id="savename">Add me</button>
        </div>` : ""}
      ${daily ? `<section class="wm-boardwrap"><h2>Today's leaderboard</h2><div id="board"><p class="muted small">Loading…</p></div></section>` : ""}
      <section class="wm-nearwrap">
        <h2>Closest words to <i>${esc(p.word)}</i></h2>
        <p class="wm-near">${p.top.slice(1).filter((w) => !p.forms.has(w)).slice(0, 20).map((w, i) => `<span style="--h:${heatColor(0.99 - i * 0.01)}">${esc(w)}</span>`).join("")}</p>
      </section>
      <details class="wm-yours"><summary>Your ${plural(n, "guess")}</summary>
        <div class="wm-list">${[...st.guesses].sort(byCloseness).map((g) => row(g, false)).join("")}</div>
      </details>
      <p class="wm-foot">${daily ? `<button class="wm-link" id="practice">Practice a word</button>` : ""}<button class="wm-link" id="home">Warmer home</button></p>
    </main>`;
  app.querySelector("#home").onclick = showHub;
  app.querySelector("#watch")?.addEventListener("click", () => watch("bot"));
  app.querySelector("#watch-rival")?.addEventListener("click", () => watch("rival"));
  if (!daily) { app.querySelector("#again").onclick = () => startPractice(G.level, true); return; }
  app.querySelector("#practice").onclick = () => startPractice("easy");
  const boardEl = app.querySelector("#board");
  const post = () => submitScore(G.date, st).then(() => renderBoard(G.date, boardEl, rival));
  if (won && name) post(); else renderBoard(G.date, boardEl, rival);
  if (!won) return;
  app.querySelector("#savename").onclick = () => {
    const v = app.querySelector("#name").value.trim().slice(0, 20);
    if (!v) return;
    localStorage.setItem(NAME_KEY, v);
    app.querySelector(".namebox").classList.add("hide");
    post();
  };
  app.querySelector("#share").onclick = share;
}

/** One cell per guess, in the order made, colored by heat: how the game warmed up. */
function journey(guesses) {
  return `<div class="wm-journey" role="img" aria-label="Your guesses in order, colored from cold to hot">${guesses.map((g) =>
    `<i style="${heatStyle(g)}" title="${g.n}. ${esc(g.word)} ${posLabel(g)}"></i>`).join("")}</div>`;
}

// =====================================================================  WATCH THE COMPUTER
// Replays the computer's solve (precomputed in tools/build.py) one guess at a time with its reasoning.
function md(t) { return esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>"); }
const SPEEDS = [1, 2, 4];

function watch(which = "bot") {
  const story = botStory(G.p, which);
  const who = which === "rival" ? "Rival" : "Coach";
  const W = { i: 0, paused: false, speed: Number(localStorage.getItem("warmer:watch-speed")) || 1, phase: "think", token: {} };
  document.body.classList.add("in-game");
  app.innerHTML = `${header(`The ${who} plays`)}
    <main class="wm-game wm-watch ${which}">
      <section class="wm-top" id="wtop"></section>
      <div class="wm-think" aria-live="polite"><p class="who">${who} <span id="wcount"></span></p><p id="think"></p><p id="said" class="said"></p></div>
      <div class="wm-list" id="wlist"></div>
      <div class="wm-dock wm-controls">
        <button id="wpause">Pause</button>
        <button id="wspeed"></button>
        <button id="wskip">Skip to end</button>
      </div>
    </main>`;
  const $ = (q) => app.querySelector(q);
  const speedBtn = () => { $("#wspeed").textContent = `Speed ${W.speed}×`; };
  speedBtn();

  const draw = (n, showResult) => {
    const shown = story.slice(0, n).map((s) => s.g);
    const last = shown[shown.length - 1];
    $("#wlist").innerHTML = [...shown].sort(byCloseness).map((g) => row(g, g === last)).join("");
    $("#wtop").innerHTML = gauge(shown, last);
    $("#wcount").textContent = `· ${plural(n, "guess")}`;
    const st = story[Math.max(0, showResult ? n - 1 : n)];
    if (st) { $("#think").innerHTML = md(st.think); $("#said").innerHTML = showResult ? md(story[n - 1].result) : "…"; }
  };
  const wait = (ms) => new Promise((res) => { W.timer = setTimeout(res, ms / W.speed); });
  const run = async () => {
    const token = (W.token = {});
    while (W.i < story.length) {
      if (W.paused || token !== W.token || !document.body.contains($("#wlist") || document.createElement("i"))) return;
      if (W.phase === "think") { draw(W.i, false); W.phase = "result"; await wait(story[W.i].skipped ? 2300 : 1100); }
      else {
        W.i++; draw(W.i, true); W.phase = "think";
        const g = story[W.i - 1].g;
        if (g.found) break;
        if (g.rank >= 990) sfx.score(); else sfx.tap();
        await wait(950);
      }
    }
    if (token === W.token && W.i >= story.length) done();
  };
  const done = () => {
    clearTimeout(W.timer); W.token = {};
    W.i = story.length; draw(W.i, true);
    sfx.win();
    const probes = story.filter((s) => s.kind === "p").length;
    const firstLead = story.find((s) => s.kind !== "p");
    const skips = story.filter((s) => s.skipped);
    const firstHot = story.find((s) => isHot(G.p, s.g));
    const reprobes = story.filter((s) => s.kind === "r");
    const you = G.st.done === "won" ? G.st.guesses.length : null;
    const lessons = [
      `<b>Start wide.</b> It tried ${probes} very different topics before committing to <b>${esc(firstLead?.think.match(/\*\*(.+?)\*\*/)?.[1] || "")}</b>. One number means little until you can compare it.`,
      `<b>Follow the warmth.</b> Each guess was a word close in meaning to its best one or two guesses so far, not a random jump.`,
      skips.length ? `<b>Cold words are clues too.</b> ${skips.length} time${skips.length > 1 ? "s" : ""} it skipped an obvious next word (like <b>${esc(skips[0].skipped.word)}</b>) because it resembled a guess that scored low (<b>${esc(skips[0].skipped.cold)}</b>).`
        : `<b>Cold words are clues too.</b> When a guess came back colder, it stopped exploring in that direction.`,
      reprobes.length ? `<b>Stuck? Change topic.</b> When it circled far from the secret for a while, it tried something new (<b>${esc(reprobes[0].g.word)}</b>) instead of fine-tuning low scores.` : "",
      firstHot && firstHot.g.n > 3 ? `<b>Zero in with position.</b> It reached the hot zone on guess ${firstHot.g.n}. After that, every guess aimed to beat its best position.` : "",
    ];
    app.querySelector(".wm-think").outerHTML = `<section class="wm-summary">
      <h2>The ${who} found <i>${esc(G.p.word)}</i> in ${story.length}</h2>
      <p class="muted">${you ? `You took ${you}${you < story.length ? ", so you beat it." : you === story.length ? ": a tie." : "."}` : ""}</p>
      <h3>What it did</h3>
      <ul class="wm-lessons">${lessons.filter(Boolean).map((l) => `<li>${l}</li>`).join("")}</ul>
    </section>`;
    app.querySelector(".wm-controls").innerHTML = `<button id="wagain">Watch again</button><button class="wm-cta" id="wback">Back to results</button>`;
    app.querySelector("#wagain").onclick = () => watch(which);
    app.querySelector("#wback").onclick = () => { W.token = {}; showResult(); };
  };
  $("#wpause").onclick = () => {
    W.paused = !W.paused;
    $("#wpause").textContent = W.paused ? "Play" : "Pause";
    if (W.paused) { clearTimeout(W.timer); W.token = {}; } else run();
  };
  $("#wspeed").onclick = () => {
    W.speed = SPEEDS[(SPEEDS.indexOf(W.speed) + 1) % SPEEDS.length];
    localStorage.setItem("warmer:watch-speed", W.speed); speedBtn();
  };
  $("#wskip").onclick = done;
  // Leaving the screen (Back to results / home link) stops the loop: run() checks the token.
  app.querySelector(".home").addEventListener("click", () => { W.token = {}; clearTimeout(W.timer); });
  run();
}

async function share() {
  const { st } = G;
  // Best-so-far at up to 10 evenly spaced points, as colored squares: no words, no spoilers.
  const sq = (g) => (g.found ? "🎯" : ["🟦", "🟦", "⬜", "🟨", "🟧", "🟥"][Math.min(5, Math.floor(heatT(g) * 6))]);
  const k = Math.min(10, st.guesses.length);
  const marks = Array.from({ length: k }, (_, j) => Math.round(((st.guesses.length - 1) * j) / Math.max(1, k - 1)))
    .map((i) => st.guesses.slice(0, i + 1).reduce((b, g) => (g.sim > b.sim ? g : b))).map(sq).join("");
  const r = G.p.rival.length;
  const text = `Warmer #${G.no}: ${plural(st.guesses.length, "guess")}${st.freeClues === false ? ", no clues" : ""}${st.hints ? ` (${st.hints} hint${st.hints > 1 ? "s" : ""})` : ""}${r ? `, Rival ${r}${st.guesses.length < r ? " 🏆" : ""}` : ""}\n${marks}`;
  const url = new URL("./", location.href).href;
  try {
    if (navigator.share) await navigator.share({ text, url });
    else { await navigator.clipboard.writeText(`${text}\n${url}`); toast("Copied", "gold"); }
  } catch {}
}

showHub();
