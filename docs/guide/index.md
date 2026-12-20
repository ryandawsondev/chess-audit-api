# Introduction

chess-audit-api serves three things over HTTP from your own computer:

- **Games** from Chess.com and Lichess: profiles, stats and every game with its moves and clock times, searchable by position, with the moves a player chose from any position, and exports as PGN or CSV.
- **Engine analysis**: every position of a game evaluated, by Lichess's deep evaluations where they exist and by Stockfish otherwise, with the score of each move played. Also any position or move on request, batches of positions, and Maia-2's estimate of what a player of a given rating would play.
- **Lichess data**: named openings, the opening explorer, 6 million puzzles searchable by theme, opening and position, and exact endgame results.

## At a glance

| What | Details |
| --- | --- |
| Address | `http://127.0.0.1:3200`, set by `HOST` and `PORT` in `.env` |
| Methods | `GET` to read, `POST` to start a [job](./jobs), `DELETE` to cancel one or remove a player |
| Sign-in | None by default: only your own computer can reach it. [API keys](./keys) when it needs to be reachable from elsewhere |
| Format | JSON, except PGN and CSV files and [job events](/reference/jobs/events) |
| Description | [OpenAPI 3.1](/reference/jobs/openapi), for tools and client generators |
| Errors | [JSON with a code and a message](./requests#errors) |
| Caching | Every `GET` has an [`ETag`](./requests#caching) |

## What it leaves out

There are no mistake labels, accuracy scores, win chances, weaknesses or advice. The API gives the evaluations as the engines produced them, a move's score beside the best line's, and counts of what was played, so that any model of what makes a move good or bad can be built on top and changed without touching this.

## Where to start

1. [Quickstart](./quickstart): start the server and analyse a player.
2. [Requests and errors](./requests): conventions every endpoint shares.
3. [Jobs](./jobs): how downloads and analyses run.
4. [Evaluations](./evaluations): what the numbers mean.
5. [API reference](/reference/): every endpoint.
