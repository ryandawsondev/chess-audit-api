# Download a club or country

Download the players of a Chess.com club or country.

Reads the member list of a Chess.com club, or the players who give a country on their profile, then queues a [download](./sync) for each of the first `limit`, most active first. Each player gets their own job, as if you had asked for them one by one: players already being downloaded are left to their job, and players downloaded before only fetch what is new. `limit=0` reads the list and downloads nobody. To go through a big club in parts, raise `offset`, or use `downloaded=false` to take the next ones not downloaded yet.

<Endpoint id="players/group-sync" />

## Response

A [job](/guide/jobs), with status `202 Accepted` and its address in the `Location` header. If the same work is already queued or running, you get that job instead of a new one.

```json
{
  "@id": "http://127.0.0.1:3200/job/1",
  "id": 1,
  "kind": "sync",
  "status": "queued",
  "params": { "group_id": "chess-com-developer-community", "group_type": "club", "limit": 100, "members": "all" },
  "created_at": 1797797522
}
```

## Finding the ID

| Type | ID |
| --- | --- |
| `club` | The last part of the club’s address: `chess-com-developer-community` for `chess.com/club/chess-com-developer-community` |
| `country` | The two-letter code, such as `GB`. Chess.com also uses a few of its own, such as `XE` for England |

## When it's done

The job's `result` has `members` (the whole list), `players_queued` and `players_already_queued`. Follow the players’ own jobs in the [list of jobs](../jobs/list). Large countries have many thousands of players, and Chess.com may shorten the list.
