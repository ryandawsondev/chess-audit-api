# Titled players

Every Chess.com account with a title.

Read from Chess.com, which updates the lists once a day. Useful for choosing players to [download](../players/sync).

<Endpoint id="chesscom/titled" />

## Response

The `title` and its `players`, each with `player`, their address here, if downloaded. Answers are kept for an hour.

```json
{ "title": "GM", "players": [{ "username": "erik", "player": "http://127.0.0.1:3200/player/chesscom/erik" }, { "username": "bob" }], "fetched_at": 1797798010 }
```
