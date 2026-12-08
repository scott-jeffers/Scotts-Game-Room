// Back Room — solo hub, Free Run and Daily. Firebase is only used for the Daily leaderboard.
import * as L from "./logic.js";
import { cardHTML, charTile, bigChar, bigItem, itemTile, esc, upgradeLine, sellPrice, famChip } from "./cards.js";
import { chipSVG, portrait } from "./art.js";
import { sfx as baseSfx, toast, confetti, buzz, modal, isMuted, setMuted } from "../shared/fx.js";

const app = document.getElementById("app");
const K = { free: "backroom:free", daily: "backroom:daily", stats: "backroom:stats", prefs: "backroom:prefs", name: "sgr:name", history: "backroom:history" };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const fmt = (n) => {
  n = Math.floor(n || 0);
  if (Math.abs(n) >= 1e7) return (n / 1e6).toFixed(n >= 1e8 ? 0 : 1).replace(/\.0$/, "") + "M";
  return n.toLocaleString("en-US");
};
const fmtM = (m) => (Number.isInteger(m) ? String(m) : m < 100 ? m.toFixed(1).replace(/\.0$/, "") : fmt(m));
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const prettyDate = (s) => new Date(s + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

let prefs = { speed: 1, four: false, hints: true, ...load(K.prefs, {}) };
prefs.seen = prefs.seen || {};
const setPref = (k, v) => { prefs[k] = v; save(K.prefs, prefs); applyPrefs(); };
function applyPrefs() {
  document.documentElement.style.setProperty("--speed", String(1 / prefs.speed));
  document.body.classList.toggle("four", !!prefs.four);
}
applyPrefs();
const wait = (ms) => new Promise((r) => setTimeout(r, ms / prefs.speed));
let skipping = false;
const beat = (ms) => (skipping ? Promise.resolve() : wait(ms));

// ------------------------------------------------------------------ sound
let ac = null;
function actx() {
  if (isMuted()) return null;
  try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === "suspended") ac.resume(); return ac; } catch { return null; }
}
function tone(f, dur = 0.08, type = "triangle", vol = 0.1, delay = 0, slide = 0) {
  const a = actx(); if (!a) return;
  const t = a.currentTime + delay, o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(f * slide, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.02);
}
const sfx = {
  ...baseSfx,
  select: () => tone(880, 0.04, "triangle", 0.05),
  chip: (i) => { tone(520 * Math.pow(1.06, Math.min(i, 24)), 0.07, "triangle", 0.09); tone(1600 * Math.pow(1.06, Math.min(i, 24)), 0.03, "square", 0.02); },
  mult: (i) => tone(330 * Math.pow(1.06, Math.min(i, 24)), 0.11, "sawtooth", 0.05, 0, 1.4),
  xmult: () => { tone(90, 0.28, "sine", 0.35, 0, 0.6); tone(180, 0.18, "square", 0.05, 0.02, 0.5); buzz(25); },
  money: () => { tone(1318, 0.07, "square", 0.05); tone(1760, 0.12, "square", 0.05, 0.07); },
  shatter: () => { for (let i = 0; i < 5; i++) tone(2400 + i * 300, 0.05, "square", 0.03, i * 0.02); },
  total: () => { tone(392, 0.12, "triangle", 0.1); tone(523, 0.12, "triangle", 0.1, 0.08); tone(784, 0.25, "triangle", 0.12, 0.16); },
};

// ------------------------------------------------------------------ header
function showHelp() {
  const m = sheet(`${RULES}
    <div class="switch" style="border:0"><span>Show hints<br><small class="muted">Tips that point things out as you play</small></span><input type="checkbox" id="hintsw" ${prefs.hints ? "checked" : ""}></div>
    <button class="primary big" data-x>Got it</button>`);
  m.querySelector("#hintsw").addEventListener("change", (e) => { setHints(e.target.checked); });
}
function setHints(on) {
  prefs.hints = on;
  if (on) prefs.seen = {};
  save(K.prefs, prefs);
  if (!on) clearCoach(); else maybeCoach();
}
function header(title = "Back Room", back = "../", backLabel = "Games") {
  return `<header class="topbar">
    <a class="home" href="${back}" data-nav aria-label="Back">‹ <span>${backLabel}</span></a>
    <div class="title">${title}</div>
    <div class="extra">
      <button class="icon" data-help aria-label="How to play">?</button>
      <button class="icon" data-mute aria-label="Sound">${isMuted() ? "🔇" : "🔊"}</button>
    </div>
  </header>`;
}
const RULES = `<h2>How to play Back Room</h2>
<ul>
  <li>Each round you hold 8 cards and get <b>4 hands</b> and <b>3 discards</b> to score at least the target.</li>
  <li>Play 1 to 5 cards. The best poker hand among them scores: <b style="color:var(--chips)">chips</b> × <b style="color:var(--mult)">mult</b>.</li>
  <li>Only the cards that make the hand add their chips. A, K, Q, J are worth 11, 10, 10, 10.</li>
  <li><b>Regulars</b> (up to 5) add chips, mult or <b style="color:var(--xmult)">× mult</b>. They score left to right, so multipliers go on the right. New ones sit in the best spot for you.</li>
  <li>Hands level up in <b>families</b>: Pairs (Pair, Two Pair), Three of a Kind+ (Three of a Kind, Full House, Four and Five of a Kind), Straights, Flushes. After each round the house lets you level one. At levels 3, 5, 8 and 12 a family earns <b>mastery</b>: ×1.5, ×2, ×3, ×4.</li>
  <li>Spend money in the shop on regulars, Tips, Tricks, card packs and <b>House Perks</b> (permanent upgrades). You earn $1 interest for every $5 you keep (up to $5).</li>
  <li>The <b>Card Table</b> in every shop gives you one free change to your deck: cut a card, dye 2 cards a new suit, nudge a rank up or down, or add a plain card. Each extra change costs $1.</li>
  <li>Tricks work in a round on cards in your hand, or in the shop on 8 cards dealt from your deck.</li>
  <li><b>Stone</b> cards match each other: two Stones are a Pair. <b>Gold</b> cards pay $1 every time you play a hand while they stay in your hand.</li>
  <li><b>High Roller</b> rounds (3, 6 and 8) add a twist, shown before you play.</li>
  <li><b>Free Run</b>: practise, retry lost rounds, try decks and stakes. <b>Daily</b>: one attempt, same deal for everyone.</li>
  <li><b>Played Balatro?</b> Regulars are Jokers, Tips are Planet cards, Tricks are Tarot cards, House Perks are Vouchers, stakes are stakes.</li>
</ul>`;
app.addEventListener("click", (e) => {
  if (e.target.closest("[data-help]")) showHelp();
  const m = e.target.closest("[data-mute]");
  if (m) { setMuted(!isMuted()); m.textContent = isMuted() ? "🔇" : "🔊"; }
  const nav = e.target.closest("[data-nav]");
  if (nav && nav.getAttribute("href") === "#hub") { e.preventDefault(); showHub(); }
});

// ------------------------------------------------------------------ state
let run = null;       // the run being played
let slot = null;      // "free" | "daily"
let sel = [];         // selected card ids, in tap order
let busy = false;     // animation in progress
let armed = null;     // index of a Trick waiting for cards
let lastPlay = null;  // last scoring result (for the breakdown)

function persist() {
  if (!run) return;
  if (slot === "daily") { const d = load(K.daily, {}); d.run = run; save(K.daily, d); }
  else save(K.free, run);
}
const reachedOf = (r) => (r.over && r.over.won ? r.round : r.round - 1);
function bumpStats(r) {
  const s = load(K.stats, { runs: 0, wins: 0, bestRound: 0, bestHand: null });
  s.runs++;
  const won = r.over && r.over.won, standard = r.length !== "quick" && !r.sandbox && !(r.mode === "free" && (r.startRound || 1) > 1);
  if (won) s.wins++;
  s.bestRound = Math.max(s.bestRound || 0, reachedOf(r));
  if (r.stats.best && (!s.bestHand || r.stats.best.score > s.bestHand.score)) s.bestHand = { score: r.stats.best.score, type: r.stats.best.type };
  if (won && standard) { s.wonStandard = true; s.stakeWon = Math.max(s.stakeWon || 0, r.stake || 1); }
  save(K.stats, s);
  // history: newest first, last 30
  const h = load(K.history, []);
  h.unshift({ ts: Date.now(), mode: r.mode, seed: r.seed, deck: r.deckId, stake: r.stake || 1, round: reachedOf(r), won: !!won,
    best: r.stats.best ? r.stats.best.score : 0, hand: r.stats.best ? r.stats.best.type : null, chars: r.chars.map((c) => c.id + (c.ed ? ":" + c.ed : "")) });
  save(K.history, h.slice(0, 30));
  postRunSummary(r);
}
/** Which decks and stakes this player has opened up. */
function unlocks() {
  const s = load(K.stats, {});
  return {
    deck: (id) => { const u = L.DECKS[id].unlock; if (!u) return true; if (id === "gold") return (s.bestRound || 0) >= 5; if (id === "twotone") return !!s.wonStandard; if (id === "nofaces") return (s.stakeWon || 0) >= 2; return false; },
    stake: (n) => n <= (s.stakeWon || 0) + 1,
  };
}
/** Anonymous run summary for tuning (no names, no seeds tied to people). */
async function postRunSummary(r) {
  if (r.sandbox) return;
  try {
    const f = await firebase();
    const d = new Date(), month = `m-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    await f.push(f.ref(f.db, `lobbies/backroom-stats/${month}/runs`), {
      v: 2, mode: r.mode, len: r.length, deck: r.deckId, stake: r.stake || 1, round: reachedOf(r), won: !!(r.over && r.over.won),
      best: r.stats.best ? r.stats.best.score : 0, chars: r.chars.map((c) => c.id + (c.ed ? ":" + c.ed : "")),
      hands: r.stats.hands, levels: r.levels, perks: r.perks || [], rounds: r.stats.rounds.map((x) => [x.round, x.score, x.target]), ts: Date.now(),
    });
  } catch {}
}
function showHistory() {
  const h = load(K.history, []);
  const rows = h.map((x) => `<li><span class="hd">${x.won ? "🏆" : `Rd ${x.round}`}</span><span><b>${esc(L.DECKS[x.deck || "classic"].name)}</b>${x.stake > 1 ? ` · ${esc(L.STAKES[x.stake - 1].name)}` : ""}${x.mode === "daily" ? " · Daily" : ""}<br>
    <small class="muted">${new Date(x.ts).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · best ${fmt(x.best)}${x.hand ? ` ${esc(L.HANDS[x.hand].name)}` : ""} · ${x.chars.map((c) => esc(L.CHARACTERS[c.split(":")[0]]?.name.replace(/^The /, "") || "")).join(", ") || "no regulars"}</small></span></li>`).join("");
  sheet(`<h3 style="color:var(--brass-2)">Your last runs</h3>${h.length ? `<ol class="history">${rows}</ol>` : `<p class="muted">No finished runs yet.</p>`}<button class="primary big" data-x>Close</button>`);
}

// ------------------------------------------------------------------ hub
function fanHTML() {
  const cs = [{ r: 14, s: "S" }, { r: 13, s: "H" }, { r: 12, s: "D" }, { r: 11, s: "C" }, { r: 10, s: "H" }];
  return cs.map((c, i) => cardHTML(c).replace('class="pc', `style="transform:translateX(-50%) rotate(${(i - 2) * 11}deg)" class="pc`)).join("");
}
function showHub() {
  clearCoach();
  document.body.classList.remove("in-game");
  document.title = "Back Room · Nightly Table";
  run = null; slot = null;
  const free = load(K.free, null);
  const freeLive = free && (free.phase === "play" || free.phase === "shop" || free.phase === "pick");
  const d = load(K.daily, {});
  const dToday = d.date === today() ? d : null;
  const dState = !dToday ? "new" : dToday.result ? "done" : "live";
  const st = load(K.stats, { runs: 0, wins: 0, bestRound: 0, bestHand: null });
  app.innerHTML = `${header()}
  <main class="br-hub">
    <section class="br-hero"><div class="fan">${fanHTML()}</div><h1>Back Room</h1><p class="tag">Poker hands, rotten odds, ridiculous scores.</p></section>
    ${freeLive ? `<button class="mode-btn" id="resume"><span class="ic">▶</span><span><b>Continue Free Run</b><small>Round ${free.round} · $${free.money} · seed ${esc(free.seed)}</small></span><span class="go">›</span></button>` : ""}
    <button class="mode-btn" id="free"><span class="ic">♠</span><span><b>Free Run</b><small>Unranked · unlimited tries · testing switches</small></span><span class="go">›</span></button>
    <button class="mode-btn" id="daily"><span class="ic" style="color:#c8242f">♦</span><span><b>Daily</b><small>${
      dState === "done" ? `Done today: reached round ${dToday.result.round} · best hand ${fmt(dToday.result.best)}`
      : dState === "live" ? `In progress: round ${dToday.run.round}. One attempt a day.`
      : `${prettyDate(today())} · same deal for everyone · one attempt`}</small></span><span class="go">›</span></button>
    <button class="mode-btn" disabled><span class="ic">♣</span><span><b>Play with friends</b><small>Same deal, shared draft, 3 lives · coming next</small></span><span class="go"></span></button>
    <section class="panel" id="statsp"><div class="statrow">
      <div><b class="num">${st.runs || 0}</b><span>runs</span></div>
      <div><b class="num">${st.bestRound || 0}</b><span>best round</span></div>
      <div><b class="num">${st.bestHand ? fmt(st.bestHand.score) : "–"}</b><span>best hand</span></div></div>
      <div class="btns2"><button class="ghost" id="hist">Your run history ›</button><a class="ghost btnlink" href="stats.html">How everyone plays ›</a></div></section>
    <section class="panel"><h3>Today's Daily leaderboard</h3><div id="board"><p class="muted small">Loading…</p></div></section>
    <section class="panel"><h3>Settings</h3>
      <div class="switch"><span>Show hints<br><small class="muted">Pointers for new players; turning it back on replays them</small></span><input type="checkbox" id="hintshub" ${prefs.hints ? "checked" : ""}></div>
      <div class="switch"><span>Four-colour deck<br><small class="muted">Blue ♦ and green ♣</small></span><input type="checkbox" id="four" ${prefs.four ? "checked" : ""}></div>
      <div class="switch" style="border:0"><span>Animation speed</span><div class="seg" id="speed" style="width:150px">${[1, 2, 4].map((v) => `<button data-v="${v}" class="${prefs.speed === v ? "on" : ""}">${v}x</button>`).join("")}</div></div>
    </section>
  </main>`;
  app.querySelector("#resume")?.addEventListener("click", () => { slot = "free"; run = L.migrate(free); startGame(); });
  app.querySelector("#hist").addEventListener("click", showHistory);
  app.querySelector("#free").addEventListener("click", showSetup);
  app.querySelector("#daily").addEventListener("click", () => {
    if (dState === "done") return showDailyResult(dToday);
    slot = "daily";
    if (dState === "live") run = L.migrate(dToday.run);
    else {
      run = L.newRun({ seed: `D-${today()}`, mode: "daily", endless: true });
      save(K.daily, { date: today(), run, result: null });
    }
    startGame();
  });
  app.querySelector("#four").addEventListener("change", (e) => setPref("four", e.target.checked));
  app.querySelector("#hintshub").addEventListener("change", (e) => setHints(e.target.checked));
  app.querySelectorAll("#speed button").forEach((b) => b.addEventListener("click", () => {
    setPref("speed", Number(b.dataset.v)); app.querySelectorAll("#speed button").forEach((x) => x.classList.toggle("on", x === b));
  }));
  renderBoard(today(), app.querySelector("#board"));
}

// ------------------------------------------------------------------ Daily leaderboard
let fb = null;
async function firebase() {
  if (!fb) fb = import("../shared/firebase.js").then(async (m) => ({ ...m, user: await m.getUser() }));
  return fb;
}
const boardPath = (date) => `lobbies/backroom-daily/d-${date}/players`;
async function renderBoard(date, el) {
  if (!el) return;
  try {
    const f = await firebase();
    const snap = await f.get(f.ref(f.db, boardPath(date)));
    const rows = Object.entries(snap.val() || {}).map(([uid, v]) => ({ uid, ...v }))
      .sort((a, b) => b.round - a.round || b.best - a.best);
    if (!rows.length) { el.innerHTML = `<p class="muted small">No one has finished today's Daily yet.</p>`; return; }
    el.innerHTML = `<ol class="board">${rows.slice(0, 15).map((r, i) => `<li class="${r.uid === f.user.uid ? "me" : ""}">
      <span class="rk">${i + 1}</span><span>${esc(r.name || "Player")}</span><span class="num">Rd ${r.round} · ${fmt(r.best)}</span></li>`).join("")}</ol>`;
  } catch { el.innerHTML = `<p class="muted small">The leaderboard is offline right now.</p>`; }
}
async function submitDaily(date, result) {
  const name = (localStorage.getItem(K.name) || "").trim();
  if (!name) return false;
  try {
    const f = await firebase();
    await f.set(f.ref(f.db, `${boardPath(date)}/${f.user.uid}`), { name: name.slice(0, 20), round: result.round, best: result.best, ts: Date.now() });
    return true;
  } catch { return false; }
}
function showDailyResult(d) {
  const r = d.result;
  overlay(`<h2>Today's Daily</h2>
    <div class="big-score num">Round ${r.round}</div>
    <div class="sub">Best hand ${fmt(r.best)}${r.hand ? ` · ${esc(L.HANDS[r.hand].name)}` : ""}</div>
    <h3 style="color:var(--brass-2);margin:.6rem 0 .3rem">Leaderboard</h3><div id="board2"><p class="muted small">Loading…</p></div>
    <p class="muted small center">A new Daily deals at midnight. Practise in Free Run meanwhile.</p>
    <button class="primary big" data-close>Back</button>`, { onClose: () => {} });
  renderBoard(d.date, document.querySelector("#board2"));
}

// ------------------------------------------------------------------ Free Run setup
function showSetup() {
  document.body.classList.remove("in-game");
  const o = { seedMode: "random", seed: "", length: "standard", endless: false, startRound: 1, money: "", sandbox: false, breakdown: false, deck: "classic", stake: 1, ...load("backroom:setup", {}) };
  const U = unlocks();
  if (!U.deck(o.deck)) o.deck = "classic";
  if (!U.stake(o.stake)) o.stake = 1;
  const seg = (key, opts) => `<div class="seg" data-seg="${key}">${opts.map(([v, l]) => `<button data-v="${v}" class="${o[key] === v ? "on" : ""}">${l}</button>`).join("")}</div>`;
  app.innerHTML = `${header("Free Run", "#hub", "Back")}
  <main class="br-hub setup">
    <section class="panel"><div class="kicker">Unranked</div><h3 style="margin-top:.2rem">Free Run</h3>
      <p class="muted small" style="margin:.2rem 0 0">Play as often as you like. Losing a round lets you retry it. Nothing here touches the Daily.</p></section>
    <section class="panel">
      <label>Deal${seg("seedMode", [["random", "Random"], ["daily", "Today's Daily"], ["typed", "Typed seed"]])}</label>
      <label id="seedrow" style="${o.seedMode === "typed" ? "" : "display:none"}">Seed<input type="text" id="seed" maxlength="24" value="${esc(o.seed)}" placeholder="e.g. 7K2QHX" autocapitalize="characters"></label>
      <label>Length${seg("length", [["quick", "Quick · 5 rounds"], ["standard", "Standard · 8"]])}</label>
      <div class="switch"><span>Endless<br><small>Keep going after the last round</small></span><input type="checkbox" data-sw="endless" ${o.endless ? "checked" : ""}></div>
    </section>
    <section class="panel"><h3>Deck</h3><div class="decks" id="decks">${Object.entries(L.DECKS).map(([id, d]) => `<button class="deckopt ${o.deck === id ? "on" : ""}" data-deck="${id}" ${U.deck(id) ? "" : "disabled"}>
      <span class="dk dk-${id}"></span><span><b>${esc(d.name)}</b><small>${U.deck(id) ? esc(d.desc) : `🔒 ${esc(d.unlock)}`}</small></span></button>`).join("")}</div></section>
    <section class="panel"><h3>Stake</h3><div class="stakes" id="stakes">${L.STAKES.map((st, i) => `<button class="stakeopt s${i + 1} ${o.stake === i + 1 ? "on" : ""}" data-stake="${i + 1}" ${U.stake(i + 1) ? "" : "disabled"} title="${esc(st.desc)}"><i></i></button>`).join("")}</div>
      <p class="muted small" id="stakedesc" style="margin:.5rem 0 0">${esc(L.STAKES[o.stake - 1].name)}: ${esc(L.STAKES[o.stake - 1].desc)}${o.stake < L.STAKES.length ? ` Win a Standard run here to unlock the next.` : ""}</p></section>
    <section class="panel"><h3>Testing switches</h3>
      <div class="row2"><label>Start at round<input type="number" id="startRound" min="1" max="30" value="${o.startRound}"></label>
      <label>Starting money<input type="number" id="money" min="0" max="999" value="${o.money}" placeholder="deck default"></label></div>
      <div class="switch"><span>Sandbox<br><small>Shop is free; add any Character or item</small></span><input type="checkbox" data-sw="sandbox" ${o.sandbox ? "checked" : ""}></div>
      <div class="switch" style="border:0"><span>Score breakdown<br><small>Step-by-step maths after every hand</small></span><input type="checkbox" data-sw="breakdown" ${o.breakdown ? "checked" : ""}></div>
    </section>
    <button class="primary big" id="go">Deal me in</button>
  </main>`;
  app.querySelectorAll("[data-seg]").forEach((g) => g.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    o[g.dataset.seg] = b.dataset.v;
    g.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    app.querySelector("#seedrow").style.display = o.seedMode === "typed" ? "" : "none";
  }));
  app.querySelectorAll("[data-sw]").forEach((i) => i.addEventListener("change", () => { o[i.dataset.sw] = i.checked; }));
  app.querySelector("#decks").addEventListener("click", (e) => { const b = e.target.closest("[data-deck]"); if (!b || b.disabled) return; o.deck = b.dataset.deck; app.querySelectorAll(".deckopt").forEach((x) => x.classList.toggle("on", x === b)); });
  app.querySelector("#stakes").addEventListener("click", (e) => { const b = e.target.closest("[data-stake]"); if (!b || b.disabled) return; o.stake = Number(b.dataset.stake);
    app.querySelectorAll(".stakeopt").forEach((x) => x.classList.toggle("on", x === b));
    app.querySelector("#stakedesc").textContent = `${L.STAKES[o.stake - 1].name}: ${L.STAKES[o.stake - 1].desc}`; });
  app.querySelector("#go").addEventListener("click", () => {
    o.seed = app.querySelector("#seed").value.trim().toUpperCase();
    o.startRound = Math.max(1, Math.min(30, Number(app.querySelector("#startRound").value) || 1));
    const mv = app.querySelector("#money").value.trim();
    o.money = mv === "" ? "" : Math.max(0, Math.min(999, Number(mv) || 0));
    save("backroom:setup", o);
    const seed = o.seedMode === "daily" ? `D-${today()}` : o.seedMode === "typed" && o.seed ? o.seed : L.randomSeed();
    run = L.newRun({ seed, mode: "free", length: o.length, endless: o.endless, startRound: o.startRound, money: o.money === "" ? undefined : o.money,
      sandbox: o.sandbox, breakdown: o.breakdown, deck: o.deck, stake: o.stake });
    run.startRound = o.startRound;
    slot = "free";
    persist();
    startGame();
  });
}

// ------------------------------------------------------------------ overlays
function overlay(html, { onClose, cls = "" } = {}) {
  closeOverlay(); clearCoach();
  const el = document.createElement("div");
  el.className = "overlay";
  el.innerHTML = `<div class="box ${cls}">${html}</div>`;
  el.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) { closeOverlay(); onClose && onClose(); } });
  document.body.appendChild(el);
  return el;
}
function closeOverlay() { document.querySelectorAll(".overlay").forEach((o) => o.remove()); }
function sheet(html) {
  document.querySelectorAll(".modal").forEach((m) => m.remove());
  clearCoach();
  const m = document.createElement("div");
  m.className = "modal";
  m.innerHTML = `<div class="sheet detail">${html}</div>`;
  m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-x]")) { m.remove(); setTimeout(maybeCoach, 50); } });
  document.body.appendChild(m);
  return m;
}
const closeSheet = () => document.querySelectorAll(".modal").forEach((m) => m.remove());

// ------------------------------------------------------------------ game shell
function startGame() {
  document.body.classList.add("in-game");
  sel = []; armed = null; busy = false;
  route();
}
function route() {
  if (!run) return showHub();
  if (run.phase === "pick") { renderPlay(); return showPick(); }
  if (run.phase === "play") return renderPlay();
  if (run.phase === "shop") return renderShop();
  if (run.phase === "won") { renderPlay(true); return showOver(); }
  if (run.phase === "over") { renderPlay(true); return showOver(); }
}
const modeLabel = () => (slot === "daily" ? "Daily" : "Free Run");

function hudHTML() {
  const R = run.rnd;
  const tw = R && R.twist;
  const hr = L.isHighRoller(run, run.round);
  const of = run.endless || run.round > L.lastRound(run) ? "" : `<span class="of">of ${L.lastRound(run)}</span>`;
  return `<div class="placard">
    <div class="rd"><span class="lbl">Round</span><b class="num">${run.round}</b>${of}${hr ? `<span class="hr">High Roller</span>` : ""}</div>
    <div class="cash" id="cash">${chipSVG("#d4a64a", "$", "#3a2604")}<b class="num" id="money">$${run.money}</b></div>
  </div>
  ${tw ? `<div class="twist"><b>${esc(L.TWISTS[tw.id].name)}</b> ${esc(L.TWISTS[tw.id].desc(tw))}</div>` : ""}`;
}
function chipStack(n, color, max = 6) {
  const k = Math.min(n, max);
  return Array.from({ length: k }, (_, i) => `<i class="ck ${color}" style="--i:${i}"></i>`).join("");
}
function tableHTML() {
  const R = run.rnd;
  const target = R ? R.target : L.targetFor(run, run.round);
  const score = R ? R.score : 0;
  const pct = Math.min(100, (100 * score) / target);
  const plays = R ? R.plays - R.playsUsed : 0, discs = R ? R.discards : 0;
  const ticks = Array.from({ length: 40 }, (_, i) => {
    const a = (i / 40) * Math.PI * 2, r1 = i % 10 ? 49 : 47.5, r2 = 50.5;
    return `<line x1="${50 + r1 * Math.sin(a)}" y1="${50 - r1 * Math.cos(a)}" x2="${50 + r2 * Math.sin(a)}" y2="${50 - r2 * Math.cos(a)}"/>`;
  }).join("");
  return `<section class="table m-idle" id="stage"><div class="felt">
    <div class="cstack s-play" id="sPlay"><div class="cks">${chipStack(plays, "blue")}</div><b class="num" id="plays">${plays}</b><small>hands</small></div>
    <div class="ring"><svg viewBox="-4 -4 108 108" class="dial" aria-hidden="true">
      <g class="ticks">${ticks}</g>
      <circle class="trk" cx="50" cy="50" r="43"/>
      <circle class="arc${score >= target ? " done" : ""}" id="arc" cx="50" cy="50" r="43" pathLength="100" stroke-dasharray="${pct} 100" transform="rotate(-90 50 50)"/>
    </svg></div>
    <div class="cstack s-disc" id="sDisc"><div class="cks">${chipStack(discs, "red")}</div><b class="num" id="discards">${discs}</b><small>discards</small></div>
    <div class="ringin">
      <div class="rl">Score</div>
      <div class="handname" id="handname"></div>
      <div class="played" id="played"></div>
      <div class="calc idle"><div class="box c num" id="cchips">0</div><div class="x">×</div><div class="box m num" id="cmult">0</div></div>
      <div class="rscore num" id="score">${fmt(score)}</div>
      <div class="rt">score at least <b class="num">${fmt(target)}</b></div>
      <div class="total num" id="total"></div>
      <div class="preview" id="preview"></div>
      <div class="need" id="need"></div>
    </div>
  </div></section>`;
}
/** The top chip of a stack slides off when it is spent. */
function spendChip(sel) {
  const c = document.querySelector(`${sel} .ck:last-child`);
  if (!c) return;
  c.animate([{ transform: "translateY(0)", opacity: 1 }, { transform: "translateY(-26px) scale(.9)", opacity: 0 }],
    { duration: 300 / prefs.speed, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
}
function setMode(m) { const t = document.getElementById("stage"); if (t) t.className = `table m-${m}`; }
function setArc() {
  const R = run.rnd, a = document.getElementById("arc"); if (!a || !R) return;
  a.setAttribute("stroke-dasharray", `${Math.min(100, (100 * R.score) / R.target)} 100`);
  a.classList.toggle("done", R.score >= R.target);
}
function setStacks() {
  const R = run.rnd; if (!R) return;
  const p = R.plays - R.playsUsed, d = R.discards;
  const sp = document.querySelector("#sPlay .cks"), sd = document.querySelector("#sDisc .cks");
  if (sp) sp.innerHTML = chipStack(p, "blue");
  if (sd) sd.innerHTML = chipStack(d, "red");
  const pe = document.getElementById("plays"), de = document.getElementById("discards");
  if (pe) pe.textContent = p; if (de) de.textContent = d;
}
function rackHTML() {
  const chars = [];
  const slots = L.maxChars(run);
  for (let i = 0; i < slots; i++) chars.push(run.chars[i] ? charTile(run, run.chars[i], i) : `<div class="slot"></div>`);
  const items = [];
  for (let i = 0; i < L.MAX_ITEMS; i++) items.push(run.items[i] ? itemTile(run.items[i], i).replace('class="it', `class="it${armed === i ? " armed" : ""}`) : `<div class="slot"></div>`);
  return `<div class="rack"><div class="chars" id="chars" style="--slots:${L.maxChars(run)}">${chars.join("")}</div><div class="items">${items.join("")}</div></div>`;
}

// ------------------------------------------------------------------ play screen
function renderPlay(frozen = false) {
  const R = run.rnd;
  app.innerHTML = `${header(modeLabel(), "#hub", "Lobby")}
  <main class="br-game play" id="game">
    ${hudHTML()}
    ${rackHTML()}
    ${tableHTML()}
    <div class="handtools">
      <div class="minideck"><div class="back"></div><span class="num" id="pile">${R ? R.pile.length : 0}</span><small>left</small></div>
      <div class="tools">
        ${run.sandbox ? `<button id="sbx">+ Add</button>` : ""}
        ${run.breakdown ? `<button id="bd">Maths</button>` : ""}
        <button id="hands">Hands</button><button id="sortr">Rank</button><button id="sorts">Suit</button>
        <button class="speed" id="spd">${prefs.speed}x</button>
      </div>
    </div>
    <div class="hand" id="hand"></div>
    <div class="actions"><button class="disc" id="discard">Discard</button><button class="primary playbtn" id="play">Play hand</button></div>
  </main>`;
  layoutHand(new Set(frozen ? [] : R ? R.held : []));
  bindPlay();
  updateSel();
}

function layoutHand(dealIds = new Set()) {
  const R = run.rnd, el = document.getElementById("hand");
  if (!R || !el) return;
  el.innerHTML = R.held.map((id) => cardHTML(run.cards[id], `${sel.includes(id) ? "sel" : ""} ${dealIds.has(id) ? "deal" : ""}`)).join("");
  positionHand(dealIds);
}
function positionHand(dealIds = new Set()) {
  const el = document.getElementById("hand"); if (!el) return;
  const cards = [...el.querySelectorAll(".pc")];
  const W = el.clientWidth, cw = cards[0] ? cards[0].offsetWidth : 58, n = cards.length;
  const step = n > 1 ? Math.min(cw + 6, (W - cw - 8) / (n - 1)) : 0;
  const start = (W - (cw + step * (n - 1))) / 2;
  let k = 0;
  cards.forEach((c, i) => {
    const off = i - (n - 1) / 2;
    c.style.left = `${start + step * i}px`;
    c.style.rotate = `${off * 1.6}deg`;
    const edge = ((n - 1) / 2) ** 2;
    c.style.bottom = `${4 + (edge - off * off) * 0.9}px`;
    c.style.zIndex = String(i + 1);
    if (dealIds.has(c.dataset.id)) {
      c.style.animationDelay = `${(k++ * 50) / prefs.speed}ms`;
      setTimeout(() => sfx.card(), ((k - 1) * 50) / prefs.speed);
      c.addEventListener("animationend", () => c.classList.remove("deal"), { once: true });
    }
  });
}
addEventListener("resize", () => positionHand());

function bindPlay() {
  const g = document.getElementById("game");
  document.getElementById("hand").addEventListener("click", (e) => {
    const c = e.target.closest(".pc"); if (!c || busy || run.phase !== "play") return;
    const id = c.dataset.id;
    if (sel.includes(id)) sel = sel.filter((x) => x !== id);
    else { if (sel.length >= 5) { toast("5 cards max"); return; } sel.push(id); }
    sfx.select();
    updateSel();
  });
  document.getElementById("play").addEventListener("click", doPlay);
  document.getElementById("discard").addEventListener("click", doDiscard);
  document.getElementById("sortr").addEventListener("click", () => { L.sortHeld(run, "rank"); layoutHand(); persist(); });
  document.getElementById("sorts").addEventListener("click", () => { L.sortHeld(run, "suit"); layoutHand(); persist(); });
  document.getElementById("spd").addEventListener("click", (e) => {
    const v = prefs.speed === 1 ? 2 : prefs.speed === 2 ? 4 : 1; setPref("speed", v); e.target.textContent = `${v}x`;
  });
  document.getElementById("bd")?.addEventListener("click", showBreakdown);
  document.getElementById("hands").addEventListener("click", showHands);
  document.getElementById("sbx")?.addEventListener("click", showSandbox);
  document.getElementById("stage").addEventListener("click", () => { if (busy) skipping = true; });
  bindRack(g);
}

function updateSel() {
  const R = run.rnd; if (!R) return;
  document.querySelectorAll("#hand .pc").forEach((c) => c.classList.toggle("sel", sel.includes(c.dataset.id)));
  const pv = document.getElementById("preview");
  const playBtn = document.getElementById("play"), discBtn = document.getElementById("discard");
  const canAct = run.phase === "play" && !busy;
  setNeed();
  if (armed !== null && run.items[armed]) {
    // Trick mode: pick the cards it changes, then Use or Cancel.
    const it = L.ITEMS[run.items[armed]];
    const ok = sel.length >= (it.min || 1) && sel.length <= it.max;
    if (playBtn) { playBtn.textContent = `Use ${it.name}`; playBtn.disabled = !canAct || !ok; playBtn.classList.remove("go"); }
    if (discBtn) { discBtn.textContent = "Cancel"; discBtn.disabled = !canAct; }
    if (!pv || busy) return;
    setMode("trick");
    document.getElementById("handname").innerHTML = esc(it.name);
    pv.innerHTML = `${esc(it.desc)}<br><b class="pick">${sel.length} of ${it.max} picked</b>${sel.length > it.max ? ` <span class="warn">too many</span>` : ""}`;
    return;
  }
  if (armed !== null) armed = null;
  if (playBtn) { playBtn.textContent = "Play hand"; playBtn.disabled = !canAct || !sel.length || R.playsUsed >= R.plays; }
  if (discBtn) { discBtn.textContent = "Discard"; discBtn.disabled = !canAct || !sel.length || R.discards <= 0; }
  if (!pv || busy) return;
  playBtn?.classList.remove("go");
  if (!sel.length) { setMode("idle"); pv.innerHTML = run.phase === "play" ? `Tap cards to build a hand` : ""; showCalc(); maybeCoach(); return; }
  const s = L.scorePlay(run, sel, { preview: true });
  const hv = L.handValues(run, s.type);
  setMode("sel");
  const clears = s.total + R.score >= R.target;
  playBtn?.classList.toggle("go", clears);
  pv.innerHTML = `<span class="est">≈ <b class="num">${fmt(s.total)}</b></span>${clears ? `<span class="clr">clears it</span>` : ""}`;
  showCalc(s.type, hv.chips, hv.mult, hv.level, hv.mastery);
  maybeCoach();
}
/** The score-to-beat line that stays visible while you pick and score. */
function setNeed() {
  const R = run.rnd, n = document.getElementById("need"); if (!R || !n) return;
  const left = Math.max(0, R.target - R.score);
  n.innerHTML = left ? `<b class="num">${fmt(R.score)}</b> of ${fmt(R.target)} · need <b class="num">${fmt(left)}</b>` : `<b class="num">${fmt(R.score)}</b> of ${fmt(R.target)} · <span class="ok">cleared</span>`;
}
function showCalc(type, chips, mult, level, mastery = 1) {
  const hn = document.getElementById("handname"), c = document.getElementById("cchips"), m = document.getElementById("cmult");
  if (!hn) return;
  hn.innerHTML = type ? `${esc(L.HANDS[type].name)}<small>${L.FAMILIES[L.familyOf(type)].name !== L.HANDS[type].name ? `${esc(L.FAMILIES[L.familyOf(type)].name)} ` : ""}Lv ${level}${mastery > 1 ? ` · <i class="mxs">×${fmtM(mastery)}</i>` : ""}</small>` : "";
  c.parentElement.classList.toggle("idle", !type);
  c.textContent = type ? fmt(chips) : "0";
  m.textContent = type ? fmtM(mult) : "0";
}

// ---- Characters & items: tap for details, drag to reorder
function bindRack(root) {
  const chars = root.querySelector("#chars");
  let drag = null;
  chars.addEventListener("pointerdown", (e) => {
    const t = e.target.closest(".ch"); if (!t || busy) return;
    drag = { el: t, i: Number(t.dataset.ch), x0: e.clientX, moved: false, id: e.pointerId };
  });
  chars.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0;
    if (!drag.moved && Math.abs(dx) < 8) return;
    if (!drag.moved) { drag.moved = true; drag.el.classList.add("dragging"); drag.el.setPointerCapture(e.pointerId); }
    drag.el.style.transform = `translateX(${dx}px) scale(1.06)`;
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (!d.moved) { coachDone("chars"); showCharDetail(d.i); return; }
    const w = d.el.offsetWidth + 5;
    const to = Math.max(0, Math.min(run.chars.length - 1, d.i + Math.round((e.clientX - d.x0) / w)));
    L.moveChar(run, d.i, to); persist();
    refreshRack();
    if (to !== d.i) sfx.tap();
  };
  chars.addEventListener("pointerup", end);
  chars.addEventListener("pointercancel", end);
  root.querySelector(".items").addEventListener("click", (e) => {
    const t = e.target.closest(".it"); if (!t || busy) return;
    itemTap(Number(t.dataset.it));
  });
}
function refreshRack() {
  const old = document.querySelector(".rack"); if (!old) return;
  const tmp = document.createElement("div"); tmp.innerHTML = rackHTML();
  old.replaceWith(tmp.firstElementChild);
  bindRack(document.getElementById("game"));
  if (!busy) { coachKey = null; maybeCoach(); }
}
function refreshMoney() { const m = document.getElementById("money"); if (m) m.textContent = `$${run.money}`; }

function showCharDetail(i) {
  const ch = run.chars[i]; if (!ch) return;
  const m = sheet(`${bigChar(ch.id, "", run, ch)}
    <p class="muted small" style="margin:.2rem 0">${L.charKind(ch.id) === "x" ? "A multiplier: it multiplies everything to its left, so it belongs to the right of any +mult regulars."
      : L.charKind(ch.id) === "+" ? "An adder: put it left of any × regulars so they multiply it too."
      : "Scores as cards are counted, so its position doesn't matter."} Drag tiles to reorder.</p>
    <div class="btns"><button id="ml" ${i === 0 ? "disabled" : ""}>‹ Move left</button><button id="mr" ${i === run.chars.length - 1 ? "disabled" : ""}>Move right ›</button></div>
    <div class="btns"><button class="danger" id="sell">Sell for $${sellPrice(ch)}</button><button data-x>Close</button></div>`);
  m.querySelector("#ml").addEventListener("click", () => { L.moveChar(run, i, i - 1); persist(); closeSheet(); refreshRack(); });
  m.querySelector("#mr").addEventListener("click", () => { L.moveChar(run, i, i + 1); persist(); closeSheet(); refreshRack(); });
  m.querySelector("#sell").addEventListener("click", () => {
    L.sell(run, i); persist(); closeSheet(); sfx.money(); refreshRack(); refreshMoney();
    if (run.phase === "shop") renderShop();
  });
}
function itemTap(i) {
  const key = run.items[i]; if (!key) return;
  const it = L.ITEMS[key];
  if (it.kind === "trick" && run.phase === "shop") return shopTrick(i);
  if (it.kind === "trick" && run.phase === "play") {
    armed = armed === i ? null : i;   // tap again to put it away
    coachDone("trickitem");
    sfx.tap(); refreshRack(); updateSel();
    return;
  }
  const m = sheet(`${bigItem(key)}
    ${it.kind === "trick" ? `<p class="muted small">Use Tricks in a round (tap it, pick cards in your hand, tap Use) or in the shop.</p>` : ""}
    <div class="btns"><button class="primary" id="use">${it.kind === "tip" ? "Use now" : "Use in a round"}</button><button data-x>Close</button></div>`);
  const use = m.querySelector("#use");
  if (it.kind === "trick") use.disabled = true;
  use.addEventListener("click", () => {
    closeSheet();
    const r = L.useItem(run, i);
    if (r.error) return toast(esc(r.error));
    coachDone("tipitem");
    sfx.big(); persist();
    if (r.mastered) { sfx.xmult(); toast(`${esc(L.FAMILIES[r.family].name)} mastery ×${fmtM(r.mastered)}!`, "gold"); }
    else toast(`${esc(L.FAMILIES[r.family].name)} → Lv ${r.to}`, "blue");
    refreshRack(); updateSel();
    if (run.phase === "shop") renderShop();
  });
}
function refreshPile() { const p = document.getElementById("pile"); if (p && run.rnd) p.textContent = run.rnd.pile.length; }

// ---- hints: one bubble at a time, each shown once, all switchable off
let coachKey = null, orderSnoozed = "";
const orderSig = () => `${run.seed}:${run.round}:${run.chars.map((c) => c.id).join(",")}`;
function clearCoach() {
  document.querySelectorAll(".br-coach").forEach((c) => c.remove());
  document.querySelectorAll(".suggest, .wrong").forEach((e) => e.classList.remove("suggest", "wrong"));
  coachKey = null;
}
function coachDone(key) {
  if (!prefs.seen[key]) { prefs.seen[key] = true; save(K.prefs, prefs); }
  if (coachKey === key) clearCoach();
}
function nextCoach() {
  const R = run.rnd, seen = prefs.seen;
  if (run.phase === "play" && R) {
    const prob = L.orderProblem(run);
    if (prob && orderSnoozed !== orderSig()) {
      const x = L.CHARACTERS[run.chars[prob.x].id].name, a = L.CHARACTERS[run.chars[prob.add].id].name;
      return { key: "order", target: `#chars [data-ch="${prob.x}"]`, wrong: prob.x, fix: true,
        text: `<b>${esc(x)}</b> multiplies (×). Regulars score left to right, so put it to the right of <b>${esc(a)}</b> (+) and it multiplies that too.` };
    }
    if (armed !== null) return null;
    if (!seen.tap && !sel.length) return { key: "tap", target: "#hand", suggest: true };
    if (!seen.play && sel.length) return { key: "play", target: "#stage .ring", pulse: "#play", text: "This is what your cards are worth. When you're happy, tap the glowing <b>Play hand</b> button. Fill the dial to the target before your blue chips run out." };
    if (!seen.discard && R.playsUsed >= 1 && R.discards > 0 && !sel.length) return { key: "discard", target: "#sDisc", text: "Bad cards? Select some and tap <b>Discard</b> to swap them for new ones. Each swap costs a red chip." };
    if (!seen.chars && run.chars.length) return { key: "chars", target: "#chars .ch", text: "These are your <b>regulars</b>. Each boosts your score, from left to right. Tap one to see what it does." };
    if (!seen.tipitem && run.items.some((k) => L.ITEMS[k].kind === "tip")) return { key: "tipitem", target: ".items .it.tip", text: "Blue chips are <b>Tips</b>. Tap one to level up that hand for the rest of the run." };
    if (!seen.trickitem && run.items.some((k) => L.ITEMS[k].kind === "trick")) return { key: "trickitem", target: ".items .it.trick", text: "Purple cards are <b>Tricks</b>. Tap one, pick the cards it changes, then tap Use." };
  }
  if (run.phase === "shop" && !seen.shop) return { key: "shop", target: ".offers", text: "Spend your winnings here. Every <b>$5</b> you keep earns <b>$1</b> interest after the next round (up to $5)." };
  if (run.phase === "shop" && !seen.table && run.shop.table && !run.shop.table.used) return { key: "table", target: "#ctable", text: "The <b>Card Table</b> gives you one <b>free</b> change to your deck every shop: cut a weak card, dye cards toward a flush, or nudge a rank to fill a straight." };
  return null;
}
function maybeCoach() {
  if (!run || !prefs.hints || busy || document.querySelector(".overlay, .modal")) { if (!prefs.hints) clearCoach(); return; }
  const c = nextCoach();
  if (!c) return clearCoach();
  if (coachKey === c.key && document.querySelector(".br-coach")) return;
  clearCoach();
  const target = document.querySelector(c.target); if (!target) return;
  if (c.suggest) {
    // Point at a real pair (or the best cards) in this hand.
    const R = run.rnd, by = {};
    R.held.forEach((id) => { const card = run.cards[id]; if (!card.stone) (by[card.r] = by[card.r] || []).push(id); });
    const pair = Object.values(by).filter((g) => g.length >= 2).sort((a, b) => run.cards[b[0]].r - run.cards[a[0]].r)[0];
    if (pair) {
      pair.slice(0, 2).forEach((id) => document.querySelector(`#hand [data-id="${CSS.escape(id)}"]`)?.classList.add("suggest"));
      c.text = `Tap cards to build a poker hand. Try the glowing pair of <b>${esc(L.rankName(run.cards[pair[0]].r))}s</b>.`;
    } else c.text = "Tap up to 5 cards to build a poker hand. Pairs, straights and flushes score more.";
  }
  if (c.pulse) document.querySelector(c.pulse)?.classList.add("suggest");
  if (c.wrong !== undefined) document.querySelector(`#chars [data-ch="${c.wrong}"]`)?.classList.add("wrong");
  const el = document.createElement("div");
  el.className = "br-coach";
  el.innerHTML = `<div class="br-cmsg">${c.text}</div><div class="br-cbtns">
    ${c.fix ? `<button class="primary small" data-fix>Fix the order</button><button class="small" data-ok>Not now</button>` : `<button class="small" data-ok>Got it</button>`}
    <button class="small ghost" data-off>Hide hints</button></div><i class="br-carrow"></i>`;
  el.addEventListener("click", (e) => {
    if (e.target.closest("[data-fix]")) { L.bestOrder(run); persist(); clearCoach(); sfx.score(); refreshRack(); toast("Best order", "gold"); updateSel(); }
    else if (e.target.closest("[data-ok]")) { if (c.key === "order") { orderSnoozed = orderSig(); clearCoach(); } else coachDone(c.key); maybeCoach(); }
    else if (e.target.closest("[data-off]")) { setHints(false); toast("Hints off · turn on under ?"); }
  });
  document.body.appendChild(el);
  coachKey = c.key;
  placeCoach(el, target);
}
function placeCoach(el, target) {
  const r = target.getBoundingClientRect(), w = Math.min(300, innerWidth - 24);
  el.style.width = `${w}px`;
  const cx = r.left + r.width / 2;
  const left = Math.max(12, Math.min(innerWidth - w - 12, cx - w / 2));
  el.style.left = `${left}px`;
  const h = el.offsetHeight;
  const above = r.top - h - 14 > 8;
  el.style.top = `${above ? r.top - h - 12 : r.bottom + 12}px`;
  el.classList.toggle("below", !above);
  el.querySelector(".br-carrow").style.left = `${Math.max(16, Math.min(w - 16, cx - left))}px`;
}
addEventListener("resize", () => { const el = document.querySelector(".br-coach"); if (el) { coachKey = null; maybeCoach(); } });

// ---- scoring show
function pop(anchor, text, cls) {
  if (!anchor) return;
  const r = anchor.getBoundingClientRect();
  const p = document.createElement("div");
  p.className = `pop ${cls}`;
  p.textContent = text;
  p.style.left = `${r.left + r.width / 2}px`;
  p.style.top = `${r.top}px`;
  document.body.appendChild(p);
  setTimeout(() => p.remove(), 900 / prefs.speed);
}
function bump(el) { if (!el) return; el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump"); }
function flipFrom(el, rect) {
  const r = el.getBoundingClientRect();
  const dx = rect.left - r.left, dy = rect.top - r.top;
  el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 260 / prefs.speed, easing: "cubic-bezier(.2,.8,.2,1)" });
}
async function countUp(el, to, ms = 500) {
  if (skipping || to < 20) { el.textContent = fmt(to); return; }
  const t0 = performance.now(), dur = ms / prefs.speed;
  await new Promise((res) => {
    const f = (now) => {
      const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt(to * e);
      if (k < 1) requestAnimationFrame(f); else res();
    };
    requestAnimationFrame(f);
  });
}

function useArmed() {
  const i = armed, it = L.ITEMS[run.items[i]];
  const r = L.useItem(run, i, sel);
  if (r.error) { toast(esc(r.error)); return; }
  armed = null; sfx.big(); persist();
  toast(`${esc(it.name)}!`, "gold");
  if (r.money) { pop(document.getElementById("money"), `+$${r.money}`, "money"); sfx.money(); refreshMoney(); }
  const changed = new Set(r.added ? [] : r.changed || sel);
  sel = []; refreshRack(); layoutHand(); refreshPile(); updateSel();
  document.querySelectorAll("#hand .pc").forEach((c) => { if (changed.has(c.dataset.id)) c.animate([{ transform: "rotateY(90deg)" }, { transform: "none" }], { duration: 320 / prefs.speed }); });
}
async function doPlay() {
  if (armed !== null) return useArmed();
  if (busy || !sel.length || run.phase !== "play") return;
  coachDone("tap"); coachDone("play"); clearCoach();
  busy = true; skipping = false; armed = null;
  const ids = sel.slice(); sel = [];
  const R = run.rnd;
  const rects = Object.fromEntries(ids.map((id) => [id, document.querySelector(`#hand [data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect()]));
  const cardsBefore = Object.fromEntries(ids.map((id) => [id, { ...run.cards[id] }]));
  const heldBefore = new Set(R.held);
  const prevScore = R.score;
  const res = L.play(run, ids);
  if (res.error) { busy = false; toast(esc(res.error)); return; }
  lastPlay = res;
  persist();
  updateSel();
  setMode("score");
  spendChip("#sPlay");

  // cards fly to the stage
  document.querySelectorAll("#hand .pc").forEach((c) => { if (ids.includes(c.dataset.id)) c.remove(); });
  positionHand();
  const played = document.getElementById("played");
  played.innerHTML = ids.map((id) => cardHTML(cardsBefore[id], res.scoring.includes(id) ? "" : "dim")).join("");
  played.querySelectorAll(".pc").forEach((c) => { const r = rects[c.dataset.id]; if (r) flipFrom(c, r); });
  sfx.card();
  await beat(300);

  // hand name + base values
  const base = res.steps[0];
  showCalc(base.type, base.chips, base.mult, base.level, L.masteryX(base.level));
  bump(document.getElementById("handname"));
  await beat(320);

  // step through the maths
  let ci = 0, mi = 0;
  const cc = document.getElementById("cchips"), cm = document.getElementById("cmult");
  const cardEl = (id) => played.querySelector(`[data-id="${CSS.escape(id)}"]`) || document.querySelector(`#hand [data-id="${CSS.escape(id)}"]`);
  const charEl = (i) => document.querySelector(`#chars [data-ch="${i}"]`);
  for (const st of res.steps.slice(1)) {
    const src = st.src || {};
    const anchor = src.mastery ? document.getElementById("handname") : src.char !== undefined ? charEl(src.char) : src.card ? cardEl(src.card) : src.held ? cardEl(src.held) : null;
    if (src.char !== undefined) { const e = charEl(src.char); if (e) { e.classList.remove("fire"); void e.offsetWidth; e.classList.add("fire"); } }
    if (src.card && st.t === "chips") { const e = cardEl(src.card); e && e.classList.add("scoring"); }
    if (st.t === "chips") { pop(anchor, `+${fmt(st.n)}`, "chips"); cc.textContent = fmt(st.chips); bump(cc); if (!skipping) sfx.chip(ci++); await beat(170); }
    else if (st.t === "mult") { pop(anchor, `+${fmtM(st.n)} mult`, "mult"); cm.textContent = fmtM(st.mult); bump(cm); if (!skipping) sfx.mult(mi++); await beat(210); }
    else if (st.t === "xmult") {
      pop(anchor, src.mastery ? `Mastery ×${fmtM(st.n)}` : `×${fmtM(st.n)}`, "xmult"); cm.textContent = fmtM(st.mult); bump(cm);
      if (!skipping) { sfx.xmult(); const g = document.getElementById("game"); g.classList.remove("shake-screen"); void g.offsetWidth; g.classList.add("shake-screen"); }
      await beat(320);
    }
    else if (st.t === "retrigger") { pop(anchor, "Again!", "info"); await beat(200); }
    else if (st.t === "debuff") { const e = cardEl(src.card); e && e.classList.add("debuff"); pop(anchor, "Cold", "info"); await beat(220); }
    else if (st.t === "zero") { pop(document.getElementById("cmult"), st.why, "info"); await beat(400); }
  }

  // the total
  const tot = document.getElementById("total");
  const flame = res.total >= R.target - prevScore && res.total > 0 && !(prevScore >= R.target);
  tot.classList.toggle("flame", res.total >= R.target);
  if (!skipping) sfx.total();
  await countUp(tot, res.total, 520);
  const sc = document.getElementById("score");
  if (sc) sc.textContent = fmt(R.score);
  setArc();
  if (res.total >= 1e5 || flame) { if (!skipping) sfx.big(); const st = document.getElementById("stage"); st && st.classList.add("hot"); }

  for (const id of res.broken) {
    const e = played.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (e) { sfx.shatter(); e.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(1.3) rotate(8deg)", filter: "blur(2px)" }], { duration: 380, fill: "forwards" }); pop(e, "Shattered", "info"); }
  }
  await beat(res.broken.length ? 700 : 520);
  if (res.gold && res.gold.length) {
    res.gold.forEach((id, i) => setTimeout(() => { pop(document.querySelector(`#hand [data-id="${CSS.escape(id)}"]`), "+$1", "money"); sfx.money(); }, (i * 140) / prefs.speed));
    refreshMoney(); bump(document.getElementById("money"));
    await beat(300 + res.gold.length * 140);
  }

  // clear the stage
  played.querySelectorAll(".pc").forEach((c, i) => c.animate([{ transform: "none", opacity: 1 }, { transform: `translate(${260 + i * 20}px, -40px) rotate(18deg)`, opacity: 0 }],
    { duration: 300 / prefs.speed, easing: "ease-in", fill: "forwards" }));
  await beat(260);
  played.innerHTML = "";
  tot.textContent = ""; tot.classList.remove("flame");
  skipping = false;
  busy = false;

  if (res.cleared) { await beat(150); return showRoundWin(); }
  if (run.phase === "over") { await beat(150); return showOver(); }
  const dealt = new Set(run.rnd.held.filter((id) => !heldBefore.has(id)));
  setMode("idle");
  setStacks();
  refreshRack();
  layoutHand(dealt);
  refreshPile();
  updateSel();
}

async function doDiscard() {
  if (armed !== null) { armed = null; refreshRack(); updateSel(); return; }
  if (busy || !sel.length || run.phase !== "play") return;
  coachDone("discard"); clearCoach();
  busy = true;
  const ids = sel.slice(); sel = []; armed = null;
  const heldBefore = new Set(run.rnd.held);
  const els = ids.map((id) => document.querySelector(`#hand [data-id="${CSS.escape(id)}"]`)).filter(Boolean);
  const res = L.discard(run, ids);
  if (res.error) { busy = false; toast(esc(res.error)); updateSel(); return; }
  spendChip("#sDisc");
  persist();
  sfx.card();
  els.forEach((e, i) => e.animate([{ transform: "none", opacity: 1 }, { transform: `translate(${200 + i * 15}px, -60px) rotate(30deg)`, opacity: 0 }],
    { duration: 280 / prefs.speed, delay: (i * 30) / prefs.speed, easing: "ease-in", fill: "forwards" }));
  if (res.money) { pop(document.getElementById("money"), `+$${res.money}`, "money"); sfx.money(); refreshMoney(); }
  await wait(320);
  setStacks();
  layoutHand(new Set(run.rnd.held.filter((id) => !heldBefore.has(id))));
  refreshPile();
  busy = false;
  updateSel();
}

function showBreakdown() {
  if (!lastPlay) return toast("Play a hand first");
  const rows = lastPlay.steps.map((s) => {
    const who = s.src ? (s.src.mastery ? `${L.FAMILIES[s.src.mastery].name} mastery` : s.src.char !== undefined ? L.CHARACTERS[(run.chars[s.src.char] || {}).id]?.name || "Character"
      : s.src.card ? (run.cards[s.src.card] ? `${L.rankLabel(run.cards[s.src.card].r)}${L.SUIT_SYM[run.cards[s.src.card].s]}` : "card")
      : s.src.held ? "held card" : "") : "";
    const what = s.t === "base" ? `${L.HANDS[s.type].name} Lv ${s.level}` : s.t === "chips" ? `+${s.n} chips` : s.t === "mult" ? `+${fmtM(s.n)} mult`
      : s.t === "xmult" ? `x${fmtM(s.n)} mult` : s.t === "retrigger" ? "retrigger" : s.t === "debuff" ? "scores nothing" : s.t === "zero" ? (s.half ? s.why : `${s.why}: 0`) : s.t;
    return `<tr><td>${esc(who)}</td><td>${esc(what)}</td><td class="num" style="text-align:right">${fmt(s.chips)} × ${fmtM(s.mult)}</td></tr>`;
  }).join("");
  sheet(`<h3 style="color:var(--brass-2)">Last hand: ${fmt(lastPlay.total)}</h3>
    <table style="width:100%;font-size:.8rem;border-collapse:collapse">${rows}</table>
    <button class="primary big" data-x>Close</button>`);
}

function showSandbox() {
  const chars = Object.keys(L.CHARACTERS).filter((id) => !run.chars.some((c) => c.id === id));
  const items = Object.keys(L.ITEMS);
  const m = sheet(`<h3 style="color:var(--brass-2)">Sandbox</h3>
    <div class="kicker">Characters (${run.chars.length}/${L.maxChars(run)})</div>
    <div class="sandbox-list">${chars.map((id) => `<button data-c="${id}"><b>${esc(L.CHARACTERS[id].name)}</b><br><small class="muted">${esc(L.CHARACTERS[id].desc)}</small></button>`).join("")}</div>
    <div class="kicker" style="margin-top:.6rem">Tips &amp; Tricks (${run.items.length}/${L.MAX_ITEMS})</div>
    <div class="sandbox-list">${items.map((k) => `<button data-i="${k}"><b>${esc(L.ITEMS[k].name)}</b></button>`).join("")}</div>
    <div class="btns"><button id="cash">+$20</button><button data-x>Done</button></div>`);
  m.addEventListener("click", (e) => {
    const c = e.target.closest("[data-c]"), i = e.target.closest("[data-i]");
    if (c) { const r = L.sandboxAddChar(run, c.dataset.c); if (r.error) return toast(esc(r.error)); c.remove(); toast("Added", "gold"); }
    if (i) { const r = L.sandboxAddItem(run, i.dataset.i); if (r.error) return toast(esc(r.error)); toast("Added", "gold"); }
    if (e.target.id === "cash") { run.money += 20; toast("+$20", "gold"); }
    persist(); refreshRack(); refreshMoney(); updateSel();
    if (run.phase === "shop" && (c || i || e.target.id === "cash")) { /* shop re-render on close */ m.dataset.dirty = "1"; }
  });
  m.addEventListener("click", (e) => { if ((e.target === m || e.target.closest("[data-x]")) && m.dataset.dirty && run.phase === "shop") renderShop(); });
}

// ------------------------------------------------------------------ opening pick
function showPick() {
  const ov = overlay(`<div class="kicker" style="text-align:center">${modeLabel()} · seed ${esc(run.seed)}</div>
    <h2>Pick your first regular</h2>
    <p class="sub">One free Character to start your build.</p>
    <div class="pickrow">${run.pick.map((id, i) => `<button class="pickbtn" data-p="${i}" style="animation-delay:${i * 90}ms" aria-label="${esc(L.CHARACTERS[id].name)}: ${esc(L.CHARACTERS[id].desc)}">${bigChar(id, "flip")}</button>`).join("")}</div>
    <button class="ghost big" data-p="-1">Skip, I like it hard</button>`);
  ov.addEventListener("click", (e) => {
    const b = e.target.closest("[data-p]"); if (!b) return;
    L.choosePick(run, Number(b.dataset.p));
    persist(); sfx.score(); closeOverlay();
    renderPlay();
  });
}

// ------------------------------------------------------------------ round result
function tipChoiceHTML() {
  return `<div class="tipchoice"><div class="tchead">The house tips you. <b>Level up one hand family:</b></div>
    <div class="tcrow">${run.tipChoice.map((f, i) => {
      const F = L.FAMILIES[f], lv = L.famLevel(run, f), nm = L.nextMastery(lv);
      const h = F.hands[0], now = L.handValues(run, h);
      const after = { chips: now.chips + F.up[0], mult: now.mult + F.up[1] };
      const hits = nm && nm.at === lv + 1;
      return `<button class="tcopt" data-tip="${i}">${famChip(f, 46)}<b>${esc(F.name)}</b><span class="tchands">${esc(F.short)}</span><small>Lv ${lv} → ${lv + 1}</small>
        <span class="tcnum num">${fmt(now.chips)}×${fmtM(now.mult)} → <b>${fmt(after.chips)}×${fmtM(after.mult)}</b></span>
        ${hits ? `<span class="tcm">Mastery ×${fmtM(nm.x)}!</span>` : nm ? `<span class="tcn">×${fmtM(nm.x)} at Lv ${nm.at}</span>` : ""}</button>`;
    }).join("")}</div></div>`;
}
function bindTipChoice(root, after) {
  root.querySelectorAll("[data-tip]").forEach((b) => b.addEventListener("click", () => {
    if (!run.tipChoice) return;
    const r = L.chooseTip(run, Number(b.dataset.tip));
    if (r.error) return toast(esc(r.error));
    persist();
    const F = L.FAMILIES[r.family];
    root.querySelectorAll(".tcopt").forEach((x) => { x.disabled = true; x.classList.toggle("picked", x === b); });
    if (r.mastered) { sfx.xmult(); confetti(60); toast(`${esc(F.name)} mastery ×${fmtM(r.mastered)}!`, "gold"); } else { sfx.big(); toast(`${esc(F.name)} → Lv ${r.to}`, "blue"); }
    after && after(r);
  }));
}
function showRoundWin() {
  const R = run.rnd, P = run.lastPayout;
  if (run.phase === "won") return showOver();
  confetti(90); sfx.win();
  const ov = overlay(`<div class="stamp">PAID</div><div class="kicker" style="text-align:center">Round ${run.round} cleared</div>
    <h2>${R.score >= R.target * 3 ? "Crushed it" : R.score >= R.target * 1.6 ? "Comfortably done" : "Made it"}</h2>
    <div class="big-score num">${fmt(R.score)}</div>
    <div class="sub">Target ${fmt(R.target)} · ${R.playsUsed} hand${R.playsUsed > 1 ? "s" : ""}</div>
    <ul class="paylines">${P.lines.map((l, i) => `<li style="animation-delay:${(150 + i * 160) / prefs.speed}ms"><span>${esc(l.label)}</span><b class="num">${l.paid ? `<span style="opacity:.55;white-space:nowrap">+$${l.paid} ✓</span>` : `${l.amt < 0 ? "−" : "+"}$${Math.abs(l.amt)}`}</b></li>`).join("")}
      <li class="tot" style="animation-delay:${(150 + P.lines.length * 160) / prefs.speed}ms"><span>You now have</span><b class="num">$${run.money}</b></li></ul>
    ${run.tipChoice ? tipChoiceHTML() : ""}
    <button class="primary big" id="toshop" ${run.tipChoice ? "disabled" : ""}>${run.tipChoice ? "Pick a family first" : "To the shop"}</button>`, { cls: "receipt" });
  P.lines.forEach((_, i) => setTimeout(() => sfx.money(), (150 + i * 160) / prefs.speed));
  const go = ov.querySelector("#toshop");
  bindTipChoice(ov, () => { go.disabled = false; go.textContent = "To the shop"; });
  go.addEventListener("click", () => { closeOverlay(); renderShop(); });
}
function showHands() {
  const rows = L.FAMILY_ORDER.map((f) => {
    const F = L.FAMILIES[f], lv = L.famLevel(run, f), mx = L.masteryX(lv), nm = L.nextMastery(lv);
    const played = F.hands.reduce((n, h) => n + (run.stats.hands[h] || 0), 0);
    return `<div class="famrow">${famChip(f, 40)}<div class="fambody">
      <div class="famtop"><b>${esc(F.name)}</b><span class="lv">Lv ${lv}</span>${mx > 1 ? `<span class="mx">Mastery ×${fmtM(mx)}</span>` : ""}</div>
      ${F.hands.map((h) => { const v = L.handValues(run, h); return `<div class="famhand"><span>${esc(L.HANDS[h].name)}</span><span class="num"><i class="c">${fmt(v.chips)}</i> × <i class="m">${fmtM(v.mult)}</i>${v.mastery > 1 ? ` × <i class="x">${fmtM(v.mastery)}</i>` : ""}</span></div>`; }).join("")}
      <small class="muted">+${F.up[0]} chips, +${F.up[1]} mult a level · ${nm ? `×${fmtM(nm.x)} at Lv ${nm.at}` : "fully mastered"} · played ${played}×</small></div></div>`;
  }).join("");
  sheet(`<h3 style="color:var(--brass-2)">Your hands</h3><p class="muted small" style="margin:.1rem 0 .6rem">Hands level up in families: levelling a family boosts every hand listed under it. Mastery multiplies them all.</p>${rows}<button class="primary big" data-x>Close</button>`);
}

// ------------------------------------------------------------------ shop
function renderShop() {
  const S = run.shop;
  const nextT = L.targetFor(run, run.round + 1);
  const nextHR = L.isHighRoller(run, run.round + 1);
  const afford = (p) => run.sandbox || run.money >= p;
  const tc = L.tableCost(run);
  app.innerHTML = `${header(modeLabel(), "#hub", "Lobby")}
  <main class="br-game" id="game">
    <div class="placard"><div class="rd"><span class="shopt">The Shop</span></div><div class="cash">${chipSVG("#d4a64a", "$", "#3a2604")}<b class="num" id="money">$${run.money}</b></div></div>
    <div class="nextup">Next: <b>Round ${run.round + 1}</b>${nextHR ? ` · <b style="color:var(--xmult)">High Roller</b>` : ""} · target <b class="num">${fmt(nextT)}</b></div>
    ${rackHTML()}
    <div class="shop">
      <h3>For sale <small>tap to see, tap Buy to take it</small></h3>
      <div class="offers">${S.offers.map((o, i) => `<div class="offer ${o.sold ? "sold" : ""} ${afford(o.price) ? "" : "cant"}" data-o="${i}">
        ${o.kind === "char" ? bigChar(o.id, "flip", null, null, o.ed) : bigItem(o.id, "flip")}<span class="price">${run.sandbox ? "free" : `$${o.price}`}</span></div>`).join("")}</div>
      <h3>Card Table <small>${tc ? `next change $${tc}` : "one free change"} · ${run.deck.length} cards</small></h3>
      <div class="cardtable" id="ctable">${Object.entries(L.TABLE).map(([k, t]) => `<button data-t="${k}" ${afford(tc) ? "" : "disabled"}><b>${esc(t.name)}</b><small>${esc(t.desc)}</small><span class="tcost ${tc ? "" : "free"}">${tc ? `$${tc}` : "Free"}</span></button>`).join("")}
        <button data-t="copy" class="prem" ${afford(L.copyCost(run)) ? "" : "disabled"}><b>Copy</b><small>Duplicate any card, upgrades included.</small><span class="tcost">$${L.copyCost(run)}</span></button>
        <button data-t="deck" class="ghost"><b>See deck</b><small>Every card you own.</small></button></div>
      <h3>${esc(L.PACKS[S.pack.theme || "upgraded"].name)} <small>${S.pack.taken ? "done" : (S.pack.got || []).length ? `take ${S.pack.pick - S.pack.got.length} more (paid)` : `${run.sandbox ? "free" : `$${S.pack.price}`} · ${esc(L.PACKS[S.pack.theme || "upgraded"].desc(S.pack))}`}</small></h3>
      <div class="pack ${S.pack.taken ? "taken" : ""}" id="pack">${S.pack.cards.map((c, i) => `<div data-k="${i}" class="${(S.pack.got || []).includes(i) ? "got" : ""}">${cardHTML({ ...c, id: `pk${i}` })}</div>`).join("")}</div>
      ${S.trickpack ? `<h3>Trick pack <small>${S.trickpack.taken ? "opened" : `${run.sandbox ? "free" : `$${S.trickpack.price}`} · keep 1`}</small></h3>
      <div class="trickpack ${S.trickpack.taken ? "taken" : ""}" id="trickpack">${S.trickpack.tricks.map((k, i) => `<button data-tk="${i}">${bigItem(k)}</button>`).join("")}</div>` : ""}
      ${S.perk ? `<h3>House Perk <small>permanent for this run</small></h3>
      <button class="perk ${S.perk.sold ? "sold" : ""} ${afford(S.perk.price) ? "" : "cant"}" id="perk" ${S.perk.sold ? "disabled" : ""}>
        <span class="pk-ic">✦</span><span class="pk-t"><b>${esc(L.PERKS[S.perk.id].name)}</b><small>${esc(L.PERKS[S.perk.id].desc)}</small></span>
        <span class="pk-p">${S.perk.sold ? "Owned" : run.sandbox ? "free" : `$${S.perk.price}`}</span></button>` : ""}
      ${(run.perks || []).length ? `<div class="owned-perks">${run.perks.map((k) => `<span>✦ ${esc(L.PERKS[k].name)}</span>`).join("")}</div>` : ""}
      ${S.tippack ? `<h3>Tip pack <small>${S.tippack.taken ? "opened" : `${run.sandbox ? "free" : `$${S.tippack.price}`} · level up one family now`}</small></h3>
      <div class="tippack ${S.tippack.taken ? "taken" : ""}" id="tippack">${S.tippack.fams.map((f, i) => `<button data-tp="${i}" ${afford(S.tippack.price) && !S.tippack.taken ? "" : "disabled"}>${famChip(f, 40)}<b>${esc(L.FAMILIES[f].name)}</b><span class="tchands">${esc(L.FAMILIES[f].short)}</span><small>Lv ${L.famLevel(run, f)} → ${L.famLevel(run, f) + 1}</small></button>`).join("")}</div>` : ""}
    </div>
    <div class="shopbar">
      <button id="reroll" ${afford(S.rerollCost) ? "" : "disabled"}>Reroll ${run.sandbox ? "" : `$${S.rerollCost}`}</button>
      <button class="primary" id="next">Next round ›</button>
    </div>
    ${run.sandbox ? `<button id="sbx" style="margin-top:.2rem">+ Add from sandbox</button>` : ""}
  </main>`;
  const g = document.getElementById("game");
  bindRack(g);
  g.querySelectorAll(".offer").forEach((el) => el.addEventListener("click", () => offerDetail(Number(el.dataset.o))));
  g.querySelector("#pack").addEventListener("click", (e) => {
    const k = e.target.closest("[data-k]"); if (!k) return;
    if (k.classList.contains("got")) return;
    const c = S.pack.cards[Number(k.dataset.k)];
    const paid = (S.pack.got || []).length > 0;
    const m = sheet(`<div style="display:flex;justify-content:center;margin:.4rem 0 .8rem">${cardHTML({ ...c, id: "x" }).replace('class="pc', 'style="--cw:96px;--ch:134px" class="pc')}</div>
      <p class="center">${c.upg ? upgradeLine(c) : "A plain card for your deck."}</p>
      <div class="btns"><button class="primary" id="take" ${paid || afford(S.pack.price) ? "" : "disabled"}>Add to deck · ${paid || run.sandbox ? "included" : `$${S.pack.price}`}</button><button data-x>Close</button></div>`);
    m.querySelector("#take").addEventListener("click", () => {
      const r = L.buyPack(run, Number(k.dataset.k));
      if (r.error) return toast(esc(r.error));
      closeSheet(); sfx.money(); persist(); toast(r.left ? `Added · take ${r.left} more` : "Added to deck", "gold"); renderShop();
    });
  });
  g.querySelector("#ctable").addEventListener("click", (e) => { const b = e.target.closest("[data-t]"); if (b && !b.disabled) cardTable(b.dataset.t); });
  g.querySelector("#trickpack")?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tk]"); if (!b || S.trickpack.taken) return;
    const k = S.trickpack.tricks[Number(b.dataset.tk)];
    const m = sheet(`${bigItem(k)}<p class="muted small">Goes into your item slots. Use it now in the shop or during a round.</p>
      <div class="btns"><button class="primary" id="tk" ${afford(S.trickpack.price) && run.items.length < L.MAX_ITEMS ? "" : "disabled"}>Keep it · ${run.sandbox ? "free" : `$${S.trickpack.price}`}</button><button data-x>Close</button></div>
      ${run.items.length >= L.MAX_ITEMS ? `<p class="muted small">Your item slots are full. Use one first.</p>` : ""}`);
    m.querySelector("#tk").addEventListener("click", () => {
      const r = L.buyTrickPack(run, Number(b.dataset.tk)); if (r.error) return toast(esc(r.error));
      closeSheet(); sfx.money(); persist(); renderShop();
    });
  });
  g.querySelector("#perk")?.addEventListener("click", () => {
    const r = L.buyPerk(run); if (r.error) return toast(esc(r.error));
    sfx.big(); persist(); toast(`${esc(L.PERKS[r.perk].name)}!`, "gold"); renderShop();
  });
  g.querySelector("#tippack")?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tp]"); if (!b) return;
    const r = L.buyTipPack(run, Number(b.dataset.tp)); if (r.error) return toast(esc(r.error));
    persist();
    if (r.mastered) { sfx.xmult(); confetti(60); toast(`${esc(L.FAMILIES[r.family].name)} mastery ×${fmtM(r.mastered)}!`, "gold"); }
    else { sfx.big(); toast(`${esc(L.FAMILIES[r.family].name)} → Lv ${r.to}`, "blue"); }
    renderShop();
  });
  g.querySelector("#reroll").addEventListener("click", () => {
    const r = L.reroll(run); if (r.error) return toast(esc(r.error));
    sfx.card(); persist(); renderShop();
  });
  g.querySelector("#next").addEventListener("click", () => {
    if (run.tipChoice) return renderShop();
    if (run.items.some((k) => L.ITEMS[k].kind === "tip")) toast("You still have a Tip to use", "blue");
    coachDone("shop");
    L.nextRound(run); persist(); sel = []; sfx.turn();
    renderPlay();
  });
  g.querySelector("#sbx")?.addEventListener("click", showSandbox);
  if (run.tipChoice) {
    const ov = overlay(`<h2>Before you shop</h2>${tipChoiceHTML()}<button class="primary big" id="tcgo" disabled>Pick a family first</button>`);
    bindTipChoice(ov, () => { const b = ov.querySelector("#tcgo"); b.disabled = false; b.textContent = "To the shop"; });
    ov.querySelector("#tcgo").addEventListener("click", () => { closeOverlay(); renderShop(); });
    return;
  }
  coachKey = null; maybeCoach();
}
/** Order cards by suit, then rank, for pickers. */
function sortedIds(ids) {
  const C = run.cards, sv = (id) => (C[id].stone ? 99 : L.SUITS.indexOf(C[id].s));
  return ids.slice().sort((a, b) => sv(a) - sv(b) || (C[b].r || 0) - (C[a].r || 0));
}
/**
 * A sheet of cards to pick from. o: { ids, min, max, title, desc, controls, ok, onOk(picked, sheet) }.
 * Cards are picked in tap order (Mirror needs that).
 */
function pickCards(o) {
  let picked = [];
  const m = sheet(`<h3 style="color:var(--brass-2);margin:.1rem 0">${esc(o.title)}</h3>
    <p class="muted small" style="margin:.1rem 0 .5rem">${o.desc}</p>
    <div class="deckgrid${o.ids.length > 12 ? " small" : ""}">${sortedIds(o.ids).map((id) => cardHTML(run.cards[id])).join("")}</div>
    ${o.controls || ""}
    <div class="btns">${o.max ? `<button class="primary" id="pok" disabled>${esc(o.ok || "Do it")}</button><button data-x>Cancel</button>` : `<button class="primary" data-x style="grid-column:1/-1">Close</button>`}</div>`);
  const ok = m.querySelector("#pok");
  const sync = () => {
    m.querySelectorAll(".deckgrid .pc").forEach((c) => { const k = picked.indexOf(c.dataset.id); c.classList.toggle("sel", k >= 0); c.dataset.n = k >= 0 && o.max > 1 ? k + 1 : ""; });
    if (ok) ok.disabled = picked.length < (o.min || 1) || picked.length > o.max || (o.ready && !o.ready(m));
  };
  m.querySelector(".deckgrid").addEventListener("click", (e) => {
    const c = e.target.closest(".pc"); if (!c) return;
    const id = c.dataset.id;
    if (!o.max) return;
    if (picked.includes(id)) picked = picked.filter((x) => x !== id);
    else if (o.max === 1) picked = [id];
    else if (picked.length < o.max) picked.push(id);
    sfx.select(); sync();
  });
  m.querySelectorAll("[data-seg] button").forEach((b) => b.addEventListener("click", () => {
    b.parentElement.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); sync();
  }));
  ok?.addEventListener("click", () => o.onOk(picked.slice(), m));
  sync();
  return m;
}
const segVal = (m, key) => m.querySelector(`[data-seg="${key}"] .on`)?.dataset.v;
const suitSeg = (key = "suit") => `<div class="seg suitseg" data-seg="${key}">${L.SUITS.map((s) => `<button data-v="${s}" class="${s === "H" || s === "D" ? "red" : ""}">${L.SUIT_SYM[s]}</button>`).join("")}</div>`;
/** Run a Card Table action and refresh the shop. */
function tableDo(act, args, msg) {
  const r = L.tableAction(run, act, args);
  if (r.error) return toast(esc(r.error));
  closeSheet(); sfx.big(); persist(); toast(msg, "gold"); renderShop();
}
function cardTable(act) {
  coachDone("table");
  const T = L.TABLE[act], cost = act === "copy" ? L.copyCost(run) : L.tableCost(run);
  const price = run.sandbox ? "" : cost ? ` · $${cost}` : " · free";
  if (act === "deck") return pickCards({ ids: run.deck, min: 99, max: 0, title: `Your deck · ${run.deck.length} cards`, desc: "Everything you'll draw from next round.", ok: "—" });
  if (act === "cut") return pickCards({ ids: run.deck, max: 1, title: "Cut a card", desc: `Pick 1 card to remove from your deck for good.${run.stats.removed ? ` You've cut ${run.stats.removed} so far.` : ""}`, ok: `Cut it${price}`,
    onOk: (p) => tableDo("cut", { ids: p }, "Cut") });
  if (act === "copy") return pickCards({ ids: run.deck, max: 1, title: "Copy a card", desc: "Pick 1 card. An exact copy, upgrade and all, joins your deck.", ok: `Copy it${price}`,
    onOk: (p) => tableDo("copy", { ids: p }, "Copied") });
  if (act === "dye") return pickCards({ ids: run.deck.filter((id) => !run.cards[id].stone), max: 2, title: "Dye cards", desc: "Pick up to 2 cards, then the suit they become.", controls: suitSeg(),
    ready: (m) => !!segVal(m, "suit"), ok: `Dye${price}`, onOk: (p, m) => tableDo("dye", { ids: p, suit: segVal(m, "suit") }, "Dyed") });
  if (act === "nudge") return pickCards({ ids: run.deck.filter((id) => !run.cards[id].stone), max: 1, title: "Nudge a rank", desc: "Pick 1 card and move it one rank up or down. Great for filling a straight.",
    controls: `<div class="seg" data-seg="dir"><button data-v="-1">▼ One lower</button><button data-v="1" class="on">▲ One higher</button></div>`,
    ok: `Nudge${price}`, onOk: (p, m) => tableDo("nudge", { ids: p, dir: Number(segVal(m, "dir")) }, "Nudged") });
  if (act === "add") {
    const ranks = [14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
    const m = sheet(`<h3 style="color:var(--brass-2);margin:.1rem 0">Add a card</h3><p class="muted small" style="margin:.1rem 0 .5rem">${esc(T.desc)}</p>
      <div class="addprev" id="addprev"></div>
      <div class="seg rankseg" data-seg="r">${ranks.map((r) => `<button data-v="${r}">${L.rankLabel(r)}</button>`).join("")}</div>
      ${suitSeg("s")}
      <div class="btns"><button class="primary" id="addok" disabled>Add it${price}</button><button data-x>Cancel</button></div>`);
    const sync = () => {
      const r = Number(segVal(m, "r")), s = segVal(m, "s");
      m.querySelector("#addok").disabled = !(r && s);
      m.querySelector("#addprev").innerHTML = r && s ? cardHTML({ r, s }) : `<div class="pc ghostcard"></div>`;
    };
    m.querySelectorAll("[data-seg] button").forEach((b) => b.addEventListener("click", () => { b.parentElement.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); sync(); }));
    m.querySelector("#addok").addEventListener("click", () => tableDo("add", { r: Number(segVal(m, "r")), s: segVal(m, "s") }, "Added to deck"));
    sync();
  }
}
/** Use a Trick between rounds, on 8 cards dealt from the deck. */
function shopTrick(i) {
  const key = run.items[i], it = L.ITEMS[key];
  const hand = (run.shop.hand || []).filter((id) => run.cards[id]);
  pickCards({ ids: hand, min: it.min || 1, max: it.max, title: it.name, desc: `${esc(it.desc)}<br>Dealt from your deck for this shop.`, ok: `Use ${it.name}`,
    onOk: (p) => {
      const r = L.useItem(run, i, p); if (r.error) return toast(esc(r.error));
      closeSheet(); sfx.big(); persist(); toast(`${esc(it.name)}!`, "gold");
      if (r.money) sfx.money();
      renderShop();
    } });
}
function offerDetail(i) {
  const o = run.shop.offers[i]; if (!o || o.sold) return;
  const can = run.sandbox || run.money >= o.price;
  const full = o.kind === "char" ? run.chars.length >= L.maxChars(run) : run.items.length >= L.MAX_ITEMS;
  const m = sheet(`${o.kind === "char" ? bigChar(o.id, "", null, null, o.ed) : bigItem(o.id)}
    ${full ? `<p class="muted small">Your ${o.kind === "char" ? "Character" : "item"} slots are full. ${o.kind === "char" ? "Sell one first (tap it in your rack)." : "Use one first."}</p>` : ""}
    <div class="btns"><button class="primary" id="buy" ${can && !full ? "" : "disabled"}>Buy · ${run.sandbox ? "free" : `$${o.price}`}</button><button data-x>Close</button></div>`);
  m.querySelector("#buy").addEventListener("click", () => {
    const r = L.buy(run, i); if (r.error) return toast(esc(r.error));
    closeSheet(); sfx.money(); buzz(10); persist(); renderShop();
  });
}

// ------------------------------------------------------------------ run over
function showOver() {
  const won = run.over && run.over.won;
  if (!run._counted) { run._counted = true; bumpStats(run); persist(); }
  const st = run.stats;
  const reached = won ? run.round : run.round - 1;
  const best = st.best;
  const hands = Object.entries(st.hands).sort((a, b) => b[1] - a[1]);
  const maxS = Math.max(1, ...st.rounds.map((r) => r.score));
  const daily = slot === "daily";
  if (daily) {
    const d = load(K.daily, {});
    d.result = { round: reached, best: best ? best.score : 0, hand: best ? best.type : null };
    save(K.daily, d);
  }
  if (won) { confetti(200); sfx.win(); } else sfx.lose();
  const ov = overlay(`<div class="kicker" style="text-align:center">${modeLabel()} · seed ${esc(run.seed)}</div>
    <h2>${won ? "You beat the Back Room" : `Busted on round ${run.round}`}</h2>
    ${!won && run.over ? `<div class="sub">${fmt(run.over.score)} of ${fmt(run.over.target)} needed</div>` : `<div class="sub">All ${run.round} rounds cleared</div>`}
    <div class="sumgrid">
      <div><span>Rounds cleared</span><b class="num">${reached}</b></div>
      <div><span>Best hand</span><b class="num">${best ? fmt(best.score) : "–"}</b><br><small class="muted">${best ? esc(L.HANDS[best.type].name) : ""}</small></div>
      <div><span>Most played</span><b>${hands[0] ? esc(L.HANDS[hands[0][0]].name) : "–"}</b></div>
      <div><span>Deck</span><b class="num">${run.deck.length} cards</b></div>
    </div>
    ${best && best.cards ? `<div class="minicards">${best.cards.map((id) => run.cards[id] ? cardHTML(run.cards[id]) : "").join("")}</div>` : ""}
    <div class="kicker">Score by round</div>
    <div class="bars">${st.rounds.map((r) => `<i class="${r.failed ? "f" : ""}" style="height:${Math.max(4, (100 * r.score) / maxS)}%" title="${fmt(r.score)}"></i>`).join("")}</div>
    <div class="barlabels">${st.rounds.map((r) => `<span>${r.round}</span>`).join("")}</div>
    ${run.chars.length ? `<div class="kicker" style="margin-top:.5rem">Your build</div><div class="chips-list">${run.chars.map((c) => `<span>${esc(L.CHARACTERS[c.id].name)}</span>`).join("")}</div>` : ""}
    ${daily ? `<div id="dailyname" style="margin-top:.6rem"></div><div id="board3"></div>` : ""}
    <div style="display:grid;gap:.5rem;margin-top:.8rem">
      ${won && !daily ? `<button class="primary big" id="endless" style="margin:0">Keep going (Endless)</button>` : ""}
      ${!won && run.mode === "free" ? `<button class="primary big" id="retry" style="margin:0">Retry round ${run.round}</button>` : ""}
      ${daily ? "" : `<button class="big" id="again" style="margin:0">New Free Run</button>`}
      <button class="big ghost" id="lobby" style="margin:0">Back to the lobby</button>
    </div>`);
  ov.querySelector("#retry")?.addEventListener("click", () => {
    run._counted = false; L.retryRound(run); persist(); closeOverlay(); sel = []; renderPlay();
  });
  ov.querySelector("#endless")?.addEventListener("click", () => { L.continueEndless(run); persist(); closeOverlay(); renderShop(); });
  ov.querySelector("#again")?.addEventListener("click", () => { closeOverlay(); showSetup(); });
  ov.querySelector("#lobby").addEventListener("click", () => { closeOverlay(); showHub(); });
  if (daily) dailyNameBox(ov);
}
function dailyNameBox(ov) {
  const d = load(K.daily, {});
  const box = ov.querySelector("#dailyname"), board = ov.querySelector("#board3");
  const post = async () => { await submitDaily(d.date, d.result); renderBoard(d.date, board); };
  const name = localStorage.getItem(K.name);
  if (name) { post(); return; }
  box.innerHTML = `<label>Your name for the leaderboard<input id="nm" maxlength="20" placeholder="e.g. Scott"></label><button class="primary" id="savenm">Post my score</button>`;
  box.querySelector("#savenm").addEventListener("click", () => {
    const v = box.querySelector("#nm").value.trim(); if (!v) return;
    localStorage.setItem(K.name, v); box.innerHTML = ""; post();
  });
}

// ------------------------------------------------------------------ go
showHub();
