# Third-party notices

## Software

- **chess.js**, BSD-2-Clause, Copyright (c) 2025 Jeff Hlywa. Used as a library.
- **Stockfish**, GPL-3.0. Not included. `npm run install-stockfish` downloads the official build from the Stockfish project, and chess-audit-api runs it as a separate program over UCI. Anyone passing on a Stockfish binary must also offer its source, as the GPL requires: https://github.com/official-stockfish/Stockfish
- **Maia-2**, MIT, Copyright (c) the Maia-2 authors (University of Toronto CSSLab). Not included: installed separately with pip, with PyTorch (BSD-3-Clause), and run as a separate program. Its model weights are downloaded from the authors by the user.
- **VitePress** and **Vue**, MIT. Used for the docs only. **TypeScript**, Apache-2.0, for type checking and generating the OpenAPI file.

## Data

- **Lichess open database** (puzzles and evaluations), CC0: https://database.lichess.org
- **lichess-org/chess-openings**, CC0: https://github.com/lichess-org/chess-openings
- **Lichess API** (lichess.org): profiles and games, downloaded under the Lichess terms of service.
- **Lichess opening explorer** (explorer.lichess.ovh): move counts, asked for one position at a time with the user's own token, and kept for a week.
- **Lichess tablebase** (tablebase.lichess.org), asked for one position at a time under the Lichess terms of service.
- **Chess.com Published-Data API**: game and profile data belongs to Chess.com and its members, and is used under Chess.com's terms.

chess-audit-api is not affiliated with or endorsed by Chess.com or Lichess.
