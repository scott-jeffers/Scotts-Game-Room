import { startRoom, esc } from "../shared/room.js";
import { sfx, toast, confetti, buzz } from "../shared/fx.js";
import {
  COLORS, ACTIONS, CARDS, normalize, newState, botMove, play, moveWild, endTurn, respond, pay,
  current, responder, target, isFull, rentOf, bestRent, rentColors, buildTargets, canSteal, others,
  assets, bankTotal, fullColors, actionPlayable, choosePayment, stackOf,
} from "./logic.js";

const EMO = { brown: "🍝", lblue: "🍺", pink: "🚲", orange: "🎸", red: "🔔", yellow: "🎓", green: "🌳", dblue: "🎨", rail: "🚇", util: "💡" };
const RAINBOW = "linear-gradient(90deg,#e23b3b,#f59a23,#f2d533,#2fae5b,#7fd3f7,#2b4fd8,#e05aa8)";

const RULES = `<h2>🔔 How to play Philly Deal</h2>
<p class="muted">First to collect <b>3 complete property sets</b> (different colors) wins.</p>
<ul>
  <li>Start of your turn: draw 2 (or 5 if your hand is empty). Then make up to <b>3 plays</b>.</li>
  <li>A play is: put <b>money</b> or an action card in your <b>bank</b>, lay down a <b>property</b>, or use an <b>action</b>. Tap a card in your hand to see your options.</li>
  <li><b>Rent Due</b> charges everyone for one of your colors; <b>Landlord Special</b> charges one player any color. <b>Gritty's Double</b> doubles it.</li>
  <li>When you owe, you pick what to pay with — money or properties. <b>No change is given.</b> If you can't cover it, you hand over everything you have.</li>
  <li><b>Yo, Nah! ✋</b> cancels an action against you. The attacker can Yo, Nah! you back.</li>
  <li>🚔 <b>PPA Tow Truck</b> and 🔁 <b>Rowhome Swap</b> can't touch complete sets — only 🦅 <b>Eagles Parade Heist</b> can.</li>
  <li>Wild cards can be moved between your sets on your turn (tap them on your table).</li>
  <li>End your turn with no more than 7 cards in hand.</li>
</ul>`;

let ui = { sheet: null, picks: [], dbl: false };
let busy = false;
let prev = null;
let seenFeed = null;     // feed item numbers already shown (so only new ones animate)
let sweep = [];          // last turn's items, swept off the felt when a new turn starts

const cardBand = (c, color) => {
  if (c.kind === "prop") return COLORS[c.color].hex;
  if (c.kind === "wild") return c.any ? RAINBOW : `linear-gradient(90deg,${COLORS[color || c.colors[0]].hex} 50%,${COLORS[c.colors[1]].hex} 50%)`;
  if (c.kind === "money") return "#2f9e63";
  if (c.kind === "rent") return c.wild ? RAINBOW : `linear-gradient(90deg,${COLORS[c.colors[0]].hex} 50%,${COLORS[c.colors[1]].hex} 50%)`;
  return c.action === "jsn" ? "#e0457b" : c.action === "dealbreaker" ? "#0b6e4f" : "#6b3fd6";
};
const cardEmoji = (c) => c.kind === "prop" ? EMO[c.color]
  : c.kind === "wild" ? (c.any ? "🌈" : `<span class="two">${EMO[c.colors[0]]}${EMO[c.colors[1]]}</span>`)
  : c.kind === "money" ? "💵" : c.kind === "rent" ? (c.wild ? "🌈" : `<span class="two">${EMO[c.colors[0]]}${EMO[c.colors[1]]}</span>`)
  : ACTIONS[c.action].emoji;
const SEAT = ["#ffc145", "#ff6b9a", "#4da3ff", "#4fe39a", "#c77dff"];
const AVATAR = ["🦅", "🥨", "🔔", "🧀", "🎸"];
const CB = `<i class="minicb"></i>`;
const stars = (n) => `<span class="stars">${[0, 1, 2].map((i) => `<i class="${i < n ? "on" : ""}">★</i>`).join("")}</span>`;
const cardTitle = (c) => c.kind === "money" ? `$${c.value}M` : c.kind === "wild" ? (c.any ? "Any Wild" : "Wild") :
  c.kind === "rent" ? (c.wild ? "Landlord Special" : "Rent Due") : c.name;
const propLabel = (id) => { const c = CARDS[id]; return c.kind === "prop" ? c.name : c.any ? "Any Wild ★" : "Wild ★"; };

function cardHtml(id, cls = "", attrs = "") {
  const c = CARDS[id];
  return `<button class="dc ${cls}" ${attrs}>
    <span class="band" style="background:${cardBand(c)}"></span>
    <span class="t">${esc(cardTitle(c))}</span>
    <span class="e">${cardEmoji(c)}</span>
    ${c.value ? `<span class="v">$${c.value}M</span>` : ""}
  </button>`;
}

const shortName = (id) => { const c = CARDS[id]; return c.kind === "prop" ? c.name : c.any ? "Any Wild" : "Wild"; };

/** A set in your own block: real mini cards fanned downward, progress dots below. */
function setHtml(st, { clickable = false, fresh = new Set() } = {}) {
  const col = COLORS[st.color], full = isFull(st);
  const cards = st.cards.map((id) => {
    const c = CARDS[id], wild = c.kind === "wild";
    const band = wild ? cardBand(c, st.color) : col.hex;
    const tag = wild && clickable ? "button" : "div";
    return `<${tag} class="pdc ${wild ? "wild" : ""} ${fresh.has(id) ? "pop" : ""}" ${wild && clickable ? `data-wild="${id}"` : ""}>
      <span class="fb" style="background:${band};color:${wild ? "#fff" : col.ink}">${esc(shortName(id))}${wild && clickable ? " ⇄" : ""}</span>
      <span class="fe">${EMO[st.color]}</span></${tag}>`;
  }).join("");
  const dots = Array.from({ length: col.size }, (_, i) => `<i class="${i < st.cards.length ? "on" : ""}"></i>`).join("");
  return `<div class="fset ${full ? "full" : ""}" style="--c:${col.hex}">
    <div class="fcards">${cards}</div>
    <div class="fmeta"><span class="pdots">${dots}</span><span>$${rentOf(st)}M${st.house ? " 🏠" : ""}${st.hotel ? "🏙️" : ""}</span></div>
  </div>`;
}

/** Opponent set: a small card pile — color, emoji, count. */
const pile = (st, fresh) => {
  const col = COLORS[st.color], n = Math.min(st.cards.length, col.size), full = isFull(st);
  const isNew = st.cards.some((id) => fresh.has(id));
  return `<div class="pile ${full ? "full" : ""} ${n > 1 ? "n2" : ""} ${n > 2 ? "n3" : ""} ${isNew ? "pop" : ""}" style="--c:${col.hex};--i:${col.ink}" title="${esc(col.name)}">
    <span class="pb"></span><span class="pe">${EMO[st.color]}</span>
    <span class="pn">${full ? "✓" : `${n}/${col.size}`}</span>${st.house ? `<span class="ph">🏠</span>` : ""}
  </div>`;
};

const bills = (s, u) => [...s.bank[u]].sort((a, b) => CARDS[b].value - CARDS[a].value)
  .map((id) => `<i class="bill">$${CARDS[id].value}M</i>`).join("");

startRoom({
  id: "phillydeal",
  title: "Philly Deal",
  emoji: "🔔",
  minPlayers: 2,
  maxPlayers: 5,
  rules: RULES,
  newState,
  botMove,
  botDelay: 1300,
  render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    const before = prev;
    const me = ctx.uid;
    const playing = s.order.includes(me);
    const cur = current(s);
    const myTurn = playing && !s.finished && cur === me && !s.pending;
    const name = (u) => esc(s.names[u] || "?");
    const online = Object.fromEntries(ctx.players.map((p) => [p.uid, p.online || p.bot]));
    const act = async (fn) => {
      if (busy) return; busy = true;
      try { await ctx.act(fn); } catch (e) { console.error(e); } finally { busy = false; }
    };
    const rerender = () => this.render(el, ctx);

    // ---- effects
    if (prev && prev.order.join() === s.order.join() && s.log && (!prev.log || s.log.n !== prev.log.n)) {
      const fx = s.log.fx, by = s.log.uid;
      const T = { heist: ["🦅 Parade Heist!", "gold"], stolen: ["🚔 Towed!", "pink"], jsn: ["✋ Yo, Nah!", "pink"],
        rent: ["💸 Rent's due!", "gold"], birthday: ["🎉 Block Party!", "gold"], debt: ["🎫 Parking Ticket!", "blue"],
        build: ["🏗️ Built!", "gold"], dealbreaker: ["🦅 Heist incoming!", "gold"] };
      if (T[fx]) { toast(T[fx][0], T[fx][1]); }
      if (fx === "jsn" || fx === "stolen" || fx === "heist") { sfx.big(); buzz(30); }
      else if (fx === "rent" || fx === "debt" || fx === "birthday") sfx.turn();
      else if (fx === "paid") sfx.score();
      else sfx.card();
      if (cur === me && current(prev) !== me && !s.finished) { sfx.turn(); buzz([20, 40, 20]); }
    }
    const fresh = new Set(), bankFx = {};
    if (prev && prev.order.join() === s.order.join()) {
      for (const u of s.order) {
        const had = new Set(prev.sets[u].flatMap((st) => st.cards));
        s.sets[u].forEach((st) => st.cards.forEach((id) => { if (!had.has(id)) fresh.add(id); }));
        const b0 = bankTotal(prev, u), b1 = bankTotal(s, u);
        if (b1 !== b0) bankFx[u] = b1 > b0 ? "up" : "down";
        const f0 = fullColors(prev, u).size, f1 = fullColors(s, u).size;
        if (f1 > f0 && !s.finished) {
          if (u === me) { setTimeout(() => { toast("🔔 Set complete!", "gold"); confetti(80); sfx.big(); }, 250); }
          else setTimeout(() => { toast(`🔔 ${short(u)} got a set!`, "pink"); sfx.turn(); }, 250);
        }
      }
    }
    if (prev && s.finished && !prev.finished) {
      if (s.winner === me) { toast("You win! 🔔🏆", "gold"); confetti(240); sfx.win(); }
      else { toast(`${name(s.winner)} wins!`, "pink"); sfx.lose(); }
    }
    prev = s;

    // ---- sheets: required prompts first
    const p = s.pending;
    let forced = null;
    if (playing && p && !s.finished) {
      if (p.stage === "respond" && responder(s) === me) forced = { type: "respond" };
      else if (p.stage === "pay" && target(s) === me) forced = { type: "pay" };
    }
    if (forced) { if (!ui.sheet || ui.sheet.type !== forced.type) { ui.sheet = forced; ui.picks = []; } }
    else if (ui.sheet && (ui.sheet.type === "respond" || ui.sheet.type === "pay")) ui.sheet = null;
    if (ui.sheet && ui.sheet.type === "card" && (!myTurn || !s.hands[me].includes(ui.sheet.id))) ui.sheet = null;
    if (ui.sheet && (ui.sheet.type === "wild" || ui.sheet.type === "discard") && !myTurn) ui.sheet = null;

    // ---- status
    const pendingText = () => {
      if (!p) return "";
      const a = name(p.actor), t = target(s) ? name(target(s)) : "";
      const what = { rent: `rent ($${p.amount}M)`, debt: "a Parking Ticket ($5M)", birthday: "Block Party ($2M)",
        sly: "the PPA Tow Truck", forced: "a Rowhome Swap", dealbreaker: "an Eagles Parade Heist" }[p.kind];
      if (p.stage === "respond") return p.jsn % 2 ? `${t} said Yo, Nah! — ${a} deciding…` : `${t} is deciding on ${what}…`;
      return `${t} is paying ${a} $${p.amount}M…`;
    };
    let status, sub = !s.log ? "" : s.log.text === "is up"
      ? (s.log.uid === me ? "🎲 Your turn — you drew your cards" : `🎲 ${name(s.log.uid)} drew their cards`)
      : `${name(s.log.uid)} ${esc(s.log.text)}`;
    if (s.finished) status = s.winner === me ? "🏆 You win!" : `🏆 ${name(s.winner)} wins!`;
    else if (p) status = pendingText();
    else if (myTurn) status = s.playsLeft ? "Your turn — tap a card to play it" : "No plays left — end your turn";
    else status = `${name(cur)}'s turn${online[cur] === false ? " (offline)" : ""}`;

    // ---- player zones
    const seat = (u) => s.order.indexOf(u);
    const short = (u) => esc((s.names[u] || "?").replace(/^🤖\s*/, ""));
    const isBot = (u) => ctx.players.some((x) => x.uid === u && x.bot);
    const avatar = (u) => isBot(u) ? "🤖" : AVATAR[seat(u) % AVATAR.length];
    const oppList = playing ? others(s, me) : s.order;
    const opps = oppList.map((u) => `
      <div class="prow ${u === cur && !s.finished ? "turn" : ""} ${online[u] === false ? "offline" : ""} ${s.winner === u ? "won" : ""}" data-player="${u}" style="--pc:${SEAT[seat(u) % SEAT.length]}">
        <div class="pid">
          <span class="avc">${avatar(u)}</span>
          <div class="pinfo"><span class="pl1"><b>${short(u)}</b>${stars(fullColors(s, u).size)}</span>
            <small>${CB}${s.hands[u].length} · <span class="money ${bankFx[u] || ""}">$${bankTotal(s, u)}M</span></small></div>
        </div>
        <div class="piles">${s.sets[u].map((st) => pile(st, fresh)).join("") || `<span class="none">no properties yet</span>`}</div>
      </div>`).join("");
    // ---- the felt: this turn's plays, animated in order
    const feedNow = s.feed || [];
    const firstLoad = seenFeed === null;
    if (firstLoad) seenFeed = new Set(feedNow.map((f) => f.n));
    if (before && before.feed && before.feed.length && before.turn !== s.turn) { sweep = before.feed.slice(-4); setTimeout(() => { sweep = []; }, 600); }
    else if (before && before !== s && before.turn === s.turn && JSON.stringify(before.feed) !== JSON.stringify(s.feed)) sweep = [];
    let delay = 0;
    const newOnes = feedNow.filter((f) => !seenFeed.has(f.n));
    newOnes.forEach((f, k) => { setTimeout(() => (f.as === "pay" || f.as === "steal" ? sfx.score() : sfx.card()), k * 380); });
    const cap = (f) => {
      const who = short(f.u), c = f.id ? CARDS[f.id] : null;
      switch (f.as) {
        case "draw": return `${who} drew ${f.k}`;
        case "bank": return `${who} banked`;
        case "prop": return `${EMO[f.color]} ${esc(COLORS[f.color].name)}`;
        case "jsn": return `${who}: Yo, Nah!`;
        case "pay": return `${who} → ${short(f.to)} <b>$${f.total}M</b>`;
        case "steal": return f.kind === "heist" ? `🦅 took ${short(f.from)}'s set` : f.kind === "forced" ? `🔁 swapped w/ ${short(f.from)}` : `🚔 towed from ${short(f.from)}`;
        case "blocked": return `${who} blocked it ✋`;
        case "broke": return `${who} had $0`;
        case "action": {
          if (c.kind === "rent") return `<b>$${f.amount}M</b> ${f.target ? `→ ${short(f.target)}` : "from all"}`;
          const a = c.action;
          if (a === "double") return "×2 rent!";
          if (a === "passgo") return "+2 cards";
          if (a === "birthday") return "everyone $2M";
          if (a === "house" || a === "hotel") return `on ${esc(COLORS[f.color].name)}`;
          return f.target ? `→ ${short(f.target)}` : esc(c.name);
        }
      }
      return "";
    };
    const stackOfCards = (f) => {
      if (f.as === "draw") return Array.from({ length: Math.min(f.k, 3) }, () => `<i class="fback"></i>`).join("");
      if (f.as === "blocked") return `<span class="fbadge">🚫</span>`;
      if (f.as === "broke") return `<span class="fbadge">🪹</span>`;
      const ids = f.ids && f.ids.length ? f.ids.slice(0, 4) : [f.id];
      return ids.map((id) => cardHtml(id, "", "disabled")).join("");
    };
    const item = (f, cls, dl) => `<div class="fi ${cls} ${f.u === me ? "fromme" : "fromopp"} ${f.ids && f.ids.length > 1 ? "multi" : ""}"
        style="--pc:${SEAT[seat(f.u) % SEAT.length]};--dl:${dl}s">
        <div class="fstack">${stackOfCards(f)}</div>
        <div class="fcap"><i class="pcdot"></i>${cap(f)}</div></div>`;
    const feedHtml = sweep.map((f) => item(f, "out", 0)).join("") +
      feedNow.slice(-5).map((f) => {
        const isNew = !seenFeed.has(f.n);
        const html = item(f, isNew ? "in" : "", isNew ? (delay++) * 0.38 : 0);
        return html;
      }).join("");
    newOnes.forEach((f) => seenFeed.add(f.n));

    // ---- hand
    const hand = playing ? [...s.hands[me]].sort((a, b) => kindRank(CARDS[a]) - kindRank(CARDS[b]) || CARDS[b].value - CARDS[a].value) : [];
    const handHtml = hand.map((id) => cardHtml(id, myTurn && s.playsLeft ? "ok" : "", `data-c="${id}"`)).join("");

    const dots = myTurn || (playing && cur === me) ? [0, 1, 2].map((i) => `<i class="${i < s.playsLeft ? "on" : ""}"></i>`).join("") : "";
    const buttons = [];
    if (myTurn) buttons.push(`<button id="end" class="${s.playsLeft ? "" : "primary"}">End turn${s.hands[me].length > 7 ? ` (discard ${s.hands[me].length - 7})` : ""}</button>`);
    if (s.finished && !ctx.spectator) buttons.push(`<button id="again" class="primary">Play again</button><button id="lobby">Lobby</button>`);

    el.innerHTML = `
      <div class="screen pd ${oppList.length >= 3 ? "crowd" : ""}">
        <div class="table-opps n${oppList.length}">${opps}</div>
        <div class="tcenter feltplay">
          <div class="fl-top">${status}</div>
          <div class="fl-row">
            <div class="cdeck"><span>${s.deck.length}</span></div>
            <div class="feedrow">${feedHtml || `<span class="fl-empty">Cards played this turn land here</span>`}</div>
          </div>
        </div>
        ${playing ? `<div class="myarea ${cur === me && !s.finished ? "turn" : ""} ${s.winner === me ? "won" : ""}" style="--pc:${SEAT[seat(me) % SEAT.length]}">
          <div class="mh">
            <span class="avc">${avatar(me)}</span><b>${short(me)}</b>${stars(fullColors(s, me).size)}
            <span class="mbank"><span class="billrow">${bills(s, me)}</span><span class="money ${bankFx[me] || ""}">$${bankTotal(s, me)}M</span></span>
          </div>
          <div class="myfan">${s.sets[me].map((st) => setHtml(st, { clickable: myTurn, fresh })).join("")
            || `<div class="hint">Lay down properties to build your block.<br>Complete <b>3 sets</b> to win.</div>`}</div>
        </div>` : ""}
        <div class="pd-actions"><span class="dots">${dots}</span>${buttons.join("")}</div>
        <div class="hand dealhand">${handHtml}</div>
      </div>
      ${ui.sheet ? `<div class="pd-sheet"><div class="sheet">${sheetHtml(s, me, ctx)}</div></div>` : ""}`;

    // shrink my sets until they fit without scrolling
    const ts = el.querySelector(".myarea .myfan");
    if (ts) for (const cls of ["compact", "tiny", "micro"]) { if (ts.scrollHeight <= ts.clientHeight + 1) break; ts.classList.add(cls); }

    // fan the hand
    const handEl = el.querySelector(".hand");
    const first = handEl.querySelector(".dc");
    if (first) {
      const W = handEl.clientWidth - 8, cw = first.offsetWidth, k = hand.length;
      const ov = k > 1 && k * cw + (k - 1) * 4 > W ? (W - cw) / (k - 1) - cw : 4;
      handEl.style.setProperty("--ov", `${Math.floor(ov)}px`);
    }

    // ---- events
    handEl.querySelectorAll(".dc").forEach((b) => b.addEventListener("click", () => {
      if (!myTurn) { ui.sheet = { type: "view", id: b.dataset.c }; return rerender(); }
      sfx.tap(); ui.sheet = { type: "card", id: b.dataset.c, step: "main" }; ui.dbl = false; rerender();
    }));
    el.querySelectorAll("[data-player]").forEach((b) => b.addEventListener("click", () => { ui.sheet = { type: "player", uid: b.dataset.player }; rerender(); }));
    el.querySelectorAll("[data-wild]").forEach((b) => b.addEventListener("click", () => { ui.sheet = { type: "wild", id: b.dataset.wild }; rerender(); }));
    el.querySelector("#end")?.addEventListener("click", () => {
      if (s.hands[me].length > 7) { ui.sheet = { type: "discard" }; ui.picks = []; return rerender(); }
      act((st) => endTurn(st, me, []));
    });
    el.querySelector("#again")?.addEventListener("click", () => ctx.restart(s.order.map((uid) => ({ uid, name: s.names[uid] }))));
    el.querySelector("#lobby")?.addEventListener("click", () => ctx.backToLobby());

    const sheet = el.querySelector(".pd-sheet");
    if (!sheet) return;
    sheet.addEventListener("click", (e) => {
      if (e.target === sheet && !forced) { ui.sheet = null; rerender(); }
    });
    const close = () => { ui.sheet = null; ui.picks = []; };
    const doPlay = (opt) => { const id = ui.sheet.id; close(); act((st) => play(st, me, id, opt)); };
    sheet.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => { close(); rerender(); }));
    sheet.querySelectorAll("[data-do]").forEach((b) => b.addEventListener("click", () => {
      const d = JSON.parse(b.dataset.do);
      if (d.step) { ui.sheet = { ...ui.sheet, ...d }; return rerender(); }
      if (d.bank) return doPlay({ as: "bank" });
      if (d.prop) return doPlay({ as: "prop", color: d.color });
      if (d.action) {
        const opt = { as: "action", ...d.opt };
        if (ui.dbl && CARDS[ui.sheet.id].kind === "rent") opt.doubles = s.hands[me].filter((x) => CARDS[x].action === "double").slice(0, 1);
        return doPlay(opt);
      }
      if (d.move) { const id = ui.sheet.id; close(); return act((st) => moveWild(st, me, id, d.color)); }
      if (d.respond !== undefined) { close(); return act((st) => respond(st, me, d.respond)); }
    }));
    sheet.querySelector("#dbl")?.addEventListener("change", (e) => { ui.dbl = e.target.checked; });
    // multi-pick (pay / discard)
    sheet.querySelectorAll("[data-pick]").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.pick;
      ui.picks = ui.picks.includes(id) ? ui.picks.filter((x) => x !== id) : [...ui.picks, id];
      sfx.tap(); rerender();
    }));
    sheet.querySelector("#autopay")?.addEventListener("click", () => { ui.picks = choosePayment(s, me, p.amount); rerender(); });
    sheet.querySelector("#paynow")?.addEventListener("click", () => { const ids = ui.picks; close(); act((st) => pay(st, me, ids)); });
    sheet.querySelector("#discardnow")?.addEventListener("click", () => { const ids = ui.picks; close(); act((st) => endTurn(st, me, ids)); });
  },
});

function kindRank(c) { return { prop: 0, wild: 1, rent: 2, action: 3, money: 4 }[c.kind]; }

// ---------------- bottom sheets ----------------
function sheetHtml(s, me, ctx) {
  const sh = ui.sheet;
  const name = (u) => esc(s.names[u] || "?");
  const btn = (label, d, cls = "", dis = false) => `<button class="opt-btn ${cls}" data-do='${esc(JSON.stringify(d))}' ${dis ? "disabled" : ""}>${label}</button>`;
  const cancel = `<button class="ghost big" data-close>Cancel</button>`;
  const big = (id) => `<div class="bigcard">${cardHtml(id, "big", "disabled")}<div><b>${esc(cardTitle(CARDS[id]))}</b><p class="muted">${esc(describe(CARDS[id]))}</p></div></div>`;

  if (sh.type === "view") return `${big(sh.id)}<p class="muted center">Wait for your turn to play it.</p>${cancel}`;

  if (sh.type === "player") {
    const u = sh.uid;
    return `<h3>${esc(s.names[u] || "?")}'s Block ${stars(fullColors(s, u).size)}</h3>
      <p class="muted">${CB}${s.hands[u].length} cards in hand · 💵 $${bankTotal(s, u)}M in the bank</p>
      <div class="billrow">${bills(s, u)}</div>
      <div class="myfan sheetfan">${s.sets[u].map((st) => setHtml(st)).join("") || "<p class='muted'>No properties yet.</p>"}</div>
      <button class="ghost big" data-close>Close</button>`;
  }

  if (sh.type === "wild") {
    const c = CARDS[sh.id], st = stackOf(s, me, sh.id);
    return `<h3>Move this wild</h3><p class="muted">Free — doesn't use a play.</p>
      ${c.colors.filter((col) => col !== st.color).map((col) => btn(`${EMO[col]} ${COLORS[col].name}`, { move: 1, color: col })).join("")}
      ${cancel}`;
  }

  if (sh.type === "respond") {
    const p = s.pending, a = name(p.actor), t = target(s);
    const what = {
      rent: () => `charging you <b>$${p.amount}M</b> rent`,
      debt: () => "giving you a <b>Parking Ticket</b> ($5M)",
      birthday: () => "throwing a <b>Block Party</b> — pay $2M",
      sly: () => `towing your <b>${esc(propLabel(p.targetCard))}</b>`,
      forced: () => `swapping their <b>${esc(propLabel(p.myCard))}</b> for your <b>${esc(propLabel(p.targetCard))}</b>`,
      dealbreaker: () => `stealing your whole <b>${esc(COLORS[p.color].name)}</b> set`,
    }[p.kind]();
    const counter = p.jsn % 2 === 1;
    return `<h3>${counter ? `✋ ${name(t)} said Yo, Nah!` : `${a} is ${what}!`}</h3>
      <p class="muted">${counter ? "Play your own Yo, Nah! to push it through?" : "You have a Yo, Nah! card. Use it to cancel?"}</p>
      ${btn("✋ Yo, Nah!", { respond: true }, "primary")}
      ${btn(counter ? "Let it go" : "Accept", { respond: false })}`;
  }

  if (sh.type === "pay") {
    const p = s.pending;
    const all = assets(s, me);
    const val = new Map(all.map((x) => [x.id, x.value]));
    const sum = ui.picks.reduce((a, id) => a + (val.get(id) || 0), 0);
    const chip = (x) => {
      const c = CARDS[x.id], on = ui.picks.includes(x.id);
      const label = x.where === "bank" ? `💵 $${x.value}M` : x.where === "bldg" ? `${c.action === "hotel" ? "🏙️" : "🏠"} $${x.value}M`
        : `<i class="dot" style="background:${COLORS[x.color].hex}"></i>${esc(propLabel(x.id))} $${x.value}M${x.full ? " ★" : ""}`;
      return `<button class="paychip ${on ? "on" : ""}" data-pick="${x.id}">${label}</button>`;
    };
    return `<h3>Pay ${name(p.actor)} $${p.amount}M</h3>
      <p class="muted">Tap what to hand over. No change is given.</p>
      <div class="paygrid">${all.filter((x) => x.where === "bank").map(chip).join("")}</div>
      <div class="paygrid">${all.filter((x) => x.where !== "bank").map(chip).join("")}</div>
      <div class="paytotal ${sum >= p.amount ? "ok" : ""}">Selected $${sum}M of $${p.amount}M</div>
      <div class="row"><button id="autopay">Auto-pick</button><button id="paynow" class="primary" ${sum >= p.amount ? "" : "disabled"}>Pay $${sum}M</button></div>`;
  }

  if (sh.type === "discard") {
    const k = s.hands[me].length - 7;
    return `<h3>Discard ${k} card${k > 1 ? "s" : ""}</h3><p class="muted">You can only keep 7.</p>
      <div class="paygrid">${s.hands[me].map((id) => `<button class="paychip ${ui.picks.includes(id) ? "on" : ""}" data-pick="${id}">${cardEmoji(CARDS[id])} ${esc(cardTitle(CARDS[id]))}${CARDS[id].value ? ` $${CARDS[id].value}M` : ""}</button>`).join("")}</div>
      <div class="row"><button id="discardnow" class="primary" ${ui.picks.length === k ? "" : "disabled"}>Discard & end turn</button></div>${cancel}`;
  }

  // ---- playing a card from hand
  const id = sh.id, c = CARDS[id];
  const noPlays = s.playsLeft < 1;
  const opp = others(s, me);
  let body = "";
  const bankBtn = c.kind === "money" || c.kind === "action" || c.kind === "rent" ? btn(`🏦 Bank it as $${c.value}M`, { bank: 1 }, c.kind === "money" ? "primary" : "", noPlays) : "";

  if (sh.step === "main") {
    if (c.kind === "money") body = bankBtn;
    else if (c.kind === "prop") body = btn(`${EMO[c.color]} Add to ${COLORS[c.color].name}`, { prop: 1 }, "primary", noPlays);
    else if (c.kind === "wild") body = c.colors.map((col) => {
      const have = Math.max(0, ...s.sets[me].filter((st) => st.color === col && !isFull(st)).map((st) => st.cards.length));
      return btn(`${EMO[col]} ${COLORS[col].name} <small>${have}/${COLORS[col].size}</small>`, { prop: 1, color: col }, "", noPlays);
    }).join("");
    else if (c.kind === "rent") {
      const cols = rentColors(s, me, id);
      const canDbl = s.hands[me].some((x) => CARDS[x].action === "double") && s.playsLeft >= 2;
      body = cols.length ? cols.map((col) => btn(`${EMO[col]} Charge ${COLORS[col].name}: $${bestRent(s, me, col)}M${c.wild ? "" : " from everyone"}`,
        c.wild ? { step: "player", color: col } : { action: 1, opt: { color: col } }, "primary", noPlays)).join("")
        : `<p class="muted">You don't own any of these colors yet.</p>`;
      if (cols.length && canDbl) body += `<label class="toggle"><input type="checkbox" id="dbl" ${ui.dbl ? "checked" : ""}><span><b>🧡 Add Gritty's Double</b><br><small class="muted">Doubles the rent — uses a second play</small></span></label>`;
      body += bankBtn;
    } else {
      const playable = actionPlayable(s, me, id);
      const a = c.action;
      let main = "";
      if (a === "passgo" || a === "birthday") main = btn(`${ACTIONS[a].emoji} Play ${ACTIONS[a].name}`, { action: 1, opt: {} }, "primary", noPlays);
      else if (a === "debt") main = btn(`${ACTIONS[a].emoji} Pick who gets the ticket`, { step: "player" }, "primary", noPlays);
      else if (a === "sly" || a === "forced") main = btn(`${ACTIONS[a].emoji} Pick a property`, { step: "theirs" }, "primary", noPlays || !playable);
      else if (a === "dealbreaker") main = btn(`${ACTIONS[a].emoji} Pick a set to steal`, { step: "set" }, "primary", noPlays || !playable);
      else if (a === "house" || a === "hotel") main = buildTargets(s, me, a).map((i) => btn(`${ACTIONS[a].emoji} Build on ${COLORS[s.sets[me][i].color].name}`, { action: 1, opt: { targetSet: i } }, "primary", noPlays)).join("")
        || `<p class="muted">${a === "house" ? "Needs a complete set (not SEPTA or Utilities)." : "Needs a complete set with a Rowhome."}</p>`;
      else if (a === "jsn") main = `<p class="muted">Hold onto it — you'll be asked when someone plays an action on you.</p>`;
      else if (a === "double") main = `<p class="muted">Play it together with a rent card.</p>`;
      if ((a === "sly" || a === "forced" || a === "dealbreaker") && !playable) main += `<p class="muted">Nothing to target right now.</p>`;
      body = main + bankBtn;
    }
    return `${big(id)}${noPlays ? `<p class="error center">No plays left this turn.</p>` : ""}${body}${cancel}`;
  }

  if (sh.step === "player") {
    const isRent = c.kind === "rent";
    return `<h3>${isRent ? `Charge $${bestRent(s, me, sh.color) * (ui.dbl ? 2 : 1)}M to…` : "Who gets the ticket?"}</h3>
      ${opp.map((u) => btn(`${name(u)} <small>$${bankTotal(s, u)}M bank · ${s.sets[u].reduce((a, st) => a + st.cards.length, 0)} props</small>`,
        { action: 1, opt: isRent ? { color: sh.color, target: u } : { target: u } })).join("")}${cancel}`;
  }

  if (sh.step === "theirs") {
    const list = opp.flatMap((u) => s.sets[u].filter((st) => !isFull(st)).flatMap((st) => st.cards.map((cid) => ({ u, cid, st }))));
    return `<h3>${c.action === "sly" ? "Tow which property? 🚔" : "Which one do you want? 🔁"}</h3>
      ${list.map(({ u, cid, st }) => btn(`<i class="dot" style="background:${COLORS[st.color].hex}"></i>${esc(propLabel(cid))} <small>${name(u)} · ${COLORS[st.color].name} ${st.cards.length}/${COLORS[st.color].size}</small>`,
        c.action === "sly" ? { action: 1, opt: { target: u, targetCard: cid } } : { step: "mine", target: u, targetCard: cid })).join("")}${cancel}`;
  }

  if (sh.step === "mine") {
    const mine = s.sets[me].filter((st) => !isFull(st)).flatMap((st) => st.cards.map((cid) => ({ cid, st })));
    return `<h3>Give them which of yours?</h3>
      ${mine.map(({ cid, st }) => btn(`<i class="dot" style="background:${COLORS[st.color].hex}"></i>${esc(propLabel(cid))} <small>${COLORS[st.color].name}</small>`,
        { action: 1, opt: { target: sh.target, targetCard: sh.targetCard, myCard: cid } })).join("")}${cancel}`;
  }

  if (sh.step === "set") {
    const list = opp.flatMap((u) => s.sets[u].map((st, i) => ({ u, st, i })).filter(({ st }) => isFull(st)));
    return `<h3>Steal which set? 🦅</h3>
      ${list.map(({ u, st, i }) => btn(`${EMO[st.color]} ${COLORS[st.color].name} <small>${name(u)} · rent $${rentOf(st)}M</small>`,
        { action: 1, opt: { target: u, targetSet: i } })).join("")}${cancel}`;
  }
  return cancel;
}

function describe(c) {
  if (c.kind === "money") return "Put it in your bank. Banked money pays your debts.";
  if (c.kind === "prop") return `${COLORS[c.color].name} set — ${COLORS[c.color].size} needed. Rent: ${COLORS[c.color].rent.map((r) => "$" + r + "M").join(" / ")}.`;
  if (c.kind === "wild") return c.any ? "Counts as any color. Worth $0 — can't be used to pay." : `Counts as ${COLORS[c.colors[0]].name} or ${COLORS[c.colors[1]].name}. Move it any time on your turn.`;
  if (c.kind === "rent") return c.wild ? "Charge ONE player rent for any color you own." : `Charge EVERYONE rent for ${COLORS[c.colors[0]].name} or ${COLORS[c.colors[1]].name}.`;
  return ACTIONS[c.action].desc;
}
