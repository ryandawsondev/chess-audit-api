# Top moves

The best few moves in a position.

Any legal position where the game isn’t over. Stockfish searches it each time, ranking `limit` moves, which takes about a tenth of a second at the usual 50,000 nodes. More moves share the same nodes, so ask for more `nodes` with a high `limit`. To compare moves of your own choosing, name them in `moves`: only those are searched.

<Endpoint id="analysis/top-moves" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `fen` | string | The position |
| `side_to_move` | string | `white` or `black` |
| `source` | string | `lichess` or `stockfish`: where all of the scores come from |
| `moves` | array | Up to `limit` moves, best first, each with `san`, `uci`, `cp` or `mate` for the side to move, and `depth` |

## How the moves are scored

Our search ranks the moves first. If Lichess has an evaluation of the position after every one of them, and after any that its own evaluations of the position ranked, then its much deeper scores are used instead, and every other move it has searched to depth 30 or more is ranked too, so a good move our short search missed is still listed. If even one is missing, all the scores are from our own search, so two kinds of score are never compared.
