# Search openings

Named opening lines.

Every word in `name` has to appear, in any order and case.

<Endpoint id="lichess/openings" />

## Response

An `openings` array, sorted by ECO code. Each line has `eco`, `name`, `pgn`, its moves as `uci`, and `fen`, the position it ends in, without move counters.
