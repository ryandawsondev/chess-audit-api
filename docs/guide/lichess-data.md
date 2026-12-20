# Lichess data

Lichess publishes its databases under the [CC0 licence](https://database.lichess.org): free to use for anything. chess-audit-api uses three of them, plus three Lichess services: games, the opening explorer and the tablebase.

## Where the data lives

Imports go into `LICHESS_DB_PATH`, `data/lichess.db` by default. It's a separate file from the API's own database, and the server only reads it. To use data already imported elsewhere, such as by chess-audit, point `LICHESS_DB_PATH` at that file. Importing into a file outside this project is refused unless you add `--force`, so the other project's data can't be replaced by accident.

Restart the server after an import.

| Command | What it imports | Size | Time |
| --- | --- | --- | --- |
| `npm run lichess -- openings` | 3,865 named opening lines | A few MB | Seconds |
| `npm run lichess -- puzzles` | 6.2 million puzzles | About 2.5 GB | About 10 minutes |
| `npm run lichess -- evals` | 419 million position evaluations | About 23 GB, plus 27 GB of temporary files | About 90 minutes |
| `npm run lichess -- puzzle-index` | Puzzles by opening and position, in this API's own database | About 170 MB | About 20 minutes |
| `npm run lichess -- status` | Shows what is imported | | |

Each import replaces what was there before. The evaluation file is 22.6 GB to download. Add `--file=PATH` to use a copy already downloaded, and `--workers=N` to use fewer processor threads if memory runs short.

## Openings

From [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings). A position is **in book** if it lies on a named line, at its end or along the way, however it was reached. A game's book ends at its first position that isn't. Used by [Opening of a position](/reference/lichess/opening), [Search openings](/reference/lichess/openings) and each game's [analysis](/reference/analysis/game).

## Puzzles

Rated, themed positions from Lichess games. See [Random puzzle](/reference/lichess/puzzle-random) and [Find puzzles](/reference/lichess/puzzles).

Finding puzzles by opening or position needs an index the Lichess file doesn't have. `npm run lichess -- puzzle-index` builds it in this API's own database, reading the Lichess file without changing it, so it is safe on a file shared with another project. Importing puzzles builds it too. [Server status](/reference/jobs/status) says if it is older than the puzzles.

## Evaluations

Stockfish searches made by Lichess users, usually far deeper than ours. Where one ranked two moves, an analysis needs no search of its own for that position, which typically covers a large share of the opening. See [Evaluations](./evaluations).

## Games

[Download a player](/reference/players/sync) with `lichess` as the site to fetch their games from [Lichess's game export](https://lichess.org/api#tag/Games/operation/apiGamesUser). It sends every game as one stream, so a big account takes a few minutes. Without a token Lichess sends about 20 games a second; with `LICHESS_TOKEN` it is faster.

Games are stored the same way as Chess.com's, and their results get Chess.com's codes so they read the same:

| Lichess ending | Winner | Loser |
| --- | --- | --- |
| Checkmate | `win` | `checkmated` |
| Resignation | `win` | `resigned` |
| Out of time | `win` | `timeout` |
| Opponent left | `win` | `abandoned` |
| Anything else with a winner | `win` | `lose` |
| Draw | `agreed` for both. Lichess doesn't say whether it was agreed, repeated or claimed | |
| Stalemate | `stalemate` for both | |
| Out of time against a lone king | `timevsinsufficient` for both | |

Aborted games are left out. Lichess's ultraBullet counts as `bullet` and correspondence as `daily`. Ratings are after the game, as on Chess.com. Games against Lichess's AI name it as `Lichess AI level N`.

## Opening explorer

How often each move was played from a position, from the masters' database or Lichess's games by speed and rating: [Opening explorer](/reference/lichess/explorer). Lichess requires a token for it: make one at [lichess.org/account/oauth/token](https://lichess.org/account/oauth/token), with no permissions ticked, and set it as `LICHESS_TOKEN` in `.env`. The token is sent only to lichess.org and the explorer, never to the tablebase or anyone else.

## Tablebase

Exact results for positions with 7 or fewer pieces, from [tablebase.lichess.org](https://tablebase.lichess.org). It isn't a download: each position is asked for when it's first needed and kept for good in the API's own database. Lichess allows one request at a time, and a minute's pause after too many. chess-audit-api keeps to that across the server and its worker.
