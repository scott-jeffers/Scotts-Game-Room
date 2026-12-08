import { startRoom, esc } from "../shared/room.js";
import { sfx, toast, confetti, buzz } from "../shared/fx.js";
import {
  newState, normalize, botMove, roll, move, resign,
  movesFor, kingThreats, movableFaces, chanceOf, colorOf, typeOf,
  GLYPH, NAME, DIE, POINTS,
} from "./logic.js";

const RULES = `<h2>♟️ How to play Dice Chess</h2>
<p class="muted">Chess, but the dice decide which piece you move. Capture the enemy king to win!</p>
<ul>
  <li>On your turn, <b>roll the die</b>. The face tells you which piece type to move:
    <div class="dch-key">${[1, 2, 3, 4, 5, 6].map((f) => `<span><b>${f}</b>${GLYPH[DIE[f]]}︎<small>${NAME[DIE[f]]}</small></span>`).join("")}</div></li>
  <li>Pieces you can move <b>glow gold</b>. Tap one, then tap a dot to move (rings mean a capture).</li>
  <li>No legal move for that piece? <b>Your turn passes.</b></li>
  <li><b>No check, no checkmate.</b> Kings can walk into danger — you win by actually <b>capturing the king</b>.</li>
  <li>Castling (roll a ${GLYPH.k}︎) and en passant are allowed. Pawns reaching the end become a queen.</li>
</ul>
<h3>👀 Visual cues</h3>
<ul>
  <li><span class="redtxt">Red king</span> = your king can be captured next turn if they roll the right piece.</li>
  <li>🎯 Gold target on their king = roll the piece shown and you win.</li>
  <li>The number strip shows which faces can move right now, and your odds.</li>
</ul>
<h3>🎲🎲 Double dice</h3>
<p class="muted">Optional: roll two dice and move a piece matching <b>either</b> one. More choice, less luck.</p>`;

const ROLL_MS = 800;
const G = (t) => `${GLYPH[t]}︎`; // ︎ stops iOS turning ♟ into an emoji
let prev = null;
let sel = -1, selKey = "";
let busy = false;
let rollAnim = { n: -1, until: 0 };
let rollTimer = null, spinTimer = null;
let resignArmed = false, resignTimer = null;

startRoom({
  id: "dicechess",
  back: { href: "../chess/", label: "Chess" },
  title: "Dice Chess",
  emoji: "♟️",
  minPlayers: 2,
  maxPlayers: 2,
  rules: RULES,
  options: [
    { key: "double", label: "🎲🎲 Double dice", help: "Roll two dice each turn and move a piece matching either one." },
  ],
  newState,
  botMove,
  // Give people time to watch the dice: longer pause after a dead roll, a beat after the bot's own roll.
  botDelay: (st) => (st.roll && st.roll.stuck && st.phase !== "move" ? 2300 : st.phase === "move" ? 1500 : 900),
  render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    const playing = s.order.includes(ctx.uid);
    const me = playing ? ctx.uid : s.order[0]; // spectators watch from White's side
    const myC = s.order.indexOf(me), opC = 1 - myC;
    const op = s.order[opC];
    const flip = myC === 1;
    const name = (u) => esc(s.names[u] || "?");
    const who = (c) => (playing && c === myC ? "You" : name(s.order[c]));
    const online = Object.fromEntries(ctx.players.map((p) => [p.uid, p.online || p.bot]));
    const myTurn = playing && !s.finished && s.turn === myC;
    const now = Date.now();
    const rerender = () => this.render(el, ctx);

    // ---------- effects: compare with the previous render ----------
    let slide = null;
    let kingFall = false;
    const same = prev && prev.order.join() === s.order.join() && prev.ply <= s.ply && prev.rollN <= s.rollN;
    if (same) {
      if (s.roll && s.rollN > prev.rollN) {
        rollAnim = { n: s.roll.n, until: now + ROLL_MS };
        sfx.roll(); buzz(12);
        if (s.roll.stuck) {
          const r = s.roll, mine = playing && r.c === myC;
          setTimeout(() => {
            toast(mine ? "No moves! 😩" : `${who(r.c)} can't move!`, mine ? "pink" : "blue");
            sfx.zero(); buzz([20, 40, 20]);
          }, ROLL_MS);
        }
      }
      if (s.last && (!prev.last || s.last.n !== prev.last.n)) {
        slide = s.last;
        const capT = s.last.cap ? typeOf(s.last.cap) : "";
        setTimeout(() => {
          if (capT === "k") { sfx.big(); buzz([40, 60, 80]); }
          else if (capT) { sfx.score(); buzz(25); }
          else { sfx.card(); buzz(8); }
          if (s.last.promo) { toast(`Promoted! ${G("q")}`, "gold"); sfx.big(); }
          else if (s.last.rook) toast("Castled! 🏰", "blue");
        }, 180);
      }
      if (s.finished && !prev.finished) {
        kingFall = s.how === "king";
        setTimeout(() => {
          if (s.winner === ctx.uid) { toast(s.how === "king" ? "👑 King captured!" : "🏆 You win!", "gold"); confetti(240); sfx.win(); }
          else if (playing) { toast(s.how === "king" ? "👑 Your king fell!" : `${name(s.winner)} wins`, "pink"); sfx.lose(); }
          else { toast(`🏆 ${name(s.winner)} wins!`, "gold"); confetti(); sfx.win(); }
        }, kingFall ? 450 : 150);
      }
      if (playing && !s.finished && s.turn === myC && s.phase === "roll" && (prev.turn !== myC || prev.phase !== "roll")) {
        setTimeout(() => sfx.turn(), s.roll && s.roll.stuck ? ROLL_MS + 500 : 350);
      }
    } else {
      rollAnim = { n: -1, until: 0 };
    }
    prev = s;

    const rolling = !!(s.roll && s.roll.n === rollAnim.n && now < rollAnim.until);
    clearTimeout(rollTimer);
    if (rolling) rollTimer = setTimeout(rerender, rollAnim.until - now + 10);

    // ---------- moves & selection ----------
    const key = `${s.ply}-${s.rollN}`;
    if (key !== selKey) { selKey = key; sel = -1; }
    const legal = s.phase === "move" && !rolling && !s.finished ? movesFor(s, s.dice) : [];
    const myLegal = myTurn ? legal : [];
    const movable = new Set(myLegal.map((m) => m.from));
    if (movable.size === 1) sel = [...movable][0];
    if (sel >= 0 && !movable.has(sel)) sel = -1;
    const targets = sel >= 0 ? myLegal.filter((m) => m.from === sel) : [];
    const targetSet = new Map(targets.map((m) => [m.to, m]));
    // Show the opponent's options too (dimmer), so you can see what they're choosing from.
    const theirMovable = !myTurn && !rolling ? new Set(legal.map((m) => m.from)) : new Set();

    // ---------- threats ----------
    const none = { sq: -1, from: [], types: [] };
    const danger = s.finished ? none : kingThreats(s, opC); // they can take my king
    const chance = s.finished ? none : kingThreats(s, myC); // I can take theirs
    const dangerFrom = new Set(danger.from);
    const goalLive = myTurn && chance.from.length > 0;

    // ---------- board ----------
    const pos = (i) => { const r = i >> 3, c = i & 7; return flip ? [7 - r, 7 - c] : [r, c]; };
    let sqHtml = "";
    for (let vr = 0; vr < 8; vr++) for (let vc = 0; vc < 8; vc++) {
      const i = flip ? (7 - vr) * 8 + (7 - vc) : vr * 8 + vc;
      const r = i >> 3, c = i & 7;
      const cls = [(r + c) % 2 ? "sqd" : "sql"];
      if (s.last && (i === s.last.from || i === s.last.to)) cls.push("last");
      if (i === sel) cls.push("sel");
      const t = targetSet.get(i);
      if (t) cls.push(s.board[i] !== "." || t.ep ? "cap" : "mv");
      if (i === danger.sq && danger.from.length) cls.push("danger");
      if (i === chance.sq && goalLive) cls.push("goal");
      const coords = (vc === 0 ? `<i class="rk">${8 - r}</i>` : "") + (vr === 7 ? `<i class="fl">${"abcdefgh"[c]}</i>` : "");
      sqHtml += `<div class="sq ${cls.join(" ")}" data-i="${i}">${coords}</div>`;
    }

    let pzHtml = "";
    for (let i = 0; i < 64; i++) {
      const ch = s.board[i];
      if (ch === ".") continue;
      const [vr, vc] = pos(i);
      const cls = ["pz", colorOf(ch) === 0 ? "w" : "b"];
      if (movable.has(i)) cls.push("glow");
      if (theirMovable.has(i)) cls.push("hint");
      if (i === sel) cls.push("lift");
      if (dangerFrom.has(i) && colorOf(ch) === opC) cls.push("threat");
      if (goalLive && chance.from.includes(i) && movable.has(i)) cls.push("killer");
      if (myTurn && s.phase === "move" && !rolling && colorOf(ch) === myC && !movable.has(i)) cls.push("dim");
      let style = `left:${vc * 12.5}%;top:${vr * 12.5}%`;
      const from = slide && i === slide.to ? slide.from : slide && slide.rook && i === slide.rook.to ? slide.rook.from : -1;
      if (from >= 0) {
        const [fr, fc] = pos(from);
        style += `;--dx:${(fc - vc) * 100}%;--dy:${(fr - vr) * 100}%`;
        cls.push("slide");
        if (slide.promo && i === slide.to) cls.push("promo");
      }
      pzHtml += `<div class="${cls.join(" ")}" style="${style}">${G(typeOf(ch))}</div>`;
    }
    if (slide && slide.cap) { // the captured piece bursts away
      const [vr, vc] = pos(slide.capSq);
      const k = typeOf(slide.cap) === "k";
      pzHtml += `<div class="pz ${colorOf(slide.cap) === 0 ? "w" : "b"} poof ${k ? "kingpoof" : ""}" style="left:${vc * 12.5}%;top:${vr * 12.5}%">${G(typeOf(slide.cap))}</div>
        <div class="burst ${k ? "big" : ""}" style="left:${vc * 12.5}%;top:${vr * 12.5}%"></div>`;
    }

    // ---------- player bars ----------
    const capsOf = (c) => s.caps[c === 0 ? "w" : "b"];
    const pts = (str) => [...str].reduce((n, ch) => n + POINTS[typeOf(ch)], 0);
    const bar = (c) => {
      const u = s.order[c];
      const caps = [...capsOf(c)].sort((a, b) => POINTS[typeOf(b)] - POINTS[typeOf(a)]);
      const diff = pts(capsOf(c)) - pts(capsOf(1 - c));
      const turn = !s.finished && s.turn === c;
      const thinking = turn && !(playing && c === myC);
      const doing = turn ? (rolling && s.roll.c === c ? "rolling…" : s.phase === "roll" ? "to roll" : "moving…") : "";
      return `<div class="dch-bar ${turn ? "turn" : ""} ${online[u] === false ? "offline" : ""} ${s.finished && s.winner === u ? "won" : ""} ${s.finished && s.winner !== u ? "lost" : ""}">
        <span class="dch-av ${c ? "b" : "w"}">${G("k")}</span>
        <div class="dch-who"><b>${who(c)}</b><small>${c ? "Black" : "White"}${doing ? ` · ${thinking ? "🤔 " : ""}${doing}` : ""}</small></div>
        <div class="dch-caps">${caps.map((ch) => `<i class="${colorOf(ch) === 0 ? "w" : "b"}">${G(typeOf(ch))}</i>`).join("")}${diff > 0 ? `<em>+${diff}</em>` : ""}</div>
      </div>`;
    };

    // ---------- dice ----------
    const showRoll = s.roll && (rolling || s.phase === "move" || !myTurn || s.roll.stuck);
    const diceVals = s.phase === "move" && !rolling ? s.dice : showRoll ? s.roll.dice : [];
    const dieCol = s.roll ? (s.roll.c === 0 ? "w" : "b") : "w";
    const fresh = s.roll && s.phase === "roll" && s.roll.c !== s.turn && !s.roll.stuck; // old roll from last turn
    const canRoll = myTurn && s.phase === "roll" && !rolling;
    const nDice = s.double ? 2 : 1;
    let diceHtml;
    if (canRoll) {
      diceHtml = Array.from({ length: nDice }, () => `<button class="dch-die ${myC ? "b" : "w"} ready" data-roll><span class="g">?</span></button>`).join("");
    } else if (diceVals.length) {
      diceHtml = diceVals.map((d, k) => `<div class="dch-die ${dieCol} ${rolling ? "tumble" : "land"} ${s.roll.stuck && !rolling ? "stuck" : ""} ${fresh ? "old" : ""}" style="--k:${k}">
        <span class="g">${G(DIE[d])}</span><span class="n">${d}</span></div>`).join("");
    } else {
      diceHtml = Array.from({ length: nDice }, () => `<div class="dch-die blank"><span class="g">·</span></div>`).join("");
    }

    // which faces can move right now (for the side to move)
    const faces = s.finished || rolling ? [] : movableFaces(s, s.turn);
    const killFaces = goalLive && s.phase === "roll" ? chance.types.map((t) => DIE.indexOf(t)) : [];
    const rolled = s.phase === "move" && !rolling ? s.dice : [];
    const legend = [1, 2, 3, 4, 5, 6].map((f) => {
      const cls = [rolling || s.finished ? "" : faces.includes(f) ? "ok" : "no"];
      if (rolled.includes(f)) cls.push("on");
      if (killFaces.includes(f)) cls.push("kill");
      return `<span class="lg ${cls.join(" ")}"><b>${f}</b>${G(DIE[f])}</span>`;
    }).join("");
    const odds = !s.finished && !rolling && s.phase === "roll" ? Math.round(chanceOf(faces, s.double) * 100) : null;
    const winOdds = killFaces.length ? Math.round(chanceOf(killFaces, s.double) * 100) : 0;

    // ---------- status ----------
    const glyphs = (ds) => [...new Set(ds.map((d) => DIE[d]))].map((t) => `${G(t)} ${NAME[t]}`).join(" or ");
    let status, sub = "";
    if (s.finished) {
      const w = s.order.indexOf(s.winner);
      status = s.winner === ctx.uid ? (s.how === "king" ? "👑 You captured the king!" : "🏆 You win — they resigned")
        : playing ? (s.how === "king" ? `💀 ${name(s.winner)} captured your king` : "🏳️ You resigned")
        : `🏆 ${who(w)} wins${s.how === "king" ? " — king captured!" : ""}`;
    } else if (rolling) {
      status = `🎲 ${who(s.roll.c)} ${playing && s.roll.c === myC ? "are" : "is"} rolling…`;
    } else if (s.phase === "roll") {
      if (myTurn) status = killFaces.length ? `🎯 Roll ${killFaces.map((f) => G(DIE[f])).join(" or ")} to capture the king!` : "🎲 Your turn — roll the dice!";
      else status = `Waiting for ${name(s.order[s.turn])} to roll…`;
    } else {
      if (myTurn) status = sel >= 0 ? `Move your ${G(typeOf(s.board[sel]))} — tap a dot` : `Move a ${glyphs(s.dice)}`;
      else status = `${name(s.order[s.turn])} is moving a ${glyphs(s.dice)}…`;
    }
    if (!s.finished && danger.from.length && playing) {
      sub = `<span class="warn">⚠️ Your king is exposed to ${danger.types.map((t) => G(t)).join(" ")}</span>`;
    } else if (s.log) sub = `${who(s.log.c)} ${esc(s.log.text)}`;

    // ---------- buttons ----------
    const buttons = [];
    if (canRoll) buttons.push(`<button class="primary dch-rollbtn" data-roll>🎲 Roll${s.double ? " dice" : ""}</button>`);
    if (playing && !s.finished) buttons.push(`<button class="ghost small dch-resign ${resignArmed ? "armed" : ""}" id="resign">${resignArmed ? "Tap again to resign" : "🏳️ Resign"}</button>`);
    if (s.finished && !ctx.spectator) buttons.push(`<button id="again" class="primary">Play again</button><button id="lobby">Lobby</button>`);

    el.innerHTML = `
      <div class="screen dch ${kingFall ? "quake" : ""}">
        ${bar(opC)}
        <div class="dch-wrap">
          <div class="dch-board ${myTurn && s.phase === "move" && !rolling ? "live" : ""}">
            <div class="sqs">${sqHtml}</div>
            <div class="pzs">${pzHtml}</div>
          </div>
        </div>
        ${bar(myC)}
        <div class="dch-dock">
          <div class="dch-dice">${diceHtml}</div>
          <div class="dch-side">
            <div class="dch-legend">${legend}</div>
            <div class="dch-odds">${odds === null ? (s.phase === "move" && !rolling && !s.finished ? `${who(s.turn)} rolled ${s.dice.map((d) => G(DIE[d])).join(" ")}` : "&nbsp;")
              : winOdds ? `<span class="gold">🎯 ${winOdds}% to win this roll</span>` : `${odds}% chance ${myTurn ? "you" : "they"} can move`}</div>
          </div>
        </div>
        <div class="statusbar">${status}<span class="sub">${sub}</span></div>
        <div class="dk-actions">${buttons.join("")}</div>
      </div>`;

    // ---------- rolling dice: flicker through faces ----------
    clearInterval(spinTimer);
    if (rolling) {
      const dice = el.querySelectorAll(".dch-die.tumble .g");
      spinTimer = setInterval(() => {
        dice.forEach((g) => { g.textContent = G(DIE[1 + Math.floor(Math.random() * 6)]); });
        if (Date.now() >= rollAnim.until) clearInterval(spinTimer);
      }, 70);
    }

    // ---------- events ----------
    const act = async (fn) => {
      if (busy) return; busy = true;
      try { await ctx.act(fn); } catch (e) { console.error(e); } finally { busy = false; }
    };
    el.querySelectorAll("[data-roll]").forEach((b) => b.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      act((st) => roll(st, me));
    }));
    el.querySelector(".dch-board").addEventListener("pointerdown", (e) => {
      const sq = e.target.closest(".sq");
      if (!sq || e.button !== 0) return;
      e.preventDefault();
      const i = +sq.dataset.i;
      if (!myTurn || s.phase !== "move" || rolling) {
        if (myTurn && s.phase === "roll" && colorOf(s.board[i]) === myC) nudge("Roll first! 🎲");
        return;
      }
      if (sel >= 0 && targetSet.has(i)) {
        const from = sel;
        sel = -1;
        act((st) => move(st, me, from, i));
        return;
      }
      if (movable.has(i)) {
        sel = sel === i && movable.size > 1 ? -1 : i;
        sfx.tap(); buzz(6);
        rerender();
        return;
      }
      if (colorOf(s.board[i]) === myC) {
        nudge(`Rolled ${s.dice.map((d) => G(DIE[d])).join(" ")} — move ${s.dice.length > 1 ? "one of those" : "that piece"}`);
        return;
      }
      if (movable.size > 1 && sel >= 0) { sel = -1; rerender(); }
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
