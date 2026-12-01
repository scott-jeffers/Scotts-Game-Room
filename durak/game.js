import { startRoom, esc } from "../shared/room.js";
import {
  newState, normalize, botMove, attack, defend, transfer, takeCards, pass,
  canAttack, canTransfer, beats, rankOf, suitOf, rv, SUIT_SYM, isActive, RANKS,
} from "./logic.js";

let selected = null;
let busy = false;

const red = (c) => suitOf(c) === "H" || suitOf(c) === "D";
const face = (c) => `<span class="rank">${c[0] === "T" ? "10" : c[0]}</span><span class="suit">${SUIT_SYM[suitOf(c)]}</span>`;
const cardHtml = (c, cls = "", attrs = "") =>
  `<button class="pc ${red(c) ? "red" : ""} ${cls}" ${attrs}>${face(c)}</button>`;

startRoom({
  id: "durak",
  title: "Durak",
  emoji: "🃏",
  minPlayers: 2,
  maxPlayers: 6,
  options: [
    { key: "transfer", label: "Transfer (Perevodnoy)",
      help: "Defender can pass the attack on by playing a card of the same rank before beating anything." },
  ],
  newState,
  botMove,
  botDelay: 850,
  render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    const me = ctx.uid;
    const T = s.trump;
    const playing = s.order.includes(me);
    const hand = playing ? [...s.hands[me]].sort((a, b) =>
      (suitOf(a) === T) - (suitOf(b) === T) || SUITS_ORDER(a) - SUITS_ORDER(b) || rv(a) - rv(b)) : [];
    if (selected && !hand.includes(selected)) selected = null;
    const name = (u) => esc(s.names[u] || "?");
    const online = Object.fromEntries(ctx.players.map((p) => [p.uid, p.online || p.bot]));
    const open = s.table.map((p, i) => [p, i]).filter(([p]) => !p.d);
    const amDef = me === s.defender;
    const amAtt = playing && !amDef && isActive(s, me) && !s.finished;

    const act = async (fn) => {
      if (busy) return; busy = true;
      try { await ctx.act(fn); } catch (e) { console.error(e); } finally { busy = false; }
    };
    const rerender = () => this.render(el, ctx);

    // ---- status
    let status;
    if (s.finished) {
      status = s.loser
        ? (s.loser === me ? "🃏 You're the <b>durak</b>! Better luck next time." : `🃏 <b>${name(s.loser)}</b> is the durak!`)
        : "🤝 Draw — everyone went out together!";
    } else if (!playing) status = "You're watching.";
    else if (!isActive(s, me)) status = "🎉 You're out of cards — you're safe!";
    else if (amDef) {
      if (s.taking) status = "You're taking. Attackers may throw in more…";
      else if (open.length) status = selected ? "Tap the table card to beat" + (canTransfer(s, me, selected) ? " — or Transfer" : "") : "🛡️ Defend! Pick a card from your hand";
      else status = "All beaten — waiting for attackers…";
    } else if (!s.table.length) {
      status = me === s.attacker ? "⚔️ Your attack — play a card" : `Waiting for <b>${name(s.attacker)}</b> to attack…`;
    } else if (s.taking || !open.length) {
      status = s.passed[me] ? "Waiting…" : s.taking ? `${name(s.defender)} is taking — throw in more, or Done` : "Throw in a matching rank, or press Done";
    } else status = `${name(s.defender)} is defending… you can throw in matching ranks`;

    // ---- opponents
    const i0 = s.order.indexOf(me);
    const others = (i0 >= 0 ? [...s.order.slice(i0 + 1), ...s.order.slice(0, i0)] : s.order);
    const opp = others.map((u) => {
      const role = s.finished ? "" : u === s.defender ? "🛡️" : u === s.attacker ? "⚔️" : "";
      const n = s.hands[u].length;
      return `<div class="opp ${online[u] === false ? "offline" : ""} ${isActive(s, u) ? "" : "safe"} ${u === s.defender ? "def" : ""}">
        <div class="backs">${Array.from({ length: Math.min(n, 8) }, () => `<i></i>`).join("")}</div>
        <div class="oname">${role} ${name(u)}</div>
        <div class="muted small">${isActive(s, u) ? `${n} card${n === 1 ? "" : "s"}` : "safe ✓"}${s.passed[u] ? " · done" : ""}${s.loser === u ? " · durak" : ""}</div>
      </div>`;
    }).join("");

    // ---- table
    const targets = amDef && selected && !s.taking ? new Set(open.filter(([p]) => beats(selected, p.a, T)).map(([, i]) => i)) : new Set();
    const table = s.table.map((p, i) => `
      <div class="pair">
        ${cardHtml(p.a, targets.has(i) ? "target" : "", `data-t="${i}" ${targets.has(i) ? "" : "disabled"}`)}
        ${p.d ? cardHtml(p.d, "over", "disabled") : ""}
      </div>`).join("");

    // ---- my hand
    const playable = (c) => amAtt ? canAttack(s, me, c)
      : amDef && !s.taking && (open.some(([p]) => beats(c, p.a, T)) || canTransfer(s, me, c));
    const mine = hand.map((c) => cardHtml(c, `${playable(c) ? "ok" : "dim"} ${c === selected ? "sel" : ""} ${suitOf(c) === T ? "trump" : ""}`, `data-c="${c}"`)).join("");

    const buttons = [];
    if (amDef && !s.taking && s.table.length && open.length) buttons.push(`<button id="take" class="ghost">Take cards</button>`);
    if (amDef && selected && canTransfer(s, me, selected)) buttons.push(`<button id="xfer" class="primary">Transfer ➜</button>`);
    if (amAtt && s.table.length && (s.taking || !open.length) && !s.passed[me]) buttons.push(`<button id="done" class="primary">Done</button>`);

    el.innerHTML = `
      <section class="durak">
        <div class="opps">${opp}</div>
        <div class="felt">
          <div class="pile">
            ${s.deck.length ? `<div class="deck"><span class="trumpcard ${red(s.trumpCard) ? "red" : ""}">${face(s.trumpCard)}</span><span class="back">${s.deck.length}</span></div>`
              : `<div class="deck empty"><span class="big-suit ${T === "H" || T === "D" ? "red" : ""}">${SUIT_SYM[T]}</span></div>`}
            <div class="muted small">Trump <b class="${T === "H" || T === "D" ? "redtxt" : ""}">${SUIT_SYM[T]}</b> · Out ${s.discard}</div>
          </div>
          <div class="table-cards">${table || `<span class="muted">Table is empty</span>`}</div>
        </div>
        <div class="status">${status}</div>
        ${s.log ? `<div class="last">${name(s.log.uid)} ${esc(s.log.text)}</div>` : ""}
        <div class="row">${buttons.join("")}</div>
        <div class="hand">${mine}</div>
        ${s.finished && !ctx.spectator ? `<div class="row"><button id="again" class="primary">Play again</button><button id="lobby" class="ghost">Back to lobby</button></div>` : ""}
      </section>`;

    // ---- events
    el.querySelectorAll(".hand .pc").forEach((b) => b.addEventListener("click", () => {
      const c = b.dataset.c;
      if (amAtt && canAttack(s, me, c)) return act((st) => attack(st, me, c));
      if (amDef && !s.taking) {
        selected = selected === c ? null : c;
        if (selected) {
          const can = open.filter(([p]) => beats(c, p.a, T));
          if (can.length === 1 && open.length === 1 && !canTransfer(s, me, c)) {
            const i = can[0][1]; selected = null;
            return act((st) => defend(st, me, c, i));
          }
        }
        rerender();
      }
    }));
    el.querySelectorAll(".table-cards .pc.target").forEach((b) => b.addEventListener("click", () => {
      const c = selected, i = +b.dataset.t; selected = null;
      act((st) => defend(st, me, c, i));
    }));
    el.querySelector("#take")?.addEventListener("click", () => { selected = null; act((st) => takeCards(st, me)); });
    el.querySelector("#xfer")?.addEventListener("click", () => { const c = selected; selected = null; act((st) => transfer(st, me, c)); });
    el.querySelector("#done")?.addEventListener("click", () => act((st) => pass(st, me)));
    el.querySelector("#again")?.addEventListener("click", () => ctx.restart(s.order.map((uid) => ({ uid, name: s.names[uid] }))));
    el.querySelector("#lobby")?.addEventListener("click", () => ctx.backToLobby());
  },
});

function SUITS_ORDER(c) { return "SHCD".indexOf(suitOf(c)); }
