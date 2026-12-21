# Games in progress

A Chess.com player’s daily games still being played.

Daily games still being played, read from Chess.com when asked, for any player, downloaded or not. They are not stored: a game is stored when it ends and the player is downloaded again. Evaluate the current position with [evaluate a position](../analysis/position). Chess.com only.

<Endpoint id="games/current" />

## Response

The player’s `games`, most recently active first. Answers are kept for a minute.

```json
{
  "username": "erik",
  "games": [
    {
      "url": "https://www.chess.com/game/daily/1056023721",
      "white": "erik",
      "black": "crkanoff",
      "colour": "white",
      "to_move": true,
      "fen": "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
      "moves": ["e4", "e5"],
      "move_by": 1797884400,
      "start_time": 1797711600,
      "last_activity": 1797798000,
      "time_control": "1/259200",
      "time_class": "daily",
      "rules": "chess",
      "rated": true
    }
  ],
  "fetched_at": 1797798010
}
```
