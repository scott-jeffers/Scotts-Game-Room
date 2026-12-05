// Shared bits for every trivia mode: categories, loading the question bank,
// building answer choices, scoring and the question card markup.
// (esc is defined here rather than imported from room.js so solo play doesn't need Firebase to load.)
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const CATS = {
  geo:   { name: "Geography",        emoji: "🌍", c1: "#1e88e5", c2: "#0d3c78" },
  hist:  { name: "History",          emoji: "🏛️", c1: "#c2410c", c2: "#5a1e06" },
  sci:   { name: "Science & Nature", emoji: "🔬", c1: "#16a34a", c2: "#0b4a24" },
  art:   { name: "Art & Books",      emoji: "🎨", c1: "#db2777", c2: "#5e0f35" },
  film:  { name: "Movies, TV & Games",      emoji: "🎬", c1: "#7c3aed", c2: "#341670" },
  music: { name: "Music",            emoji: "🎵", c1: "#0891b2", c2: "#063d4d" },
  sport: { name: "Sports",           emoji: "⚽", c1: "#ca8a04", c2: "#523703" },
  food:  { name: "Food & Drink",     emoji: "🍕", c1: "#e11d48", c2: "#5c0a1f" },
};
export const CAT_IDS = Object.keys(CATS);

/** Resolve a path inside trivia/ whether we're in trivia/ or trivia/party/. */
const BASE = new URL("./", import.meta.url);
const cache = {};
async function getJson(file) {
  if (!cache[file]) {
    // The data changes once a night; a date-based query string busts stale caches.
    const v = new Date().toISOString().slice(0, 10);
    cache[file] = fetch(new URL(`data/${file}?v=${v}`, BASE)).then((r) => {
      if (!r.ok) throw new Error(`Couldn't load ${file} (${r.status})`);
      return r.json();
    });
  }
  return cache[file];
}
export const loadMeta = () => getJson("meta.json");
export const loadDaily = () => getJson("daily.json");
export async function loadCats(ids = CAT_IDS) {
  const files = await Promise.all(ids.map((c) => getJson(`${c}.json`).catch(() => ({ questions: [] }))));
  return files.flatMap((f) => f.questions);
}

// ---------- randomness
export function rng(seed = Math.random() * 2 ** 32) {
  let a = typeof seed === "string" ? hash(seed) : seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function hash(s) { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }
export function shuffle(a, r = Math.random) { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

/** Turn a bank question into a playable one: { ...q, choices: [...], ans: index }. */
export function prepare(q, r = Math.random) {
  const n = q.n || 4;
  const wrong = shuffle(q.w, r).slice(0, n - 1);
  let choices = shuffle([q.a, ...wrong], r);
  if (q.sort) choices = choices.sort((x, y) => +x - +y);
  const out = { id: q.id, c: q.c, d: q.d, q: q.q, choices, ans: choices.indexOf(q.a) };
  if (q.img) out.img = q.img;
  if (q.ai && q.wi) {
    // Picture answers (e.g. two mountains): keep each picture with its label after shuffling.
    const byLabel = new Map([[q.a, q.ai], ...q.w.map((w, i) => [w, q.wi[i]])]);
    const ci = choices.map((c) => byLabel.get(c));
    if (ci.every(Boolean)) out.ci = ci;
  }
  if (q.src) out.src = q.src;
  if (q.note) out.note = q.note;
  if (q.f) out.f = q.f;
  if (q.ni) out.ni = 1;
  return out;
}

/**
 * Pick `count` questions from `bank`: difficulty ramps easy → hard, categories and
 * templates are spread out, and recently seen questions are avoided when possible.
 */
// Question types that count as one when balancing (a template and its reverse, or one sport's templates).
const TYPE_GROUP = { "sport-stadium": "soccer", "sport-stadium-rev": "soccer", "sport-worldcup": "soccer" };
export const typeKey = (q) => TYPE_GROUP[q.t] || q.t.replace(/-rev$/, "");
export function pickSet(bank, count, { cats = null, seen = new Set(), r = Math.random, ramp = true } = {}) {
  let pool = bank.filter((q) => !cats || cats.includes(q.c));
  const fresh = pool.filter((q) => !seen.has(q.id));
  if (fresh.length >= count * 3) pool = fresh;
  pool = shuffle(pool, r);
  // Balanced: choose a category evenly, then a question type evenly within it, then a question.
  // Picking straight from the pool would favour whatever has the most questions (one big
  // category, or one big template such as "which club plays at this stadium").
  const byCat = new Map();
  for (const q of pool) {
    if (!byCat.has(q.c)) byCat.set(q.c, new Map());
    const t = byCat.get(q.c);
    const k = typeKey(q);
    if (!t.has(k)) t.set(k, []);
    t.get(k).push(q);
  }
  const out = [];
  const lastT = [];
  const catCount = {}, typeCount = {};
  const nCats = byCat.size || 1;
  const perCat = nCats === 1 ? count : Math.ceil(count / Math.min(4, nCats)) + 1;
  const pickFrom = (list, n) => list[Math.floor(r() * n)];
  for (let i = 0; i < count; i++) {
    const want = !ramp ? 0 : i < count * 0.3 ? 1 : i < count * 0.7 ? 2 : 3;
    const okQ = (q, strict) => !out.includes(q) && (!strict || !want || q.d === want);
    let chosen = null;
    for (const strict of [true, false]) {
      // categories with the fewest picks so far come first; ties broken at random
      const catOrder = shuffle([...byCat.keys()], r).filter((c) => (catCount[c] || 0) < perCat)
        .sort((a, b) => (catCount[a] || 0) - (catCount[b] || 0));
      for (const c of catOrder) {
        const types = shuffle([...byCat.get(c).keys()], r)
          .filter((t) => !lastT.includes(t) && byCat.get(c).get(t).some((q) => okQ(q, strict)))
          .sort((a, b) => (typeCount[a] || 0) - (typeCount[b] || 0));
        if (!types.length) continue;
        const qs = byCat.get(c).get(types[0]).filter((q) => okQ(q, strict));
        chosen = pickFrom(qs, qs.length);
        break;
      }
      if (chosen) break;
    }
    const q = chosen || pool.find((x) => !out.includes(x));
    if (!q) break;
    out.push(q); catCount[q.c] = (catCount[q.c] || 0) + 1; typeCount[typeKey(q)] = (typeCount[typeKey(q)] || 0) + 1;
    lastT.push(typeKey(q)); if (lastT.length > 3) lastT.shift();
  }
  return out;
}

// ---------- scoring
export const TIME_LIMIT = 20000;
/** 500 for a right answer, up to +500 for speed, +100 per answer in a streak (max +500). */
export function points(correct, ms, limit = TIME_LIMIT, streak = 1) {
  if (!correct) return 0;
  const speed = Math.max(0, Math.min(1, 1 - ms / limit));
  return 500 + Math.round(speed * 500 / 10) * 10 + 100 * Math.min(5, Math.max(0, streak - 1));
}

// ---------- seen questions (so solo play keeps feeling new)
const SEEN_KEY = "trivia:seen";
export function getSeen() { try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || "[]")); } catch { return new Set(); } }
export function markSeen(ids) {
  try {
    const s = [...getSeen(), ...ids];
    localStorage.setItem(SEEN_KEY, JSON.stringify([...new Set(s)].slice(-2500)));
  } catch {}
}

// ---------- markup
export const LETTERS = ["A", "B", "C", "D"];
export function catPill(c) {
  const k = CATS[c] || { name: c, emoji: "❓" };
  return `<span class="catpill" style="--c1:${k.c1};--c2:${k.c2}">${k.emoji} ${esc(k.name)}</span>`;
}
export const DIFF = { 1: "Easy", 2: "Medium", 3: "Hard" };

/** Preload an image; resolves (true/false) when done or after `ms`. */
export function preload(src, ms = 4000) {
  if (!src) return Promise.resolve(true);
  return new Promise((res) => {
    const im = new Image(); let done = false;
    const fin = (ok) => { if (!done) { done = true; res(ok); } };
    im.onload = () => fin(true); im.onerror = () => fin(false);
    setTimeout(() => fin(false), ms);
    im.src = src;
  });
}

/** Preload every picture a question uses (main image + answer pictures). Resolves true only if all loaded. */
export async function preloadQ(q, ms = 5000) {
  if (!q) return true;
  const all = [q.img, ...(q.ci || [])].filter(Boolean);
  const res = await Promise.all(all.map((u) => preload(u, ms)));
  return res.every(Boolean);
}

/** Answer button markup shared by solo and party. extra = html appended inside the button. */
export function choiceBtn(q, c, i, cls, disabled, extra = "") {
  const pic = q.ci && q.ci[i];
  return `<button class="choice ${cls} ${pic ? "has-pic" : ""}" data-i="${i}" ${disabled ? "disabled" : ""}>
    ${pic ? `<span class="cpic ${/Flag/i.test(pic) ? "flag" : ""}"><img src="${esc(pic)}" alt="" draggable="false">${extra}</span>` : ""}
    <span class="crow"><span class="let">${q.choices.length === 2 ? (i ? "B" : "A") : LETTERS[i]}</span><span class="txt">${esc(c)}</span>${pic ? "" : extra}</span>
  </button>`;
}

/** Wikipedia link shown after a question is answered. */
export function learnMore(q) {
  if (!q.src) return "";
  const title = decodeURIComponent(q.src.split("/wiki/")[1] || "").replace(/_/g, " ");
  return `<a class="learn" href="${esc(q.src)}" target="_blank" rel="noopener">📖 ${esc(title || "Read more")} on Wikipedia ↗</a>`;
}

/** Shorten a player name for chips. */
export const initials = (name) => {
  const n = String(name || "?").replace(/^🤖\s*/, "");
  return (n.match(/\p{L}|\p{N}/gu) || ["?"]).slice(0, 2).join("").toUpperCase();
};

export const localDate = (d = new Date()) => {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
};
export const prettyDate = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });

// ---------- "Did you know?" + player feedback
/** The fun fact shown after answering (from the start of the Wikipedia article). */
export function factLine(q) {
  return q.f ? `<div class="fact ${q.f.length > 150 ? "long" : ""}">💡 ${esc(q.f)}</div>` : "";
}

let fbMod = null;
function fb() {
  if (!fbMod) fbMod = import("../shared/firebase.js").then(async (m) => ({ ...m, user: await m.getUser() }));
  return fbMod;
}
/**
 * Record what happened so the nightly job can learn: k = "a" (answered; ok = right/wrong),
 * "up" / "down" (liked / didn't), "flag" (looks wrong). Fire-and-forget; never blocks play.
 */
export function logEvent(qid, k, ok) {
  if (!qid) return;
  fb().then((f) => f.push(f.ref(f.db, `trivia-feedback/d-${localDate()}`), {
    q: String(qid).slice(0, 80), k, ...(k === "a" ? { ok: ok ? 1 : 0 } : {}), at: Date.now(),
  })).catch(() => {});
}

const VOTED_KEY = "trivia:voted";
const voted = () => { try { return JSON.parse(localStorage.getItem(VOTED_KEY) || "{}"); } catch { return {}; } };
/** 👍 👎 🚩 row under a revealed question, plus the Wikipedia link. */
export function afterRow(q) {
  const v = voted()[q.id];
  const b = (k, label, title) => `<button class="fbk ${v === k ? "on" : ""}" data-fb="${k}" data-q="${esc(q.id)}" title="${title}" ${v ? "disabled" : ""}>${label}</button>`;
  return `<div class="after">${learnMore(q)}<span class="fbks">${b("up", "👍", "Good question")}${b("down", "👎", "Not a fun one")}${b("flag", "🚩", "This looks wrong")}</span></div>`;
}
/** One delegated listener per container for the feedback buttons. */
export function bindFeedback(root, onDone) {
  if (root._fbBound) return;
  root._fbBound = true;
  root.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-fb]");
    if (!btn || btn.disabled) return;
    const id = btn.dataset.q, k = btn.dataset.fb;
    const all = voted(); all[id] = k;
    try { localStorage.setItem(VOTED_KEY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-3000)))); } catch {}
    logEvent(id, k);
    btn.closest(".fbks")?.querySelectorAll("[data-fb]").forEach((x) => { x.disabled = true; x.classList.toggle("on", x === btn); });
    if (onDone) onDone(k);
  });
}
