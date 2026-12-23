# List of games

A player’s games, newest first.

Pages of up to 200 games, newest first. Follow the `next` link for the next page. Leave it out of your own code: its `cursor` keeps the place even when several games ended in the same second. With `fen`, only games that reached that position, by any move order, each with the half-move it was first reached at. To pick up only what is new since you last looked, keep the time you asked and give it as `updated_after` (games stored, changed or analysed since) or `analysed_after` next time. `include` adds more to each game, so the opening moves of many games can be read in one request: `include=moves&to_ply=20`.

<Endpoint id="games/list" />

## Response

A `games` array of game summaries, and `next` unless this is the last page. A summary is a [game](./game) without `final_fen`, and with `moves` only if `include` asks for them.

```json
{
  "games": [
    {
      "@id": "http://127.0.0.1:3200/game/8fd45e96-d74f-11f1-aff3-2bec8d01000b",
      "id": "8fd45e96-d74f-11f1-aff3-2bec8d01000b",
      "site": "chesscom",
      "url": "https://www.chess.com/game/live/156023720",
      "white": { "username": "crkanoff", "rating": 1493, "result": "agreed" },
      "black": { "username": "erik", "rating": 1500, "result": "agreed" },
      "accuracies": { "white": 82.01, "black": 81.89 },
      "end_time": 1797778080,
      "time_control": "180+2",
      "clock": { "initial": 180, "increment": 2 },
      "time_class": "blitz",
      "rules": "chess",
      "rated": true,
      "opening": { "eco": "B07", "name": "Pirc Defense Modern Defense Geller System 2...Nf6 3.Nc3 g6" },
      "termination": "Game drawn by agreement",
      "plies": 90,
      "analysed": false
    }
  ],
  "next": "http://127.0.0.1:3200/player/chesscom/erik/games?limit=1&cursor=1797778080~8fd45e96-d74f-11f1-aff3-2bec8d01000b"
}
```
