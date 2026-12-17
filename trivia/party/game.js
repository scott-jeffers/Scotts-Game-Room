import { startRoom } from "../../shared/room.js";
import { sfx, toast, confetti, buzz } from "../../shared/fx.js";
import { CATS, CAT_IDS, esc, loadCats, catPill, learnMore, preloadQ, choiceBtn, hash, initials, factLine, afterRow, bindFeedback, logEvent, qMedia } from "../common.js";
import { newState, normalize, current, answer, allIn, reveal, next, ranking, botMove, LIMIT, REVEAL_MS } from "./logic.js";

const RULES = `<h2>🎉 How to play Trivia Party</h2>
<ul>
  <li>Everyone gets the same question at the same time. Tap your answer before the timer runs out.</li>
  <li><b>Scoring:</b> 500 for a right answer, up to <b>+500 for speed</b>, and <b>+100 per answer</b> in a 🔥 streak (up to +500).</li>
  <li>After each question you'll see who picked what and the running scores.</li>
  <li>The host can pick <b>categories</b> in the lobby (none ticked = a mix of everything) and turn on a 20-question <b>Marathon</b>.</li>
  <li>Short on friends? Add 🤖 bots — easy, medium or hard.</li>
</ul>
<p class="muted small">Questions are built every night from Wikidata and Wikipedia.</p>`;

const color = (uid) => `hsl(${hash(uid) % 360} 65% 45%)`;
const av = (uid, name) => `<span class="av" style="background:${color(uid)}">${esc(initials(name))}</span>`;
const fmt = (n) => Number(n || 0).toLocaleString("en-US");

let bank = [];
try { bank = await loadCats(); } catch (e) { console.error(e); }

// ---- local, per-browser state
let prev = null;                 // previous state, for sounds
let qStart = { i: -1, t: 0 };    // when this browser first showed the current question
let myPick = null;               // optimistic: what I just tapped
let raf = 0;
let latest = null;               // newest { el, ctx, s } — tap handler reads this, not stale closures
let lastKey = null;              // skip redraws that wouldn't change anything on screen
let runKey = null, runTimer = 0; // the runner's phase timer

function schedule(key, ms, fn) {
  if (runKey === key) return;
  clearTimeout(runTimer);
  runKey = key;
  runTimer = setTimeout(fn, Math.max(0, ms));
}

startRoom({
  id: "trivia",
  back: { href: "../", label: "Trivia" },
  title: "Trivia Party",
  emoji: "🎉",
  minPlayers: 1,
  maxPlayers: 12,
  rules: RULES,
  options: [
    { key: "long", label: "Marathon", help: "20 questions instead of 10." },
    { key: "zoom", label: "🔍 Zoom-in pictures", help: "Pictures start zoomed right in and pull back over 15 seconds." },
    ...CAT_IDS.map((c, i) => ({
      key: "cat_" + c, label: `${CATS[c].emoji} ${CATS[c].name}`,
      help: i === 0 ? "Tick categories to play only those. None ticked = a mix of everything." : "",
    })),
  ],
  newState: (players, options) => newState(players, options, bank),
  botMove,
  botDelay: 2200,
  render,
});

function render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    latest = { el, ctx, s };
    bindTaps(el);
    bindFeedback(el, (k) => toast(k === "flag" ? "Thanks — we'll check that one" : "Thanks!", "gold"));
    const q = current(s);
    const me = ctx.uid;
    const playing = !ctx.spectator && s.order.includes(me);
    const online = new Set(ctx.players.filter((p) => p.online || p.bot).map((p) => p.uid));
    const active = new Set(s.order.filter((u) => online.has(u)));

    // ---- new question / phase effects
    if (s.phase === "q" && qStart.i !== s.i) { qStart = { i: s.i, t: performance.now() }; myPick = null; }
    if (prev && prev.seq !== s.seq) {
      if (s.phase === "r" && playing) {
        const mine = s.last[me];
        logEvent(q.id, "a", !!(mine && mine.ok));
        if (mine && mine.ok) { sfx.score(); buzz(15); if ((s.streaks[me] || 0) >= 3) toast(`🔥 ${s.streaks[me]} in a row!`, "gold"); }
        else { sfx.zero(); buzz([40, 30, 40]); }
      } else if (s.phase === "q") sfx.turn();
      else if (s.phase === "end") {
        const r = ranking(s);
        if (r[0] && r[0].uid === me) { toast("You win! 🏆", "gold"); confetti(240); sfx.win(); }
        else if (r[0]) { toast(`${esc(r[0].name)} wins!`, "pink"); confetti(120); sfx.lose(); }
      }
    }
    prev = s;
    if (s.phase === "r" && s.qs[s.i + 1]) preloadQ(s.qs[s.i + 1]);

    drive(s, ctx, active);

    // Only redraw when something visible changed. Redrawing on every update (bots answering, people
    // coming online) used to replace the buttons mid-tap, so some taps never registered.
    const key = [s.seq, s.phase, s.i, Object.keys(s.picks).sort().join(","), [...online].sort().join(","),
      myPick, ctx.spectator, s.order.join(",")].join("|");
    if (key === lastKey && el.querySelector(".tv, .podium")) return;
    lastKey = key;
    cancelAnimationFrame(raf);

    if (s.phase === "end") return renderEnd(el, ctx, s);

    const elapsed = performance.now() - qStart.t;
    const picked = (s.picks[me] && s.picks[me].c) ?? myPick;
    const reveal = s.phase === "r";
    const pickedBy = (i) => s.order.filter((u) => s.last[u] && s.last[u].c === i);

    const choice = (c, i) => {
      let cls = "";
      if (reveal) cls = i === q.ans ? "right pop" : i === (s.last[me] && s.last[me].c) ? "wrong" : "dim";
      else if (picked === i) cls = "picked";
      const who = reveal ? pickedBy(i) : [];
      const extra = who.length ? `<span class="picks">${who.slice(0, 5).map((u) => av(u, s.names[u])).join("")}${who.length > 5 ? `<span class="muted small">+${who.length - 5}</span>` : ""}</span>` : "";
      return choiceBtn(q, c, i, cls, reveal || picked != null || !playing, extra);
    };

    const waitingFor = s.order.filter((u) => active.has(u) && !s.picks[u] && !(u === me && myPick != null)).length;
    let dock = "";
    if (reveal) {
      const mine = s.last[me];
      const r = ranking(s);
      dock = `
        ${playing ? `<div class="reveal-line ${mine && mine.ok ? "good" : "bad"}">${mine && mine.ok
          ? `✓ Correct! <b>+${fmt(mine.pts)}</b>${(s.streaks[me] || 0) >= 2 ? ` <span class="streak">🔥${s.streaks[me]}</span>` : ""}`
          : mine && mine.c >= 0 ? "✗ Not quite" : "⏰ Out of time"}</div>` : ""}
        ${q.note ? `<div class="note">${esc(q.note)}</div>` : ""}
        ${factLine(q)}
        <ol class="standings">${r.map((p, i) => `
          <li class="${p.uid === me ? "me" : ""}"><span class="center">${["🥇", "🥈", "🥉"][i] || i + 1}</span>${av(p.uid, p.name)}
            <span class="nm">${esc(p.name)}</span>
            <span class="gain ${s.last[p.uid] && s.last[p.uid].pts ? "" : "zero"}">${s.last[p.uid] && s.last[p.uid].pts ? "+" + fmt(s.last[p.uid].pts) : "—"}</span>
            <span class="tot">${fmt(p.score)}</span></li>`).join("")}</ol>
        <div class="waiting-msg">${s.i + 1 >= s.qs.length ? "Final results coming up…" : "Next question coming up…"}</div>`;
    } else {
      dock = `<div class="pp-players">${s.order.map((u) => `
          <span class="pchip ${s.picks[u] ? "done" : ""} ${online.has(u) ? "" : "off"}">${av(u, s.names[u])}<span class="nm">${esc(String(s.names[u] || "?").replace(/^🤖\s*/, "🤖"))}</span></span>`).join("")}</div>
        <div class="waiting-msg">${!playing ? "You're watching." : picked != null ? (waitingFor ? `Locked in! Waiting for ${waitingFor} more…` : "Locked in!") : "&nbsp;"}</div>`;
    }

    el.innerHTML = `
      <div class="screen tv ${reveal ? "revealed" : ""} ${q.ci ? "pics" : ""}">
        <div class="tv-top">
          <span class="fun">Question ${s.i + 1} <span class="muted">/ ${s.qs.length}</span></span>
          ${playing ? `<div class="tv-score">⭐ ${fmt(s.scores[me])}</div>` : ""}
        </div>
        <div class="tv-timer ${reveal ? "stopped" : ""}"><i style="transform:scaleX(${reveal ? 0 : Math.max(0, 1 - elapsed / LIMIT)})"></i></div>
        <div class="tv-qcard ${reveal ? "compact" : ""}">
          <div class="tv-meta">${catPill(q.c)}<span class="tv-secs">${reveal ? "" : Math.max(0, Math.ceil((LIMIT - elapsed) / 1000))}</span></div>
          ${!reveal ? qMedia(q, { zoom: !!s.zoom, elapsed }) : ""}
          <div class="tv-qtext ${q.q.length > 140 ? "long" : ""}">${esc(q.q)}</div>
          ${reveal ? afterRow(q) : ""}
        </div>
        <div class="tv-choices n${q.choices.length}">${q.choices.map(choice).join("")}</div>
        <div class="tv-dock party-dock">${dock}</div>
      </div>`;


    // ---- live countdown
    if (!reveal) {
      const bar = el.querySelector(".tv-timer i");
      const secs = el.querySelector(".tv-secs");
      let lastSec = null;
      const frame = () => {
        const left = Math.max(0, LIMIT - (performance.now() - qStart.t));
        bar.style.transform = `scaleX(${left / LIMIT})`;
        const sec = Math.ceil(left / 1000);
        if (sec !== lastSec) {
          secs.textContent = sec; lastSec = sec;
          if (sec <= 5 && sec > 0) { secs.classList.add("hurry"); if (picked == null && playing) sfx.tap(); }
        }
        if (left > 0) raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    }
}

// One listener on the game container, bound once. Answers on finger-down (no waiting for the tap to
// finish), reads the newest state, and retries if the save doesn't go through.
function bindTaps(el) {
  if (el._triviaTaps) return;
  el._triviaTaps = true;
  const onTap = (e) => {
    const b = e.target.closest(".choice[data-i]");
    if (!b || !latest || (e.type === "pointerdown" && e.button > 0)) return;
    const { ctx, s } = latest;
    const me = ctx.uid;
    if (ctx.spectator || !s.order.includes(me) || s.phase !== "q" || s.picks[me] || myPick != null) return;
    const i = +b.dataset.i;
    const qi = s.i;
    const ms = performance.now() - qStart.t;
    myPick = i; sfx.tap(); buzz(10);
    render(latest.el, latest.ctx);
    send(ctx, me, qi, i, ms, 0);
  };
  el.addEventListener("pointerdown", onTap);
  el.addEventListener("click", onTap); // keyboard / assistive tech
}

async function send(ctx, me, qi, i, ms, attempt) {
  let ok = false;
  try {
    const res = await ctx.act((st) => (st.i === qi ? answer(st, me, i, ms) : undefined));
    const cur = res && res.snapshot ? res.snapshot.val() : null;
    ok = (res && res.committed) || !!(cur && cur.picks && cur.picks[me]) || !!(cur && (cur.i !== qi || cur.phase !== "q"));
  } catch (e) { console.warn("answer not saved", e); }
  if (ok) return;
  if (attempt < 2) return setTimeout(() => send(ctx, me, qi, i, ms, attempt + 1), 300 * (attempt + 1));
  // Still not saved and the question is still open: let the player tap again.
  if (latest && latest.s.i === qi && latest.s.phase === "q" && myPick === i) {
    myPick = null; lastKey = null;
    toast("That didn't go through — tap again", "pink");
    render(latest.el, latest.ctx);
  }
}

// One browser moves the game along: the host if online, otherwise the first online human.
function drive(s, ctx, active) {
  const humans = ctx.players.filter((p) => !p.bot && p.online);
  const host = ctx.lobby.meta && ctx.lobby.meta.host;
  const runner = humans.find((p) => p.uid === host) || humans[0];
  if (!runner || runner.uid !== ctx.uid || ctx.spectator) { clearTimeout(runTimer); runKey = null; return; }
  const i = s.i;
  if (s.phase === "q") {
    if (allIn(s, active)) schedule(`${s.seq}:all`, 900, () => ctx.act((st) => reveal(st, i)));
    else schedule(`${s.seq}:time`, LIMIT + 800 - (performance.now() - qStart.t), () => ctx.act((st) => reveal(st, i)));
  } else if (s.phase === "r") {
    schedule(`${s.seq}:next`, REVEAL_MS + (current(s).note ? 1500 : 0), () => ctx.act((st) => next(st, i)));
  } else { clearTimeout(runTimer); runKey = null; }
}

function renderEnd(el, ctx, s) {
  const r = ranking(s);
  const me = ctx.uid;
  const step = (p, n) => p ? `<div class="step p${n}">${av(p.uid, p.name)}<span class="pn">${esc(p.name)}</span>
    <span class="ps">${fmt(p.score)} · ${p.right}/${s.qs.length}</span><div class="block">${n}</div></div>` : `<div class="step p${n}"></div>`;
  el.innerHTML = `
    <div class="screen tv">
      <div class="statusbar">🏁 Final scores</div>
      <div class="podium">${step(r[1], 2)}${step(r[0], 1)}${step(r[2], 3)}</div>
      <ol class="standings">${r.map((p, i) => `
        <li class="${p.uid === me ? "me" : ""}"><span class="center">${i + 1}</span>${av(p.uid, p.name)}<span class="nm">${esc(p.name)}</span>
          <span class="gain zero">${p.right}/${s.qs.length} right</span><span class="tot">${fmt(p.score)}</span></li>`).join("")}</ol>
      ${ctx.spectator ? "" : `<div class="endbar"><button id="again" class="primary big">Play again</button><button id="lobby" class="big">Lobby</button></div>`}
    </div>`;
  el.querySelector("#again")?.addEventListener("click", () => ctx.restart(s.order.map((uid) => ({ uid, name: s.names[uid] }))));
  el.querySelector("#lobby")?.addEventListener("click", () => ctx.backToLobby());
}
