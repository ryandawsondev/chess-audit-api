# Requests and errors

## Who can call it

By default the server listens on `127.0.0.1`, so only your computer can reach it, and there is no sign-in. To stop other websites open in your browser from using it, it refuses requests from web pages that aren't on this computer, and requests that name another host. To let a page elsewhere call it, list its address in `CORS_ORIGINS`.

To make it reachable from other computers, turn on [API keys](./keys) first. The server won't start on another address without them.

## Parameters

Path parameters are part of the address. Everything else goes after the `?`, for `POST` requests too. The exceptions are [Evaluate many positions](/reference/analysis/start-batch) and [Analyse a list of games](/reference/analysis/start-games), whose lists are too long for an address and go in the body as plain text.

| Rule | Example |
| --- | --- |
| Players are named by site, then username, in any case | `/player/chesscom/Erik` is `/player/chesscom/erik` |
| Lists are comma separated | `?speeds=blitz,rapid` |
| Unknown parameters are an error, so typos don't pass silently | `?limt=5` gives a `400` |
| FENs need the board, side, castling and en passant parts. Move counters are optional. Encode spaces as `+` or `%20` | `?fen=8/8/8/4k3/8/8/4P3/4K3+w+-+-` |
| Times are Unix seconds | `?from=1735689600` |

## Choosing games and positions

Every endpoint about a player's games takes the same filters, so you can ask any of them about the same games:

| Filter | Chooses by |
| --- | --- |
| `time_class`, `time_control`, `rules`, `rated` | Kind of game. All but `rated` take several, comma separated |
| `colour`, `result`, `ending` | The player's colour, how it went, and how it ended, such as `ending=timeout,resigned` |
| `opponent`, `min_opponent_rating`, `max_opponent_rating` | Who they played |
| `min_player_rating`, `max_player_rating` | The player's own rating then |
| `eco`, `fen` | The site's opening code, or a position the game reached |
| `min_plies`, `max_plies` | Length |
| `from`, `to`, `analysed`, `analysed_after`, `updated_after` | When it was played, and what has been done with it here |
| `skip`, `last` | Recent games, counted after every other filter |

`colour=white&last=100` is the latest 100 games with white, and `colour=white&skip=100&last=100` the 100 before those. A few endpoints leave out a filter that makes no sense there, and in the [opening tree](/reference/games/tree) and [moves from a position](/reference/games/moves), `fen` is the position asked about.

Positions in a game are counted in half-moves played: 0 is the start, 1 is after White's first move, and 20 is after 10 moves each. `from_ply` and `to_ply` include both ends, and mean the same when analysing games, reading analyses and counting moves. A move is known by the position it was played from. The one exception is a game's own `moves` list, where `ply` is 1 for the first move.

Endpoints that count moves also take `phases`, `min_clock` and `max_clock` (seconds the mover had left) and `skip_book`.

`include` chooses what a reply contains, comma separated.

`source` chooses whose evaluations to use: `lichess`, `stockfish` for searches made here, or `any`, which prefers Lichess's. Positions Lichess has aren't searched here as well, so for games evaluated by one engine throughout, analyse them with `source=stockfish` too.

## Errors

Every error is JSON:

```json
{ "code": 404, "message": "The Chess.com player \"nobody\" has not been downloaded. Send POST /player/chesscom/nobody/sync first." }
```

| Code | Meaning |
| --- | --- |
| `400` | A parameter is missing or not valid. The message says which |
| `401` | An API key is needed, or the one sent isn't valid |
| `403` | The request came from another website or host, or a read-only key tried to change something |
| `404` | Not stored, or no such endpoint |
| `405` | Wrong method. The `Allow` header lists the right one |
| `409` | Not possible now, such as analysing a variant game, or deleting a player whose job is running |
| `413` | The body is too large |
| `429` | Too many requests. `Retry-After` says how many seconds to wait. See [limits](./keys#limits) |
| `500` | Something went wrong. The server's output has the details |
| `503` | Not available now: Stockfish or Maia-2 isn't set up, Lichess data isn't imported, the explorer has no token, or Lichess is busy |

## Caching

Every `GET` reply has an `ETag`. Send it back as `If-None-Match` to get a `304` with no body when nothing changed. Replies also carry `Cache-Control: no-cache`, so browsers always check.

## Response conventions

- **`@id`** is the object's address in this API. **`url`** is its page on Chess.com or Lichess.
- **Timestamps** are Unix time in seconds.
- **Optional fields are left out**, not set to `null`.
- **Moves** are in SAN where people read them (`Nf3`) and UCI where programs use them (`g1f3`).
