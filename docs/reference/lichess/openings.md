# Search openings

Named opening lines.

Every word in `name` has to appear, in any order and case. `moves=e2e4,c7c5` gives the lines that start with those moves.

<Endpoint id="lichess/openings" />

## Response

An `openings` array, sorted by ECO code. Each line has `eco`, `name`, `pgn`, its moves as `uci`, and `fen`, the position it ends in, without move counters.
