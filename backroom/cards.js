// Back Room — drawing playing cards, Characters and items as HTML.
import { SUIT_SYM, rankLabel, CHARACTERS, ITEMS, RARITY, HANDS, UPGRADES, charStat, sellPrice } from "./logic.js";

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
  else if (c.r >= 11) body = `<div class="face"><i class="a">${sym}</i><b>${rl}</b><i class="b">${sym}</i></div>`;
  else body = `<div class="pips">${PIPS[c.r].map(([x, y]) => `<span class="pip${y > 50 ? " flip" : ""}" style="left:${x}%;top:${y}%">${sym}</span>`).join("")}</div>`;
  return `<div class="${cls}"${id} role="img" aria-label="${label}">${idx}${body}</div>`;
}

export const RARITY_NAME = (r) => RARITY[r].name;

/** A small Character tile for the rack. */
export function charTile(run, ch, i) {
  const d = CHARACTERS[ch.id];
  const st = charStat(run, ch);
  return `<div class="ch r-${d.rarity}" data-ch="${i}" role="button" tabindex="0" aria-label="${esc(d.name)}: ${esc(d.desc)}">
    <div class="nm">${esc(d.name)}</div><div class="st">${esc(st || shortEffect(d.desc))}</div></div>`;
}
/** A short effect for the tile, e.g. "+4 mult", "x2 pair". */
export function shortEffect(desc) {
  const m = desc.match(/([+x]\$?\d+(\.\d+)?\s*(mult|chips)?)/i);
  return m ? m[1].replace(/\s+/g, " ") : "";
}

/** A big card for picks, offers and detail sheets. */
export function bigChar(id, extra = "", run = null, ch = null) {
  const d = CHARACTERS[id];
  const st = run && ch ? charStat(run, ch) : "";
  return `<div class="bigch r-${d.rarity} ${extra}">
    <div class="rr">${RARITY[d.rarity].name} · ${esc(d.arch)}</div>
    <div class="nm">${esc(d.name)}</div>
    <div class="ds">${esc(d.desc)}${st ? `<br><b style="color:var(--rc)">Now: ${esc(st)}</b>` : ""}</div>
  </div>`;
}
export function bigItem(key, extra = "") {
  const it = ITEMS[key];
  return `<div class="bigch ${it.kind} ${extra}">
    <div class="rr">${it.kind === "tip" ? "Tip · levels a hand" : "Trick · changes cards"}</div>
    <div class="nm">${esc(it.name)}</div>
    <div class="ds">${esc(it.desc)}</div>
  </div>`;
}
export function itemTile(key, i) {
  const it = ITEMS[key];
  const ico = it.kind === "tip" ? "▲" : "✎";
  const nm = it.kind === "tip" ? HANDS[it.hand].name.replace("Three of a Kind", "Trips").replace("Four of a Kind", "Quads") : it.name;
  return `<div class="it ${it.kind}" data-it="${i}" role="button" tabindex="0" aria-label="${esc(it.name)}"><span><span class="ico">${ico}</span>${esc(nm)}</span></div>`;
}
export function upgradeLine(c) {
  if (!c.upg) return "";
  const u = UPGRADES[c.upg];
  return `<b>${u.name}:</b> ${esc(u.desc)}`;
}
export { sellPrice };
