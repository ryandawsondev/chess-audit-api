# Analyse one game

Analyse a single game.

Only standard chess games with at least one move. A game that is already analysed finishes at once, unless `nodes` asks for [deeper searches](/guide/evaluations#deeper-searches) than it has: then each position not yet known that deep is searched again. Use it to check positions before showing them.

<Endpoint id="analysis/start-game" />

## Response

A [job](/guide/jobs), with status `202 Accepted` and its address in the `Location` header. If the same work is already queued or running, you get that job instead of a new one.

```json
{
  "@id": "http://127.0.0.1:3200/job/1",
  "id": 1,
  "kind": "analysis",
  "status": "queued",
  "params": { "game_id": "8fd45e96-d74f-11f1-aff3-2bec8d01000b" },
  "created_at": 1797797522
}
```

## Part of each game

With `from_ply` and `to_ply`, only those positions are evaluated. Both count half-moves played, both ends included: `to_ply=20` is the first 10 moves of each side, and `from_ply=20&to_ply=20` is the one position after them. Unless the range covers the whole game, the game isn't marked analysed. Read what is known with `partial=true` on the [game analysis](/reference/analysis/game). A later analysis of the whole game only searches the rest.

## One engine throughout

Positions Lichess has evaluated aren’t searched, so a game’s scores can come from two places. With `source=stockfish` every position is searched here, analysed games included. Then ask for `source=stockfish` when reading the [analysis](/reference/analysis/game) or the [score loss](/reference/analysis/score-loss).
