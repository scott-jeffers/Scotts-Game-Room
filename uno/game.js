import { startRoom, esc } from "../shared/room.js";
import { sfx, toast, confetti, buzz } from "../shared/fx.js";
import {
  newState, normalize, botMove, play, draw, keep, callUno, catchUno,
  canPlay, canCallUno, canCatch, playable, top, nextPlayer,
  colorOf, valOf, isWild, COLORS, COLOR_NAME,
} from "./logic.js";

const RULES = `<h2>🌈 How to play Uno</h2>
<p class="muted">Be the first to get rid of every card in your hand.</p>
<ul>
  <li>On your turn, play a card that matches the top card's <b>color</b> or <b>number/symbol</b>. Glowing cards are playable — just tap one.</li>
  <li>Can't (or don't want to) play? Tap the <b>deck</b> to draw. If the card you draw fits, you can play it or <b>Keep</b> it.</li>
  <li><b>⊘ Skip</b> skips the next player. <b>⇄ Reverse</b> flips direction (with 2 players it acts like a Skip). <b>+2</b> makes the next player draw 2 and lose their turn.</li>
  <li><b>Wild</b> lets you pick the next color. <b>Wild +4</b> also makes the next player draw 4 and lose their turn.</li>
  <li><b>📣 UNO!</b> Down to two cards? Hit <b>UNO</b> before you play. If you forget, anyone can <b>Catch</b> you before the next player moves — you draw 2.</li>
  <li><b>Stacking</b> (optional): answer a +2 with a +2, or anything with a +4, and the total piles onto the next player.</li>
  <li><b>Draw until you can play</b> (optional): keep drawing until you get a card that fits.</li>
</ul>`;

let wildPick = null; // wild card waiting for a color
let busy = false;
let prev = null;

const HEX = { R: "#e53935", Y: "#f5b915", G: "#2aa952", B: "#1e74dc", W: "#1d1a26" };
const SYM = { S: "⊘", R: "⇄", D: "+2" };
const face = (c) => (c === "WW" ? "" : c === "W4" ? "+4" : SYM[valOf(c)] || valOf(c));
const ORDER = (c) => (isWild(c) ? 9 : "RYGB".indexOf(colorOf(c))) * 20 + "0123456789SRD4W".indexOf(valOf(c));

function cardHtml(c, cls = "", attrs = "", shown = null) {
  const f = face(c);
  const small = f.length > 1 ? "small" : "";
  const ring = shown && isWild(c) ? `style="--ring:${HEX[shown]}"` : "";
  return `<button class="uc ${isWild(c) ? "wild" : ""} ${shown && isWild(c) ? "chosen" : ""} ${cls}" style="--k:${HEX[colorOf(c)]}" ${attrs}>
    <span class="tl">${f || "★"}</span>
    <span class="oval" ${ring}><b class="${small}">${f || "<i class='swirl'></i>"}</b></span>
    <span class="br">${f || "★"}</span>
  </button>`;
}

startRoom({
  id: "uno",
  title: "Uno",
  emoji: "🌈",
  minPlayers: 2,
  maxPlayers: 8,
  rules: RULES,
  options: [
    { key: "stack", label: "Stacking", help: "Answer a +2 with a +2 (or anything with a +4) to pass the pile of cards along." },
    { key: "drawUntil", label: "Draw until you can play", help: "Keep drawing until you get a playable card instead of drawing just one." },
  ],
  newState,
  botMove,
  botDelay: 900,
  render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    const me = ctx.uid;
    const playing = s.order.includes(me);
    const myTurn = playing && s.turn === me && !s.finished;
    const hand = playing ? [...s.hands[me]].sort((a, b) => ORDER(a) - ORDER(b)) : [];
    if (wildPick && (!myTurn || !hand.includes(wildPick))) wildPick = null;
    const name = (u) => esc(s.names[u] || "?");
    const online = Object.fromEntries(ctx.players.map((p) => [p.uid, p.online || p.bot]));
    const t = top(s);

    // ---- effects
    let fresh = false;
    if (prev && prev.order.join() === s.order.join() && s.seq !== prev.seq) {
      if (s.discard.length !== prev.discard.length || top(prev) !== t) { fresh = true; sfx.card(); buzz(8); }
      const txt = s.log ? s.log.text : "";
      if (txt.startsWith("yelled UNO")) { toast("UNO! 📣", "gold"); sfx.big(); }
      else if (txt.startsWith("caught")) { toast(`Caught! 🚨<br><small>${name(prev.unoRisk)} draws 2</small>`, "pink"); sfx.zero(); }
      else if (fresh && valOf(t) === "R" && !s.finished) toast(s.dir === 1 ? "↻ Reversed!" : "↺ Reversed!", "blue");
      if (playing && !s.finished) {
        const grew = s.hands[me].length - prev.hands[me].length;
        if (grew >= 2 && !txt.startsWith("caught")) { setTimeout(() => toast(`+${grew} 😬`, "pink"), 150); sfx.zero(); buzz([30, 30, 30]); }
        else if (fresh && valOf(t) === "S" && nextPlayer(prev, prev.turn) === me && s.log.uid !== me) toast("Skipped! ⊘", "pink");
        if (myTurn && prev.turn !== me) { sfx.turn(); buzz([20, 40, 20]); }
      }
      if (s.finished && !prev.finished) {
        if (s.winner === me) { toast("You win! 🏆", "gold"); confetti(220); sfx.win(); }
        else { setTimeout(() => { toast(`${name(s.winner)} wins! 🏆`, "gold"); confetti(120); }, 250); sfx.lose(); }
      }
    }
    prev = s;

    const act = async (fn) => {
      if (busy) return; busy = true;
      try { await ctx.act(fn); } catch (e) { console.error(e); } finally { busy = false; }
    };
    const rerender = () => this.render(el, ctx);

    // ---- status
    const sub = s.log ? `${name(s.log.uid)} ${esc(s.log.text)}` : "";
    let status;
    if (s.finished) status = s.winner === me ? `🏆 You win! <small>(+${s.score} pts)</small>` : `🏆 ${name(s.winner)} wins! <small>(+${s.score} pts)</small>`;
    else if (!playing) status = `👀 ${name(s.turn)}'s turn`;
    else if (!myTurn) status = `${name(s.turn)}'s turn…`;
    else if (wildPick) status = "🎨 Pick a color";
    else if (s.pending) status = playable(s, me).length ? `+${s.pending} coming! Stack or tap the deck` : `😬 Tap the deck to take +${s.pending}`;
    else if (s.drawn) status = "Play the card you drew, or keep it";
    else if (playable(s, me).length) status = "🎯 Your turn — tap a glowing card";
    else status = "No match — tap the deck to draw";

    // ---- opponents
    const i0 = s.order.indexOf(me);
    const others = i0 >= 0 ? [...s.order.slice(i0 + 1), ...s.order.slice(0, i0)] : s.order;
    const opp = others.map((u) => {
      const n = s.hands[u].length;
      const role = s.finished ? (s.winner === u ? "🏆" : "") : n === 1 ? "📣" : "";
      return `<div class="opp ${online[u] === false ? "offline" : ""} ${u === s.turn && !s.finished ? "turn" : ""} ${s.unoRisk === u ? "risk" : ""}">
        <span class="role">${role}</span>
        <div class="backs">${Array.from({ length: Math.min(n, 7) }, () => "<i></i>").join("")}</div>
        <div class="oname">${name(u)}</div>
        <div class="ocount">${n === 1 ? "<b class='unotag'>UNO!</b>" : `${n} cards`}</div>
      </div>`;
    }).join("");

    // ---- hand
    const ok = (c) => myTurn && !wildPick && canPlay(s, me, c);
    const mine = hand.map((c) => cardHtml(c,
      `${wildPick === c ? "sel" : s.drawn === c && myTurn ? "sel" : ok(c) ? "ok" : myTurn ? "dim" : ""}`,
      `data-c="${c}"`)).join("");

    const buttons = [];
    if (wildPick) {
      buttons.push(COLORS.map((k) => `<button class="swatch" data-color="${k}" style="--k:${HEX[k]}" aria-label="${COLOR_NAME[k]}"></button>`).join(""));
      buttons.push(`<button id="cancel" class="ghost">✕</button>`);
    } else {
      if (playing && canCallUno(s, me)) buttons.push(`<button id="uno" class="primary unobtn">📣 UNO!</button>`);
      if (playing && canCatch(s, me)) buttons.push(`<button id="catch" class="catchbtn">🚨 Catch ${name(s.unoRisk)}!</button>`);
      if (myTurn && s.drawn) buttons.push(`<button id="keep">Keep it</button>`);
      if (s.finished && !ctx.spectator) buttons.push(`<button id="again" class="primary">Play again</button><button id="lobby">Lobby</button>`);
    }

    const canDraw = myTurn && !s.drawn && !wildPick;
    const arrow = s.dir === 1 ? "↻" : "↺";
    el.innerHTML = `
      <div class="screen dk uno" style="--cur:${HEX[s.color]}">
        <div class="opps">${opp}</div>
        <div class="felt">
          <div class="dir ${s.dir === 1 ? "cw" : "ccw"}">${arrow}</div>
          <button class="drawpile ${canDraw ? "ready" : ""}" ${canDraw ? "" : "disabled"} aria-label="Draw a card">
            <div class="cardback back">${s.deck.length}</div>
            <span class="lbl">${canDraw ? (s.pending ? `Take +${s.pending}` : "Draw") : ""}</span>
          </button>
          <div class="discard">
            ${cardHtml(t, fresh ? "fly" : "", "disabled", s.color)}
            ${s.pending ? `<span class="pending">+${s.pending}</span>` : ""}
          </div>
          <div class="curcolor"><i></i>${COLOR_NAME[s.color]}</div>
        </div>
        <div class="statusbar">${status}<span class="sub">${sub}</span></div>
        <div class="dk-actions">${buttons.join("")}</div>
        <div class="hand">${mine}</div>
      </div>`;

    // Fan the hand so it always fits on one row.
    const handEl = el.querySelector(".hand");
    const first = handEl.querySelector(".uc");
    if (first) {
      const W = handEl.clientWidth - 8, cw = first.offsetWidth, n = hand.length;
      const ov = n > 1 && n * cw + (n - 1) * 4 > W ? (W - cw) / (n - 1) - cw : 4;
      handEl.style.setProperty("--ov", `${Math.floor(ov)}px`);
    }

    // ---- events
    handEl.querySelectorAll(".uc").forEach((b) => b.addEventListener("click", () => {
      const c = b.dataset.c;
      if (!ok(c)) return;
      if (isWild(c)) { sfx.tap(); wildPick = c; rerender(); return; }
      act((st) => play(st, me, c));
    }));
    el.querySelectorAll("[data-color]").forEach((b) => b.addEventListener("click", () => {
      const c = wildPick, k = b.dataset.color; wildPick = null;
      act((st) => play(st, me, c, k));
    }));
    el.querySelector("#cancel")?.addEventListener("click", () => { wildPick = null; rerender(); });
    el.querySelector(".drawpile.ready")?.addEventListener("click", () => act((st) => draw(st, me)));
    el.querySelector("#keep")?.addEventListener("click", () => act((st) => keep(st, me)));
    el.querySelector("#uno")?.addEventListener("click", () => act((st) => callUno(st, me)));
    el.querySelector("#catch")?.addEventListener("click", () => act((st) => catchUno(st, me)));
    el.querySelector("#again")?.addEventListener("click", () => ctx.restart(s.order.map((uid) => ({ uid, name: s.names[uid] }))));
    el.querySelector("#lobby")?.addEventListener("click", () => ctx.backToLobby());
  },
});
