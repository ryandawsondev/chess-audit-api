# Event

An event with its standings or teams.

Only for events you have [downloaded](./sync). Standings and teams are as Chess.com gave them at the last download. The lists can be long: `include` chooses which to send.

<Endpoint id="events/event" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `@id` | URL | This event in the API |
| `type` | string | `tournament` or `live-match` |
| `id` | string | Chess.com’s ID |
| `name` | string | Name |
| `url` | URL | Event page on Chess.com |
| `status` | string | As Chess.com gives it, such as `registration`, `in_progress` or `finished` |
| `time_class, time_control, rules` | string, optional | The event’s settings |
| `rated` | boolean, optional | Tournaments only |
| `start_time, end_time` | timestamp, optional | When it started and finished |
| `synced_at` | timestamp, optional | When the last download finished |
| `games, analysed` | integer | Finished games stored, and how many of them are analysed |
| `players` | array, optional | Tournaments: every registered player and their `status`, such as `winner` or `eliminated` |
| `rounds` | array, optional | Tournaments: each round’s groups, with each player’s `points`, `tie_break` and whether they are `advancing` |
| `boards` | integer, optional | Team matches: how many boards |
| `teams` | array, optional | Team matches: both teams with `score` and `result`, and each player’s `rating` and results as white and as black (Chess.com’s result codes) |

```json
{
  "@id": "http://127.0.0.1:3200/event/live-match/5833",
  "type": "live-match",
  "id": "5833",
  "name": "Friendly Blitz Match",
  "url": "https://www.chess.com/club/matches/live/5833",
  "status": "finished",
  "time_class": "blitz",
  "time_control": "300+2",
  "rules": "chess",
  "start_time": 1356127200,
  "end_time": 1356131400,
  "synced_at": 1797797524,
  "games": 24,
  "analysed": 0,
  "boards": 12,
  "teams": [
    { "name": "Team A", "url": "https://www.chess.com/club/team-a", "score": 13.5, "result": "win", "players": [{ "username": "erik", "played_as_white": "win", "played_as_black": "agreed" }] },
    { "name": "Team B", "url": "https://www.chess.com/club/team-b", "score": 10.5, "result": "lose", "players": [{ "username": "bob", "played_as_white": "agreed", "played_as_black": "checkmated" }] }
  ]
}
```
