# Keys and limits

By default the API is for your own computer: it listens on `127.0.0.1`, needs no sign-in, and refuses other websites. To let other computers or people use it, turn on API keys.

## Turning keys on

1. Make a key, and keep what it prints: only a hash of it is stored.

   ```bash
   npm run keys -- create "dashboard"
   npm run keys -- create "public site" --read-only
   ```

2. In `.env`, set `REQUIRE_API_KEY=true`. Then `HOST` may be set to another address, such as `0.0.0.0`.
3. Restart the server.

Every request then needs the key:

```bash
curl -H "Authorization: Bearer ca_…" http://your-server:3200/status
```

A read-only key can use every `GET` endpoint but can't start jobs or delete players. `npm run keys -- list` shows the keys and when each was last used. `npm run keys -- revoke <id>` stops one at once.

The server speaks plain HTTP. On a network you don't control, put it behind something that adds HTTPS, such as Caddy or nginx, so keys aren't sent in the clear.

## Web pages on other sites

Browsers only let a page call the API if the server allows the page's address. List addresses in `CORS_ORIGINS`, comma separated. With keys on, `CORS_ORIGINS=*` allows any page, since each still needs a key.

## Limits

Each key, or each address for requests without a key, has three limits. A request over a limit gets `429` with `Retry-After`. `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` headers say where you stand.

| Limit | Default | Setting | Counts |
| --- | --- | --- | --- |
| Requests | 600 a minute | `RATE_LIMIT_REQUESTS` | Every request |
| Searches | 60 a minute | `RATE_LIMIT_SEARCHES` | Requests that may start Stockfish or Maia-2, or ask Lichess or Chess.com: [Evaluate a position](/reference/analysis/position), [Evaluate a move](/reference/analysis/move), [Top moves](/reference/analysis/top-moves), [Likely human moves](/reference/analysis/human-moves) and [in a game](/reference/analysis/game-human-moves), [Opening explorer](/reference/lichess/explorer) and [a game in it](/reference/lichess/game-explorer), [Endgame tablebase](/reference/lichess/tablebase), [Player’s clubs and events](/reference/players/events), [Titled players](/reference/chesscom/titled), [Leaderboards](/reference/chesscom/leaderboards), [Streamers](/reference/chesscom/streamers), and Chess.com’s [daily](/reference/chesscom/puzzle-daily) and [random](/reference/chesscom/puzzle-random) puzzles |
| Jobs | 60 an hour | `RATE_LIMIT_JOBS` | `POST` requests |

Set a limit to `0` to turn it off. Limits are counted in memory, so they start again when the server restarts.
