# Analyse an event

Analyse the games of a downloaded tournament or match.

Like [analysing a player’s games](./start-player), for the standard games of a [downloaded event](../events/sync): its most recent games, newest first, skipping the ones already analysed.

<Endpoint id="analysis/start-event" />

## Response

A [job](/guide/jobs), with status `202 Accepted` and its address in the `Location` header. If the same work is already queued or running, you get that job instead of a new one.

```json
{
  "@id": "http://127.0.0.1:3200/job/1",
  "id": 1,
  "kind": "analysis",
  "status": "queued",
  "params": { "event_id": "5833", "event_type": "live-match", "limit": 100 },
  "created_at": 1797797522
}
```
