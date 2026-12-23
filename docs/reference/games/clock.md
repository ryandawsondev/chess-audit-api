# Clock use

Time spent on moves, by phase, time left or move number, for a player and their opponents.

Every move of the player’s live games that has a clock time, for the player and, apart, for their opponents in the same games. Time spent is worked out from consecutive clock readings, as in the [game](./game). `include` chooses the breakdowns: by phase, by time left, and by ply, which gives the time taken on each move number. The move filters choose which moves count at all, such as `phases=endgame&max_clock=30`.

<Endpoint id="games/clock" />

## Response

For each of `player` and `opponent`: a spread of the time spent (`moves`, `mean_ms`, `median_ms`, `p10_ms`, `p90_ms`), the same by phase (divided as in the [game analysis](../analysis/game)), and by the share of the starting time left before the move, in the bands `edges` gives. The last band includes clocks above the starting time, from increments.

```json
{
  "games": 120,
  "player": {
    "moves": 4200, "mean_ms": 4100, "median_ms": 2300, "p10_ms": 400, "p90_ms": 9800,
    "by_phase": { "opening": { "moves": 1400, "mean_ms": 2100, "median_ms": 1200, "p10_ms": 300, "p90_ms": 5100 }, "middlegame": { "moves": 2000 }, "endgame": { "moves": 800 } },
    "by_time_left": [{ "from_percent": 0, "to_percent": 10, "moves": 300, "mean_ms": 900, "median_ms": 700, "p10_ms": 200, "p90_ms": 1800 }]
  },
  "opponent": { "moves": 4180 }
}
```
