# Game

One game, with moves and clock times.

The ID is the `id` from the [list of games](./list). To read part of a long game, give `from_ply` and `to_ply`: `from_ply=20&to_ply=40` is moves 11 to 20 of each side.

<Endpoint id="games/game" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `id` | string | Game ID |
| `site` | string | `chesscom` or `lichess` |
| `url` | URL | Game page on the site |
| `white, black` | object | `username`, `rating` after the game, and `result`, Chess.com’s result code such as `win`, `resigned` or `timeout`. Lichess results get the [same codes](/guide/lichess-data#games) |
| `accuracies` | object, optional | Chess.com’s own accuracy figures, where it had worked them out. This API adds none of its own |
| `end_time` | timestamp | When the game ended |
| `time_control` | string | As the site writes it, such as `180+2` or `600` |
| `clock` | object, optional | `initial` and `increment`, in seconds |
| `time_class` | string | `classical`, `rapid`, `blitz` or `bullet`. Lichess’s ultraBullet counts as bullet. Daily and correspondence games aren’t supported |
| `rules` | string | `chess`, or a variant such as `chess960`. Only `chess` games can be analysed |
| `rated` | boolean, optional | Whether the game was rated |
| `opening` | object, optional | The site’s ECO code and name, and for Chess.com its page. The [analysis](../analysis/game) names the opening from the Lichess list instead |
| `termination` | string, optional | How the game ended, in words |
| `plies` | integer | Half-moves played |
| `analysed` | boolean | Every position has an evaluation |
| `initial_fen` | string, optional | Only for games that didn’t start from the normal position |
| `final_fen` | string | The last position |
| `tournament, match` | URL, optional | The event the game belongs to |
| `moves` | array | Each move: `ply` (1 for the first), `colour`, `san`, and in live games `clock_ms` (time left after the move) and `spent_ms`. With `include=fens`, `fen` is the position after the move |
| `lichess_opening, phases, pgn` | optional | With `include`: the [Lichess opening](/guide/lichess-data#openings) and the `ply` that reached it, the ply where each phase starts, and the PGN |
