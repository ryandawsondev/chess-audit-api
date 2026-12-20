# Server status

What is installed and imported.

Useful as a first request: it shows what the server can do.

<Endpoint id="jobs/status" />

## Response

```json
{
  "version": "0.2.0",
  "stockfish": true,
  "maia": true,
  "chesscom_contact": true,
  "lichess_token": true,
  "keys_required": false,
  "lichess": {
    "openings": { "lines": 3865, "imported_at": 1797547647 },
    "puzzles": { "puzzles": 6217718, "imported_at": 1797548720 },
    "evaluations": { "positions": 418731891, "imported_at": 1797586917 },
    "puzzle_index": { "puzzles": 6217718, "built_at": 1797800000, "outdated": false }
  },
  "players": 1,
  "games": 33,
  "games_analysed": 10
}
```
