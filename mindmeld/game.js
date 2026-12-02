import { startRoom, esc } from "../shared/room.js";
import { sfx, toast, confetti, buzz } from "../shared/fx.js";
import {
  newState, normalize, submit, unlock, acceptClose, unaccept, giveUp, cancelGiveUp,
  rematchPlayers, problem, MAX_LEN,
} from "./logic.js";

const RULES = `<h2>🧠 How to play Mind Meld</h2>
<p class="muted">A team game — you win together by thinking the same thing.</p>
<ul>
  <li>Everyone secretly <b>types a word</b> and locks it in. When all words are in, they're revealed at once.</li>
  <li>Next round, everyone types a word that <b>connects the words just revealed</b>.
    <br><span class="muted">"beach" + "winter" → maybe "snow"? "vacation"? "Florida"?</span></li>
  <li>Say <b>the same word in the same round</b> and you've melded! 🎉</li>
  <li>No word can be used twice. Fewer rounds = a better meld.</li>
  <li>Words are matched loosely — "Dogs" and "dog" count. If you said <b>basically the same thing</b>
    ("sea" / "ocean"), everyone can tap <b>🤝 Count it</b>.</li>
</ul>
<h3>Starting words</h3>
<ul>
  <li><b>Prompt</b>: round 1 connects two random words.</li>
  <li><b>Free</b>: round 1 is anything at all — the wildest start.</li>
</ul>`;

let prev = null;
let draft = "";
let inputKey = "";
let busy = false;

startRoom({
  id: "mindmeld",
  title: "Mind Meld",
  emoji: "🧠",
  version: "1.0",
  minPlayers: 2,
  maxPlayers: 6,
  rules: RULES,
  options: [
    { key: "start", label: "Starting words", help: "Prompt: connect two random words in round 1. Free: start with anything.",
      choices: [{ v: "prompt", label: "Prompt" }, { v: "free", label: "Free" }], def: "prompt" },
  ],
  newState: (players, options) => newState(players, options),
  render(el, ctx) {
    const s = normalize(structuredClone(ctx.state));
    const playing = s.order.includes(ctx.uid);
    const me = ctx.uid;
    const name = (u) => (u === me ? "You" : esc(s.names[u] || "?"));
    const online = Object.fromEntries(ctx.players.map((p) => [p.uid, p.online]));
    const mine = s.guesses[me];
    const waitingOn = s.order.filter((u) => !s.guesses[u]);
    const last = s.history[s.history.length - 1];
    const lastIsGuess = last && !last.seed;

    // ---------- effects ----------
    const same = prev && prev.order.join() === s.order.join() && prev.stats.games === s.stats.games - (s.finished && !prev.finished ? 1 : 0);
    let flash = false;
    if (same) {
      if (s.history.length > prev.history.length) {
        flash = true;
        if (!s.finished) { sfx.card(); buzz(15); setTimeout(() => sfx.zero(), 150); }
      } else if (Object.keys(s.guesses).length > Object.keys(prev.guesses).length) {
        sfx.tap(); buzz(8);
      }
      if (s.finished && !prev.finished) {
        setTimeout(() => {
          if (s.won) { toast(`🧠 MIND MELD!`, "gold"); confetti(240); sfx.win(); buzz([30, 50, 30, 50, 60]); }
          else { toast("Next time! 💭", "pink"); sfx.lose(); }
        }, 250);
      }
    }
    if (!prev || prev.round !== s.round || prev.finished !== s.finished) draft = "";
    prev = s;

    // ---------- header: players ----------
    const chips = s.order.map((u) => {
      const st = s.finished ? "" : s.guesses[u] ? "✓ locked in" : "thinking…";
      return `<div class="mm-chip ${s.guesses[u] ? "in" : ""} ${online[u] === false ? "offline" : ""}">
        <b>${name(u)}</b><small>${st}</small></div>`;
    }).join(`<span class="mm-plus">+</span>`);

    // ---------- history (newest first) ----------
    const rows = [];
    s.history.forEach((h, i) => {
      if (h.seed) {
        rows.push(`<div class="mm-row seed"><span class="mm-n">Start</span>
          <div class="mm-words">${h.words.map((w) => `<span class="mm-word seed">${esc(w)}</span>`).join(`<span class="mm-link">+</span>`)}</div></div>`);
        return;
      }
      const n = s.history.slice(0, i + 1).filter((x) => !x.seed).length;
      const isLast = i === s.history.length - 1;
      const meld = s.finished && s.won && isLast;
      const votes = Object.keys(h.accept || {}).length;
      rows.push(`<div class="mm-row ${meld ? "meld" : ""} ${isLast && flash ? "flash" : ""}">
        <span class="mm-n">R${n}</span>
        <div class="mm-words">${s.order.map((u) => `<span class="mm-word" title="${esc(s.names[u])}"><small>${name(u)}</small>${esc(h.words[u] || "—")}</span>`).join(`<span class="mm-link">${meld ? "=" : "·"}</span>`)}</div>
        ${isLast && !s.finished && votes ? `<span class="mm-votes">🤝 ${votes}/${s.order.length}</span>` : ""}
      </div>`);
    });
    const hist = rows.reverse().join("");

    // ---------- what to connect ----------
    let target = "";
    if (!s.finished && last) {
      const ws = last.seed ? last.words : s.order.map((u) => last.words[u]);
      target = `<div class="mm-target"><span class="muted">Connect</span>
        ${ws.map((w) => `<b>${esc(w)}</b>`).join(`<span class="mm-link">+</span>`)}</div>`;
    } else if (!s.finished) {
      target = `<div class="mm-target"><span class="muted">Round 1 — say</span> <b>anything</b></div>`;
    }

    // ---------- result ----------
    let result = "";
    if (s.finished) {
      const st = s.stats;
      result = s.won
        ? `<div class="mm-result win"><div class="big">🧠 Melded in ${s.round} round${s.round > 1 ? "s" : ""}!</div>
             <div class="word">${esc(s.meldWord)}</div>
             <small>${s.how === "close" ? "Close enough — you both agreed 🤝" : rating(s.round)}</small></div>`
        : `<div class="mm-result"><div class="big">💭 Gave up after ${s.round - 1} round${s.round === 2 ? "" : "s"}</div>
             <small>Some minds just need a warm-up.</small></div>`;
      result += `<div class="mm-stats"><span><b>${st.melds}</b>/${st.games} melded</span>
        <span>best <b>${st.best || "—"}</b> rounds</span>
        <span>avg <b>${st.melds ? (st.rounds / st.melds).toFixed(1) : "—"}</b></span></div>`;
    }

    // ---------- status ----------
    let status, sub = "";
    const roundLbl = `Round ${s.round}`;
    if (s.finished) { status = s.won ? "🎉 Great minds!" : "Game over"; sub = `Game ${s.stats.games}`; }
    else if (!playing) { status = `${roundLbl} · watching`; sub = `${s.order.length - waitingOn.length}/${s.order.length} locked in`; }
    else if (mine) { status = `Waiting for ${waitingOn.map(name).join(", ")}…`; sub = `You said “${esc(mine)}” — hidden until everyone's in`; }
    else { status = s.round === 1 && !last ? "Type any word" : "What connects them?"; sub = roundLbl; }

    // ---------- draw ----------
    const giveArmed = !!s.giveUp[me];
    const others = s.order.filter((u) => u !== me && s.giveUp[u]);
    const canAccept = playing && !s.finished && lastIsGuess && !Object.keys(s.guesses).length;
    const accepted = canAccept && last.accept[me];

    let top = el.querySelector(".mm-top");
    if (!top) {
      el.innerHTML = `<div class="screen mm"><div class="mm-top"></div><div class="mm-input"></div></div>`;
      top = el.querySelector(".mm-top");
      inputKey = "";
    }
    top.innerHTML = `
      <div class="mm-chips">${chips}</div>
      ${result}${target}
      <div class="mm-hist">${hist || `<p class="muted center mm-empty">Your words will show up here.</p>`}</div>
      <div class="statusbar">${status}<span class="sub">${sub}</span></div>
      <div class="dk-actions mm-mini">
        ${canAccept ? `<button class="small ${accepted ? "on" : ""}" id="accept">${accepted ? "✓ Counted — waiting" : "🤝 Close enough? Count it"}</button>` : ""}
        ${playing && !s.finished && s.history.some((h) => !h.seed) ? `<button class="ghost small ${giveArmed ? "armed" : ""}" id="giveup">${giveArmed ? "Waiting for them… (undo)" : others.length ? "🏳️ They want to give up" : "🏳️ Give up"}</button>` : ""}
      </div>`;

    // input area only rebuilds when its mode changes, so typing + keyboard aren't interrupted
    const mode = s.finished ? `done:${ctx.spectator}` : !playing ? "watch" : mine ? `locked:${s.round}` : `type:${s.round}`;
    const box = el.querySelector(".mm-input");
    if (mode !== inputKey) {
      inputKey = mode;
      if (s.finished) {
        box.innerHTML = ctx.spectator ? "" : `<div class="dk-actions"><button id="again" class="primary big">Play again</button><button id="lobby">Lobby</button></div>`;
      } else if (!playing) {
        box.innerHTML = "";
      } else if (mine) {
        box.innerHTML = `<div class="mm-locked"><span>🔒 Locked in</span><button id="change" class="ghost">Change word</button></div>`;
      } else {
        box.innerHTML = `<form class="mm-form" autocomplete="off">
          <input id="word" maxlength="${MAX_LEN}" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="send" placeholder="Your word…" value="${esc(draft)}">
          <button class="primary" type="submit">Lock in</button></form>`;
        const inp = box.querySelector("#word");
        inp.addEventListener("input", () => { draft = inp.value; });
        box.querySelector("form").addEventListener("submit", (e) => {
          e.preventDefault();
          const why = problem(s, inp.value);
          if (why) return nudge(why);
          const w = inp.value;
          act((st) => submit(st, me, w));
        });
        if (matchMedia("(pointer: fine)").matches) inp.focus();
      }
      box.querySelector("#change")?.addEventListener("click", () => { draft = mine || ""; act((st) => unlock(st, me)); });
      box.querySelector("#again")?.addEventListener("click", () => ctx.restart(rematchPlayers(structuredClone(ctx.state))));
      box.querySelector("#lobby")?.addEventListener("click", () => ctx.backToLobby());
    }

    top.querySelector("#accept")?.addEventListener("click", () => act((st) => (accepted ? unaccept(st, me) : acceptClose(st, me))));
    top.querySelector("#giveup")?.addEventListener("click", () => act((st) => (giveArmed ? cancelGiveUp(st, me) : giveUp(st, me))));

    async function act(fn) {
      if (busy) return; busy = true;
      try { await ctx.act(fn); } catch (e) { console.error(e); } finally { busy = false; }
    }
    function nudge(msg) {
      const st = el.querySelector(".statusbar");
      if (!st) return;
      st.classList.remove("nudge"); void st.offsetWidth; st.classList.add("nudge");
      st.querySelector(".sub").innerHTML = esc(msg);
      sfx.zero(); buzz(10);
    }
  },
});

function rating(r) {
  if (r <= 1) return "First try?! Are you the same person?";
  if (r <= 2) return "Telepathic. 🔮";
  if (r <= 4) return "Seriously in sync.";
  if (r <= 7) return "Got there together.";
  return "Persistence pays off!";
}
