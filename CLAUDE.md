# CLAUDE.md: Cyber Liquid Tubes

Online water-sort puzzle (web). Solo levels with a per-level leaderboard, plus multiplayer rooms
(6-digit code, synced countdown, live per-round standings with a podium; no cross-round totals).
UI text is Vietnamese; code comments and commit messages are English.

## Commands
- `npm run dev`: Vite on :5173 plus API on :3000 (Vite proxies `/api`, including the WebSocket)
- `npm test`: Vitest, covering `src/core` only
- `npx tsc --noEmit`: typecheck (TypeScript 7; `erasableSyntaxOnly`, so no enums or parameter properties)
- `npm run build && npm start`: production. Fastify serves `dist/` and the API on `PORT` (default 3000).
- Deploy: `Dockerfile` (runtime image needs only `dist/`, `server/`, `src/core/`) and `render.yaml` (Render Blueprint, single instance; free plan has no disk, so SQLite resets on restart).
- Node 26 runs the server's `.ts` files directly (type stripping). Imports must use `.ts` extensions.

## Map (read only what the task needs)
- `src/core/`: pure logic shared by client **and server**: `rules.ts` (pour/undo/replay), `solver.ts` (DFS),
  `generator.ts` (seeded, deterministic `generateLevel(diff, level)`), `types.ts` (`DIFFS`: easy 4, medium 7, hard 10 colors; cap 4)
- `src/render/`: PixiJS 8 + GSAP
  - `TubeView.ts`: one tube. Liquid redrawn every frame: level bands, wavy top surface, bubbles. `energy` drives the ripples.
  - `geometry.ts`: polygon clipping that keeps surfaces level when tilted (`surfaceFor`, `capacityAt`, `tiltForArea`)
  - `Scene.ts`: layout (all sizes are multiples of tube width `w`), racks, `pour()` animation timeline, effects
  - `Fx.ts`: pour stream and pooled particles
- `src/main.ts`: game controller and DOM. Modes `solo` and `room`. Debug hook `window.__clt` (with `?debug`).
- `src/net/`: `api.ts` (REST), `room.ts` (WebSocket client and clock-offset sync), `protocol.ts` (message types shared with the server)
- `server/`: `index.ts` (Fastify routes), `db.ts` (`node:sqlite`; `runs` for solo, `match_results` as round history only), `rooms.ts` (room hub)
- `index.html` and `src/style.css`: three-column layout (session | board | leaderboard). Below 1080px the session panel becomes a strip and the leaderboard a drawer.

## Invariants (don't break)
- The server is authoritative: it replays submitted moves with `replay()` and measures time itself
  (solo: from `POST /api/runs`; rooms: from `startAt`). Client times are display only.
- Level puzzles must stay deterministic (same seed → same tubes) or the leaderboards break.
  Room levels use seeds ≥ 100000 so they can't be practised in solo mode.
- Room states: lobby → countdown → playing ⇄ paused (resume = 3 s countdown) → ended. The client detects
  a new match by `matchId`; every other update only re-syncs the clock (`syncMatch`). Resume shifts `startAt`
  forward so paused time isn't counted; `frozenMs` is the clock shown while stopped. Joining is allowed
  only in lobby/ended (the host's "Kết thúc ván" opens the room to new players).
- Solo levels open behind a start gate (`game.pending`): tubes are drawn empty and no server run exists
  until "Bắt đầu chơi" (`startSolo`). In rooms the same gate shows the start button to the host only.
- Round standings (`renderRound`) are visible only to players who finished, or to everyone once the
  match has ended (`canViewRound`). They re-render on every room broadcast, which keeps them live.
- Static caching: `index.html` is served `no-cache` and `dist/assets/*` (hashed) `immutable`. A long cache on
  the HTML once made browsers keep running an old build.
- `[hidden] { display: none !important; }` is required because `.btn` sets `display` itself.
- In GSAP timelines, never rely on `onStart` running before `onUpdate`. Compute tween start values up front
  (that bug once made a tube fly in from the (0,0) corner).

## Testing in this environment
- No Python. The Playwright MCP fails (no Chrome). Use `playwright-core` with `channel: 'msedge'`
  from the session scratchpad (`npm i playwright-core` there). Drive the game through `?debug`:
  `__clt.solve(game.state, game.cap)` for solutions and `scene.views[i].homeX/homeY/m` for tube positions.
- Start the server on a spare port with `DATA_DIR` set to scratch: `PORT=3456 DATA_DIR=<scratch>/data node server/index.ts`.
- Multiplayer: two `browser.newContext()` instances give two players (separate localStorage).

## Design
Dark violet base (`--void #0d0a24`), Plus Jakarta Sans only (needs tabular digits + Vietnamese; Lexend/Quicksand lack tnum), sentence-case labels, no glitch or scanline effects.
The liquid is the one visual accent; keep the surrounding UI quiet.
