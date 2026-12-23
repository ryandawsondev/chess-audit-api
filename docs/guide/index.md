# Introduction

chess-audit-api serves these over HTTP from your own computer:

- **Live games** from Chess.com and Lichess: profiles, stats and every game with its moves and clock times, searchable by position, with the moves a player chose from any position, and exports as PGN, CSV or NDJSON. Whole clubs and countries can be downloaded at once.
- **Counts of a player's games**: an opening tree, time spent by phase and clock, score loss in buckets, opponents and head to head, and puzzles from their own positions. Always for their opponents too, as a baseline.
- **Live tournaments and team matches** from Chess.com, with standings and every game in them.
- **Engine analysis**: every position of a game evaluated, by Lichess's deep evaluations where they exist and by Stockfish otherwise, with the score of each move played and the game's phases. Deeper searches on request, any position or move, batches of positions, and Maia-2's estimate of what a player of a given rating would play, for one position or every move of a game.
- **Chess.com data, read as asked**: a player's clubs and live events, titled players, leaderboards, streamers and puzzles.
- **Lichess data**: named openings, the opening explorer (also for each position of a game, at the players' level), 6 million puzzles searchable by theme, opening and position, and exact endgame results.

## At a glance

| What | Details |
| --- | --- |
| Address | `http://127.0.0.1:3200`, set by `HOST` and `PORT` in `.env` |
| Methods | `GET` to read, `POST` to start a [job](./jobs) (with an optional [callback](./jobs#callbacks)), `DELETE` to cancel one or remove a player, event or club |
| Sign-in | None by default: only your own computer can reach it. [API keys](./keys) when it needs to be reachable from elsewhere |
| Format | JSON, except PGN and CSV files, [job events](/reference/jobs/events) and the [analyses stream](/reference/analysis/player-analyses) |
| Description | [OpenAPI 3.1](/reference/jobs/openapi), for tools and client generators |
| Errors | [JSON with a code and a message](./requests#errors) |
| Caching | Every `GET` has an [`ETag`](./requests#caching) |

## What it leaves out

There are no mistake labels, accuracy scores, weaknesses or advice, and win chances only [when asked for](./evaluations#win-chance). The API gives the evaluations as the engines produced them, a move's score beside the best line's, and counts of what was played, so that any model of what makes a move good or bad can be built on top and changed without touching this.

Daily games on Chess.com and correspondence games on Lichess aren't supported. They are skipped when downloading, along with their ratings, daily tournaments and daily team matches, and the explorer leaves them out of its counts. Chess.com's daily puzzle is the puzzle of the day, and is still there.

## Where to start

1. [Quickstart](./quickstart): start the server and analyse a player.
2. [Requests and errors](./requests): conventions every endpoint shares.
3. [Jobs](./jobs): how downloads and analyses run.
4. [Evaluations](./evaluations): what the numbers mean.
5. [API reference](/reference/): every endpoint.
