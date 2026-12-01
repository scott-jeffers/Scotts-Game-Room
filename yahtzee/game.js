import { startRoom, esc } from "../shared/room.js";
import {
  UPPER, LOWER, LABELS, HINTS, newState, normalize, currentUid, roll, toggleHold, choose,
  scoreFor, totals, ranking, botMove,
} from "./logic.js";

const PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
const die = (v) => `<span class="face">${[1,2,3,4,5,6,7,8,9].map((i) => `<i class="${PIPS[v]?.includes(i) ? "on" : ""}"></i>`).join("")}</span>`;

let selected = null;   // category the local player tapped (asks to confirm)
let seenRoll = -1;     // for the roll animation
let busy = false;

startRoom({
  id: "yahtzee",
  title: "Yahtzee",
  emoji: "🎲",
  minPlayers: 1,
  maxPlayers: 6,
  newState,
  botMove,
  botDelay: 1000,
  render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    const cur = currentUid(s);
    const myTurn = !s.finished && cur === ctx.uid;
    const rolled = s.rollsLeft < 3;
    const animate = s.rollId !== seenRoll && seenRoll !== -1;
    if (s.rollId !== seenRoll) { selected = null; }
    seenRoll = s.rollId;
    if (!myTurn) selected = null;

    const online = Object.fromEntries(ctx.players.map((p) => [p.uid, p.online]));
    const name = (u) => esc(s.names[u] || "?");
    const act = async (fn) => {
      if (busy) return; busy = true;
      try { await ctx.act(fn); } catch (e) { console.error(e); } finally { busy = false; }
    };

    // ---- status line
    let status;
    if (s.finished) {
      const r = ranking(s);
      const top = r.filter((p) => p.total === r[0].total);
      status = `🏆 ${top.map((p) => esc(p.name)).join(" & ")} win${top.length > 1 ? "" : "s"} with ${r[0].total}!`;
    } else if (myTurn) {
      status = rolled ? `Your turn · ${s.rollsLeft} roll${s.rollsLeft === 1 ? "" : "s"} left · tap dice to hold` : "Your turn · roll the dice!";
    } else {
      status = `Waiting for <b>${name(cur)}</b>${online[cur] === false ? " (offline)" : ""}…`;
    }
    const last = s.last ? `<div class="last">${name(s.last.uid)} scored <b>${s.last.pts}</b> in ${LABELS[s.last.cat]}</div>` : "";

    // ---- dice
    const dice = s.dice.map((v, i) => `
      <button class="die ${s.held[i] ? "held" : ""} ${animate && !s.held[i] ? "rolling" : ""} ${rolled ? "" : "blank"}"
        data-i="${i}" ${myTurn && rolled && s.rollsLeft > 0 ? "" : "disabled"}>${rolled ? die(v) : "?"}</button>`).join("");

    // ---- scorecard
    const cols = s.order;
    const cell = (u, cat) => {
      const card = s.scores[u] || {};
      if (card[cat] != null) return `<td class="done">${card[cat]}</td>`;
      if (u === ctx.uid && myTurn && rolled) {
        const pts = scoreFor(cat, s.dice, card);
        return `<td><button class="opt ${selected === cat ? "sel" : ""} ${pts ? "" : "zero"}" data-cat="${cat}">${pts}</button></td>`;
      }
      return `<td></td>`;
    };
    const row = (cat) => `<tr><th title="${HINTS[cat]}">${LABELS[cat]}<small>${HINTS[cat]}</small></th>${cols.map((u) => cell(u, cat)).join("")}</tr>`;
    const t = Object.fromEntries(cols.map((u) => [u, totals(s.scores[u], s.bonus[u] || 0)]));
    const sumRow = (label, key, cls = "") => `<tr class="sum ${cls}"><th>${label}</th>${cols.map((u) => `<td>${t[u][key]}</td>`).join("")}</tr>`;

    const confirm = selected ? `
      <div class="confirm">
        <span>Score <b>${scoreFor(selected, s.dice, s.scores[ctx.uid] || {})}</b> in ${LABELS[selected]}?</span>
        <button id="ok" class="primary">Score it</button><button id="cancel" class="ghost">Cancel</button>
      </div>` : "";

    el.innerHTML = `
      <section class="card table">
        <div class="status">${status}</div>
        ${last}
        <div class="dice">${dice}</div>
        ${myTurn ? `<button id="roll" class="primary big" ${s.rollsLeft > 0 ? "" : "disabled"}>
          ${s.rollsLeft > 0 ? `Roll${rolled ? ` (${s.rollsLeft} left)` : ""}` : "Pick a box below"}</button>` : ""}
        ${confirm}
        ${s.finished ? `<div class="row">
          ${ctx.spectator ? "" : `<button id="again" class="primary">Play again</button><button id="lobby" class="ghost">Back to lobby</button>`}
        </div>` : ""}
      </section>
      <section class="card scroll">
        <table class="score">
          <thead><tr><th></th>${cols.map((u) => `<th class="${u === cur && !s.finished ? "turn" : ""} ${online[u] === false ? "offline" : ""}">${name(u)}${u === ctx.uid ? "<small>you</small>" : ""}</th>`).join("")}</tr></thead>
          <tbody>
            ${UPPER.map(row).join("")}
            ${sumRow("Upper total", "upper")}
            ${sumRow("Bonus <small>63+ → 35</small>", "upperBonus")}
            ${LOWER.map(row).join("")}
            ${sumRow("Yahtzee bonus", "yahtzeeBonus")}
            ${sumRow("Total", "grand", "grand")}
          </tbody>
        </table>
      </section>
      ${ctx.spectator ? `<p class="muted center">You're watching this game.</p>` : ""}`;

    // ---- events
    el.querySelector("#roll")?.addEventListener("click", () => act((st) => roll(st, ctx.uid)));
    el.querySelectorAll(".die").forEach((b) => b.addEventListener("click", () => act((st) => toggleHold(st, ctx.uid, +b.dataset.i))));
    el.querySelectorAll(".opt").forEach((b) => b.addEventListener("click", () => {
      selected = selected === b.dataset.cat ? null : b.dataset.cat;
      ctx.lobby && this.render(el, ctx);
    }));
    el.querySelector("#ok")?.addEventListener("click", () => { const c = selected; selected = null; act((st) => choose(st, ctx.uid, c)); });
    el.querySelector("#cancel")?.addEventListener("click", () => { selected = null; this.render(el, ctx); });
    el.querySelector("#again")?.addEventListener("click", () => {
      const ps = s.order.map((uid) => ({ uid, name: s.names[uid] }));
      ctx.restart(ps);
    });
    el.querySelector("#lobby")?.addEventListener("click", () => ctx.backToLobby());
  },
});
