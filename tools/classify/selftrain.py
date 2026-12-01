"""Teach the street model your scanner (self-training), on the computer with the graphics card.

    python selftrain.py prepare --out work scan1.bin [scan2.bin …]   (work\\scan1.npz, …; done ones are skipped)
    python selftrain.py train --data work\\*.npz --out models\\ptv3_selftrained.pth [--iters 4000]

scanN.bin: a scan's points as written by the server-side dump (float64 origin[3], uint32 n, then n x (float32 x, y,
z relative to the origin, uint8 1 when the ground finder calls the point ground)).

prepare: thins every scan to one point per 5 cm cell, lets the current model classify it (averaged over five scales,
as the authors' test setup), and keeps as training labels only what it is sure of:
  - on the ground surface (ground finder): ground, or road marking when the model says so; where the model names
    something else there, the point is left out (they disagree);
  - above it: the model's class when it is among the most confident 60 % of that class (and at least 0.5), never
    "ground" or "road marking" (the ground finder says it is not ground).
train: fine-tunes the model on those labels, gently (a tenth of the original learning rates, cosine decay), on random
crops of about 100 000 points with the usual augmentation (rotation about z, flips, scale, jitter). The result is a
weights file in the same format, for service.py --weights.
"""
import argparse
import math
import os
import sys
import time

import numpy as np
import torch

import ptv3seg
from ptv3seg import CLASSES, GRID, Segmenter

SCALES = (0.9, 0.95, 1.0, 1.05, 1.1)
KEEP = 0.6  # the most confident share of each class kept as labels
MIN_CONF = 0.5
IGNORE = -1
GROUND, MARKING = CLASSES.index("ground"), CLASSES.index("road marking")


STRIP = 25.0  # metres: one strip at a time is gridded, keeps the largest scans to about 2 GB
REC = np.dtype([("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("g", "u1")])


def read_scan(path):
    """origin and the points as a read-only view of the file (not loaded into memory: scans reach 3.5 GB)."""
    with open(path, "rb") as f:
        head = f.read(28)
    origin = np.frombuffer(head, np.float64, 3).copy()
    n = int(np.frombuffer(head, np.uint32, 1, 24)[0])
    return origin, np.memmap(path, REC, "r", 28, (n,))


def _xyz(rec, idx):
    r = rec[idx]
    return np.stack([r["x"], r["y"], r["z"]], 1)


def thin(rec):
    """One point per 5 cm cell (the first), in 25 m strips along x; only one strip is in memory at a time."""
    keep = []
    x = np.array(rec["x"])
    lo = float(x.min())
    for s0 in np.arange(lo, float(x.max()) + STRIP, STRIP):
        idx = np.flatnonzero((x >= s0) & (x < s0 + STRIP))
        if not len(idx):
            continue
        g = np.floor((_xyz(rec, idx) - np.array([s0, 0, 0], np.float32)) / GRID).astype(np.int64)
        g -= g.min(0)
        key = (g[:, 0] * 2_000_003 + g[:, 1]) * 2_000_003 + g[:, 2]
        del g
        _, first = np.unique(key, return_index=True)
        keep.append(idx[first])
        del idx, key
    del x
    keep = np.sort(np.concatenate(keep))
    return _xyz(rec, keep), np.array(rec["g"][keep])


def pseudo_labels(prob, on_ground):
    ai = prob.argmax(1)
    conf = prob.max(1).astype(np.float32)
    label = np.full(ai.shape, IGNORE, np.int8)
    # On the ground surface: the ground finder decides; the model may only add road markings.
    g = on_ground == 1
    label[g & (ai == GROUND)] = GROUND
    label[g & (ai == MARKING) & (conf >= MIN_CONF)] = MARKING
    # Above it: the model's sure answers, class by class.
    for c in range(len(CLASSES)):
        if c in (GROUND, MARKING):
            continue
        m = ~g & (ai == c)
        if not m.any():
            continue
        thr = max(MIN_CONF, float(np.quantile(conf[m], 1 - KEEP)))
        label[m & (conf >= thr)] = c
    return label, ai.astype(np.int8), conf


def prepare(a):
    seg = Segmenter(a.weights)
    os.makedirs(a.out, exist_ok=True)
    for path in a.scans:
        dst = os.path.join(a.out, os.path.splitext(os.path.basename(path))[0] + ".npz")
        if os.path.exists(dst):
            print(f"{dst} exists, skipped", flush=True)
            continue
        t0 = time.time()
        origin, rec = read_scan(path)
        n0 = len(rec)
        xyz, flag = thin(rec)
        del rec
        print(f"{os.path.basename(path)}: {n0} points, {len(xyz)} after 5 cm thinning", flush=True)
        prob = seg.probs(xyz, SCALES)
        label, ai, conf = pseudo_labels(prob, flag)
        kept = label != IGNORE
        print(f"  labelled in {time.time() - t0:.0f} s; kept {kept.mean() * 100:.1f} % as training labels:", flush=True)
        for c, name in enumerate(CLASSES):
            print(f"    {name:13s} model {int((ai == c).sum()):9d}   kept {int((label == c).sum()):9d}", flush=True)
        tmp = dst + ".tmp.npz"
        np.savez(tmp, xyz=xyz.astype(np.float32), label=label, ai=ai, conf=conf.astype(np.float16), origin=origin)
        os.replace(tmp, dst)
        print(f"  saved {dst}", flush=True)


class Tiles:
    """The k points nearest to a place, from points sorted into square tiles in plan (no search tree: a tree over
    every scan took more memory than the laptop can spare). Same answer as a k-nearest query of a tree."""

    def __init__(self, xyz, tile=5.0):
        """Builds the index; then self.order sorts the points by tile. Callers that reorder their arrays by it
        (xyz = xyz[tiles.order]) call tiles.sorted() to drop the order and save its memory."""
        self.tile = tile
        self.lo = xyz[:, :2].min(0).astype(np.float64)
        ij = np.floor((xyz[:, :2] - self.lo) / tile).astype(np.int64)
        self.nx, self.ny = int(ij[:, 0].max()) + 1, int(ij[:, 1].max()) + 1
        key = ij[:, 0] * self.ny + ij[:, 1]
        del ij
        self.order = np.argsort(key, kind="stable")
        self.start = np.searchsorted(key[self.order], np.arange(self.nx * self.ny + 1))

    def sorted(self):
        self.order = None

    def nearest(self, xyz, centre, k):
        """Indices (into xyz, as given to __init__) of the k points nearest to centre, nearest first."""
        k = min(k, len(xyz))
        r = self.tile
        while True:
            i0, j0 = np.floor((centre[:2] - r - self.lo) / self.tile).astype(np.int64)
            i1, j1 = np.floor((centre[:2] + r - self.lo) / self.tile).astype(np.int64)
            i0, j0, i1, j1 = max(i0, 0), max(j0, 0), min(i1, self.nx - 1), min(j1, self.ny - 1)
            rows = [np.arange(self.start[i * self.ny + j0], self.start[i * self.ny + j1 + 1]) for i in range(i0, i1 + 1)]
            pos = np.concatenate(rows) if rows else np.zeros(0, np.int64)
            everything = i0 == 0 and j0 == 0 and i1 == self.nx - 1 and j1 == self.ny - 1
            if len(pos) >= k:
                idx = pos if self.order is None else self.order[pos]
                d2 = ((xyz[idx].astype(np.float64) - centre) ** 2).sum(1)
                near = np.argpartition(d2, k - 1)[:k] if k < len(d2) else np.arange(len(d2))
                # Exact when every point within the k-th distance lies in the tiles taken (the whole square of r).
                if everything or d2[near].max() <= r * r:
                    near = near[np.argsort(d2[near], kind="stable")]
                    return idx[near]
            r *= 2


class Crops:
    """Random training crops: the ~points nearest to a random labelled point, augmented."""

    def __init__(self, files, points, rng):
        self.scans = []
        for f in files:
            d = np.load(f)
            xyz, label = d["xyz"], d["label"]
            tiles = Tiles(xyz)
            xyz, label = xyz[tiles.order], label[tiles.order]
            tiles.sorted()
            labelled = np.flatnonzero(label != IGNORE).astype(np.int32 if len(xyz) < 2**31 else np.int64)
            self.scans.append((xyz, label, tiles, labelled))
            print(f"loaded {f}: {len(xyz)} points, {len(labelled)} labelled", flush=True)
        self.points, self.rng = points, rng

    def sample(self):
        rng = self.rng
        xyz, label, tiles, labelled = self.scans[rng.integers(len(self.scans))]
        centre = xyz[labelled[rng.integers(len(labelled))]].astype(np.float64)
        idx = tiles.nearest(xyz, centre, self.points)
        c, y = xyz[idx].astype(np.float64) - centre, label[idx].astype(np.int64)
        a = rng.uniform(-math.pi, math.pi)
        rot = np.array([[math.cos(a), -math.sin(a), 0], [math.sin(a), math.cos(a), 0], [0, 0, 1]])
        c = c @ rot.T
        if rng.random() < 0.5:
            c[:, 0] = -c[:, 0]
        if rng.random() < 0.5:
            c[:, 1] = -c[:, 1]
        c = c * rng.uniform(0.9, 1.1)
        c = c + np.clip(rng.normal(0, 0.005, c.shape), -0.02, 0.02)
        # As the test pipeline: z from the lowest point, the 5 cm grid (a random point per cell), centred in x, y.
        c[:, 2] -= c[:, 2].min()
        g = np.floor((c - c.min(0)) / GRID).astype(np.int64)
        key = (g[:, 0] * 1_000_003 + g[:, 1]) * 1_000_003 + g[:, 2]
        perm = rng.permutation(len(c))
        _, first = np.unique(key[perm], return_index=True)
        pick = perm[first]
        c, y, g = c[pick], y[pick], g[pick]
        c[:, :2] -= (c[:, :2].min(0) + c[:, :2].max(0)) / 2
        return c, g, y


def train(a):
    dev = "cuda"
    seg = Segmenter(a.weights, device=dev)
    backbone, head = seg.backbone, seg.head
    backbone.train()
    head.train()
    block = [p for n, p in backbone.named_parameters() if "block" in n]
    other = [p for n, p in backbone.named_parameters() if "block" not in n] + list(head.parameters())
    # A tenth of the authors' rates (0.002, blocks 0.0002): adapt, do not relearn.
    opt = torch.optim.AdamW([{"params": other, "lr": a.lr}, {"params": block, "lr": a.lr / 10}], weight_decay=0.005)
    base = [g["lr"] for g in opt.param_groups]
    scaler = torch.amp.GradScaler()
    loss_fn = torch.nn.CrossEntropyLoss(ignore_index=IGNORE)
    rng = np.random.default_rng(a.seed)
    torch.manual_seed(a.seed)
    crops = Crops(a.data, a.points, rng)
    t0, avg = time.time(), None
    for it in range(1, a.iters + 1):
        f = it / a.iters
        warm = min(1.0, it / 100)
        for g, b in zip(opt.param_groups, base):
            g["lr"] = b * warm * 0.5 * (1 + math.cos(math.pi * f))
        c, g, y = crops.sample()
        t = lambda x, dt: torch.from_numpy(np.ascontiguousarray(x)).to(dev, dt)
        data = dict(coord=t(c, torch.float32), grid_coord=t(g, torch.int32), feat=t(c, torch.float32),
                    offset=torch.tensor([len(c)], device=dev))
        with torch.autocast("cuda", dtype=torch.float16):
            logits = head(backbone(data).feat)
            loss = loss_fn(logits.float(), t(y, torch.long))
        opt.zero_grad(set_to_none=True)
        scaler.scale(loss).backward()
        scaler.step(opt)
        scaler.update()
        avg = loss.item() if avg is None else 0.98 * avg + 0.02 * loss.item()
        if it % 50 == 0 or it == 1:
            mem = torch.cuda.max_memory_allocated() / 2**30
            eta = (time.time() - t0) / it * (a.iters - it)
            print(f"iter {it}/{a.iters} loss {avg:.4f} lr {opt.param_groups[0]['lr']:.2e} gpu {mem:.1f} GB eta {eta / 60:.0f} min", flush=True)
        if it % 1000 == 0 or it == a.iters:
            save(backbone, head, a.out)
    print(f"saved {a.out} after {(time.time() - t0) / 60:.0f} min")


def save(backbone, head, path):
    sd = {f"backbone.{k}": v.detach().cpu() for k, v in backbone.state_dict().items()}
    sd["seg_head.weight"], sd["seg_head.bias"] = head.weight.detach().cpu(), head.bias.detach().cpu()
    tmp = path + ".tmp"
    torch.save({"state_dict": sd}, tmp)
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("prepare")
    p.add_argument("scans", nargs="+")
    p.add_argument("--out", required=True)
    p.add_argument("--weights", default=os.path.join("models", "ptv3_mls_threesource.pth"))
    t = sub.add_parser("train")
    t.add_argument("--data", nargs="+", required=True)
    t.add_argument("--out", required=True)
    t.add_argument("--weights", default=os.path.join("models", "ptv3_mls_threesource.pth"))
    t.add_argument("--iters", type=int, default=4000)
    t.add_argument("--points", type=int, default=100_000)
    t.add_argument("--lr", type=float, default=2e-4)
    t.add_argument("--seed", type=int, default=1)
    a = ap.parse_args()
    (prepare if a.cmd == "prepare" else train)(a)


if __name__ == "__main__":
    sys.exit(main())
