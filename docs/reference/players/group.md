# Club or country

Its details and members, and which of them are downloaded.

The member list is as it was when [read](./group-sync). Members are shown whether or not they have been downloaded, so you can see who is left.

<Endpoint id="players/group" />

## Response

```json
{
  "@id": "http://127.0.0.1:3200/group/club/chess-com-developer-community",
  "type": "club",
  "id": "chess-com-developer-community",
  "name": "Chess.com Developer Community",
  "url": "https://www.chess.com/club/chess-com-developer-community",
  "members_count": 2,
  "downloaded": 1,
  "synced_at": 1797797524,
  "club_id": 57796,
  "country": "US",
  "average_daily_rating": 1376,
  "created": 1482418221,
  "last_activity": 1797711212,
  "visibility": "public",
  "members": [
    { "username": "erik", "activity": "weekly", "joined": 1482418221, "player": "http://127.0.0.1:3200/player/chesscom/erik", "games": 33 },
    { "username": "bob", "activity": "all_time", "joined": 1501234567 }
  ]
}
```
