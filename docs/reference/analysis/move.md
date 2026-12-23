# Evaluate a move

The score of one move, for the side playing it.

Any legal move in any legal position. It searches what isn’t known yet: at most the position and the one after the move. With `search=false` nothing is searched, and a move with no known score is a `404`.

<Endpoint id="analysis/move" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `fen` | string | The position before the move |
| `move` | object | The move, as `san` and `uci` |
| `score` | object | The move’s score. See below |
| `evaluations` | array | The position’s own [evaluations](/guide/evaluations), preferred first, so the move can be set beside the best one |

```json
{
  "fen": "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
  "move": { "san": "Nf6", "uci": "g8f6" },
  "score": { "cp": -7, "from": "ranked_line", "rank": 1, "source": "lichess", "depth": 55 },
  "evaluations": [ … ]
}
```

## How the score is found

Scores are for the side that played the move: +100 is about a pawn better for them.

1. If the position's preferred search ranked the move, that line's score is used, with `from: "ranked_line"` and its `rank` (1 for the best). The move and the best move are then scored by the same search, so they compare fairly.
2. Otherwise the preferred search of the position after the move is used, turned round to the mover's side, with `from: "next_position"`. It can come from another source and depth than the best line's.
3. A move that ends the game has `terminal` instead: `checkmate`, `stalemate` or `draw`.

| Field | Type | Description |
| --- | --- | --- |
| `cp` | integer, optional | Centipawns for the mover |
| `mate` | integer, optional | Moves to mate. Negative if the mover gets mated |
| `wdl` | array, optional | Our own searches: Stockfish's win, draw and loss estimate per 1000, for the mover |
| `terminal` | string, optional | The move ends the game |
| `from` | string | `ranked_line` or `next_position` |
| `rank` | integer, optional | Where the search ranked it |
| `source`, `depth` | | Which search the score came from |
