# A player’s analyses

Every analysed game of a player, one per line, in the order they were analysed.

Every analysed game of the player, as [game analyses](./game) with the game’s `id`, one JSON document per line ([NDJSON](https://github.com/ndjson/ndjson-spec)), sent as they are read, in the order the games were analysed. To copy a player’s analyses and later only the new ones, keep the last `analysed_at` you read and ask again with `analysed_after` set to it. Games analysed in that same second come again, so skip the IDs you have. The usual game filters apply, and `from_ply`, `to_ply` and `include` trim each game as in the [game analysis](./game). With `partial=true`, games not analysed as a whole follow the ones that are.

<Endpoint id="analysis/player-analyses" />

## Response

One `GameAnalysisLine` per line: a [game analysis](./game) with `id`. The body is `application/x-ndjson`, so read it line by line rather than as one JSON document.

## Reading it

```js
const res = await fetch('http://127.0.0.1:3200/player/chesscom/erik/analyses?analysed_after=1797797524')
let rest = ''
for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
  const lines = (rest + chunk).split('\n')
  rest = lines.pop()
  for (const line of lines) if (line) save(JSON.parse(line))
}
```
