# Opening explorer

How often each move was played, and the results.

From the [Lichess opening explorer](https://lichess.org/analysis#explorer): the masters’ database of over-the-board games, or Lichess’s own games by speed, rating and date. It needs a Lichess token: see [Lichess data](/guide/lichess-data#opening-explorer). Answers are kept for a week (masters: a month), so asking again is free.

<Endpoint id="lichess/explorer" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `fen, database` | string | What was asked |
| `white, draws, black` | integer | Games from the position, by result |
| `moves` | array | Each move as `uci` and `san`, with `white`, `draws`, `black` and `average_rating`. Most played first |
| `top_games` | array | Notable games from the position: `id`, `url`, the players, `winner` (missing for a draw), `year` and `month` |
| `opening` | object, optional | Lichess’s name for the position |
| `fetched_at` | timestamp | When Lichess was asked |

Ratings are groups named by their lowest rating: `1600` is 1600 to 1799, and `2500` is 2500 and up. Speeds and ratings left out mean all of them. Castling is always given as the king's move, such as `e1g1`.
