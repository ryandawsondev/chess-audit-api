# Game analysis

Every position of a game, with its evaluations.

Every position of the game with every evaluation known for it. Nothing here judges the moves: there are no labels or accuracy scores, and win chances only if asked for with `win_chance=true` (see [win chance](/guide/evaluations#win-chance)). What to make of the numbers is left to you.

<Endpoint id="analysis/game" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `game` | URL | The [game](../games/game) |
| `analysed_at` | timestamp | When the analysis finished |
| `complete` | boolean | False if a move couldn’t be read, so the positions stop early. Rare |
| `opening` | object, optional | The last named [Lichess opening](/guide/lichess-data#openings) the game passed through, as `eco` and `name` |
| `phases` | object | The ply where the `middlegame` and the `endgame` start, divided as Lichess divides games. Either is missing if the game never got there. See below |
| `positions` | array | One per position, the start first. See below |

### Each position

| Field | Type | Description |
| --- | --- | --- |
| `ply` | integer | Half-moves played before it. 0 is the start |
| `phase` | string | `opening`, `middlegame` or `endgame` |
| `fen` | string | The position |
| `side_to_move` | string | `white` or `black` |
| `legal_moves` | integer | 1 means the move was forced |
| `material` | object | `white` and `black`, each with `pawns` (a count) and `pieces` (knights and bishops 3, rooks 5, queens 9: 31 at the start). Kings aren't counted |
| `move` | object, optional | The move played from here, as `san` and `uci`, with its `score` when known. Missing in the last position |
| `terminal` | string, optional | `checkmate`, `stalemate` or `draw` (not enough material). Such positions have no evaluations |
| `in_book` | boolean | Every position so far is on a named Lichess opening line |
| `evaluations` | array | [Evaluations](/guide/evaluations), preferred first |
| `tablebase` | object, optional | With 7 or fewer pieces: `category`, `result`, `dtz`, `dtm` and every legal move's `result` in `moves`, as from the [tablebase](../lichess/tablebase) |

```json
{
  "ply": 12,
  "phase": "opening",
  "fen": "rnbq1rk1/1pp1ppbp/p2p1np1/8/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7",
  "side_to_move": "white",
  "legal_moves": 38,
  "material": { "white": { "pawns": 8, "pieces": 31 }, "black": { "pawns": 8, "pieces": 31 } },
  "move": { "san": "Re1", "uci": "f1e1", "score": { "cp": -12, "from": "next_position", "source": "lichess", "depth": 34 } },
  "in_book": false,
  "evaluations": [
    {
      "source": "lichess",
      "engine": "Stockfish, run by Lichess users",
      "depth": 32,
      "nodes": 96194000,
      "lines": [{ "cp": 0, "pv": ["a2a4", "c7c5", "c3d5", "f6d5", "c4d5", "b8c6", "c2c3", "c8g4"], "san": ["a4", "c5", "Nd5", "Nxd5", "Bxd5", "Nc6", "c3", "Bg4"] }]
    },
    {
      "source": "lichess",
      "engine": "Stockfish, run by Lichess users",
      "depth": 29,
      "nodes": 122778000,
      "lines": [{ "cp": 0, "pv": ["d3d4"], "san": ["d4"] }, { "cp": 0, "pv": ["a2a4"], "san": ["a4"] }]
    }
  ]
}
```

### A move's score

`move.score` is the move's score for the side that played it, so it can be set beside the best line's. It is worked out the same way as in [Evaluate a move](./move#how-the-score-is-found). It is only two numbers next to each other: whether a gap matters is left to you.
