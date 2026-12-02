// Back Room — drawing playing cards, Characters and items as HTML.
import { SUIT_SYM, rankLabel, CHARACTERS, ITEMS, RARITY, HANDS, UPGRADES, charStat, sellPrice, charKind, EDITIONS, FAMILIES } from "./logic.js";
import { portrait, court, chipSVG, HAND_ABBR, FAM_ABBR, TRICK_GLYPH, artBg } from "./art.js";

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Pip positions (x%, y%) inside the pip box; pips below the middle are drawn upside down.
const L = 0, M = 50, R = 100;
const PIPS = {
  2: [[M, 0], [M, 100]],
  3: [[M, 0], [M, 50], [M, 100]],
  4: [[L, 0], [R, 0], [L, 100], [R, 100]],
  5: [[L, 0], [R, 0], [M, 50], [L, 100], [R, 100]],
  6: [[L, 0], [R, 0], [L, 50], [R, 50], [L, 100], [R, 100]],
  7: [[L, 0], [R, 0], [M, 25], [L, 50], [R, 50], [L, 100], [R, 100]],
  8: [[L, 0], [R, 0], [M, 25], [L, 50], [R, 50], [M, 75], [L, 100], [R, 100]],
  9: [[L, 0], [R, 0], [L, 33.3], [R, 33.3], [M, 50], [L, 66.7], [R, 66.7], [L, 100], [R, 100]],
  10: [[L, 0], [R, 0], [M, 16.7], [L, 33.3], [R, 33.3], [L, 66.7], [R, 66.7], [M, 83.3], [L, 100], [R, 100]],
};

/** A playing card. c = { id?, r, s, upg, stone }. */
export function cardHTML(c, extra = "") {
  if (!c) return "";
  const red = c.s === "H" || c.s === "D";
  const cls = ["pc", red ? "red" : "", `s-${c.s}`, c.upg ? `u-${c.upg}` : "", c.stone ? "stone" : "", extra].filter(Boolean).join(" ");
  const id = c.id ? ` data-id="${esc(c.id)}"` : "";
  const label = c.stone ? "Stone card" : `${rankLabel(c.r)} of ${({ S: "spades", H: "hearts", D: "diamonds", C: "clubs" })[c.s]}${c.upg ? `, ${c.upg}` : ""}`;
  if (c.stone) return `<div class="${cls}"${id} role="img" aria-label="${label}"><div class="stone-mark">STONE</div></div>`;
  const sym = SUIT_SYM[c.s], rl = rankLabel(c.r);
  const idx = `<div class="idx">${rl}<small>${sym}</small></div><div class="idx br">${rl}<small>${sym}</small></div>`;
  let body;
  if (c.r === 14) body = `<div class="pips"><span class="pip ace" style="left:50%;top:50%">${sym}</span></div>`;
  else if (c.r >= 11) body = `<div class="face">${court(c.r, c.s, sym)}</div>`;
  else body = `<div class="pips">${PIPS[c.r].map(([x, y]) => `<span class="pip${y > 50 ? " flip" : ""}" style="left:${x}%;top:${y}%">${sym}</span>`).join("")}</div>`;
  return `<div class="${cls}"${id} role="img" aria-label="${label}">${idx}${body}</div>`;
}

export const RARITY_NAME = (r) => RARITY[r].name;

const shortName = (n) => n.replace(/^The /, "");
/** A small Character tile for the rack: portrait, effect badge, name plate. */
export function charTile(run, ch, i) {
  const d = CHARACTERS[ch.id];
  const st = (charStat(run, ch) || shortEffect(d.desc)).replace(/ (mult|chips)$/, "");
  const nm = shortName(d.name);
  const full = charStat(run, ch) || shortEffect(d.desc);
  const kind = charKind(ch);
  const shown = st.replace(/^x/i, "×");
  return `<div class="ch r-${d.rarity} k-${kind === "x" ? "x" : kind === "+" ? "add" : "card"}${ch.ed ? ` ed-${ch.ed}` : ""}" data-ch="${i}" role="button" tabindex="0" aria-label="${esc(d.name)}: ${esc(d.desc)}">
    <div class="art">${portrait(ch.id)}</div>
    ${st ? `<div class="eff ${effKind(full)}">${esc(shown)}</div>` : ""}
    ${ch.ed ? `<div class="edtag">${EDITIONS[ch.ed].name}</div>` : ""}
    <div class="plate${nm.length > 10 ? " long" : ""}">${esc(nm)}</div></div>`;
}
const effKind = (t) => (/^x/i.test(t) ? "x" : /chips/.test(t) ? "c" : /\$/.test(t) ? "d" : /mult/.test(t) ? "m" : "o");
/** A short effect for the tile, e.g. "+4 mult", "x2". */
export function shortEffect(desc) {
  const m = desc.match(/([+x]\$?\d+(\.\d+)?\s*(mult|chips)?)/i);
  if (!m) return "";
  return m[1].replace(/\s+/g, " ").replace(/^x(\S+) mult$/i, "x$1");
}

/** A big card for picks, offers and detail sheets. */
export function bigChar(id, extra = "", run = null, ch = null, ed = null) {
  const d = CHARACTERS[id];
  const st = run && ch ? charStat(run, ch) : "";
  ed = ed || (ch && ch.ed) || null;
  return `<div class="bigch r-${d.rarity} ${ed ? `ed-${ed}` : ""} ${extra}">
    <div class="art framed" style="--pbg:${artBg(id)}">${portrait(id)}</div>
    <div class="body">
      <div class="rr">${RARITY[d.rarity].name} · ${esc(d.arch)}</div>
      <div class="nm">${esc(d.name)}</div>
      <div class="ds">${esc(d.desc)}${ed ? `<br><b class="edline">${EDITIONS[ed].name}: ${EDITIONS[ed].desc}</b>` : ""}${st ? `<br><b class="now">Now ${esc(st)}</b>` : ""}</div>
    </div>
  </div>`;
}
export function bigItem(key, extra = "") {
  const it = ITEMS[key];
  const icon = it.kind === "tip" ? chipSVG(FAMILIES[it.fam].color, FAM_ABBR[it.fam]) : `<div class="tglyph">${TRICK_GLYPH[it.trick] || "✎"}</div>`;
  return `<div class="bigch ${it.kind} ${extra}">
    <div class="art itemart">${icon}</div>
    <div class="body">
      <div class="rr">${it.kind === "tip" ? "Tip · levels a hand" : "Trick · changes cards"}</div>
      <div class="nm">${esc(it.name)}</div>
      <div class="ds">${esc(it.desc)}</div>
    </div>
  </div>`;
}
export function itemTile(key, i) {
  const it = ITEMS[key];
  const face = it.kind === "tip" ? chipSVG(FAMILIES[it.fam].color, FAM_ABBR[it.fam]) : `<span class="tglyph">${TRICK_GLYPH[it.trick] || "✎"}</span>`;
  return `<div class="it ${it.kind}" data-it="${i}" role="button" tabindex="0" aria-label="${esc(it.name)}: ${esc(it.desc)}">${face}<small>${it.kind === "tip" ? "Tip" : "Trick"}</small></div>`;
}
export function upgradeLine(c) {
  if (!c.upg) return "";
  const u = UPGRADES[c.upg];
  return `<b>${u.name}:</b> ${esc(u.desc)}`;
}
export { sellPrice };

/** A family Tip as a chip, for the house choice and Tip packs. */
export function famChip(f, size = 52) {
  return `<span class="famchip" style="width:${size}px;height:${size}px">${chipSVG(FAMILIES[f].color, FAM_ABBR[f])}</span>`;
}
