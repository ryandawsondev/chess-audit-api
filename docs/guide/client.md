# Example client

A small TypeScript client: typed methods for every endpoint, and waiting for jobs by following their events. Copy it into your project. It runs in Node.js 18 or later and in browsers. For other languages, generate a client from the [OpenAPI description](/reference/jobs/openapi).

<Download file="chess-audit-api-client.ts" />

It needs the types next to it:

<Download file="chess-audit-api-types.ts" />

## Use

```ts
import { ChessApiClient } from './chess-audit-api-client.ts'

const api = new ChessApiClient() // or { baseUrl, apiKey } for a server that needs a key
await api.waitFor(await api.sync('lichess', 'erik'))
await api.waitFor(await api.analysePlayer('lichess', 'erik', { limit: 20 }), (job) => console.log(job.progress))

const { games } = await api.games('lichess', 'erik', { analysed: true, limit: 5 })
const analysis = await api.analysis(games[0].id)
console.log(analysis.positions[10].move?.score)

const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -'
const mine = await api.moves('lichess', 'erik', afterE4)
const theirs = await api.explorer(afterE4, { ratings: [1600, 1800] })
```

Failed requests throw a `ChessApiError` with the `status`, the server's `message`, and after a `429` the seconds to wait in `retryAfter`.

## Source

<<< @/public/chess-audit-api-client.ts
