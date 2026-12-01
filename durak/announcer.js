// "Big Vic" — the Durak play-by-play announcer. Pure: event in, line (and maybe a sticker) out.
// Every client picks the same line for the same event (seeded by the game seed + event number),
// so the whole lobby hears the same joke.

import { rankOf, suitOf, label } from "./logic.js";

export const ANNOUNCER = { name: "Big Vic", emoji: "🎙️" };

const L = {
  start: [
    "Welcome to the table, folks! Somebody here is leaving as the fool tonight.",
    "Shuffle up and deal! {p} has the lowest trump, so {p} swings first.",
    "Good evening! Tonight's question: who's the durak? Let's find out.",
  ],
  lead: [
    "{p} opens with the {c}. Bold. Questionable, but bold.",
    "And we're off! {p} slaps down the {c}.",
    "{p} leads the {c} at {x}. The crowd leans in.",
    "{p} goes with the {c}. A classic opener, like a dad joke at a wedding.",
    "Here's the {c} from {p}. {x}, your move, buddy.",
  ],
  leadLow: [
    "{p} tosses out the {c}. A little appetizer.",
    "A humble {c} from {p}. Testing the waters.",
  ],
  leadTrump: [
    "{p} leads with a TRUMP?! Either a genius or a maniac.",
    "Trump on the opener from {p}. Somebody skipped the strategy meeting.",
  ],
  throw: [
    "{p} piles on with the {c}! No mercy!",
    "Here comes {p} with another {r}. Rude.",
    "{p} throws in the {c}. Friendship is temporary, cards are forever.",
    "More {r}s! {p} smells blood in the water.",
    "{p} sneaks in the {c}. Sneaky, sneaky.",
  ],
  beat: [
    "{p} swats it away with the {c}.",
    "Blocked! {p} wasn't born yesterday.",
    "{p} answers with the {c}. Smooth as butter.",
    "{p} covers it. Nothing to see here, folks.",
    "Denied! {p} with the {c}.",
  ],
  beatTrump: [
    "{p} drops a TRUMP. Oh, that's cold. 🥶",
    "Out comes the {c}! {p} is not messing around.",
    "{p} spends a trump on a {a}. Somebody's nervous!",
    "Trump card! {p} just brought a bazooka to a pillow fight.",
  ],
  beatAce: [
    "{p} pulls an Ace. Big Ace energy.",
    "The ACE! {p} has been saving that one.",
  ],
  transfer: [
    "RETURN TO SENDER! {p} passes it to {x}!",
    "{p} said 'not my problem' — it's {x}'s problem now!",
    "Ooh, a transfer! {x} did NOT see that coming.",
    "{p} bounces it to {x}. Hot potato!",
  ],
  take: [
    "{p} is taking them. Into the pile they go.",
    "{p} waves the white flag. 🏳️",
    "{p}: 'I'll just... hold these for a while.'",
    "{p} decides to collect cards like they're stamps.",
  ],
  pass: [], // too frequent to narrate
  beaten: [
    "Beaten! Those cards are history.",
    "Clean defense by {p}. Into the discard pile!",
    "{p} survives the round. The crowd goes mild.",
    "{p} holds the line! What a wall.",
  ],
  took: [
    "{p} scoops up {k} cards. Ouch.",
    "{k} cards to {p}. That hand is getting chunky.",
    "{p} takes the haul. It's fine. Everything's fine.",
  ],
  tookBig: [
    "{p} scoops up {k} CARDS! Somebody get them a bigger hand!",
    "OOF. {k} cards to {p}. That's not a hand, that's a library.",
    "{p} takes {k}! I can hear their wrist straining from here.",
  ],
  deckempty: [
    "The deck is EMPTY! No more refills. Now it gets spicy. 🌶️",
    "That's the last card off the deck. Every play counts now!",
  ],
  out: [
    "{p} is OUT and safe! Off to the beach. 🏖️",
    "{p} empties their hand! No fool hat for them tonight.",
    "And {p} escapes! Somebody hold the door.",
  ],
  finishLoser: [
    "Ladies and gentlemen... your DURAK: {p}! 🤡",
    "{p} is the fool! Put on the hat, you've earned it. 🤡",
    "It's over! {p} holds the last cards. Durak! DURAK! 🤡",
  ],
  finishDraw: [
    "Everybody went out together! A draw! Nobody's the fool. Or everybody is.",
  ],
};

// Comic pop-ups for the big moments.
const STICKERS = {
  beatTrump: "🥶", beatAce: "💪", transfer: "🔄", tookBig: "🫠", deckempty: "🌶️", out: "🏖️", finishLoser: "🤡",
  leadTrump: "😳", take: "🏳️",
};

const pick = (arr, seed, n) => arr[((seed ^ Math.imul(n, 2654435761)) >>> 0) % arr.length];

/**
 * @returns {{ text: string, sticker?: string, kind: string } | null}
 * names(uid) must return already-escaped display names.
 */
export function narrate(e, s, names) {
  const T = s.trump;
  let kind = e.t;
  if (e.t === "lead") kind = suitOf(e.c) === T ? "leadTrump" : "6789".includes(rankOf(e.c)) && e.n % 3 === 0 ? "leadLow" : "lead";
  if (e.t === "beat") kind = suitOf(e.c) === T && suitOf(e.a) !== T ? "beatTrump" : rankOf(e.c) === "A" ? "beatAce" : "beat";
  if (e.t === "took" && e.k >= 5) kind = "tookBig";
  if (e.t === "finish") kind = e.u ? "finishLoser" : "finishDraw";
  const lines = L[kind];
  if (!lines || !lines.length) return null;
  const text = pick(lines, s.seed || 1, e.n)
    .replaceAll("{p}", e.u ? names(e.u) : "")
    .replaceAll("{x}", e.x ? names(e.x) : "them")
    .replaceAll("{c}", e.c ? label(e.c) : "")
    .replaceAll("{a}", e.a ? label(e.a) : "")
    .replaceAll("{r}", e.c ? (e.c[0] === "T" ? "10" : e.c[0]) : "")
    .replaceAll("{k}", e.k != null ? String(e.k) : "");
  return { text, sticker: STICKERS[kind], kind };
}
