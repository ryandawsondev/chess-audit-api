# A game in the explorer

What Lichess players of each mover’s rating played in each position of a game.

For each position of a standard game, from the start, the [Lichess explorer](./explorer)’s counts for players in the rating band of the player to move, at the game’s speed: how many games reached the position, which moves were played, and how often the move in this game was. It stops when the band has no games from a position, or when the move played left what the band played. One explorer request per position, kept for a week, so the first time can take a while. Needs `LICHESS_TOKEN`. With `database=masters`, the counts are from the masters’ games instead, and no rating is needed.

<Endpoint id="lichess/game-explorer" />

## Response

The positions, and `complete`. If Lichess stops answering part-way, you get the positions so far with `complete: false` and the `error`.

## Rating bands

The band is the one the player’s rating falls in: `1600` is 1600 to 1799, and so on up to `2500` and over. A Chess.com rating is on a different scale from a Lichess one (Chess.com blitz ratings are usually lower), so give `ratings` to choose the bands yourself. They apply to both sides.
