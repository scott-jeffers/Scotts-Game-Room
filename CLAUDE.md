# Scott's Game Room — notes for Claude sessions

Static multiplayer games on GitHub Pages + Firebase Realtime Database. No build step, no npm deps for the site.

## Layout
- `index.html` — home page game grid. Add one `<a class="tile">` per game.
- `shared/` — `room.js` (lobby + bots, `startRoom({...})`), `firebase.js`, `fx.js` (sounds, toasts, confetti, modal), `style.css`.
- One folder per game. Pattern: `logic.js` = pure rules + bot (no DOM/Firebase), `game.js` = UI calling `startRoom`.
- `trivia/` is the exception: `index.html` + `solo.js` are a Firebase-free hub (Daily / Quick / Survival);
  `trivia/party/` uses `startRoom`. Questions live in `trivia/data/*.json`, built by `trivia/tools/generate.mjs`.

## Working alongside other sessions
More than one Claude chat may be editing this repo at once.
- Work on a branch per feature (e.g. `trivia`, `durak-fixes`), and `git pull` before you start and before you push.
- Keep changes inside your game's folder. Touch shared files (`shared/*`, `index.html`, `database.rules.json`)
  only when you must, in small hunks, and say so in the commit message.
- `trivia/data/` is rewritten every night by the "Refresh trivia questions" GitHub Action — don't hand-edit it;
  change `generate.mjs` instead. Expect bot commits on `main`; rebase over them.

## Versioning
- `shared/version.js` holds the site version shown on every lobby screen. Bump it when you ship
  (patch for fixes, minor for new features or games). A game may also set `version: "x.y"` in `startRoom({...})`.

## Conventions
- Mobile-first: games fit one screen (`body.in-game`, `.screen`), big buttons in the thumb zone.
- Escape all user/data text with `esc()` before putting it in HTML.
- Firebase drops empty objects/arrays — normalize state after reading.
- Firebase data lives under `lobbies/<game>/<lobby>`; trivia's daily leaderboard uses `lobbies/trivia-daily/d-YYYY-MM-DD`.
