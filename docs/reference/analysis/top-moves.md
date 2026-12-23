# Top moves

The three best moves in a position.

Any legal position where the game isn’t over. Stockfish searches it at 50,000 nodes each time, ranking three moves, which takes about a tenth of a second.

<Endpoint id="analysis/top-moves" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `fen` | string | The position |
| `side_to_move` | string | `white` or `black` |
| `source` | string | `lichess` or `stockfish`: where all of the scores come from |
| `moves` | array | Up to three moves, best first, each with `san`, `uci`, `cp` or `mate` for the side to move, and `depth` |

## How the moves are scored

Our search picks the moves, together with any that Lichess's own evaluations of the position ranked. If Lichess has an evaluation of the position after every one of them, those much deeper scores are used and decide the order. If even one is missing, all the scores are from our own search, so two kinds of score are never compared.
