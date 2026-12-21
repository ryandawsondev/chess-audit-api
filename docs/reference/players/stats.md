# Player stats

Ratings and records, as the site gives them.

<Endpoint id="players/stats" />

## Response

What the site gave at the last download, without daily ratings. For Chess.com, its [player stats](https://www.chess.com/news/view/published-data-api#pubapi-endpoint-games-stats): current, best and record for each kind of game, but not `chess_daily` or `chess960_daily`. For Lichess, the profile’s `perfs` (rating, deviation and games for each speed, but not correspondence) and `count` (games by result).
