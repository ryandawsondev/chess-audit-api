# Maia-2

[Maia-2](https://github.com/CSSLab/maia2) is a neural network trained on millions of Lichess games to predict the move a player of a given rating would make, rather than the best move. [Likely human moves](/reference/analysis/human-moves) uses it. It is MIT licensed, made by the University of Toronto's Computational Social Science Lab.

It is a PyTorch model, so it needs Python. chess-audit-api starts it in a separate Python process when first asked, and stops it after five idle minutes.

## Setting it up

1. Make a Python environment with `maia2` in it. PyTorch comes with it, about 1 GB:

   ```bash
   python -m venv engines/maia2-venv
   engines/maia2-venv/Scripts/pip install maia2     # Linux and macOS: engines/maia2-venv/bin/pip
   ```

2. Download the models: rapid, blitz or both. They come from the Maia-2 authors' Google Drive, about 280 MB each:

   ```bash
   engines/maia2-venv/Scripts/python -c "from maia2 import model; model.from_pretrained('rapid', save_root='engines/maia2_models'); model.from_pretrained('blitz', save_root='engines/maia2_models')"
   ```

3. In `.env`, point to both:

   ```bash
   MAIA_PYTHON=engines/maia2-venv/Scripts/python.exe
   MAIA_MODELS=engines/maia2_models
   ```

4. Restart the server. [Server status](/reference/jobs/status) shows `"maia": true`.

chess-audit-api never downloads models itself. Asking for a speed whose model isn't there gives a `503` naming the missing file.

## What the numbers are

- Each move's `probability` is how often Maia-2 expects a player of that rating, against an opponent of `opponent_rating`, to play it. They add up to about 1.
- `expected_score` is Maia-2's own guess at the result for the side to move, from 0 to 1. It is a different model from Stockfish's, and comes from human games at that rating.
- Ratings are Lichess ratings, grouped into bands from under 1100 to over 2000, so 2400 and 2800 give the same answer.
