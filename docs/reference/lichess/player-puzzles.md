# Puzzles from a player’s games

Lichess puzzles whose position came up in a player’s games.

Lichess puzzles that start from a position the player’s games went through, by any move order: the position the solver faces, after the opponent’s first move. `solver` says, for each game, whether the player or their opponent was the one to move there, so `solver=player` gives tactics the player had the chance to find. Needs the Lichess puzzles and the [puzzle index](/guide/lichess-data#puzzles).

<Endpoint id="lichess/player-puzzles" />

## Response

A `puzzles` array of [puzzles](./puzzle), each with the `games` it came up in, most games first.
