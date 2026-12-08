import { startRoom, esc } from "../../shared/room.js";
import { sfx, toast, confetti, buzz } from "../../shared/fx.js";
import { colorOf, typeOf, POINTS } from "../engine.js";
import { boardHTML, pickPromotion, G } from "../board.js";
import {
  newState, normalize, botMove, move, resign, offerDraw, answerDraw, takeback, movesOf,
} from "./logic.js";

const RULES = `<h2>♔ How to play Chess</h2>
<p class="muted">Regular chess. Checkmate the other king to win.</p>
<ul>
  <li>Tap one of your pieces, then tap a dot to move it (a red ring means a capture). Tap the piece again to put it back.</li>
  <li>Your king glows <span class="redtxt">red</span> when it's in check — you have to get it out.</li>
  <li><b>Checkmate</b> wins. <b>Stalemate</b>, three-fold repetition, the 50-move rule and not enough material are draws.</li>
  <li>Castling, en passant and promotion all work. When a pawn reaches the end, pick the piece you want.</li>
  <li>🤝 <b>Offer a draw</b> any time. The other player can accept or decline.</li>
  <li>↩️ <b>Take-backs</b> (if turned on in the lobby): against a computer, undo your last move. Against a friend, undo it before they reply.</li>
</ul>
<h3>🤖 Computer players</h3>
<p class="muted"><b>Easy</b> makes mistakes. <b>Medium</b> looks two moves ahead. <b>Hard</b> thinks about a second per move and doesn't leave pieces hanging.</p>`;

const WHY = {
  mate: "checkmate", stalemate: "stalemate", repetition: "three-fold repetition", fifty: "50-move rule",
  material: "not enough material", agreed: "agreed draw", resign: "resignation",
};

let prev = null;
let sel = -1, selKey = "";
let busy = false;
let armed = "", armTimer = null;
let showMoves = false;

startRoom({
  id: "chess",
  back: { href: "../", label: "Chess" },
  title: "Chess",
  emoji: "♔",
  version: "1.0",
  minPlayers: 2,
  maxPlayers: 2,
  rules: RULES,
  options: [
    { key: "takebacks", label: "↩️ Take-backs", help: "Let players undo a move. Handy when learning or playing the computer.", def: true },
  ],
  newState,
  botMove,
  botDelay: (st) => (st.drawOffer >= 0 ? 1200 : 450),
  render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    const playing = s.order.includes(ctx.uid);
    const me = playing ? ctx.uid : s.order[0];
    const myC = s.order.indexOf(me), opC = 1 - myC;
    const flip = myC === 1;
    const name = (u) => esc(s.names[u] || "?");
    const who = (c) => (playing && c === myC ? "You" : name(s.order[c]));
    const bots = new Set(ctx.players.filter((p) => p.bot).map((p) => p.uid));
    const vsBot = playing && bots.has(s.order[opC]);
    const online = Object.fromEntries(ctx.players.map((p) => [p.uid, p.online || p.bot]));
    const myTurn = playing && !s.finished && s.turn === myC;
    const rerender = () => this.render(el, ctx);

    // ---------- effects ----------
    let slide = false;
    const same = prev && prev.order.join() === s.order.join();
    if (same && s.ply > prev.ply && s.last) {
      slide = true;
      setTimeout(() => {
        if (s.last.cap) { sfx.score(); buzz(25); } else { sfx.card(); buzz(8); }
        if (s.check && !s.finished) { toast(s.turn === myC && playing ? "Check! 😬" : "Check! ⚡", s.turn === myC && playing ? "pink" : "gold"); sfx.zero(); }
        else if (s.last.promo) { toast(`Promoted! ${G(s.last.promo)}`, "gold"); sfx.big(); }
        else if (s.last.rook) toast("Castled! 🏰", "blue");
      }, 160);
      if (playing && !s.finished && s.turn === myC) setTimeout(() => sfx.turn(), 450);
    }
    if (same && s.ply < prev.ply) toast("↩️ Move taken back", "blue");
    if (same && s.drawOffer >= 0 && prev.drawOffer < 0 && playing && s.drawOffer !== myC) { toast("🤝 Draw offered", "blue"); sfx.turn(); }
    if (same && prev.drawOffer >= 0 && s.drawOffer < 0 && !s.finished && s.ply === prev.ply && playing && prev.drawOffer === myC) toast("Draw declined", "pink");
    if (same && s.finished && !prev.finished) {
      setTimeout(() => {
        if (!s.winner) { toast(`🤝 Draw — ${WHY[s.how]}`, "blue"); sfx.big(); }
        else if (s.winner === ctx.uid) { toast(s.how === "mate" ? "♚ Checkmate! You win!" : "🏆 You win!", "gold"); confetti(240); sfx.win(); }
        else if (playing) { toast(s.how === "mate" ? "Checkmated 💀" : `${name(s.winner)} wins`, "pink"); sfx.lose(); }
        else { toast(`🏆 ${name(s.winner)} wins!`, "gold"); confetti(); sfx.win(); }
      }, 350);
    }
    prev = s;

    // ---------- moves & selection ----------
    const key = `${s.ply}`;
    if (key !== selKey) { selKey = key; sel = -1; }
    const legal = myTurn ? movesOf(s) : [];
    const movable = new Set(legal.map((m) => m.from));
    if (sel >= 0 && !movable.has(sel)) sel = -1;
    const targets = new Map();
    if (sel >= 0) for (const m of legal) if (m.from === sel && !targets.has(m.to)) targets.set(m.to, m);
    const kingSq = s.board.indexOf(s.turn === 0 ? "K" : "k");
    const mateSq = s.finished && s.how === "mate" ? kingSq : -1;

    const board = boardHTML({
      board: s.board, flip, last: s.last, slide, sel, targets,
      movable: myTurn && sel < 0 ? movable : null,
      check: s.check || mateSq >= 0 ? kingSq : -1,
    });

    // ---------- player bars ----------
    const capsOf = (c) => s.caps[c === 0 ? "w" : "b"];
    const pts = (str) => [...str].reduce((n, ch) => n + POINTS[typeOf(ch)], 0);
    const bar = (c) => {
      const u = s.order[c];
      const caps = [...capsOf(c)].sort((a, b) => POINTS[typeOf(b)] - POINTS[typeOf(a)]);
      const diff = pts(capsOf(c)) - pts(capsOf(1 - c));
      const turn = !s.finished && s.turn === c;
      const thinking = turn && !(playing && c === myC);
      const note = turn ? (s.check ? "in check!" : thinking ? (bots.has(u) ? "thinking…" : "to move") : "your move") : "";
      return `<div class="dch-bar ${turn ? "turn" : ""} ${online[u] === false ? "offline" : ""} ${s.finished && s.winner === u ? "won" : ""} ${s.finished && s.winner && s.winner !== u ? "lost" : ""}">
        <span class="dch-av ${c ? "b" : "w"}">${G("k")}</span>
        <div class="dch-who"><b>${who(c)}</b><small>${c ? "Black" : "White"}${note ? ` · ${thinking ? "🤔 " : ""}${note}` : ""}</small></div>
        <div class="dch-caps">${caps.map((ch) => `<i class="${colorOf(ch) === 0 ? "w" : "b"}">${G(typeOf(ch))}</i>`).join("")}${diff > 0 ? `<em>+${diff}</em>` : ""}</div>
      </div>`;
    };

    // ---------- move list ----------
    let ml = "";
    for (let i = 0; i < s.hist.length; i += 2) {
      ml += `<span class="ch-mn">${i / 2 + 1}.</span><span class="ch-mv ${i === s.hist.length - 1 ? "cur" : ""}">${esc(s.hist[i])}</span>`;
      if (s.hist[i + 1]) ml += `<span class="ch-mv ${i + 1 === s.hist.length - 1 ? "cur" : ""}">${esc(s.hist[i + 1])}</span>`;
    }

    // ---------- status ----------
    let status, sub = "";
    if (s.finished) {
      if (!s.winner) status = `🤝 Draw — ${WHY[s.how]}`;
      else if (s.winner === ctx.uid) status = s.how === "mate" ? "♚ Checkmate — you win!" : "🏆 You win — they resigned";
      else if (playing) status = s.how === "mate" ? `💀 Checkmated by ${name(s.winner)}` : "🏳️ You resigned";
      else status = `🏆 ${name(s.winner)} wins by ${WHY[s.how]}`;
    } else if (myTurn) {
      status = s.check ? "⚠️ You're in check — protect your king!" : sel >= 0 ? `Move your ${G(typeOf(s.board[sel]))} — tap a dot` : "Your move";
    } else if (playing) status = `${name(s.order[s.turn])} is thinking…`;
    else status = `${name(s.order[s.turn])} to move`;
    if (!s.finished && s.drawOffer >= 0) sub = s.drawOffer === myC && playing ? "🤝 You offered a draw…" : `🤝 ${who(s.drawOffer)} offered a draw`;
    else if (s.hist.length) sub = `${s.last && s.last.c === myC && playing ? "You" : who(s.last ? s.last.c : 0)} played ${esc(s.hist[s.hist.length - 1])}`;

    // ---------- buttons ----------
    const buttons = [];
    const theyOffered = playing && !s.finished && s.drawOffer >= 0 && s.drawOffer !== myC;
    if (theyOffered) {
      buttons.push(`<button class="primary" data-a="accept">🤝 Accept draw</button><button data-a="decline">Decline</button>`);
    } else if (playing && !s.finished) {
      const canUndo = s.takebacks && s.undo.length && (vsBot ? s.undo.length >= (s.turn === myC ? 2 : 1) : s.turn !== myC);
      if (s.takebacks) buttons.push(`<button class="ghost small" data-a="undo" ${canUndo ? "" : "disabled"}>↩️ Undo</button>`);
      buttons.push(`<button class="ghost small ${armed === "draw" ? "armed" : ""}" data-a="draw" ${s.drawOffer >= 0 ? "disabled" : ""}>${armed === "draw" ? "Tap to offer" : "🤝 Draw"}</button>`);
      buttons.push(`<button class="ghost small dch-resign ${armed === "resign" ? "armed" : ""}" data-a="resign">${armed === "resign" ? "Tap to resign" : "🏳️ Resign"}</button>`);
    }
    if (s.finished && !ctx.spectator) buttons.push(`<button id="again" class="primary">Play again</button><button id="lobby">Lobby</button>`);

    el.innerHTML = `
      <div class="screen dch ch">
        ${bar(opC)}
        <div class="dch-wrap">
          <div class="dch-board ${myTurn ? "live" : ""}">${board}</div>
        </div>
        ${bar(myC)}
        <div class="ch-moves ${showMoves ? "open" : ""}" title="Tap to expand">${ml || `<span class="muted">Moves will show here</span>`}</div>
        <div class="statusbar">${status}<span class="sub">${sub}</span></div>
        <div class="dk-actions">${buttons.join("")}</div>
      </div>`;
    const mlEl = el.querySelector(".ch-moves");
    mlEl.scrollLeft = mlEl.scrollWidth; mlEl.scrollTop = mlEl.scrollHeight;
    mlEl.onclick = () => { showMoves = !showMoves; rerender(); };

    // ---------- events ----------
    const act = async (fn) => {
      if (busy) return; busy = true;
      try { await ctx.act(fn); } catch (e) { console.error(e); } finally { busy = false; }
    };
    const boardEl = el.querySelector(".dch-board");
    boardEl.addEventListener("pointerdown", async (e) => {
      const sqEl = e.target.closest(".sq");
      if (!sqEl || e.button !== 0) return;
      e.preventDefault();
      const i = +sqEl.dataset.i;
      if (!myTurn) {
        if (playing && !s.finished && colorOf(s.board[i]) === myC) nudge("Not your turn yet ⏳");
        return;
      }
      if (sel >= 0 && targets.has(i)) {
        const from = sel, m = targets.get(i);
        let promo = "";
        if (m.promo) { promo = await pickPromotion(boardEl, myC); if (!promo) return; }
        sel = -1;
        act((st) => move(st, me, from, i, promo));
        return;
      }
      if (movable.has(i)) { sel = sel === i ? -1 : i; sfx.tap(); buzz(6); rerender(); return; }
      if (colorOf(s.board[i]) === myC) { nudge(s.check ? "You're in check — that piece can't help 🛡️" : "That piece has no moves"); return; }
      if (sel >= 0) { sel = -1; rerender(); }
    });
    const arm = (what, fn) => {
      if (armed !== what) {
        armed = what; rerender();
        clearTimeout(armTimer); armTimer = setTimeout(() => { armed = ""; rerender(); }, 2500);
        return;
      }
      armed = ""; clearTimeout(armTimer); fn();
    };
    el.querySelectorAll("[data-a]").forEach((b) => b.addEventListener("click", () => {
      const a = b.dataset.a;
      if (a === "resign") arm("resign", () => act((st) => resign(st, me)));
      if (a === "draw") arm("draw", () => act((st) => offerDraw(st, me)));
      if (a === "accept") act((st) => answerDraw(st, me, true));
      if (a === "decline") act((st) => answerDraw(st, me, false));
      if (a === "undo") act((st) => takeback(st, me, vsBot));
    }));
    el.querySelector("#again")?.addEventListener("click", () => ctx.restart(s.order.map((uid) => ({ uid, name: s.names[uid] }))));
    el.querySelector("#lobby")?.addEventListener("click", () => ctx.backToLobby());

    function nudge(msg) {
      const st = el.querySelector(".statusbar");
      if (!st) return;
      st.classList.remove("nudge"); void st.offsetWidth; st.classList.add("nudge");
      st.querySelector(".sub").innerHTML = msg;
      sfx.zero(); buzz(10);
    }
  },
});
