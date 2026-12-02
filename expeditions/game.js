import { startRoom, esc } from "../shared/room.js";
import { sfx, toast, confetti, buzz } from "../shared/fx.js";
import {
  COLORS, COLOR_KEYS, COST, BONUS_AT, BONUS, colorOf, valueOf, isWager, topValue, canPlay, laneScore, score,
  newState, normalize, play, discard, draw, nextRound, rematchPlayers, botMove,
} from "./logic.js";

const RULES = `<h2>🧭 How to play Expeditions</h2>
<p class="muted">Two explorers, five expeditions. Push your luck — but every expedition you start costs 20 points.</p>
<ul>
  <li>Each turn: <b>1) Play or discard</b> one card, then <b>2) Draw</b> one card.</li>
  <li><b>Play</b> a card onto your expedition of its color. Each card must be <b>higher</b> than your last one there — you can skip numbers, but never go back down.</li>
  <li><b>🤝 Investment</b> cards go first, before any numbers. Each one multiplies that expedition's score (×2, ×3, ×4) — good or bad!</li>
  <li><b>Discard</b> instead: the card goes face-up on its color's pile in the middle.</li>
  <li><b>Draw</b> from the deck, or take the top card of any discard pile (not the one you just put there).</li>
  <li>The round ends <b>the moment the deck runs out</b>.</li>
</ul>
<h3>Scoring</h3>
<ul>
  <li>Each expedition you started: <b>(sum of numbers − ${COST}) × (1 + investments)</b>.</li>
  <li><b>+${BONUS}</b> bonus for an expedition with ${BONUS_AT}+ cards.</li>
  <li>Expeditions you never start score <b>0</b> — so don't start one you can't finish.</li>
  <li>Play 1 or 3 rounds; highest total wins.</li>
</ul>
<h3>💡 Tips</h3>
<ul>
  <li>Playable cards in your hand glow; cards you can no longer play are dimmed.</li>
  <li>Watch what you discard — your opponent can pick it up.</li>
  <li>Drawing from discard piles slows the game down. Ahead? Draw from the deck to end it sooner.</li>
</ul>`;

let prev = null;
let sel = null;          // selected card id in my hand
let busy = false;
let lastSeen = 0;

const card = (id, cls = "", attrs = "") => {
  const c = COLORS[colorOf(id)];
  const v = isWager(id) ? "🤝" : valueOf(id);
  return `<div class="ex-card ${cls}" style="--cc:${c.hex};--ci:${c.ink}" ${attrs}><span class="v">${v}</span><span class="e">${c.emoji}</span></div>`;
};

startRoom({
  id: "expeditions",
  title: "Expeditions",
  emoji: "🧭",
  version: "1.0",
  minPlayers: 2,
  maxPlayers: 2,
  rules: RULES,
  options: [
    { key: "rounds", label: "Match length", help: "Totals add up across rounds; highest total wins.",
      choices: [{ v: "3", label: "3 rounds" }, { v: "1", label: "1 round" }], def: "3" },
  ],
  newState,
  botMove,
  botDelay: (st) => (st.phase === "draw" ? 700 : 1100),
  render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    const playing = s.order.includes(ctx.uid);
    const me = playing ? ctx.uid : s.order[0];
    const op = s.order.find((u) => u !== me);
    const name = (u) => esc(s.names[u] || "?");
    const who = (u) => (playing && u === me ? "You" : name(u));
    const online = Object.fromEntries(ctx.players.map((p) => [p.uid, p.online || p.bot]));
    const myTurn = playing && !s.roundOver && s.order[s.turn] === me;
    const hand = s.hands[me];
    const rerender = () => this.render(el, ctx);
    if (!myTurn || s.phase !== "play" || !hand.includes(sel)) sel = null;

    // ---------- effects ----------
    const same = prev && prev.order.join() === s.order.join() && prev.match === s.match;
    let fresh = null;
    if (same) {
      if (s.last && s.last.n !== lastSeen && (!prev.last || prev.last.n !== s.last.n || prev.round !== s.round)) {
        fresh = s.last;
        if (s.last.u !== me || !playing) { sfx.card(); buzz(8); }
      }
      if (myTurn && s.phase === "play" && !(prev.order[prev.turn] === me && !prev.roundOver)) setTimeout(() => sfx.turn(), 250);
      if (s.roundOver && !prev.roundOver) {
        setTimeout(() => {
          if (s.matchOver) {
            if (!s.winner) { toast("🤝 Tied match!", "blue"); sfx.zero(); }
            else if (s.winner === me && playing) { toast("🏆 You win the match!", "gold"); confetti(220); sfx.win(); buzz([30, 50, 30]); }
            else if (playing) { toast(`${name(s.winner)} wins the match`, "pink"); sfx.lose(); }
            else { toast(`🏆 ${name(s.winner)} wins!`, "gold"); confetti(); sfx.win(); }
          } else { toast(`Round ${s.round} done`, "blue"); sfx.score(); }
        }, 300);
      }
    }
    if (s.last) lastSeen = s.last.n;
    prev = s;

    // ---------- pieces ----------
    const lane = (u, c, mine) => {
      const cards = s.exp[u][c];
      const sc = laneScore(cards);
      const target = mine && sel && colorOf(sel) === c;
      const ok = target && canPlay(cards, sel);
      const isFresh = fresh && fresh.kind === "play" && fresh.u === u && colorOf(fresh.card) === c;
      return `<div class="ex-lane ${mine ? "mine" : "theirs"} ${target ? (ok ? "target" : "blocked") : ""}" ${mine ? `data-lane="${c}"` : ""} style="--cc:${COLORS[c].hex}">
        <div class="ex-stack">${cards.map((id, i) => card(id, `mini ${isFresh && i === cards.length - 1 ? "pop" : ""}`)).join("") || `<span class="ex-empty">${COLORS[c].emoji}</span>`}</div>
        <div class="ex-ls ${cards.length ? (sc >= 0 ? "pos" : "neg") : ""}">${cards.length ? (sc > 0 ? "+" : "") + sc : "·"}${cards.length >= BONUS_AT ? "★" : ""}</div>
      </div>`;
    };
    const lanes = (u, mine) => `<div class="ex-lanes ${mine ? "mine" : "theirs"}">${COLOR_KEYS.map((c) => lane(u, c, mine)).join("")}</div>`;

    const drawing = myTurn && s.phase === "draw";
    const piles = COLOR_KEYS.map((c) => {
      const p = s.discard[c];
      const top = p[p.length - 1];
      const can = drawing && top && c !== s.justDiscarded;
      const isFresh = fresh && fresh.kind === "discard" && colorOf(fresh.card) === c;
      const target = sel && colorOf(sel) === c;
      return `<div class="ex-pile ${can ? "can" : ""} ${target ? "target" : ""}" data-pile="${c}" style="--cc:${COLORS[c].hex}">
        ${top ? card(top, isFresh ? "pop" : "") : `<div class="ex-slot">${COLORS[c].emoji}</div>`}
        ${p.length > 1 ? `<span class="ex-cnt">${p.length}</span>` : ""}
      </div>`;
    }).join("");
    const deck = `<div class="ex-deck ${drawing ? "can" : ""} ${s.deck.length <= 6 ? "low" : ""}" data-pile="deck">
      <div class="ex-back"><b>${s.deck.length}</b><small>left</small></div></div>`;

    const handHtml = hand.map((id) => {
      const lanes = s.exp[me][colorOf(id)];
      const ok = canPlay(lanes, id);
      return card(id, `hand ${sel === id ? "sel" : ""} ${ok ? (myTurn && s.phase === "play" ? "ok" : "") : "dead"} ${fresh && fresh.kind === "draw" && fresh.u === me && fresh.card === id ? "pop" : ""}`, `data-card="${id}"`);
    }).join("");

    const bar = (u) => {
      const turn = !s.roundOver && s.order[s.turn] === u;
      const live = score(s.exp[u]);
      return `<div class="ex-bar ${turn ? "turn" : ""} ${online[u] === false ? "offline" : ""}">
        <div class="ex-who"><b>${who(u)}</b><small>${turn ? (playing && u === me ? (s.phase === "play" ? "play or discard" : "now draw") : "🤔 thinking…") : `${s.wins[u] || 0} match win${s.wins[u] === 1 ? "" : "s"}`}</small></div>
        <div class="ex-num"><b class="${live < 0 ? "neg" : ""}">${live > 0 ? "+" : ""}${live}</b><small>this round</small></div>
        <div class="ex-num"><b>${s.totals[u]}</b><small>total</small></div>
      </div>`;
    };

    // ---------- status + actions ----------
    let status, sub = `Round ${s.round} of ${s.rounds} · ${s.deck.length} cards left`;
    const buttons = [];
    if (s.roundOver) {
      const rs = s.history[s.history.length - 1] || {};
      status = s.matchOver
        ? (!s.winner ? "🤝 It's a tie!" : s.winner === me && playing ? "🏆 You win the match!" : `🏆 ${name(s.winner)} wins the match`)
        : `Round ${s.round} over`;
      sub = `This round: ${who(me)} ${rs[me] ?? 0} · ${who(op)} ${rs[op] ?? 0}`;
      if (!ctx.spectator) {
        if (s.matchOver) buttons.push(`<button id="again" class="primary">Play again</button><button id="lobby">Lobby</button>`);
        else buttons.push(`<button id="next" class="primary">Next round →</button>`);
      }
    } else if (myTurn && s.phase === "play") {
      if (sel) {
        const c = colorOf(sel), ok = canPlay(s.exp[me][c], sel);
        const after = ok ? laneScore([...s.exp[me][c], sel]) : null;
        status = ok ? `Play ${isWager(sel) ? "🤝" : valueOf(sel)} on ${COLORS[c].name}?`
          : isWager(sel) ? `Too late to invest in ${COLORS[c].name} — discard it?` : `Too low for your ${COLORS[c].name} — discard it?`;
        sub = ok ? `${COLORS[c].name} would score ${after > 0 ? "+" : ""}${after}${s.exp[me][c].length ? "" : " (new expedition: −20 to start)"}`
          : isWager(sel) ? "Investments only go on before any numbers" : `Your ${COLORS[c].name} is already at ${topValue(s.exp[me][c])}`;
        buttons.push(`<button id="play" class="primary" ${ok ? "" : "disabled"}>▲ Play</button><button id="discard">▼ Discard</button>`);
      } else {
        status = "Your turn — pick a card";
        sub = "Tap a card, then play it or discard it";
      }
    } else if (drawing) {
      status = "Now draw a card";
      sub = s.justDiscarded ? `From the deck or a pile (not ${COLORS[s.justDiscarded].name}, you just discarded there)` : "From the deck or the top of any pile";
    } else {
      status = `${name(s.order[s.turn])}'s turn…`;
      if (s.last && s.last.u !== me) {
        const l = s.last;
        sub = l.kind === "play" ? `They played ${isWager(l.card) ? "🤝" : valueOf(l.card)} on ${COLORS[colorOf(l.card)].name}`
          : l.kind === "discard" ? `They discarded ${isWager(l.card) ? "🤝" : valueOf(l.card)} ${COLORS[colorOf(l.card)].emoji}`
          : l.from === "deck" ? "They drew from the deck" : `They took ${isWager(l.card) ? "🤝" : valueOf(l.card)} from ${COLORS[l.from].name}`;
      }
    }

    let summary = "";
    if (s.roundOver) {
      summary = `<div class="ex-summary">${s.history.map((r, i) => `<span>R${i + 1} <b>${r[me] ?? 0}</b>–<b>${r[op] ?? 0}</b></span>`).join("")}</div>`;
    }

    el.innerHTML = `
      <div class="screen ex">
        ${bar(op)}
        ${lanes(op, false)}
        <div class="ex-mid">${piles}${deck}</div>
        ${lanes(me, true)}
        ${bar(me)}
        ${summary}
        <div class="statusbar">${status}<span class="sub">${sub}</span></div>
        ${playing && !s.roundOver ? `<div class="ex-hand ${myTurn && s.phase === "play" ? "live" : ""}">${handHtml}</div>` : ""}
        <div class="dk-actions">${buttons.join("")}</div>
      </div>`;

    // ---------- events ----------
    const act = async (fn) => {
      if (busy) return; busy = true;
      try { await ctx.act(fn); } catch (e) { console.error(e); } finally { busy = false; }
    };
    el.querySelectorAll("[data-card]").forEach((b) => b.addEventListener("click", () => {
      if (!myTurn) return nudge(`It's ${name(s.order[s.turn])}'s turn`);
      if (s.phase !== "play") return nudge("Draw a card first — deck or a pile");
      sel = sel === b.dataset.card ? null : b.dataset.card;
      sfx.tap(); rerender();
    }));
    const doPlay = () => { if (sel && canPlay(s.exp[me][colorOf(sel)], sel)) { const id = sel; sel = null; sfx.card(); act((st) => play(st, me, id)); } };
    const doDiscard = () => { if (sel) { const id = sel; sel = null; sfx.card(); act((st) => discard(st, me, id)); } };
    el.querySelector("#play")?.addEventListener("click", doPlay);
    el.querySelector("#discard")?.addEventListener("click", doDiscard);
    el.querySelectorAll("[data-lane]").forEach((b) => b.addEventListener("click", () => {
      if (sel && colorOf(sel) === b.dataset.lane) doPlay();
    }));
    el.querySelectorAll("[data-pile]").forEach((b) => b.addEventListener("click", () => {
      const from = b.dataset.pile;
      if (sel && from !== "deck" && colorOf(sel) === from) return doDiscard();
      if (!drawing) return;
      if (from !== "deck" && (!s.discard[from].length || from === s.justDiscarded)) return nudge(from === s.justDiscarded ? "You can't take back the card you just discarded" : "That pile is empty");
      sfx.card(); buzz(8);
      act((st) => draw(st, me, from));
    }));
    el.querySelector("#next")?.addEventListener("click", () => act((st) => nextRound(st)));
    el.querySelector("#again")?.addEventListener("click", () => ctx.restart(rematchPlayers(structuredClone(ctx.state))));
    el.querySelector("#lobby")?.addEventListener("click", () => ctx.backToLobby());

    function nudge(msg) {
      const st = el.querySelector(".statusbar");
      if (!st) return;
      st.classList.remove("nudge"); void st.offsetWidth; st.classList.add("nudge");
      st.querySelector(".sub").textContent = msg;
      sfx.zero(); buzz(10);
    }
  },
});
