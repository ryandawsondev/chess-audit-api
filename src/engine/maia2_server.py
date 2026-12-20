"""Maia-2 move probabilities over stdin and stdout, one JSON object per line.

Started by src/engine/maia.ts. Needs `pip install maia2` and the model files in the folder given
as the first argument. It never downloads models: a missing one is an error.

Request:  {"id": 1, "fen": "...", "speed": "rapid", "elo": 1500, "opponent_elo": 1500}
Reply:    {"id": 1, "moves": {"e2e4": 0.41, ...}, "white_score": 0.53}   or   {"id": 1, "error": "..."}
"""
import contextlib
import json
import os
import sys

out = sys.stdout
models_dir = sys.argv[1]
loaded = {}

# maia2 prints progress to stdout, which would break the replies. Send it to stderr.
with contextlib.redirect_stdout(sys.stderr):
    from maia2 import inference, model

    prepared = inference.prepare()


def load(speed):
    if speed not in loaded:
        for name in (f"{speed}_model.pt", "config.yaml"):
            if not os.path.exists(os.path.join(models_dir, name)):
                raise RuntimeError(f"The Maia-2 {speed} model is not in {models_dir} ({name} is missing).")
        with contextlib.redirect_stdout(sys.stderr):
            loaded[speed] = model.from_pretrained(type=speed, device="cpu", save_root=models_dir)
    return loaded[speed]


out.write(json.dumps({"ready": True}) + "\n")
out.flush()
for line in sys.stdin:
    if not line.strip():
        continue
    request = json.loads(line)
    try:
        if request["speed"] not in ("rapid", "blitz"):
            raise RuntimeError("speed must be rapid or blitz")
        with contextlib.redirect_stdout(sys.stderr):
            m = load(request["speed"])
            probs, white_score = inference.inference_each(m, prepared, request["fen"], int(request["elo"]), int(request["opponent_elo"]))
        reply = {"id": request["id"], "moves": {u: float(p) for u, p in probs.items()}, "white_score": float(white_score)}
    except Exception as error:  # one bad request must not stop the process
        reply = {"id": request.get("id"), "error": str(error)}
    out.write(json.dumps(reply) + "\n")
    out.flush()
