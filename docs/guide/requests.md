# Requests and errors

## Who can call it

By default the server listens on `127.0.0.1`, so only your computer can reach it, and there is no sign-in. To stop other websites open in your browser from using it, it refuses requests from web pages that aren't on this computer, and requests that name another host. To let a page elsewhere call it, list its address in `CORS_ORIGINS`.

To make it reachable from other computers, turn on [API keys](./keys) first. The server won't start on another address without them.

## Parameters

Path parameters are part of the address. Everything else goes after the `?`, for `POST` requests too. The one exception is [Evaluate many positions](/reference/analysis/start-batch), whose list of positions is too long for an address and goes in the body as plain text.

| Rule | Example |
| --- | --- |
| Players are named by site, then username, in any case | `/player/chesscom/Erik` is `/player/chesscom/erik` |
| Lists are comma separated | `?speeds=blitz,rapid` |
| Unknown parameters are an error, so typos don't pass silently | `?limt=5` gives a `400` |
| FENs need the board, side, castling and en passant parts. Move counters are optional. Encode spaces as `+` or `%20` | `?fen=8/8/8/4k3/8/8/4P3/4K3+w+-+-` |
| Times are Unix seconds | `?from=1735689600` |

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
