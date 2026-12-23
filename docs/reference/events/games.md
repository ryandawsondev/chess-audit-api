# Event games

The finished games of an event, oldest first.

Pages of up to 200 games, oldest first. Follow the `next` link for the next page. `round`, `group` and `board` narrow it down, and `include` adds to each game as in the [list of games](../games/list).

<Endpoint id="events/games" />

## Response

A `games` array of [game summaries](../games/list), each with `round` and `group` (tournaments) or `board` (team matches), and `next` unless this is the last page.
