# TypeScript types

Types for every response. The server is type checked against this file, so they match what it returns. The [OpenAPI description](./jobs/openapi) is generated from it, for other languages.

<Download file="chess-audit-api-types.ts" />

| Endpoint | Type |
| --- | --- |
| [Download a player](./players/sync), [download a club or country](./players/group-sync), [download an event](./events/sync), [analyse](./analysis/start-player), [analyse an event](./analysis/start-event), [evaluate many](./analysis/start-batch), [job](./jobs/job), [follow](./jobs/events), [cancel](./jobs/cancel) | `Job` |
| [List of players](./players/list) | `PlayerList` |
| [Player](./players/profile) | `Player` |
| [Player stats](./players/stats) | `PlayerStats` |
| [Delete a player](./players/delete) | `DeletedPlayer` |
| [List of clubs and countries](./players/groups) | `GroupList` |
| [Club or country](./players/group) | `Group` |
| [Delete a club or country](./players/group-delete) | `DeletedGroup` |
| [List of games](./games/list) | `GameList` |
| [Export games](./games/export), [Game PGN](./games/pgn) | `string` |
| [Games by month](./games/archives) | `ArchiveList` |
| [Moves from a position](./games/moves) | `PlayerMoves` |
| [Opening tree](./games/tree) | `PlayerTree` |
| [Clock use](./games/clock) | `ClockStats` |
| [Opponents](./games/opponents) | `OpponentList` |
| [Head to head](./games/head-to-head) | `HeadToHead` |
| [Score loss](./analysis/score-loss) | `ScoreLoss` |
| [Puzzles from a player’s games](./lichess/player-puzzles) | `PlayerPuzzles` |
| [Game](./games/game) | `Game` |
| [Games in progress](./games/current) | `CurrentGames` |
| [Player’s clubs and events](./players/events) | `PlayerEvents` |
| [Titled players](./chesscom/titled) | `TitledPlayers` |
| [Leaderboards](./chesscom/leaderboards) | `Leaderboards` |
| [Streamers](./chesscom/streamers) | `Streamers` |
| [Daily puzzle](./chesscom/puzzle-daily), [random Chess.com puzzle](./chesscom/puzzle-random) | `ChesscomPuzzle` |
| [List of events](./events/list) | `EventList` |
| [Event](./events/event) | `Event` |
| [Event games](./events/games) | `EventGameList` |
| [Delete an event](./events/delete) | `DeletedEvent` |
| [Game analysis](./analysis/game) | `GameAnalysis` |
| [A player’s analyses](./analysis/player-analyses) | `GameAnalysisLine`, one per line |
| [Evaluate a position](./analysis/position) | `PositionEvaluation` |
| [Evaluate a move](./analysis/move) | `MoveEvaluation` |
| [Batch results](./analysis/batch) | `BatchEvaluations` |
| [Likely human moves](./analysis/human-moves) | `HumanMoves` |
| [Likely human moves in a game](./analysis/game-human-moves) | `GameHumanMoves` |
| [A game in the explorer](./lichess/game-explorer) | `GameExplorer` |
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
