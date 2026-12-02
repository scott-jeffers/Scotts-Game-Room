# Scott's Game Room

Multiplayer browser games for friends. Static site on GitHub Pages + Firebase Realtime Database.

- `index.html` — home page / game grid
- `shared/` — Firebase config, lobby system (`room.js`), styles
- `backroom/` — Back Room, a solo poker roguelike (Free Run + Daily); `logic.js` rules, `tools/test.mjs` tests, `tools/sim.mjs` balance simulator
- `yahtzee/`, `durak/`, `phillydeal/`, `war/`, `uno/`, `dicechess/`, `wordshake/`, `connect4/`, `backgammon/` — each game: `logic.js` = pure rules + bot, `game.js` = UI
- `database.rules.json` — paste into Firebase → Realtime Database → Rules

Adding a game: make a folder, call `startRoom({ id, title, minPlayers, maxPlayers, options?, newState, botMove?, botDelay?, render })`.
`botDelay` can be a number (ms) or a function `(state) => ms`.

Word Shake's dictionary (`wordshake/words.txt`) is built from SCOWL (© Kevin Atkinson, permissive license).
