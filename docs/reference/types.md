# TypeScript types

Types for every response. The server is type checked against this file, so they match what it returns. The [OpenAPI description](./jobs/openapi) is generated from it, for other languages.

<Download file="chess-audit-api-types.ts" />

| Endpoint | Type |
| --- | --- |
| [Download a player](./players/sync), [analyse](./analysis/start-player), [evaluate many](./analysis/start-batch), [job](./jobs/job), [follow](./jobs/events), [cancel](./jobs/cancel) | `Job` |
| [List of players](./players/list) | `PlayerList` |
| [Player](./players/profile) | `Player` |
| [Player stats](./players/stats) | `PlayerStats` |
| [Delete a player](./players/delete) | `DeletedPlayer` |
| [List of games](./games/list) | `GameList` |
| [Export games](./games/export), [Game PGN](./games/pgn) | `string` |
| [Games by month](./games/archives) | `ArchiveList` |
| [Moves from a position](./games/moves) | `PlayerMoves` |
| [Game](./games/game) | `Game` |
| [Game analysis](./analysis/game) | `GameAnalysis` |
| [Evaluate a position](./analysis/position) | `PositionEvaluation` |
| [Evaluate a move](./analysis/move) | `MoveEvaluation` |
| [Batch results](./analysis/batch) | `BatchEvaluations` |
| [Likely human moves](./analysis/human-moves) | `HumanMoves` |
| [Opening of a position](./lichess/opening) | `PositionOpening` |
| [Search openings](./lichess/openings) | `OpeningList` |
| [Opening explorer](./lichess/explorer) | `Explorer` |
| [Endgame tablebase](./lichess/tablebase) | `Tablebase` |
| [Puzzle](./lichess/puzzle), [random puzzle](./lichess/puzzle-random) | `Puzzle` |
| [Find puzzles](./lichess/puzzles) | `PuzzleList` |
| [Puzzle themes](./lichess/puzzle-themes) | `PuzzleThemes` |
| [Puzzle openings](./lichess/puzzle-openings) | `PuzzleOpenings` |
| [List of jobs](./jobs/list) | `JobList` |
| [Server status](./jobs/status) | `Status` |
| [OpenAPI description](./jobs/openapi) | `OpenApi` |
| Any error | `ApiError` |

## Source

<<< @/public/chess-audit-api-types.ts
