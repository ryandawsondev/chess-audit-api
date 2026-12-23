# Game PGN

One game as a PGN file.

As the site gave it, clock times included. With `clocks=false` or `evals=true` it is written again: the headers and moves stay, other comments go, and scores are added as `[%eval]` comments, which Lichess and most chess programs read. Scores are in pawns from White’s view, and only where the position [has been evaluated](../analysis/start-game).

<Endpoint id="games/pgn" />

## Response

The game exactly as the site sent it, with clock comments, as `application/x-chess-pgn`.
