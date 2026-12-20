# Sources and licences

## Data

| Source | Licence | Used for |
| --- | --- | --- |
| [Chess.com Published-Data API](https://www.chess.com/news/view/published-data-api) | Chess.com's terms | Profiles, stats and games |
| [Lichess open database](https://database.lichess.org) | CC0 | Puzzles and evaluations |
| [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) | CC0 | Opening names and lines |
| [Lichess API](https://lichess.org/api) | [Lichess terms of service](https://lichess.org/terms-of-service) | Lichess profiles and games |
| [Lichess opening explorer](https://lichess.org/api#tag/Opening-Explorer) | [Lichess terms of service](https://lichess.org/terms-of-service) | Move counts from masters' and Lichess games |
| [Lichess tablebase](https://tablebase.lichess.org) | [Lichess terms of service](https://lichess.org/terms-of-service) | Exact endgame results |

chess-audit-api is not affiliated with or endorsed by Chess.com or Lichess.

## Software

| Software | Licence | Used for |
| --- | --- | --- |
| [Stockfish](https://stockfishchess.org) | GPL-3.0 | Engine analysis. Downloaded by `npm run install-stockfish` and run as a separate program, not part of chess-audit-api. Anyone passing on a Stockfish binary must also offer its source |
| [Maia-2](https://github.com/CSSLab/maia2) | MIT | Likely human moves. Installed separately, with PyTorch (BSD-3-Clause), and run as a separate program |
| [chess.js](https://github.com/jhlywa/chess.js) | BSD-2-Clause | Reading moves and positions |
| [VitePress](https://vitepress.dev) | MIT | These docs |
