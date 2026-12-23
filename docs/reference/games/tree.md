# Opening tree

The moves played from a position in a player’s games, and after them.

Like [moves from a position](./moves), several moves deep: every move played from the position in the player’s games, the moves played after each, and so on to `depth` half-moves. Both sides’ moves are in the tree, and every count is the player’s result. A game that passes through the position twice counts from the first time. Use `colour` to see the player’s white and black games apart. `last` is the player’s latest games, whether or not they reached the position. `top` keeps only the most played moves in each position, and `win_chance=true` adds White’s [win chance](/guide/evaluations#win-chance) after each move, where the position has been evaluated.

<Endpoint id="games/tree" />

## Response

```json
{
  "fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
  "depth": 2,
  "games": 30, "wins": 14, "draws": 4, "losses": 12,
  "moves": [
    {
      "uci": "e2e4", "san": "e4", "games": 18, "wins": 9, "draws": 2, "losses": 7,
      "moves": [
        { "uci": "c7c5", "san": "c5", "games": 8, "wins": 3, "draws": 1, "losses": 4, "moves": [] },
        { "uci": "e7e5", "san": "e5", "games": 6, "wins": 4, "draws": 1, "losses": 1, "moves": [] }
      ]
    }
  ]
}
```
