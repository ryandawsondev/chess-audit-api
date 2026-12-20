# Evaluate many positions

Evaluate a list of positions as a job.

Positions that aren’t from a game, such as a set of studies or another program’s output. Send them in the body as plain text, one FEN per line, up to 1,000. Blank lines are skipped. Each line is checked first, and a bad one is reported by its number. Positions Lichess already ranked two moves for, repeats and finished positions aren’t searched.

<Endpoint id="analysis/start-batch" />

## Response

A [job](/guide/jobs), with status `202 Accepted` and its address in the `Location` header. If the same work is already queued or running, you get that job instead of a new one. Read the evaluations from [Batch results](./batch) as it runs or when it is done.

```json
{
  "@id": "http://127.0.0.1:3200/job/1",
  "id": 1,
  "kind": "evaluate",
  "status": "queued",
  "params": { "checksum": "9f2c4e1ab07d3355", "positions": 2 },
  "created_at": 1797797522
}
```

## Sending the body

```bash
curl -X POST -H "Content-Type: text/plain" --data-binary @positions.txt http://127.0.0.1:3200/positions/evaluation
```

Each position is searched on its own, without the moves that led to it, so the engine can't see repetitions. The same list sent again returns the same job while it runs.
