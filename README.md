# Nightly Table

Multiplayer browser games for friends at https://nightlytable.com. Static site on GitHub Pages + Firebase Realtime Database.

- `index.html` — home page / game grid
- `shared/` — Firebase config, lobby system (`room.js`), styles
- `backroom/` — Back Room, a solo poker roguelike (Free Run + Daily); `logic.js` rules, `tools/test.mjs` tests, `tools/sim.mjs` balance simulator
- `chess/` — Chess hub: Classic Chess (`classic/`), Dice Chess (`../dicechess/`) and Puzzles (`puzzles/`); `engine.js` rules + bot, `tools/test.mjs` tests
- `yahtzee/`, `durak/`, `phillydeal/`, `war/`, `uno/`, `dicechess/`, `wordshake/`, `connect4/`, `backgammon/`, `mindmeld/`, `expeditions/` — each game: `logic.js` = pure rules + bot, `game.js` = UI
- `database.rules.json` — paste into Firebase → Realtime Database → Rules

Adding a game: make a folder, call `startRoom({ id, title, minPlayers, maxPlayers, options?, newState, botMove?, botDelay?, render })`.
`botDelay` can be a number (ms) or a function `(state) => ms`.

Word Shake's dictionary (`wordshake/words.txt`) is built from SCOWL (© Kevin Atkinson, permissive license).
Chess puzzles (`chess/puzzles/data/`) are from the Lichess puzzle database (CC0, database.lichess.org).
