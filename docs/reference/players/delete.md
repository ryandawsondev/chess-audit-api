# Delete a player

Remove a player and the games only they had.

Removes the player, the games no other downloaded player took part in, and the player’s finished jobs. Evaluations stay, since they belong to positions and other games can share them. Refused with a `409` while one of the player’s jobs is queued or running: cancel it first.

<Endpoint id="players/delete" />

## Response

What was removed.

```json
{ "site": "chesscom", "username": "erik", "games_deleted": 33 }
```
