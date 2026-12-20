# Find puzzles

Puzzles from an opening, or from a position.

Puzzles from games in an opening (by Lichess’s opening tag), or puzzles that start from a position: the one the solver faces, after the opponent’s first move. Give one or both. This needs the puzzle index: run `npm run lichess -- puzzle-index` once after importing puzzles.

<Endpoint id="lichess/puzzles" />

## Response

A `puzzles` array of [puzzles](./puzzle), lowest rated first, and `next` unless this is the last page. To stay quick, a page reads at most 20,000 index entries, so with a rare theme a page can be short even though `next` is there.
