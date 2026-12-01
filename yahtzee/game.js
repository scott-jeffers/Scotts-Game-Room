import { startRoom, esc } from "../shared/room.js";
import { sfx, toast, confetti, buzz } from "../shared/fx.js";
import {
  UPPER, LOWER, LABELS, newState, normalize, currentUid, roll, toggleHold, choose,
  scoreFor, totals, ranking, botMove, isYahtzee,
} from "./logic.js";

const PIPS = { 1: [5], 2: [3, 7], 3: [3, 5, 7], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
const face = (v) => `<span class="face">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `<i class="${PIPS[v]?.includes(i) ? "on" : ""}"></i>`).join("")}</span>`;
const ICON = { ones: "⚀", twos: "⚁", threes: "⚂", fours: "⚃", fives: "⚄", sixes: "⚅" };
const SHORT = { ...LABELS, smStraight: "Sm straight", lgStraight: "Lg straight" };

const RULES = `<h2>🎲 How to play Yahtzee</h2>
<ul>
  <li>On your turn, roll up to <b>3 times</b>. Tap dice to <b>hold</b> them between rolls.</li>
  <li>Then tap a box in your column (it shows what you'd get) and press <b>Score</b>. Every box is used once — sometimes you have to take a 0.</li>
  <li><b>Ones–Sixes:</b> add up just that number. Get <b>63+</b> in that section for a <b>+35 bonus</b>.</li>
  <li><b>3/4 of a kind:</b> sum of all dice · <b>Full house</b> (3+2): 25 · <b>Small straight</b> (4 in a row): 30 · <b>Large straight</b> (5 in a row): 40 · <b>Yahtzee</b> (5 alike): 50 · <b>Chance:</b> sum of all dice.</li>
  <li>Extra Yahtzees earn <b>+100</b> each (if your Yahtzee box has 50) and count as a joker for straights or a full house.</li>
  <li>After 13 rounds, the highest total wins.</li>
</ul>`;

let selected = null;   // category tapped by the local player
let busy = false;
let prev = null;       // previous state, for sounds & animations
let flashKey = null;
let spinUntil = 0;      // ignore taps while dice are tumbling
let spinTimers = [];

startRoom({
  id: "yahtzee",
  title: "Yahtzee",
  emoji: "🎲",
  minPlayers: 1,
  maxPlayers: 6,
  rules: RULES,
  newState,
  botMove,
  botDelay: 950,
  render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    const cur = currentUid(s);
    const myTurn = !s.finished && cur === ctx.uid;
    const rolled = s.rollsLeft < 3;
    const name = (u) => esc(s.names[u] || "?");
    const bots = new Set(ctx.players.filter((p) => p.bot).map((p) => p.uid));
    const short = (u) => esc((s.names[u] || "?").replace(/^🤖\s*/, ""));

    // ---- effects (compare with previous state)
    let animate = false;
    if (prev && prev.order.join() === s.order.join()) {
      if (s.rollId !== prev.rollId && rolled) {
        animate = true; sfx.roll(); buzz(10);
        if (isYahtzee(s.dice)) setTimeout(() => { toast("YAHTZEE! 🎉", "gold"); confetti(); sfx.big(); }, 450);
      }
      const lk = (x) => (x.last ? `${x.last.uid}:${x.last.cat}:${Object.keys(x.scores[x.last.uid] || {}).length}` : "");
      if (lk(s) && lk(s) !== lk(prev)) {
        flashKey = `${s.last.uid}:${s.last.cat}`;
        s.last.pts ? sfx.score() : sfx.zero();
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

    // ---- status line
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
    const cols = s.order;
    const card = (u) => s.scores[u] || {};
    const tc = (u) => (u === cur && !s.finished ? "turn" : "");
    const cell = (u, cat) => {
      const c = card(u);
      const fl = flashKey === `${u}:${cat}` ? "flash" : "";
      if (c[cat] != null) return `<td class="done ${fl} ${tc(u)}">${c[cat]}</td>`;
      if (u === ctx.uid && myTurn && rolled) {
        const pts = scoreFor(cat, s.dice, c);
        return `<td class="${tc(u)}"><button class="opt ${selected === cat ? "sel" : ""} ${pts ? "" : "zero"}" data-cat="${cat}">${pts}</button></td>`;
      }
      return `<td class="${tc(u)}"></td>`;
    };
    const row = (cat) => `<tr><th>${ICON[cat] ? `<span class="ico">${ICON[cat]}</span>` : ""}${SHORT[cat]}</th>${cols.map((u) => cell(u, cat)).join("")}</tr>`;
    const t = Object.fromEntries(cols.map((u) => [u, totals(card(u), s.bonus[u] || 0)]));
    const anyYB = cols.some((u) => t[u].yahtzeeBonus > 0);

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
    el.innerHTML = `
      <div class="screen yz">
        <div class="statusbar">${status}<span class="sub">${sub}</span></div>
        <div class="yz-card">
          <table class="score">
            <colgroup><col class="lbl" style="width:${cols.length > 4 ? 30 : 34}%">${cols.map(() => "<col>").join("")}</colgroup>
            <thead><tr><th></th>${cols.map((u) => `<th class="${tc(u)} ${online[u] === false ? "offline" : ""}">${short(u)}<small>${u === ctx.uid ? "you" : bots.has(u) ? "🤖" : "&nbsp;"}</small></th>`).join("")}</tr></thead>
            <tbody>
              ${UPPER.map(row).join("")}
              <tr class="sum"><th>Bonus <small class="muted">63+</small></th>${cols.map((u) =>
                `<td class="${t[u].upperBonus ? "got" : ""} ${tc(u)}">${t[u].upperBonus ? "+35" : `${t[u].upper}/63`}</td>`).join("")}</tr>
              ${LOWER.map(row).join("")}
              ${anyYB ? `<tr class="sum"><th>Yahtzee bonus</th>${cols.map((u) => `<td class="${tc(u)}">${t[u].yahtzeeBonus ? "+" + t[u].yahtzeeBonus : ""}</td>`).join("")}</tr>` : ""}
              <tr class="grand"><th>Total</th>${cols.map((u) => `<td class="${tc(u)}">${t[u].grand}</td>`).join("")}</tr>
            </tbody>
          </table>
        </div>
        <div class="yz-dock">
          <div class="dice">${s.dice.map((v, i) => `
            <button class="die ${s.held[i] && rolled ? "held" : ""} ${animate && !s.held[i] ? "rolling" : ""} ${rolled ? "" : "blank"}"
              data-i="${i}" ${canHold ? "" : "disabled"} aria-label="Die ${i + 1}">${rolled ? face(v) : "?"}</button>`).join("")}
          </div>
          ${btn}
        </div>
      </div>`;
    flashKey = null;

    // ---- rolling animation: unheld dice flicker through random faces, then land one by one
    spinTimers.forEach(clearTimeout); spinTimers = [];
    if (animate) {
      const rolling = [...el.querySelectorAll(".die.rolling")];
      spinUntil = Date.now() + 450 + rolling.length * 90;
      rolling.forEach((d, k) => {
        const final = s.dice[+d.dataset.i];
        const stopAt = 420 + k * 90;
        const tick = (t) => {
          if (t >= stopAt) {
            d.innerHTML = face(final);
            d.classList.remove("rolling"); d.classList.add("land");
            sfx.tap();
            return;
          }
          d.innerHTML = face(1 + Math.floor(Math.random() * 6));
          spinTimers.push(setTimeout(() => tick(t + 70), 70));
        };
        tick(0);
      });
    }

    // ---- events
    el.querySelector("#roll")?.addEventListener("click", () => {
      if (Date.now() < spinUntil) return;
      selected = null; act((st) => roll(st, ctx.uid));
    });
    el.querySelectorAll(".die").forEach((b) => b.addEventListener("click", () => {
      if (Date.now() < spinUntil) return;
      sfx.tap(); act((st) => toggleHold(st, ctx.uid, +b.dataset.i));
    }));
    el.querySelectorAll(".opt").forEach((b) => b.addEventListener("click", () => {
      sfx.tap();
      selected = selected === b.dataset.cat ? null : b.dataset.cat;
      this.render(el, ctx); // same state as before, so no effects replay
    }));
    el.querySelector("#ok")?.addEventListener("click", () => { const c = selected; selected = null; act((st) => choose(st, ctx.uid, c)); });
    el.querySelector("#again")?.addEventListener("click", () => ctx.restart(s.order.map((uid) => ({ uid, name: s.names[uid] }))));
    el.querySelector("#lobby")?.addEventListener("click", () => ctx.backToLobby());
  },
});
