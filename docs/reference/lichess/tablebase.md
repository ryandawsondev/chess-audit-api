# Endgame tablebase

Exact result with 7 or fewer pieces.

Exact results for positions with 7 or fewer pieces, from the [Lichess tablebase](https://tablebase.lichess.org). Each position is asked for once and stored for good. Lichess allows one request at a time and a pause after too many, so a request may be turned away with a `503` for a minute.

<Endpoint id="lichess/tablebase" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `category` | string | Lichess’s answer for the side to move: `win`, `cursed-win` (a win the 50-move rule turns into a draw), `draw`, `blessed-loss`, `loss`, or a `maybe-` or `syzygy-` form when it isn’t certain |
| `result` | string, optional | `win`, `draw` or `loss` under the 50-move rule. Missing when Lichess isn’t certain |
| `dtz` | integer, optional | Half-moves to a capture or pawn move, with best play |
| `dtm` | integer, optional | Half-moves to mate, where known |
| `moves` | array | Every legal move, as `san` and `uci`, with the `result` for the side making it |
