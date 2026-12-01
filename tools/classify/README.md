# Classification service

Runs on a computer with an NVIDIA graphics card and gives the tracepoint server a class for every point (the **AI**
method of Classify…). You start it by hand when you want to classify; the server reaches it at `TP_CLASSIFY_URL`
(default `http://127.0.0.1:3500`).

The model is Point Transformer V3 (Pointcept; code in `vendor/`, MIT) with the weights
`deploy_threesource_recipeB.pth` from https://huggingface.co/jmgoo1118/mls-cross-sensor-segmentation (MIT): trained
on three mobile-scanner datasets together (Toronto3D, Paris-Lille-3D, WHU-Urban3D) for use on a scanner it has not
seen, from point positions only. 11 classes: ground, building, natural, pole, car, fence, road marking, utility line,
bollard, trash can, pedestrian. The service tells the server the class names (`GET /health`); the server maps them
to LAS codes, takes the ground from its own ground finder and splits "natural" into vegetation by height.

## Setup once (Windows)

spconv has Windows builds for Python 3.10 and 3.11 only:

    python -m pip install uv
    python -m uv python install 3.11
    python -m uv venv --python 3.11 <folder>\.venv-ptv3
    python -m uv pip install --python <folder>\.venv-ptv3 torch==2.5.1 --index-url https://download.pytorch.org/whl/cu124
    python -m uv pip install --python <folder>\.venv-ptv3 spconv-cu121 timm addict "numpy<2" scipy

Weights: `deploy_threesource_recipeB.pth` from the Hugging Face page above, saved as
`<folder>\models\ptv3_mls_threesource.pth`. They are loaded with `torch.load(weights_only=True)` (tensors only).
flash-attn is not needed: without it the vendored attention uses PyTorch's memory-efficient kernel.

## Start

From `<folder>`: run `service.py` with that Python. It uses `models/ptv3_selftrained.pth` (the street model fine-tuned
on your own scans with `selftrain.py`) when that file exists, otherwise the downloaded
`models/ptv3_mls_threesource.pth`; `--weights <file>` picks another. When the server runs on another
machine, open a tunnel so the server sees the service on its own port 3500:
`ssh -N -c aes128-gcm@openssh.com -R 127.0.0.1:3500:127.0.0.1:3500 <server>` (AES-GCM: about 4 times faster than
the default cipher here). The service listens on this computer only (127.0.0.1). `--check` prints the graphics card
and the model, then exits.

## How it works

The server sends the scan in square tiles (40 m plus 8 m on every side, so points at the edges have their
surroundings), one point per 5 cm cell. `POST /segment`: `uint32 n`, `n × float32 (x, y, z)` in metres (tile
coordinates), `n × uint8 (r, g, b)` (not used by this model); the answer is `n` bytes, the class of every point (an
index into the class names). The service follows the authors' test pipeline (centre, 5 cm grid, coordinates as
features) and splits a tile into overlapping blocks of at most 1.5 million points (about 4 GB of graphics memory).
An RTX 4070 laptop does about 2 million points in 5 seconds.

## Idle: nothing loaded

`service.py` itself (the front) never loads PyTorch: while nothing is classified it holds no graphics memory and
about 30 MB of RAM, and `GET /health` answers at once (`"worker": "stopped"`). The first tile starts a worker
(`service.py --worker`, same Python) that loads the model (about 10 s, plus a slower first large tile while the
graphics card warms up); it stays while tiles keep coming and exits `--idle` seconds (default 120) after the last
one, which frees all its graphics memory and RAM. Front and worker talk over the worker's stdin/stdout (a `uint32`
length before every message). If the worker dies mid-tile (out of graphics memory, say), that tile gets HTTP 500
with the worker's last error lines and the next tile starts a new worker. Closing the front closes the worker too.
A missing weights file shows in `/health` (`ok: false`, `modelError`), so AI is greyed out with the reason.

Tests without PyTorch or a graphics card: `python test_service.py` (a fake worker), `python test_selftrain.py`.
