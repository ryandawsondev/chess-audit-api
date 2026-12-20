# Export games

Many games as one PGN or CSV file.

Every game that matches, oldest first, in one file. Takes the same filters as the [list of games](./list). PGN is each game as the site sent it, clock comments included. CSV has one row per game.

<Endpoint id="games/export" />

## Response

A file, as `application/x-chess-pgn` or `text/csv`, with a `Content-Disposition` header naming it.

| Field | Type | Description |
| --- | --- | --- |
| `id, site, url` | string | The game |
| `end_time` | timestamp | When it ended |
| `time_class, time_control, rules, rated` | string | As in the [game](./game). `rated` is `true`, `false` or empty |
| `white, white_rating, white_result` | string | White’s username, rating after the game and result code |
| `black, black_rating, black_result` | string | The same for black |
| `eco, opening` | string | The site’s opening code and name |
| `termination` | string | How it ended |
| `plies` | integer | Half-moves |
| `analysed` | boolean | Every position has an evaluation |
