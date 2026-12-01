import { startRoom, esc } from "../shared/room.js";
import { sfx, toast, confetti, buzz } from "../shared/fx.js";
import {
  newState, normalize, botMove, roll, move, undo, done, double, take, drop, nextGame, resign,
  legalSteps, pipCount, canDouble, relIdx,
} from "./logic.js";

const RULES = `<h2>⚪ How to play Backgammon</h2>
<p class="muted">Race all 15 of your checkers around the board and bear them off first.</p>
<ul>
  <li>Your checkers move <b>counter-clockwise</b> toward your home board (bottom right). Point numbers show how far each point is from home.</li>
  <li><b>Roll</b>, then move one checker per die. Doubles move <b>four</b> times. Tap a glowing checker, then tap a ghost to move it.</li>
  <li>You can land on empty points, your own points, or a point with a single enemy checker — a <b>blot</b>. Landing on a blot <b>hits</b> it to the bar.</li>
  <li>Checkers on the bar must re-enter in the opponent's home board before anything else moves.</li>
  <li>Once all 15 are home, <b>bear off</b>. First to bear off everything wins.</li>
  <li>You must use as many dice as you can; if only one can be used, play the larger. Changed your mind? <b>Undo</b> before tapping Done.</li>
</ul>
<h3>🏆 Scoring</h3>
<ul>
  <li>Normal win = 1 point. <b>Gammon</b> (loser bore off none) = 2. <b>Backgammon</b> (and still has a checker on the bar or in your home) = 3.</li>
  <li><b>Doubling cube</b> (matches): before rolling, offer to double the stakes. Your opponent takes (and owns the cube) or passes and loses the current value.</li>
  <li><b>Crawford rule:</b> the game right after someone reaches match point is played without the cube.</li>
</ul>`;

// ---------- board geometry (SVG user units; one point column = 1) ----------
const W = 15, H = 14.9;
const L0 = 0.3, BAR0 = 6.3, R0 = 7.3, EDGE = 13.3, TRAY0 = 13.6, TRAYW = 1.1;
const TOPY = 0.45, BOTY = H - 0.45, PH = 6.2, CR = 0.46, MAXSTACK = PH - 2 * CR - 0.05;
const ROLL_MS = 700;

/** Column centre x and top/bottom row for a viewer-relative point r (0 = viewer's 1-point). */
function colOf(r) {
  if (r < 6) return { x: EDGE - 0.5 - r, top: false };
  if (r < 12) return { x: BAR0 - 0.5 - (r - 6), top: false };
  if (r < 18) return { x: L0 + 0.5 + (r - 12), top: true };
  return { x: R0 + 0.5 + (r - 18), top: true };
}
const stepFor = (n) => (n <= 6 ? 0.94 : Math.min(0.94, MAXSTACK / (n - 1)));
/** Centre of the k-th checker (0 = outermost) on a stack of n. */
function stackXY(r, k, n) {
  const { x, top } = colOf(r);
  const d = CR + 0.02 + k * stepFor(n);
  return { x, y: top ? TOPY + d : BOTY - d };
}
function barXY(mine, k, n) {
  const step = Math.min(0.94, 3.6 / Math.max(1, n - 1 || 1));
  const y = mine ? H / 2 + 0.9 + k * step : H / 2 - 0.9 - k * step;
  return { x: (BAR0 + R0) / 2, y };
}
const TRAY_X = TRAY0 + TRAYW / 2;
function trayXY(mine, k) {
  return { x: TRAY_X, y: mine ? BOTY - 0.16 - k * 0.32 : TOPY + 0.16 + k * 0.32 };
}

const PIPS = { 1: [[1, 1]], 2: [[0, 0], [2, 2]], 3: [[0, 0], [1, 1], [2, 2]], 4: [[0, 0], [2, 0], [0, 2], [2, 2]],
  5: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]], 6: [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]] };
const dieSvg = (n) => `<svg viewBox="0 0 30 30" aria-hidden="true">${(PIPS[n] || []).map(([x, y]) =>
  `<circle cx="${7.5 + x * 7.5}" cy="${7.5 + y * 7.5}" r="2.9"/>`).join("")}</svg>`;

let prev = null;
let sel = null, selKey = "";
let busy = false;
let rollAnim = { n: -1, until: 0 };
let rollTimer = null, spinTimer = null;
let resignArmed = false, resignTimer = null;

startRoom({
  id: "backgammon",
  title: "Backgammon",
  emoji: "⚪",
  minPlayers: 2,
  maxPlayers: 2,
  version: "1.0",
  rules: RULES,
  options: [
    { key: "match", label: "🏆 Match length", help: "First to this many points wins. Gammons count double.", def: "3",
      choices: [{ v: "1", label: "Single game" }, { v: "3", label: "3 points" }, { v: "5", label: "5 points" }, { v: "7", label: "7 points" }] },
    { key: "cube", label: "🎲 Doubling cube", help: "Raise the stakes before you roll (matches only). Crawford rule applies.", def: true },
  ],
  newState,
  botMove,
  botDelay: (st) => (st.phase === "move" ? (st.moves && st.moves.length ? 620 : 1100)
    : st.phase === "double" ? 1600 : st.stuck && st.stuck === st.rollN ? 2200 : 900),
  render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    const playing = s.order.includes(ctx.uid);
    const me = playing ? ctx.uid : s.order[0]; // spectators watch from White's side
    const myC = s.order.indexOf(me), opC = 1 - myC;
    const name = (u) => esc(s.names[u] || "?");
    const who = (c) => (playing && c === myC ? "You" : name(s.order[c]));
    const online = Object.fromEntries(ctx.players.map((p) => [p.uid, p.online || p.bot]));
    const myTurn = playing && !s.finished && s.turn === myC;
    const now = Date.now();
    const rerender = () => this.render(el, ctx);

    // ---------- effects: compare with the previous render ----------
    let slide = null;
    const same = prev && prev.order.join() === s.order.join() && prev.rollN <= s.rollN && prev.stepN <= s.stepN;
    if (same) {
      if (s.rollN > prev.rollN) {
        rollAnim = { n: s.rollN, until: now + ROLL_MS };
        sfx.roll(); buzz(12);
        if (s.opening) setTimeout(() => toast(`${who(s.turn)} ${playing && s.turn === myC ? "go" : "goes"} first!`, "blue"), ROLL_MS);
        if (s.stuck === s.rollN) {
          const mine = playing && s.turn !== myC; // turn already passed
          setTimeout(() => { toast(mine ? "No moves! 😩" : `${who(1 - s.turn)} can't move!`, mine ? "pink" : "blue"); sfx.zero(); buzz([20, 40, 20]); }, ROLL_MS);
        }
      }
      if (s.last && s.stepN > prev.stepN && !s.last.undo) {
        slide = s.last;
        setTimeout(() => {
          if (slide.hit) { sfx.score(); buzz([25, 30, 25]); toast(slide.c === myC && playing ? "Hit! 💥" : playing ? "You got hit! 😵" : "Hit! 💥", slide.c === myC || !playing ? "gold" : "pink"); }
          else if (slide.to === "off") { sfx.score(); buzz(10); }
          else { sfx.card(); buzz(6); }
        }, 120);
      }
      if (s.phase === "double" && prev.phase !== "double") {
        sfx.big(); buzz([20, 30, 20]);
        if (playing && s.turn !== myC) toast(`${who(s.turn)} doubles! ×${s.cube * 2}`, "gold");
      }
      if (prev.phase === "double" && s.phase === "roll") toast(`Cube taken — now ${s.cube}`, "blue");
      if ((s.phase === "gameover" || s.finished) && prev.phase !== "gameover" && !prev.finished && s.result) {
        const r = s.result, iWon = playing && r.c === myC;
        const kind = { gammon: " a gammon", backgammon: " a backgammon", drop: "", single: "", resign: "" }[r.kind] || "";
        setTimeout(() => {
          if (s.finished) {
            if (s.winner === ctx.uid) { toast(`🏆 You win${s.matchLen > 1 ? " the match" : ""}${kind}!`, "gold"); confetti(240); sfx.win(); }
            else if (playing) { toast(`${name(s.winner)} wins`, "pink"); sfx.lose(); }
            else { toast(`🏆 ${name(s.winner)} wins!`, "gold"); confetti(); sfx.win(); }
          } else if (iWon) { toast(`You win${kind}! +${r.pts}`, "gold"); confetti(90); sfx.win(); }
          else if (playing) { toast(`${who(r.c)} wins${kind}`, "pink"); sfx.lose(); }
          else toast(`${who(r.c)} wins${kind} +${r.pts}`, "gold");
        }, 350);
      }
      if (playing && !s.finished && s.turn === myC && s.phase === "roll" && (prev.turn !== myC || prev.phase !== "roll")) {
        setTimeout(() => sfx.turn(), s.stuck === s.rollN ? ROLL_MS + 500 : 300);
      }
    } else {
      rollAnim = { n: -1, until: 0 };
    }
    prev = s;

    const rolling = s.rollN === rollAnim.n && now < rollAnim.until;
    clearTimeout(rollTimer);
    if (rolling) rollTimer = setTimeout(rerender, rollAnim.until - now + 10);

    // ---------- moves & selection ----------
    const key = `${s.stepN}-${s.rollN}-${s.turn}`;
    if (key !== selKey) { selKey = key; sel = null; }
    const legal = s.phase === "move" && !rolling && !s.finished ? legalSteps(s) : [];
    const myLegal = myTurn ? legal : [];
    const srcKey = (f) => String(f);
    const sources = new Set(myLegal.map((m) => srcKey(m.from)));
    if (sources.size === 1) sel = [...sources][0];
    if (sel !== null && !sources.has(sel)) sel = null;
    const targets = sel !== null ? [...new Set(myLegal.filter((m) => srcKey(m.from) === sel).map((m) => String(m.to)))] : [];
    const canFinish = myTurn && s.phase === "move" && !rolling && !legal.length;

    // ---------- board svg ----------
    const view = (i) => relIdx(myC, i); // abs index -> viewer-relative point
    const countAt = (i) => Math.abs(s.pts[i]);
    const colorAt = (i) => (s.pts[i] > 0 ? 0 : s.pts[i] < 0 ? 1 : -1);
    let svg = "";
    // frame + felt
    svg += `<rect class="bg-frame" x="0" y="0" width="${W}" height="${H}" rx="0.35"/>`;
    svg += `<rect class="bg-felt" x="${L0}" y="${TOPY - 0.15}" width="${BAR0 - L0}" height="${BOTY - TOPY + 0.3}"/>`;
    svg += `<rect class="bg-felt" x="${R0}" y="${TOPY - 0.15}" width="${EDGE - R0}" height="${BOTY - TOPY + 0.3}"/>`;
    svg += `<rect class="bg-barstrip" x="${BAR0}" y="0" width="${R0 - BAR0}" height="${H}"/>`;
    svg += `<rect class="bg-tray" x="${TRAY0}" y="${TOPY - 0.15}" width="${TRAYW}" height="${PH + 0.2}" rx="0.15" data-t="off-top"/>`;
    svg += `<rect class="bg-tray ${targets.includes("off") ? "target" : ""}" x="${TRAY0}" y="${BOTY - PH - 0.05}" width="${TRAYW}" height="${PH + 0.2}" rx="0.15" data-t="off"/>`;
    // triangles
    for (let r = 0; r < 24; r++) {
      const { x, top } = colOf(r);
      const by = top ? TOPY : BOTY, ty = top ? TOPY + PH : BOTY - PH;
      const abs = myC === 0 ? r : 23 - r;
      const cls = ["tri", r % 2 ? "t1" : "t2"];
      if (s.moves.length && s.moves.some((m) => m.to === abs) && !myTurn) cls.push("recent");
      svg += `<polygon class="${cls.join(" ")}" points="${x - 0.48},${by} ${x + 0.48},${by} ${x},${ty}"/>`;
      svg += `<text class="pnum" x="${x}" y="${top ? TOPY - 0.12 : BOTY + 0.33}">${r + 1}</text>`;
    }
    // checkers
    const ck = (x, y, c, extra = "", attrs = "") => `<circle class="ck ${c === 0 ? "w" : "b"} ${extra}" cx="${x}" cy="${y}" r="${CR}" ${attrs}/>`;
    const slideAttrs = (from, to) => `style="--dx:${(from.x - to.x).toFixed(3)};--dy:${(from.y - to.y).toFixed(3)}"`;
    const fromPos = (lst) => {
      if (lst.from === "bar") return barXY(lst.c === myC, s.bar[lst.c], s.bar[lst.c] + 1);
      const r = view(lst.from), n = countAt(lst.from) + 1;
      return stackXY(r, countAt(lst.from), n);
    };
    let ckHtml = "", labels = "";
    for (let i = 0; i < 24; i++) {
      const n = countAt(i);
      if (!n) continue;
      const c = colorAt(i), r = view(i);
      const isSrc = sources.has(String(i));
      for (let k = 0; k < n; k++) {
        const p = stackXY(r, k, n);
        const cls = [];
        const topOne = k === n - 1;
        if (topOne && isSrc) cls.push(sel === String(i) ? "sel" : "src");
        let attrs = "";
        if (topOne && slide && slide.to === i) { attrs = slideAttrs(fromPos(slide), p); cls.push("slide"); }
        ckHtml += ck(p.x, p.y, c, cls.join(" "), attrs);
      }
      if (n > 6) {
        const p = stackXY(r, n - 1, n);
        labels += `<text class="cnt ${c === 0 ? "w" : "b"}" x="${p.x}" y="${p.y + 0.13}">${n}</text>`;
      }
    }
    for (const c of [0, 1]) {
      const n = s.bar[c], mine = c === myC;
      for (let k = 0; k < n; k++) {
        const p = barXY(mine, k, n);
        const cls = [];
        if (k === n - 1 && mine && sources.has("bar")) cls.push(sel === "bar" ? "sel" : "src");
        let attrs = "";
        if (k === n - 1 && slide && slide.hit && slide.c !== c) {
          const r = view(slide.to);
          attrs = slideAttrs(stackXY(r, 0, 1), p); cls.push("slide", "hitslide");
        }
        ckHtml += ck(p.x, p.y, c, cls.join(" "), attrs);
      }
      if (n > 1) { const p = barXY(mine, n - 1, n); labels += `<text class="cnt ${c === 0 ? "w" : "b"}" x="${p.x}" y="${p.y + 0.13}">${n}</text>`; }
      // borne-off slabs
      for (let k = 0; k < s.off[c]; k++) {
        const p = trayXY(mine, k);
        const isNew = slide && slide.to === "off" && slide.c === c && k === s.off[c] - 1;
        const attrs = isNew ? slideAttrs(fromPos(slide), p) : "";
        ckHtml += `<rect class="slab ${c === 0 ? "w" : "b"} ${isNew ? "slide" : ""}" x="${p.x - 0.45}" y="${p.y - 0.13}" width="0.9" height="0.26" rx="0.08" ${attrs}/>`;
      }
    }
    // ghosts on legal landing spots
    let ghosts = "";
    for (const t of targets) {
      if (t === "off") continue;
      const i = +t, r = view(i);
      const n = colorAt(i) === myC ? countAt(i) : 0;
      const p = stackXY(r, n, n + 1);
      const hitting = colorAt(i) === opC;
      ghosts += ck(p.x, p.y, myC, `ghost ${hitting ? "hitme" : ""}`);
    }
    // doubling cube
    const cubeVal = s.cube === 1 ? 64 : s.cube;
    const cubeY = s.cubeOwner === -1 ? H / 2 : s.cubeOwner === myC ? BOTY - PH - 0.75 : TOPY + PH + 0.75;
    const cubeHtml = s.useCube ? `<g class="cube ${s.phase === "double" ? "offer" : ""} ${s.crawford ? "dead" : ""}" transform="translate(${TRAY_X},${cubeY})">
      <rect x="-0.5" y="-0.5" width="1" height="1" rx="0.16"/><text y="0.15">${s.crawford ? "C" : cubeVal}</text></g>` : "";
    // on-board dice (opponent's roll shows on the left half, yours on the right)
    let boardDice = "";
    const showDice = s.rolled.length && (s.phase === "move" || rolling || (s.stuck === s.rollN && s.phase === "roll"));
    if (showDice) {
      const roller = s.phase === "move" ? s.turn : rolling ? (s.stuck === s.rollN ? 1 - s.turn : s.turn) : 1 - s.turn;
      const cx = roller === myC ? (R0 + EDGE) / 2 : (L0 + BAR0) / 2;
      const vals = s.opening && s.phase === "move" && !s.moves.length ? s.opening : s.rolled;
      const used = s.rolled[0] === s.rolled[1] ? 4 - s.dice.length : null;
      vals.forEach((v, k) => {
        const x = cx + (k - 0.5) * 1.45, y = H / 2;
        const remaining = s.rolled[0] === s.rolled[1] ? 1 : s.dice.includes(v) ? 1 : 0;
        const spent = s.phase === "move" && !rolling && !remaining;
        const col = s.opening && s.phase === "move" && !s.moves.length ? (k === 0 ? 0 : 1) : roller;
        boardDice += `<g class="bdie ${col === 0 ? "w" : "b"} ${rolling ? "tumble" : "land"} ${spent ? "spent" : ""} ${s.stuck === s.rollN && !rolling ? "stuck" : ""}" transform="translate(${x},${y})" data-v="${v}">
          <rect x="-0.55" y="-0.55" width="1.1" height="1.1" rx="0.2"/>${(PIPS[v] || []).map(([a, b]) =>
          `<circle cx="${(a - 1) * 0.3}" cy="${(b - 1) * 0.3}" r="0.11"/>`).join("")}</g>`;
      });
      if (used !== null && s.phase === "move" && !rolling) {
        boardDice += `<text class="dleft" x="${cx}" y="${H / 2 + 1.05}">${"●".repeat(s.dice.length)}${"○".repeat(used)}</text>`;
      }
    }
    // click zones (one per point, the bar and the tray)
    let zones = "";
    for (let r = 0; r < 24; r++) {
      const { x, top } = colOf(r);
      const abs = myC === 0 ? r : 23 - r;
      const isT = targets.includes(String(abs));
      zones += `<rect class="zone ${isT ? "tz" : ""}" x="${x - 0.5}" y="${top ? 0 : H / 2}" width="1" height="${H / 2}" data-i="${abs}"/>`;
    }
    zones += `<rect class="zone" x="${BAR0}" y="${H / 2}" width="${R0 - BAR0}" height="${H / 2}" data-i="bar"/>`;
    zones += `<rect class="zone" x="${TRAY0}" y="${H / 2}" width="${TRAYW}" height="${H / 2}" data-i="off"/>`;

    // ---------- player bars ----------
    const pip = (c) => pipCount(s, c);
    const bar = (c) => {
      const u = s.order[c];
      const turn = !s.finished && s.phase !== "gameover" && (s.phase === "double" ? 1 - s.turn === c : s.turn === c);
      const thinking = turn && !(playing && c === myC);
      const doing = !turn ? "" : s.phase === "double" ? "deciding…" : rolling ? "rolling…" : s.phase === "roll" ? "to roll" : "moving…";
      return `<div class="bg-bar ${turn ? "turn" : ""} ${online[u] === false ? "offline" : ""} ${s.finished && s.winner === u ? "won" : ""} ${s.finished && s.winner !== u ? "lost" : ""}">
        <span class="bg-av ${c ? "b" : "w"}"></span>
        <div class="bg-who"><b>${who(c)}</b><small>${c ? "Black" : "White"} · ${pip(c)} pips${doing ? ` · ${thinking ? "🤔 " : ""}${doing}` : ""}</small></div>
        ${s.matchLen > 1 ? `<div class="bg-score"><b>${s.score[c]}</b><small>/${s.matchLen}</small></div>` : ""}
      </div>`;
    };

    // ---------- status ----------
    const kindTxt = (r) => ({ gammon: "a gammon 💥", backgammon: "a BACKGAMMON 💥💥", drop: "— cube passed", single: "", resign: "— resigned" }[r.kind] ?? "");
    let status, sub = "";
    if (s.finished) {
      const what = s.matchLen > 1 ? " the match" : "";
      status = s.winner === ctx.uid ? `🏆 You win${what}!` : playing ? (s.how === "resign" ? "🏳️ You resigned" : `${name(s.winner)} wins${what}`) : `🏆 ${name(s.winner)} wins${what}!`;
      if (s.result && s.result.kind !== "resign") {
        sub = s.matchLen > 1 ? `Last game: ${who(s.result.c)} won ${kindTxt(s.result)} · final ${s.score[myC]}–${s.score[opC]}`
          : s.result.kind === "single" ? "" : `${s.result.c === myC && playing ? "You" : who(s.result.c)} won ${kindTxt(s.result)}`;
      }
    } else if (s.phase === "gameover") {
      const r = s.result;
      status = `${r.c === myC && playing ? "🎉 You win" : `${who(r.c)} wins`} ${kindTxt(r)} · +${r.pts}`;
      sub = `Score ${s.score[myC]}–${s.score[opC]} · first to ${s.matchLen}${s.crawford ? " · next game is Crawford (no cube)" : ""}`;
    } else if (rolling) {
      status = `🎲 ${s.opening ? "Opening roll…" : `${who(s.stuck === s.rollN ? 1 - s.turn : s.turn)} ${playing && (s.stuck === s.rollN ? 1 - s.turn : s.turn) === myC ? "are" : "is"} rolling…`}`;
    } else if (s.phase === "double") {
      if (playing && s.turn !== myC) status = `${who(s.turn)} doubles to ${s.cube * 2}. Take or pass?`;
      else status = `${playing ? "You offered" : `${who(s.turn)} offered`} the cube at ${s.cube * 2}…`;
      sub = playing && s.turn !== myC ? `Pass = lose ${s.cube} now. Take = play on for ${s.cube * 2}.` : "";
    } else if (s.phase === "roll") {
      status = myTurn ? "🎲 Your turn — roll!" : `Waiting for ${name(s.order[s.turn])}…`;
    } else if (myTurn) {
      if (canFinish) status = s.moves.length ? "✅ Tap Done to end your turn" : "No legal moves — tap Done";
      else if (sel === "bar" && s.bar[myC]) status = "Enter from the bar — tap a ghost";
      else if (sel !== null) status = targets.includes("off") ? (targets.length > 1 ? "Tap a ghost, or the tray to bear off" : "Tap the glowing tray to bear off") : "Tap a ghost to move there";
      else status = s.bar[myC] ? "You're on the bar — enter first!" : `Move ${s.dice.join(" · ")}`;
    } else status = `${name(s.order[s.turn])} is moving…`;
    if (!sub && s.log && !s.finished && s.phase !== "gameover") sub = `${who(s.log.c)} ${esc(s.log.text)}`;
    if (!sub && s.crawford && !s.finished) sub = "Crawford game — no doubling";

    // ---------- buttons ----------
    const btn = [];
    if (myTurn && s.phase === "roll" && !rolling) {
      if (canDouble(s)) btn.push(`<button class="ghost bg-dbl" id="dbl">×2 Double</button>`);
      btn.push(`<button class="primary bg-rollbtn" id="roll">🎲 Roll</button>`);
    }
    if (myTurn && s.phase === "move" && !rolling) {
      btn.push(`<button class="ghost" id="undo" ${s.moves.length ? "" : "disabled"}>↶ Undo</button>`);
      btn.push(`<button class="primary ${canFinish ? "bg-pulse" : ""}" id="done" ${canFinish ? "" : "disabled"}>Done ✓</button>`);
    }
    if (playing && s.phase === "double" && s.turn !== myC && !s.finished) {
      btn.push(`<button class="ghost" id="drop">Pass (−${s.cube})</button><button class="primary" id="take">Take ×${s.cube * 2}</button>`);
    }
    if (playing && s.phase === "gameover") btn.push(`<button class="primary" id="next">Next game ▶</button>`);
    if (s.finished && !ctx.spectator) btn.push(`<button id="again" class="primary">Play again</button><button id="lobby">Lobby</button>`);
    const resignBtn = playing && !s.finished ? `<button class="ghost small bg-resign ${resignArmed ? "armed" : ""}" id="resign">${resignArmed ? "Tap again to resign" : "🏳️"}</button>` : "";

    el.innerHTML = `
      <div class="screen bgm">
        ${bar(opC)}
        <div class="bg-wrap">
          <svg class="bg-board ${myTurn && s.phase === "move" && !rolling ? "live" : ""}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
            ${svg}${ckHtml}${labels}${ghosts}${cubeHtml}${boardDice}${zones}
          </svg>
        </div>
        ${bar(myC)}
        <div class="statusbar">${status}<span class="sub">${sub}</span></div>
        <div class="dk-actions bg-actions">${resignBtn}<div class="mid">${btn.join("")}</div></div>
      </div>`;

    // ---------- rolling dice: flicker faces ----------
    clearInterval(spinTimer);
    if (rolling) {
      const dice = el.querySelectorAll(".bdie.tumble");
      spinTimer = setInterval(() => {
        dice.forEach((g) => {
          const v = 1 + Math.floor(Math.random() * 6);
          g.querySelectorAll("circle").forEach((c) => c.remove());
          g.insertAdjacentHTML("beforeend", PIPS[v].map(([a, b]) => `<circle cx="${(a - 1) * 0.3}" cy="${(b - 1) * 0.3}" r="0.11"/>`).join(""));
        });
        if (Date.now() >= rollAnim.until) clearInterval(spinTimer);
      }, 80);
    }

    // ---------- events ----------
    const act = async (fn) => {
      if (busy) return; busy = true;
      try { await ctx.act(fn); } catch (e) { console.error(e); } finally { busy = false; }
    };
    const on = (id, fn) => el.querySelector(id)?.addEventListener("click", fn);
    on("#roll", () => act((st) => roll(st, me)));
    on("#dbl", () => act((st) => double(st, me)));
    on("#undo", () => { sel = null; act((st) => undo(st, me)); });
    on("#done", () => act((st) => done(st, me)));
    on("#take", () => act((st) => take(st, me)));
    on("#drop", () => act((st) => drop(st, me)));
    on("#next", () => act((st) => nextGame(st, me)));
    on("#again", () => ctx.restart(s.order.map((uid) => ({ uid, name: s.names[uid] }))));
    on("#lobby", () => ctx.backToLobby());
    on("#resign", () => {
      if (!resignArmed) {
        resignArmed = true; rerender();
        clearTimeout(resignTimer);
        resignTimer = setTimeout(() => { resignArmed = false; rerender(); }, 2500);
        return;
      }
      resignArmed = false; clearTimeout(resignTimer);
      act((st) => resign(st, me));
    });
    el.querySelector(".bg-board").addEventListener("pointerdown", (e) => {
      const z = e.target.closest("[data-i]");
      if (!z || e.button !== 0) return;
      e.preventDefault();
      const t = z.dataset.i;
      if (!myTurn) return;
      if (s.phase === "roll") { if (!rolling) nudge("Roll first! 🎲"); return; }
      if (s.phase !== "move" || rolling) return;
      if (sel !== null && targets.includes(t)) {
        const from = sel === "bar" ? "bar" : +sel, to = t === "off" ? "off" : +t;
        sel = null;
        act((st) => move(st, me, from, to));
        return;
      }
      if (sources.has(t)) {
        sel = sel === t && sources.size > 1 ? null : t;
        sfx.tap(); buzz(6);
        rerender();
        return;
      }
      if (canFinish) { nudge("No more moves — tap Done ✓"); return; }
      if (s.bar[myC]) { nudge("Enter your checker from the bar first"); return; }
      if (t !== "off" && colorAt(+t) === myC) { nudge("That checker can't move with these dice"); return; }
      if (sel !== null) { sel = null; rerender(); }
    });

    function nudge(msg) {
      const st = el.querySelector(".statusbar");
      if (!st) return;
      st.classList.remove("nudge"); void st.offsetWidth; st.classList.add("nudge");
      st.querySelector(".sub").innerHTML = msg;
      sfx.zero(); buzz(10);
    }
  },
});
