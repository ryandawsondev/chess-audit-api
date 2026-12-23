# Download a player

Fetch a player and their games from Chess.com or Lichess.

Downloads the player’s profile, stats and games. Run it again to pick up new games: only what is new is fetched. The same username on Chess.com and Lichess are different players, kept apart. `since` and `until` limit it to some months, and `profile_only=true` refreshes the ratings without looking for games.

<Endpoint id="players/sync" />

## Response

A [job](/guide/jobs), with status `202 Accepted` and its address in the `Location` header. If the same work is already queued or running, you get that job instead of a new one.

```json
{
  "@id": "http://127.0.0.1:3200/job/1",
  "id": 1,
  "kind": "sync",
  "status": "queued",
  "params": { "site": "chesscom", "username": "erik" },
  "created_at": 1797797522
}
```

## How each site is downloaded

| | Chess.com | Lichess |
| --- | --- | --- |
| How | One request per monthly archive, one at a time | One stream of every game, oldest first |
| Next time | Months that ended more than a day before their last download are skipped. Recent ones are checked with an `ETag` | Carries on after the newest game stored |
| `full=true` | Checks every month again | Downloads every game again |
| Speed | About a month a second | About 20 games a second, more with `LICHESS_TOKEN` |
| Left out | | Aborted games |

Lichess's results are turned into Chess.com's codes, so a game reads the same from either site. See [Lichess games](/guide/lichess-data#games).

## When it's done

The job's `result` has `games_stored`, and for Chess.com `months_fetched` and `months_unchanged`. The [player](./profile) then has a `synced_at` time.

## Contact details

Chess.com asks every program that uses its API for contact details, and may block requests without them. Set `CHESSCOM_CONTACT` in `.env` before downloading. They are sent only to Chess.com. Lichess is sent a generic name, and `LICHESS_TOKEN` if set.
