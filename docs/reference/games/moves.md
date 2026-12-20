# Moves from a position

What a player, or their opponents, played from a position.

Every move this player (or, with `by=opponent`, their opponents) played from a position, by any move order, with how those games ended for the player. Nothing says which moves are good: for that, compare with the [opening explorer](../lichess/explorer) or the [evaluations](../analysis/position). Only standard games count.

<Endpoint id="games/moves" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `fen, side_to_move` | string | The position |
| `by` | string | `player` or `opponent`: whose moves these are |
| `games, wins, draws, losses` | integer | Games that reached the position with that side to move, and how they ended for the player |
| `ended_here` | integer | Of those, games that ended in the position |
| `moves` | array | Each move as `uci` and `san`, with its `games`, `wins`, `draws`, `losses` and `last_played`. Most played first |

```json
{
  "fen": "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
  "side_to_move": "black",
  "by": "player",
  "games": 41, "wins": 19, "draws": 6, "losses": 16,
  "ended_here": 0,
  "moves": [
    { "uci": "c7c5", "san": "c5", "games": 30, "wins": 15, "draws": 4, "losses": 11, "last_played": 1797778080 },
    { "uci": "e7e5", "san": "e5", "games": 11, "wins": 4, "draws": 2, "losses": 5, "last_played": 1796000000 }
  ]
}
```

A game that passes through the position twice counts once, with the move played the first time.
