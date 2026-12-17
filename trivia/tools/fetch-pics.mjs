#!/usr/bin/env node
// Downloads the pictures for hand-written questions into trivia/pics/ so they're served from our own site.
//   node trivia/tools/fetch-pics.mjs
//
// A curated question asks for a picture with `pic`:
//   "pic": "Sagrada Família"          → the lead image of that English Wikipedia article
//   "pic": "File:Mona Lisa.jpg"       → that exact file on Wikimedia Commons
// Only freely licensed files on Wikimedia Commons are used (never Wikipedia's local "fair use" images).
// Each picture is saved as a JPEG up to 640px as pics/<hash>.jpg (the name doesn't give the answer away) and
// credited in pics/credits.json, which the Photo credits page lists. Pictures already fetched are kept.
// Questions whose picture can't be found are listed in pics/missing.json and left out of the game.
//
// Picture packs (trivia/curated/packs/) can also use other free sources:
//   "pic": "met:436535" | "aic:27992" | "cma:94979" | "inat:12345" | "loc:…"  → URL + credit from tools/harvest/sources.json
//   "pic": "sat:Venice@12" or "sat:@45.43,12.33,12"  → Sentinel-2 cloudless 2016 view (EOX, CC BY 4.0) around that spot
//   "pic": "shape:c-ITA"                              → an outline drawn from Natural Earth (public domain), tools/harvest/shapes/
// tools/harvest/ is only needed until each picture has been fetched once; pictures already in pics/ are kept.
import { readFile, writeFile, mkdir, access, readdir, unlink, stat, open } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { copyFile } from "node:fs/promises";
import { promisify } from "node:util";
import { loadCurated, picKey, userAgent } from "./generate.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PICS = join(HERE, "..", "pics");
const CREDITS = join(PICS, "credits.json");
const MISSING = join(PICS, "missing.json");
const UA = userAgent("picture fetcher");
const WIDTH = 500; // Commons serves standard thumbnail widths; bigger ones get rounded up to 960
const NON_FREE = /fair use|non-free|copyrighted|all rights reserved/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exists = (p) => access(p).then(() => true, () => false);
const plain = (html) => String(html || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

async function api(host, params) {
  const url = `https://${host}/w/api.php?` + new URLSearchParams({ format: "json", formatversion: "2", origin: "*", ...params });
  for (let i = 0; i < 4; i++) {
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (res?.ok) return res.json();
    await sleep(2000 * (i + 1));
  }
  throw new Error(`${host} API failed`);
}

/** Wikipedia article title → its lead image's file name (or null). Follows redirects. */
async function leadImage(title) {
  const j = await api("en.wikipedia.org", { action: "query", prop: "pageimages", piprop: "name", titles: title, redirects: "1" });
  const p = j.query?.pages?.[0];
  return p?.pageimage ? `File:${p.pageimage}` : null;
}

/** Commons file → { url, author, license, licenseUrl, page } or null if it isn't a free file on Commons. */
async function commonsInfo(file) {
  const j = await api("commons.wikimedia.org", { action: "query", prop: "imageinfo", titles: file, redirects: "1",
    iiprop: "url|extmetadata|mime", iiurlwidth: String(WIDTH) });
  const p = j.query?.pages?.[0];
  const ii = p?.imageinfo?.[0];
  if (!ii || p.missing) return null;
  const m = ii.extmetadata || {};
  const license = plain(m.LicenseShortName?.value);
  if (!license || NON_FREE.test(license) || NON_FREE.test(plain(m.UsageTerms?.value))) return null;
  if (!/^image\/(jpeg|png|webp|svg\+xml|gif|tiff)$/.test(ii.mime)) return null;
  return { url: ii.thumburl || ii.url, author: plain(m.Artist?.value).slice(0, 120) || "Unknown",
    license, licenseUrl: m.LicenseUrl?.value || "", page: ii.descriptionurl };
}

const HARVEST = join(HERE, "harvest");
let SOURCES = null;
async function sourceInfo(pic) {
  SOURCES ??= JSON.parse(await readFile(join(HARVEST, "sources.json"), "utf8").catch(() => "{}"));
  return SOURCES[pic] || null;
}

// Sentinel-2 cloudless 2016 by EOX (CC BY 4.0), Web Mercator tiles.
const SAT_LAYER = process.env.SAT_LAYER || "s2cloudless_3857";
const SAT_CREDIT = { author: "Sentinel-2 cloudless by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016)",
  license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/", page: "https://s2maps.eu" };
async function coords(title) {
  const j = await api("en.wikipedia.org", { action: "query", prop: "coordinates", titles: title, redirects: "1" });
  const c = j.query?.pages?.[0]?.coordinates?.[0];
  return c ? [c.lat, c.lon] : null;
}
/** Stitch 3×3 tiles around a point and crop a 640px square. */
async function satellite(spec, out) {
  // "sat:Venice@12" (Wikipedia article's coordinates, zoom 12) or "sat:@45.43,12.33@12".
  let body = spec.slice(4), z = 12;
  const zm = /@(\d{1,2})$/.exec(body);
  if (zm) { z = +zm[1]; body = body.slice(0, zm.index); }
  const at = /^@(-?[\d.]+),(-?[\d.]+)$/.exec(body);
  const title = at ? null : body;
  const ll = at ? [+at[1], +at[2]] : await coords(body);
  if (!ll) return null;
  const n = 2 ** z, lat = ll[0] * Math.PI / 180;
  const px = ((ll[1] + 180) / 360) * n * 256, py = (1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2 * n * 256;
  const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
  const tmp = out + ".tiles";
  await mkdir(tmp, { recursive: true });
  const rows = [];
  for (let dy = -1; dy <= 1; dy++) {
    const row = [];
    for (let dx = -1; dx <= 1; dx++) {
      const x = ((tx + dx) % n + n) % n, y = ty + dy;
      const url = `https://tiles.maps.eox.at/wmts/1.0.0/${SAT_LAYER}/default/g/${z}/${y}/${x}.jpg`;
      const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`tile ${res.status}`);
      const f = join(tmp, `${dy + 1}${dx + 1}.jpg`);
      await writeFile(f, Buffer.from(await res.arrayBuffer()));
      row.push(f);
      await sleep(100);
    }
    rows.push(row);
  }
  const ox = Math.round(px - (tx - 1) * 256 - 320), oy = Math.round(py - (ty - 1) * 256 - 320);
  const args = [];
  for (const r of rows) args.push("(", ...r, "+append", ")");
  args.push("-append", "-crop", `640x640+${ox}+${oy}`, "+repage", "-quality", "82", "-strip", "jpg:" + out);
  for (const cmd of ["magick", "convert"]) {
    try { await promisify(execFile)(cmd, args); break; } catch (e) { if (e.code !== "ENOENT") throw e; }
  }
  for (const r of rows) for (const f of r) await unlink(f).catch(() => {});
  return { file: title ? `${title} from space` : spec, ...SAT_CREDIT, lat: +ll[0].toFixed(4), lon: +ll[1].toFixed(4), zoom: z };
}

/** Re-encode as a ≤640px JPEG with ImageMagick when it's installed (it is on GitHub's Ubuntu runners). */
async function shrink(file, crop = 0) {
  // Trim the edges first when asked (painters' signatures sit in the corners and would give "Who painted this?" away).
  if (crop > 0) {
    const pct = Math.round((1 - 2 * crop) * 100);
    for (const cmd of ["magick", "convert"]) {
      try { await promisify(execFile)(cmd, [file + "[0]", "-gravity", "center", "-crop", `${pct}%x${pct}%+0+0`, "+repage", "jpg:" + file]); break; }
      catch (e) { if (e.code !== "ENOENT") break; }
    }
  }
  // Aim for ~70 KB; never above 100 KB (pictures live in the repo, so every byte stays in its history).
  for (const [size, quality] of [["640x640>", "80"], ["600x600>", "72"], ["540x540>", "65"], ["480x480>", "60"]]) {
    for (const cmd of ["magick", "convert"]) {
      try {
        await promisify(execFile)(cmd, [file + "[0]", "-background", "white", "-flatten", "-resize", size, "-quality", quality, "-strip", "-interlace", "JPEG", "jpg:" + file]);
        break;
      } catch (e) { if (e.code !== "ENOENT") { console.warn(`  couldn't shrink ${file}: ${e.message}`); return; } }
    }
    if ((await stat(file)).size <= 100_000) return;
  }
}

/** True when a saved picture is too big or isn't really a JPEG (Commons sends PNG/GIF originals as-is). */
async function oversized(file) {
  if ((await stat(file)).size > 100_000) return true;
  const head = Buffer.alloc(3);
  const fh = await open(file, "r");
  try { await fh.read(head, 0, 3, 0); } finally { await fh.close(); }
  return !(head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff);
}

async function main() {
  // Without ImageMagick, pictures would be committed full size (5–10× bigger). Stop instead.
  const im = await promisify(execFile)("convert", ["-version"]).catch(() => promisify(execFile)("magick", ["-version"])).catch(() => null);
  if (!im) throw new Error("ImageMagick (convert or magick) is needed to shrink pictures");
  await mkdir(PICS, { recursive: true });
  const credits = JSON.parse(await readFile(CREDITS, "utf8").catch(() => "{}"));
  const missing = {};
  const wanted = (await loadCurated()).filter((q) => q.pic);
  let got = 0, kept = 0, shrunk = 0;
  // Thousands of pictures take a while: stop after a time budget and pick up the rest on the next run.
  const budgetMin = +(process.argv.find((a) => a.startsWith("--minutes="))?.split("=")[1] || process.env.PIC_MINUTES || 50);
  const stopAt = Date.now() + budgetMin * 60_000;
  let deferred = 0;
  // One lane per source, run side by side; each lane stays polite to its own host.
  const lane = (q) => q.pic.startsWith("sat:") ? "sat" : q.pic.startsWith("shape:") ? "shape" : /^(\w+):/.test(q.pic) && !q.pic.startsWith("File:") ? q.pic.split(":")[0] : "commons";
  const lanes = {};
  for (const q of wanted) (lanes[lane(q)] ??= []).push(q);
  let done = 0;
  async function one(q) {
    const key = picKey(q);
    const out = join(PICS, `${key}.jpg`);
    if (credits[key]?.pic === q.pic && await exists(out)) {
      // Already have it: just make sure it's a small JPEG (fixes ones saved before the size limit existed).
      if (await oversized(out)) { await shrink(out); shrunk++; }
      kept++; return;
    }
    if (Date.now() > stopAt) { deferred++; return; }
    try {
      if (q.pic.startsWith("sat:")) {
        const info = await satellite(q.pic, out);
        if (!info) { missing[q.id] = `${q.pic}: no coordinates`; return; }
        await shrink(out);
        credits[key] = { pic: q.pic, ...info };
        got++; return;
      }
      if (q.pic.startsWith("shape:")) {
        const src = join(HARVEST, "shapes", q.pic.slice(6) + ".jpg");
        if (!(await exists(src))) { missing[q.id] = `${q.pic}: not drawn`; return; }
        await copyFile(src, out);
        credits[key] = { pic: q.pic, file: "Outline drawn from Natural Earth", author: "Natural Earth", license: "Public domain",
          licenseUrl: "https://www.naturalearthdata.com/about/terms-of-use/", page: "https://www.naturalearthdata.com/" };
        got++; return;
      }
      if (/^(met|aic|cma|inat|loc):/.test(q.pic)) {
        const info = await sourceInfo(q.pic);
        if (!info) { missing[q.id] = `${q.pic}: not in harvest/sources.json`; return; }
        const res = await fetch(info.url, { headers: { "User-Agent": UA, "AIC-User-Agent": UA }, signal: AbortSignal.timeout(60_000) });
        if (!res.ok) { missing[q.id] = `${q.pic}: download ${res.status}`; return; }
        await writeFile(out, Buffer.from(await res.arrayBuffer()));
        await shrink(out, info.crop || 0);
        credits[key] = { pic: q.pic, ...info, url: undefined, crop: undefined };
        got++;
        await sleep(q.pic.startsWith("inat:") ? 1000 : 250);
        return;
      }
      const file = q.pic.startsWith("File:") ? q.pic : await leadImage(q.pic);
      const info = file && await commonsInfo(file);
      if (!info) { missing[q.id] = `${q.pic}: no free picture`; return; }
      const res = await fetch(info.url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(60_000) });
      if (!res.ok) { missing[q.id] = `${q.pic}: download ${res.status}`; return; }
      await writeFile(out, Buffer.from(await res.arrayBuffer()));
      await shrink(out, q.crop || 0);
      credits[key] = { pic: q.pic, file: file.replace(/^File:/, ""), ...info, url: undefined };
      got++;
    } catch (e) { missing[q.id] = `${q.pic}: ${e.message}`; }
    await sleep(300); // be polite
  }
  // Downloads at once per source: museum CDNs and iNaturalist's photo bucket take more than Wikimedia does.
  const WIDTH_OF = { commons: 2, sat: 3, aic: 4, cma: 4, inat: 4, shape: 1 };
  await Promise.all(Object.entries(lanes).flatMap(([name, qs]) => {
    const n = WIDTH_OF[name] || 2;
    return Array.from({ length: n }, async (_, w) => {
      for (let i = w; i < qs.length; i += n) {
        await one(qs[i]);
        if (++done % 200 === 0) console.log(`  … ${done}/${wanted.length} (${got} fetched, ${Object.keys(missing).length} missing)`);
      }
    });
  }));
  // Forget credits for pictures no question uses any more.
  const used = new Set(wanted.map(picKey));
  for (const k of Object.keys(credits)) if (!used.has(k)) delete credits[k];
  for (const f of await readdir(PICS)) if (f.endsWith(".jpg") && !credits[f.slice(0, -4)]) await unlink(join(PICS, f));
  await writeFile(CREDITS, JSON.stringify(credits, null, 1) + "\n");
  await writeFile(MISSING, JSON.stringify(missing, null, 1) + "\n");
  console.log(`pictures: ${wanted.length} wanted, ${kept} kept (${shrunk} shrunk), ${got} fetched, ${Object.keys(missing).length} missing, ${deferred} left for the next run`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
