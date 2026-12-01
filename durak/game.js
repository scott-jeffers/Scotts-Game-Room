import { startRoom, esc } from "../shared/room.js";
import { sfx, toast, confetti, buzz } from "../shared/fx.js";
import {
  newState, normalize, botMove, attack, defend, transfer, takeCards, pass,
  canAttack, canTransfer, beats, suitOf, rv, SUIT_SYM, isActive,
} from "./logic.js";

const RULES = `<h2>🃏 How to play Durak</h2>
<p class="muted">Get rid of all your cards. The last player holding cards is the <b>durak</b> (the fool)!</p>
<ul>
  <li>36 cards (6 to Ace). The card under the deck shows the <b>trump suit</b> — trumps beat every other suit.</li>
  <li><b>Attacking ⚔️:</b> tap a glowing card to play it. After the first card, anyone except the defender can <b>throw in</b> cards matching a rank already on the table (max 6, and never more than the defender can answer).</li>
  <li><b>Defending 🛡️:</b> tap one of your cards, then tap the glowing table card it beats — a higher card of the same suit, or any trump.</li>
  <li>Can't (or don't want to) beat it? Press <b>Take cards</b>. You pick up everything and skip your turn to attack.</li>
  <li>When every card is beaten and attackers press <b>Done</b>, the cards are discarded and the defender attacks next.</li>
  <li><b>Transfer mode:</b> before beating anything, the defender can play a card of the <i>same rank</i> to pass the whole attack to the next player.</li>
  <li>Everyone refills to 6 cards after each round while the deck lasts.</li>
</ul>`;

let selected = null;
let busy = false;
let prev = null;

const red = (c) => suitOf(c) === "H" || suitOf(c) === "D";
const face = (c) => `<span class="rank">${c[0] === "T" ? "10" : c[0]}</span><span class="suit">${SUIT_SYM[suitOf(c)]}</span>`;
const cardHtml = (c, cls = "", attrs = "") =>
  `<button class="pc ${red(c) ? "red" : ""} ${cls}" ${attrs}><span class="idx">${face(c)}</span><span class="pip">${SUIT_SYM[suitOf(c)]}</span></button>`;
const SUIT_ORDER = (c) => "SHCD".indexOf(suitOf(c));

startRoom({
  id: "durak",
  title: "Durak",
  emoji: "🃏",
  minPlayers: 2,
  maxPlayers: 6,
  rules: RULES,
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
      (suitOf(a) === T) - (suitOf(b) === T) || SUIT_ORDER(a) - SUIT_ORDER(b) || rv(a) - rv(b)) : [];
    if (selected && !hand.includes(selected)) selected = null;
    const name = (u) => esc(s.names[u] || "?");
    const online = Object.fromEntries(ctx.players.map((p) => [p.uid, p.online || p.bot]));
    const open = s.table.map((p, i) => [p, i]).filter(([p]) => !p.d);
    const amDef = me === s.defender && !s.finished;
    const amAtt = playing && !amDef && isActive(s, me) && !s.finished;

    // ---- effects
    const fresh = new Set();
    if (prev && prev.order.join() === s.order.join() && prev.deck.length >= s.deck.length) {
      const seen = new Set(prev.table.flatMap((p) => [p.a, p.d]));
      s.table.forEach((p) => { if (!seen.has(p.a)) fresh.add(p.a); if (p.d && !seen.has(p.d)) fresh.add(p.d); });
      if (fresh.size) { sfx.card(); buzz(8); }
      if (prev.table.length && !s.table.length && !s.finished) {
        if (s.discard > prev.discard) { toast("Beaten! ✋", "blue"); sfx.score(); }
        else { toast(`${name(prev.defender)} takes 😬`, "pink"); sfx.zero(); }
      }
      if (s.log && s.log.text.startsWith("transferred") && JSON.stringify(s.log) !== JSON.stringify(prev.log)) {
        setTimeout(() => toast("Transfer! ↪️", "gold"), 150);
      }
      const myMove = (x) => !x.finished && (x.defender === me ? x.table.some((p) => !p.d) && !x.taking : x.attacker === me && !x.table.length);
      if (myMove(s) && !myMove(prev)) { sfx.turn(); buzz([20, 40, 20]); }
      if (playing && !isActive(s, me) && isActive(prev, me) && !s.finished) { toast("You're safe! 🎉", "gold"); confetti(); sfx.win(); }
      if (s.finished && !prev.finished) {
        if (s.loser === me) { toast("You're the Durak 🤡", "pink"); sfx.lose(); }
        else if (s.loser) { setTimeout(() => { toast(`${name(s.loser)} is the Durak! 🤡`, "gold"); confetti(220); sfx.win(); }, 300); }
        else { toast("It's a draw! 🤝", "gold"); sfx.score(); }
      }
    }
    prev = s;

    const act = async (fn) => {
      if (busy) return; busy = true;
      try { await ctx.act(fn); } catch (e) { console.error(e); } finally { busy = false; }
    };
    const rerender = () => this.render(el, ctx);

    // ---- status
    let status, sub = s.log ? `${name(s.log.uid)} ${esc(s.log.text)}` : "";
    if (s.finished) {
      status = s.loser ? (s.loser === me ? "🤡 You're the durak!" : `🤡 ${name(s.loser)} is the durak!`) : "🤝 Draw — everyone went out!";
    } else if (!playing) status = "👀 You're watching";
    else if (!isActive(s, me)) status = "🎉 You're out — safe!";
    else if (amDef) {
      if (s.taking) status = "You're taking… others may throw in";
      else if (open.length) status = selected ? "👇 Now tap a glowing card to beat it" : `🛡️ Defend! Tap a card${open.length > 1 ? ` (${open.length} to beat)` : ""}`;
      else status = "All beaten! Waiting for attackers…";
    } else if (!s.table.length) {
      status = me === s.attacker ? "⚔️ Your attack — tap a card" : `${name(s.attacker)} is attacking…`;
    } else if (s.passed[me]) status = "Waiting…";
    else if (s.taking) status = `${name(s.defender)} takes — throw in more or Done`;
    else if (!open.length) status = "Throw in a matching rank, or Done";
    else status = `${name(s.defender)} is defending…`;

    // ---- opponents
    const i0 = s.order.indexOf(me);
    const others = i0 >= 0 ? [...s.order.slice(i0 + 1), ...s.order.slice(0, i0)] : s.order;
    const opp = others.map((u) => {
      const n = s.hands[u].length;
      const role = s.finished ? (s.loser === u ? "🤡" : "") : u === s.defender ? "🛡️" : u === s.attacker ? "⚔️" : "";
      return `<div class="opp ${online[u] === false ? "offline" : ""} ${isActive(s, u) ? "" : "safe"} ${u === s.defender && !s.finished ? "def" : ""} ${u === s.attacker && !s.finished ? "att" : ""}">
        <span class="role">${role}</span>
        <div class="backs">${Array.from({ length: Math.min(n, 7) }, () => "<i></i>").join("")}</div>
        <div class="oname">${name(u)}</div>
        <div class="ocount">${isActive(s, u) ? `${n} card${n === 1 ? "" : "s"}${s.passed[u] ? " · ✓" : ""}` : "safe ✓"}</div>
      </div>`;
    }).join("");

    // ---- table
    const targets = amDef && selected && !s.taking ? new Set(open.filter(([p]) => beats(selected, p.a, T)).map(([, i]) => i)) : new Set();
    const table = s.table.map((p, i) => `
      <div class="pair">
        ${cardHtml(p.a, `${targets.has(i) ? "target" : ""} ${fresh.has(p.a) ? "fly" : ""}`, `data-t="${i}" ${targets.has(i) ? "" : "disabled"}`)}
        ${p.d ? cardHtml(p.d, `over ${fresh.has(p.d) ? "fly" : ""}`, "disabled") : ""}
      </div>`).join("");

    // ---- hand
    const playable = (c) => amAtt ? canAttack(s, me, c)
      : amDef && !s.taking && (open.some(([p]) => beats(c, p.a, T)) || canTransfer(s, me, c));
    const mine = hand.map((c) => cardHtml(c,
      `${selected === c ? "sel" : playable(c) ? "ok" : (amAtt || amDef) && !s.taking ? "dim" : ""} ${suitOf(c) === T ? "trump" : ""}`,
      `data-c="${c}"`)).join("");

    const buttons = [];
    if (amDef && !s.taking && open.length) buttons.push(`<button id="take">😬 Take cards</button>`);
    if (amDef && selected && canTransfer(s, me, selected)) buttons.push(`<button id="xfer" class="primary">↪️ Transfer</button>`);
    if (amAtt && s.table.length && (s.taking || !open.length) && !s.passed[me]) buttons.push(`<button id="done" class="primary">✓ Done</button>`);
    if (s.finished && !ctx.spectator) buttons.push(`<button id="again" class="primary">Play again</button><button id="lobby">Lobby</button>`);

    const tsym = `<b class="${T === "H" || T === "D" ? "redtxt" : ""}">${SUIT_SYM[T]}</b>`;
    el.innerHTML = `
      <div class="screen dk">
        <div class="opps">${opp}</div>
        <div class="felt">
          <div class="pile">
            ${s.deck.length
              ? `<div class="deck"><span class="trumpcard ${red(s.trumpCard) ? "red" : ""}">${face(s.trumpCard)}</span><div class="cardback back">${s.deck.length}</div></div>`
              : `<div class="deck empty"><span class="big-suit ${T === "H" || T === "D" ? "red" : ""}">${SUIT_SYM[T]}</span></div>`}
            <div class="info">Trump ${tsym}<br>${s.discard ? `${s.discard} out` : s.deck.length ? "" : "deck empty"}</div>
          </div>
          <div class="table-cards">${table || `<div class="empty-msg">${s.finished ? "" : "Table is clear"}</div>`}</div>
        </div>
        <div class="statusbar">${status}<span class="sub">${sub}</span></div>
        <div class="dk-actions">${buttons.join("")}</div>
        <div class="hand">${mine}</div>
      </div>`;

    // Fan the hand so it always fits on one row.
    const handEl = el.querySelector(".hand");
    const first = handEl.querySelector(".pc");
    if (first) {
      const W = handEl.clientWidth - 8, cw = first.offsetWidth, n = hand.length;
      const ov = n > 1 && n * cw + (n - 1) * 4 > W ? (W - cw) / (n - 1) - cw : 4;
      handEl.style.setProperty("--ov", `${Math.floor(ov)}px`);
    }

    // ---- events
    handEl.querySelectorAll(".pc").forEach((b) => b.addEventListener("click", () => {
      const c = b.dataset.c;
      if (amAtt) { if (canAttack(s, me, c)) act((st) => attack(st, me, c)); return; }
      if (amDef && !s.taking && playable(c)) { sfx.tap(); selected = selected === c ? null : c; rerender(); }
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
