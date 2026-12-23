# Likely human moves in a game

How likely each move of a game was for a player of the mover’s rating.

Asks [Maia-2](/guide/maia) about every position of a standard game, at the rating of the player to move against their opponent’s, and gives the probability of the move played and where it ranked. A rare move is not a bad one: this says how expected it was, not how good. The ratings are the game’s, which are the site’s ratings after the game: Chess.com and Lichess ratings are on different scales, and Maia-2 learned from Lichess games, so give `white_rating` and `black_rating` to ask about others. Answers are kept, so asking again is quick. Each position takes the model a moment, so ask only for the ones you need with `from_ply`, `to_ply` and `colour`.

<Endpoint id="analysis/game-human-moves" />

## Response

```json
{
  "game": "http://127.0.0.1:3200/game/8fd45e96-d74f-11f1-aff3-2bec8d01000b",
  "model": "Maia-2 rapid",
  "ratings": { "white": 1493, "black": 1500 },
  "positions": [
    {
      "ply": 0,
      "side_to_move": "white",
      "rating": 1493,
      "opponent_rating": 1500,
      "move": { "san": "e4", "uci": "e2e4", "probability": 0.5161, "rank": 1 },
      "expected_score": 0.5312,
      "moves": [{ "uci": "e2e4", "san": "e4", "probability": 0.5161 }, { "uci": "d2d4", "san": "d4", "probability": 0.3107 }, { "uci": "c2c4", "san": "c4", "probability": 0.0533 }]
    }
  ]
}
```
