# Delete an event

Remove an event and the games only it had.

Removes the event, the games no downloaded player or other event has, and the event’s finished jobs. Refused with a `409` while one of its jobs is queued or running.

<Endpoint id="events/delete" />

## Response

What was removed.

```json
{ "type": "live-match", "id": "5833", "games_deleted": 24 }
```
