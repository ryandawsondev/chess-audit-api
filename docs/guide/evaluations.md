# Evaluations

An evaluation is one engine search of one position. A position can have several: they are listed with the preferred one first.

```json
{
  "source": "lichess",
  "engine": "Stockfish, run by Lichess users",
  "depth": 55,
  "nodes": 2017890000,
  "lines": [
    { "cp": -7, "pv": ["g8f6", "d2d3", "f8c5", "e1g1", "d7d6", "c2c3", "a7a5", "f1e1"], "san": ["Nf6", "d3", "Bc5", "O-O", "d6", "c3", "a5", "Re1"] },
    { "cp": -10, "pv": ["f8c5"], "san": ["Bc5"] }
  ]
}
```

## Reading the numbers

- **Scores are for the side to move.** `cp` is centipawns: +100 is about a pawn better for the side to move. `mate` is moves to mate: negative if the side to move gets mated. A line has one or the other.
- **`lines` are ranked**, best first. With two lines, the gap between them shows whether only one move holds. Lichess's lines after the first often have only their first move.
- **`pv`** is the line the engine expects, in UCI notation, and **`san`** the same line in SAN. `san` is shorter only if a move in the line doesn't apply to the position.
- **`wdl`**, on our own searches, is Stockfish's win, draw and loss estimate per 1000 games, for the side to move.
- **`depth`** and **`nodes`** say how hard the engine looked. A line can have its own `depth`, lower than the search's: a node limit can stop a search before a lower-ranked line reaches the full depth.

Nothing else is worked out. Turning these into a judgement of the move played (how much it lost, whether it was a mistake) is up to the program using the API.

### Win chance

With `win_chance=true`, every line and move score also has `win_chance`: the score turned into a number from 0 to 100 by the curve Lichess publishes, `50 + 50 × (2 / (1 + e^(−0.00368208 × cp)) − 1)`, with scores past ±1000 counted as ±1000. A forced mate is 100 or 0, a move that mates 100, and one that draws 50. It is a conversion, not a judgement: the same score always gives the same number. It is off by default, so the scores stay as the engines gave them.

## A move's score

[Evaluate a move](/reference/analysis/move) and each move in a [game analysis](/reference/analysis/game) give the move's score for the side that played it. When the position's preferred search ranked the move, that line is used, so the move and the best move are scored by the same search. Otherwise it is the next position's preferred search, turned round. The reply says which with `from`.

## Where they come from

| Source | Engine | Typical depth | When |
| --- | --- | --- | --- |
| `lichess` | Stockfish, run in Lichess users' browsers | 25 to 40, millions of nodes | The position is one of the 419 million in the [Lichess evaluation database](./lichess-data#evaluations) |
| `stockfish` | Stockfish on your computer, 50,000 nodes, two lines | 11 to 17 | Every position Lichess didn't evaluate with two lines |
| `stockfish`, deeper | The same, at 250,000, 1,000,000 or 5,000,000 nodes | 15 to 24 | Only when asked for, with `nodes` |

The order is the preference: Lichess's searches are usually far deeper. Lichess's deepest search sometimes ranked only one move. Then the deepest Lichess search that ranked two is listed as well, and if there was none, our own. Our own come deepest first. Two searches are never mixed into one evaluation.

### Deeper searches

[Evaluate a position](/reference/analysis/position), [evaluate a move](/reference/analysis/move), [evaluate many positions](/reference/analysis/start-batch) and the analysis jobs take `nodes`: `250000`, `1000000` or `5000000`. A position is searched at that budget unless a search at least that deep is known, Lichess's included when it ranked two moves. The usual 50,000-node search is kept, so both are listed, and the deeper one comes first. An analysis job with `nodes` goes over games already analysed too, searching only the positions that need it. A 1,000,000-node search takes about a second on one core.

### Why a node budget

Our own searches stop after 50,000 nodes rather than after a time. That way, and because the engine's memory is cleared before every position, the same position gets the same answer however busy the computer is and whatever was searched before it. (Evaluations stored before 0.2.1 kept the memory between positions of a game, so they can differ slightly from a new search.) Measured against searches 20 times larger, 50,000 nodes finds about 88% of moves that lose 10% or more win chance, enough to count patterns over many games, though any single evaluation can be wrong.

### Game history

When a game is analysed, the engine is given the moves that led to each position, so it sees repetitions. Evaluations are stored by position, not by game, so a position reached in several games is searched once.

## Positions without evaluations

Checkmate, stalemate and positions without enough material to mate have a `terminal` reason and no evaluations.
