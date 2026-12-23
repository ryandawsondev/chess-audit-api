# Analyse a list of games

Analyse the games you name, in the order given.

For games you have chosen yourself, from one player or several. Send their IDs in the body as plain text, one per line, up to 1,000. They are analysed in that order, and ones already analysed are skipped unless `nodes` asks for deeper searches. If any isn’t stored, or isn’t a standard game, nothing is started.

<Endpoint id="analysis/start-games" />

## Response

A [job](/guide/jobs), with status `202 Accepted` and its address in the `Location` header. If the same work is already queued or running, you get that job instead of a new one.

```json
{
  "@id": "http://127.0.0.1:3200/job/1",
  "id": 1,
  "kind": "analysis",
  "status": "queued",
  "params": { "checksum": "9f2c4e1ab07d3355", "games": 2 },
  "created_at": 1797797522
}
```

## Sending the body

```bash
curl -X POST -H "Content-Type: text/plain" --data-binary @games.txt "http://127.0.0.1:3200/games/analysis?to_ply=20"
```

## Part of each game

With `from_ply` and `to_ply`, only those positions are evaluated. Both count half-moves played, both ends included: `to_ply=20` is the first 10 moves of each side, and `from_ply=20&to_ply=20` is the one position after them. Unless the range covers the whole game, the game isn't marked analysed. Read what is known with `partial=true` on the [game analysis](/reference/analysis/game). A later analysis of the whole game only searches the rest.

## One engine throughout

Positions Lichess has evaluated aren’t searched, so a game’s scores can come from two places. With `source=stockfish` every position is searched here, analysed games included. Then ask for `source=stockfish` when reading the [analysis](/reference/analysis/game) or the [score loss](/reference/analysis/score-loss).
