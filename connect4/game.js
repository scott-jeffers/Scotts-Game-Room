import { startRoom, esc } from "../shared/room.js";
import { sfx, toast, confetti, buzz } from "../shared/fx.js";
import { ROWS, COLS, newState, normalize, botMove, drop, resign, rematchPlayers, landingRow, winningCols } from "./logic.js";

const RULES = `<h2>🔴 How to play Connect 4</h2>
<p class="muted">Line up four of your discs before your opponent does.</p>
<ul>
  <li>On your turn, <b>tap a column</b> to drop a disc. It falls to the lowest empty spot.</li>
  <li>Get <b>four in a row</b> — across, up and down, or diagonally — to win.</li>
  <li>If the board fills up with no four in a row, it's a <b>draw</b>.</li>
  <li><b>Play again</b> keeps the series score, and the loser goes first next game.</li>
</ul>
<h3>👀 Visual cues</h3>
<ul>
  <li>⭐ A star over a column = drop there and you win.</li>
  <li>⚠️ A red glow = your opponent wins there next turn — block it!</li>
</ul>`;

const COLOR = ["red", "yel"];
const COLOR_NAME = ["Red", "Yellow"];
let prev = null;
let hover = -1;
let busy = false;
let resignArmed = false, resignTimer = null;

startRoom({
  id: "connect4",
  title: "Connect 4",
  emoji: "🔴",
  version: "1.0",
  minPlayers: 2,
  maxPlayers: 2,
  rules: RULES,
  newState,
  botMove,
  botDelay: (st) => (st.ply === 0 ? 900 : 750),
  render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    const playing = s.order.includes(ctx.uid);
    const me = playing ? ctx.uid : s.order[0];
    const myC = s.order.indexOf(me), opC = 1 - myC;
    const name = (u) => esc(s.names[u] || "?");
    const who = (c) => (playing && c === myC ? "You" : name(s.order[c]));
    const online = Object.fromEntries(ctx.players.map((p) => [p.uid, p.online || p.bot]));
    const myTurn = playing && !s.finished && s.turn === myC;
    const rerender = () => this.render(el, ctx);

    // ---------- effects: compare with the previous render ----------
    let dropIn = null;
    const same = prev && prev.order.join() === s.order.join() && prev.game === s.game && prev.ply <= s.ply;
    if (same) {
      if (s.last && (!prev.last || s.last.n !== prev.last.n)) {
        dropIn = s.last;
        setTimeout(() => { sfx.card(); buzz(10); }, 120 + s.last.r * 45);
      }
      if (s.finished && !prev.finished) {
        setTimeout(() => {
          if (s.draw) { toast("🤝 It's a draw!", "blue"); sfx.zero(); }
          else if (s.winner === ctx.uid) { toast(s.how === "resign" ? "🏆 They resigned!" : "🏆 Four in a row!", "gold"); confetti(220); sfx.win(); buzz([30, 50, 30]); }
          else if (playing) { toast(s.how === "resign" ? "🏳️ You resigned" : `${name(s.winner)} connected four`, "pink"); sfx.lose(); }
          else { toast(`🏆 ${name(s.winner)} wins!`, "gold"); confetti(); sfx.win(); }
        }, dropIn ? 450 : 150);
      }
      if (myTurn && prev.turn !== myC) setTimeout(() => sfx.turn(), dropIn ? 450 : 200);
    }
    if (!same || !myTurn) hover = -1;
    prev = s;

    // ---------- hints ----------
    const myP = String(myC), opP = String(opC);
    const winCols = myTurn ? winningCols(s.board, myP) : [];
    const dangerCols = playing && !s.finished ? winningCols(s.board, opP) : [];
    const lineSet = new Set(s.line);

    // ---------- board ----------
    let cells = "";
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const i = r * COLS + c, ch = s.board[i];
      const cls = ["c4-cell"];
      let disc = "";
      if (ch !== ".") {
        const dcls = ["c4-disc", COLOR[+ch]];
        let style = "";
        if (dropIn && i === dropIn.i) { dcls.push("drop"); style = `style="--fall:${r + 1};--t:${0.18 + r * 0.05}s"`; }
        if (lineSet.has(i)) dcls.push("win");
        if (s.finished && s.line.length && !lineSet.has(i)) dcls.push("fade");
        if (s.last && i === s.last.i && !s.finished) dcls.push("last");
        disc = `<div class="${dcls.join(" ")}" ${style}></div>`;
      }
      cells += `<div class="${cls.join(" ")}" data-c="${c}">${disc}</div>`;
    }

    // ghost disc showing where a drop would land
    let ghost = "";
    if (myTurn && hover >= 0) {
      const r = landingRow(s.board, hover);
      if (r >= 0) ghost = `<div class="c4-ghost ${COLOR[myC]}" style="left:${(hover / COLS) * 100}%;top:${(r / ROWS) * 100}%"></div>`;
    }

    // column markers above the board
    const markers = Array.from({ length: COLS }, (_, c) => {
      const full = s.board[c] !== ".";
      let m = "";
      if (myTurn && !full) {
        if (winCols.includes(c)) m = `<span class="star">⭐</span>`;
        else if (dangerCols.includes(c)) m = `<span class="warn">⚠️</span>`;
        else if (hover === c) m = `<span class="c4-disc mini ${COLOR[myC]}"></span>`;
        else m = `<span class="arrow">▼</span>`;
      }
      return `<div class="c4-mk ${full ? "full" : ""} ${hover === c ? "on" : ""}" data-c="${c}">${m}</div>`;
    }).join("");

    // ---------- player bars ----------
    const bar = (c) => {
      const u = s.order[c];
      const turn = !s.finished && s.turn === c;
      const thinking = turn && !(playing && c === myC);
      return `<div class="c4-bar ${turn ? "turn" : ""} ${online[u] === false ? "offline" : ""} ${s.finished && s.winner === u ? "won" : ""} ${s.finished && s.winner && s.winner !== u ? "lost" : ""}">
        <span class="c4-disc av ${COLOR[c]}"></span>
        <div class="c4-who"><b>${who(c)}</b><small>${COLOR_NAME[c]}${turn ? ` · ${thinking ? "🤔 thinking…" : "your move"}` : ""}</small></div>
        <div class="c4-score"><b>${s.score[u] || 0}</b><small>wins</small></div>
      </div>`;
    };

    // ---------- status ----------
    let status, sub = "";
    if (s.finished) {
      status = s.draw ? "🤝 Board full — it's a draw"
        : s.winner === ctx.uid ? (s.how === "resign" ? "🏆 You win — they resigned" : "🏆 You connected four!")
        : playing ? (s.how === "resign" ? "🏳️ You resigned" : `💥 ${name(s.winner)} connected four`)
        : `🏆 ${name(s.winner)} wins!`;
      sub = `Game ${s.game}${s.draws ? ` · ${s.draws} draw${s.draws > 1 ? "s" : ""}` : ""}`;
    } else if (myTurn) {
      status = winCols.length ? "⭐ You can win — drop on the star!" : dangerCols.length ? "⚠️ Block them or they win next turn!" : "Your turn — tap a column";
      sub = `Game ${s.game} · move ${s.ply + 1}`;
    } else {
      status = `Waiting for ${name(s.order[s.turn])}…`;
      sub = `Game ${s.game} · move ${s.ply + 1}`;
    }

    // ---------- buttons ----------
    const buttons = [];
    if (playing && !s.finished) buttons.push(`<button class="ghost small c4-resign ${resignArmed ? "armed" : ""}" id="resign">${resignArmed ? "Tap again to resign" : "🏳️ Resign"}</button>`);
    if (s.finished && !ctx.spectator) buttons.push(`<button id="again" class="primary">Play again</button><button id="lobby">Lobby</button>`);

    el.innerHTML = `
      <div class="screen c4">
        ${bar(opC)}
        <div class="c4-wrap">
          <div class="c4-frame ${myTurn ? "live" : ""}">
            <div class="c4-mks">${markers}</div>
            <div class="c4-board">
              <div class="c4-discs">${cells}${ghost}</div>
            </div>
          </div>
        </div>
        ${bar(myC)}
        <div class="statusbar">${status}<span class="sub">${sub}</span></div>
        <div class="dk-actions">${buttons.join("")}</div>
      </div>`;

    // ---------- events ----------
    const act = async (fn) => {
      if (busy) return; busy = true;
      try { await ctx.act(fn); } catch (e) { console.error(e); } finally { busy = false; }
    };
    const frame = el.querySelector(".c4-frame");
    const colAt = (e) => {
      const t = e.target.closest("[data-c]");
      return t ? +t.dataset.c : -1;
    };
    frame.addEventListener("pointermove", (e) => {
      if (!myTurn || e.pointerType !== "mouse") return;
      const c = colAt(e);
      if (c !== hover) { hover = c; rerender(); }
    });
    frame.addEventListener("pointerleave", () => { if (hover >= 0) { hover = -1; rerender(); } });
    frame.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const c = colAt(e);
      if (c < 0) return;
      e.preventDefault();
      if (!playing || s.finished) return;
      if (!myTurn) return nudge(`It's ${name(s.order[s.turn])}'s turn`);
      if (landingRow(s.board, c) < 0) return nudge("That column is full");
      hover = -1;
      act((st) => drop(st, me, c));
    });
    el.querySelector("#resign")?.addEventListener("click", () => {
      if (!resignArmed) {
        resignArmed = true; rerender();
        clearTimeout(resignTimer);
        resignTimer = setTimeout(() => { resignArmed = false; rerender(); }, 2500);
        return;
      }
      resignArmed = false; clearTimeout(resignTimer);
      act((st) => resign(st, me));
    });
    el.querySelector("#again")?.addEventListener("click", () => ctx.restart(rematchPlayers(structuredClone(s))));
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
