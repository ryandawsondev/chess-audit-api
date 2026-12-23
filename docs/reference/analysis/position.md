# Evaluate a position

Evaluations of any position.

Any legal position, from a game or not. If no stored search ranked two moves, Stockfish searches it now, which takes under a second, and keeps the result. With `nodes`, the search must be at least that deep: see [deeper searches](/guide/evaluations#deeper-searches). With `source=stockfish`, our own search at that budget runs even when Lichess has a deeper one. With `search=false`, you get what is already known, at once, which may be nothing.

<Endpoint id="analysis/position" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `fen` | string | The position, with move counters |
| `side_to_move` | string | `white` or `black` |
| `terminal` | string, optional | The game is over here, so there are no evaluations |
| `evaluations` | array | [Evaluations](/guide/evaluations), preferred first |

## Choosing a source

- `any`: everything known, searching first if needed.
- `lichess`: only what Lichess has. Never searches, and may be empty.
- `stockfish`: only this API's own search, running it if needed.
