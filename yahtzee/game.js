import { startRoom, esc } from "../shared/room.js";
import { sfx, toast, confetti, buzz } from "../shared/fx.js";
import { db, ref, set } from "../shared/firebase.js";
import {
  UPPER, LOWER, LABELS, newState, normalize, currentUid, roll, toggleHold, choose,
  scoreFor, totals, ranking, botMove, isYahtzee,
} from "./logic.js";

const PIPS = { 1: [5], 2: [3, 7], 3: [3, 5, 7], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
const face = (v) => `<span class="face">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `<i class="${PIPS[v]?.includes(i) ? "on" : ""}"></i>`).join("")}</span>`;
const ICON = { ones: "⚀", twos: "⚁", threes: "⚂", fours: "⚃", fives: "⚄", sixes: "⚅" };
const SHORT = { ...LABELS, smStraight: "Sm straight", lgStraight: "Lg straight" };
const EMOTES = ["😂", "😎", "🔥", "😱", "👏", "😭", "🙏", "😤", "🤞", "🤩"];

const RULES = `<h2>🎲 How to play Yahtzee</h2>
<ul>
  <li>On your turn, roll up to <b>3 times</b>. Tap dice to <b>hold</b> them (they lift up and lock 🔒) between rolls.</li>
  <li>Then tap a box in your column (it shows what you'd get) and press <b>Score</b>. Every box is used once — sometimes you have to take a 0.</li>
  <li><b>Ones–Sixes:</b> add up just that number. Get <b>63+</b> in that section for a <b>+35 bonus</b>.</li>
  <li><b>3/4 of a kind:</b> sum of all dice · <b>Full house</b> (3+2): 25 · <b>Small straight</b> (4 in a row): 30 · <b>Large straight</b> (5 in a row): 40 · <b>Yahtzee</b> (5 alike): 50 · <b>Chance:</b> sum of all dice.</li>
  <li>Extra Yahtzees earn <b>+100</b> each (if your Yahtzee box has 50) and count as a joker for straights or a full house.</li>
  <li>Tap <b>your name</b> at the top of the scorecard to send an emote 😎</li>
  <li>After 13 rounds, the highest total wins.</li>
</ul>`;

let selected = null;    // category tapped by the local player
let busy = false;
let prev = null;        // previous state, for sounds & animations
let flashKey = null;
let spinUntil = 0;      // ignore taps while dice are in the air
let spinTimers = [];
let lastKey = "";       // skip full re-renders when nothing on the board changed
let emoteSeen = null;   // uid -> last emote timestamp we've shown
const emoteShow = {};   // uid -> { e, start } currently floating
let lastEmoteAt = 0;
let pickerOpen = false;  // survives re-renders (bots and other players redraw the screen constantly)

startRoom({
  id: "yahtzee",
  title: "Yahtzee",
  version: "1.3",
  emoji: "🎲",
  minPlayers: 1,
  maxPlayers: 6,
  rules: RULES,
  newState,
  botMove,
  botDelay: 1100,
  render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    const cur = currentUid(s);
    const myTurn = !s.finished && cur === ctx.uid;
    const rolled = s.rollsLeft < 3;
    const name = (u) => esc(s.names[u] || "?");
    const bots = new Set(ctx.players.filter((p) => p.bot).map((p) => p.uid));
    const short = (u) => esc((s.names[u] || "?").replace(/^🤖\s*/, ""));
    const cols = s.order;
    const lblPct = cols.length > 4 ? 30 : 34;

    // The browser that drives the bots also sends their emotes.
    const humans = ctx.players.filter((p) => !p.bot && p.online);
    const runner = humans.find((p) => p.uid === (ctx.lobby.meta || {}).host) || humans[0];
    const amRunner = !!runner && runner.uid === ctx.uid;
    const sendEmote = (uid, e) => {
      const t = Date.now();
      if (uid === ctx.uid) { emoteSeen = emoteSeen || {}; emoteSeen[uid] = t; emoteShow[uid] = { e, start: t }; renderEmotes(el, cols, lblPct); sfx.tap(); }
      return set(ref(db, `lobbies/yahtzee/${ctx.lobbyId}/emotes/${uid}`), { e, t }).catch((err) => { console.error(err); toast("Emote didn't send", "pink"); });
    };

    // ---- emotes arriving
    const em = ctx.lobby.emotes || {};
    if (emoteSeen === null) emoteSeen = Object.fromEntries(Object.entries(em).map(([u, v]) => [u, v.t]));
    for (const [u, v] of Object.entries(em)) {
      if (v && v.t !== emoteSeen[u]) { emoteSeen[u] = v.t; emoteShow[u] = { e: v.e, start: Date.now() }; sfx.tap(); }
    }

    // Nothing on the board changed (e.g. only an emote or someone's online flag): just refresh the emotes.
    const key = JSON.stringify(ctx.state) + "|" + selected + "|" + ctx.players.map((p) => p.uid + p.online).join();
    if (key === lastKey && el.querySelector(".yz")) { renderEmotes(el, cols, lblPct); return; }
    lastKey = key;

    // ---- effects (compare with previous state)
    let animate = false;
    if (prev && prev.order.join() === s.order.join()) {
      if (s.rollId !== prev.rollId && rolled) { animate = true; sfx.roll(); buzz(10); }
      const lk = (x) => (x.last ? `${x.last.uid}:${x.last.cat}:${Object.keys(x.scores[x.last.uid] || {}).length}` : "");
      if (lk(s) && lk(s) !== lk(prev)) {
        flashKey = `${s.last.uid}:${s.last.cat}`;
        s.last.pts ? sfx.score() : sfx.zero();
        // Bots react to their own scores now and then.
        if (amRunner && bots.has(s.last.uid)) {
          const { pts, cat } = s.last;
          const e = cat === "yahtzee" && pts === 50 ? "🤩" : pts >= 40 ? "😎" : pts === 0 && (cat === "yahtzee" || cat === "lgStraight") ? "😭"
            : pts === 0 && Math.random() < 0.4 ? "😤" : pts >= 25 && Math.random() < 0.5 ? "🔥" : null;
          if (e) setTimeout(() => sendEmote(s.last.uid, e), 500);
        }
      }
      if (myTurn && cur !== currentUid(prev) && s.order.length > 1) { sfx.turn(); buzz([20, 40, 20]); }
      if (s.finished && !prev.finished) {
        const r = ranking(s);
        const mine = r.find((p) => p.uid === ctx.uid);
        if (mine && mine.total === r[0].total) {
          toast(s.order.length > 1 ? "You win! 🏆" : `${r[0].total} points!`, "gold"); confetti(220); sfx.win();
        } else { toast(`${esc(r[0].name)} wins!`, "pink"); sfx.lose(); }
      }
    }
    if (!prev || s.rollId !== prev.rollId || !myTurn) selected = null;
    prev = s;

    const online = Object.fromEntries(ctx.players.map((p) => [p.uid, p.online || p.bot]));
    const act = async (fn) => {
      if (busy) return; busy = true;
      try { await ctx.act(fn); } catch (e) { console.error(e); } finally { busy = false; }
    };

    // ---- status line (always two lines tall, so nothing below it moves)
    let status, sub = "";
    if (s.finished) {
      const r = ranking(s);
      const top = r.filter((p) => p.total === r[0].total);
      status = s.order.length === 1 ? `🏁 Final score: ${r[0].total}`
        : `🏆 ${top.map((p) => esc(p.name)).join(" & ")} win${top.length > 1 ? "" : "s"}!`;
    } else if (myTurn) {
      status = !rolled ? "Your turn!" : s.rollsLeft ? "Tap dice to hold — or pick a box" : "Pick a box to score";
    } else {
      status = `${name(cur)}'s turn${online[cur] === false ? " (offline)" : ""}`;
    }
    if (s.last) sub = `${name(s.last.uid)} scored ${s.last.pts} in ${SHORT[s.last.cat]}`;

    // ---- scorecard
    const card = (u) => s.scores[u] || {};
    const tc = (u) => (u === cur && !s.finished ? "turn" : "");
    const cell = (u, cat) => {
      const c = card(u);
      const fl = flashKey === `${u}:${cat}` ? "flash" : "";
      if (c[cat] != null) return `<td class="done ${fl} ${tc(u)}"><span class="cv">${c[cat]}</span></td>`;
      if (u === ctx.uid && myTurn && rolled) {
        const pts = scoreFor(cat, s.dice, c);
        return `<td class="${tc(u)}"><button class="opt ${selected === cat ? "sel" : ""} ${pts ? "" : "zero"}" data-cat="${cat}">${pts}</button></td>`;
      }
      return `<td class="${tc(u)}"></td>`;
    };
    const row = (cat) => `<tr><th>${ICON[cat] ? `<span class="ico">${ICON[cat]}</span>` : ""}${SHORT[cat]}</th>${cols.map((u) => cell(u, cat)).join("")}</tr>`;
    const t = Object.fromEntries(cols.map((u) => [u, totals(card(u), s.bonus[u] || 0)]));
    const anyYB = cols.some((u) => t[u].yahtzeeBonus > 0);
    const canEmote = !ctx.spectator && cols.includes(ctx.uid);

    // ---- one big button in the thumb zone
    let btn;
    if (s.finished) {
      btn = ctx.spectator ? "" : `<div class="endbar"><button id="again" class="primary big">Play again</button><button id="lobby" class="big">Lobby</button></div>`;
    } else if (!myTurn) {
      btn = `<button class="big" disabled>${rolled ? `${name(cur)} is rolling · ${s.rollsLeft} left` : `Waiting for ${name(cur)}…`}</button>`;
    } else if (selected) {
      btn = `<button id="ok" class="primary big">✓ Score ${scoreFor(selected, s.dice, card(ctx.uid))} in ${SHORT[selected]}</button>`;
    } else if (s.rollsLeft > 0) {
      btn = `<button id="roll" class="primary big">🎲 ${rolled ? `Roll again · ${s.rollsLeft} left` : "Roll the dice"}</button>`;
    } else btn = `<button class="big" disabled>👆 Tap a box above to score</button>`;

    const canHold = myTurn && rolled;
    let k = 0;
    el.innerHTML = `
      <div class="screen yz">
        <div class="statusbar">${status}<span class="sub">${sub || "&nbsp;"}</span></div>
        <div class="yz-card">
          <table class="score">
            <colgroup><col class="lbl" style="width:${lblPct}%">${cols.map(() => "<col>").join("")}</colgroup>
            <thead><tr><th></th>${cols.map((u) => `<th class="${tc(u)} ${online[u] === false ? "offline" : ""} ${u === ctx.uid && canEmote ? "mecol" : ""}" ${u === ctx.uid && canEmote ? `data-emote-open title="Send an emote"` : ""}>${short(u)}<small>${u === ctx.uid ? "you 😀" : bots.has(u) ? "🤖" : "&nbsp;"}</small></th>`).join("")}</tr></thead>
            <tbody>
              ${UPPER.map(row).join("")}
              <tr class="sum"><th>Bonus <small class="muted">63+</small></th>${cols.map((u) =>
                `<td class="${t[u].upperBonus ? "got" : ""} ${tc(u)}">${t[u].upperBonus ? "+35" : `${t[u].upper}/63`}</td>`).join("")}</tr>
              ${LOWER.map(row).join("")}
              ${anyYB ? `<tr class="sum"><th>Yahtzee bonus</th>${cols.map((u) => `<td class="${tc(u)}">${t[u].yahtzeeBonus ? "+" + t[u].yahtzeeBonus : ""}</td>`).join("")}</tr>` : ""}
              <tr class="grand"><th>Total</th>${cols.map((u) => `<td class="${tc(u)}">${t[u].grand}</td>`).join("")}</tr>
            </tbody>
          </table>
          <div class="emote-layer"></div>
          ${canEmote ? `<div class="emote-picker" ${pickerOpen ? "" : "hidden"}>${EMOTES.map((e) => `<button data-emote="${e}">${e}</button>`).join("")}</div>` : ""}
        </div>
        <div class="yz-dock">
          <div class="dice">${s.dice.map((v, i) => {
            const held = s.held[i] && rolled, spin = animate && !s.held[i];
            return `<div class="dslot ${held ? "held" : ""} ${spin ? "rolling" : ""}" style="--k:${spin ? k++ : 0}">
              <span class="dshadow"></span>
              <button class="die ${rolled ? "" : "blank"} ${canHold ? "tappable" : ""}" data-i="${i}" ${canHold ? "" : "disabled"}
                aria-label="Die ${i + 1}${held ? " (held)" : ""}">${rolled ? face(v) : "?"}<span class="lock">🔒</span></button>
              <span class="htag">HELD</span>
            </div>`;
          }).join("")}
          </div>
          ${btn}
        </div>
      </div>`;
    flashKey = null;
    fitRows(el);
    renderEmotes(el, cols, lblPct);

    // ---- roll animation: unheld dice are tossed up, tumble, flicker faces, then land one after another
    spinTimers.forEach(clearTimeout); spinTimers = [];
    if (animate) {
      const slots = [...el.querySelectorAll(".dslot.rolling")];
      const dur = (n) => 640 + n * 85;
      spinUntil = Date.now() + dur(slots.length - 1) + 120;
      slots.forEach((slot, n) => {
        const d = slot.querySelector(".die");
        const final = s.dice[+d.dataset.i];
        const flick = () => { d.firstElementChild.outerHTML = face(1 + Math.floor(Math.random() * 6)); };
        for (let tt = 0; tt < dur(n) - 140; tt += 75) spinTimers.push(setTimeout(flick, tt));
        spinTimers.push(setTimeout(() => { d.firstElementChild.outerHTML = face(final); }, dur(n) - 140));
        spinTimers.push(setTimeout(() => { slot.classList.remove("rolling"); slot.classList.add("land"); sfx.tap(); }, dur(n)));
      });
      if (isYahtzee(s.dice)) {
        const bonus = (s.scores[cur] || {}).yahtzee === 50;
        spinTimers.push(setTimeout(() => celebrate(el, cur === ctx.uid ? "You rolled a Yahtzee!" : `${short(cur)} rolled a Yahtzee!`, bonus), dur(slots.length - 1) + 150));
        if (amRunner && bots.has(cur)) setTimeout(() => sendEmote(cur, "🤩"), 1400);
      }
    }

    // ---- events
    el.querySelector("#roll")?.addEventListener("click", () => {
      if (Date.now() < spinUntil) return;
      selected = null; act((st) => roll(st, ctx.uid));
    });
    el.querySelectorAll(".die").forEach((b) => b.addEventListener("click", () => {
      if (Date.now() < spinUntil) return;
      const slot = b.parentElement, nowHeld = !slot.classList.contains("held");
      slot.classList.toggle("held", nowHeld);  // instant feedback; Firebase confirms
      nowHeld ? sfx.score() : sfx.tap(); buzz(8);
      act((st) => toggleHold(st, ctx.uid, +b.dataset.i));
    }));
    el.querySelectorAll(".opt").forEach((b) => b.addEventListener("click", () => {
      sfx.tap();
      selected = selected === b.dataset.cat ? null : b.dataset.cat;
      this.render(el, ctx); // same state as before, so no effects replay
    }));
    el.querySelector("#ok")?.addEventListener("click", () => { const c = selected; selected = null; act((st) => choose(st, ctx.uid, c)); });
    el.querySelector("#again")?.addEventListener("click", () => ctx.restart(s.order.map((uid) => ({ uid, name: s.names[uid] }))));
    el.querySelector("#lobby")?.addEventListener("click", () => ctx.backToLobby());

    // emote picker (its open/closed state lives outside the DOM, so redraws don't close it)
    const picker = el.querySelector(".emote-picker");
    const setPicker = (open) => { pickerOpen = open; if (picker) picker.hidden = !open; };
    el.querySelector("[data-emote-open]")?.addEventListener("click", (e) => { e.stopPropagation(); setPicker(!pickerOpen); sfx.tap(); });
    el.querySelector(".yz-card")?.addEventListener("click", (e) => { if (pickerOpen && !e.target.closest(".emote-picker, [data-emote-open]")) setPicker(false); });
    picker?.querySelectorAll("[data-emote]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation();
      setPicker(false);
      if (Date.now() - lastEmoteAt < 1000) return;  // gentle spam limit
      lastEmoteAt = Date.now();
      sendEmote(ctx.uid, b.dataset.emote);
    }));
  },
});

/** Give every scorecard row the same fixed height, so rows never shift when buttons appear. */
function fitRows(el) {
  const yc = el.querySelector(".yz-card"), table = el.querySelector("table.score");
  if (!yc || !table) return;
  const rows = table.tBodies[0].rows.length;
  const avail = yc.clientHeight - 8 - table.tHead.offsetHeight;
  const rh = Math.max(16, Math.floor(avail / rows));
  if (el.style.getPropertyValue("--rh") !== `${rh}px`) el.style.setProperty("--rh", `${rh}px`);
}

/** Floating emote bubbles over each player's column. */
function renderEmotes(el, cols, lblPct) {
  const layer = el.querySelector(".emote-layer");
  if (!layer) return;
  const now = Date.now(), colW = (100 - lblPct) / cols.length;
  layer.innerHTML = Object.entries(emoteShow).filter(([u, v]) => now - v.start < 3000 && cols.includes(u)).map(([u, v]) =>
    `<span class="emote" style="left:${lblPct + colW * (cols.indexOf(u) + 0.5)}%;animation-delay:${-(now - v.start)}ms">${esc(v.e)}</span>`).join("");
}

/** Big Yahtzee moment: dice dance, rays, banner, confetti, fanfare. */
function celebrate(el, text, bonus) {
  el.querySelector(".dice")?.classList.add("yahtzee");
  const c = document.createElement("div");
  c.className = "yz-celebrate";
  c.innerHTML = `<div class="rays"></div><div class="word">YAHTZEE!</div><div class="who">${esc(text)}${bonus ? " <b>+100 bonus</b>" : ""}</div>`;
  document.body.appendChild(c);
  sfx.big(); setTimeout(() => sfx.win(), 380);
  buzz([40, 60, 40, 60, 140]);
  confetti(200); setTimeout(() => confetti(160), 450);
  setTimeout(() => { c.classList.add("bye"); el.querySelector(".dice")?.classList.remove("yahtzee"); }, 2300);
  setTimeout(() => c.remove(), 2800);
}
