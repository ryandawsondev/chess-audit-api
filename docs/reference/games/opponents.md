# Opponents

Who a player has played, and how it went.

Everyone the player has played in the stored games, with the player’s results against them. `player` links to the opponent if they are downloaded too. `order` puts the most played, the most recent or the highest rated first.

<Endpoint id="games/opponents" />

## Response

```json
{ "opponents": [{ "username": "alice", "player": "http://127.0.0.1:3200/player/chesscom/alice", "games": 12, "wins": 5, "draws": 2, "losses": 5, "rating": 1520, "mean_rating": 1488, "last_played": 1797797524 }] }
```
