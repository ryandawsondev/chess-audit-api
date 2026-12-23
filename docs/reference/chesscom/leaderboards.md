# Leaderboards

The top 50 on each Chess.com leaderboard.

The top 50 on each board, as Chess.com ranks them. With `country`, the ones from there among those 50.

<Endpoint id="chesscom/leaderboards" />

## Response

A `leaderboards` object keyed by board. Each entry has `rank`, `username`, `score` (the rating, or the board’s own score), and `player` if downloaded here; and where Chess.com gives them `name`, `title`, `country`, `wins`, `losses` and `draws`. Answers are kept for an hour.

```json
{
  "leaderboards": {
    "live_blitz": [
      { "username": "erik", "player": "http://127.0.0.1:3200/player/chesscom/erik", "rank": 1, "score": 3300, "title": "GM", "country": "US", "wins": 100, "losses": 10, "draws": 20 }
    ]
  },
  "fetched_at": 1797798010
}
```
