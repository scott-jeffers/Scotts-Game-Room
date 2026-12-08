// Back Room — drawn art: Character portraits, court figures, chips. All inline SVG, no image files.

// Each regular: background hue, hat, an accessory, and a glyph on the lapel.
// hats: none fedora top bowler cap crown tiara beret beanie visor
// acc: none glasses shades monocle tie bow cigar earpiece pearls scarf
const ART = {
  regular:       { bg: "#2f6d57", skin: "#e8b48a", hat: "cap",    acc: "tie",      glyph: "♣", coat: "#3a3a46" },
  stack:         { bg: "#21507a", skin: "#c98d63", hat: "visor",  acc: "none",     glyph: "●", coat: "#1d2b3a", chips: true },
  florist:       { bg: "#8a2f4f", skin: "#f0c09a", hat: "beret",  acc: "scarf",    glyph: "♥", coat: "#d9567d" },
  jeweller:      { bg: "#7a3c1f", skin: "#e2a77d", hat: "none",   acc: "monocle",  glyph: "♦", coat: "#d1572a" },
  groundskeeper: { bg: "#2c5b2e", skin: "#b9805a", hat: "cap",    acc: "none",     glyph: "♣", coat: "#4f7a3a" },
  undertaker:    { bg: "#24232c", skin: "#d9c3b0", hat: "top",    acc: "bow",      glyph: "♠", coat: "#141418" },
  tailor:        { bg: "#5b3d78", skin: "#e8b48a", hat: "none",   acc: "glasses",  glyph: "✂", coat: "#7d5aa3" },
  twins:         { bg: "#7a5b20", skin: "#f0c09a", hat: "beanie", acc: "none",     glyph: "♦", coat: "#c98f2a", twins: true },
  landlord:      { bg: "#3b4a5c", skin: "#c98d63", hat: "bowler", acc: "tie",      glyph: "⌂", coat: "#2a3644" },
  shooter:       { bg: "#6d2a2a", skin: "#e2a77d", hat: "fedora", acc: "shades",   glyph: "→", coat: "#3a1d1d" },
  tipjar:        { bg: "#3d6b3a", skin: "#f0c09a", hat: "visor",  acc: "bow",      glyph: "$", coat: "#e9e4d4" },
  nephew:        { bg: "#2a5f74", skin: "#f3cba6", hat: "cap",    acc: "none",     glyph: "♠", coat: "#3d88a6", small: true },
  sharp:         { bg: "#4a2a5c", skin: "#e8b48a", hat: "fedora", acc: "tie",      glyph: "K", coat: "#2b1b36" },
  pitboss:       { bg: "#1f1f26", skin: "#c98d63", hat: "none",   acc: "earpiece", glyph: "♠", coat: "#0e0e12" },
  nightowl:      { bg: "#1d2550", skin: "#d9b08c", hat: "beanie", acc: "glasses",  glyph: "☾", coat: "#2f3a7a", moon: true },
  hotstreak:     { bg: "#8a3412", skin: "#f0c09a", hat: "visor",  acc: "none",     glyph: "▲", coat: "#e0601e", flame: true },
  bouncer:       { bg: "#202a22", skin: "#8a5a3c", hat: "none",   acc: "shades",   glyph: "✕", coat: "#0f1410", broad: true },
  loanshark:     { bg: "#1c3a4a", skin: "#d9c3b0", hat: "fedora", acc: "cigar",    glyph: "%", coat: "#5f6f78" },
  glasscutter:   { bg: "#2a5a70", skin: "#e2a77d", hat: "none",   acc: "glasses",  glyph: "◇", coat: "#9fd3e8" },
  banker:        { bg: "#22402f", skin: "#e8b48a", hat: "top",    acc: "monocle",  glyph: "$", coat: "#1b1b22" },
  collector:     { bg: "#5c4a2a", skin: "#c98d63", hat: "bowler", acc: "glasses",  glyph: "▲", coat: "#8a6a3a" },
  counter:       { bg: "#2a2a3d", skin: "#f0c09a", hat: "none",   acc: "glasses",  glyph: "A", coat: "#41415e" },
  society:       { bg: "#5a1d3a", skin: "#f3cba6", hat: "tiara",  acc: "pearls",   glyph: "♛", coat: "#8f2b5c" },
  mason:         { bg: "#4a4a4f", skin: "#c98d63", hat: "cap",    acc: "none",     glyph: "◼", coat: "#7a7a80", broad: true },
  bottom:        { bg: "#3a2a1f", skin: "#c98d63", hat: "visor",  acc: "cigar",    glyph: "2", coat: "#5a3a26" },
  shortdeck:     { bg: "#2f3a5a", skin: "#e2a77d", hat: "beret",  acc: "none",     glyph: "4", coat: "#4a5a8a" },
  lastcall:      { bg: "#4a1f1f", skin: "#d9b08c", hat: "none",   acc: "bow",      glyph: "⌛", coat: "#e9e4d4" },
  duchess:       { bg: "#4a2a6a", skin: "#f3cba6", hat: "tiara",  acc: "pearls",   glyph: "♦", coat: "#7a4aa8" },
  syndicate:     { bg: "#1f1f1f", skin: "#c98d63", hat: "fedora", acc: "tie",      glyph: "3", coat: "#2a2a2a", trio: true },
  conductor:     { bg: "#5a2a1f", skin: "#e8b48a", hat: "cap",    acc: "bow",      glyph: "♪", coat: "#8a1f2a" },
  royals:        { bg: "#6a5016", skin: "#f0c09a", hat: "crown",  acc: "none",     glyph: "♚", coat: "#a8261f" },
  purist:        { bg: "#e4dccb", skin: "#e8b48a", hat: "none",   acc: "glasses",  glyph: "✓", coat: "#f4efe2" },
  matchmaker:    { bg: "#7a2f5a", skin: "#f3cba6", hat: "beret",  acc: "pearls",   glyph: "♥", coat: "#c84a7a" },
  heiress:       { bg: "#3a1f4a", skin: "#f3cba6", hat: "tiara",  acc: "pearls",   glyph: "♦", coat: "#e9e4d4" },
  bookie:        { bg: "#3a4a2a", skin: "#c98d63", hat: "bowler", acc: "cigar",    glyph: "2", coat: "#6b7a3a" },
  godfather:     { bg: "#14110f", skin: "#d9c3b0", hat: "fedora", acc: "bow",      glyph: "♛", coat: "#1b1b1f", broad: true },
  marathoner:    { bg: "#1f6b4f", skin: "#8a5a3c", hat: "visor",  acc: "none",     glyph: "→", coat: "#2fae74" },
  climber:       { bg: "#3a5a7a", skin: "#e2a77d", hat: "beanie", acc: "shades",   glyph: "▲", coat: "#d1572a" },
  courtier:      { bg: "#5a3a12", skin: "#f0c09a", hat: "beret",  acc: "scarf",    glyph: "Q", coat: "#2a5a8a" },
  tycoon:        { bg: "#123a2b", skin: "#e8b48a", hat: "top",    acc: "cigar",    glyph: "$", coat: "#1b1b22", broad: true },
};
const FALLBACK = { bg: "#2f6d57", skin: "#e8b48a", hat: "none", acc: "none", glyph: "?", coat: "#333" };

function hat(type, cx, top, w) {
  const h = w * 0.5;
  switch (type) {
    case "fedora": return `<path d="M${cx - w * .78} ${top + h * .55} Q${cx} ${top + h * .8} ${cx + w * .78} ${top + h * .55} L${cx + w * .55} ${top + h * .5} L${cx + w * .45} ${top - h * .25} Q${cx} ${top - h * .05} ${cx - w * .45} ${top - h * .25} L${cx - w * .55} ${top + h * .5}Z" fill="#1d1a17"/><rect x="${cx - w * .5}" y="${top + h * .25}" width="${w}" height="${h * .18}" fill="#8a2f2f"/>`;
    case "top": return `<rect x="${cx - w * .42}" y="${top - h * .95}" width="${w * .84}" height="${h * 1.4}" rx="2" fill="#141414"/><rect x="${cx - w * .72}" y="${top + h * .38}" width="${w * 1.44}" height="${h * .16}" rx="2" fill="#141414"/><rect x="${cx - w * .42}" y="${top + h * .12}" width="${w * .84}" height="${h * .14}" fill="#7a1f2a"/>`;
    case "bowler": return `<path d="M${cx - w * .5} ${top + h * .45} Q${cx - w * .5} ${top - h * .6} ${cx} ${top - h * .62} Q${cx + w * .5} ${top - h * .6} ${cx + w * .5} ${top + h * .45}Z" fill="#20180f"/><rect x="${cx - w * .66}" y="${top + h * .38}" width="${w * 1.32}" height="${h * .16}" rx="3" fill="#20180f"/>`;
    case "cap": return `<path d="M${cx - w * .5} ${top + h * .5} Q${cx - w * .5} ${top - h * .45} ${cx} ${top - h * .45} Q${cx + w * .5} ${top - h * .45} ${cx + w * .5} ${top + h * .5}Z" fill="#3f4f63"/><path d="M${cx + w * .1} ${top + h * .42} L${cx + w * .9} ${top + h * .55} L${cx + w * .45} ${top + h * .62}Z" fill="#2c394a"/>`;
    case "visor": return `<rect x="${cx - w * .5}" y="${top + h * .18}" width="${w}" height="${h * .2}" fill="#1f6b4f"/><path d="M${cx - w * .55} ${top + h * .38} L${cx + w * .55} ${top + h * .38} L${cx + w * .4} ${top + h * .65} L${cx - w * .4} ${top + h * .65}Z" fill="#2fae74" opacity=".85"/>`;
    case "crown": return `<path d="M${cx - w * .45} ${top + h * .5} L${cx - w * .5} ${top - h * .45} L${cx - w * .22} ${top - h * .05} L${cx} ${top - h * .6} L${cx + w * .22} ${top - h * .05} L${cx + w * .5} ${top - h * .45} L${cx + w * .45} ${top + h * .5}Z" fill="#f0c75a" stroke="#a87b1f" stroke-width="1"/><circle cx="${cx}" cy="${top + h * .2}" r="${w * .07}" fill="#c8242f"/>`;
    case "tiara": return `<path d="M${cx - w * .42} ${top + h * .42} Q${cx} ${top - h * .45} ${cx + w * .42} ${top + h * .42}" fill="none" stroke="#e9eef5" stroke-width="${w * .09}"/><circle cx="${cx}" cy="${top - h * .02}" r="${w * .08}" fill="#8fd3ff"/>`;
    case "beret": return `<ellipse cx="${cx - w * .08}" cy="${top + h * .15}" rx="${w * .6}" ry="${h * .38}" fill="#b3243c"/><circle cx="${cx}" cy="${top - h * .25}" r="${w * .06}" fill="#b3243c"/>`;
    case "beanie": return `<path d="M${cx - w * .5} ${top + h * .55} Q${cx - w * .5} ${top - h * .55} ${cx} ${top - h * .55} Q${cx + w * .5} ${top - h * .55} ${cx + w * .5} ${top + h * .55}Z" fill="#c98f2a"/><rect x="${cx - w * .52}" y="${top + h * .32}" width="${w * 1.04}" height="${h * .26}" rx="3" fill="#a3721c"/>`;
    default: return "";
  }
}
function acc(type, cx, cy, r, skin) {
  const ey = cy - r * .05;
  switch (type) {
    case "glasses": return `<g fill="none" stroke="#1a1a1a" stroke-width="${r * .12}"><circle cx="${cx - r * .38}" cy="${ey}" r="${r * .26}"/><circle cx="${cx + r * .38}" cy="${ey}" r="${r * .26}"/><path d="M${cx - r * .12} ${ey}H${cx + r * .12}"/></g>`;
    case "shades": return `<path d="M${cx - r * .7} ${ey - r * .12} H${cx + r * .7} L${cx + r * .62} ${ey + r * .2} Q${cx + r * .38} ${ey + r * .38} ${cx + r * .1} ${ey + r * .16} H${cx - r * .1} Q${cx - r * .38} ${ey + r * .38} ${cx - r * .62} ${ey + r * .2}Z" fill="#0d0d0d"/>`;
    case "monocle": return `<circle cx="${cx + r * .38}" cy="${ey}" r="${r * .27}" fill="#cfe8ff" fill-opacity=".35" stroke="#d4a64a" stroke-width="${r * .1}"/><path d="M${cx + r * .62} ${ey + r * .1} Q${cx + r * .9} ${cy + r * .9} ${cx + r * .7} ${cy + r * 1.4}" fill="none" stroke="#d4a64a" stroke-width="${r * .05}"/>`;
    case "cigar": return `<rect x="${cx + r * .15}" y="${cy + r * .45}" width="${r * .85}" height="${r * .16}" rx="${r * .06}" fill="#6b3e1f"/><circle cx="${cx + r * 1.02}" cy="${cy + r * .53}" r="${r * .08}" fill="#ff7a2a"/>`;
    case "earpiece": return `<path d="M${cx + r * .95} ${cy + r * .05} q${r * .2} ${r * .5} ${-r * .1} ${r * 1.4}" fill="none" stroke="#9aa3ad" stroke-width="${r * .08}"/><circle cx="${cx + r * .95}" cy="${cy}" r="${r * .1}" fill="#9aa3ad"/>`;
    default: return "";
  }
}
function face(cx, cy, r, skin) {
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${skin}"/><path d="M${cx - r} ${cy} A${r} ${r} 0 0 0 ${cx + r} ${cy}" fill="#000" opacity=".07"/>
    <circle cx="${cx - r * .38}" cy="${cy - r * .05}" r="${r * .09}" fill="#1a1a1a"/><circle cx="${cx + r * .38}" cy="${cy - r * .05}" r="${r * .09}" fill="#1a1a1a"/>
    <path d="M${cx - r * .28} ${cy + r * .45} Q${cx} ${cy + r * .6} ${cx + r * .28} ${cy + r * .45}" fill="none" stroke="#7a3b2a" stroke-width="${r * .08}" stroke-linecap="round"/>`;
}
function bust(a, cx, base, s, uid) {
  // s = scale (1 = full). Shoulders + neck + head + hat + accessory + lapel glyph.
  const r = 15 * s * (a.small ? .85 : 1), sw = (a.broad ? 40 : 33) * s * (a.small ? .85 : 1);
  const cy = base - sw * .95 - r * .55;
  const coat = a.coat;
  let out = `<path d="M${cx - sw} ${base} Q${cx - sw} ${base - sw * .9} ${cx} ${base - sw * .95} Q${cx + sw} ${base - sw * .9} ${cx + sw} ${base}Z" fill="${coat}"/>
    <path d="M${cx - sw * .28} ${base - sw * .9} L${cx} ${base - sw * .35} L${cx + sw * .28} ${base - sw * .9}Z" fill="#f4efe2" opacity=".92"/>`;
  if (a.acc === "tie") out += `<path d="M${cx - 3 * s} ${base - sw * .85} L${cx + 3 * s} ${base - sw * .85} L${cx + 4 * s} ${base - sw * .38} L${cx} ${base - sw * .3} L${cx - 4 * s} ${base - sw * .38}Z" fill="#a8261f"/>`;
  if (a.acc === "bow") out += `<path d="M${cx} ${base - sw * .8} l${-7 * s} ${-4 * s} v${8 * s}Z M${cx} ${base - sw * .8} l${7 * s} ${-4 * s} v${8 * s}Z" fill="#a8261f"/>`;
  if (a.acc === "scarf") out += `<path d="M${cx - sw * .45} ${base - sw * .9} Q${cx} ${base - sw * .55} ${cx + sw * .45} ${base - sw * .9} L${cx + sw * .3} ${base - sw * .4} L${cx + sw * .1} ${base - sw * .5}Z" fill="#f2d533"/>`;
  if (a.acc === "pearls") out += [-.4, -.2, 0, .2, .4].map((k) => `<circle cx="${cx + k * sw * .6}" cy="${base - sw * .86 + Math.abs(k) * -6 * s + 6 * s}" r="${2.2 * s}" fill="#fff"/>`).join("");
  out += `<rect x="${cx - r * .35}" y="${cy + r * .7}" width="${r * .7}" height="${r * .6}" fill="${a.skin}"/>`;
  out += face(cx, cy, r, a.skin);
  out += acc(a.acc, cx, cy, r, a.skin);
  out += hat(a.hat, cx, cy - r * .95, r * 2);
  return out;
}

/** The backdrop colour behind a portrait. */
export const artBg = (id) => (ART[id] || FALLBACK).bg;

/** A portrait as an SVG string. w×h viewBox 64×80. */
export function portrait(id) {
  const a = ART[id] || FALLBACK;
  const uid = `p-${id}`;
  let figs;
  if (a.twins) figs = bust(a, 20, 80, .82, uid) + bust({ ...a, bg: a.bg }, 44, 80, .82, uid);
  else if (a.trio) figs = bust(a, 14, 76, .62, uid) + bust(a, 50, 76, .62, uid) + bust(a, 32, 80, .8, uid);
  else figs = bust(a, 32, 80, 1, uid);
  const extra = a.moon ? `<circle cx="51" cy="14" r="7" fill="#f4e7b0"/><circle cx="54" cy="12" r="6" fill="${a.bg}"/>`
    : a.flame ? `<path d="M50 24 q-8 -8 0 -18 q2 8 6 8 q2 -4 1 -8 q8 8 1 18Z" fill="#ffcc33"/><path d="M51 22 q-4 -4 0 -9 q3 5 3 9Z" fill="#ff4d2a"/>`
    : a.chips ? [0, 1, 2, 3].map((i) => `<ellipse cx="52" cy="${24 - i * 4}" rx="7" ry="2.6" fill="${i % 2 ? "#c8242f" : "#f4efe2"}" stroke="#0004" stroke-width=".6"/>`).join("") : "";
  return `<svg viewBox="0 0 64 80" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs><radialGradient id="g-${uid}" cx="50%" cy="28%" r="80%"><stop offset="0" stop-color="${a.bg}" stop-opacity="1"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></radialGradient></defs>
    <rect width="64" height="80" fill="${a.bg}"/><rect width="64" height="80" fill="url(#g-${uid})"/>
    <g opacity=".14" fill="#fff">${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => `<rect x="${i * 9 - 4}" y="0" width="3" height="80"/>`).join("")}</g>
    ${extra}${figs}
    <text x="8" y="16" font-family="Georgia,serif" font-weight="700" font-size="11" fill="#fff" opacity=".9">${a.glyph}</text>
  </svg>`;
}

/** Court figure for J/Q/K, drawn mirrored like a real card. */
export function court(rank, suit, sym) {
  const red = suit === "H" || suit === "D";
  const ink = red ? "#c8242f" : "#1b1b1f";
  const robe = red ? "#c8242f" : "#1f3f8f";
  const trim = "#d4a64a";
  const headwear = rank === 13
    ? `<path d="M12 11 L13 4 L16 8 L20 3 L24 8 L27 4 L28 11Z" fill="${trim}" stroke="${ink}" stroke-width=".6"/>`
    : rank === 12
    ? `<path d="M13 11 Q20 2 27 11" fill="none" stroke="${trim}" stroke-width="2"/><circle cx="20" cy="6" r="1.4" fill="${ink}"/>`
    : `<path d="M12 11 Q20 3 28 11Z" fill="${robe}"/><path d="M26 9 Q31 6 30 2" fill="none" stroke="${trim}" stroke-width="1.2"/>`;
  const half = `<g>
    <path d="M6 30 Q6 20 20 19 Q34 20 34 30Z" fill="${robe}"/>
    <path d="M14 30 L20 20 L26 30Z" fill="#fbf7ee"/>
    <path d="M6 30 Q6 20 20 19 Q34 20 34 30" fill="none" stroke="${ink}" stroke-width=".6"/>
    <circle cx="20" cy="14" r="5" fill="#f3d2b0" stroke="${ink}" stroke-width=".5"/>
    ${headwear}
    <text x="20" y="28.5" text-anchor="middle" font-size="6" fill="${ink}">${sym}</text>
  </g>`;
  return `<svg viewBox="0 0 40 60" aria-hidden="true">${half}<g transform="rotate(180 20 30)">${half}</g><path d="M2 30 H38" stroke="${ink}" stroke-width=".5" opacity=".5"/></svg>`;
}

/** A poker chip (for Tips and money). */
export function chipSVG(fill, label = "", ring = "#f4efe2") {
  const dashes = [0, 1, 2, 3, 4, 5].map((i) => `<rect x="18.5" y="1" width="3" height="7" fill="${ring}" transform="rotate(${i * 60} 20 20)"/>`).join("");
  return `<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="19" fill="${fill}"/>${dashes}
    <circle cx="20" cy="20" r="12.5" fill="none" stroke="${ring}" stroke-width="1" stroke-dasharray="2 2" opacity=".8"/>
    <circle cx="20" cy="20" r="11" fill="${fill}"/><circle cx="20" cy="20" r="19" fill="none" stroke="#0005" stroke-width="1"/>
    ${label ? `<text x="20" y="24.5" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-weight="900" font-size="12" fill="${ring}">${label}</text>` : ""}</svg>`;
}

export const FAM_ABBR = { pairs: "2", sets: "3+", straights: "STR", flushes: "FL", high: "HC" };
export const HAND_ABBR = { high: "HC", pair: "PR", twopair: "2P", trips: "3K", straight: "ST", flush: "FL", full: "FH", quads: "4K", sflush: "SF", five: "5K" };
export const TRICK_GLYPH = { hearts: "♥", diamonds: "♦", clubs: "♣", spades: "♠", copy: "⧉", burn: "✂", rankup: "↑", gold: "$", glass: "◇", steel: "▣", lucky: "☘", wild: "✱", stone: "◼", demote: "↓", mirror: "⇄", pawn: "¤" };
