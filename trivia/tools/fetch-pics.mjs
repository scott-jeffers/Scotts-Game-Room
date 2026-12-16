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
import { readFile, writeFile, mkdir, access, readdir, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { loadCurated, picKey } from "./generate.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PICS = join(HERE, "..", "pics");
const CREDITS = join(PICS, "credits.json");
const MISSING = join(PICS, "missing.json");
const UA = "ScottsGameRoomTrivia/1.0 (https://github.com/scott-jeffers/scotts-game-room; picture fetcher)";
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

/** Re-encode as a ≤640px JPEG with ImageMagick when it's installed (it is on GitHub's Ubuntu runners). */
async function shrink(file) {
  for (const cmd of ["magick", "convert"]) {
    try {
      await promisify(execFile)(cmd, [file + "[0]", "-background", "white", "-flatten", "-resize", "640x640>", "-quality", "80", "-strip", "jpg:" + file]);
      return;
    } catch (e) { if (e.code !== "ENOENT") return; }
  }
}

async function main() {
  await mkdir(PICS, { recursive: true });
  const credits = JSON.parse(await readFile(CREDITS, "utf8").catch(() => "{}"));
  const missing = {};
  const wanted = (await loadCurated()).filter((q) => q.pic);
  let got = 0, kept = 0;
  // Thousands of pictures take a while: stop after a time budget and pick up the rest on the next run.
  const budgetMin = +(process.argv.find((a) => a.startsWith("--minutes="))?.split("=")[1] || process.env.PIC_MINUTES || 50);
  const stopAt = Date.now() + budgetMin * 60_000;
  let deferred = 0;
  for (const q of wanted) {
    const key = picKey(q);
    const out = join(PICS, `${key}.jpg`);
    if (credits[key]?.pic === q.pic && await exists(out)) { kept++; continue; }
    if (Date.now() > stopAt) { deferred++; continue; }
    try {
      const file = q.pic.startsWith("File:") ? q.pic : await leadImage(q.pic);
      const info = file && await commonsInfo(file);
      if (!info) { missing[q.id] = `${q.pic}: no free picture`; continue; }
      const res = await fetch(info.url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(60_000) });
      if (!res.ok) { missing[q.id] = `${q.pic}: download ${res.status}`; continue; }
      await writeFile(out, Buffer.from(await res.arrayBuffer()));
      await shrink(out);
      credits[key] = { pic: q.pic, file: file.replace(/^File:/, ""), ...info, url: undefined };
      got++;
    } catch (e) { missing[q.id] = `${q.pic}: ${e.message}`; }
    await sleep(300); // be polite
  }
  // Forget credits for pictures no question uses any more.
  const used = new Set(wanted.map(picKey));
  for (const k of Object.keys(credits)) if (!used.has(k)) delete credits[k];
  for (const f of await readdir(PICS)) if (f.endsWith(".jpg") && !credits[f.slice(0, -4)]) await unlink(join(PICS, f));
  await writeFile(CREDITS, JSON.stringify(credits, null, 1) + "\n");
  await writeFile(MISSING, JSON.stringify(missing, null, 1) + "\n");
  console.log(`pictures: ${wanted.length} wanted, ${kept} kept, ${got} fetched, ${Object.keys(missing).length} missing, ${deferred} left for the next run`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
