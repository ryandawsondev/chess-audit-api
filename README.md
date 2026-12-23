# chess-audit-api

An HTTP API for Chess.com and Lichess games, engine analysis and Lichess data. It is separate from chess-audit and shares no code with it. It gives evaluations as the engines produced them, move scores beside the best line's, and counts of what was played, with no mistake labels, accuracy or advice, so any model of good and bad moves can be built on top.

## Run it

Needs Node.js 24 or later.

```bash
npm install
cp .env.example .env          # then set CHESSCOM_CONTACT, and LICHESS_TOKEN for the opening explorer
npm run install-stockfish     # or set STOCKFISH_PATH
npm start                     # API on http://127.0.0.1:3200
npm run docs                  # docs with live request panels
```

Lichess data (openings, puzzles, evaluations) is imported with `npm run lichess -- <openings|puzzles|evals|status>`, or read from an existing file through `LICHESS_DB_PATH`. The server only reads that file. `npm run lichess -- puzzle-index` indexes the puzzles by opening and position in this API's own database.

Optional: [Maia-2](docs/guide/maia.md) for likely human moves (`MAIA_PYTHON`, `MAIA_MODELS`), and [API keys](docs/guide/keys.md) (`npm run keys`, `REQUIRE_API_KEY=true`) to serve it beyond this computer.

## Layout

| Path | What |
| --- | --- |
| `src/api/endpoints.ts` | Every endpoint. The server routes from it and the docs are built from it |
| `src/api/handlers.ts`, `server.ts` | Request handling |
| `src/api/common.ts`, `lookup.ts` | What every handler shares; players, games, positions and evaluations as the endpoints show them |
| `src/api/chesscom.ts`, `games.ts`, `stats.ts` | Chess.com data read as asked; Maia-2 and the explorer over a game; a player's games counted |
| `src/api/facts.ts`, `breakdowns.ts` | What can be worked out about one game; a player's results in groups |
| `src/api/puzzles.ts`, `pgn.ts` | Lichess puzzles; a game's PGN with scores written in |
| `src/api/auth.ts`, `openapi.ts` | API keys and rate limits; the OpenAPI description |
| `src/chesscom/` | Chess.com client, PGN parsing, downloads of players, clubs and countries (`groups.ts`), tournaments and team matches (`events.ts`) |
| `src/games/store.ts`, `filter.ts` | Storing games from either site, and indexing their positions; the filters that choose a player's games |
| `src/engine/` | Stockfish over UCI, game replay, analysis, move scores, deeper searches, game phases (`divider.ts`), win chance, Maia-2 |
| `src/lichess/` | Lichess games, explorer, openings, puzzles and their index, evaluation import, tablebase |
| `src/jobs/`, `worker.ts`, `start.ts` | Job queue, callbacks, and the worker process that runs downloads and analyses and sends callbacks |
| `docs/` | VitePress docs. `npm run docs:pages` rewrites the reference pages |
| `docs/public/` | Response types, an example client, and `openapi.json` (`npm run openapi` rewrites it) |
| `tests/` | `npm test` |

`npm run typecheck` checks the server, the docs and the downloadable files. A test fails if `openapi.json` is out of date.

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for data and software licences.
