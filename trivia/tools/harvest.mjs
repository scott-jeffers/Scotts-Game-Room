#!/usr/bin/env node
// One-off: saves metadata from free picture sources so picture question packs can be built offline.
//   node trivia/tools/harvest.mjs [met] [aic] [cma] [inat] [loc] [eox]
// Writes trivia/tools/harvest/<source>.json. Pictures themselves are fetched later by fetch-pics.mjs.
// Sources (all free to reuse):
//   met  — The Met open access highlights (public domain only)
//   aic  — Art Institute of Chicago "boosted" public-domain artworks
//   cma  — Cleveland Museum of Art open access (CC0) highlights
//   inat — iNaturalist most-observed species with CC0 / CC BY / CC BY-SA photos
//   loc  — Library of Congress photochrom prints (no known restrictions)
//   eox  — lists the Sentinel-2 cloudless tile layers (to confirm layer names + licence)
import { writeFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { userAgent } from "./generate.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "harvest");
const UA = userAgent("picture question harvester");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FREE_INAT = new Set(["cc0", "cc-by", "cc-by-sa"]);

async function get(url, { json = true, headers = {}, tries = 4 } = {}) {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(url, { headers: { "User-Agent": UA, "AIC-User-Agent": UA, ...headers }, signal: AbortSignal.timeout(60_000) }).catch((e) => ({ ok: false, status: e.message }));
    if (res.ok) return json ? res.json() : res.text();
    if (res.status === 404) return null;
    console.error(`  retry ${i + 1} ${res.status} ${url.slice(0, 120)}`);
    await sleep(3000 * (i + 1));
  }
  return null;
}
const save = async (name, data) => {
  await writeFile(join(OUT, `${name}.json`), JSON.stringify(data, null, 0).replace(/\},\{/g, "},\n{") + "\n");
  console.log(`✓ ${name}: ${Array.isArray(data) ? data.length : Object.keys(data).length} records`);
};

async function met() {
  const MET = "https://collectionapi.metmuseum.org/public/collection/v1";
  const ids = new Set();
  const terms = ["*", "painting", "sculpture", "vase", "armor", "mask", "helmet", "jewelry", "statue", "portrait", "landscape", "bowl",
    "sword", "textile", "clock", "instrument", "furniture", "coin", "print", "drawing", "photograph", "figure", "relief", "ceramic", "glass"];
  for (const q of terms) {
    const j = await get(`${MET}/search?isHighlight=true&hasImages=true&q=${encodeURIComponent(q)}`);
    for (const id of j?.objectIDs || []) ids.add(id);
    console.error(`  met search ${q}: ${j?.total ?? "fail"} (union ${ids.size})`);
    await sleep(300);
  }
  const out = [];
  let n = 0;
  for (const id of [...ids].slice(0, 4000)) {
    if (++n % 250 === 0) console.error(`  met objects ${n} (${out.length} usable)`);
    const o = await get(`${MET}/objects/${id}`, { tries: 2 });
    await sleep(120);
    if (!o || !o.isPublicDomain || !(o.primaryImageSmall || o.primaryImage)) continue;
    out.push({ id, title: o.title, name: o.objectName, culture: o.culture, period: o.period, dynasty: o.dynasty, date: o.objectDate,
      begin: o.objectBeginDate, end: o.objectEndDate, artist: o.artistDisplayName, nat: o.artistNationality, dept: o.department,
      cls: o.classification, medium: o.medium, country: o.country, region: o.region, city: o.city,
      tags: (o.tags || []).map((t) => t.term), img: o.primaryImageSmall || o.primaryImage, big: o.primaryImage, page: o.objectURL,
      wiki: o.objectWikidata_URL || "" });
  }
  await save("met", out);
}

async function aic() {
  const fields = "id,title,artist_title,artist_display,date_start,date_end,date_display,place_of_origin,artwork_type_title,classification_title,style_title,medium_display,image_id,is_public_domain,department_title,subject_titles,term_titles,credit_line,is_boosted";
  const out = [];
  const seen = new Set();
  const queries = [["boosted", "query[bool][must][1][term][is_boosted]=true"],
    ...["Painting", "Sculpture", "Vessel", "Arms", "Textile", "Mask", "Costume and Accessories", "Furniture", "Coin", "Ceramics", "Print", "Drawing and Watercolor", "Photograph", "Miniature room"]
      .map((t) => [t, `query[bool][must][1][term][artwork_type_title.keyword]=${encodeURIComponent(t)}`])];
  for (const [label, q] of queries) {
    for (let page = 1; page <= (label === "boosted" ? 5 : 6); page++) {
      const url = `https://api.artic.edu/api/v1/artworks/search?query[bool][must][0][term][is_public_domain]=true&${q}&fields=${fields}&limit=100&page=${page}`;
      const j = await get(url);
      const data = j?.data || [];
      for (const a of data) if (a.image_id && a.is_public_domain && !seen.has(a.id)) { seen.add(a.id); out.push({ id: a.id, title: a.title, artist: a.artist_title, artistDisplay: a.artist_display,
        begin: a.date_start, end: a.date_end, date: a.date_display, place: a.place_of_origin, type: a.artwork_type_title, cls: a.classification_title,
        style: a.style_title, medium: a.medium_display, dept: a.department_title, subjects: a.subject_titles, image: a.image_id, boosted: a.is_boosted,
        page: `https://www.artic.edu/artworks/${a.id}` }); }
      console.error(`  aic ${label} page ${page}: ${data.length} (total ${j?.pagination?.total ?? "?"}, kept ${out.length})`);
      if (data.length < 100) break;
      await sleep(1100);
    }
  }
  await save("aic", out);
}

async function cma() {
  const out = [];
  for (let skip = 0; skip < 9000; skip += 1000) {
    const j = await get(`https://openaccess-api.clevelandart.org/api/artworks/?has_image=1&cc0=1&limit=1000&skip=${skip}`);
    const data = j?.data || [];
    for (const a of data) {
      const img = a.images?.web?.url;
      if (!img || a.share_license_status !== "CC0") continue;
      out.push({ id: a.id, acc: a.accession_number, title: a.title, artist: (a.creators || []).map((c) => c.description).join("; "),
        date: a.creation_date, begin: a.creation_date_earliest, end: a.creation_date_latest, culture: a.culture, type: a.type,
        technique: a.technique, dept: a.department, fun: a.fun_fact, dyk: a.did_you_know, desc: (a.wall_description || a.digital_description || "").slice(0, 600),
        img, page: a.url, hl: a.highlight ? 1 : 0, views: a.current_location ? 1 : 0 });
    }
    console.error(`  cma skip ${skip}: ${data.length}`);
    if (data.length < 1000) break;
    await sleep(1000);
  }
  await save("cma", out);
}

async function inat() {
  const species = new Map();
  for (const iconic of ["Mammalia", "Aves", "Reptilia", "Amphibia", "Actinopterygii", "Insecta", "Arachnida", "Mollusca", "Plantae", "Fungi", "Animalia"]) {
    for (let page = 1; page <= (iconic === "Plantae" || iconic === "Aves" ? 2 : 1); page++) {
      const j = await get(`https://api.inaturalist.org/v1/observations/species_counts?quality_grade=research&iconic_taxa=${iconic}&hrank=species&lrank=species&per_page=500&page=${page}`);
      for (const r of j?.results || []) if (!species.has(r.taxon.id)) species.set(r.taxon.id, { count: r.count, t: r.taxon });
      console.error(`  inat ${iconic} p${page}: ${j?.results?.length ?? "fail"} (union ${species.size})`);
      await sleep(1500);
    }
  }
  const out = [];
  let swapped = 0, tried = 0;
  const anc = new Set();
  for (const { count, t } of species.values()) {
    if (!t.preferred_common_name) continue;
    let ph = t.default_photo;
    if (!ph || !FREE_INAT.has(ph.license_code)) {
      if (count < 3000 || swapped >= 500 || tried++ >= 900) continue; // only look for another photo for well-known species
      const full = await get(`https://api.inaturalist.org/v1/taxa/${t.id}`);
      await sleep(1100);
      const alt = (full?.results?.[0]?.taxon_photos || []).map((x) => x.photo).find((p) => FREE_INAT.has(p.license_code));
      if (!alt) continue;
      ph = alt; swapped++;
    }
    (t.ancestor_ids || []).forEach((a) => anc.add(a));
    out.push({ id: t.id, name: t.preferred_common_name, sci: t.name, iconic: t.iconic_taxon_name, count, anc: t.ancestor_ids || [],
      wiki: t.wikipedia_url || "", ext: t.extinct || false, cons: t.conservation_status?.status || "",
      photo: { id: ph.id, url: (ph.medium_url || ph.url || "").replace("/square.", "/medium."), lic: ph.license_code, attr: ph.attribution } });
  }
  console.error(`  inat: ${out.length} usable species (${swapped} with a swapped-in free photo)`);
  await save("inat", out);
  const ids = [...anc];
  const taxa = {};
  for (let i = 0; i < ids.length; i += 30) {
    const j = await get(`https://api.inaturalist.org/v1/taxa/${ids.slice(i, i + 30).join(",")}`);
    for (const t of j?.results || []) taxa[t.id] = { n: t.name, r: t.rank, c: t.preferred_common_name || "" };
    await sleep(1100);
  }
  await save("inat-taxa", taxa);
}

async function loc() {
  const out = [];
  for (const coll of ["photochrom-prints"]) {
    for (let sp = 1; sp <= 80; sp++) {
      const j = await get(`https://www.loc.gov/collections/${coll}/?fo=json&c=100&sp=${sp}`);
      const rs = (j?.results || []).filter((r) => r.image_url?.length);
      if (sp === 1) console.error(`  loc keys: ${Object.keys(j || {}).join(',')} results ${j?.results?.length}`);
      for (const r of rs) out.push({ coll, id: r.id, title: r.title, date: r.date, loc: r.location, subj: r.subject, img: r.image_url, rights: r.rights || r.rights_information || "" });
      console.error(`  loc ${coll} p${sp}: ${rs.length}`);
      if (!j?.pagination?.next) break;
      await sleep(3500);
    }
  }
  await save("loc", out);
}

async function eox() {
  const xml = await get("https://tiles.maps.eox.at/wmts/1.0.0/WMTSCapabilities.xml", { json: false });
  const layers = [...String(xml || "").matchAll(/<Layer>[\s\S]*?<ows:Title>([^<]*)<\/ows:Title>[\s\S]*?<ows:Abstract>([^<]*)<\/ows:Abstract>[\s\S]*?<ows:Identifier>([^<]*)<\/ows:Identifier>/g)]
    .map((m) => ({ id: m[3], title: m[1], abstract: m[2].slice(0, 400) }));
  await save("eox", layers.length ? layers : [{ raw: String(xml).slice(0, 3000) }]);
}

// Library of Congress photochroms (1890s colour photos, no known restrictions) as mirrored on Wikimedia Commons.
async function photochrom() {
  const out = new Map();
  for (const term of ['photochrom LCCN', 'Photochrom Print Collection', 'Detroit Publishing photochrom']) {
    for (let offset = 0; offset < 9500; offset += 500) {
      const j = await get(`https://commons.wikimedia.org/w/api.php?action=query&format=json&list=search&srnamespace=6&srlimit=500&sroffset=${offset}&srsearch=${encodeURIComponent(term)}`);
      const hits = j?.query?.search || [];
      for (const h of hits) out.set(h.title, { file: h.title, snippet: String(h.snippet || "").replace(/<[^>]+>/g, "").slice(0, 200) });
      console.error(`  photochrom "${term}" @${offset}: ${hits.length} (total ${out.size})`);
      if (!j?.continue) break;
      await sleep(1000);
    }
  }
  await save("photochrom", [...out.values()]);
}

const ALL = { met, aic, cma, inat, loc, eox, photochrom };
await mkdir(OUT, { recursive: true });
let want = process.argv.slice(2).filter((a) => ALL[a]);
if (!want.length) {
  const req = await readFile(join(OUT, "REQUEST"), "utf8").catch(() => "");
  want = req.split(/\s+/).filter((a) => ALL[a]);
}
for (const name of want) {
  const t0 = Date.now();
  try { await ALL[name](); } catch (e) { console.error(`✗ ${name}: ${e.stack}`); }
  console.error(`  ${name} took ${Math.round((Date.now() - t0) / 1000)}s`);
}
