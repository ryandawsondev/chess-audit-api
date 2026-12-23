# Analyse a player’s games

Analyse the most recent games.

Takes the player’s most recent standard games, of those the filters leave, and evaluates the ones not analysed yet, newest first. Positions Lichess already evaluated are skipped. Each other position gets one Stockfish search. With `nodes` above the usual 50,000, the recent games are searched again at that budget, analysed or not, except positions already known that deep. See [evaluations](/guide/evaluations#deeper-searches).

<Endpoint id="analysis/start-player" />

## Response

A [job](/guide/jobs), with status `202 Accepted` and its address in the `Location` header. If the same work is already queued or running, you get that job instead of a new one.

```json
{
  "@id": "http://127.0.0.1:3200/job/1",
  "id": 1,
  "kind": "analysis",
  "status": "queued",
  "params": { "limit": 100, "site": "chesscom", "username": "erik" },
  "created_at": 1797797522
}
```

## How long it takes

On a 16-thread laptop, 10 recent games took about a minute: 679 positions searched, the rest covered by Lichess. Analysed games are skipped, so asking again only does new games.

## Part of each game

With `from_ply` and `to_ply`, only those positions are evaluated. Both count half-moves played, both ends included: `to_ply=20` is the first 10 moves of each side, and `from_ply=20&to_ply=20` is the one position after them. Unless the range covers the whole game, the game isn't marked analysed. Read what is known with `partial=true` on the [game analysis](/reference/analysis/game). A later analysis of the whole game only searches the rest.

## One engine throughout

Positions Lichess has evaluated aren’t searched, so a game’s scores can come from two places. With `source=stockfish` every position is searched here, analysed games included. Then ask for `source=stockfish` when reading the [analysis](/reference/analysis/game) or the [score loss](/reference/analysis/score-loss).

## When it's done

The job's `result` has `games_analysed`, `games_failed` (games still missing an evaluation, usually because the job was stopped), `positions_searched` and `tablebase_failed` (endgame positions Lichess didn't answer; the analysis stands without them). With a range of plies it also has `games_partly_analysed`.
