import { startRoom, esc } from "../shared/room.js";
import { sfx, toast, confetti, buzz } from "../shared/fx.js";
import {
  newState, normalize, botMove, botDelay, attack, defend, transfer, takeCards, pass,
  canAttack, canTransfer, beats, suitOf, rv, SUIT_SYM, isActive, roomToAttack,
} from "./logic.js";
import { narrate, ANNOUNCER } from "./announcer.js";
import { db, ref, set } from "../shared/firebase.js";

const RULES = `<h2>🃏 How to play Durak</h2>
<p class="muted">Get rid of all your cards. The last player holding cards is the <b>durak</b> (the fool)!</p>
<ul>
  <li>Usually 36 cards (6 to Ace) — the lobby can switch to a full 52-card deck or remove some mystery cards. The card under the deck shows the <b>trump suit</b> — trumps beat every other suit.</li>
  <li><b>Attacking ⚔️:</b> tap a glowing card to play it. After the first card, anyone except the defender can <b>throw in</b> cards matching a rank already on the table (max 6, and never more than the defender can answer).</li>
  <li><b>Defending 🛡️:</b> tap one of your cards, then tap the glowing table card it beats — a higher card of the same suit, or any trump.</li>
  <li>Can't (or don't want to) beat it? Press <b>Take cards</b>. You pick up everything and skip your turn to attack.</li>
  <li>When everything's beaten, every attacker presses <b>Done</b> (or lets the timer run out) — even if they have nothing to add, so nobody can tell who's holding what. 😏</li>
  <li><b>Transfer mode:</b> before beating anything, the defender can play a card of the <i>same rank</i> to pass the whole attack to the next player.</li>
  <li>Everyone refills to 6 cards after each round while the deck lasts.</li>
</ul>`;

// Timing (ms) — the "tempo" of the table.
const T_FLY = 520;        // a card flying onto the table
const T_HOLD = 1050;      // finished round stays visible
const T_SWEEP = 560;      // cards sweep off
const T_DEAL0 = T_HOLD + T_SWEEP + 120;  // dealing starts
const T_DEAL = 150;       // between dealt cards
const DONE_SECS = 6;      // auto-pass countdown in throw-in windows

let selected = null;
let busy = false;
let prev = null;
let seenEv = null;        // highest event number already handled
const incoming = {};      // my card -> time it may be shown (it's still "flying" from the deck)
let vic = { cur: null, until: 0, queue: [] };
let vicTimer = null;
let doneKey = "", doneAt = 0, doneTimer = null, proxyTimer = null;
const SORT_KEY = "sgr:durak:sort";
let sortMode = localStorage.getItem(SORT_KEY) === "rank" ? "rank" : "suit";
const EMOTES = ["😂", "😎", "🔥", "😱", "👏", "😭", "🙏", "😤", "🤡", "🫡"];
let emoteSeen = null;       // uid -> last emote time we've shown
let pickerOpen = false;
let lastEmoteAt = 0;

const red = (c) => suitOf(c) === "H" || suitOf(c) === "D";
const face = (c) => `<span class="rank">${c[0] === "T" ? "10" : c[0]}</span><span class="suit">${SUIT_SYM[suitOf(c)]}</span>`;
const cardHtml = (c, cls = "", attrs = "") =>
  `<button class="pc ${red(c) ? "red" : ""} ${cls}" ${attrs}><span class="idx">${face(c)}</span><span class="pip">${SUIT_SYM[suitOf(c)]}</span></button>`;
const SUIT_ORDER = (c) => "SHCD".indexOf(suitOf(c));
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const center = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

startRoom({
  id: "durak",
  title: "Durak",
  version: "2.1",
  emoji: "🃏",
  minPlayers: 2,
  maxPlayers: 6,
  rules: RULES,
  options: [
    { key: "announcer", label: "🎙️ Announcer", def: true,
      help: "Big Vic calls the plays — with jokes, trash talk and the occasional pop-up." },
    { key: "transfer", label: "Transfer (Perevodnoy)",
      help: "Defender can pass the attack on by playing a card of the same rank before beating anything." },
    { key: "deck", label: "Deck", def: "36", help: "Classic Durak uses 6 through Ace.",
      choices: [{ v: "36", label: "Standard · 36 cards (6–A)" }, { v: "52", label: "Full · 52 cards (2–A)" }] },
    { key: "remove", label: "Remove random cards", def: "0", help: "Mystery cards nobody gets — makes card counting harder.",
      choices: [0, 2, 4, 6, 8, 10, 12].map((v) => ({ v: String(v), label: v ? `Remove ${v}` : "None" })) },
  ],
  newState,
  botMove,
  botDelay,
  render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    const me = ctx.uid;
    const T = s.trump;
    const playing = s.order.includes(me);
    const name = (u) => esc(s.names[u] || "?");
    const online = Object.fromEntries(ctx.players.map((p) => [p.uid, p.online || p.bot]));
    const humans = ctx.players.filter((p) => !p.bot && p.online);
    const runner = humans.find((p) => p.uid === (ctx.lobby.meta || {}).host) || humans[0];
    const amRunner = !!runner && runner.uid === me;
    const sameGame = prev && prev.order.join() === s.order.join() && prev.seed === s.seed;

    // ---------- emote reactions ----------
    const sendEmote = (uid, e) => {
      const t = Date.now();
      if (uid === me) { emoteSeen = emoteSeen || {}; emoteSeen[uid] = t; floatEmote(el, uid, e, me); }
      set(ref(db, `lobbies/durak/${ctx.lobbyId}/emotes/${uid}`), { e, t }).catch((err) => { console.error(err); toast("Reaction didn't send", "pink"); });
    };
    const em = ctx.lobby.emotes || {};
    if (emoteSeen === null) emoteSeen = Object.fromEntries(Object.entries(em).map(([u, v]) => [u, v && v.t]));
    const arrivals = [];
    for (const [u, v] of Object.entries(em)) if (v && v.t !== emoteSeen[u]) { emoteSeen[u] = v.t; arrivals.push([u, v.e]); }

    // ---------- what changed since last time ----------
    const newEvents = seenEv === null || !sameGame ? [] : s.events.filter((e) => e.n > seenEv);
    if (seenEv === null || !sameGame) {
      // fresh load: only narrate the opening line of a brand-new game
      const last = s.events[s.events.length - 1];
      if (last && last.t === "start") newEvents.push(last);
    }
    seenEv = s.events.length ? s.events[s.events.length - 1].n : 0;
    const boutEnded = sameGame && s.lastBout && (!prev.lastBout || prev.lastBout.n !== s.lastBout.n);
    const oldTableRect = boutEnded ? el.querySelector(".table-cards")?.getBoundingClientRect() : null;
    const owner = {}; // card -> who played it (for fly-in origin)
    for (const e of newEvents) if (e.c) owner[e.c] = e.u;
    const freshCards = [];
    if (sameGame) {
      const seen = new Set(prev.table.flatMap((p) => [p.a, p.d]));
      s.table.forEach((p) => { if (!seen.has(p.a)) freshCards.push(p.a); if (p.d && !seen.has(p.d)) freshCards.push(p.d); });
    }
    // My new cards are "in flight" until the deal animation reaches me.
    if (boutEnded && playing && !calm()) {
      const before = new Set(prev.hands[me]);
      const got = s.hands[me].filter((c) => !before.has(c));
      const lb = s.lastBout;
      const tookMine = lb.took && lb.defender === me ? new Set(lb.pairs.flatMap((p) => [p.a, p.d]).filter(Boolean)) : new Set();
      let k = 0, deckIdx = 0;
      for (const u of lb.order) { if (u === me) break; deckIdx += lb.draws[u]; }
      for (const c of got) {
        incoming[c] = Date.now() + (tookMine.has(c) ? T_HOLD + T_SWEEP : T_DEAL0 + (deckIdx + k++) * T_DEAL + 420);
      }
    }

    // Hand order: "suit" = grouped by suit, trumps on the right (default);
    // "rank" = trumps on the left, then everything else grouped by rank.
    const bySuit = (a, b) => (suitOf(a) === T) - (suitOf(b) === T) || SUIT_ORDER(a) - SUIT_ORDER(b) || rv(a) - rv(b);
    const byRank = (a, b) => (suitOf(b) === T) - (suitOf(a) === T) || rv(a) - rv(b) || SUIT_ORDER(a) - SUIT_ORDER(b);
    const hand = playing ? [...s.hands[me]].sort(sortMode === "rank" ? byRank : bySuit) : [];
    if (selected && !hand.includes(selected)) selected = null;
    const open = s.table.map((p, i) => [p, i]).filter(([p]) => !p.d);
    const amDef = me === s.defender && !s.finished;
    const amAtt = playing && !amDef && isActive(s, me) && !s.finished;

    // ---------- sounds & toasts for my own situation ----------
    if (sameGame) {
      const myMove = (x) => !x.finished && (x.defender === me ? x.table.some((p) => !p.d) && !x.taking : x.attacker === me && !x.table.length);
      if (myMove(s) && !myMove(prev)) setTimeout(() => { sfx.turn(); buzz([20, 40, 20]); }, boutEnded ? T_DEAL0 : 0);
      if (playing && !isActive(s, me) && isActive(prev, me) && !s.finished) setTimeout(() => { toast("You're safe! 🎉", "gold"); confetti(); sfx.win(); }, T_HOLD);
      if (s.finished && !prev.finished) {
        setTimeout(() => {
          if (s.loser === me) { toast("You're the Durak 🤡", "pink"); sfx.lose(); }
          else if (s.loser) { toast(`${name(s.loser)} is the Durak! 🤡`, "gold"); confetti(220); sfx.win(); }
          else { toast("It's a draw! 🤝", "gold"); sfx.score(); }
        }, T_HOLD + T_SWEEP);
      }
    }
    prev = s;

    const act = async (fn) => {
      if (busy) return; busy = true;
      try { await ctx.act(fn); } catch (e) { console.error(e); } finally { busy = false; }
    };
    const rerender = () => this.render(el, ctx);

    // ---------- throw-in window: everyone must pass (bluff-proof), with an auto-pass timer ----------
    const window_ = s.table.length && (s.taking || !open.length) && !s.finished && roomToAttack(s);
    const wkey = window_ ? `${s.bout}|${s.table.map((p) => p.a + (p.d || "")).join()}|${s.taking}` : "";
    if (wkey !== doneKey) { doneKey = wkey; doneAt = Date.now() + DONE_SECS * 1000; }
    clearTimeout(doneTimer); clearTimeout(proxyTimer);
    const iMustPass = window_ && amAtt && !s.passed[me] && s.hands[me].length > 0;
    const autoPass = () => { if (busy) { doneTimer = setTimeout(autoPass, 250); return; } act((st) => pass(st, me)); };
    if (iMustPass) doneTimer = setTimeout(autoPass, Math.max(0, doneAt - Date.now()));
    // Someone dropped offline mid-window? The bot-runner passes for them a little later, so the game never stalls.
    if (window_ && amRunner) {
      const stuck = s.order.filter((u) => u !== s.defender && isActive(s, u) && !s.passed[u] && online[u] === false && s.hands[u].length);
      if (stuck.length) proxyTimer = setTimeout(() => stuck.forEach((u) => act((st) => pass(st, u))), Math.max(0, doneAt - Date.now()) + 2500);
    }

    // ---------- status ----------
    let status;
    if (s.finished) {
      status = s.loser ? (s.loser === me ? "🤡 You're the durak!" : `🤡 ${name(s.loser)} is the durak!`) : "🤝 Draw — everyone went out!";
    } else if (!playing) status = "👀 You're watching";
    else if (!isActive(s, me)) status = "🎉 You're out — safe!";
    else if (amDef) {
      if (s.taking) status = "You're taking… attackers may throw in more";
      else if (open.length) status = selected ? "👇 Now tap a glowing card to beat it" : `🛡️ Defend! Tap a card${open.length > 1 ? ` (${open.length} to beat)` : ""}`;
      else status = "All beaten! Waiting on the attackers…";
    } else if (!s.table.length) {
      status = me === s.attacker ? "⚔️ Your attack — tap a card" : `${name(s.attacker)} is attacking…`;
    } else if (s.passed[me]) status = "You're done · waiting on the others…";
    else if (window_) status = s.taking ? `${name(s.defender)} is taking — throw in more, or Done` : "Throw in a matching rank — or Done";
    else status = `${name(s.defender)} is defending…`;

    // ---------- opponents ----------
    const i0 = s.order.indexOf(me);
    const others = i0 >= 0 ? [...s.order.slice(i0 + 1), ...s.order.slice(0, i0)] : s.order;
    const opp = others.map((u) => {
      const n = s.hands[u].length;
      const role = s.finished ? (s.loser === u ? "🤡" : "") : u === s.defender ? "🛡️" : u === s.attacker ? "⚔️" : "";
      return `<div class="opp ${online[u] === false ? "offline" : ""} ${isActive(s, u) ? "" : "safe"} ${u === s.defender && !s.finished ? "def" : ""} ${u === s.attacker && !s.finished ? "att" : ""}" data-u="${esc(u)}">
        <span class="role">${role}</span>
        <div class="backs">${Array.from({ length: Math.min(n, 7) }, () => "<i></i>").join("")}</div>
        <div class="oname">${name(u)}</div>
        <div class="ocount">${isActive(s, u) ? `${n} card${n === 1 ? "" : "s"}${s.passed[u] ? " · ✓" : ""}` : "safe ✓"}</div>
      </div>`;
    }).join("");

    // ---------- table ----------
    const targets = amDef && selected && !s.taking ? new Set(open.filter(([p]) => beats(selected, p.a, T)).map(([, i]) => i)) : new Set();
    const table = s.table.map((p, i) => `
      <div class="pair">
        ${cardHtml(p.a, targets.has(i) ? "target" : "", `data-t="${i}" data-c="${p.a}" ${targets.has(i) ? "" : "disabled"}`)}
        ${p.d ? cardHtml(p.d, "over", `data-c="${p.d}" disabled`) : ""}
      </div>`).join("");

    // ---------- hand ----------
    const playable = (c) => amAtt ? canAttack(s, me, c)
      : amDef && !s.taking && (open.some(([p]) => beats(c, p.a, T)) || canTransfer(s, me, c));
    const now = Date.now();
    const mine = hand.map((c) => cardHtml(c,
      `${selected === c ? "sel" : playable(c) ? "ok" : (amAtt || amDef) && !s.taking ? "dim" : ""} ${suitOf(c) === T ? "trump" : ""} ${incoming[c] > now ? "incoming" : ""}`,
      `data-c="${c}"`)).join("");

    const buttons = [];
    if (amDef && !s.taking && open.length) buttons.push(`<button id="take">😬 Take cards</button>`);
    if (amDef && selected && canTransfer(s, me, selected)) buttons.push(`<button id="xfer" class="primary">↪️ Transfer</button>`);
    if (iMustPass) {
      const left = Math.max(0, doneAt - now);
      buttons.push(`<button id="done" class="primary donebtn">✓ Done<span class="timer" style="animation-duration:${left}ms;animation-delay:${-(DONE_SECS * 1000 - left)}ms"></span></button>`);
    }
    if (s.finished && !ctx.spectator) buttons.push(`<button id="again" class="primary">Play again</button><button id="lobby">Lobby</button>`);

    const tsym = `<b class="${T === "H" || T === "D" ? "redtxt" : ""}">${SUIT_SYM[T]}</b>`;
    const deckInfo = [s.full ? "52 deck" : "", s.removed ? `${s.removed} hidden` : ""].filter(Boolean).join(" · ");
    const v = s.announcer && vic.cur && vic.until > now ? vic.cur : null;
    el.innerHTML = `
      <div class="screen dk">
        <div class="opps">${opp}</div>
        <div class="felt">
          <div class="vic ${v ? "on" : ""}"><span class="mic">${ANNOUNCER.emoji}</span><span class="vt">${v ? v.text : ""}</span></div>
          <div class="pile">
            ${s.deck.length
              ? `<div class="deck"><span class="trumpcard ${red(s.trumpCard) ? "red" : ""}">${face(s.trumpCard)}</span><div class="cardback back">${s.deck.length}</div></div>`
              : `<div class="deck empty"><span class="big-suit ${T === "H" || T === "D" ? "red" : ""}">${SUIT_SYM[T]}</span></div>`}
            <div class="info">Trump ${tsym}${s.discard ? `<br>${s.discard} out` : ""}${deckInfo ? `<br><span class="deckinfo">${deckInfo}</span>` : ""}</div>
          </div>
          <div class="table-cards">${table || `<div class="empty-msg">${s.finished ? "" : "Table is clear"}</div>`}</div>
        </div>
        <div class="statusbar">${status}<span class="sub">${s.log ? `${name(s.log.uid)} ${esc(s.log.text)}` : "&nbsp;"}</span></div>
        <div class="dk-actions">
          ${playing ? `<button class="tool" id="sort" title="Change how your hand is sorted">${sortMode === "rank" ? "⇅ Rank" : "⇅ Suit"}</button>` : `<span class="tool-sp"></span>`}
          <div class="mid">${buttons.join("")}</div>
          ${playing ? `<button class="tool" id="emo" title="Send a reaction">😀</button>` : `<span class="tool-sp"></span>`}
        </div>
        ${playing ? `<div class="dk-emotes" ${pickerOpen ? "" : "hidden"}>${EMOTES.map((e) => `<button data-emote="${e}">${e}</button>`).join("")}</div>` : ""}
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

    // ---------- motion ----------
    if (!calm()) {
      // Cards fly in from whoever played them.
      freshCards.forEach((c, k) => {
        const node = el.querySelector(`.table-cards [data-c="${c}"]`);
        const from = originRect(el, owner[c], me);
        if (node && from) flyIn(node, from, k * 90);
      });
      if (freshCards.length) setTimeout(() => { sfx.card(); buzz(8); }, T_FLY * 0.7);
      // A finished round lingers, then sweeps away; then the deck deals.
      if (boutEnded && oldTableRect && oldTableRect.width) resolveRound(el, s, oldTableRect, name, me);
      if (boutEnded) dealFromDeck(el, s, me);
    } else if (boutEnded) {
      toast(s.lastBout.took ? `${name(s.lastBout.defender)} takes` : "Beaten!", s.lastBout.took ? "pink" : "blue");
    }
    // Reveal my dealt cards when they "land".
    for (const [c, at] of Object.entries(incoming)) {
      if (at <= now) { delete incoming[c]; continue; }
      setTimeout(() => {
        const n = el.querySelector(`.hand [data-c="${c}"]`);
        if (n) { n.classList.remove("incoming"); n.animate?.([{ transform: "translateY(-30px) rotateY(90deg)" }, { transform: "none" }], { duration: 260, easing: "ease-out" }); }
        delete incoming[c];
      }, at - now);
    }

    // ---------- announcer ----------
    if (s.announcer) {
      for (const e of newEvents) {
        const line = narrate(e, s, name);
        if (!line) continue;
        const wait = (e.t === "beaten" || e.t === "took") ? 350 : (e.t === "out" || e.t === "finish" || e.t === "deckempty") ? T_HOLD : 0;
        vic.queue.push({ ...line, at: Date.now() + wait, big: ["took", "tookBig", "out", "finishLoser", "finishDraw", "deckempty", "transfer"].includes(line.kind) });
      }
      pumpVic(el);
    }

    // ---------- reactions: show new ones; bots react to big moments ----------
    arrivals.forEach(([u, e], k) => setTimeout(() => floatEmote(el, u, e, me), k * 120));
    if (amRunner) {
      const bots = new Set(ctx.players.filter((p) => p.bot).map((p) => p.uid));
      for (const e of newEvents) {
        if (!bots.has(e.u)) continue;
        const r = e.t === "took" && e.k >= 5 ? "😭" : e.t === "out" ? "😎" : e.t === "finish" ? "😤"
          : e.t === "transfer" ? "😂" : e.t === "beat" && Math.random() < 0.12 ? "😎" : null;
        if (r) setTimeout(() => sendEmote(e.u, r), 900 + Math.random() * 700);
      }
    }

    // ---------- input ----------
    el.querySelector("#sort")?.addEventListener("click", () => {
      sortMode = sortMode === "rank" ? "suit" : "rank";
      localStorage.setItem(SORT_KEY, sortMode); sfx.tap(); rerender();
    });
    const picker = el.querySelector(".dk-emotes");
    const setPicker = (o) => { pickerOpen = o; if (picker) picker.hidden = !o; };
    el.querySelector("#emo")?.addEventListener("click", (e) => { e.stopPropagation(); setPicker(!pickerOpen); sfx.tap(); });
    el.querySelector(".screen")?.addEventListener("click", (e) => { if (pickerOpen && !e.target.closest(".dk-emotes, #emo")) setPicker(false); });
    picker?.querySelectorAll("[data-emote]").forEach((b) => b.addEventListener("click", (e) => {
      e.stopPropagation(); setPicker(false);
      if (Date.now() - lastEmoteAt < 1000) return;
      lastEmoteAt = Date.now();
      sendEmote(me, b.dataset.emote);
    }));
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

// ================= motion helpers (body-level, so they survive re-renders) =================
function originRect(el, u, me) {
  if (!u) return null;
  if (u === me) return el.querySelector(".hand")?.getBoundingClientRect();
  return el.querySelector(`.opp[data-u="${CSS.escape(u)}"]`)?.getBoundingClientRect();
}

function flyIn(node, fromRect, delay) {
  const to = node.getBoundingClientRect();
  const a = center(fromRect), b = center(to);
  const spin = (Math.random() - 0.5) * 50;
  node.animate([
    { transform: `translate(${a.x - b.x}px, ${a.y - b.y}px) rotate(${spin}deg) scale(.55)`, opacity: 0.2 },
    { transform: `translate(${(a.x - b.x) * 0.15}px, ${(a.y - b.y) * 0.15 - 14}px) rotate(${spin * 0.2}deg) scale(1.08)`, opacity: 1, offset: 0.75 },
    { transform: getComputedStyle(node).transform === "none" ? "none" : getComputedStyle(node).transform },
  ], { duration: T_FLY, delay, easing: "cubic-bezier(.2,.8,.3,1)", fill: "backwards" });
}

/** Rebuild the finished round over the table, hold it with a verdict, then sweep it away. */
function resolveRound(el, s, rect, name, me) {
  const lb = s.lastBout;
  const box = document.createElement("div");
  box.className = "dk fx-resolve";
  Object.assign(box.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  box.innerHTML = `<div class="table-cards">${lb.pairs.map((p) => `<div class="pair">${cardHtml(p.a, "", "disabled")}${p.d ? cardHtml(p.d, "over", "disabled") : ""}</div>`).join("")}</div>
    <div class="fx-verdict ${lb.took ? "took" : "beaten"}">${lb.took ? `${name(lb.defender)} takes ${lb.pairs.reduce((a, p) => a + (p.d ? 2 : 1), 0)} 😬` : "Beaten! ✋"}</div>`;
  document.body.appendChild(box);
  setTimeout(() => (lb.took ? sfx.zero() : sfx.score()), 200);
  const target = lb.took ? originRect(el, lb.defender, me) : null;
  setTimeout(() => {
    const cards = [...box.querySelectorAll(".pc")];
    cards.forEach((c, k) => {
      const r = c.getBoundingClientRect(), from = center(r);
      // Beaten cards slide off to the side ("the discard"); taken cards fly to the defender.
      const to = target ? center(liveRect(lb.defender, me) || target) : { x: innerWidth + 80, y: from.y - 40 + k * 6 };
      c.animate([{ transform: getComputedStyle(c).transform === "none" ? "none" : getComputedStyle(c).transform, opacity: 1 },
        { transform: `translate(${to.x - from.x}px, ${to.y - from.y}px) rotate(${target ? -10 : 40}deg) scale(${target ? 0.5 : 0.8})`, opacity: target ? 0.2 : 0 }],
      { duration: T_SWEEP, delay: k * 45, easing: "cubic-bezier(.5,0,.75,0)", fill: "forwards" });
    });
    box.querySelector(".fx-verdict")?.classList.add("bye");
  }, T_HOLD);
  setTimeout(() => box.remove(), T_HOLD + T_SWEEP + 400);
}
function liveRect(u, me) {
  const el = document.querySelector("#game");
  return el ? originRect(el, u, me) : null;
}

/** Card backs fly from the deck to each player who drew, in refill order. */
function dealFromDeck(el, s, me) {
  const lb = s.lastBout;
  let k = 0;
  for (const u of lb.order) {
    for (let i = 0; i < lb.draws[u]; i++, k++) {
      setTimeout(() => {
        const deck = document.querySelector(".dk .deck .back, .dk .deck");
        const to = liveRect(u, me);
        if (!deck || !to) return;
        const dr = deck.getBoundingClientRect();
        const b = document.createElement("div");
        b.className = "dk fx-back";
        Object.assign(b.style, { left: `${dr.left}px`, top: `${dr.top}px` });
        document.body.appendChild(b);
        const a = center(dr), z = center(to);
        b.animate([{ transform: "translate(0,0) rotate(0) scale(1)" },
          { transform: `translate(${z.x - a.x}px, ${z.y - a.y}px) rotate(${u === me ? 0 : 20}deg) scale(${u === me ? 1 : 0.6})` }],
        { duration: 420, easing: "cubic-bezier(.3,.7,.4,1)", fill: "forwards" }).onfinish = () => b.remove();
        sfx.tap();
      }, T_DEAL0 + k * T_DEAL);
    }
  }
}

/** Show announcer lines one at a time, each for a readable moment. */
function pumpVic(el) {
  clearTimeout(vicTimer);
  const now = Date.now();
  const busyUntil = vic.cur ? vic.shownAt + 1700 : 0;     // a line stays at least 1.7s before the next
  const next = vic.queue[0];
  if (!next) return;
  const at = Math.max(next.at, busyUntil);
  if (at > now) { vicTimer = setTimeout(() => pumpVic(el), at - now); return; }
  vic.queue.shift();
  // If lines pile up, drop the oldest small talk so commentary stays current (never the big moments).
  while (vic.queue.length > 2) {
    const i = vic.queue.findIndex((q) => !q.big);
    if (i < 0) break;
    vic.queue.splice(i, 1);
  }
  vic.cur = next; vic.shownAt = now; vic.until = now + 3600;
  const box = document.querySelector(".dk .vic");
  if (box) {
    box.querySelector(".vt").textContent = "";
    box.querySelector(".vt").innerHTML = next.text;
    box.classList.remove("on"); void box.offsetWidth; box.classList.add("on");
  }
  if (next.sticker) sticker(next.sticker);
  setTimeout(() => { if (vic.cur === next) { const b = document.querySelector(".dk .vic"); if (b && Date.now() >= vic.until) b.classList.remove("on"); } }, 3650);
  if (vic.queue.length) vicTimer = setTimeout(() => pumpVic(el), 1700);
}

/** A reaction floats up from that player's spot (their chip, or just above your hand). */
function floatEmote(el, u, emoji, me) {
  const r = u === me ? el.querySelector(".hand")?.getBoundingClientRect() : el.querySelector(`.opp[data-u="${CSS.escape(u)}"]`)?.getBoundingClientRect();
  if (!r) return;
  const b = document.createElement("div");
  b.className = "fx-emote";
  b.textContent = emoji;
  Object.assign(b.style, { left: `${r.left + r.width / 2}px`, top: `${u === me ? r.top : r.bottom - 10}px` });
  document.body.appendChild(b);
  sfx.tap();
  setTimeout(() => b.remove(), 2700);
}

/** A big comic emoji that bounces over the table. */
function sticker(emoji) {
  const felt = document.querySelector(".dk .felt");
  if (!felt) return;
  const r = felt.getBoundingClientRect();
  const s = document.createElement("div");
  s.className = "fx-sticker";
  s.textContent = emoji;
  Object.assign(s.style, { left: `${r.left + r.width * (0.55 + Math.random() * 0.25)}px`, top: `${r.top + r.height * 0.35}px` });
  document.body.appendChild(s);
  setTimeout(() => s.remove(), 1500);
}
