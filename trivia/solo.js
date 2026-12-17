// Trivia hub + solo modes: Daily Challenge, Quick Play, Survival, Zoom In.
import { sfx, toast, confetti, buzz, modal, isMuted, setMuted } from "../shared/fx.js";
import {
  CATS, CAT_IDS, esc, loadMeta, loadDaily, loadCats, rng, prepare, pickSet, points, TIME_LIMIT,
  getSeen, markSeen, LETTERS, qMedia, ZOOM_MS, catPill, DIFF, preload, preloadQ, choiceBtn, learnMore, factLine, afterRow, bindFeedback, logEvent, localDate, prettyDate,
} from "./common.js";

const app = document.getElementById("app");
bindFeedback(app, (k) => toast(k === "flag" ? "Thanks — we'll check that one" : "Thanks!", "gold"));
const NAME_KEY = "sgr:name";
const DAILY_KEY = "trivia:daily";       // stats + history
const PROGRESS_KEY = "trivia:progress"; // today's daily, mid-game
const SURV_KEY = "trivia:survival-best";
const QUICK_CATS_KEY = "trivia:quick-cats";
const SURVIVAL_LIMIT = 15000;
const ZOOM_KEY = "trivia:zoom-best";

const RULES = `<h2>🧠 How to play Trivia</h2>
<ul>
  <li>Tap the right answer before the timer runs out.</li>
  <li><b>Scoring:</b> 500 for a right answer, up to <b>+500 for speed</b>, and <b>+100 per answer</b> in a 🔥 streak (up to +500).</li>
  <li><b>50:50</b> removes two wrong answers. You get one per game.</li>
  <li><b>📅 Daily Challenge:</b> the same 10 questions for everyone, once a day. Keep your streak alive and compare scores on today's leaderboard.</li>
  <li><b>⚡ Quick Play:</b> 10 questions from the categories you pick.</li>
  <li><b>💀 Survival:</b> keep going until you miss one. Questions get harder as you go.</li>
  <li><b>🔍 Zoom In:</b> 10 picture questions. Each picture starts as an extreme close-up and slowly zooms out to show the whole thing. Guess it while it's still a close-up for up to <b>+1,000</b> bonus (the 🔍 chip counts it down).</li>
  <li><b>🎉 Party:</b> everyone in a lobby answers the same question at once. Fastest right answer scores most.</li>
</ul>
<p class="muted small">Questions are built automatically every night from Wikidata and Wikipedia, so there's always something new. If one looks wrong, Wikipedia probably changed — tap the Wikipedia link to check.</p>`;

const loadJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const saveJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const fmt = (n) => Number(n || 0).toLocaleString("en-US");

// ‹ goes up one level: from the Trivia hub to the games list, from anything else back to the hub.
function header(title = "🧠 Trivia") {
  const inside = title !== "🧠 Trivia";
  return `<header class="topbar">
    ${inside ? `<a class="home" href="./" aria-label="Back to Trivia">‹ <span>Trivia</span></a>`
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

// =====================================================================  HUB
async function showHub() {
  stopTimer();
  document.body.classList.remove("in-game");
  document.title = "Trivia · Nightly Table";
  const today = localDate();
  const stats = loadJSON(DAILY_KEY, {});
  const done = stats.history && stats.history[today];
  const streak = liveStreak(stats);
  const best = loadJSON(SURV_KEY, 0);

  app.innerHTML = `${header()}
    <main class="tv-hub">
      <section class="tv-hero">
        <div class="logo">🧠</div>
        <h1>Trivia</h1>
        <p class="muted">Fresh questions from Wikipedia every night.</p>
      </section>

      <section class="daily-card">
        <div class="daily-head">
          <div><div class="kicker">📅 Daily Challenge · ${prettyDate(today)}</div>
          <div class="daily-sub">10 questions · same for everyone</div></div>
          ${streak ? `<div class="flame" title="Daily streak">🔥<b>${streak}</b></div>` : ""}
        </div>
        ${done ? `
          <div class="daily-done">
            <div class="grid-emoji">${gridEmoji(done.grid)}</div>
            <div><b>${done.correct}/10</b> · ${fmt(done.score)} pts</div>
          </div>
          <div class="row2">
            <button id="share" class="primary">Share result</button>
            <button id="review">Review</button>
          </div>
          <p class="muted small center" id="next-in"></p>`
        : `<button id="daily" class="primary big">${loadJSON(PROGRESS_KEY, {}).date === today ? "Resume today's challenge" : "Play today's challenge"}</button>`}
      </section>

      <section class="modes">
        <button class="mode" id="quick" style="--c1:#7c3aed;--c2:#341670">
          <span class="emoji">⚡</span><span class="name">Quick Play</span><span class="meta">Pick categories · 10 questions</span></button>
        <button class="mode" id="survival" style="--c1:#be123c;--c2:#4c0519">
          <span class="emoji">💀</span><span class="name">Survival</span><span class="meta">${best ? `Your best: ${best} in a row` : "One miss and you're out"}</span></button>
        <a class="mode wide" href="party/" style="--c1:#0d9488;--c2:#063f3a">
          <span class="emoji">🎉</span><span class="name">Party</span><span class="meta">Play with friends in a lobby · add bots</span></a>
        <button class="mode wide" id="zoom" style="--c1:#ea580c;--c2:#5a1d02">
          <span class="emoji">🔍</span><span class="name">Zoom In</span><span class="meta">${loadJSON(ZOOM_KEY, 0) ? `Your best: ${fmt(loadJSON(ZOOM_KEY, 0))} pts` : "A close-up that slowly zooms out · guess it early for big points"}</span></button>
      </section>

      <section class="card board-card">
        <h3>🏆 Today's leaderboard</h3>
        <div id="board"><p class="muted small">Loading…</p></div>
      </section>

      <p class="muted small center foot" id="foot">&nbsp;</p>
    </main>`;

  app.querySelector("#daily")?.addEventListener("click", startDaily);
  app.querySelector("#quick").onclick = showQuickSetup;
  app.querySelector("#survival").onclick = startSurvival;
  app.querySelector("#zoom").onclick = startZoom;
  app.querySelector("#share")?.addEventListener("click", () => shareDaily(today, done));
  app.querySelector("#review")?.addEventListener("click", () => showReview(done));
  if (done) tickNextIn();
  loadMeta().then((m) => {
    const f = app.querySelector("#foot");
    if (f) f.innerHTML = `${fmt(m.total)} questions · updated ${prettyDate(m.updated)}<br>From <a href="https://www.wikidata.org" target="_blank" rel="noopener">Wikidata</a> (CC0), <a href="https://en.wikipedia.org" target="_blank" rel="noopener">Wikipedia</a> (CC BY-SA) &amp; hand-picked questions · <a href="credits.html">Photo credits</a>`;
  }).catch(() => {});
  renderBoard(today, app.querySelector("#board"));
}

function tickNextIn() {
  const el = app.querySelector("#next-in");
  if (!el) return;
  // Next challenge at midnight US Eastern.
  const now = new Date();
  const et = new Date(now.toLocaleString("en-US", { timeZone: "America/New_York" }));
  const ms = (24 * 3600e3) - ((et.getHours() * 3600 + et.getMinutes() * 60 + et.getSeconds()) * 1000);
  const h = Math.floor(ms / 3600e3), m = Math.floor((ms % 3600e3) / 60e3);
  el.textContent = `Next challenge in ${h}h ${m}m`;
  clearTimeout(tickNextIn.t);
  tickNextIn.t = setTimeout(tickNextIn, 30e3);
}

function liveStreak(stats) {
  if (!stats.last) return 0;
  const y = localDate(new Date(Date.now() - 864e5));
  return stats.last === localDate() || stats.last === y ? stats.streak || 0 : 0;
}

const gridEmoji = (g) => [...(g || "")].map((c) => (c === "1" ? "🟩" : c === "0" ? "🟥" : "⬜")).join("");

// =====================================================================  LEADERBOARD
let fb = null;
async function firebase() {
  if (!fb) fb = import("../shared/firebase.js").then(async (m) => ({ ...m, user: await m.getUser() }));
  return fb;
}
const boardPath = (date) => `lobbies/trivia-daily/d-${date}/players`;

async function renderBoard(date, el, highlight) {
  if (!el) return;
  try {
    const f = await firebase();
    const snap = await f.get(f.ref(f.db, boardPath(date)));
    const rows = Object.entries(snap.val() || {}).map(([uid, v]) => ({ uid, ...v }))
      .filter((r) => typeof r.score === "number").sort((a, b) => b.score - a.score || a.at - b.at);
    if (!rows.length) { el.innerHTML = `<p class="muted small">Nobody has played yet today. Be the first!</p>`; return; }
    el.innerHTML = `<ol class="board">${rows.slice(0, 15).map((r, i) => `
      <li class="${r.uid === f.user.uid || r.uid === highlight ? "me" : ""}">
        <span class="rank">${["🥇", "🥈", "🥉"][i] || i + 1}</span>
        <span class="who">${esc(r.name || "Someone")}</span>
        <span class="g">${gridEmoji(r.grid)}</span>
        <b>${fmt(r.score)}</b></li>`).join("")}</ol>`;
  } catch (e) {
    console.warn(e);
    el.innerHTML = `<p class="muted small">Leaderboard is offline right now.</p>`;
  }
}

async function submitScore(date, res) {
  const name = localStorage.getItem(NAME_KEY);
  if (!name) return false;
  try {
    const f = await firebase();
    await f.set(f.ref(f.db, `${boardPath(date)}/${f.user.uid}`), {
      name: name.slice(0, 20), score: res.score, correct: res.correct, grid: res.grid, at: Date.now(),
    });
    return true;
  } catch (e) { console.warn(e); return false; }
}

// =====================================================================  MODES
async function withLoading(fn) {
  app.innerHTML = `${header()}<main class="card"><p>Loading questions…</p></main>`;
  try { await fn(); } catch (e) {
    console.error(e);
    app.innerHTML = `${header()}<main class="card"><p class="error">${esc(e.message || e)}</p><button class="big" id="back">Back</button></main>`;
    app.querySelector("#back").onclick = showHub;
  }
}

function startDaily() {
  withLoading(async () => {
    const date = localDate();
    const daily = await loadDaily().catch(() => ({ days: {} }));
    let set = daily.days && daily.days[date];
    if (!set || set.length < 10) {
      // Generator hasn't prepared today yet: build one deterministically from the bank.
      const bank = await loadCats();
      set = pickSet(bank, 10, { r: rng("daily:" + date) });
    }
    const qs = set.map((q) => prepare(q, rng(date + q.id)));
    const prog = loadJSON(PROGRESS_KEY, {});
    const resume = prog.date === date && Array.isArray(prog.results) ? prog : null;
    play({
      mode: "daily", title: `📅 Daily · ${prettyDate(date)}`, qs, date,
      results: resume ? resume.results : [], i: resume ? resume.results.length : 0,
      score: resume ? resume.score : 0, streak: resume ? resume.streak : 0, fifty: resume ? resume.fifty : true,
    });
  });
}

function showQuickSetup() {
  document.body.classList.remove("in-game");
  let sel = new Set(loadJSON(QUICK_CATS_KEY, CAT_IDS).filter((c) => CATS[c]));
  if (!sel.size) sel = new Set(CAT_IDS);
  const draw = () => {
    app.innerHTML = `${header("⚡ Quick Play")}
      <main class="card">
        <h2>Pick your categories</h2>
        <div class="chips">
          <button class="chip all ${sel.size === CAT_IDS.length ? "on" : ""}" data-all>🎲 Everything</button>
          ${CAT_IDS.map((c) => `<button class="chip ${sel.has(c) ? "on" : ""}" data-c="${c}" style="--c1:${CATS[c].c1};--c2:${CATS[c].c2}">${CATS[c].emoji} ${CATS[c].name}</button>`).join("")}
        </div>
        <button id="go" class="primary big" ${sel.size ? "" : "disabled"}>Start · 10 questions</button>
        <button id="back" class="ghost big">Back</button>
      </main>`;
    app.querySelectorAll("[data-c]").forEach((b) => (b.onclick = () => {
      sfx.tap();
      const c = b.dataset.c;
      if (sel.size === CAT_IDS.length) sel = new Set([c]); // first tap from "everything" = just this one
      else if (sel.has(c)) sel.delete(c); else sel.add(c);
      draw();
    }));
    app.querySelector("[data-all]").onclick = () => { sfx.tap(); sel = new Set(CAT_IDS); draw(); };
    app.querySelector("#back").onclick = showHub;
    app.querySelector("#go").onclick = () => { saveJSON(QUICK_CATS_KEY, [...sel]); startQuick([...sel]); };
  };
  draw();
}

function startQuick(cats) {
  withLoading(async () => {
    const bank = await loadCats(cats);
    const set = pickSet(bank, 15, { cats, seen: getSeen() });
    if (set.length < 10) throw new Error("Not enough questions in those categories yet.");
    play({ mode: "quick", title: "⚡ Quick Play", cats, qs: set.slice(0, 10).map((q) => prepare(q)), spares: set.slice(10).map((q) => prepare(q)) });
  });
}

function startSurvival() {
  withLoading(async () => {
    const bank = await loadCats();
    const seen = getSeen();
    // 5 easy, 10 medium, then hard all the way down.
    const by = (d) => pickSet(bank.filter((q) => q.d === d), d === 3 ? 80 : d === 2 ? 10 : 5, { seen, ramp: false });
    const qs = [...by(1), ...by(2), ...by(3)].map((q) => prepare(q));
    play({ mode: "survival", title: "💀 Survival", qs, limit: SURVIVAL_LIMIT });
  });
}

/** Zoom In: 10 single-picture questions, easy → hard, from every category. */
function startZoom() {
  withLoading(async () => {
    // Only questions where the picture IS the question ("What animal is this?"), not ones the text gives away.
    const bank = (await loadCats()).filter((q) => q.img && !q.ai && !q.grid && q.ni && (q.pk || !q.cur) && q.q.length <= 80
      && !["pk-outlines", "geo-map"].includes(q.t) && !(q.t === "pk-museum" && !q.id.includes(":who-")));
    const set = pickSet(bank, 14, { seen: getSeen() });
    if (set.length < 10) throw new Error("Not enough picture questions yet.");
    play({ mode: "zoom", zoom: true, title: "🔍 Zoom In", qs: set.slice(0, 10).map((q) => prepare(q)), spares: set.slice(10).map((q) => prepare(q)) });
  });
}
/** Zoom In scoring: 500 for a right answer, up to +1,000 while the picture is still zooming out, plus the streak bonus. */
function zoomPoints(ok, ms, streak) {
  if (!ok) return 0;
  const early = Math.max(0, 1 - ms / ZOOM_MS);
  return 500 + Math.round(early * 1000 / 10) * 10 + 100 * Math.min(5, Math.max(0, streak - 1));
}

// =====================================================================  GAME LOOP
let G = null;
let raf = 0, timeoutId = 0;
function stopTimer() { cancelAnimationFrame(raf); clearTimeout(timeoutId); raf = 0; timeoutId = 0; }

function play(opts) {
  G = { i: 0, score: 0, streak: 0, best: 0, results: [], fifty: true, gone: [], limit: TIME_LIMIT, spares: [], ...opts };
  document.title = `${G.title.replace(/^\S+\s/, "")} · Trivia`;
  document.body.classList.add("in-game");
  app.innerHTML = `${header(G.title)}<main id="game"></main>`;
  nextQuestion();
}

async function nextQuestion() {
  stopTimer();
  if (G.i >= G.qs.length) return finish();
  const q = G.qs[G.i];
  G.phase = "load"; G.pick = null; G.gone = [];
  renderQ();
  const ok = await preloadQ(q);
  if (G.qs[G.i] !== q) return;
  if (!ok && !q.ni) {
    // Picture didn't load but the question works as text: ask it without the picture.
    delete q.img; delete q.ci;
    q.q = q.q.replace(/ \((flag )?pictured\)/, "");
  } else if (!ok) {
    // A picture-only question ("Which dog breed is this?"): swap in a spare (or drop it).
    if (G.spares.length) G.qs[G.i] = G.spares.shift(); else G.qs.splice(G.i, 1);
    return nextQuestion();
  }
  preloadQ(G.qs[G.i + 1]); // warm the next one
  G.phase = "q";
  G.start = performance.now();
  if (G.mode === "daily") saveProgress(true);
  renderQ();
  const bar = app.querySelector(".tv-timer i");
  const secs = app.querySelector(".tv-secs");
  const chip = G.zoom ? app.querySelector(".zoom-chip") : null;
  let lastSec = null;
  const frame = () => {
    const left = Math.max(0, G.limit - (performance.now() - G.start));
    if (chip) chip.textContent = `🔍 +${fmt(zoomPoints(true, performance.now() - G.start, 0) - 500)} bonus`;
    if (bar) bar.style.transform = `scaleX(${left / G.limit})`;
    const s = Math.ceil(left / 1000);
    if (secs && s !== lastSec) {
      secs.textContent = s; lastSec = s;
      if (s <= 5 && s > 0) { secs.classList.add("hurry"); sfx.tap(); }
    }
    if (left > 0) raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  timeoutId = setTimeout(() => answer(-1), G.limit);
}

function answer(idx) {
  if (!G || G.phase !== "q") return;
  stopTimer();
  const q = G.qs[G.i];
  const ms = Math.min(G.limit, performance.now() - G.start);
  const ok = idx === q.ans;
  G.streak = ok ? G.streak + 1 : 0;
  G.best = Math.max(G.best, G.streak);
  const pts = G.zoom ? zoomPoints(ok, ms, G.streak) : points(ok, ms, G.limit, G.streak);
  G.score += pts;
  G.pick = idx;
  G.phase = "r";
  G.results.push({ ok, pts, ms, id: q.id, pick: idx });
  logEvent(q.id, "a", ok); // teaches the nightly job how hard this question really is
  if (ok) {
    sfx.score(); buzz(15);
    if (G.streak >= 3) toast(`🔥 ${G.streak} in a row!`, "gold");
  } else { sfx.zero(); buzz([40, 30, 40]); if (idx === -1) toast("⏰ Time's up!", "pink"); }
  if (G.mode === "daily") saveProgress(false);
  renderQ(pts);
}

function advance() {
  if (!G || G.phase !== "r") return;
  sfx.tap();
  const last = G.results[G.results.length - 1];
  if (G.mode === "survival" && !last.ok) return finish();
  G.i++;
  nextQuestion();
}

function useFifty() {
  if (!G || G.phase !== "q" || !G.fifty) return;
  const q = G.qs[G.i];
  if (q.choices.length < 4) return;
  G.fifty = false;
  const wrong = q.choices.map((_, i) => i).filter((i) => i !== q.ans);
  G.gone = wrong.sort(() => Math.random() - 0.5).slice(0, 2);
  sfx.turn();
  renderQ();
}

function saveProgress(openQuestion) {
  // A reload while a question is showing counts as running out of time (no peeking!).
  const results = openQuestion
    ? [...G.results, { ok: false, pts: 0, ms: G.limit, id: G.qs[G.i].id, pick: -1 }]
    : G.results;
  saveJSON(PROGRESS_KEY, { date: G.date, results, score: G.score, streak: openQuestion ? 0 : G.streak, fifty: G.fifty });
}

function renderQ(gained) {
  const el = app.querySelector("#game");
  if (!el) return;
  const q = G.qs[G.i];
  const total = G.mode === "survival" ? null : G.qs.length;
  const reveal = G.phase === "r";
  const loading = G.phase === "load";
  const dots = total ? `<div class="dots">${G.qs.map((_, i) => {
    const r = G.results[i];
    return `<i class="${r ? (r.ok ? "ok" : "no") : i === G.i ? "cur" : ""}"></i>`;
  }).join("")}</div>` : `<div class="surv">💀 <b>${G.results.filter((r) => r.ok).length}</b> in a row</div>`;

  const choice = (c, i) => {
    let cls = "";
    if (reveal) cls = i === q.ans ? "right" : i === G.pick ? "wrong" : "dim";
    else if (G.gone.includes(i)) cls = "gone";
    return choiceBtn(q, c, i, cls, reveal || loading || G.gone.includes(i));
  };

  let dock;
  if (reveal) {
    const last = G.results[G.results.length - 1];
    const lastOne = G.i >= G.qs.length - 1 || (G.mode === "survival" && !last.ok);
    dock = `<div class="reveal-line ${last.ok ? "good" : "bad"}">
        ${last.ok ? `✓ Correct! <b>+${fmt(gained)}</b>${G.streak >= 2 ? ` <span class="streak">🔥${G.streak}</span>` : ""}`
          : last.pick === -1 ? "⏰ Out of time" : "✗ Not quite"}
      </div>
      ${q.note ? `<div class="note">${esc(q.note)}</div>` : ""}
      ${factLine(q)}
      ${afterRow(q)}
      <button id="next" class="primary big">${lastOne ? "See results" : "Next question ›"}</button>`;
  } else {
    dock = `<div class="lifelines">
      <button id="fifty" class="small" ${G.fifty && q.choices.length === 4 && !loading ? "" : "disabled"}>✂️ 50:50</button>
      <span class="muted small">${DIFF[q.d] || ""}</span>
    </div>`;
  }

  el.innerHTML = `
    <div class="screen tv ${reveal ? "revealed" : ""} ${q.ci && !loading ? "pics" : ""}">
      <div class="tv-top">
        ${dots}
        <div class="tv-score">⭐ ${fmt(G.score)}</div>
      </div>
      <div class="tv-timer ${reveal ? "stopped" : ""}"><i style="transform:scaleX(${reveal || loading ? (reveal ? 0 : 1) : Math.max(0, 1 - (performance.now() - G.start) / G.limit)})"></i></div>
      <div class="tv-qcard">
        <div class="tv-meta">${catPill(q.c)}${total ? `<span class="muted small">${G.i + 1} / ${total}</span>` : ""}
          <span class="tv-secs">${reveal ? "" : Math.ceil(G.limit / 1000)}</span></div>
        ${!reveal ? qMedia(q, { loading, zoom: G.zoom, elapsed: G.phase === "q" ? performance.now() - G.start : 0 }) : ""}
        <div class="tv-qtext ${q.q.length > 140 ? "long" : ""}">${loading && !q.img && !q.grid ? "" : esc(q.q)}</div>
      </div>
      <div class="tv-choices n${q.choices.length}">${loading && q.ci ? "" : q.choices.map(choice).join("")}</div>
      <div class="tv-dock">${dock}</div>
    </div>`;

  el.querySelectorAll(".choice").forEach((b) => (b.onclick = () => answer(+b.dataset.i)));
  el.querySelector("#fifty")?.addEventListener("click", useFifty);
  el.querySelector("#next")?.addEventListener("click", advance);
  if (reveal) el.querySelector(".choice.right")?.classList.add("pop");
}

addEventListener("keydown", (e) => {
  if (!G || !app.querySelector("#game")) return;
  const k = e.key.toLowerCase();
  const idx = { 1: 0, 2: 1, 3: 2, 4: 3, a: 0, b: 1, c: 2, d: 3 }[k];
  if (G.phase === "q" && idx != null && idx < G.qs[G.i].choices.length && !G.gone.includes(idx)) answer(idx);
  else if (G.phase === "r" && (k === "enter" || k === " ")) { e.preventDefault(); advance(); }
});

// =====================================================================  RESULTS
function finish() {
  stopTimer();
  markSeen(G.results.map((r) => r.id));
  const correct = G.results.filter((r) => r.ok).length;
  if (G.mode === "daily") return finishDaily(correct);
  document.body.classList.remove("in-game");

  let headline, extra = "";
  if (G.mode === "survival") {
    const best = loadJSON(SURV_KEY, 0);
    const isBest = correct > best;
    if (isBest) { saveJSON(SURV_KEY, correct); setTimeout(() => { confetti(200); sfx.win(); }, 200); }
    else sfx.lose();
    headline = `<div class="big-num">${correct}</div><div class="muted">${correct === 0 ? "Ouch — first question! Try again?" : `in a row${isBest && best ? " — new personal best!" : isBest ? "!" : ` · your best is ${best}`}`}</div>`;
  } else {
    if (G.mode === "zoom") {
      const best = loadJSON(ZOOM_KEY, 0);
      if (G.score > best) { saveJSON(ZOOM_KEY, G.score); if (best) toast("🔍 New Zoom In best!", "gold"); }
    }
    if (correct >= 8) { confetti(180); sfx.win(); } else sfx.score();
    headline = `<div class="big-num">${fmt(G.score)}</div><div class="muted">points · ${correct}/10 right · best streak ${G.best}</div>`;
    extra = `<div class="grid-emoji center">${gridEmoji(G.results.map((r) => (r.ok ? 1 : 0)).join(""))}</div>`;
  }
  app.innerHTML = `${header(G.title)}
    <main class="card result">
      <h2>${G.mode === "survival" ? "💀 Game over" : correct >= 8 ? "🏆 Brilliant!" : correct >= 5 ? "👏 Nice work!" : "📚 Good try!"}</h2>
      ${headline}${extra}
      <div class="row2">
        <button id="again" class="primary">Play again</button>
        ${G.mode === "quick" ? `<button id="cats">Categories</button>` : `<button id="home">Trivia home</button>`}
      </div>
      <button id="review" class="ghost big">Review answers</button>
    </main>`;
  const mode = G.mode, cats = G.cats, results = G.results, qs = G.qs;
  app.querySelector("#again").onclick = () => (mode === "quick" ? startQuick(cats) : mode === "zoom" ? startZoom() : startSurvival());
  app.querySelector("#cats")?.addEventListener("click", showQuickSetup);
  app.querySelector("#home")?.addEventListener("click", showHub);
  app.querySelector("#review").onclick = () => showReview({ results, qs }, () => finishBack(mode, cats));
  G = null;
}
const finishBack = (mode, cats) => (mode === "quick" ? showQuickSetup() : showHub());

function finishDaily(correct) {
  const date = G.date;
  const grid = G.results.map((r) => (r.ok ? 1 : 0)).join("");
  const res = { score: G.score, correct, grid, best: G.best, results: G.results, qs: G.qs };
  const stats = loadJSON(DAILY_KEY, {});
  stats.history = stats.history || {};
  if (!stats.history[date]) {
    const y = localDate(new Date(Date.now() - 864e5));
    stats.streak = stats.last === y ? (stats.streak || 0) + 1 : 1;
    stats.bestStreak = Math.max(stats.bestStreak || 0, stats.streak);
    stats.last = date;
    stats.played = (stats.played || 0) + 1;
    stats.history[date] = res;
    // Keep the last 60 days.
    for (const k of Object.keys(stats.history).sort().slice(0, -60)) delete stats.history[k];
    saveJSON(DAILY_KEY, stats);
  }
  localStorage.removeItem(PROGRESS_KEY);
  G = null;
  if (correct >= 8) { confetti(200); sfx.win(); } else sfx.score();
  showDailyResult(date, stats.history[date], stats);
}

function showDailyResult(date, res, stats) {
  document.body.classList.remove("in-game");
  const hist = Object.values(stats.history || {});
  const avg = hist.length ? Math.round(hist.reduce((a, h) => a + h.correct, 0) / hist.length * 10) / 10 : 0;
  const name = localStorage.getItem(NAME_KEY) || "";
  app.innerHTML = `${header(`📅 Daily · ${prettyDate(date)}`)}
    <main class="card result">
      <h2>${res.correct >= 8 ? "🏆 Brilliant!" : res.correct >= 5 ? "👏 Nice work!" : "📚 Good try!"}</h2>
      <div class="big-num">${fmt(res.score)}</div>
      <div class="muted">points · ${res.correct}/10 right</div>
      <div class="grid-emoji center">${gridEmoji(res.grid)}</div>
      <div class="stats">
        <div><b>${stats.played || 1}</b><span>played</span></div>
        <div><b>🔥${stats.streak || 1}</b><span>streak</span></div>
        <div><b>${stats.bestStreak || 1}</b><span>best streak</span></div>
        <div><b>${avg}</b><span>avg right</span></div>
      </div>
      <button id="share" class="primary big">Share result</button>
      <div class="namebox ${name ? "hide" : ""}">
        <label>Your name for the leaderboard<input id="name" maxlength="20" value="${esc(name)}" placeholder="e.g. Scott"></label>
        <button id="savename">Add me</button>
      </div>
      <h3>🏆 Today's leaderboard</h3>
      <div id="board"><p class="muted small">Loading…</p></div>
      <div class="row2">
        <button id="review">Review answers</button>
        <button id="home">Trivia home</button>
      </div>
    </main>`;
  const boardEl = app.querySelector("#board");
  const post = () => submitScore(date, res).then(() => renderBoard(date, boardEl));
  if (name) post(); else renderBoard(date, boardEl);
  app.querySelector("#savename").onclick = () => {
    const n = app.querySelector("#name").value.trim().slice(0, 20);
    if (!n) return;
    localStorage.setItem(NAME_KEY, n);
    app.querySelector(".namebox").classList.add("hide");
    post();
  };
  app.querySelector("#share").onclick = () => shareDaily(date, res);
  app.querySelector("#review").onclick = () => showReview(res, () => showDailyResult(date, res, loadJSON(DAILY_KEY, stats)));
  app.querySelector("#home").onclick = showHub;
}

async function shareDaily(date, res) {
  const text = `🧠 Nightly Table Trivia · ${prettyDate(date)}\n${gridEmoji(res.grid)} ${res.correct}/10\n⭐ ${fmt(res.score)} pts`;
  const url = new URL("./", location.href).href;
  try {
    if (navigator.share) await navigator.share({ text, url });
    else { await navigator.clipboard.writeText(`${text}\n${url}`); toast("Copied!", "gold"); }
  } catch {}
}

function showReview(res, back = showHub) {
  document.body.classList.remove("in-game");
  const qs = res.qs || [];
  app.innerHTML = `${header("📝 Review")}
    <main class="card review">
      ${qs.map((q, i) => {
        const r = res.results[i];
        if (!r) return "";
        return `<div class="rv ${r.ok ? "ok" : "no"}">
          <div class="rv-head">${catPill(q.c)}<span>${r.ok ? `✓ +${fmt(r.pts)}` : "✗"}</span></div>
          ${q.img ? `<img class="rv-img" src="${esc(q.img)}" alt="" loading="lazy">` : ""}
          <div class="rv-q">${esc(q.q)}</div>
          <div class="rv-a">✓ ${esc(q.choices[q.ans])}${!r.ok && r.pick >= 0 ? ` <span class="muted">· you said ${esc(q.choices[r.pick])}</span>` : ""}</div>
          ${q.note ? `<div class="note">${esc(q.note)}</div>` : ""}
          ${factLine(q)}
          ${afterRow(q)}
        </div>`;
      }).join("")}
      <button id="back" class="primary big">Done</button>
    </main>`;
  app.querySelector("#back").onclick = back;
  scrollTo(0, 0);
}

showHub();
