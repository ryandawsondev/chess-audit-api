# Puzzle openings

Every opening tag and how many puzzles it has.

<Endpoint id="lichess/puzzle-openings" />

## Response

An `openings` array, most puzzles first. Each has its `key` (use it in `opening=`), a readable `name`, and how many `puzzles` have it. Tags go from families, such as `Sicilian_Defense`, to variations, such as `Sicilian_Defense_Najdorf_Variation`, and a puzzle has both.
