// Chess hub: Classic Chess, Dice Chess and Puzzles in one place. No Firebase here.
import { modal, isMuted, setMuted } from "../shared/fx.js";
import { VERSION } from "../shared/version.js";

const app = document.getElementById("app");
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const LEVELS = [
  ["beginner", "🌱", "Beginner", "400+"], ["easy", "🙂", "Easy", "1000+"], ["medium", "🤔", "Medium", "1400+"],
  ["hard", "🔥", "Hard", "1800+"], ["expert", "🧠", "Expert", "2200+"],
];
const LV_HI = [1000, 1400, 1800, 2200, 9999];

const st = { rating: 800, solved: 0, streak: 0, ...load("chess:puzzles", {}) };
const daily = load("chess:daily", { history: {} }).history || {};
const today = daily[day(new Date())];
let streak = 0;
{
  const d = new Date();
  if (!today) d.setDate(d.getDate() - 1);
  while (daily[day(d)] === "solved") { streak++; d.setDate(d.getDate() - 1); }
}
const rush = load("chess:rush-best", 0);
const mine = LV_HI.findIndex((hi) => st.rating < hi);

const RULES = `<h2>♟️ Chess</h2>
<ul>
  <li><b>♔ Chess</b> — the regular game. Play a friend in a lobby, or add a computer player (Easy, Medium or Hard).</li>
  <li><b>🎲 Dice Chess</b> — roll a die to see which piece you have to move. Capture the king to win.</li>
  <li><b>🧩 Puzzles</b> — find the winning move. Train at your level, do the Daily, or race the clock in Rush.</li>
</ul>`;

app.innerHTML = `
  <header class="topbar">
    <a class="home" href="../" aria-label="Back to Game Room">‹ <span>Games</span></a>
    <div class="title">♟️ Chess</div>
    <div class="extra">
      <button class="icon" data-help aria-label="About">?</button>
      <button class="icon" data-mute aria-label="Sound">${isMuted() ? "🔇" : "🔊"}</button>
    </div>
  </header>
  <main class="ch-hub">
    <div class="ch-sec">Play</div>
    <div class="ch-modes">
      <a class="tile" href="classic/" style="--c1:#3f6212;--c2:#1a2e05">
        <span class="emoji">♔</span><span class="name">Chess</span><span class="meta">2 players · bots · take-backs</span>
      </a>
      <a class="tile" href="../dicechess/" style="--c1:#c2410c;--c2:#5a1e06">
        <span class="emoji">🎲</span><span class="name">Dice Chess</span><span class="meta">Roll to see which piece moves</span>
      </a>
    </div>

    <div class="ch-sec">Puzzles</div>
    <div class="ch-modes">
      <a class="tile wide" href="puzzles/?mode=daily" style="--c1:#b45309;--c2:#4a1d05">
        <span class="emoji">📅</span>
        <div><span class="name">Daily Puzzle</span><span class="meta">One a day — same for everyone</span>
          <span class="stat ${today ? "done" : ""}">${today === "solved" ? "✅ Solved today" : today ? "Tried today" : "Not played yet"}${streak ? ` · 🔥 ${streak}` : ""}</span></div>
      </a>
      <a class="tile" href="puzzles/" style="--c1:#6d28d9;--c2:#2e1065">
        <span class="emoji">🧩</span><span class="name">Train</span><span class="meta">Puzzles at your level</span>
        <span class="stat">⭐ ${st.rating}${st.solved ? ` · ${st.solved} solved` : ""}</span>
      </a>
      <a class="tile" href="puzzles/?mode=rush" style="--c1:#be123c;--c2:#4c0519">
        <span class="emoji">⚡</span><span class="name">Rush</span><span class="meta">3 minutes · 3 strikes</span>
        <span class="stat">Best ${rush}</span>
      </a>
    </div>
    <p class="muted small" style="margin:.9rem 0 0">Or pick a level:</p>
    <div class="ch-levels">${LEVELS.map(([id, e, label, r], i) =>
      `<a href="puzzles/?level=${id}" class="${i === mine ? "mine" : ""}"><b>${e}</b>${label}<small>${r}</small></a>`).join("")}</div>

    <p class="muted small ch-credit">3,500 puzzles from the free <a href="https://database.lichess.org/#puzzles" target="_blank" rel="noopener">Lichess puzzle database</a>.<br>Scott's Game Room v${VERSION}</p>
  </main>`;

app.addEventListener("click", (e) => {
  if (e.target.closest("[data-help]")) modal(RULES);
  const m = e.target.closest("[data-mute]");
  if (m) { setMuted(!isMuted()); m.textContent = isMuted() ? "🔇" : "🔊"; }
});
