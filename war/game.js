import { startRoom, esc } from "../shared/room.js";
import { sfx, toast, confetti, buzz } from "../shared/fx.js";
import {
  newState, normalize, botMove, flip, upgrade, ready,
  canFlip, canUpgrade, needsInput, eff, other, owned, rv, suitOf, rankName, SUIT_SYM, ACE, QUICK_BATTLES,
} from "./logic.js";

const RULES = `<h2>⚔️ How to play War</h2>
<p class="muted">Win every card in the deck. Your opponent runs out — you win!</p>
<ul>
  <li>The 52-card deck is split in half. Each battle, both players <b>tap their deck</b> to flip the top card.</li>
  <li>Higher card wins both cards (Aces high). Won cards go to the bottom of your deck.</li>
  <li><b>Tie = WAR!</b> Each player lays <b>3 cards face down + 1 face up</b>. Highest face-up card takes the whole pile. Tie again? War again!</li>
  <li>Not enough cards for a war? You play what you have — the last one goes face up. No cards at all = you lose.</li>
  <li>After a war, the face-down cards are <b>revealed</b> so both players see exactly what was won and lost.</li>
  <li><b>⏩ Auto</b> flips for you so you can speed through.</li>
</ul>
<h3>🪙 Chip Upgrades (Scott's rules)</h3>
<ul>
  <li>Win a battle — small or a giant war — and you earn <b>1 chip</b>.</li>
  <li>Once both cards are face up, spend chips to <b>upgrade your card</b>: 1 chip = +1 rank (7 → 8 → 9…).</li>
  <li>If your opponent upgrades, you can <b>counter</b> with an upgrade of your own. Back and forth until someone stops.</li>
  <li>You can never upgrade above an <b>Ace</b>.</li>
  <li>You're only asked when it matters: you're tied or behind <i>and</i> have enough chips to at least tie.</li>
  <li>Still tied after upgrades? It's a regular <b>war</b> — 3 down, 1 up. Upgrades only last for that battle.</li>
</ul>
<h3>⏱️ Quick game</h3>
<p class="muted">Optional: after ${QUICK_BATTLES} battles, whoever holds the most cards wins.</p>`;

const AUTO_KEY = "war:auto";
let prev = null;
let prevVis = null; // how many cards of each player were on screen last render
let busy = false;
let auto = localStorage.getItem(AUTO_KEY) === "1";
let autoTimer = null;
let revealEl = null;
let revealTimer = null;

const red = (c) => suitOf(c) === "H" || suitOf(c) === "D";
const rankTxt = (c) => (c[0] === "T" ? "10" : c[0]);
const face = (c) => `<span class="rank">${rankTxt(c)}</span><span class="suit">${SUIT_SYM[suitOf(c)]}</span>`;
/** A face-up card. `up` = ranks gained from chips this battle. */
function cardHtml(c, up = 0, cls = "") {
  const badge = up > 0 ? `<span class="upb">⬆${rankName(Math.min(ACE, rv(c) + up))}</span>` : "";
  return `<div class="pc ${red(c) ? "red" : ""} ${up > 0 ? "upg" : ""} ${cls}"><span class="idx">${face(c)}</span><span class="pip">${SUIT_SYM[suitOf(c)]}</span>${badge}</div>`;
}
const backHtml = (cls = "") => `<div class="cardback ${cls}"></div>`;
/** Face-down card that turns over (for the war reveal). */
const flipHtml = (c, up, delay) =>
  `<div class="fc" style="--d:${delay}s"><div class="in">${backHtml("bk")}${cardHtml(c, up, "face")}</div></div>`;

function closeReveal() {
  clearTimeout(revealTimer);
  if (revealEl) { revealEl.remove(); revealEl = null; }
}

/** Show both players' piles from the war that just ended, flipping the face-down cards over. */
function showReveal(s, me, name) {
  closeReveal();
  const L = s.last;
  const youWon = L.winner === me, youPlayed = s.order.includes(me);
  const head = youWon ? `🎉 You won ${L.count} cards!` : youPlayed ? `😬 ${name(L.winner)} took ${L.count} of the cards` : `${name(L.winner)} won ${L.count} cards`;
  const ord = [L.winner, other(s, L.winner)];
  let k = 0;
  const rows = ord.map((u) => {
    const lost = (L.piles[u] || []).filter((e) => e.down).length;
    return `<div class="rv-row ${u === L.winner ? "win" : "lose"}">
      <div class="rv-name">${u === L.winner ? "🏆 " : ""}${u === me ? "You" : name(u)}
        <small class="muted">${u === L.winner ? "kept everything" : `lost ${L.piles[u].length} card${L.piles[u].length === 1 ? "" : "s"} · ${lost} were face down`}</small></div>
      <div class="rv-cards">${(L.piles[u] || []).map((e) => e.down ? flipHtml(e.c, e.up, 0.35 + 0.12 * k++) : cardHtml(e.c, e.up)).join("")}</div>
    </div>`;
  }).join("");
  revealEl = document.createElement("div");
  revealEl.className = "modal wr-reveal";
  revealEl.innerHTML = `<div class="sheet">
    <h2>⚔️ ${L.wars > 1 ? `${L.wars}× ` : ""}War — the reveal</h2>
    <p class="rv-head">${head}</p>
    ${rows}
    <button class="primary big close">${youWon ? "Sweet! 🤑" : youPlayed ? "Ouch… continue" : "Continue"}</button>
  </div>`;
  revealEl.addEventListener("click", (e) => { if (e.target === revealEl || e.target.closest(".close")) closeReveal(); });
  document.body.appendChild(revealEl);
  revealTimer = setTimeout(closeReveal, 9000);
}

startRoom({
  id: "war",
  title: "War",
  emoji: "⚔️",
  minPlayers: 2,
  maxPlayers: 2,
  rules: RULES,
  options: [
    { key: "chips", label: "🪙 Chip Upgrades (Scott's rules)",
      help: "Win a battle = 1 chip. Spend chips to upgrade your face-up card +1 rank; opponent can counter. Never above an Ace." },
    { key: "quick", label: "⏱️ Quick game",
      help: `After ${QUICK_BATTLES} battles, whoever has the most cards wins.` },
  ],
  newState,
  botMove,
  botDelay: 650,
  render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    const playing = s.order.includes(ctx.uid);
    const me = playing ? ctx.uid : s.order[0]; // spectators watch from player 1's seat
    const op = other(s, me);
    const name = (u) => esc(s.names[u] || "?");
    const online = Object.fromEntries(ctx.players.map((p) => [p.uid, p.online || p.bot]));
    // Classic feel: if they flipped first, keep their card hidden (and the last result showing) until you flip too.
    const hideOp = playing && s.phase === "flip" && !s.war && !s.flipped[me] && s.flipped[op];
    const vis = (u) => (hideOp && u === op ? [] : s.table[u]);
    const inBattle = s.order.some((u) => vis(u).length);

    // ---- effects
    const fresh = {};
    let bumpMe = false, bumpOp = false;
    if (prev && prev.order.join() === s.order.join() && prev.battle <= s.battle) {
      for (const u of s.order) fresh[u] = prevVis && prevVis.battle === s.battle ? prevVis[u] : 0;
      if (s.order.some((u) => vis(u).length > fresh[u])) { sfx.card(); buzz(8); }
      if (s.war > prev.war) { setTimeout(() => { sfx.big(); buzz([30, 40, 30]); }, 200); }
      if (prev.phase === "upgrade") for (const u of s.order) {
        // Find the upgrade now on the card that was face up, wherever it went (still on table, or won).
        const i = prev.table[u].length - 1;
        const now = s.battle === prev.battle
          ? (s.phase === "upgrade" && i === s.table[u].length - 1 ? s.up[u] : s.table[u][i]?.up || 0)
          : s.last?.piles[u]?.[i]?.up || 0;
        if (now > prev.up[u] && u !== ctx.uid) { toast(prev.up[other(s, u)] ? "Counter! ⬆️" : "Upgrade! ⬆️", "pink"); sfx.tap(); buzz(20); }
      }
      if (s.last && (!prev.last || prev.last.n !== s.last.n)) {
        if (s.last.winner === me) { bumpMe = true; } else bumpOp = true;
        if (s.last.wars) showReveal(s, ctx.uid, name);
        else if (playing) (s.last.winner === me ? sfx.score : sfx.zero)();
      }
      if (s.finished && !prev.finished) {
        setTimeout(() => {
          if (!s.winner) { toast("It's a draw! 🤝", "gold"); sfx.score(); }
          else if (s.winner === ctx.uid) { toast("You win the war! 🏆", "gold"); confetti(240); sfx.win(); }
          else if (playing) { toast(`${name(s.winner)} wins 😵`, "pink"); sfx.lose(); }
          else { toast(`${name(s.winner)} wins! 🏆`, "gold"); confetti(); sfx.win(); }
        }, s.last?.wars ? 1600 : 300);
      }
    } else {
      closeReveal();
    }
    prev = s;
    prevVis = { battle: s.battle, ...Object.fromEntries(s.order.map((u) => [u, vis(u).length])) };

    const act = async (fn) => {
      if (busy) return; busy = true;
      try { await ctx.act(fn); } catch (e) { console.error(e); } finally { busy = false; }
    };
    const rerender = () => this.render(el, ctx);

    // ---- rows on the felt: the battle in progress, or the last result
    const showLast = !inBattle && s.last;
    const rowHtml = (u) => {
      if (showLast) {
        return (s.last.piles[u] || []).map((e) => cardHtml(e.c, e.up, e.down ? "wasdown" : "")).join("");
      }
      const t = vis(u);
      return t.map((e, i) => {
        const isFresh = i >= (fresh[u] ?? t.length);
        const cls = `${isFresh ? (u === me ? "fly" : "flydown") : ""}`;
        if (e.down) return backHtml(cls);
        const up = i === t.length - 1 ? s.up[u] || 0 : e.up;
        return cardHtml(e.c, up, cls);
      }).join("");
    };
    const rowCls = (u) => showLast ? (s.last.winner === u ? "win" : "lose") : "";

    // ---- middle banner
    let mid = "";
    if (inBattle) {
      if (s.phase === "upgrade") mid = `<span>${rankName(eff(s, op))}</span> <span class="vs">vs</span> <span>${rankName(eff(s, me))}</span>`;
      else if (s.war) mid = `<span class="warbig">⚔️ WAR${s.war > 1 ? ` ×${s.war}` : ""}!</span>`;
      else mid = `<span class="muted">vs</span>`;
    } else if (s.last) {
      const w = s.last.winner;
      mid = `<span class="${w === me ? "good" : "bad"}">${w === me && playing ? "You" : name(w)} +${s.last.count}${s.last.wars ? " ⚔️" : ""}</span>`;
    } else mid = `<span class="muted">Flip to start the battle!</span>`;

    // ---- status
    let status, sub = s.log ? `${s.log.uid ? name(s.log.uid) + " " : ""}${esc(s.log.text)}` : "";
    const myTurnFlip = playing && canFlip(s, me);
    if (s.finished) status = !s.winner ? "🤝 It's a draw!" : s.winner === ctx.uid ? "🏆 You won the war!" : `🏆 ${name(s.winner)} wins!`;
    else if (!playing) status = "👀 You're watching";
    else if (s.phase === "flip") {
      if (myTurnFlip) status = s.war ? "⚔️ WAR! Tap your deck — 3 down, 1 up" : "👇 Tap your deck to flip";
      else status = `Waiting for ${name(op)} to flip…`;
    } else if (s.phase === "upgrade") {
      const a = eff(s, me), b = eff(s, op);
      const need = b - a + 1, have = s.coins[me];
      if (needsInput(s, me)) {
        if (a === b) status = "🪙 Tied! Upgrade to win, or go to war";
        else if (b >= ACE) status = `🪙 They have an Ace — upgrade ${b - a} to tie & force a war?`;
        else if (need <= have) status = `🪙 You're behind — ${need} chip${need > 1 ? "s" : ""} to win`;
        else status = `🪙 Need ${need} chips to win (you have ${have}) — ${b - a} to tie`;
      }
      else if (needsInput(s, op)) status = `${name(op)} is deciding… 🤔`;
      else status = "…";
    }

    // ---- buttons
    const buttons = [];
    if (playing && s.phase === "upgrade" && !s.finished) {
      if (canUpgrade(s, me)) buttons.push(`<button id="up" class="primary">⬆️ Upgrade +1 <small>(🪙${s.coins[me]})</small></button>`);
      if (needsInput(s, me)) buttons.push(`<button id="keep">${eff(s, me) < eff(s, op) ? "🏳️ Let it go" : "⚔️ Go to war"}</button>`);
    }
    if (s.finished && !ctx.spectator) buttons.push(`<button id="again" class="primary">Play again</button><button id="lobby">Lobby</button>`);

    const coin = (u, bump) => s.chips ? `<span class="coin ${bump ? "bump" : ""}">🪙 ${s.coins[u]}</span>` : "";
    const nOp = owned(s, op), nMe = owned(s, me);
    const flippedOp = s.phase === "flip" && s.flipped[op];
    const thinking = s.phase === "upgrade" && needsInput(s, op);

    el.innerHTML = `
      <div class="screen wr">
        <div class="wr-top ${online[op] === false ? "offline" : ""} ${thinking ? "thinking" : ""}">
          <div class="cardback mini">${s.decks[op].length}</div>
          <div class="wr-who"><b>${name(op)}</b><small class="muted">${nOp} card${nOp === 1 ? "" : "s"}${flippedOp ? " · ✓ ready" : ""}${thinking ? " · 🤔" : ""}</small></div>
          ${coin(op, bumpOp)}
        </div>
        <div class="felt wr-felt ${s.war && inBattle ? "atwar" : ""}">
          <div class="wr-row ${rowCls(op)}" data-u="op">${rowHtml(op)}</div>
          <div class="wr-mid">${mid}</div>
          <div class="wr-row ${rowCls(me)}" data-u="me">${rowHtml(me)}</div>
          ${s.quick && !s.finished ? `<div class="wr-quick">⏱️ ${Math.min(s.battle, QUICK_BATTLES)}/${QUICK_BATTLES}</div>` : ""}
        </div>
        <div class="statusbar">${status}<span class="sub">${sub}</span></div>
        <div class="dk-actions">${buttons.join("")}</div>
        <div class="wr-me">
          <button class="wr-deck ${myTurnFlip ? "go" : ""}" id="deck" ${myTurnFlip ? "" : "disabled"} aria-label="Flip">
            <span>${s.decks[me].length}</span>${myTurnFlip ? `<em>${s.war ? "WAR!" : "FLIP"}</em>` : ""}
          </button>
          <div class="wr-info">
            <b>${playing ? "You" : name(me)}</b>
            <span class="muted">${nMe} card${nMe === 1 ? "" : "s"}</span>
            ${coin(me, bumpMe)}
            ${playing && !s.finished ? `<button id="auto" class="small ${auto ? "on" : ""}">⏩ Auto ${auto ? "on" : "off"}</button>` : ""}
          </div>
        </div>
      </div>`;

    // Fit long war piles on one row.
    el.querySelectorAll(".wr-row").forEach((row) => {
      const first = row.firstElementChild;
      if (!first) return;
      const W = row.clientWidth - 8, cw = first.offsetWidth, n = row.children.length;
      const ov = n > 1 && n * cw + (n - 1) * 6 > W ? (W - cw) / (n - 1) - cw : 6;
      row.style.setProperty("--ov", `${Math.floor(ov)}px`);
    });

    // ---- events
    const doFlip = () => act((st) => flip(st, me));
    // pointerdown, not click: bot moves re-render the board, which can swallow a click mid-tap.
    const tap = (sel, fn) => el.querySelector(sel)?.addEventListener("pointerdown", (e) => { if (e.button === 0) { e.preventDefault(); fn(); } });
    tap("#deck", () => { closeReveal(); doFlip(); });
    tap("#up", () => { buzz(15); ctx.act((st) => upgrade(st, me)).catch(console.error); }); // every tap counts
    el.querySelector("#keep")?.addEventListener("click", () => act((st) => ready(st, me)));
    el.querySelector("#auto")?.addEventListener("click", () => {
      auto = !auto; localStorage.setItem(AUTO_KEY, auto ? "1" : "0"); sfx.tap(); rerender();
    });
    el.querySelector("#again")?.addEventListener("click", () => ctx.restart(s.order.map((uid) => ({ uid, name: s.names[uid] }))));
    el.querySelector("#lobby")?.addEventListener("click", () => ctx.backToLobby());

    // ---- auto-flip (pauses while a war reveal is open, and for chip decisions)
    clearTimeout(autoTimer);
    if (auto && myTurnFlip) {
      const tick = () => { if (revealEl) autoTimer = setTimeout(tick, 400); else doFlip(); };
      autoTimer = setTimeout(tick, s.war ? 700 : 450);
    }
  },
});
