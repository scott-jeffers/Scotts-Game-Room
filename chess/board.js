// Board drawing shared by Classic Chess and Puzzles. Uses Dice Chess's board styles (dicechess/dicechess.css)
// so every chess mode looks the same, plus a few extras in chess/chess.css.
import { GLYPH, colorOf, typeOf } from "./engine.js";

export const G = (t) => `${GLYPH[t]}︎`; // ︎ stops iOS turning ♟ into an emoji

/**
 * o = { board, flip, last: {from,to,cap,capSq,rook,promo}|null, slide: bool (animate `last`),
 *       sel, targets: Map(to -> move), movable: Set, check: sq|-1, hint: Set (gold glow), bad: sq|-1, good: sq|-1 }
 */
export function boardHTML(o) {
  const { board, flip } = o;
  const pos = (i) => { const r = i >> 3, c = i & 7; return flip ? [7 - r, 7 - c] : [r, c]; };
  const last = o.last;
  let sq = "";
  for (let vr = 0; vr < 8; vr++) for (let vc = 0; vc < 8; vc++) {
    const i = flip ? (7 - vr) * 8 + (7 - vc) : vr * 8 + vc;
    const r = i >> 3, c = i & 7;
    const cls = [(r + c) % 2 ? "sqd" : "sql"];
    if (last && (i === last.from || i === last.to)) cls.push("last");
    if (i === o.sel) cls.push("sel");
    const t = o.targets && o.targets.get(i);
    if (t) cls.push(board[i] !== "." || t.ep ? "cap" : "mv");
    if (i === o.check) cls.push("danger");
    if (i === o.bad) cls.push("chbad");
    if (i === o.good) cls.push("chgood");
    const coords = (vc === 0 ? `<i class="rk">${8 - r}</i>` : "") + (vr === 7 ? `<i class="fl">${"abcdefgh"[c]}</i>` : "");
    sq += `<div class="sq ${cls.join(" ")}" data-i="${i}">${coords}</div>`;
  }
  let pz = "";
  const slide = o.slide ? last : null;
  for (let i = 0; i < 64; i++) {
    const ch = board[i];
    if (ch === ".") continue;
    const [vr, vc] = pos(i);
    const cls = ["pz", colorOf(ch) === 0 ? "w" : "b"];
    if (o.movable && o.movable.has(i) && i !== o.sel) cls.push("ready");
    if (o.hint && o.hint.has(i)) cls.push("glow");
    if (i === o.sel) cls.push("lift");
    let style = `left:${vc * 12.5}%;top:${vr * 12.5}%`;
    const from = slide && i === slide.to ? slide.from : slide && slide.rook && i === slide.rook.to ? slide.rook.from : -1;
    if (from >= 0) {
      const [fr, fc] = pos(from);
      style += `;--dx:${(fc - vc) * 100}%;--dy:${(fr - vr) * 100}%`;
      cls.push("slide");
      if (slide.promo && i === slide.to) cls.push("promo");
    }
    pz += `<div class="${cls.join(" ")}" style="${style}">${G(typeOf(ch))}</div>`;
  }
  if (slide && slide.cap) {
    const [vr, vc] = pos(slide.capSq);
    pz += `<div class="pz ${colorOf(slide.cap) === 0 ? "w" : "b"} poof" style="left:${vc * 12.5}%;top:${vr * 12.5}%">${G(typeOf(slide.cap))}</div>
      <div class="burst" style="left:${vc * 12.5}%;top:${vr * 12.5}%"></div>`;
  }
  return `<div class="sqs">${sq}</div><div class="pzs">${pz}</div>`;
}

/** Promotion picker over the board. Resolves to "q" | "r" | "b" | "n", or null if dismissed. */
export function pickPromotion(boardEl, color) {
  return new Promise((resolve) => {
    const div = document.createElement("div");
    div.className = "ch-promo";
    div.innerHTML = `<div class="ch-promo-box"><b>Promote to…</b><div>${["q", "r", "b", "n"].map((t) =>
      `<button data-p="${t}" class="pz-btn ${color === 0 ? "w" : "b"}">${G(t)}</button>`).join("")}</div></div>`;
    boardEl.appendChild(div);
    div.addEventListener("pointerdown", (e) => {
      e.preventDefault(); e.stopPropagation();
      const b = e.target.closest("[data-p]");
      div.remove();
      resolve(b ? b.dataset.p : null);
    });
  });
}
