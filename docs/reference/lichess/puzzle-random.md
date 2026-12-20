# Random puzzle

A puzzle by theme, opening and rating.

Only puzzles played at least 100 times with popularity of at least 50. The pick is quick rather than perfectly even. `opening` needs the puzzle index: run `npm run lichess -- puzzle-index` once after importing puzzles.

<Endpoint id="lichess/puzzle-random" />

## Response

A [puzzle](./puzzle), or `404` if none matches.
