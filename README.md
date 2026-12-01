# Scott's Game Room

Multiplayer browser games for friends. Static site on GitHub Pages + Firebase Realtime Database.

- `index.html` — home page / game grid
- `shared/` — Firebase config, lobby system (`room.js`), styles
- `yahtzee/`, `durak/`, `phillydeal/`, `war/`, `uno/`, `dicechess/` — each game: `logic.js` = pure rules + bot, `game.js` = UI
- `database.rules.json` — paste into Firebase → Realtime Database → Rules

Adding a game: make a folder, call `startRoom({ id, title, minPlayers, maxPlayers, options?, newState, botMove?, botDelay?, render })`.
`botDelay` can be a number (ms) or a function `(state) => ms`.
