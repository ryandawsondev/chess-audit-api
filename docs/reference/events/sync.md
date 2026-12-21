# Download an event

Fetch a Chess.com tournament or team match and every finished game in it.

Downloads a Chess.com live or arena tournament, or a live team match: its details, its standings or teams, and every finished game in it. The players themselves are not downloaded, only their games in this event. A game also in a downloaded player’s archive is stored once. Run it again while the event is on to pick up new games. A finished event is not downloaded again unless `full=true`. Daily tournaments and daily team matches aren’t supported: a daily tournament fails to download, and a daily team match has no type here.

<Endpoint id="events/sync" />

## Response

A [job](/guide/jobs), with status `202 Accepted` and its address in the `Location` header. If the same work is already queued or running, you get that job instead of a new one.

```json
{
  "@id": "http://127.0.0.1:3200/job/1",
  "id": 1,
  "kind": "sync",
  "status": "queued",
  "params": { "event_id": "-33rd-chesscom-quick-knockouts-1401-1600", "event_type": "tournament" },
  "created_at": 1797797522
}
```

## Finding the ID

| Type | Chess.com page | ID |
| --- | --- | --- |
| `tournament` | `chess.com/tournament/live/titled-tuesday-blitz-3727958` | `titled-tuesday-blitz-3727958`, the last part of the address |
| `live-match` | `chess.com/club/matches/live/5833` | `5833` |

## How it is downloaded

One request for the event, then one for each round and each group (tournaments) or each board (team matches), one at a time. Games still being played are left out until they finish.

## When it's done

The job's `result` has `pages_fetched` and `games_stored`. The [event](./event) then has a `synced_at` time.
