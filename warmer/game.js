// Warmer: hub (Daily + Practice), game screen, result + daily leaderboard. Firebase only for the leaderboard.
import { sfx, toast, confetti, buzz, modal, isMuted, setMuted } from "../shared/fx.js";
import { makeLoader, clean, score, warmth, posOf, fmtPos, tip, clues, isHot, hintWord, dayNumber, byCloseness, botStory, TOP, HOT } from "./logic.js";

const app = document.getElementById("app");
const L = makeLoader(new URL("data/", import.meta.url).href,
  (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`Couldn't load ${u}`); return r.arrayBuffer(); }),
  (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`Couldn't load ${u}`); return r.json(); }));

const NAME_KEY = "sgr:name";
const STATS_KEY = "warmer:stats";
const DAY_KEY = (d) => `warmer:day:${d}`;
const PRACTICE_KEY = (level) => `warmer:practice:${level}`;
const PRACTICE = { easy: { prefix: "e", count: "easy", title: "🎲 Easy practice" }, hard: { prefix: "p", count: "practice", title: "🧠 Hard practice" } };

const RULES = `<h2>🌡️ How to play Warmer</h2>
<ul>
  <li>Find the secret word. Every guess tells you how close its <b>meaning</b> is.</li>
  <li><b>Similarity</b> runs up to 100. Words that show up in the same kind of sentences score high: <i>coffee</i> and <i>tea</i> are close, <i>coffee</i> and <i>tractor</i> aren't.</li>
  <li><b>Position</b> says where your word ranks among all 54,000 words by closeness to the secret: <b>#1</b> is the very closest word. Scores vary from word to word, so position is the better guide.</li>
  <li>Inside the <b>hot zone</b> (the top 2,000) you get a 🔥 bar. Outside it: 😐 Tepid (to #5,000) · 🌬️ Cool (to #12,000) · 🥶 Cold (to #25,000) · 🧊 Freezing.</li>
  <li><b>🔓 Free clues</b> unlock as you go, the same for everyone: the word type after 3 guesses, its length after 6, the first letter after 10, and a related word after 15.</li>
  <li><b>Low scores are noisy.</b> Below the top few thousand, a 9 vs a 6 means little. If everything's cold, jump to a totally different topic instead of fine-tuning.</li>
  <li>The secret is a plain English word (a noun, verb or adjective). Similar isn't the same as synonym: opposites, related things and other forms of the word (plurals, -ing) often score high.</li>
  <li>The 🧭 line under the box gives a tip for where you are. <b>💡 Hint</b> gives a word closer than your best (your first lands around #800). <b>🏳️ Give up</b> shows the answer.</li>
  <li><b>🤖 Beat the Rival:</b> a computer player solves every word too, at about the pace of a good human. After a game, watch the <b>Coach</b> (the computer at its best) solve it. It explains every guess, which is a good way to pick up a strategy.</li>
  <li><b>📅 Daily:</b> an everyday thing, the same for everyone. Fewest guesses tops the leaderboard. <b>🎲 Practice:</b> Easy (everyday things) or Hard (any word, abstract ones too), as many as you like.</li>
</ul>
<p class="muted small">Inspired by Semantle. Closeness comes from Google's word2vec model, trained on news articles, so it reflects how words are used — and it can be odd.</p>`;

const loadJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const saveJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const localDate = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
const prettyDate = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
const f2 = (n) => Number(n).toFixed(2);

// ‹ goes up one level: from the Warmer hub to the games list, from a game, result or replay back to
// the Warmer hub (a reload: progress is already saved, and it stops any running replay).
function header(title = "🌡️ Warmer", inside = title !== "🌡️ Warmer") {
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

// =====================================================================  HUB
async function showHub() {
  document.body.classList.remove("in-game");
  document.title = "Warmer · Nightly Table";
  app.innerHTML = `${header()}<main class="card wm-hub"><p class="muted">Loading…</p></main>`;
  let m;
  try { m = await meta(); } catch (e) { return showError(e); }
  const today = localDate();
  const st = loadJSON(DAY_KEY(today), null);
  const stats = loadJSON(STATS_KEY, {});
  const yDate = localDate(new Date(Date.now() - 864e5));
  const yName = dayNumber(m.start, yDate) >= 0 ? dailyName(m, yDate) : null;
  const status = !st || !st.guesses.length ? `A new secret word, the same for everyone.`
    : st.done === "won" ? `✅ Solved in <b>${st.guesses.length}</b> guess${st.guesses.length === 1 ? "" : "es"}${st.hints ? ` · ${st.hints} hint${st.hints > 1 ? "s" : ""}` : ""}`
    : st.done === "gave" ? `🏳️ You gave up after ${st.guesses.length} guesses`
    : `In progress · ${st.guesses.length} guess${st.guesses.length === 1 ? "" : "es"} so far`;
  const avg = stats.won ? Math.round(stats.totalGuesses / stats.won) : "–";

  app.innerHTML = `${header()}
    <main class="card wm-hub">
      <section class="wm-daily">
        <div class="wm-kick">📅 Daily #${dailyNo(m, today)} · ${prettyDate(today)}</div>
        <h2>Find today's secret word</h2>
        <p class="muted">${status}</p>
        <button class="primary big" id="daily">${!st || !st.guesses.length ? "Play today's word" : st.done ? "See today's result" : "Keep going"}</button>
        <p class="muted small" id="next-in"></p>
      </section>
      <div class="wm-stats">
        <div><b>${stats.won || 0}</b><span>solved</span></div>
        <div><b>🔥${liveStreak(stats)}</b><span>streak</span></div>
        <div><b>${stats.bestStreak || 0}</b><span>best streak</span></div>
        <div><b>${avg}</b><span>avg guesses</span></div>
      </div>
      <div class="row2 wm-prac"><button class="big" id="practice-easy">🎲 Easy practice</button><button class="big" id="practice-hard">🧠 Hard practice</button></div>
      <button class="big ghost" id="rules">How to play</button>
      <h3>🏆 Today's leaderboard</h3>
      <div id="board"><p class="muted small">Loading…</p></div>
      <p class="muted small center" id="yday"></p>
    </main>`;
  app.querySelector("#daily").onclick = () => startDaily();
  app.querySelector("#practice-easy").onclick = () => startPractice("easy");
  app.querySelector("#practice-hard").onclick = () => startPractice("hard");
  app.querySelector("#rules").onclick = () => modal(RULES);
  L.puzzle(dailyName(m, today)).then((p) => p.rival.length).catch(() => 0)
    .then((rival) => renderBoard(today, app.querySelector("#board"), rival));
  tickNextIn();
  if (yName) L.puzzle(yName).then((p) => { const el = app.querySelector("#yday"); if (el) el.innerHTML = `Yesterday's word was <b>${esc(p.word)}</b>.`; }).catch(() => {});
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
  app.innerHTML = `${header()}<main class="card"><p class="error">${esc(e.message || e)}</p><button class="big" id="back">Back</button></main>`;
  app.querySelector("#back").onclick = showHub;
}

// =====================================================================  LEADERBOARD
let fb = null;
const firebase = () => (fb ||= import("../shared/firebase.js").then(async (m) => ({ ...m, user: await m.getUser() })));
const boardPath = (date) => `lobbies/warmer-daily/d-${date}/players`;

async function renderBoard(date, el, rival = 0) {
  if (!el) return;
  const rivalRow = rival ? [{ uid: "rival", name: "🤖 Rival", guesses: rival, hints: 0, at: 0, bot: true }] : [];
  const score = (r) => r.guesses + (r.hints || 0) * 5;
  try {
    const f = await firebase();
    const snap = await f.get(f.ref(f.db, boardPath(date)));
    const people = Object.entries(snap.val() || {}).map(([uid, v]) => ({ uid, ...v }))
      .filter((r) => typeof r.guesses === "number");
    const rows = [...people, ...rivalRow].sort((a, b) => score(a) - score(b) || a.at - b.at);
    if (!people.length) {
      el.innerHTML = `<p class="muted small">Nobody has solved it yet today. Be the first!${rival ? ` The 🤖 Rival needed <b>${rival}</b>.` : ""}</p>`; return;
    }
    let place = 0;
    el.innerHTML = `<ol class="wm-board">${rows.slice(0, 16).map((r) => `
      <li class="${r.uid === f.user.uid ? "me" : ""} ${r.bot ? "bot" : ""}">
        <span class="rank">${r.bot ? "" : (++place, ["🥇", "🥈", "🥉"][place - 1] || place)}</span>
        <span class="who">${esc(r.name || "Someone")}</span>
        <span class="h">${r.hints ? "💡".repeat(Math.min(r.hints, 3)) + (r.hints > 3 ? "+" : "") : ""}</span>
        <b>${r.guesses}</b></li>`).join("")}</ol>
      <p class="muted small">Ranked by guesses; each hint counts as 5. The 🤖 Rival is a computer player to beat.</p>`;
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
    });
    return true;
  } catch (e) { console.warn(e); return false; }
}

// =====================================================================  GAME
let G = null; // { mode, date?, name, p, target, st, key }

async function load(mode, name, key, extra = {}) {
  app.innerHTML = `${header("🌡️ Warmer", true)}<main class="card"><p class="muted">Loading the secret word…</p></main>`;
  try {
    const p = await L.puzzle(name);
    const target = await L.vector(p.word);
    const sw = [...p.word].reverse().join("");
    let st = loadJSON(key, null);
    // Word lists can be rebuilt; a saved game only counts if it was for this same secret.
    if (!st || st.name !== name || (st.sw ? st.sw !== sw : mode === "practice")) st = { name, guesses: [], hints: 0, done: null };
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

function renderGame(last = null, msg = "") {
  document.body.classList.add("in-game");
  const { p, st } = G;
  const title = G.mode === "daily" ? `📅 Daily #${G.no}` : PRACTICE[G.level].title;
  document.title = `${title.replace(/^\S+ /, "")} · Warmer`;
  const sorted = [...st.guesses].sort(byCloseness);
  const lastG = last ? st.guesses.find((g) => g.word === last) : st.guesses[st.guesses.length - 1];
  const best = sorted[0];
  app.innerHTML = `${header(title)}
    <main class="wm-game">
      <p class="wm-scale muted small">${G.mode === "daily" ? "Scores today" : "Scores for this word"}: #1 is <b>${f2(p.sims[1])}</b> · #10 is <b>${f2(p.sims[10])}</b> · #1,000 is <b>${f2(p.sims[TOP - 1])}</b></p>
      <form class="wm-form" autocomplete="off">
        <input id="guess" placeholder="${st.guesses.length ? "Another word…" : "Type any word…"}" enterkeyhint="go" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="30">
        <button class="primary" type="submit">Guess</button>
      </form>
      <p class="wm-msg ${msg ? "" : "hide"}">${msg}</p>
      ${cluesRow(p, st.guesses.length)}
      ${!msg && tip(p, st.guesses) ? `<p class="wm-tip">🧭 ${md(tip(p, st.guesses))}</p>` : ""}
      ${lastG ? `<div class="wm-last"><div class="muted small">Latest guess</div>${row(lastG, true)}</div>` : ""}
      ${st.guesses.length ? `
      <div class="wm-head"><span>#</span><span>Word</span><span>Score</span><span>Closeness</span></div>
      <div class="wm-list">${sorted.map((g) => row(g, lastG && g.word === lastG.word)).join("")}</div>`
      : `<div class="wm-empty muted">
          <p>Think of any word. You'll see how close its meaning is to the secret.</p>
          <p class="small">Start with a few very different words (an object, a feeling, an action, a place) and see which is warmest. Most first guesses land far from the secret, and that's normal.</p>
        </div>`}
      <div class="wm-actions">
        <span class="muted small">${st.guesses.length} guess${st.guesses.length === 1 ? "" : "es"}${best ? ` · best ${warmth(p, best).e} ${posLabel(best)}` : ""}</span>
        <button class="small" id="hint">💡 Hint</button>
        <button class="small ghost" id="giveup">🏳️ Give up</button>
      </div>
    </main>`;
  const input = app.querySelector("#guess");
  app.querySelector(".wm-form").onsubmit = (e) => { e.preventDefault(); guess(input.value); };
  app.querySelector("#hint").onclick = useHint;
  app.querySelector("#giveup").onclick = giveUp;
  if (!matchMedia("(pointer: coarse)").matches || st.guesses.length) input.focus({ preventScroll: true });
}

function cluesRow(p, n) {
  const c = clues(p, n);
  const open = c.list.filter((x) => x.open);
  return `<div class="wm-clues"><span class="k">🔓</span>${open.map((x) => `<span class="clue">${esc(x.value)}</span>`).join("")}${
    c.next ? `<span class="clue locked">🔒 ${esc(c.next.label.toLowerCase())} at ${c.next.at} guesses</span>` : ""}</div>`;
}

const posLabel = (g) => { if (g.found) return "found"; const pos = posOf(G.p, g); return pos === null ? f2(g.sim) : fmtPos(pos); };

function row(g, isLast) {
  const w = warmth(G.p, g);
  const close = g.found ? `<span class="wm-bar"><i style="width:100%"></i></span><span class="wm-rank">🎯</span>`
    : isHot(G.p, g) ? `<span class="wm-bar"><i style="width:${Math.max(4, 100 - (posOf(G.p, g) ?? HOT) / HOT * 100)}%"></i></span><span class="wm-rank" title="${w.t}">${w.e} ${posLabel(g)}</span>`
    : `<span class="wm-temp" title="${w.t}">${w.e} <span class="lbl">${w.t}</span> <small>${posLabel(g)}</small></span>`;
  return `<div class="wm-row ${isLast ? "last" : ""} ${isHot(G.p, g) ? "hot" : ""} ${g.found ? "found" : ""}">
    <span class="n">${g.n}</span><span class="w">${esc(g.word)}${g.hint ? " 💡" : ""}</span>
    <span class="s">${f2(g.sim)}</span><span class="c">${close}</span></div>`;
}

let busy = false;
async function guess(raw, hint = false) {
  if (busy || G.st.done) return;
  const w = clean(raw);
  if (!w) return renderGame(null, "Type a single word, letters only.");
  const dup = G.st.guesses.find((g) => g.word === w);
  if (dup) { buzz(); return renderGame(w, `You already tried <b>${esc(w)}</b>.`); }
  busy = true;
  try {
    const vec = await L.vector(w);
    const s = score(G.p, w, vec, G.target);
    if (!s) { buzz(); sfx.zero(); return renderGame(null, `I don't know the word <b>${esc(w)}</b>. Try another — plain dictionary words, no names.`); }
    const g = { ...s, n: G.st.guesses.length + 1, ...(hint ? { hint: 1 } : {}) };
    G.st.guesses.push(g);
    if (hint) G.st.hints = (G.st.hints || 0) + 1;
    if (g.found) return win();
    save();
    if (clues(G.p, G.st.guesses.length).justUnlocked) sfx.score();
    if (g.rank >= 990) { sfx.big(); toast(`🔥 ${posLabel(g)}! So close!`, "gold"); }
    else if (g.rank) sfx.score();
    else sfx.tap();
    renderGame(w);
  } catch (e) {
    console.warn(e);
    renderGame(null, "Couldn't check that word — are you online?");
  } finally { busy = false; }
}

function useHint() {
  const w = hintWord(G.p, G.st.guesses);
  if (!w) return;
  toast(`💡 Try <b>${esc(w)}</b>`, "gold");
  guess(w, true);
}

function giveUp() {
  modal(`<h2>🏳️ Give up?</h2><p>You'll see the secret word${G.mode === "daily" ? " and today won't count as solved" : ""}.</p>
    <button class="big" id="confirm-giveup">Yes, show me the word</button>`);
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
  const vsRival = !rival ? "" : !won ? `The 🤖 Rival needed <b>${rival}</b> guesses.`
    : n < rival ? `🏆 You beat the 🤖 Rival (<b>${rival}</b> guesses)!` : n === rival ? `🤝 Tied with the 🤖 Rival (${rival}).`
    : `The 🤖 Rival got it in <b>${rival}</b>. Get it next time!`;
  app.innerHTML = `${header(daily ? `📅 Daily #${G.no}` : PRACTICE[G.level].title)}
    <main class="card result wm-result">
      <h2>${won ? (n <= 15 ? "🤯 Incredible!" : n <= 50 ? "🔥 Nailed it!" : "🎉 Got it!") : "🏳️ The word was…"}</h2>
      <div class="wm-word">${esc(p.word)}</div>
      <p class="muted">${won ? `Found in <b>${n}</b> guess${n === 1 ? "" : "es"}${st.hints ? ` with ${st.hints} hint${st.hints > 1 ? "s" : ""}` : ""}` : `after ${n} guess${n === 1 ? "" : "es"}`}${firstHot ? ` · into the hot zone on guess ${firstHot.n}` : ""}</p>
      ${vsRival ? `<p class="wm-vs">${vsRival}</p>` : ""}
      <h3>Closest words</h3>
      <p class="wm-near">${p.top.slice(1, 21).map((w) => `<span>${esc(w)}</span>`).join("")}</p>
      ${daily ? `
        ${won ? `<button id="share" class="primary big">Share result</button>
        <div class="namebox ${name ? "hide" : ""}">
          <label>Your name for the leaderboard<input id="name" maxlength="20" value="${esc(name)}" placeholder="e.g. Scott"></label>
          <button id="savename">Add me</button>
        </div>` : ""}
        <h3>🏆 Today's leaderboard</h3>
        <div id="board"><p class="muted small">Loading…</p></div>
        <div class="row2"><button id="practice">🎲 Practice word</button><button id="home">Warmer home</button></div>`
      : `<button class="primary big" id="again">${PRACTICE[G.level].title.split(" ")[0]} Another word</button>
         <button class="big ghost" id="home">Warmer home</button>`}
      ${p.bot.length ? `<button class="big wm-watch-btn" id="watch">🎓 Watch the Coach solve it</button>
      <p class="muted small wm-watch-sub">The computer at its best. It sees only the scores, like you, and explains each guess.${rival ? ` Or <a href="#" id="watch-rival">watch the 🤖 Rival</a> (${rival} guesses).` : ""}</p>` : ""}
      <details class="wm-yours"><summary>Your guesses</summary>
        <div class="wm-list">${[...st.guesses].sort(byCloseness).map((g) => row(g, false)).join("")}</div>
      </details>
    </main>`;
  app.querySelector("#home").onclick = showHub;
  app.querySelector("#watch")?.addEventListener("click", () => watch("bot"));
  app.querySelector("#watch-rival")?.addEventListener("click", (e) => { e.preventDefault(); watch("rival"); });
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

// =====================================================================  WATCH THE COMPUTER
// Replays the computer's solve (precomputed in tools/build.py) one guess at a time with its reasoning.
function md(t) { return esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>"); }
const SPEEDS = [1, 2, 4];

function watch(which = "bot") {
  const story = botStory(G.p, which);
  const who = which === "rival" ? "🤖 Rival" : "🎓 Coach";
  const W = { i: 0, paused: false, speed: Number(localStorage.getItem("warmer:watch-speed")) || 1, phase: "think", token: {} };
  document.body.classList.add("in-game");
  app.innerHTML = `${header(`${who}'s turn`)}
    <main class="wm-game wm-watch">
      <div class="wm-think"><span class="bot">${which === "rival" ? "🤖" : "🎓"}</span><div><p id="think"></p><p id="said" class="said"></p></div></div>
      <div class="wm-last hide" id="lastbox"><div class="muted small">Latest guess</div><div id="lastrow"></div></div>
      <div class="wm-head"><span>#</span><span>Word</span><span>Score</span><span>Closeness</span></div>
      <div class="wm-list" id="wlist"></div>
      <div class="wm-actions">
        <span class="muted small" id="wcount"></span>
        <button class="small" id="wpause">⏸ Pause</button>
        <button class="small" id="wspeed"></button>
        <button class="small ghost" id="wskip">⏭ End</button>
      </div>
    </main>`;
  const $ = (q) => app.querySelector(q);
  const speedBtn = () => { $("#wspeed").textContent = `${W.speed}× speed`; };
  speedBtn();

  const draw = (n, showResult) => {
    const shown = story.slice(0, n).map((s) => s.g);
    const last = shown[shown.length - 1];
    $("#wlist").innerHTML = [...shown].sort(byCloseness).map((g) => row(g, g === last)).join("");
    $("#lastbox").classList.toggle("hide", !last);
    if (last) $("#lastrow").innerHTML = row(last, true);
    $("#wcount").textContent = `${n} guess${n === 1 ? "" : "es"}`;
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
    const fams = story.filter((s) => s.family);
    const you = G.st.done === "won" ? G.st.guesses.length : null;
    const lessons = [
      `<b>Start wide.</b> It tried ${probes} very different topics before committing to <b>${esc(firstLead?.think.match(/\*\*(.+?)\*\*/)?.[1] || "")}</b>. One number means little until you can compare it.`,
      `<b>Follow the warmth.</b> Each guess was a word close in meaning to its best one or two guesses so far, not a random jump.`,
      skips.length ? `<b>Cold words are clues too.</b> ${skips.length} time${skips.length > 1 ? "s" : ""} it skipped an obvious next word (like <b>${esc(skips[0].skipped.word)}</b>) because it resembled a guess that scored low (<b>${esc(skips[0].skipped.cold)}</b>).`
        : `<b>Cold words are clues too.</b> When a guess came back colder, it stopped exploring in that direction.`,
      reprobes.length ? `<b>Stuck? Change topic.</b> When it circled far from the secret for a while, it tried something new (<b>${esc(reprobes[0].g.word)}</b>) instead of fine-tuning low scores.` : "",
      firstHot ? `<b>Zero in with position.</b> It reached the hot zone on guess ${firstHot.g.n}. After that, every guess aimed to beat its best position.` : "",
      fams.length ? `<b>Hot words come in families.</b> Once it was very close, it tried other forms of its best word (like <b>${esc(fams[0].g.word)}</b>).` : "",
    ];
    app.querySelector(".wm-think").outerHTML = `<section class="wm-summary card">
      <h2>${who} solved it in ${story.length}</h2>
      <p class="muted">${you ? `You: <b>${you}</b> · ${which === "rival" ? "Rival" : "Coach"}: <b>${story.length}</b>${you < story.length ? " · you beat it! 🏆" : you === story.length ? " · a tie!" : ""}` : `The word was <b>${esc(G.p.word)}</b>.`}</p>
      <ol class="wm-lessons">${lessons.filter(Boolean).map((l) => `<li>${l}</li>`).join("")}</ol>
      <div class="row2"><button id="wagain">▶ Watch again</button><button class="primary" id="wback">Back to results</button></div>
    </section>`;
    app.querySelector("#lastbox").classList.add("hide");
    app.querySelector(".wm-actions").classList.add("hide");
    app.querySelector("#wagain").onclick = () => watch(which);
    app.querySelector("#wback").onclick = () => { W.token = {}; showResult(); };
  };
  $("#wpause").onclick = () => {
    W.paused = !W.paused;
    $("#wpause").textContent = W.paused ? "▶ Play" : "⏸ Pause";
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
  // Progress line: closeness of guesses 1, 25%, 50%, 75%, last — without spoiling words.
  const marks = [...new Set([0, 0.25, 0.5, 0.75, 1].map((f) => Math.round((st.guesses.length - 1) * f)))]
    .map((i) => st.guesses.slice(0, i + 1).reduce((b, g) => (g.sim > b.sim ? g : b)))
    .map((g) => warmth(G.p, g).e).join(" → ");
  const r = G.p.rival.length;
  const text = `🌡️ Warmer #${G.no} · solved in ${st.guesses.length}${st.hints ? ` (${st.hints}💡)` : ""}${r ? ` · 🤖 Rival: ${r}${st.guesses.length < r ? " 🏆" : ""}` : ""}\n${marks}`;
  const url = new URL("./", location.href).href;
  try {
    if (navigator.share) await navigator.share({ text, url });
    else { await navigator.clipboard.writeText(`${text}\n${url}`); toast("Copied!", "gold"); }
  } catch {}
}

showHub();
