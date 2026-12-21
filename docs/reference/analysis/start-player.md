# Analyse a player’s games

Analyse the most recent games.

Takes the player’s most recent standard games (optionally of one time class) and evaluates the ones not analysed yet, newest first. Positions Lichess already evaluated are skipped. Each other position gets one Stockfish search. With `nodes` above the usual 50,000, the recent games are searched again at that budget, analysed or not, except positions already known that deep. See [evaluations](/guide/evaluations#deeper-searches).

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

## When it's done

The job's `result` has `games_analysed`, `games_failed` (games still missing an evaluation, usually because the job was stopped), `positions_searched` and `tablebase_failed` (endgame positions Lichess didn't answer; the analysis stands without them).
