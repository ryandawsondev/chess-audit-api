# Score loss

How much each move of a player’s analysed games lost, counted in buckets, for them and their opponents.

For each move of the player’s most recent analysed games, the centipawns it lost against the best line of the position’s preferred evaluation: the best line’s score minus the move’s [score](/guide/evaluations#a-move-s-score), both for the side moving, never below 0. Scores past ±1000, and forced mates, count as ±1000, so one huge loss can’t outweigh the rest. A move that mates counts as +1000 and one that draws as 0. Forced moves are left out. Moves are counted in buckets for the player and their opponents apart, overall and by phase or time class. No labels: choose your own thresholds from the buckets.

<Endpoint id="analysis/score-loss" />

## Response

```json
{
  "edges": [0, 1, 10, 25, 50, 100, 200, 300, 500],
  "by": "phase",
  "games": 300,
  "unscored": 12,
  "player": {
    "moves": 10500, "mean_cp": 38.2, "counts": [4100, 1500, 1600, 1200, 900, 600, 250, 150, 200],
    "groups": { "opening": { "moves": 3000, "mean_cp": 14.1, "counts": [1800, 500, 350, 200, 100, 30, 10, 5, 5] } }
  },
  "opponent": { "moves": 10480, "mean_cp": 40.6, "counts": [], "groups": {} }
}
```

`counts[i]` is the moves that lost from `edges[i]` up to, not including, `edges[i + 1]`. The last bucket has everything from the last edge up. With the default edges, the first bucket is exactly 0, the moves the evaluation ranked best or as good.
