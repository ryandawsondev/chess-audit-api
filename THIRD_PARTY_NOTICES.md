# Third-party notices

## Software

- **chess.js**, BSD-2-Clause, Copyright (c) 2025 Jeff Hlywa. Used as a library.
- **Stockfish**, GPL-3.0. Not included. `npm run install-stockfish` downloads the official build from the Stockfish project, and chess-audit-api runs it as a separate program over UCI. Anyone passing on a Stockfish binary must also offer its source, as the GPL requires: https://github.com/official-stockfish/Stockfish
- **Maia-2**, MIT, Copyright (c) the Maia-2 authors (University of Toronto CSSLab). Not included: installed separately with pip, with PyTorch (BSD-3-Clause), and run as a separate program. Its model weights are downloaded from the authors by the user.
- **scalachess**, MIT, Copyright (c) 2012-2014 Thibault Duplessis: https://github.com/lichess-org/scalachess. `src/engine/divider.ts` is a port of its `Divider.scala` (game phases), and `winChance` in `src/engine/winChance.ts` of the win-chance curve in its `eval.scala`. The licence's notice is in those files' header and below.
- **VitePress** and **Vue**, MIT. Used for the docs only. **TypeScript**, Apache-2.0, for type checking and generating the OpenAPI file.

### scalachess licence

```
Copyright (c) 2012-2014 Thibault Duplessis

The MIT license

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## Data

- **Lichess open database** (puzzles and evaluations), CC0: https://database.lichess.org
- **lichess-org/chess-openings**, CC0: https://github.com/lichess-org/chess-openings
- **Lichess API** (lichess.org): profiles and games, downloaded under the Lichess terms of service.
- **Lichess opening explorer** (explorer.lichess.ovh): move counts, asked for one position at a time with the user's own token, and kept for a week.
- **Lichess tablebase** (tablebase.lichess.org), asked for one position at a time under the Lichess terms of service.
- **Chess.com Published-Data API**: game and profile data belongs to Chess.com and its members, and is used under Chess.com's terms.

chess-audit-api is not affiliated with or endorsed by Chess.com or Lichess.
