# Results by opening

The Lichess openings a player’s games went into, and how those games ended.

Each standard game is named from the [Lichess openings list](/guide/lichess-data#openings), analysed or not, and counted under that name with its result for the player. `opening_rule` decides what a game is called when it leaves the list and a different named position comes up later: `book` keeps the last name before it first left, `last` takes the last name it reached. `at_ply` adds the player’s average [win chance](/guide/evaluations#win-chance) after that many half-moves, over the games that have been evaluated there. To evaluate that position in every game, [analyse the games](../analysis/start-player) with `from_ply` and `to_ply` both set to it.

<Endpoint id="games/openings" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `games, wins, draws, losses` | integer | Every standard game the filters leave |
| `unnamed` | integer | Of those, games that reached no named line |
| `openings` | array | Each opening’s `name` and results, most games first. `eco` with `by=name`. `fen` is where its shortest named line ends |
| `evaluated, mean_win_chance` | number, optional | With `at_ply`: the games evaluated there, and the player’s average win chance, 0 to 100 |

```json
{
  "by": "family",
  "games": 30, "wins": 14, "draws": 4, "losses": 12,
  "unnamed": 0,
  "openings": [
    { "name": "Sicilian Defense", "fen": "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1", "games": 8, "wins": 3, "draws": 1, "losses": 4, "evaluated": 7, "mean_win_chance": 48.31 }
  ]
}
```
