# Daily puzzle

Chess.com’s puzzle of the day.

The solution comes in UCI and SAN, worked out from Chess.com’s PGN. Unlike a [Lichess puzzle](../lichess/puzzle), the solver makes the first move.

<Endpoint id="chesscom/puzzle-daily" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `title` | string | Chess.com’s title for it |
| `url` | URL | Puzzle page on Chess.com |
| `publish_time` | timestamp | When it was published |
| `fen` | string | The position the solver faces |
| `side_to_move` | string | `white` or `black` |
| `moves` | string[] | The solution in UCI notation, the solver’s move first |
| `san` | string[] | The same in SAN |
| `image` | URL | A picture of the position |

```json
{
  "title": "A quiet move",
  "url": "https://www.chess.com/daily-chess-puzzle/2026-12-21",
  "publish_time": 1797811200,
  "fen": "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1",
  "side_to_move": "white",
  "moves": ["d1d8"],
  "san": ["Rd8#"],
  "image": "https://www.chess.com/dynboard?fen=6k1/5ppp/8/8/8/8/5PPP/3R2K1%20w%20-%20-%200%201&size=2"
}
```
