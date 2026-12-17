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
//   node trivia/tools/generate.mjs --offline  # no network: re-apply curated questions, retirements and clean-ups
//
// Hand-written questions live in trivia/curated/<cat>.json and are merged in on every run (never rotated out).
//
// No npm dependencies (Node 20+).

import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, "..", "data");
// Wikimedia's User-Agent policy (https://foundation.wikimedia.org/wiki/Policy:User-Agent_policy) asks scripts to send
// "name/version (contact) library/version", with "bot" in it so the traffic is classed as automated. Contact = site + repo.
export const userAgent = (task) =>
  `NightlyTableTriviaBot/1.0 (https://nightlytable.com; https://github.com/scott-jeffers/Scotts-Game-Room; ${task}) node/${process.versions.node}`;
const UA = userAgent("nightly question builder");
const args = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, v] = a.replace(/^--/, "").split("="); return [k, v ?? true]; }));
const SAMPLE = !!args.sample;
const ONLY = args.only ? new Set(String(args.only).split(",")) : null;
const OFFLINE = !!args.offline;
const CURATED = join(HERE, "..", "curated");

export const CATS = {
  geo: "Geography", hist: "History", sci: "Science & Nature", art: "Art & Books",
  film: "Movies, TV & Games", music: "Music", sport: "Sports", food: "Food & Drink",
};
const CAP_PICK = 250;      // max questions kept per template (a maker can set its own cap)
const CAP_COMPARE = 50;    // "which is bigger/older" pairs: fewer, they get samey
const CAP_YEAR = 50;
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
      if (!res.ok) { const e = new Error(`HTTP ${res.status} ${await res.text().then((t) => t.slice(0, 200))}`); e.final = true; throw e; }
      return await res.json();
    } catch (e) {
      if (attempt === 3 || e.final) throw e; // 4xx won't fix itself — don't wait around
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
// Filters for the famous-faces rounds.
const NOT_POL = `FILTER NOT EXISTS { ?s wdt:P39 [] }`;                // held a political office
const NOT_ATH = `FILTER NOT EXISTS { ?s wdt:P1532|wdt:P54 [] }`;     // plays for a team or a sporting nation
const NOT_WRITER = `FILTER NOT EXISTS { ?s wdt:P106 ?x. VALUES ?x { wd:Q6625963 wd:Q4964182 wd:Q901 wd:Q4773904 } }`; // music stars often paint or write poems too
const NOT_ARTS = `FILTER NOT EXISTS { ?s wdt:P106 ?x. VALUES ?x { wd:Q6625963 wd:Q49757 wd:Q214917 wd:Q1028181 wd:Q4964182
  wd:Q901 wd:Q82594 wd:Q131524 wd:Q4773904 } }`; // novelist, poet, playwright, painter, philosopher, scientist, computer scientist, entrepreneur, anthropologist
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
export const SOURCES = [
  // ----- Geography
  // Continents run first: they power "same continent" wrong answers for every country question after them.
  { id: "country-continent", cat: "geo",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?flag ?sl ?art WHERE { ${COUNTRY} ?s wdt:P30 ?v. ?v wdt:P31 wd:Q5107. OPTIONAL { ?s wdt:P41 ?flag } ${SL} ${ART}`,
    makers: [{ id: "geo-continent", kind: "pick", img: "flag", cap: 100, q: [
      (s) => `Which continent is ${s} in?`,
      (s) => `${s} (flag pictured) is on which continent?`,
      (s) => `You're in ${s}. Which continent are you on?`] }] },
  { id: "country-capital", cat: "geo",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?flag ?vimg ?sl ?art WHERE { ${COUNTRY} ?s wdt:P36 ?v. OPTIONAL { ?s wdt:P41 ?flag } OPTIONAL { ?v wdt:P18 ?vimg } ${SL} ${ART}`,
    skip: (r) => ["Q801", "Q219060"].includes(qid(r.s)), // Israel / Palestine: capital is disputed
    makers: [
      { id: "geo-capital", kind: "pick", img: "flag", q: [
        (s) => `What is the capital of ${s}?`,
        (s) => `Name the capital city of ${s}.`,
        (s) => `${s}'s government sits in which city?`] },
      { id: "geo-capital-rev", kind: "reverse", img: "v", q: [
        (v) => `${v} (pictured) is the capital of which country?`,
        (v) => `Which country has ${v} (pictured) as its capital?`] },
    ] },
  { id: "country-flag", cat: "geo",
    query: `SELECT ?s ?sLabel ?img ?sl ?art WHERE { ${COUNTRY} ?s wdt:P41 ?img. ${SL} ${ART}`,
    makers: [{ id: "geo-flag", kind: "image", q: ["Which country's flag is this?", "Whose flag is this?", "Name the country that flies this flag."] }] },
  { id: "country-currency", cat: "geo",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?flag ?sl ?art WHERE { ${COUNTRY} ?s wdt:P38 ?v. OPTIONAL { ?s wdt:P41 ?flag } ${SL} ${ART}`,
    makers: [{ id: "geo-currency", kind: "pick", img: "flag", dPlus: 1, cap: 120, q: [
      (s) => `What is the official currency of ${s}?`,
      (s) => `You're paying for dinner in ${s}. What currency do you use?`] }] },
  { id: "country-borders", cat: "geo",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?flag ?sl ?art WHERE { ${COUNTRY} ?s wdt:P47 ?v. ?v wdt:P31 wd:Q3624078. OPTIONAL { ?s wdt:P41 ?flag } ${SL} ${ART}`,
    // The Kingdoms of Denmark / the Netherlands include overseas parts (Greenland, Aruba…), so their "neighbours" confuse.
    skip: (r) => ["Q756617", "Q29999"].includes(qid(r.s)) || ["Q756617", "Q29999"].includes(qid(r.v)),
    makers: [{ id: "geo-border", kind: "notNeighbor", img: "flag", dPlus: 1, q: [
      (s) => `Which of these countries does NOT border ${s}?`,
      (s) => `Three of these share a border with ${s}. Which one doesn't?`] }] },
  { id: "city-country", cat: "geo",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?sl ?art WHERE { VALUES ?ct { wd:Q1637706 wd:Q200250 } ?s wdt:P31 ?ct; wdt:P17 ?v.
      ?v wdt:P31 wd:Q3624078. ${SL} FILTER(?sl >= 60) OPTIONAL { ?s wdt:P18 ?img } ${ART}`,
    skip: (r) => ["Q8646", "Q14773", "Q334"].includes(qid(r.s)),
    makers: [
      { id: "geo-city", kind: "pick", img: "s", q: [
        (s) => `${s} (pictured) is a city in which country?`,
        (s) => `Which country would you fly to for a trip to ${s} (pictured)?`] },
      { id: "geo-city-photo", kind: "image", minSl: 110, dPlus: 1, cap: 100, q: ["Which city is this?", "Name this city.", "Where in the world are you?"] },
    ] },
  { id: "airport", cat: "geo",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?code ?sl ?art WHERE { ?s wdt:P31 wd:Q644371; wdt:P238 ?code; wikibase:sitelinks ?sl. FILTER(?sl >= 40) ?s wdt:P931 ?v. ${ART}`,
    skip: (r) => /municipality|county|prefecture|district|region|province|metropolitan|area|state|island|bodetabek|greater /i.test(r.vLabel || ""),
    makers: [{ id: "geo-airport", kind: "pick", dPlus: 1, q: [
      (s, g) => `Your luggage tag says ${g.row.code}. Which city are you flying to?`,
      (s, g) => `The airport code ${g.row.code} belongs to which city?`] }] },
  { id: "car-brand", cat: "geo", modernCountry: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?sl ?art WHERE { ?s wdt:P31 wd:Q786820; wikibase:sitelinks ?sl. FILTER(?sl >= 40) ?s wdt:P17 ?v. ${ART}`,
    makers: [{ id: "geo-car", kind: "pick", single: true, q: [
      (s) => `Which country does the car maker ${s} come from?`,
      (s) => `${s} cars were first built in which country?`] }] },
  { id: "country-pop", cat: "geo",
    query: `SELECT ?s ?sLabel ?num ?flag ?sl ?art WHERE { ${COUNTRY} ?s wdt:P1082 ?num. OPTIONAL { ?s wdt:P41 ?flag } ${SL} ${ART}`,
    makers: [{ id: "geo-pop", kind: "compare", choiceImg: "flag", cap: 330, q: ["Which country has more people?", "Which country has the bigger population?"], ratio: 1.5,
      note: (x) => `${x.label}: about ${fmtPop(x.num)}` }] },
  { id: "mountain-height", cat: "geo",
    query: `SELECT ?s ?sLabel ?num ?img ?sl ?art WHERE { ${VITAL} ?s wdt:P31 wd:Q8502; p:P2044/psn:P2044/wikibase:quantityAmount ?num. OPTIONAL { ?s wdt:P18 ?img } ${SL} ${ART}`,
    makers: [{ id: "geo-mountain", kind: "compare", choiceImg: "s", q: ["Which mountain is taller?", "Which peak rises higher?"], ratio: 1.1, cap: 150,
      note: (x) => `${x.label}: ${fmtNum(x.num)} m` }] },
  { id: "river-length", cat: "geo",
    query: `SELECT ?s ?sLabel ?num ?img ?sl ?art WHERE { ${VITAL} ?s wdt:P31 wd:Q4022; p:P2043/psn:P2043/wikibase:quantityAmount ?num. OPTIONAL { ?s wdt:P18 ?img } ${SL} ${ART}`,
    makers: [{ id: "geo-river", kind: "compare", choiceImg: "s", cap: 240, q: ["Which river is longer?", "Which river runs further?"], ratio: 1.25,
      note: (x) => `${x.label}: ${fmtNum(x.num / 1000)} km` }] },
  { id: "skyscraper", cat: "geo",
    query: `SELECT ?s ?sLabel ?num ?img ?sl ?art WHERE { ?s wdt:P31 wd:Q11303; wikibase:sitelinks ?sl. FILTER(?sl >= 30) ?s p:P2048/psn:P2048/wikibase:quantityAmount ?num. ?s wdt:P18 ?img. ${ART}`,
    makers: [{ id: "geo-skyscraper", kind: "compare", choiceImg: "s", cap: 60, q: ["Which building is taller?", "Which skyscraper reaches higher?"], ratio: 1.08,
      note: (x) => `${x.label}: ${fmtNum(x.num)} m` }] },
  // ----- Dec 2026 doubling: more "which is bigger / further / older" pairs, with pictures on both sides.
  { id: "city-pop", cat: "geo",
    query: `SELECT ?s ?sLabel ?num ?img ?sl ?art WHERE { VALUES ?ct { wd:Q1637706 wd:Q200250 } ?s wdt:P31 ?ct; wdt:P1082 ?num; wdt:P18 ?img. ${SL} FILTER(?sl >= 80) ${ART}`,
    skip: (r) => ["Q11725"].includes(qid(r.s)), // Chongqing: the "city" is a province-sized municipality
    makers: [{ id: "geo-city-pop", kind: "compare", choiceImg: "s", cap: 310, ratio: 1.35, maxRatio: 3,
      q: ["Which city has more people living inside its city limits?", "Counting only the city itself (not the suburbs), which is bigger?"],
      note: (x) => `${x.label}: about ${fmtPop(x.num)} people` }] },
  { id: "city-lat", cat: "geo",
    query: `SELECT ?s ?sLabel ?coord ?img ?sl ?art WHERE { VALUES ?ct { wd:Q1637706 wd:Q200250 wd:Q5119 } ?s wdt:P31 ?ct; wdt:P625 ?coord; wdt:P18 ?img. ${SL} FILTER(?sl >= 80) ${ART}`,
    num: (r) => { const m = /Point\((-?[\d.]+) (-?[\d.]+)\)/.exec(r.coord || ""); return m ? Math.round(+m[2] * 10) / 10 : NaN; },
    makers: [
      { id: "geo-north", kind: "compare", choiceImg: "s", cap: 100, minDiff: 3, maxDiff: 20,
        q: ["Which city is further north?", "Map-free challenge: which of these cities lies further north?"],
        note: (x) => `${x.label}: ${Math.abs(x.num)}°${x.num >= 0 ? "N" : "S"}` },
      { id: "geo-south", kind: "compare", choiceImg: "s", cap: 50, minDiff: 3, maxDiff: 20, lower: true,
        q: ["Which city is further south?", "No maps allowed: which of these cities is further south?"],
        note: (x) => `${x.label}: ${Math.abs(x.num)}°${x.num >= 0 ? "N" : "S"}` },
    ] },
  { id: "country-area", cat: "geo",
    query: `SELECT ?s ?sLabel ?num ?flag ?sl ?art WHERE { ${COUNTRY} ?s p:P2046/psn:P2046/wikibase:quantityAmount ?num. OPTIONAL { ?s wdt:P41 ?flag } ${SL} ${ART}`,
    makers: [{ id: "geo-area", kind: "compare", choiceImg: "flag", cap: 300, ratio: 1.3, maxRatio: 3,
      q: ["Which country is bigger by area?", "Which country covers more land?"],
      note: (x) => `${x.label}: ${fmtNum(x.num / 1e6)} km²` }] },
  { id: "island-area", cat: "geo",
    query: `SELECT ?s ?sLabel ?num ?img ?sl ?art WHERE { ?s wdt:P31 wd:Q23442; p:P2046/psn:P2046/wikibase:quantityAmount ?num; wdt:P18 ?img. ${SL} FILTER(?sl >= 60) ${ART}`,
    makers: [{ id: "geo-island", kind: "compare", choiceImg: "s", cap: 170, ratio: 1.3, maxRatio: 4,
      q: ["Which island is bigger?", "Shipwrecked! Which island gives you more room to explore?"],
      note: (x) => `${x.label}: ${fmtNum(x.num / 1e6)} km²` }] },
  { id: "lake-area", cat: "geo",
    query: `SELECT ?s ?sLabel ?num ?img ?sl ?art WHERE { ?s wdt:P31 wd:Q23397; p:P2046/psn:P2046/wikibase:quantityAmount ?num; wdt:P18 ?img. ${SL} FILTER(?sl >= 50) ${ART}`,
    makers: [{ id: "geo-lake", kind: "compare", choiceImg: "s", cap: 80, ratio: 1.3, maxRatio: 4,
      q: ["Which lake is bigger?", "Which lake covers more area?"],
      note: (x) => `${x.label}: ${fmtNum(x.num / 1e6)} km²` }] },
  { id: "waterfall-height", cat: "geo",
    query: `SELECT ?s ?sLabel ?num ?img ?sl ?art WHERE { ?s wdt:P31 wd:Q34038; p:P2048/psn:P2048/wikibase:quantityAmount ?num; wdt:P18 ?img. ${SL} FILTER(?sl >= 25) ${ART}`,
    makers: [{ id: "geo-waterfall", kind: "compare", choiceImg: "s", cap: 50, ratio: 1.3, maxRatio: 5,
      q: ["Which waterfall is taller?", "Which waterfall has the longer drop?"],
      note: (x) => `${x.label}: ${fmtNum(x.num)} m` }] },
  { id: "landmark", cat: "geo", modernCountry: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?sl ?art WHERE { ${VITAL}
      VALUES ?k { wd:Q12518 wd:Q16970 wd:Q23413 wd:Q839954 wd:Q4989906 wd:Q2977 wd:Q44539 wd:Q12280 wd:Q16560 wd:Q11303 wd:Q570116
        wd:Q1081138 wd:Q57821 wd:Q32815 wd:Q12570 wd:Q179700 wd:Q483453 wd:Q24398318 wd:Q33506 wd:Q1440300 wd:Q53060 wd:Q15243209 }
      ?s wdt:P31 ?k; wdt:P18 ?img; wdt:P17 ?v. ${SL} ${ART}`,
    makers: [
      { id: "geo-landmark", kind: "image", q: ["Which famous place is this?", "Where in the world is this?", "Name this landmark."] },
      { id: "geo-landmark-country", kind: "pick", img: "s", single: true, avoid: ["Q801", "Q219060"], q: [ // avoid: disputed sovereignty
        (s) => `This is ${s}. Which country is it in?`,
        (s) => `To visit ${s} (pictured), which country do you go to?`] },
    ] },
  { id: "country-map", cat: "geo",
    query: `SELECT ?s ?sLabel ?img ?sl ?art WHERE { ${COUNTRY} ?s wdt:P242 ?img. ${SL} ${ART}`,
    makers: [{ id: "geo-map", kind: "image", dPlus: 1, q: ["Which country is highlighted on this map?", "Name the highlighted country."] }] },

  // ----- History
  { id: "people-born", cat: "hist",
    query: `SELECT ?s ?sLabel ?t ?sl ?art WHERE { ?s wdt:P5008 wd:Q6173448; wdt:P31 wd:Q5; wdt:P569 ?t. ${SL} ${ART}`,
    num: (r) => yearOf(r.t), skip: (r) => yearOf(r.t) < 1000,
    makers: [{ id: "hist-born", kind: "compare", cap: 160, q: ["Who was born first?", "Who's older?"], lower: true, minDiff: 8, maxDiff: 90,
      note: (x) => `${x.label}: born ${fmtYear(x.num)}` }] },
  { id: "war-start", cat: "hist", era: true,
    query: `SELECT ?s ?sLabel ?t ?sl ?art WHERE { ${VITAL} VALUES ?w { wd:Q198 wd:Q103495 wd:Q8465 wd:Q10931 } ?s wdt:P31 ?w; wdt:P580 ?t. ${SL} ${ART}`,
    num: (r) => yearOf(r.t), skip: (r) => yearOf(r.t) < 1000,
    makers: [
      { id: "hist-war", kind: "year", cap: 60, q: (s) => `In what year did ${/^(World War|Operation)/.test(s) ? "" : "the "}${s} begin?` },
      { id: "hist-war-first", kind: "compare", q: ["Which began first?", "Which started earlier?"], lower: true, minDiff: 10, maxDiff: 150, cap: 100,
        note: (x) => `${x.label}: ${x.num}` },
    ] },
  { id: "built-first", cat: "hist",
    query: `SELECT ?s ?sLabel ?t ?img ?sl ?art WHERE { ${VITAL}
      VALUES ?k { wd:Q12518 wd:Q16970 wd:Q23413 wd:Q839954 wd:Q4989906 wd:Q2977 wd:Q44539 wd:Q12280 wd:Q16560 wd:Q11303 wd:Q570116
        wd:Q1081138 wd:Q57821 wd:Q32815 wd:Q12570 wd:Q179700 wd:Q483453 wd:Q24398318 wd:Q33506 wd:Q1440300 wd:Q53060 wd:Q15243209 }
      ?s wdt:P31 ?k; wdt:P571 ?t; wdt:P18 ?img. ${SL} ${ART}`,
    num: (r) => yearOf(r.t), skip: (r) => /^(Babylon|Thebes|Troy|Jericho|Ur|Uruk|Memphis)$/.test(r.sLabel),
    makers: [{ id: "hist-built-first", kind: "compare", choiceImg: "s", cap: 190, lower: true, minDiff: 40, maxDiff: 700,
      q: ["Which was built first?", "Which of these is older?"],
      note: (x) => `${x.label}: ${fmtYear(x.num)}` }] },
  { id: "us-president", cat: "hist",
    query: `SELECT ?s ?sLabel ?num ?sl ?art WHERE { ?s p:P39 ?st. ?st ps:P39 wd:Q11696; pq:P1545 ?num. ${SL} ${ART}`,
    makers: [{ id: "hist-president", kind: "numbered", q: [(n) => `Who was the ${n} President of the United States?`, (n) => `Which man served as the ${n} U.S. President?`] }] },
  { id: "nobel", cat: "hist",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?sl ?art WHERE { ?s wdt:P5008 wd:Q6173448; wdt:P31 wd:Q5; wdt:P166 ?v. ?v wdt:P279 wd:Q7191. ${SL} ${ART}`,
    value: (r) => ({ "Nobel Peace Prize": "Peace", "Nobel Prize in Physics": "Physics", "Nobel Prize in Chemistry": "Chemistry",
      "Nobel Prize in Literature": "Literature", "Nobel Prize in Physiology or Medicine": "Medicine",
      "Nobel Memorial Prize in Economic Sciences": "Economics" }[r.vLabel]),
    makers: [{ id: "hist-nobel", kind: "pick", choices: 4, q: [
      (s) => `${s} won a Nobel Prize in which field?`,
      (s) => `Which Nobel Prize did ${s} receive?`] }] },

  // ----- Science & Nature
  { id: "element", cat: "sci",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?num ?img ?sl ?art WHERE { ?s wdt:P31 wd:Q11344; wdt:P246 ?v; wdt:P1086 ?num. FILTER(?num <= 92) OPTIONAL { ?s wdt:P18 ?img } ${SL} ${ART}`,
    diff: (r) => (+r.num <= 20 ? 1 : +r.num <= 56 ? 2 : 3),
    makers: [
      // Tempting wrong symbols: ones starting with the element's first letter (Gold → Ga, Gd, Ge…) or the real symbol's.
      { id: "sci-symbol", cap: 30, kind: "pick", overlapOk: true, img: "s",
        vnear: (a, c, g) => (c[0] === g.label[0].toUpperCase() ? 3 : 0) + (c[0] === a[0] ? 2 : 0),
        q: [(s) => `What is the chemical symbol for ${s}?`, (s) => `On the periodic table, ${s.toLowerCase()} is written as…`] },
      { id: "sci-symbol-rev", cap: 30, kind: "reverse", overlapOk: true,
        rnear: (v, o) => ([...o.values.values()].some((x) => x.label[0] === v.label[0]) ? 3 : 0) + (o.label[0].toUpperCase() === v.label[0] ? 2 : 0),
        q: [(v) => `Which element has the chemical symbol ${v}?`, (v) => `${v} on the periodic table stands for…`] },
    ] },
  { id: "moon-planet", cat: "sci",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?sl ?art WHERE { VALUES ?v { wd:Q111 wd:Q319 wd:Q193 wd:Q324 wd:Q332 } ?s wdt:P397 ?v. ${SL} FILTER(?sl >= 60) OPTIONAL { ?s wdt:P18 ?img } ${ART}`,
    skip: (r) => /^S\/\d|\d{4}/.test(r.sLabel),
    makers: [{ id: "sci-moon", kind: "pick", img: "s", choices: 4, q: [(s) => `${s} is a moon of which planet?`, (s) => `Which planet does ${s} (pictured) orbit?`] }] },
  { id: "animal", cat: "sci",
    query: `SELECT ?s ?sLabel ?v ?img ?tn ?sl ?art WHERE { ?s wdt:P5008 wd:Q6173448; wdt:P105 wd:Q7432; wdt:P225 ?tn; wdt:P171+ ?v.
      VALUES ?v { wd:Q7377 wd:Q5113 wd:Q10811 wd:Q10908 wd:Q1390 wd:Q127282 wd:Q25371 } OPTIONAL { ?s wdt:P18 ?img } ${SL} ${ART}`,
    skip: (r) => norm(r.sLabel) === norm(r.tn) || (/^[A-Z][a-z]+ [a-z]+$/.test(r.sLabel) && r.sLabel.split(" ")[0] === r.tn.split(" ")[0]),
    // Birds sit inside Reptilia in Wikidata's tree; keep only the most specific class.
    value: (r) => ({ Q7377: "Mammal", Q5113: "Bird", Q10811: "Reptile", Q10908: "Amphibian", Q1390: "Insect", Q127282: "Fish", Q25371: "Fish" }[qid(r.v)]),
    reduce: (vals) => { for (const k of ["insect", "bird", "mammal", "amphibian", "fish", "reptile"]) if (vals.has(k)) return [k]; return [...vals.keys()]; },
    makers: [
      { id: "sci-animal", kind: "image", q: ["What animal is this?", "Name this animal.", "Who's this?"] },
      { id: "sci-class", kind: "pick", img: "s", q: [(s) => `What kind of animal is the ${s.toLowerCase()}?`, (s) => `Is the ${s.toLowerCase()} (pictured) a mammal, bird, reptile, fish…?`] },
    ] },
  { id: "dog-breed", cat: "sci",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?sl ?art WHERE { ?s wdt:P31 wd:Q39367; wikibase:sitelinks ?sl. FILTER(?sl >= 25) ?s wdt:P18 ?img. OPTIONAL { ?s wdt:P495 ?v } ${ART}`,
    makers: [
      { id: "sci-dog", kind: "image", minSl: 40, q: ["Which dog breed is this?", "Name this breed.", "Good dog! But what breed?"] },
      { id: "sci-dog-origin", cap: 40, kind: "pick", img: "s", dPlus: 1, single: true, q: [
        (s) => `The ${s} (pictured) was first bred in which country?`,
        (s) => `Where does the ${s} (pictured) originally come from?`] },
    ] },
  { id: "cat-breed", cat: "sci",
    query: `SELECT ?s ?sLabel ?img ?sl ?art WHERE { ?s wdt:P31 wd:Q43577; wikibase:sitelinks ?sl. FILTER(?sl >= 20) ?s wdt:P18 ?img. ${ART}`,
    makers: [{ id: "sci-cat", kind: "image", dPlus: 1, q: ["Which cat breed is this?", "Name this cat breed."] }] },

  { id: "invention", cat: "sci",
    query: `SELECT ?s ?sLabel ?t ?img ?sl ?art WHERE { ${VITAL} ?s wdt:P575 ?t; wdt:P18 ?img; wdt:P279 []; wdt:P61 ?who. ?who wdt:P31 wd:Q5.
      FILTER NOT EXISTS { ?s wdt:P31 ?x. VALUES ?x { wd:Q11344 wd:Q16521 wd:Q12136 wd:Q5 wd:Q11173 wd:Q523 wd:Q3863 wd:Q2537 } } ${SL} ${ART}`,
    num: (r) => yearOf(r.t), skip: (r) => yearOf(r.t) < 1400,
    makers: [{ id: "sci-invented-first", kind: "compare", choiceImg: "s", cap: 170, lower: true, minDiff: 15, maxDiff: 300,
      q: ["Which came first?", "Which was invented or discovered first?"],
      note: (x) => `${x.label}: ${fmtYear(x.num)}` }] },
  { id: "element-found", cat: "sci",
    query: `SELECT ?s ?sLabel ?t ?img ?sl ?art WHERE { ?s wdt:P31 wd:Q11344; wdt:P575 ?t; wdt:P18 ?img. ${SL} ${ART}`,
    num: (r) => yearOf(r.t), skip: (r) => yearOf(r.t) < 1600,
    makers: [{ id: "sci-element-first", kind: "compare", choiceImg: "s", cap: 50, lower: true, minDiff: 20,
      q: ["Which element was discovered first?", "Which element did scientists find earlier?"],
      note: (x) => `${x.label}: ${fmtYear(x.num)}` }] },
  // ----- Art & Books
  { id: "book-author", cat: "art", era: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?t ?sl ?art WHERE { VALUES ?w { wd:Q7725634 wd:Q8261 } ?s wdt:P31 ?w; wikibase:sitelinks ?sl. FILTER(?sl >= 45)
      ?s wdt:P50 ?v. ?v wdt:P31 wd:Q5. OPTIONAL { ?s wdt:P577 ?t } ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [{ id: "art-author", cap: 150, kind: "pick", q: [(s) => `Who wrote “${s}”?`, (s) => `“${s}” came from whose pen?`, (s) => `Name the author of “${s}”.`] }] },
  { id: "painting", cat: "art", era: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?t ?sl ?art WHERE { ?v wdt:P5008 wd:Q6173448; wdt:P106 wd:Q1028181.
      ?s wdt:P170 ?v; wdt:P31 wd:Q3305213; wdt:P18 ?img. ${SL} FILTER(?sl >= 15) OPTIONAL { ?s wdt:P571 ?t }
      FILTER NOT EXISTS { VALUES ?nude { wd:Q40446 wd:Q8463 wd:Q1068302 wd:Q11681 } ?s wdt:P180|wdt:P136 ?nude } ${ART}`, // keep it family-friendly
    num: (r) => yearOf(r.t),
    makers: [{ id: "art-painting", cap: 120, kind: "pick", withImg: true, q: [(s) => `Who painted “${s}”?`, (s) => `Which artist created “${s}”?`] }] },
  { id: "painting-date", cat: "art",
    query: `SELECT ?s ?sLabel ?t ?img ?sl ?art WHERE { ?s wdt:P31 wd:Q3305213; wdt:P571 ?t; wdt:P18 ?img. ${SL} FILTER(?sl >= 30) ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [{ id: "art-painting-first", kind: "compare", choiceImg: "s", cap: 170, lower: true, minDiff: 30,
      q: ["Which painting is older?", "Which of these was painted first?"],
      note: (x) => `${x.label}: ${fmtYear(x.num)}` }] },
  { id: "book-date", cat: "art",
    query: `SELECT ?s ?sLabel ?t ?sl ?art WHERE { ${VITAL} ?s wdt:P31 wd:Q7725634; wdt:P577 ?t. ${SL} ${ART}`,
    num: (r) => yearOf(r.t), skip: (r) => yearOf(r.t) < 1500,
    makers: [{ id: "art-book-first", kind: "compare", cap: 80, lower: true, minDiff: 10, maxDiff: 120,
      q: ["Which book came out first?", "Which of these was published earlier?"],
      note: (x) => `${x.label}: ${fmtYear(x.num)}` }] },
  { id: "character-creator", cat: "art",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?sl ?art WHERE { ${VITAL} ?s wdt:P31/wdt:P279* wd:Q95074. { ?s wdt:P170 ?v } UNION { ?s wdt:P50 ?v } ?v wdt:P31 wd:Q5. ${SL} ${ART}`,
    makers: [{ id: "art-character", kind: "pick", q: (s) => `Who created the character ${s}?` }] },

  // ----- Movies, TV & Games
  { id: "film", cat: "film", era: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?t ?sl ?art WHERE { ?s wdt:P31 wd:Q11424; wikibase:sitelinks ?sl. FILTER(?sl >= 55)
      ?s wdt:P57 ?v. OPTIONAL { ?s wdt:P577 ?t } ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [
      // The year tells remakes apart (Dune 1984 vs 2021).
      { id: "film-director", kind: "pick", q: [(s, g) => `Who directed “${s}”${yr(g)}?`, (s, g) => `“${s}”${yr(g)} was directed by…`, (s, g) => `Which director was behind the camera for “${s}”${yr(g)}?`] },
      { id: "film-year", kind: "year", cap: 50, q: [(s) => `In what year was “${s}” first released?`, (s) => `“${s}” hit cinemas in which year?`] },
      { id: "film-first", kind: "compare", cap: 45, q: ["Which film came out first?", "Which movie is older?"], lower: true, minDiff: 3, maxDiff: 40,
        note: (x) => `${x.label}: ${x.num}` },
    ] },
  { id: "box-office", cat: "film",
    query: `SELECT ?s ?sLabel ?num ?sl ?art WHERE { ?s wdt:P31 wd:Q11424; p:P2142 ?st. ?st psv:P2142 ?bv. ?bv wikibase:quantityAmount ?num; wikibase:quantityUnit wd:Q4917.
      ${SL} FILTER(?sl >= 60) ${ART}`,
    makers: [{ id: "film-box-office", kind: "compare", cap: 110, ratio: 1.4, maxRatio: 3,
      q: ["Which film made more money at the box office?", "Which movie earned more in cinemas?"],
      note: (x) => `${x.label}: about $${fmtPop(x.num)}` }] },
  { id: "best-picture", cat: "film",
    query: `SELECT ?s ?sLabel ?t ?sl ?art WHERE { ?s wdt:P31 wd:Q11424; p:P166 ?st. ?st ps:P166 wd:Q102427; pq:P585 ?t. ${SL} ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [{ id: "film-oscar", kind: "numberedYear", q: (y) => `Which film won Best Picture at the ${y} Academy Awards ceremony?` }] },
  { id: "tv", cat: "film", era: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?t ?sl ?art WHERE { ?s wdt:P31 wd:Q5398426; wikibase:sitelinks ?sl. FILTER(?sl >= 45)
      ?s wdt:P449 ?v. OPTIONAL { ?s wdt:P580 ?t } ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [
      { id: "film-tv-network", cap: 50, kind: "pick", dPlus: 1, single: true, q: [(s) => `Which network or service first aired “${s}”?`, (s) => `Where did “${s}” originally air?`] },
      { id: "film-tv-year", kind: "year", cap: 50, q: [(s) => `In what year did “${s}” first air?`, (s) => `“${s}” premiered in which year?`] },
    ] },
  { id: "video-game", cat: "film", era: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?t ?sl ?art WHERE { ?s wdt:P31 wd:Q7889; wikibase:sitelinks ?sl. FILTER(?sl >= 40)
      ?s wdt:P123 ?v. OPTIONAL { ?s wdt:P577 ?t } ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [
      { id: "film-game-publisher", kind: "pick", single: true, q: [(s) => `Which company published the video game “${s}”?`, (s) => `“${s}” is a game from which publisher?`] },
      { id: "film-game-year", kind: "year", cap: 50, q: [(s) => `In what year did the video game “${s}” come out?`, (s) => `“${s}” was first released in…`] },
    ] },

  // ----- Music
  { id: "band", cat: "music", era: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?t ?sl ?art WHERE { ?s wdt:P31 wd:Q215380; wikibase:sitelinks ?sl. FILTER(?sl >= 55)
      ?s wdt:P495 ?v. OPTIONAL { ?s wdt:P571 ?t } ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [
      { id: "music-band-country", kind: "pick", cap: 50, q: [(s) => `Which country is ${s} from?`, (s) => `${s} first formed in which country?`] },
      { id: "music-band-first", kind: "compare", cap: 20, q: ["Which band formed first?", "Which group got together earlier?"], lower: true, minDiff: 4, maxDiff: 40,
        note: (x) => `${x.label}: formed ${x.num}` },
    ] },
  { id: "album", cat: "music", era: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?t ?sl ?art WHERE { ?s wdt:P31 wd:Q482994; wikibase:sitelinks ?sl. FILTER(?sl >= 30)
      ?s wdt:P175 ?v. OPTIONAL { ?s wdt:P577 ?t } ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [
      { id: "music-album", cap: 60, kind: "pick", q: [(s) => `Who released the album “${s}”?`, (s) => `“${s}” is an album by…`, (s) => `Which artist is behind the album “${s}”?`] },
      { id: "music-album-year", kind: "year", dPlus: 1, cap: 15, q: (s) => `In what year was the album “${s}” released?` },
    ] },
  { id: "song", cat: "music", era: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?t ?sl ?art WHERE { VALUES ?w { wd:Q7366 wd:Q134556 } ?s wdt:P31 ?w; wikibase:sitelinks ?sl. FILTER(?sl >= 35)
      ?s wdt:P175 ?v. OPTIONAL { ?s wdt:P577 ?t } ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [{ id: "music-song", kind: "pick", q: [(s) => `Who performed the song “${s}”?`, (s) => `“${s}” is a hit by…`] }] },
  { id: "instrument", cat: "music",
    query: `SELECT ?s ?sLabel ?img ?sl ?art WHERE { ${VITAL} ?s wdt:P279+ wd:Q34379; wdt:P18 ?img. ${SL} ${ART}`,
    skip: (r) => /speaker|instrument|electronic|amplifier|microphone|sequencer/i.test(r.sLabel),
    makers: [{ id: "music-instrument", kind: "image", q: ["What musical instrument is this?", "Name this instrument."] }] },

  // ----- Sports
  { id: "athlete-sport", cat: "sport",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?sl ?art WHERE { ${VITAL} ?s wdt:P31 wd:Q5; wdt:P641 ?v. FILTER EXISTS { ?s wdt:P54|wdt:P1344|wdt:P1532|wdt:P2416 [] } ${SL} ${ART}`,
    makers: [{ id: "sport-athlete", kind: "pick", single: true, q: [(s) => `Which sport is ${s} famous for?`, (s) => `${s} made their name in which sport?`] }] },
  { id: "olympics-host", cat: "sport", era: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?t ?sl ?art WHERE { VALUES ?g { wd:Q159821 wd:Q82414 wd:Q135976384 wd:Q137592217 } ?s wdt:P31 ?g; wdt:P276 ?v. ?v wdt:P31/wdt:P279* wd:Q486972. OPTIONAL { ?s wdt:P580 ?t } ${SL} ${ART}`,
    num: (r) => yearOf(r.t), skip: (r) => yearOf(r.t) > new Date().getUTCFullYear(),
    makers: [{ id: "sport-olympics", kind: "pick", q: [(s) => `Which city hosted the ${s}?`, (s) => `Where were the ${s} held?`] }] },
  { id: "world-cup", cat: "sport",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?sl ?art WHERE { ?s wdt:P3450 wd:Q19317; wdt:P1346 ?v. ${SL} ${ART}`,
    value: (r) => TEAM(r.vLabel),
    makers: [{ id: "sport-worldcup", kind: "pick", q: (s) => `Which country won the ${s}?` }] },
  { id: "club-stadium", cat: "sport",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?vimg ?sl ?art WHERE { ?s wdt:P31 wd:Q476028; wdt:P115 ?v. ${SL} FILTER(?sl >= 60) OPTIONAL { ?v wdt:P18 ?vimg } ${ART}`,
    makers: [
      { id: "sport-stadium", cap: 30, kind: "pick", dPlus: 1, q: [(s) => `What is the home ground of ${s}?`, (s) => `Where do ${s} play their home games?`] },
      { id: "sport-stadium-rev", cap: 30, kind: "reverse", img: "v", needImg: true, q: (v) => `Which club plays its home games at ${v} (pictured)?` },
    ] },
  { id: "stadium-capacity", cat: "sport",
    query: `SELECT ?s ?sLabel ?num ?img ?sl ?art WHERE { ?s wdt:P31 wd:Q483110; wdt:P1083 ?num; wdt:P18 ?img. ${SL} FILTER(?sl >= 40) ${ART}`,
    skip: (r) => ["Q10285"].includes(qid(r.s)), // the Colosseum is a "stadium" in Wikidata
    makers: [{ id: "sport-stadium-size", kind: "compare", choiceImg: "s", cap: 130, ratio: 1.25, maxRatio: 2,
      q: ["Which stadium holds more fans?", "Which stadium has the bigger capacity?"],
      note: (x) => `${x.label}: ${fmtNum(x.num)} seats` }] },
  // ----- Dec 2026 doubling, part 2: people and places side by side, with pictures.
  { id: "athlete-height", cat: "sport",
    query: `SELECT ?s ?sLabel ?num ?img ?sl ?art WHERE { ${VITAL}
      VALUES ?o { wd:Q937857 wd:Q3665646 wd:Q10833314 wd:Q11338576 wd:Q19204627 wd:Q11513337 wd:Q10843402 wd:Q10871364 wd:Q2309784 wd:Q12299841 wd:Q11303721 wd:Q10841764 }
      ?s wdt:P31 wd:Q5; wdt:P106 ?o; wdt:P18 ?img; p:P2048/psn:P2048/wikibase:quantityAmount ?num. FILTER(?num > 1.3 && ?num < 2.5) ${SL} FILTER(?sl >= 50) ${ART}`,
    makers: [{ id: "sport-taller", kind: "compare", choiceImg: "s", cap: 150, ratio: 1.06, maxRatio: 1.35,
      q: ["Who is taller?", "Stand them back to back: who's taller?"],
      note: (x) => `${x.label}: ${fmtNum(Math.round(x.num * 100))} cm` }] },
  { id: "film-runtime", cat: "film",
    query: `SELECT ?s ?sLabel ?num ?sl ?art WHERE { ?s wdt:P31 wd:Q11424; p:P2047/psn:P2047/wikibase:quantityAmount ?num. ${SL} FILTER(?sl >= 70) ${ART}`,
    skip: (r) => !(+r.num > 3600 && +r.num < 5 * 3600),
    makers: [{ id: "film-longer", kind: "compare", cap: 170, ratio: 1.2, maxRatio: 2,
      q: ["Which film is longer?", "Movie marathon: which of these runs longer?"],
      note: (x) => `${x.label}: ${Math.round(x.num / 60)} min` }] },
  { id: "actor-born", cat: "film",
    query: `SELECT ?s ?sLabel ?t ?img ?sl ?art WHERE { ${VITAL} VALUES ?o { wd:Q33999 wd:Q10800557 wd:Q2526255 }
      ?s wdt:P31 wd:Q5; wdt:P106 ?o; wdt:P18 ?img; wdt:P569 ?t. ${NOT_POL} ${NOT_ATH} ${SL} FILTER(?sl >= 90 && YEAR(?t) >= 1880) ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [{ id: "film-older", kind: "compare", choiceImg: "s", cap: 120, lower: true, minDiff: 6, maxDiff: 40,
      q: ["Who's older?", "Which star was born first?"],
      note: (x) => `${x.label}: born ${x.num}` }] },
  { id: "composer-born", cat: "music",
    query: `SELECT ?s ?sLabel ?t ?img ?sl ?art WHERE { ?s wdt:P5008 wd:Q6173448; wdt:P31 wd:Q5; wdt:P106 wd:Q36834; wdt:P18 ?img; wdt:P569 ?t. ${SL} FILTER(?sl >= 60) ${ART}`,
    num: (r) => yearOf(r.t), skip: (r) => yearOf(r.t) < 1500 || yearOf(r.t) > 1950,
    makers: [{ id: "music-composer-first", kind: "compare", choiceImg: "s", cap: 130, lower: true, minDiff: 15, maxDiff: 150,
      q: ["Which composer was born first?", "Which of these composers came first?"],
      note: (x) => `${x.label}: born ${x.num}` }] },
  { id: "musician-born", cat: "music",
    query: `SELECT ?s ?sLabel ?t ?img ?sl ?art WHERE { ${VITAL} VALUES ?o { wd:Q177220 wd:Q639669 wd:Q753110 wd:Q2252262 wd:Q488205 }
      ?s wdt:P31 wd:Q5; wdt:P106 ?o; wdt:P18 ?img; wdt:P569 ?t. FILTER EXISTS { ?s wdt:P264|wdt:P1303 [] } ${NOT_POL} ${NOT_ATH}
      ${SL} FILTER(?sl >= 90 && YEAR(?t) >= 1900) ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [{ id: "music-older", kind: "compare", choiceImg: "s", cap: 130, lower: true, minDiff: 6, maxDiff: 40,
      q: ["Who's older?", "Which music star was born first?"],
      note: (x) => `${x.label}: born ${x.num}` }] },
  { id: "painter-born", cat: "art",
    query: `SELECT ?s ?sLabel ?t ?img ?sl ?art WHERE { ?s wdt:P5008 wd:Q6173448; wdt:P31 wd:Q5; wdt:P106 wd:Q1028181; wdt:P18 ?img; wdt:P569 ?t. ${SL} FILTER(?sl >= 60) ${ART}`,
    num: (r) => yearOf(r.t), skip: (r) => yearOf(r.t) < 1250,
    makers: [{ id: "art-painter-first", kind: "compare", choiceImg: "s", cap: 130, lower: true, minDiff: 20, maxDiff: 250,
      q: ["Which painter was born first?", "Which artist came first?"],
      note: (x) => `${x.label}: born ${x.num}` }] },
  { id: "city-elev", cat: "geo",
    query: `SELECT ?s ?sLabel ?num ?img ?sl ?art WHERE { VALUES ?ct { wd:Q1637706 wd:Q200250 wd:Q5119 } ?s wdt:P31 ?ct; p:P2044/psn:P2044/wikibase:quantityAmount ?num; wdt:P18 ?img.
      ${SL} FILTER(?sl >= 80) ${ART}`,
    skip: (r) => !(+r.num >= 0 && +r.num < 4500),
    makers: [{ id: "geo-higher", kind: "compare", choiceImg: "s", cap: 140, minDiff: 400,
      q: ["Which city sits higher above sea level?", "Which city would leave you more out of breath?"],
      note: (x) => `${x.label}: about ${fmtNum(Math.round(x.num))} m up` }] },
  { id: "bridge-length", cat: "geo",
    query: `SELECT ?s ?sLabel ?num ?img ?sl ?art WHERE { ?s wdt:P31/wdt:P279* wd:Q12280; p:P2043/psn:P2043/wikibase:quantityAmount ?num; wdt:P18 ?img. ${SL} FILTER(?sl >= 35) ${ART}`,
    makers: [{ id: "geo-bridge", kind: "compare", choiceImg: "s", cap: 130, ratio: 1.3, maxRatio: 4,
      q: ["Which bridge is longer?", "Which bridge takes longer to walk across?"],
      note: (x) => `${x.label}: ${fmtNum(Math.round(x.num))} m` }] },
  { id: "club-founded", cat: "sport",
    query: `SELECT ?s ?sLabel ?t ?sl ?art WHERE { ?s wdt:P31 wd:Q476028; wdt:P571 ?t. ${SL} FILTER(?sl >= 60) ${ART}`,
    num: (r) => yearOf(r.t), skip: (r) => yearOf(r.t) < 1850,
    makers: [{ id: "sport-club-first", kind: "compare", cap: 110, lower: true, minDiff: 5, maxDiff: 60,
      q: ["Which football club was founded first?", "Which club is older?"],
      note: (x) => `${x.label}: founded ${x.num}` }] },
  { id: "us-league", cat: "sport",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?sl ?art WHERE { VALUES ?v { wd:Q155223 wd:Q1215884 wd:Q1163715 wd:Q1215892 } VALUES ?ty { wd:Q13393265 wd:Q17156793 wd:Q13027888 wd:Q4498974 } ?s wdt:P31 ?ty; wdt:P118 ?v.
      FILTER NOT EXISTS { ?s wdt:P576 [] } ${SL} ${ART}`,
    value: (r) => ({ Q155223: "NBA (basketball)", Q1215884: "NFL (football)", Q1163715: "MLB (baseball)", Q1215892: "NHL (hockey)" }[qid(r.v)]),
    makers: [{ id: "sport-league", cap: 40, kind: "pick", choices: 4, q: [(s) => `Which league do the ${s} play in?`, (s) => `You've got tickets to see the ${s}. Which league is it?`] }] },
  { id: "f1-champion", cat: "sport", era: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?sl ?art WHERE { ?s wdt:P3450 wd:Q1968; wdt:P1346 ?v. ?v wdt:P31 wd:Q5. ${SL} ${ART}`,
    num: (r) => +(/\d{4}/.exec(r.sLabel) || [NaN])[0],
    makers: [{ id: "sport-f1", kind: "pick", dPlus: 1, q: (s) => `Who won the ${s}?` }] },

  // ----- Food & Drink
  { id: "dish-country", cat: "food",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?sl ?art WHERE { ?s wdt:P31 wd:Q746549; wdt:P495 ?v; wikibase:sitelinks ?sl. FILTER(?sl >= 25) OPTIONAL { ?s wdt:P18 ?img } ${ART}`,
    makers: [
      { id: "food-dish", kind: "pick", withImg: true, cap: 120, q: [(s) => `Where does ${s} come from?`, (s) => `${s} (pictured) is a classic dish from…`, (s) => `To try ${s} where it was born, where would you go?`] },
      { id: "food-photo", kind: "image", minSl: 28, cap: 120, q: ["What dish is this?", "Name this dish.", "What's on the plate?"] },
    ] },
  { id: "cheese-country", cat: "food",
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?sl ?art WHERE { { ?s wdt:P31 wd:Q10943 } UNION { ?s wdt:P279 wd:Q10943 } ?s wdt:P495 ?v; wikibase:sitelinks ?sl. FILTER(?sl >= 15) OPTIONAL { ?s wdt:P18 ?img } ${ART}`,
    makers: [{ id: "food-cheese", kind: "pick", withImg: true, q: [(s) => `Where does ${s} cheese come from?`, (s) => `${s} (pictured) is a cheese from…`] }] },
  { id: "produce", cat: "food",
    query: `SELECT ?s ?sLabel ?img ?sl ?art WHERE { ${VITAL} { ?s wdt:P279+ wd:Q1364 } UNION { ?s wdt:P279+ wd:Q11004 } ?s wdt:P18 ?img. ${SL} ${ART}`,
    skip: (r) => /\(|berry$|^fruit|vegetable|^nut$/i.test(r.sLabel),
    makers: [{ id: "food-produce", kind: "image", q: ["What is this?", "Name this fruit or vegetable."] }] },

  // ----- Photo rounds: "who/what is this?" from Wikidata pictures (P18).
  // Famous faces: v = sex/gender, so wrong answers are always the same gender (sameValue); era = birth year.
  // Wikidata occupations are loose (Fidel Castro "actor", Haruki Murakami "athlete"), so each round also
  // checks a harder signal: record label/instrument for music, team/sporting nation for sport, office for history.
  { id: "face-music", cat: "music", era: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?t ?sl ?art WHERE { ${VITAL} VALUES ?o { wd:Q177220 wd:Q639669 wd:Q753110 wd:Q2252262 wd:Q488205 }
      ?s wdt:P31 wd:Q5; wdt:P106 ?o; wdt:P18 ?img; wdt:P21 ?v; wdt:P569 ?t. FILTER EXISTS { ?s wdt:P264|wdt:P1303 [] } ${NOT_POL} ${NOT_ATH} ${NOT_WRITER}
      ${SL} FILTER(?sl >= 75 && YEAR(?t) >= 1900) ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [{ id: "music-face", kind: "image", sameValue: true, cap: 100, q: ["Who is this?", "Name this music star.", "Which musician is this?"] }] },
  { id: "face-film", cat: "film", era: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?t ?sl ?art WHERE { ${VITAL} VALUES ?o { wd:Q33999 wd:Q10800557 wd:Q2526255 wd:Q245068 }
      ?s wdt:P31 wd:Q5; wdt:P106 ?o; wdt:P18 ?img; wdt:P21 ?v; wdt:P569 ?t. ${NOT_POL} ${NOT_ATH} ${NOT_ARTS}
      ${SL} FILTER(?sl >= 75 && YEAR(?t) >= 1900) ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [{ id: "film-face", kind: "image", sameValue: true, cap: 100, q: ["Who is this?", "Name this star.", "Which famous face is this?"] }] },
  { id: "face-sport", cat: "sport", era: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?t ?sl ?art WHERE { ${VITAL}
      VALUES ?o { wd:Q937857 wd:Q3665646 wd:Q10833314 wd:Q11338576 wd:Q19204627 wd:Q11513337 wd:Q10843402 wd:Q10871364 wd:Q2309784 wd:Q12299841 wd:Q11303721 wd:Q10841764 }
      ?s wdt:P31 wd:Q5; wdt:P106 ?o; wdt:P18 ?img; wdt:P21 ?v; wdt:P569 ?t. FILTER EXISTS { ?s wdt:P1532|wdt:P54 [] } ${NOT_ARTS}
      ${SL} FILTER(?sl >= 55 && YEAR(?t) >= 1920) ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [{ id: "sport-face", kind: "image", sameValue: true, cap: 100, q: ["Who is this?", "Name this athlete.", "Which sports star is this?"] }] },
  { id: "face-hist", cat: "hist", era: true,
    query: `SELECT ?s ?sLabel ?v ?vLabel ?img ?t ?sl ?art WHERE { wd:Q6173448 ^wdt:P5008 ?s. VALUES ?o { wd:Q82955 wd:Q116 wd:Q30461 wd:Q189290 wd:Q47064 wd:Q1097498 }
      ?s wdt:P31 wd:Q5; wdt:P106 ?o; wdt:P18 ?img; wdt:P21 ?v; wdt:P569 ?t. ${NOT_ATH}
      ${SL} FILTER(?sl >= 150 && YEAR(?t) >= 1500) ${ART}`,
    num: (r) => yearOf(r.t),
    makers: [{ id: "hist-face", kind: "image", sameValue: true, cap: 100, q: ["Who is this?", "Name this famous figure from history.", "Whose portrait is this?"] }] },
  { id: "gemstone", cat: "sci",
    query: `SELECT ?s ?sLabel ?img ?sl ?art WHERE { { ?s wdt:P31 wd:Q83437 } UNION { ?s wdt:P279 wd:Q83437 } ?s wdt:P18 ?img. ${SL} FILTER(?sl >= 30) ${ART}`,
    makers: [{ id: "sci-gem", kind: "image", cap: 40, q: ["Which gemstone is this?", "Name this gem."] }] },
  { id: "sport-photo", cat: "sport",
    query: `SELECT ?s ?sLabel ?img ?sl ?art WHERE { ${VITAL} ?s wdt:P31 wd:Q31629; wdt:P18 ?img. ${SL} FILTER(?sl >= 45) ${ART}`,
    skip: (r) => /\(|sport$|^sports?\b/i.test(r.sLabel),
    makers: [{ id: "sport-photo", kind: "image", cap: 80, q: ["Which sport is this?", "Name the sport being played.", "What's going on here?"] }] },
];

// ---------------------------------------------------------------- building questions
const COUNTRIES = new Set();  // modern sovereign states (normalized labels), filled by the first (capital) query
const CONTINENT = new Map();  // normalized country label → continent, filled by the continent query
export function groupRows(src, rows) {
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
  if (src.id === "country-continent") for (const g of by.values()) {
    const first = [...g.values.values()][0];
    if (first) CONTINENT.set(norm(g.label), first.label);
  }
  if (src.reduce) for (const g of by.values()) {
    const keep = new Set(src.reduce(g.values));
    for (const k of [...g.values.keys()]) if (!keep.has(k)) g.values.delete(k);
  }
  return [...by.values()];
}

// Popularity → difficulty 1 (easy) .. 3 (hard), by rank within the template.
// (Player results override this once enough people have answered — see applyStats.)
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

// Wrong years sit close to the real one, so you have to actually know it.
function yearChoices(y) {
  const span = y < 1800 ? 25 : y < 1900 ? 10 : y < 1960 ? 6 : 4;
  const set = new Set();
  for (let tries = 0; set.size < 6 && tries < 200; tries++) {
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

// A maker's question text can be one phrasing or a list of them; each question keeps the same one (picked by id).
function phrase(maker, key, ...args) {
  const list = Array.isArray(maker.q) ? maker.q : [maker.q];
  const f = list[hashStr(key) % list.length];
  return typeof f === "function" ? f(...args) : f;
}
function hashStr(s) { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }

// ---- how alike two things are, so wrong answers are tempting rather than obviously wrong
const minNum = (g) => (g.nums.length ? Math.min(...g.nums) : null);
function yr(g) { const y = g?.nums?.length ? minNum(g) : null; return y ? ` (${y})` : ""; }
function nearSubjects(src, g, o) {
  let score = 0;
  const cg = CONTINENT.get(norm(g.label)), co = CONTINENT.get(norm(o.label));
  if (cg && co && cg === co) score += 3;                    // countries on the same continent
  if (src.era) {
    const a = minNum(g), b = minNum(o);
    if (a != null && b != null) { const d = Math.abs(a - b); score += d <= 8 ? 3 : d <= 20 ? 2 : d <= 40 ? 1 : 0; } // same era
  }
  return score;
}
function nearValues(a, b) {
  const ca = CONTINENT.get(norm(a)), cb = CONTINENT.get(norm(b));
  return ca && cb && ca === cb ? 3 : 0;                    // answer countries on the same continent
}
/** Pick up to n wrong answers, best-matching first (shuffled within each tier), never duplicating. */
function chooseWrong(cands, n = 6) {
  const seen = new Set();
  const uniq = [];
  for (const c of shuffle(cands)) { const k = norm(c.label); if (!seen.has(k)) { seen.add(k); uniq.push(c); } }
  uniq.sort((x, y) => y.score - x.score);
  // Mostly near-misses, with one or two random ones so it isn't always the same trio.
  const near = uniq.slice(0, Math.max(n, 10));
  const pickNear = shuffle(near.filter((c) => c.score > 0)).slice(0, n - 1);
  const rest = shuffle(uniq.filter((c) => !pickNear.includes(c))).slice(0, n - pickNear.length);
  return [...pickNear, ...rest].map((c) => c.label);
}

export function makeQuestions(src, maker, groups) {
  const out = [];
  const diff = rankDifficulty(groups, src, maker);
  const base = (g, extra) => ({ id: `${maker.id}:${g.id}`, c: src.cat, t: maker.id, d: diff.get(g.id), src: g.art, ...extra });
  const nChoices = (maker.choices || 4) - 1;
  const ask = (g, ...args) => phrase(maker, `${maker.id}:${g.id}`, ...args);

  if (maker.kind === "pick") {
    const pool = new Map(); // normalized value → { label, from: [groups that have it] }
    groups.forEach((g) => g.values.forEach((v, k) => {
      if (!pool.has(k)) pool.set(k, { label: v.label, from: [] });
      pool.get(k).from.push(g);
    }));
    for (const g of groups) {
      if (!g.values.size || (maker.single && g.values.size > 1)) continue;
      if (maker.avoid && [...g.values.values()].some((v) => maker.avoid.includes(v.id))) continue; // skip disputed answers
      const vals = [...g.values.keys()];
      if (!maker.overlapOk && vals.some((k) => norm(g.label).includes(k) || k.includes(norm(g.label)))) continue; // answer given away
      const a = g.values.get(vals[0]);
      const cands = [...pool.entries()].filter(([k]) => !g.values.has(k)).map(([, c]) => ({
        label: c.label,
        score: Math.max(...c.from.map((o) => nearSubjects(src, g, o))) + nearValues(a.label, c.label) + (maker.vnear ? maker.vnear(a.label, c.label, g) : 0),
      }));
      if (cands.length < nChoices) continue;
      out.push(base(g, { q: ask(g, g.label, g), a: a.label, w: chooseWrong(cands, Math.max(nChoices, 6)), ...withPic(pic(maker, g, a)), n: nChoices + 1 }));
    }
  } else if (maker.kind === "reverse") {
    for (const g of groups) {
      for (const [k, v] of g.values) {
        if (groups.filter((o) => o.values.has(k)).length > 1) continue; // value shared by several subjects: ambiguous
        if (!maker.overlapOk && (norm(g.label).includes(k) || k.includes(norm(g.label)))) continue;
        const cands = groups.filter((o) => o !== g).map((o) => ({
          label: o.label, score: nearSubjects(src, g, o) + (maker.rnear ? maker.rnear(v, o) : 0),
        }));
        out.push(base(g, { q: ask(g, v.label, g), a: g.label, w: chooseWrong(cands), n: 4, ...withPic(pic(maker, g, v)) }));
        break;
      }
    }
  } else if (maker.kind === "image") {
    const withImg = groups.filter((g) => g.img && (!maker.minSl || g.sl >= maker.minSl));
    for (const g of withImg) {
      const cands = withImg.filter((o) => o !== g && norm(o.label) !== norm(g.label)
        && (!maker.sameValue || [...g.values.keys()].some((k) => o.values.has(k)))) // e.g. same gender for faces
        .map((o) => ({ label: capFirst(o.label), score: nearSubjects(src, g, o) }));
      if (cands.length < 3) continue;
      out.push(base(g, { q: ask(g, g.label, g), a: capFirst(g.label), w: chooseWrong(cands), img: g.img, n: 4 }));
    }
  } else if (maker.kind === "year") {
    for (const g of groups) {
      if (!g.nums.length) continue;
      const y = Math.min(...g.nums);
      if (y < 1000 || y >= new Date().getUTCFullYear()) continue; // future dates are often just plans
      out.push(base(g, { q: ask(g, g.label, g), a: String(y), w: yearChoices(y), sort: 1, n: 4, ...withPic(pic(maker, g)) }));
    }
  } else if (maker.kind === "numbered") {
    // e.g. US presidents by ordinal; one person can hold several numbers (Cleveland) — skip those.
    for (const g of groups) {
      const nums = [...new Set(g.nums)];
      if (nums.length !== 1) continue;
      const cands = groups.filter((o) => o !== g).map((o) => ({ label: o.label, score: Math.max(0, 6 - Math.abs(minNum(o) - nums[0])) }));
      out.push(base(g, { q: ask(g, ordinal(nums[0]), g), a: g.label, w: chooseWrong(cands), n: 4 }));
    }
  } else if (maker.kind === "numberedYear") {
    for (const g of groups) {
      if (g.nums.length !== 1) continue;
      const y = g.nums[0];
      const cands = groups.filter((o) => o !== g).map((o) => ({ label: o.label, score: Math.max(0, 6 - Math.abs(minNum(o) - y) / 3) }));
      out.push(base(g, { q: ask(g, y, g), a: g.label, w: chooseWrong(cands), n: 4, d: y >= 1990 ? 2 : 3 }));
    }
  } else if (maker.kind === "notNeighbor") {
    // "Which of these does NOT border France?" — three real neighbours + one nearby country that isn't.
    const nb = new Map(groups.map((g) => [norm(g.label), new Set(g.values.keys())]));
    const touches = (a, b) => (nb.get(a) && nb.get(a).has(b)) || (nb.get(b) && nb.get(b).has(a));
    for (const g of groups) {
      const me = norm(g.label);
      const neighbours = [...g.values.values()].map((v) => v.label);
      if (neighbours.length < 3 || !CONTINENT.get(me)) continue;
      // Near-but-not-touching: same continent, and a neighbour of one of my neighbours if possible.
      const sameCont = [...COUNTRIES].filter((c) => c !== me && !touches(me, c) && CONTINENT.get(c) === CONTINENT.get(me));
      const twoHops = sameCont.filter((c) => [...g.values.keys()].some((n) => touches(n, c)));
      const pickFrom = twoHops.length ? twoHops : sameCont;
      if (!pickFrom.length) continue;
      const ans = pickFrom[hashStr(g.id) % pickFrom.length];
      const label = groups.find((o) => norm(o.label) === ans)?.label;
      if (!label) continue;
      out.push(base(g, { q: ask(g, g.label, g), a: label, w: pickN(neighbours, 6), n: 4, ...withPic(pic(maker, g)) }));
    }
  } else if (maker.kind === "compare") {
    const items = groups.filter((g) => g.nums.length).map((g) => ({
      id: g.id, label: capFirst(g.label), sl: g.sl, art: g.art,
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
      if (maker.maxRatio && Math.max(x.num, y.num) / Math.max(1, Math.min(x.num, y.num)) > maker.maxRatio) continue; // Sumatra vs a 3 km² atoll is no contest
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
      out.push({ id: `${maker.id}:${key}`, c: src.cat, t: maker.id, d, q: phrase(maker, key), a: win.label, w: [lose.label], n: 2,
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
  const years = new Set(); // two events in the same year would share an id
  return sorted.filter((e) => !years.has(e.year) && years.add(e.year)).slice(0, 3).map((e, i) => {
    const page = (e.pages || [])[0];
    return {
      id: `hist-otd:${mm}${dd}-${e.year}`, c: "hist", t: "hist-otd", d: 2, otd: `${mm}-${dd}`,
      q: `On ${MONTHS[+mm - 1]} ${+dd}: ${e.text.replace(/\s+/g, " ").trim()} — in what year did this happen?`,
      a: String(e.year), w: yearChoices(e.year), sort: 1, n: 4,
      src: page && page.content_urls ? page.content_urls.desktop.page : null,
    };
  });
}

// ---------------------------------------------------------------- "Did you know?" facts
// One or two sentences from the start of each question's Wikipedia article, shown after you answer.
// Cached in tools/facts-cache.json so each night only fetches articles it hasn't seen.
const FACTS_FILE = join(HERE, "facts-cache.json");
const ABBR = /\b(?:Co|Ltd|Inc|Corp|St|Mt|Mr|Mrs|Ms|Dr|Jr|Sr|Bros|vs|No|approx|ca|c|U\.S|U\.K|D\.C|[A-Z])\.$/;
function cleanFact(text) {
  let t = String(text || "").replace(/\s+/g, " ");
  for (let i = 0; i < 3; i++) t = t.replace(/\s*\([^()]*\)/g, ""); // drop pronunciations, dates in brackets, etc.
  t = t.replace(/\s+([,.;])/g, "$1").trim();
  // Split into sentences, but not after abbreviations like "Co." or "U.S.".
  const sentences = [];
  let cur = "";
  for (const part of t.split(/(?<=[.!?])\s+(?=[A-Z“"])/)) {
    cur = cur ? `${cur} ${part}` : part;
    if (!ABBR.test(cur)) { sentences.push(cur); cur = ""; }
  }
  if (cur) sentences.push(cur);
  let out = "";
  for (const s of sentences) {
    if ((out + " " + s).length > 260) break;
    out = out ? `${out} ${s}` : s;
    if (out.length > 120) break;
  }
  out = out.trim();
  if (!/^[A-Z0-9“"‘']/.test(out) || !/[.!?]$/.test(out)) return ""; // starts or ends mid-sentence: skip it
  return out.length >= 40 && out.length <= 300 ? out : "";
}
async function addFacts(questions) {
  let cache = {};
  try { cache = JSON.parse(await readFile(FACTS_FILE, "utf8")); } catch {}
  const title = (url) => decodeURIComponent(String(url).split("/wiki/")[1] || "").replace(/_/g, " ");
  const wanted = [...new Set(questions.filter((q) => q.src && q.n !== 2).map((q) => title(q.src)))];
  const missing = wanted.filter((t) => !(t in cache));
  let fetched = 0;
  for (let i = 0; i < missing.length; i += 20) {
    const batch = missing.slice(i, i + 20);
    const url = "https://en.wikipedia.org/w/api.php?action=query&format=json&prop=extracts&exintro=1&explaintext=1&exsentences=3&redirects=1&titles="
      + encodeURIComponent(batch.join("|"));
    try {
      const j = await http(url);
      const back = new Map(); // final title → requested title
      for (const t of batch) back.set(t, t);
      for (const n of j.query?.normalized || []) back.set(n.to, back.get(n.from) || n.from);
      for (const r of j.query?.redirects || []) back.set(r.to, back.get(r.from) || r.from);
      for (const p of Object.values(j.query?.pages || {})) {
        const asked = back.get(p.title) || p.title;
        cache[asked] = String(p.extract || "").slice(0, 1200);
        fetched++;
      }
      for (const t of batch) if (!(t in cache)) cache[t] = "";
    } catch (e) { console.error(`✗ facts batch: ${e.message}`); }
    await sleep(700);
  }
  const keep = Object.fromEntries(wanted.filter((t) => t in cache).map((t) => [t, cache[t]]));
  await writeFile(FACTS_FILE, JSON.stringify(keep, null, 0) + "\n");
  const dropped = new Set();
  for (const q of questions) {
    if (q.cur && (!q.pk || q.ownF)) continue; // hand-written: keeps its own fact (picture packs borrow Wikipedia's when they have none)
    const raw = q.src ? String(cache[title(q.src)] || "") : "";
    const f = q.n !== 2 ? cleanFact(raw) : "";
    if (f) q.f = f; else delete q.f;
    // Cross-check "who made it" answers against Wikipedia: if the article intro names one of the
    // wrong options and never the "right" one, Wikidata and Wikipedia disagree — don't ask it.
    if (VERIFY.has(q.t) && raw) {
      const intro = norm(raw);
      const has = (x) => norm(x).length > 2 && intro.includes(norm(x));
      if (!has(q.a) && (MUST_MENTION.has(q.t) || q.w.some(has))) dropped.add(q.id);
    }
  }
  return { fetched, dropped };
}
// For these, a good Wikipedia intro always names the answer ("…directed by Steven Spielberg").
const MUST_MENTION = new Set(["film-game-publisher", "film-director", "art-author", "art-painting", "music-album", "music-song", "art-character"]);
const VERIFY = new Set(["film-game-publisher", "film-director", "art-author", "art-painting", "music-album", "music-song",
  "film-tv-network", "music-band-country", "sport-athlete", "art-character", "geo-car", "sci-dog-origin", "hist-nobel"]);

// ---------------------------------------------------------------- player feedback
// Players' answers and 👍/👎/🚩 taps land in Firebase at trivia-feedback/d-YYYY-MM-DD (public read, append-only).
const DB = "https://scotts-game-room-default-rtdb.firebaseio.com";
const RETIRED_FILE = join(HERE, "retired.json");
async function loadStats(days = 45) {
  const stats = new Map();
  for (let i = 1; i <= days; i++) {
    const day = today(-i);
    let j = null;
    try { j = await http(`${DB}/trivia-feedback/d-${day}.json`); } catch { continue; }
    for (const ev of Object.values(j || {})) {
      if (!ev || typeof ev.q !== "string") continue;
      const s = stats.get(ev.q) || { n: 0, ok: 0, up: 0, down: 0, flag: 0 };
      if (ev.k === "a") { s.n++; if (ev.ok) s.ok++; }
      else if (ev.k === "up") s.up++;
      else if (ev.k === "down") s.down++;
      else if (ev.k === "flag") s.flag++;
      stats.set(ev.q, s);
    }
  }
  return stats;
}
/** Retire questions players flagged as wrong or clearly disliked; set difficulty from real answers. */
function applyStats(banks, stats, retired) {
  let retiredNow = 0, retuned = 0;
  for (const [id, s] of stats) {
    if (!retired.has(id) && (s.flag >= 2 || (s.down >= 3 && s.down - s.up >= 3))) { retired.add(id); retiredNow++; }
  }
  for (const c of Object.keys(banks)) {
    banks[c] = banks[c].filter((q) => !retired.has(q.id));
    for (const q of banks[c]) {
      const s = stats.get(q.id);
      if (s && s.n >= 8) {
        const rate = s.ok / s.n;
        const d = rate >= 0.75 ? 1 : rate >= 0.45 ? 2 : 3;
        if (d !== q.d) { q.d = d; retuned++; }
      }
      if (s && s.up - s.down >= 2) q.liked = 1; else delete q.liked;
    }
  }
  return { retiredNow, retuned };
}

// ---------------------------------------------------------------- bank update
async function loadJson(file, fallback) {
  try { return JSON.parse(await readFile(join(DATA, file), "utf8")); } catch { return fallback; }
}

function strip(q) { // drop nulls so the files stay small
  return Object.fromEntries(Object.entries(q).filter(([, v]) => v != null));
}

function mergeTemplate(oldQs, fresh, cap, stamp, retired) {
  fresh = fresh.filter((q) => !retired.has(q.id));
  const freshById = new Map(fresh.map((q) => [q.id, q]));
  // Keep old questions that still check out against today's Wikidata (refreshed text + distractors).
  let kept = oldQs.filter((q) => freshById.has(q.id)).map((q) => ({ ...freshById.get(q.id), added: q.added, ...(q.liked ? { liked: 1 } : {}) }));
  const unseen = shuffle(fresh.filter((q) => !oldQs.some((o) => o.id === q.id)));
  // Rotate: retire the oldest few so there is room for new ones (players' favourites stay).
  if (kept.length >= cap && unseen.length) {
    const drop = Math.min(unseen.length, Math.max(2, Math.round(cap * ROTATE)), kept.length - cap + Math.max(2, Math.round(cap * ROTATE)));
    const order = kept.sort((a, b) => (a.liked || 0) - (b.liked || 0) || (a.added < b.added ? -1 : 1));
    kept = order.slice(drop);
  }
  if (kept.length > cap) kept = kept.sort((a, b) => (b.liked || 0) - (a.liked || 0) || (a.added < b.added ? 1 : -1)).slice(0, cap);
  // Fill up, balancing difficulty.
  const byD = [1, 2, 3].map((d) => unseen.filter((q) => q.d === d));
  while (kept.length < cap && byD.some((l) => l.length)) {
    for (const l of byD) if (l.length && kept.length < cap) kept.push({ ...l.shift(), added: stamp });
  }
  return kept;
}

const DAILY_PICS = 4;        // most picture questions in one Daily
export const hasPic = (q) => !!(q.img || q.ai || q.grid);
export function buildDaily(bankAll, daily, stamp) {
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
      // About half the Daily is hand-written; liked questions first. At most DAILY_PICS questions with a picture,
      // so the Daily stays a mix of styles now that the bank has thousands of picture questions.
      const picsLeft = pick.filter(hasPic).length < DAILY_PICS;
      const all = pool.filter((q) => q.d === d && !pick.includes(q) && (used.cat[q.c] || 0) < 2 && !used.t[q.t] && (picsLeft || !hasPic(q)));
      const cur = all.filter((q) => q.cur && !q.pk);
      const cands = shuffle(cur.length && Math.random() < 0.5 ? cur : all).sort((a, b) => (b.liked || 0) - (a.liked || 0));
      const q = (Math.random() < 0.6 ? cands[0] : cands[Math.floor(Math.random() * Math.min(cands.length, 8))])
        || shuffle(pool.filter((x) => !pick.includes(x) && (picsLeft || !hasPic(x))))[0];
      if (!q) break;
      pick.push(q); used.cat[q.c] = (used.cat[q.c] || 0) + 1; used.t[q.t] = 1;
    }
    // Swap in an "On this day" question for that date if we have one.
    const otd = bankAll.find((q) => q.otd === date.slice(5) && !recent.has(q.id));
    if (otd && pick.length >= 5) pick[5] = otd;
    pick.forEach((q) => recent.add(q.id));
    days[date] = pick.map((q) => {
      if (!q.wi) return { ...q, w: pickN(q.w, q.n - 1) };
      const keep = pickN(q.w.map((w, i) => i), q.n - 1); // keep each wrong answer with its picture
      return { ...q, w: keep.map((i) => q.w[i]), wi: keep.map((i) => q.wi[i]) };
    });
  }
  return { updated: stamp, days, recent: [...recent].slice(-900) };
}


// ---------------------------------------------------------------- clean-ups
// Templates that were removed (their old questions are purged from the bank).
const REMOVED_TEMPLATES = new Set(["music-composer-born", "geo-airport", "geo-car"]); // airports and car makers: Scott, 2026-12-14
// Wikidata labels that read oddly in a quiz.
const RELABEL = new Map(Object.entries({
  "People's Republic of China": "China", "Kingdom of the Netherlands": "Netherlands", "Kingdom of Denmark": "Denmark",
  "German Empire": "Germany", "Russian Empire": "Russia", "Kingdom of Hungary": "Hungary", "Palisades Tahoe": "Squaw Valley",
  "Sakha Republic": "Russia", "Soviet Central Asia": "Central Asia", "Kingdom of Italy": "Italy", "Empire of Japan": "Japan",
  // airports: Wikidata names the suburb or region the airport sits in
  "Keihanshin": "Osaka", "Samut Prakan": "Bangkok", "Eastern Norway": "Oslo", "West Chicago": "Chicago",
  "Mansfield": "Dallas", "Las Vegas Valley": "Las Vegas", "Metro Manila": "Manila", "Dallas-Fort Worth metroplex": "Dallas",
  // other awkward labels
  "Miley": "Miley Cyrus", "Billie Eillish": "Billie Eilish", "Allium sativum": "Garlic", "Lactuca sativa": "Lettuce", "Goryeo": "Korea",
  "Niki pls": "Niki Lauda", // vandalised Wikidata label
}));
// Per-template relabels that would be wrong elsewhere.
const TEMPLATE_RELABEL = { "food-dish": { "Ottoman Empire": "Turkey" },
  "geo-currency": { "Bir": "Birr", "Argentine convertible peso": "Argentine peso", "Nuevo sol": "Sol", "Korean mun": "South Korean won",
    "Peso": "Mexican peso", "Renminbi": "Renminbi (yuan)", "Sovereign bolivar": "Bolívar", "New shekel": "Shekel" },
  // Airports labelled by the town or region they sit in, not the city they serve.
  "geo-airport": { "Guarulhos": "São Paulo", "Brandenburg": "Berlin", "Lombardy": "Milan", "Istočno Sarajevo": "Sarajevo",
    "Freiburg im Breisgau": "Basel", "Mulhouse": "Basel", "Mansour": "Baghdad", "Denpasar": "Bali", "Madeira": "Funchal",
    "Mallorca": "Palma de Mallorca", "Saint Paul": "Minneapolis", "Uppsala": "Stockholm", "Keflavík": "Reykjavík",
    "Kuwait": "Kuwait City", "Bahrain": "Manama", "Malta": "Valletta", "Philipsburg": "Sint Maarten" } };
// "Where is it from?" answers that are regions or historical states, not countries a player would pick.
const REGIONS = new Set(["Levant", "Middle East", "Maghreb", "Bohemia", "Swabia", "Polish–Lithuanian Commonwealth",
  "Ancient Near East", "Ancient Greece", "Middle Eastern empires", "Indian subcontinent", "Central Europe", "Eastern Europe",
  "Mesoamerica", "North America", "Israeli cuisine", "Xinjiang", "Java", "Louisiana", "Arabian Peninsula", "Central Asia",
  "Soviet Union", "Ottoman Empire", "Corsica"]);
const ORIGIN_TEMPLATES = new Set(["food-dish", "food-cheese", "sci-dog-origin"]);
// Labels that aren't real options for the question (a microphone isn't an instrument).
const JUNK_ANSWER = new Set(["Microphone", "Music sequencer"]);
const JUNK_WRONG = new Set([...JUNK_ANSWER, "Freshlyground", "Colby O'Donis", "Dara", "The Spiders from Mars", "George Martin",
  "San Francisco Symphony", "Marsheaux", "Beirut III", "Riffa", "Vágar", "Venus de Milo", "Plaine Magnien", "Ikeja",
  "Stéphane Courtois", "Andrzej Paczkowski"]);
// Answers that overlap: if one is right, the others can't be offered as wrong.
const OVERLAP = [
  ["England", "Scotland", "Wales", "Northern Ireland", "United Kingdom", "Great Britain"],
  ["Germany", "West Germany", "East Germany", "Prussia"], ["Russia", "Soviet Union"],
  ["Hungary", "Austria-Hungary"], ["Turkey", "Ottoman Empire"], ["Korea", "South Korea", "North Korea"],
];
// Templates whose question deliberately lists the options ("a mammal, bird, reptile, fish…?").
const LISTS_OPTIONS = new Set(["sci-class"]);
const COMPARE_REPEAT = 4;
// In these trimmed templates, keep at most this many questions with the same answer ("Euro" was the answer 25 times).
const TRIM_SAME_ANSWER = { "geo-continent": 8, "geo-currency": 4 };
// Templates that get samey or obscure in bulk: keep only the best-known few (players' favourites first).
// 2026-12-14 same-y pass: the biggest flat look-up templates, cut to their most famous (easiest / most liked) items.
const TRIM = { "geo-continent": 40, "geo-currency": 50, "film-director": 90, "hist-nobel": 50, "sport-athlete": 80, "sci-class": 35, "sci-moon": 30, "sci-cat": 35,
  "hist-war": 30, "film-game-publisher": 30, "sci-symbol": 30, "sci-symbol-rev": 30, "sci-dog-origin": 40, "film-tv-network": 50,
  "sport-stadium": 30, "sport-stadium-rev": 30, "sport-league": 40,
  "hist-born": 160, "geo-skyscraper": 60, "music-album": 60, "art-painting": 120, "art-author": 150,
  "music-album-year": 15, "music-band-country": 50, "music-band-first": 20 }; // "Which band formed first? → The Beatles" at most this many times per template

function relabel(x, t) {
  if (typeof x !== "string") return x;
  return TEMPLATE_RELABEL[t]?.[x] ?? RELABEL.get(x) ?? x;
}
function relabelText(t) {
  if (typeof t !== "string") return t;
  // Only long, multi-word labels inside free text ("Miley" would turn "Miley Cyrus" into "Miley Cyrus Cyrus").
  for (const [k, v] of RELABEL) if (k.length >= 12 && t.includes(k)) t = t.split(k).join(v);
  return t;
}
// Flags that are near-identical at a glance: never offer one as a wrong answer for the other.
const FLAG_TWINS = [["Chad", "Romania"], ["Indonesia", "Monaco"], ["Ireland", "Ivory Coast"],
  ["Netherlands", "Luxembourg"], ["Guinea", "Mali"], ["Colombia", "Ecuador"], ["Senegal", "Mali"],
  ["Australia", "New Zealand"], ["Slovenia", "Slovakia"], ["Qatar", "Bahrain"]];
const sameGroup = (a, b, t) => OVERLAP.some((g) => g.includes(a) && g.includes(b))
  || (t === "geo-flag" && FLAG_TWINS.some((g) => g.includes(a) && g.includes(b)));
const wordIn = (needle, hay) => ` ${norm(hay)} `.includes(` ${norm(needle)} `);

/** Fix labels, drop overlapping or duplicate wrong answers, and drop questions that give themselves away. */
export function polish(qs) {
  const out = [];
  const seen = new Map();
  const why = {};
  const drop = (q, r) => { why[r] = (why[r] || 0) + 1; };
  const trimmed = new Set();
  for (const [t, n] of Object.entries(TRIM)) {
    const of = qs.filter((q) => q.t === t);
    if (of.length <= n) continue;
    const byAns = {};
    const keep = new Set([...of].sort((a, b) => (b.liked || 0) - (a.liked || 0) || a.d - b.d || (a.id < b.id ? -1 : 1))
      .filter((q) => !TRIM_SAME_ANSWER[t] || (byAns[q.a] = (byAns[q.a] || 0) + 1) <= TRIM_SAME_ANSWER[t])
      .slice(0, n).map((q) => q.id));
    for (const q of of) if (!keep.has(q.id)) trimmed.add(q.id);
  }
  for (let q of qs) {
    if (trimmed.has(q.id)) { drop(q, "trimmed template"); continue; }
    if (REMOVED_TEMPLATES.has(q.t)) { drop(q, "removed template"); continue; }
    if (q.cur) { out.push(q); continue; }
    q = { ...q };
    if (q.ai && q.wi) { // keep picture-per-answer maps aligned
      const pairs = [[q.a, q.ai], ...q.w.map((w, i) => [w, q.wi[i]])];
      q.a = relabel(q.a, q.t);
      const keep = pairs.slice(1).map(([w, img]) => [relabel(w, q.t), img]).filter(([w], i, arr) => w !== q.a && !sameGroup(w, q.a, q.t) && !JUNK_WRONG.has(w)
        && !(ORIGIN_TEMPLATES.has(q.t) && REGIONS.has(w)) && arr.findIndex(([x]) => x === w) === i);
      q.w = keep.map(([w]) => w); q.wi = keep.map(([, img]) => img);
    } else {
      q.a = relabel(q.a, q.t);
      q.w = [...new Set(q.w.map((w) => relabel(w, q.t)))].filter((w) => w !== q.a && !sameGroup(w, q.a, q.t) && !JUNK_WRONG.has(w)
        && !(ORIGIN_TEMPLATES.has(q.t) && REGIONS.has(w)));
    }
    if (JUNK_ANSWER.has(q.a)) { drop(q, "junk answer"); continue; }
    if (ORIGIN_TEMPLATES.has(q.t) && REGIONS.has(q.a)) { drop(q, "region as origin"); continue; }
    q.q = relabelText(q.q).replace(/ cheese cheese\b/g, " cheese");
    if (q.t === "geo-car") // "Jaguar Cars cars…", "Audi AG", "Lincoln Motor Company" → the plain brand name
      q.q = q.q.replace(/ (Motor Cars|Motor Company|Motors|Cars|Automobiles?|Auto|Group|AG)(?= cars | come from)/, "");
    if (q.t === "geo-landmark-country") // "This is Eiffel Tower." reads oddly without "the"
      q.q = q.q.replace(/^This is (.+)\. Which country is it in\?$/, "Pictured: $1. Which country is it in?")
        .replace(/^To visit (.+) \(pictured\), which country do you go to\?$/, "Which country would you visit to see $1 (pictured)?");
    if (q.note) q.note = relabelText(q.note);
    if (q.q && /^\p{Ll}/u.test(q.q)) q.q = q.q[0].toUpperCase() + q.q.slice(1);
    if (q.w.length < q.n - 1) { drop(q, "too few wrong answers"); continue; }
    if (!LISTS_OPTIONS.has(q.t) && q.n !== 2 && norm(q.a).length >= 3 && wordIn(q.a, q.q)) { drop(q, "answer in question"); continue; }
    if (q.n === 2) {
      const k = `${q.t}|${q.a}`;
      seen.set(k, (seen.get(k) || 0) + 1);
      if (seen.get(k) > COMPARE_REPEAT) { drop(q, "repeated compare answer"); continue; }
    }
    out.push(q);
  }
  return { qs: onceEach(out, drop), why };
}

// Landmarks that overlap (one sits inside the other, or photos of one show the other): never offer them against each other.
const LANDMARK_TWINS = [["Thebes", "Luxor Temple", "Karnak Temple Complex", "Valley of the Kings"], ["Great Pyramid of Giza", "The Great Sphinx"],
  ["Teotihuacan", "Pyramid of the Sun"], ["Hermitage Museum", "Winter Palace"], ["Santiago de Compostela Cathedral", "Way of Saint James"],
  ["Al-Aqsa Mosque", "Dome of the Rock", "Western Wall", "Walls of Jerusalem"]];
const LANDMARK_NOT_NAMED = new Set(["Thebes", "Walls of Jerusalem"]); // a city / a wall circuit, not one thing you'd recognise
const theCountry = (c) => /^(United |Netherlands|Philippines|Czech Republic|Dominican Republic|Central African)/.test(c) ? `the ${c}` : c;

/**
 * Ask each fact once:
 * - capitals: either "What is the capital of X?" or "X (pictured) is the capital of which country?", half each.
 * - landmarks: where the country has 3+ other landmarks in the bank, "You're in Egypt. Which landmark is this?" with
 *   wrong answers from the same country (and the plain "which country?" version is dropped); otherwise only the
 *   "which country?" version is kept.
 */
function onceEach(qs, drop) {
  // Every decision depends only on the question itself, so running this again on an already-polished bank changes nothing.
  const sid = (q) => q.id.slice(q.id.indexOf(":") + 1);
  const country = new Map(qs.filter((q) => q.t === "geo-landmark-country").map((q) => [sid(q), q.a]));
  for (const q of qs) if (q.t === "geo-landmark" && q.lc) country.set(sid(q), q.lc);
  const inCountry = {};
  for (const q of qs) if (q.t === "geo-landmark" && country.has(sid(q))) (inCountry[country.get(sid(q))] ||= []).push(q.a);
  const twins = (a, b) => LANDMARK_TWINS.some((g) => g.includes(a) && g.includes(b));
  const named = new Set();
  const out = [];
  for (let q of qs) {
    if (q.t === "geo-capital" || q.t === "geo-capital-rev") {
      if ((hashStr(sid(q)) % 2 === 1) !== (q.t === "geo-capital-rev")) { drop(q, "capital asked the other way"); continue; }
    }
    if (q.t === "geo-landmark") {
      const c = country.get(sid(q));
      const peers = c && !LANDMARK_NOT_NAMED.has(q.a) ? inCountry[c].filter((x) => x !== q.a && !twins(x, q.a) && !LANDMARK_NOT_NAMED.has(x)) : [];
      if (peers.length < 3) { drop(q, "landmark asked by country instead"); continue; }
      const lead = [`You're in ${theCountry(c)}. Which landmark is this?`, `A holiday snap from ${theCountry(c)}. Where was it taken?`,
        `Somewhere in ${theCountry(c)}… which famous place is this?`][hashStr(q.id) % 3];
      // Same-country wrong answers make it harder; the game picks 3 of the peers at random.
      q = { ...q, q: lead, w: peers, d: q.lc ? q.d : Math.min(3, q.d + 1), lc: c };
      named.add(sid(q));
    }
    out.push(q);
  }
  return out.filter((q) => q.t !== "geo-landmark-country" || !named.has(sid(q)) || (drop(q, "landmark asked by name instead"), false));
}

// ---------------------------------------------------------------- hand-written questions
/** Load trivia/curated/<cat>.json. Throws on anything malformed so a bad edit fails loudly. */
export async function loadCurated(dir = CURATED) {
  const out = [];
  const ids = new Set();
  for (const c of Object.keys(CATS)) {
    let list;
    try { list = JSON.parse(await readFile(join(dir, `${c}.json`), "utf8")); }
    catch (e) { if (e.code === "ENOENT") continue; throw new Error(`curated/${c}.json: ${e.message}`); }
    for (const q of list) {
      const where = `curated/${c}.json ${q.id || JSON.stringify(q).slice(0, 60)}`;
      if (!q.id || !q.q || !q.a || !Array.isArray(q.w)) throw new Error(`${where}: needs id, q, a, w`);
      const id = `cur-${c}:${q.id}`;
      if (ids.has(id)) throw new Error(`${where}: duplicate id`);
      ids.add(id);
      if (![1, 2, 3].includes(q.d)) throw new Error(`${where}: d must be 1, 2 or 3`);
      if (q.w.length !== 1 && q.w.length < 3) throw new Error(`${where}: needs 1 wrong answer (a two-way pick) or at least 3`);
      const key = (x) => String(x).trim().toLowerCase();
      if (q.w.some((w) => key(w) === key(q.a))) throw new Error(`${where}: answer is also a wrong answer`);
      if (new Set(q.w.map(key)).size !== q.w.length) throw new Error(`${where}: duplicate wrong answers`);
      if (q.pic !== undefined && (typeof q.pic !== "string" || !q.pic.trim())) throw new Error(`${where}: pic must be a Wikipedia article title or "File:…"`);
      out.push(strip({ id, c, t: `cur-${c}`, d: q.d, q: q.q, a: q.a, w: q.w, n: q.w.length === 1 ? 2 : 4, f: q.f, src: q.src, sort: q.sort, pic: q.pic, cur: 1 }));
    }
  }
  // Picture packs: trivia/curated/packs/<pack>.json, one question per line, each with its category in "c".
  // Same fields as hand-written ones, plus "grid" (4 question ids whose pictures are shown A–D, for "put in order")
  // or "ap"/"wp" (question ids whose pictures go on the answer buttons, for "odd one out").
  let packs = [];
  try { packs = (await readdir(join(dir, "packs"))).filter((f) => f.endsWith(".json")).sort(); } catch {}
  for (const f of packs) {
    const pack = f.replace(/\.json$/, "");
    const list = JSON.parse(await readFile(join(dir, "packs", f), "utf8"));
    for (const q of list) {
      const where = `curated/packs/${f} ${q.id || JSON.stringify(q).slice(0, 60)}`;
      if (!q.id || !q.q || !q.a || !Array.isArray(q.w) || !CATS[q.c]) throw new Error(`${where}: needs id, c, q, a, w`);
      const id = `pk-${pack}:${q.id}`;
      if (ids.has(id)) throw new Error(`${where}: duplicate id`);
      ids.add(id);
      if (![1, 2, 3].includes(q.d)) throw new Error(`${where}: d must be 1, 2 or 3`);
      if (q.w.length !== 1 && q.w.length < 3) throw new Error(`${where}: needs 1 wrong answer or at least 3`);
      const key = (x) => String(x).trim().toLowerCase();
      if (q.w.some((w) => key(w) === key(q.a))) throw new Error(`${where}: answer is also a wrong answer`);
      if (new Set(q.w.map(key)).size !== q.w.length) throw new Error(`${where}: duplicate wrong answers`);
      if (q.grid && (!Array.isArray(q.grid) || q.grid.length !== 4)) throw new Error(`${where}: grid needs 4 question ids`);
      if (q.wp && (!q.ap || q.wp.length !== q.w.length)) throw new Error(`${where}: wp needs one picture per wrong answer, plus ap`);
      out.push(strip({ id, c: q.c, t: `pk-${pack}`, d: q.d, q: q.q, a: q.a, w: q.w, n: q.n || (q.w.length === 1 ? 2 : 4), f: q.f, src: q.src,
        sort: q.sort, note: q.note, pic: q.pic, grid: q.grid, ap: q.ap, wp: q.wp, z: q.z, cur: 1, pk: 1, ownF: q.f ? 1 : undefined }));
    }
  }
  return out;
}

/** File name (without .jpg) of a hand-written question's picture in trivia/pics/. Hashed so it doesn't give the answer away. */
export function picKey(q) {
  let h = 2166136261;
  for (const ch of `${q.id}|${q.pic}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0).toString(36);
}

function mergeCurated(banks, curated, retired, stamp, credits = {}) {
  const added = new Map(Object.values(banks).flat().filter((q) => q.cur).map((q) => [q.id, q]));
  for (const c of Object.keys(banks)) banks[c] = banks[c].filter((q) => !q.cur);
  let noPic = 0;
  // Pictures other questions can borrow (put in order / odd one out).
  const picOf = new Map(curated.filter((q) => q.pic && credits[picKey(q)]).map((q) => [q.id, `/trivia/pics/${picKey(q)}.jpg`]));
  for (const q0 of curated) {
    if (retired.has(q0.id)) continue;
    const { pic, grid, ap, wp, ...q } = q0;
    if (pic) {
      // Picture questions only go in once tools/fetch-pics.mjs has saved their picture.
      const key = picKey(q0);
      if (!credits[key]) { noPic++; continue; }
      q.img = `/trivia/pics/${key}.jpg`;
      q.ni = 1;
    }
    if (grid) {
      const imgs = grid.map((id) => picOf.get(id));
      if (!imgs.every(Boolean)) { noPic++; continue; }
      q.grid = imgs; q.ni = 1;
    }
    if (ap) {
      const imgs = [ap, ...wp].map((id) => picOf.get(id));
      if (!imgs.every(Boolean)) { noPic++; continue; }
      q.ai = imgs[0]; q.wi = imgs.slice(1); q.ni = 1;
    }
    const old = added.get(q.id);
    banks[q.c].push({ ...q, added: old?.added || stamp, ...(old?.liked ? { liked: 1 } : {}) });
  }
  return noPic;
}

async function main() {
  const stamp = new Date().toISOString().slice(0, 10);
  const banks = {};
  for (const c of Object.keys(CATS)) banks[c] = (await loadJson(`${c}.json`, { questions: [] })).questions;
  const report = [];
  const retired = new Set(JSON.parse(await readFile(RETIRED_FILE, "utf8").catch(() => "[]")));

  // Countries + continents feed the "similar wrong answers" logic, so always load them first.
  const CONTEXT = ["country-continent", "country-capital"];
  for (const id of OFFLINE ? [] : CONTEXT) {
    const src = SOURCES.find((s) => s.id === id);
    if (!ONLY || src.makers.some((m) => ONLY.has(m.id)) || ONLY.has(src.id)) continue; // the main loop will run it
    try { groupRows(src, await sparql(src.query)); } catch (e) { console.error(`✗ context ${id}: ${e.message}`); }
  }

  for (const src of OFFLINE ? [] : SOURCES) {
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
      const cap = m.cap || (m.kind === "compare" ? CAP_COMPARE : m.kind === "year" ? CAP_YEAR : CAP_PICK);
      const old = banks[src.cat].filter((q) => q.t === m.id);
      const merged = qs.length ? mergeTemplate(old, qs, cap, stamp, retired) : old;
      banks[src.cat] = banks[src.cat].filter((q) => q.t !== m.id).concat(merged);
      report.push(`✓ ${m.id}: ${merged.length} (${qs.length} possible)`);
    }
    await sleep(1500); // be polite to the query service
  }

  // On this day: fetch the coming week.
  const otd = [];
  for (let i = 0; i <= (OFFLINE ? -1 : DAILY_AHEAD); i++) {
    try { otd.push(...(await onThisDay(today(i)))); } catch (e) { report.push(`✗ on-this-day ${today(i)}: ${e.message}`); }
    await sleep(1000);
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

  // Hand-written questions (always kept; players can still retire them with flags).
  const curated = await loadCurated();
  const credits = JSON.parse(await readFile(join(HERE, "..", "pics", "credits.json"), "utf8").catch(() => "{}"));
  const noPic = mergeCurated(banks, curated, retired, stamp, credits);
  report.push(`· curated: ${curated.length} hand-written questions (${noPic} waiting for a picture)`);

  // What players told us.
  const stats = OFFLINE ? new Map() : await loadStats();
  // Offline there's no player data: only drop retired questions, and keep existing likes and difficulty.
  const { retiredNow, retuned } = OFFLINE
    ? (Object.keys(banks).forEach((c) => { banks[c] = banks[c].filter((q) => !retired.has(q.id)); }), { retiredNow: 0, retuned: 0 })
    : applyStats(banks, stats, retired);
  report.push(`· feedback: ${stats.size} questions with player data, ${retiredNow} retired, ${retuned} difficulty changes`);
  await writeFile(RETIRED_FILE, JSON.stringify([...retired].sort(), null, 0) + "\n");

  // Did-you-know facts.
  const all0 = Object.values(banks).flat();
  const { fetched, dropped } = OFFLINE ? { fetched: 0, dropped: new Set() } : await addFacts(all0);
  for (const c of Object.keys(banks)) banks[c] = banks[c].filter((q) => !dropped.has(q.id));
  if (!OFFLINE) report.push(`· facts: ${all0.filter((q) => q.f).length} questions have one (${fetched} articles fetched); ${dropped.size} dropped where Wikipedia disagrees`);

  // Mark questions that can't be asked without their picture ("Which dog breed is this?").
  const IMAGE_ONLY = new Set(SOURCES.flatMap((src) => src.makers.filter((m) => m.kind === "image").map((m) => m.id)));
  for (const qs of Object.values(banks)) for (const q of qs) { if (IMAGE_ONLY.has(q.t) || (q.cur && (q.img || q.grid || q.ai))) q.ni = 1; else delete q.ni; }

  // Clean-ups: labels, overlapping answers, give-aways, removed templates.
  const why = {};
  for (const c of Object.keys(banks)) {
    const r = polish(banks[c]);
    banks[c] = r.qs;
    for (const [k, v] of Object.entries(r.why)) why[k] = (why[k] || 0) + v;
  }
  report.push(`· clean-up dropped: ${JSON.stringify(why)}`);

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
    sources: "Questions generated from Wikidata (CC0) and Wikipedia (CC BY-SA 4.0), plus hand-written ones.",
  }, null, 1) + "\n");
  console.log(report.join("\n"));
  console.log(`\nTotal ${all.length} questions:`, counts);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
