# Results in groups

A player’s results by how games ended, when they were played, or what came before.

The player’s wins, draws and losses, counted in the groups `by` asks for. Aborted games are left out.

<Endpoint id="games/results" />

## Response

```json
{
  "by": ["ending"],
  "games": 30, "wins": 14, "draws": 4, "losses": 12,
  "groups": [
    { "key": "resigned", "keys": { "ending": "resigned" }, "games": 15, "wins": 9, "draws": 0, "losses": 6 },
    { "key": "timeout", "keys": { "ending": "timeout" }, "games": 7, "wins": 3, "draws": 0, "losses": 4 }
  ]
}
```

## Groups

| `by` | `key` |
| --- | --- |
| `ending` | How the game ended: the result code of the side that didn't win, such as `resigned`. In a win that is the opponent's, in a loss the player's |
| `previous` | What came just before in the same session: `first` if nothing did, else a run of results such as `win_1` or `loss_3`, for exactly three losses in a row. Every game the player has counts as coming before, whatever the filters |
| `colour` | `white` or `black` |
| `time_class`, `time_control` | As in the [game](./game) |
| `hour` | `0` to `23`, when the game ended, in `time_zone` |
| `weekday` | `Mon` to `Sun` |
| `date`, `month`, `year` | Such as `2026-12-23`, `2026-12` and `2026` |
| `rules`, `rated` | `chess` or a variant; `rated` or `casual` |
| `opponent_rating` | The bottom of the band the opponent was in: `1200` is 1200 to 1299 with `band=100` |

Several at once make a group for each combination: with `by=colour,time_class`, one `key` is `white,blitz`, and `keys` has the two apart. `at_ply` adds the player’s average [win chance](/guide/evaluations#win-chance) after that many half-moves, as for [openings](./openings).

Ratings are the ones after the game, as the sites give them. So don’t compare the two players’ ratings to find even games: a player who beat an equal is already shown as the higher rated of the two.

A session is games ending within `session_gap` seconds of the one before. Only end times are known, so leave room for a long game as well as the break.
