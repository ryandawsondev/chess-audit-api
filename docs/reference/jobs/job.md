# Job

Progress or result of one job.

Ask every second or two while a job runs, or [follow it](./events) instead. See [jobs](/guide/jobs).

<Endpoint id="jobs/job" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `id` | integer | Job ID |
| `kind` | string | `sync` (a download), `analysis` or `evaluate` (a batch) |
| `status` | string | `queued`, `running`, `cancelling`, `done`, `failed` or `cancelled` |
| `params` | object | What was asked for |
| `progress` | object, optional | While running: `stage` (`downloading`, `preparing`, `searching` or `tablebase`), `done` and `total`. The total is per stage |
| `result` | object, optional | When done. Its counts are on the [download](../players/sync#when-it-s-done) and [analysis](../analysis/start-player#when-it-s-done) pages. A batch has `positions` and `positions_searched` |
| `error` | string, optional | When failed, why |
| `created_at, started_at, finished_at` | timestamp | The last two are missing until they happen |

```json
{
  "@id": "http://127.0.0.1:3200/job/2",
  "id": 2,
  "kind": "analysis",
  "status": "running",
  "params": { "limit": 10, "site": "chesscom", "username": "erik" },
  "progress": { "stage": "searching", "done": 312, "total": 679 },
  "created_at": 1797797546,
  "started_at": 1797797546
}
```
