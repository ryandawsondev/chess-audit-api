# Opening of a position

Whether a position is in the openings list.

<Endpoint id="lichess/opening" />

## Response

| Field | Type | Description |
| --- | --- | --- |
| `fen` | string | The position |
| `in_book` | boolean | The position is on a named line, at its end or along the way, reached in any move order |
| `opening` | object, optional | `eco` and `name`, when a named line ends exactly here |

```json
{
  "fen": "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 1",
  "in_book": true,
  "opening": { "eco": "C50", "name": "Italian Game" }
}
```
