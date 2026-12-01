#!/usr/bin/env node
// Trivia question generator for Scott's Game Room.
//
// Pulls facts from Wikidata (CC0) and "On this day" events from Wikipedia (CC BY-SA),
// turns them into multiple-choice questions, and writes them to trivia/data/*.json.
// Runs nightly from .github/workflows/trivia-questions.yml; safe to run by hand:
//
//   node trivia/tools/generate.mjs            # update the question bank + daily sets
//   node trivia/tools/generate.mjs --sample   # print a few questions per template, write nothing
//   node trivia/tools/generate.mjs --only=geo-capital,sci-moon --sample
//
// No npm dependencies (Node 20+).

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, "..", "data");
const UA = "ScottsGameRoomTrivia/1.0 (https://github.com/scott-jeffers/scotts-game-room; nightly question builder)";
const args = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, "").split("="); return [k, v ?? true]; }));
const SAMPLE = !!args.sample;
const ONLY = args.only ? new Set(String(args.only).split(",")) : null;

export const CATS = {
  geo: "Geography", hist: "History", sci: "Science & Nature", art: "Art & Books",
  film: "Movies & TV", music: "Music", sport: "Sports", food: "Food & Drink",
};
const CAP_PICK = 90;       // max questions kept per template
const CAP_COMPARE = 120;
const ROTATE = 0.1;        // share of each template swapped for fresh questions per run
const DAILY_AHEAD = 7;     // daily challenges prepared in advance
const DAILY_SIZE = 10;

// ---------------------------------------------------------------- helpers
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (n) => Math.floor(Math.random() * n);
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pickN = (a, n) => shuffle(a).slice(0, n);
const qid = (uri) => String(uri || "").split("/").pop();
const isQid = (s) => /^Q\d+$/.test(s || "");
const capFirst = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const yearOf = (t) => { const m = /^(-?\d+)-/.exec(t || ""); return m ? parseInt(m[1], 10) : null; };
const fmtYear = (y) => (y <= 0 ? `${Math.abs(y) + 1} BC` : String(y));
const fmtNum = (n) => Math.round(n).toLocaleString("en-US");
const fmtPop = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} billion` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : fmtNum(n));
const norm = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const today = (offset = 0) => {
  // Calendar dates in US Eastern time (where the game's players are).
  const d = new Date(Date.now() + offset * 864e5);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
};

async function http(url, accept = "application/json") {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, Accept: accept }, signal: AbortSignal.timeout(90_000) });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text().then((t) => t.slice(0, 200))}`);
      return await res.json();
    } catch (e) {
      if (attempt === 3) throw e;
      await sleep(4000 * attempt);
    }
  }
}

async function sparql(body) {
  const q = `${body}\nSERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }`;
  const url = "https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(q);
  const j = await http(url, "application/sparql-results+json");
  return j.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])));
}

// Shared SPARQL snippets. Queries are written without their closing "}" — sparql() adds the label service.
const ART = `OPTIONAL { ?art schema:about ?s; schema:isPartOf <https://en.wikipedia.org/>. }`; // optional = fast; rows without an English article are dropped in groupRows
const VITAL = `{ ?s wdt:P5008 wd:Q6173448 } UNION { ?s wdt:P5008 wd:Q50087590 }`; // en.wikipedia Vital articles, levels 4 + 5
const SL = `?s wikibase:sitelinks ?sl.`;
const COUNTRY = `?s wdt:P31 wd:Q3624078. FILTER NOT EXISTS { ?s wdt:P576 [] } FILTER NOT EXISTS { ?s wdt:P31 wd:Q3024240 }`;
const IMG = (u) => (u ? u.replace(/^http:/, "https:") + "?width=640" : null);
const TEAM = (s) => s.replace(/ (men's )?national (association )?football team$/i, "");

// ---------------------------------------------------------------- templates
// Each source runs one query; each "maker" turns its rows into questions.
// Row fields used: s, sLabel, v, vLabel, sl, art, img, num.
// Maker kinds:
//   pick    — about subject s, answer is v           ("What is the capital of France?")
//   reverse — about value v, answer is subject s     ("Bern is the capital of which country?")
//   image   — picture of s, answer is s              ("Which country's flag is this?")
//   year    — answer is the year in num              ("When was Jaws released?")
//   compare — two subjects, bigger/earlier num wins  ("Which mountain is taller?")
const SOURCES = [
  // ----- Geography
  { id: "country-capital", cat: "geo",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?flag ?vimg ?sl ?art WHERE { ${COUNTRY} ?s wdt:P36 ?v. OPTIONAL { ?s wdt:P41 ?flag } OPTIONAL { ?v wdt:P18 ?vimg } ${SL} ${ART}`,
    skip: (r) => ["Q801", "Q219060"].includes(qid(r.s)), // Israel / Palestine: capital is disputed
    makers: [
      { id: "geo-capital", kind: "pick", img: "flag", q: (s) => `What is the capital of ${s}?` },
      { id: "geo-capital-rev", kind: "reverse", img: "v", q: (v) => `${v} (pictured) is the capital of which country?` },
    ] },
  { id: "country-flag", cat: "geo",
    query: `SELECT ?s ?sLabel ?img ?sl ?art WHERE { ${COUNTRY} ?s wdt:P41 ?img. ${SL} ${ART}`,
    makers: [{ id: "geo-flag", kind: "image", q: () => "Which country's flag is this?" }] },
  { id: "country-continent", cat: "geo",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?flag ?sl ?art WHERE { ${COUNTRY} ?s wdt:P30 ?v. ?v wdt:P31 wd:Q5107. OPTIONAL { ?s wdt:P41 ?flag } ${SL} ${ART}`,
    makers: [{ id: "geo-continent", kind: "pick", img: "flag", q: (s) => `Which continent is ${s} in?` }] },
  { id: "country-currency", cat: "geo",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?flag ?sl ?art WHERE { ${COUNTRY} ?s wdt:P38 ?v. OPTIONAL { ?s wdt:P41 ?flag } ${SL} ${ART}`,
    makers: [{ id: "geo-currency", kind: "pick", img: "flag", q: (s) => `What is the official currency of ${s}?`, dPlus: 1 }] },
  { id: "city-country", cat: "geo",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?sl ?art WHERE { VALUES ?ct { wd:Q1637706 wd:Q200250 } ?s wdt:P31 ?ct; wdt:P17 ?v.
      ?v wdt:P31 wd:Q3624078. ${SL} FILTER(?sl >= 60) OPTIONAL { ?s wdt:P18 ?img } ${ART}`,
    skip: (r) => ["Q8646", "Q14773", "Q334"].includes(qid(r.s)),
    makers: [{ id: "geo-city", kind: "pick", img: "s", q: (s) => `${s} (pictured) is a city in which country?` }] },
  { id: "country-pop", cat: "geo",
    query: `SELECT ?s ?sLabel ?num ?flag ?sl ?art WHERE { ${COUNTRY} ?s wdt:P1082 ?num. OPTIONAL { ?s wdt:P41 ?flag } ${SL} ${ART}`,
    makers: [{ id: "geo-pop", kind: "compare", choiceImg: "flag", q: () => "Which country has more people?", ratio: 1.5,
      note: (x) => `${x.label}: about ${fmtPop(x.num)}` }] },
  { id: "mountain-height", cat: "geo",
    query: `SELECT ?s ?sLabel ?num ?img ?sl ?art WHERE { ${VITAL} ?s wdt:P31 wd:Q8502; p:P2044/psn:P2044/wikibase:quantityAmount ?num. OPTIONAL { ?s wdt:P18 ?img } ${SL} ${ART}`,
    makers: [{ id: "geo-mountain", kind: "compare", choiceImg: "s", q: () => "Which mountain is taller?", ratio: 1.1, cap: 40,
      note: (x) => `${x.label}: ${fmtNum(x.num)} m` }] },
  { id: "river-length", cat: "geo",
    query: `SELECT ?s ?sLabel ?num ?img ?sl ?art WHERE { ${VITAL} ?s wdt:P31 wd:Q4022; p:P2043/psn:P2043/wikibase:quantityAmount ?num. OPTIONAL { ?s wdt:P18 ?img } ${SL} ${ART}`,
    makers: [{ id: "geo-river", kind: "compare", choiceImg: "s", q: () => "Which river is longer?", ratio: 1.25,
      note: (x) => `${x.label}: ${fmtNum(x.num / 1000)} km` }] },

  { id: "landmark", cat: "geo", modernCountry: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?sl ?art WHERE { ${VITAL}
      VALUES ?k { wd:Q12518 wd:Q16970 wd:Q23413 wd:Q839954 wd:Q4989906 wd:Q2977 wd:Q44539 wd:Q12280 wd:Q16560 wd:Q11303 wd:Q570116
        wd:Q1081138 wd:Q57821 wd:Q32815 wd:Q12570 wd:Q179700 wd:Q483453 wd:Q24398318 wd:Q33506 wd:Q1440300 wd:Q53060 wd:Q15243209 }
      ?s wdt:P31 ?k; wdt:P18 ?img; wdt:P17 ?v. ${SL} ${ART}`,
    makers: [
      { id: "geo-landmark", kind: "image", q: () => "Which famous place is this?" },
      { id: "geo-landmark-country", kind: "pick", img: "s", single: true, avoid: ["Q801", "Q219060"], q: (s) => `This is ${s}. Which country is it in?` }, // avoid: disputed sovereignty
    ] },
  { id: "country-map", cat: "geo",
    query: `SELECT ?s ?sLabel ?img ?sl ?art WHERE { ${COUNTRY} ?s wdt:P242 ?img. ${SL} ${ART}`,
    makers: [{ id: "geo-map", kind: "image", dPlus: 1, q: () => "Which country is highlighted on this map?" }] },

  // ----- History
  { id: "people-born", cat: "hist",
    query: `SELECT ?s ?sLabel ?t ?sl ?art WHERE { ?s wdt:P5008 wd:Q6173448; wdt:P31 wd:Q5; wdt:P569 ?t. ${SL} ${ART}`,
    num: (r) => yearOf(r.t), skip: (r) => yearOf(r.t) < 1000,
    makers: [{ id: "hist-born", kind: "compare", q: () => "Who was born first?", lower: true, minDiff: 8, maxDiff: 90,
      note: (x) => `${x.label}: born ${fmtYear(x.num)}` }] },
  { id: "war-start", cat: "hist",
    query: `SELECT ?s ?sLabel ?t ?sl ?art WHERE { ${VITAL} VALUES ?w { wd:Q198 wd:Q103495 wd:Q8465 wd:Q10931 } ?s wdt:P31 ?w; wdt:P580 ?t. ${SL} ${ART}`,
    num: (r) => yearOf(r.t), skip: (r) => yearOf(r.t) < 1000,
    makers: [
      { id: "hist-war", kind: "year", q: (s) => `In what year did ${/^(World War|Operation)/.test(s) ? "" : "the "}${s} begin?` },
      { id: "hist-war-first", kind: "compare", q: () => "Which began first?", lower: true, minDiff: 10, maxDiff: 150, cap: 60,
        note: (x) => `${x.label}: ${x.num}` },
    ] },
  { id: "us-president", cat: "hist",
    query: `SELECT ?s ?sLabel ?num ?sl ?art WHERE { ?s p:P39 ?st. ?st ps:P39 wd:Q11696; pq:P1545 ?num. ${SL} ${ART}`,
    makers: [{ id: "hist-president", kind: "numbered", q: (n) => `Who was the ${n} President of the United States?` }] },

  // ----- Science & Nature
  { id: "element", cat: "sci",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?num ?img ?sl ?art WHERE { ?s wdt:P31 wd:Q11344; wdt:P246 ?v; wdt:P1086 ?num. FILTER(?num <= 92) OPTIONAL { ?s wdt:P18 ?img } ${SL} ${ART}`,
    diff: (r) => (+r.num <= 20 ? 1 : +r.num <= 56 ? 2 : 3),
    makers: [
      { id: "sci-symbol", kind: "pick", overlapOk: true, img: "s", q: (s) => `What is the chemical symbol for ${s}?` },
      { id: "sci-symbol-rev", kind: "reverse", overlapOk: true, q: (v) => `Which element has the chemical symbol ${v}?` },
    ] },
  { id: "moon-planet", cat: "sci",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?sl ?art WHERE { VALUES ?v { wd:Q111 wd:Q319 wd:Q193 wd:Q324 wd:Q332 } ?s wdt:P397 ?v. ${SL} FILTER(?sl >= 60) OPTIONAL { ?s wdt:P18 ?img } ${ART}`,
    skip: (r) => /^S\/\d|\d{4}/.test(r.sLabel),
    makers: [{ id: "sci-moon", kind: "pick", img: "s", q: (s) => `${s} is a moon of which planet?`, choices: 4 }] },
  { id: "animal", cat: "sci",
    query: `SELECT ?s ?sLabel ?v ?img ?tn ?sl ?art WHERE { ?s wdt:P5008 wd:Q6173448; wdt:P105 wd:Q7432; wdt:P225 ?tn; wdt:P171+ ?v.
      VALUES ?v { wd:Q7377 wd:Q5113 wd:Q10811 wd:Q10908 wd:Q1390 wd:Q127282 wd:Q25371 } OPTIONAL { ?s wdt:P18 ?img } ${SL} ${ART}`,
    skip: (r) => norm(r.sLabel) === norm(r.tn) || (/^[A-Z][a-z]+ [a-z]+$/.test(r.sLabel) && r.sLabel.split(" ")[0] === r.tn.split(" ")[0]),
    // Birds sit inside Reptilia in Wikidata's tree; keep only the most specific class.
    value: (r) => ({ Q7377: "Mammal", Q5113: "Bird", Q10811: "Reptile", Q10908: "Amphibian", Q1390: "Insect", Q127282: "Fish", Q25371: "Fish" }[qid(r.v)]),
    reduce: (vals) => { for (const k of ["insect", "bird", "mammal", "amphibian", "fish", "reptile"]) if (vals.has(k)) return [k]; return [...vals.keys()]; },
    makers: [
      { id: "sci-animal", kind: "image", q: () => "What animal is this?" },
      { id: "sci-class", kind: "pick", img: "s", q: (s) => `What kind of animal is the ${s.toLowerCase()}?` },
    ] },

  // ----- Art & Books
  { id: "book-author", cat: "art",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?sl ?art WHERE { VALUES ?w { wd:Q7725634 wd:Q8261 } ?s wdt:P31 ?w; wikibase:sitelinks ?sl. FILTER(?sl >= 45)
      ?s wdt:P50 ?v. ?v wdt:P31 wd:Q5. ${ART}`,
    makers: [{ id: "art-author", kind: "pick", q: (s) => `Who wrote “${s}”?` }] },
  { id: "painting", cat: "art",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?sl ?art WHERE { ?v wdt:P5008 wd:Q6173448; wdt:P106 wd:Q1028181.
      ?s wdt:P170 ?v; wdt:P31 wd:Q3305213; wdt:P18 ?img. ${SL} FILTER(?sl >= 15)
      FILTER NOT EXISTS { VALUES ?nude { wd:Q40446 wd:Q8463 wd:Q1068302 wd:Q11681 } ?s wdt:P180|wdt:P136 ?nude } ${ART}`, // keep it family-friendly
    makers: [{ id: "art-painting", kind: "pick", withImg: true, q: (s) => `Who painted “${s}”?` }] },
  { id: "character-creator", cat: "art",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?sl ?art WHERE { ${VITAL} ?s wdt:P31/wdt:P279* wd:Q95074. { ?s wdt:P170 ?v } UNION { ?s wdt:P50 ?v } ?v wdt:P31 wd:Q5. ${SL} ${ART}`,
    makers: [{ id: "art-character", kind: "pick", q: (s) => `Who created the character ${s}?` }] },

  // ----- Movies & TV
  { id: "film", cat: "film",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?t ?sl ?art WHERE { ?s wdt:P31 wd:Q11424; wikibase:sitelinks ?sl. FILTER(?sl >= 55)
      ?s wdt:P57 ?v. OPTIONAL { ?s wdt:P577 ?t } ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [
      { id: "film-director", kind: "pick", q: (s) => `Who directed “${s}”?` },
      { id: "film-year", kind: "year", q: (s) => `In what year was “${s}” first released?` },
      { id: "film-first", kind: "compare", q: () => "Which film came out first?", lower: true, minDiff: 3, maxDiff: 40,
        note: (x) => `${x.label}: ${x.num}` },
    ] },
  { id: "best-picture", cat: "film",
    query: `SELECT ?s ?sLabel ?t ?sl ?art WHERE { ?s wdt:P31 wd:Q11424; p:P166 ?st. ?st ps:P166 wd:Q102427; pq:P585 ?t. ${SL} ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [{ id: "film-oscar", kind: "numberedYear", q: (y) => `Which film won Best Picture at the ${y} Academy Awards ceremony?` }] },
  { id: "tv", cat: "film",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?t ?sl ?art WHERE { ?s wdt:P31 wd:Q5398426; wikibase:sitelinks ?sl. FILTER(?sl >= 45)
      ?s wdt:P449 ?v. OPTIONAL { ?s wdt:P580 ?t } ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [
      { id: "film-tv-network", kind: "pick", q: (s) => `Which network or service first aired “${s}”?`, dPlus: 1 },
      { id: "film-tv-year", kind: "year", q: (s) => `In what year did “${s}” first air?` },
    ] },

  // ----- Music
  { id: "band", cat: "music",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?t ?sl ?art WHERE { ?s wdt:P31 wd:Q215380; wikibase:sitelinks ?sl. FILTER(?sl >= 55)
      ?s wdt:P495 ?v. OPTIONAL { ?s wdt:P571 ?t } ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [
      { id: "music-band-country", kind: "pick", q: (s) => `Which country is ${s} from?` },
      { id: "music-band-first", kind: "compare", q: () => "Which band formed first?", lower: true, minDiff: 4, maxDiff: 40,
        note: (x) => `${x.label}: formed ${x.num}` },
    ] },
  { id: "album", cat: "music",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?t ?sl ?art WHERE { ?s wdt:P31 wd:Q482994; wikibase:sitelinks ?sl. FILTER(?sl >= 30)
      ?s wdt:P175 ?v. OPTIONAL { ?s wdt:P577 ?t } ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [
      { id: "music-album", kind: "pick", q: (s) => `Who released the album “${s}”?` },
      { id: "music-album-year", kind: "year", q: (s) => `In what year was the album “${s}” released?`, dPlus: 1 },
    ] },
  { id: "song", cat: "music",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?sl ?art WHERE { VALUES ?w { wd:Q7366 wd:Q134556 } ?s wdt:P31 ?w; wikibase:sitelinks ?sl. FILTER(?sl >= 35)
      ?s wdt:P175 ?v. ${ART}`,
    makers: [{ id: "music-song", kind: "pick", q: (s) => `Who performed the song “${s}”?` }] },
  { id: "composer-born", cat: "music",
    query: `SELECT ?s ?sLabel ?t ?sl ?art WHERE { ${VITAL} ?s wdt:P31 wd:Q5; wdt:P106 wd:Q36834; wdt:P569 ?t. ${SL} ${ART}`,
    num: (r) => yearOf(r.t), skip: (r) => yearOf(r.t) < 1000,
    makers: [{ id: "music-composer-born", kind: "compare", q: () => "Which composer was born first?", lower: true, minDiff: 8, maxDiff: 120,
      note: (x) => `${x.label}: born ${fmtYear(x.num)}` }] },

  { id: "instrument", cat: "music",
    query: `SELECT ?s ?sLabel ?img ?sl ?art WHERE { ${VITAL} ?s wdt:P279+ wd:Q34379; wdt:P18 ?img. ${SL} ${ART}`,
    skip: (r) => /speaker|instrument|electronic|amplifier/i.test(r.sLabel),
    makers: [{ id: "music-instrument", kind: "image", q: () => "What musical instrument is this?" }] },

  // ----- Sports
  { id: "athlete-sport", cat: "sport",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?sl ?art WHERE { ${VITAL} ?s wdt:P31 wd:Q5; wdt:P641 ?v. FILTER EXISTS { ?s wdt:P54|wdt:P1344|wdt:P1532|wdt:P2416 [] } ${SL} ${ART}`,
    makers: [{ id: "sport-athlete", kind: "pick", q: (s) => `Which sport is ${s} famous for?` }] },
  { id: "olympics-host", cat: "sport",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?t ?sl ?art WHERE { VALUES ?g { wd:Q159821 wd:Q82414 wd:Q135976384 wd:Q137592217 } ?s wdt:P31 ?g; wdt:P276 ?v. ?v wdt:P31/wdt:P279* wd:Q486972. OPTIONAL { ?s wdt:P580 ?t } ${SL} ${ART}`,
    skip: (r) => yearOf(r.t) > new Date().getUTCFullYear(),
    makers: [{ id: "sport-olympics", kind: "pick", q: (s) => `Which city hosted the ${s}?` }] },
  { id: "world-cup", cat: "sport",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?sl ?art WHERE { ?s wdt:P3450 wd:Q19317; wdt:P1346 ?v. ${SL} ${ART}`,
    value: (r) => TEAM(r.vLabel),
    makers: [{ id: "sport-worldcup", kind: "pick", q: (s) => `Which country won the ${s}?` }] },
  { id: "club-stadium", cat: "sport",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?vimg ?sl ?art WHERE { ?s wdt:P31 wd:Q476028; wdt:P115 ?v. ${SL} FILTER(?sl >= 60) OPTIONAL { ?v wdt:P18 ?vimg } ${ART}`,
    makers: [
      { id: "sport-stadium", kind: "pick", q: (s) => `What is the home ground of ${s}?`, dPlus: 1 },
      { id: "sport-stadium-rev", kind: "reverse", img: "v", needImg: true, q: (v) => `Which club plays its home games at ${v} (pictured)?` },
    ] },
  { id: "us-league", cat: "sport",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?sl ?art WHERE { VALUES ?v { wd:Q155223 wd:Q1215884 wd:Q1163715 wd:Q1215892 } VALUES ?ty { wd:Q13393265 wd:Q17156793 wd:Q13027888 wd:Q4498974 } ?s wdt:P31 ?ty; wdt:P118 ?v.
      FILTER NOT EXISTS { ?s wdt:P576 [] } ${SL} ${ART}`,
    value: (r) => ({ Q155223: "NBA (basketball)", Q1215884: "NFL (football)", Q1163715: "MLB (baseball)", Q1215892: "NHL (hockey)" }[qid(r.v)]),
    makers: [{ id: "sport-league", kind: "pick", q: (s) => `Which league do the ${s} play in?`, choices: 4 }] },
  { id: "f1-champion", cat: "sport",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?sl ?art WHERE { ?s wdt:P3450 wd:Q1968; wdt:P1346 ?v. ?v wdt:P31 wd:Q5. ${SL} ${ART}`,
    makers: [{ id: "sport-f1", kind: "pick", q: (s) => `Who won the ${s}?`, dPlus: 1 }] },

  // ----- Food & Drink
  { id: "dish-country", cat: "food",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?sl ?art WHERE { ?s wdt:P31 wd:Q746549; wdt:P495 ?v; wikibase:sitelinks ?sl. FILTER(?sl >= 25) OPTIONAL { ?s wdt:P18 ?img } ${ART}`,
    makers: [
      { id: "food-dish", kind: "pick", withImg: true, q: (s) => `Where does ${s} come from?` },
      { id: "food-photo", kind: "image", minSl: 35, q: () => "What dish is this?" },
    ] },
  { id: "cheese-country", cat: "food",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?sl ?art WHERE { { ?s wdt:P31 wd:Q10943 } UNION { ?s wdt:P279 wd:Q10943 } ?s wdt:P495 ?v; wikibase:sitelinks ?sl. FILTER(?sl >= 15) OPTIONAL { ?s wdt:P18 ?img } ${ART}`,
    makers: [{ id: "food-cheese", kind: "pick", withImg: true, q: (s) => `Where does ${s} cheese come from?` }] },
  { id: "produce", cat: "food",
    query: `SELECT ?s ?sLabel ?img ?sl ?art WHERE { ${VITAL} { ?s wdt:P279+ wd:Q1364 } UNION { ?s wdt:P279+ wd:Q11004 } ?s wdt:P18 ?img. ${SL} ${ART}`,
    skip: (r) => /\(|berry$|^fruit|vegetable|^nut$/i.test(r.sLabel),
    makers: [{ id: "food-produce", kind: "image", q: () => "What is this?" }] },
];

// ---------------------------------------------------------------- building questions
const COUNTRIES = new Set(); // modern sovereign states, filled by the first (capital) query
function groupRows(src, rows) {
  const by = new Map();
  for (const r of rows) {
    if (!r.s || !r.art || isQid(r.sLabel) || !r.sLabel || r.sLabel.length > 70) continue;
    if (src.skip && src.skip(r)) continue;
    const id = qid(r.s);
    let g = by.get(id);
    if (!g) by.set(id, (g = { id, label: r.sLabel, sl: +r.sl || 0, art: r.art, img: null, values: new Map(), nums: [], row: r }));
    if (r.img && !g.img) g.img = IMG(r.img);
    if (r.flag && !g.flag) g.flag = IMG(r.flag);
    const val = src.value ? src.value(r) : r.vLabel;
    if (src.modernCountry && COUNTRIES.size && !COUNTRIES.has(norm(val || ""))) continue;
    if (val && !isQid(val) && val.length <= 70) {
      const prev = g.values.get(norm(val));
      g.values.set(norm(val), { label: capFirst(val), id: r.v ? qid(r.v) : val, img: (prev && prev.img) || (r.vimg ? IMG(r.vimg) : null) });
    }
    const n = src.num ? src.num(r) : r.num != null ? +r.num : null;
    if (n != null && !Number.isNaN(n)) g.nums.push(n);
  }
  if (src.id === "country-capital") for (const g of by.values()) COUNTRIES.add(norm(g.label));
  if (src.reduce) for (const g of by.values()) {
    const keep = new Set(src.reduce(g.values));
    for (const k of [...g.values.keys()]) if (!keep.has(k)) g.values.delete(k);
  }
  return [...by.values()];
}

// Popularity → difficulty 1 (easy) .. 3 (hard), by rank within the template.
function rankDifficulty(groups, src, maker) {
  const sorted = [...groups].sort((a, b) => b.sl - a.sl);
  const d = new Map();
  sorted.forEach((g, i) => {
    let lvl = src.diff ? src.diff(g.row) : i < sorted.length * 0.35 ? 1 : i < sorted.length * 0.7 ? 2 : 3;
    lvl = Math.min(3, lvl + (maker.dPlus || 0));
    d.set(g.id, lvl);
  });
  return d;
}

function yearChoices(y) {
  const span = y < 1800 ? 40 : y < 1950 ? 12 : 6;
  const set = new Set();
  while (set.size < 6) {
    const off = (rand(span) + 1) * (Math.random() < 0.5 ? -1 : 1);
    const c = y + off;
    if (c !== y && c > 0 && c <= new Date().getUTCFullYear()) set.add(String(c));
  }
  return [...set];
}

const ordinal = (n) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

// Which picture (if any) a maker shows: "s" = the subject's photo, "flag" = its flag, "v" = the answer value's photo.
function pic(maker, g, v) {
  const k = maker.img || (maker.withImg ? "s" : null);
  return k === "flag" ? g.flag : k === "s" ? g.img : k === "v" && v ? v.img : null;
}
const withPic = (url) => (url ? { img: url } : {});

function makeQuestions(src, maker, groups) {
  const out = [];
  const diff = rankDifficulty(groups, src, maker);
  const base = (g, extra) => ({ id: `${maker.id}:${g.id}`, c: src.cat, t: maker.id, d: diff.get(g.id), src: g.art, ...extra });
  const nChoices = (maker.choices || 4) - 1;

  if (maker.kind === "pick") {
    const pool = new Map();
    groups.forEach((g) => g.values.forEach((v, k) => pool.set(k, v.label)));
    for (const g of groups) {
      if (!g.values.size || (maker.single && g.values.size > 1)) continue;
      if (maker.avoid && [...g.values.values()].some((v) => maker.avoid.includes(v.id))) continue; // single: skip disputed / shared answers
      const vals = [...g.values.keys()];
      if (!maker.overlapOk && vals.some((k) => norm(g.label).includes(k) || k.includes(norm(g.label)))) continue; // answer given away
      const others = [...pool.entries()].filter(([k]) => !g.values.has(k)).map(([, l]) => l);
      if (others.length < nChoices) continue;
      const a = g.values.get(vals[0]).label;
      out.push(base(g, { q: maker.q(g.label), a, w: pickN(others, Math.max(nChoices, 6)), ...withPic(pic(maker, g, g.values.get(vals[0]))), n: nChoices + 1 }));
    }
  } else if (maker.kind === "reverse") {
    for (const g of groups) {
      for (const [k, v] of g.values) {
        // Skip values shared by several subjects (ambiguous).
        if (groups.filter((o) => o.values.has(k)).length > 1) continue;
        if (!maker.overlapOk && (norm(g.label).includes(k) || k.includes(norm(g.label)))) continue;
        const others = groups.filter((o) => o !== g).map((o) => o.label);
        out.push(base(g, { id: `${maker.id}:${g.id}`, q: maker.q(v.label), a: g.label, w: pickN(others, 6), n: 4, ...withPic(pic(maker, g, v)) }));
        break;
      }
    }
  } else if (maker.kind === "image") {
    const withImg = groups.filter((g) => g.img && (!maker.minSl || g.sl >= maker.minSl));
    for (const g of withImg) {
      const others = withImg.filter((o) => o !== g && norm(o.label) !== norm(g.label)).map((o) => o.label);
      out.push(base(g, { q: maker.q(g.label), a: capFirst(g.label), w: pickN(others, 6).map(capFirst), img: g.img, n: 4 }));
    }
  } else if (maker.kind === "year") {
    for (const g of groups) {
      if (!g.nums.length) continue;
      const y = Math.min(...g.nums);
      if (y < 1000) continue;
      out.push(base(g, { q: maker.q(g.label), a: String(y), w: yearChoices(y), sort: 1, n: 4, ...withPic(pic(maker, g)) }));
    }
  } else if (maker.kind === "numbered") {
    // e.g. US presidents by ordinal; one person can hold several numbers (Cleveland) — skip those.
    const byNum = new Map();
    for (const g of groups) for (const n of new Set(g.nums)) byNum.set(n, g);
    for (const g of groups) {
      const nums = [...new Set(g.nums)];
      if (nums.length !== 1) continue;
      const others = groups.filter((o) => o !== g).map((o) => o.label);
      out.push(base(g, { q: maker.q(ordinal(nums[0])), a: g.label, w: pickN(others, 6), n: 4 }));
    }
  } else if (maker.kind === "numberedYear") {
    for (const g of groups) {
      if (g.nums.length !== 1) continue;
      const y = g.nums[0];
      const others = groups.filter((o) => o !== g).map((o) => o.label);
      out.push(base(g, { q: maker.q(y), a: g.label, w: pickN(others, 6), n: 4, d: y >= 1990 ? 2 : 3 }));
    }
  } else if (maker.kind === "compare") {
    const items = groups.filter((g) => g.nums.length).map((g) => ({
      id: g.id, label: g.label, sl: g.sl, art: g.art,
      num: maker.lower ? Math.min(...g.nums) : Math.max(...g.nums),
      pic: maker.choiceImg === "flag" ? g.flag : maker.choiceImg ? g.img : null,
    })).filter((x) => !maker.choiceImg || x.pic); // picture-choice questions need a picture on both sides
    const famous = [...items].sort((a, b) => b.sl - a.sl);
    const wanted = (maker.cap || CAP_COMPARE) * 2;
    const seen = new Set();
    for (let tries = 0; tries < wanted * 20 && out.length < wanted; tries++) {
      // Bias pairs toward famous subjects.
      const pickOne = () => famous[Math.floor(Math.pow(Math.random(), 1.6) * famous.length)];
      const x = pickOne(), y = pickOne();
      if (!x || !y || x === y || norm(x.label) === norm(y.label)) continue;
      const key = [x.id, y.id].sort().join("-");
      if (seen.has(key)) continue;
      if (maker.ratio && Math.max(x.num, y.num) / Math.max(1, Math.min(x.num, y.num)) < maker.ratio) continue;
      if (maker.minDiff && Math.abs(x.num - y.num) < maker.minDiff) continue;
      if (maker.maxDiff && Math.abs(x.num - y.num) > maker.maxDiff) continue;
      seen.add(key);
      const win = maker.lower ? (x.num < y.num ? x : y) : (x.num > y.num ? x : y);
      const lose = win === x ? y : x;
      const rk = (o) => famous.indexOf(o) / famous.length;
      const fame = Math.max(rk(x), rk(y));
      const close = maker.ratio ? Math.max(x.num, y.num) / Math.min(x.num, y.num) < maker.ratio * 1.6
        : Math.abs(x.num - y.num) < (maker.minDiff || 1) * 2.5;
      const d = Math.min(3, 1 + (fame > 0.4 ? 1 : 0) + (close ? 1 : 0));
      out.push({ id: `${maker.id}:${key}`, c: src.cat, t: maker.id, d, q: maker.q(), a: win.label, w: [lose.label], n: 2,
        note: `${maker.note(win)} · ${maker.note(lose)}`, src: win.art,
        ...(maker.choiceImg ? { ai: win.pic, wi: [lose.pic] } : {}) });
    }
  }
  if (maker.needImg) out.splice(0, out.length, ...out.filter((q) => q.img));
  // Display-friendly answers.
  for (const q of out) {
    if (!q.img) q.q = q.q.replace(" (pictured)", "");
    q.a = capFirst(q.a); q.w = q.w.map(capFirst);
    const keep = q.w.map((w, i, arr) => norm(w) !== norm(q.a) && arr.findIndex((x) => norm(x) === norm(w)) === i);
    q.w = q.w.filter((_, i) => keep[i]);
    if (q.wi) q.wi = q.wi.filter((_, i) => keep[i]);
  }
  return out.filter((q) => q.w.length >= q.n - 1);
}

// ---------------------------------------------------------------- On this day
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
async function onThisDay(dateStr) {
  const [, mm, dd] = dateStr.split("-");
  const j = await http(`https://en.wikipedia.org/api/rest_v1/feed/onthisday/selected/${mm}/${dd}`);
  const evs = (j.selected || []).filter((e) => e.year >= 1600 && e.text && e.text.length <= 230 && !e.text.includes(String(e.year)));
  const sorted = shuffle(evs).sort((a, b) => (b.year >= 1850) - (a.year >= 1850));
  return sorted.slice(0, 3).map((e, i) => {
    const page = (e.pages || [])[0];
    return {
      id: `hist-otd:${mm}${dd}-${e.year}`, c: "hist", t: "hist-otd", d: 2, otd: `${mm}-${dd}`,
      q: `On ${MONTHS[+mm - 1]} ${+dd}: ${e.text.replace(/\s+/g, " ").trim()} — in what year did this happen?`,
      a: String(e.year), w: yearChoices(e.year), sort: 1, n: 4,
      src: page && page.content_urls ? page.content_urls.desktop.page : null,
    };
  });
}

// ---------------------------------------------------------------- bank update
async function loadJson(file, fallback) {
  try { return JSON.parse(await readFile(join(DATA, file), "utf8")); } catch { return fallback; }
}

function strip(q) { // drop nulls so the files stay small
  return Object.fromEntries(Object.entries(q).filter(([, v]) => v != null));
}

function mergeTemplate(oldQs, fresh, cap, stamp) {
  const freshById = new Map(fresh.map((q) => [q.id, q]));
  // Keep old questions that still check out against today's Wikidata (refreshed text + distractors).
  let kept = oldQs.filter((q) => freshById.has(q.id)).map((q) => ({ ...freshById.get(q.id), added: q.added }));
  const unseen = shuffle(fresh.filter((q) => !oldQs.some((o) => o.id === q.id)));
  // Rotate: retire the oldest few so there is room for new ones.
  if (kept.length >= cap && unseen.length) {
    const drop = Math.min(unseen.length, Math.max(2, Math.round(cap * ROTATE)));
    kept = kept.sort((a, b) => (a.added < b.added ? -1 : 1)).slice(drop);
  }
  // Fill up, balancing difficulty.
  const byD = [1, 2, 3].map((d) => unseen.filter((q) => q.d === d));
  while (kept.length < cap && byD.some((l) => l.length)) {
    for (const l of byD) if (l.length && kept.length < cap) kept.push({ ...l.shift(), added: stamp });
  }
  return kept;
}

function buildDaily(bankAll, daily, stamp) {
  const days = daily.days || {};
  const recent = new Set(daily.recent || []);
  for (const k of Object.keys(days)) if (k < today(-7)) delete days[k];
  for (let i = 0; i <= DAILY_AHEAD; i++) {
    const date = today(i);
    if (days[date]) continue;
    const pool = bankAll.filter((q) => !recent.has(q.id) && !q.otd);
    const pick = [];
    const used = { cat: {}, t: {} };
    const plan = [1, 1, 1, 2, 2, 2, 2, 3, 3, 3];
    for (const d of plan) {
      const cands = shuffle(pool.filter((q) => q.d === d && !pick.includes(q) && (used.cat[q.c] || 0) < 2 && !used.t[q.t]));
      const q = cands[0] || shuffle(pool.filter((x) => !pick.includes(x)))[0];
      if (!q) break;
      pick.push(q); used.cat[q.c] = (used.cat[q.c] || 0) + 1; used.t[q.t] = 1;
    }
    // Swap in an "On this day" question for that date if we have one.
    const otd = bankAll.find((q) => q.otd === date.slice(5) && !recent.has(q.id));
    if (otd && pick.length >= 5) pick[5] = otd;
    pick.forEach((q) => recent.add(q.id));
    days[date] = pick.map((q) => ({ ...q, w: pickN(q.w, q.n - 1) }));
  }
  return { updated: stamp, days, recent: [...recent].slice(-900) };
}

async function main() {
  const stamp = new Date().toISOString().slice(0, 10);
  const banks = {};
  for (const c of Object.keys(CATS)) banks[c] = (await loadJson(`${c}.json`, { questions: [] })).questions;
  const report = [];

  for (const src of SOURCES) {
    const makers = src.makers.filter((m) => !ONLY || ONLY.has(m.id) || ONLY.has(src.id));
    if (!makers.length) continue;
    let rows;
    const t0 = Date.now();
    try { rows = await sparql(src.query); }
    catch (e) { report.push(`✗ ${src.id}: ${e.message} (kept existing)`); console.error(`✗ ${src.id}: ${e.message}`); continue; }
    console.error(`· ${src.id}: ${rows.length} rows in ${Date.now() - t0}ms`);
    const groups = groupRows(src, rows);
    for (const m of makers) {
      const qs = makeQuestions(src, m, groups);
      if (SAMPLE) {
        console.log(`\n=== ${m.id}  (${qs.length} questions from ${groups.length} subjects, ${Date.now() - t0}ms)`);
        for (const q of pickN(qs, 4)) console.log(`  [d${q.d}] ${q.q}${q.img ? " 🖼" : ""}\n        ✓ ${q.a}   ✗ ${q.w.slice(0, q.n - 1).join(" | ")}${q.note ? `\n        (${q.note})` : ""}`);
        continue;
      }
      const cap = m.cap || (m.kind === "compare" ? CAP_COMPARE : CAP_PICK);
      const old = banks[src.cat].filter((q) => q.t === m.id);
      const merged = qs.length ? mergeTemplate(old, qs, cap, stamp) : old;
      banks[src.cat] = banks[src.cat].filter((q) => q.t !== m.id).concat(merged);
      report.push(`✓ ${m.id}: ${merged.length} (${qs.length} possible)`);
    }
    await sleep(1500); // be polite to the query service
  }

  // On this day: fetch the coming week.
  const otd = [];
  for (let i = 0; i <= DAILY_AHEAD; i++) {
    try { otd.push(...(await onThisDay(today(i)))); } catch (e) { report.push(`✗ on-this-day ${today(i)}: ${e.message}`); }
  }
  if (SAMPLE) {
    console.log(`\n=== hist-otd (${otd.length})`);
    otd.slice(0, 4).forEach((q) => console.log(`  ${q.q}\n        ✓ ${q.a}   ✗ ${q.w.slice(0, 3).join(" | ")}`));
    return;
  }
  const otdIds = new Set(otd.map((q) => q.id));
  banks.hist = banks.hist.filter((q) => q.t !== "hist-otd" || !otdIds.has(q.id))
    .concat(otd.map((q) => ({ ...q, added: stamp })));
  // Keep the last ~120 on-this-day questions in the bank.
  const otdAll = banks.hist.filter((q) => q.t === "hist-otd").sort((a, b) => (a.added < b.added ? 1 : -1));
  const otdKeep = new Set(otdAll.slice(0, 120).map((q) => q.id));
  banks.hist = banks.hist.filter((q) => q.t !== "hist-otd" || otdKeep.has(q.id));

  await mkdir(DATA, { recursive: true });
  const counts = {};
  for (const [c, qs] of Object.entries(banks)) {
    counts[c] = qs.length;
    const sorted = [...qs].sort((a, b) => (a.id < b.id ? -1 : 1)).map(strip);
    await writeFile(join(DATA, `${c}.json`), JSON.stringify({ cat: c, name: CATS[c], updated: stamp, questions: sorted }) + "\n");
  }
  const all = Object.values(banks).flat();
  const daily = buildDaily(all, await loadJson("daily.json", {}), stamp);
  await writeFile(join(DATA, "daily.json"), JSON.stringify(daily) + "\n");
  await writeFile(join(DATA, "meta.json"), JSON.stringify({
    updated: stamp, total: all.length, counts, categories: CATS,
    sources: "Questions generated from Wikidata (CC0) and Wikipedia (CC BY-SA 4.0).",
  }, null, 1) + "\n");
  console.log(report.join("\n"));
  console.log(`\nTotal ${all.length} questions:`, counts);
}

main().catch((e) => { console.error(e); process.exit(1); });
