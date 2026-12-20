# Likely human moves

How likely a player of a given rating is to play each move.

Probabilities from [Maia-2](https://github.com/CSSLab/maia2), a model trained on Lichess games to predict what people play, not what is best. It needs a little setting up: see [Maia-2](/guide/maia). The first request after a while waits a few seconds for the model to load.

<Endpoint id="analysis/human-moves" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `fen, side_to_move` | string | The position |
| `model` | string | `Maia-2 rapid` or `Maia-2 blitz` |
| `rating, opponent_rating` | integer | The ratings used. Maia-2 groups ratings into bands from under 1100 to over 2000, so ratings beyond those give the same answer |
| `expected_score` | number | Maia-2’s estimate of the side to move’s score, from 0 (loss) to 1 (win) |
| `moves` | array | Every legal move as `uci` and `san` with its `probability`, most likely first |

```json
{
  "fen": "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3",
  "side_to_move": "black",
  "model": "Maia-2 rapid",
  "rating": 1500,
  "opponent_rating": 1500,
  "expected_score": 0.4731,
  "moves": [
    { "uci": "g8f6", "san": "Nf6", "probability": 0.4519 },
    { "uci": "f8c5", "san": "Bc5", "probability": 0.3907 }
  ]
}
```
