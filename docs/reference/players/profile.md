# Player

Account details and game counts.

Only for players you have [downloaded](./sync).

<Endpoint id="players/profile" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `@id` | URL | This player in the API |
| `site` | string | `chesscom` or `lichess` |
| `url` | URL | Profile page on the site |
| `username` | string | Username, lower case |
| `player_id` | integer, optional | Chess.com only. The account ID, which stays the same if the username changes |
| `title` | string, optional | Title, such as `GM` |
| `name` | string, optional | Real name, if the player gave one |
| `avatar` | URL, optional | Chess.com only. Profile picture |
| `joined` | timestamp, optional | When the account was created |
| `last_online` | timestamp, optional | Last seen, as of the last download |
| `synced_at` | timestamp, optional | When the last download finished. Missing while the first is running |
| `games.total` | integer | Games stored |
| `games.analysed` | integer | Of those, games with every position evaluated |
| `games.by_time_class` | object | Games stored per time class |

```json
{
  "@id": "http://127.0.0.1:3200/player/chesscom/erik",
  "site": "chesscom",
  "url": "https://www.chess.com/member/erik",
  "username": "erik",
  "player_id": 41,
  "name": "Erik",
  "joined": 1178556600,
  "last_online": 1797793763,
  "synced_at": 1797797524,
  "games": { "total": 33, "analysed": 10, "by_time_class": { "bullet": 2, "daily": 30, "rapid": 1 } }
}
```
