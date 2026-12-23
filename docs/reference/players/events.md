# Player’s clubs and events

The clubs, tournaments and team matches a Chess.com player is in.

Read from Chess.com when asked, for any player, downloaded or not. Each club, tournament and match comes with its address in this API, to [download its members](./group-sync) or [download the event](../events/sync), and whether that has been done. Daily tournaments and daily team matches are left out, since daily games aren’t supported, except tournaments in progress: Chess.com doesn’t say what kind those are. Chess.com only: Lichess doesn’t publish these for other players. `include` leaves out lists you don’t need, which also saves asking Chess.com for them.

<Endpoint id="players/events" />

## Response

The player’s `clubs`, `tournaments` and live team `matches`, each in progress first, then registered, then finished. Answers are kept for 10 minutes.

```json
{
  "username": "erik",
  "clubs": [
    { "@id": "http://127.0.0.1:3200/group/club/chess-com-developer-community", "id": "chess-com-developer-community", "name": "Chess.com Developer Community", "url": "https://www.chess.com/club/chess-com-developer-community", "joined": 1482418221, "last_activity": 1797711212, "downloaded": false }
  ],
  "tournaments": [
    { "@id": "http://127.0.0.1:3200/event/tournament/-33rd-chesscom-quick-knockouts-1401-1600", "id": "-33rd-chesscom-quick-knockouts-1401-1600", "url": "https://www.chess.com/tournament/-33rd-chesscom-quick-knockouts-1401-1600", "state": "finished", "status": "eliminated", "wins": 2, "losses": 1, "draws": 0, "placement": 4, "total_players": 16, "downloaded": false }
  ],
  "matches": [
    { "@id": "http://127.0.0.1:3200/event/live-match/5833", "type": "live-match", "id": "5833", "name": "Friendly Blitz Match", "url": "https://www.chess.com/club/matches/live/5833", "state": "finished", "club": "team-a", "board": 3, "played_as_white": "win", "played_as_black": "agreed", "downloaded": true }
  ],
  "fetched_at": 1797797524
}
```
