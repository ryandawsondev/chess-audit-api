# Game

One game, with moves and clock times.

The ID is the `id` from the [list of games](./list).

<Endpoint id="games/game" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `id` | string | Game ID |
| `site` | string | `chesscom` or `lichess` |
| `url` | URL | Game page on the site |
| `white, black` | object | `username`, `rating` after the game, and `result`, Chess.com’s result code such as `win`, `resigned` or `timeout`. Lichess results get the [same codes](/guide/lichess-data#games) |
| `accuracies` | object, optional | Chess.com’s own accuracy figures, where it had worked them out. This API adds none of its own |
| `start_time` | timestamp, optional | Daily and correspondence games only |
| `end_time` | timestamp | When the game ended |
| `time_control` | string | As the site writes it: such as `180+2`, or `1/86400` for daily |
| `clock` | object, optional | Live games: `initial` and `increment`, in seconds |
| `seconds_per_move` | integer, optional | Daily games: seconds allowed a move |
| `time_class` | string | `daily`, `classical`, `rapid`, `blitz` or `bullet`. Lichess’s ultraBullet counts as bullet, and its correspondence as daily |
| `rules` | string | `chess`, or a variant such as `chess960`. Only `chess` games can be analysed |
| `rated` | boolean, optional | Whether the game was rated |
| `opening` | object, optional | The site’s ECO code and name, and for Chess.com its page. The [analysis](../analysis/game) names the opening from the Lichess list instead |
| `termination` | string, optional | How the game ended, in words |
| `plies` | integer | Half-moves played |
| `analysed` | boolean | Every position has an evaluation |
| `initial_fen` | string, optional | Only for games that didn’t start from the normal position |
| `final_fen` | string | The last position |
| `tournament, match` | URL, optional | The event the game belongs to |
| `moves` | array | Each move: `ply` (1 for the first), `colour`, `san`, and in live games `clock_ms` (time left after the move) and `spent_ms` |
