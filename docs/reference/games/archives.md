# Games by month

How many games are stored for each month.

Months are counted from when the games ended, in UTC. With filters, only the games they leave are counted.

<Endpoint id="games/archives" />

## Response

An `archives` array, oldest first. Each has `year`, `month` and `games` stored. For Chess.com, `fetched_at` says when that month’s archive was last downloaded.
