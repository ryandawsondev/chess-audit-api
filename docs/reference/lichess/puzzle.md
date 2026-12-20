# Puzzle

One puzzle by its ID.

<Endpoint id="lichess/puzzle" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `url` | URL | The puzzle on Lichess |
| `fen` | string | The position before the opponent’s move |
| `moves` | array | UCI moves. The first is the opponent’s, which sets the puzzle. The solver plays every second move after it |
| `rating` | integer | Puzzle rating. Not comparable with game ratings |
| `popularity` | integer | From −100 to 100 |
| `plays` | integer | Times it has been played |
| `themes` | array | Theme keys. [Puzzle themes](./puzzle-themes) lists them |
| `opening_tags` | array | Openings, for puzzles from the opening |
| `game_url` | URL, optional | The game it came from |
