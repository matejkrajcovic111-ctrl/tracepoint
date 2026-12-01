"""Checks for selftrain.py without the model or a graphics card: python test_selftrain.py (needs numpy, scipy)."""
import os
import sys
import tempfile

import numpy as np
from scipy.spatial import cKDTree

sys.modules.setdefault("torch", type(sys)("torch"))  # selftrain imports torch and ptv3seg only for prepare/train
stub = type(sys)("ptv3seg")
stub.CLASSES, stub.GRID, stub.Segmenter = ["ground", "road marking", "building"], 0.05, None
sys.modules.setdefault("ptv3seg", stub)
import selftrain as s  # noqa: E402


def test_tiles_match_a_tree():
    rng = np.random.default_rng(1)
    clouds = [
        rng.uniform([0, 0, 0], [120, 40, 15], (60_000, 3)),  # spread out
        np.concatenate([rng.normal([10, 10, 2], 0.5, (30_000, 3)), rng.uniform(0, 300, (300, 3))]),  # dense spot, sparse rest
        rng.uniform([0, 0, 0], [3, 3, 30], (5_000, 3)),  # a column: everything in one tile
    ]
    for xyz in clouds:
        xyz = xyz.astype(np.float32)
        tiles = s.Tiles(xyz)
        tree = cKDTree(xyz)
        for _ in range(40):
            centre = xyz[rng.integers(len(xyz))].astype(np.float64) + rng.normal(0, 1, 3)
            for k in (1, 500, 20_000, len(xyz) + 10):
                want = tree.query(centre, k=min(k, len(xyz)))[1]
                got = tiles.nearest(xyz, centre, k)
                d = lambda i: np.sort(((xyz[np.atleast_1d(i)].astype(np.float64) - centre) ** 2).sum(1))
                assert len(got) == min(k, len(xyz))
                assert np.allclose(d(got), d(want)), (k, centre)  # same distances (ties may pick other points)


def test_sorted_tiles():
    rng = np.random.default_rng(2)
    xyz = rng.uniform(0, 80, (20_000, 3)).astype(np.float32)
    tiles = s.Tiles(xyz)
    ref = cKDTree(xyz)
    xyz = xyz[tiles.order]
    tiles.sorted()
    c = np.array([40.0, 40.0, 40.0])
    got = np.sort(((xyz[tiles.nearest(xyz, c, 300)] - c) ** 2).sum(1))
    want = np.sort(ref.query(c, k=300)[0] ** 2)
    assert np.allclose(got, want, rtol=1e-5)


def test_thin_keeps_one_point_per_cell_from_the_file():
    rng = np.random.default_rng(3)
    n = 50_000
    xyz = np.concatenate([rng.uniform([0, 0, 0], [70, 5, 2], (n, 3)), rng.uniform([0, 0, 0], [70, 5, 2], (200, 3))])
    xyz = xyz.astype(np.float32)
    g = rng.integers(0, 2, len(xyz)).astype(np.uint8)
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "scan.bin")
        rec = np.zeros(len(xyz), s.REC)
        rec["x"], rec["y"], rec["z"], rec["g"] = xyz[:, 0], xyz[:, 1], xyz[:, 2], g
        with open(p, "wb") as f:
            f.write(np.array([1.5, 2.5, 3.5]).tobytes() + np.uint32(len(xyz)).tobytes() + rec.tobytes())
        origin, m = s.read_scan(p)
        assert np.array_equal(origin, [1.5, 2.5, 3.5]) and len(m) == len(xyz)
        tx, tg = s.thin(m)
        del m
    # Every cell (per strip) appears once, and every kept point is an original point with its own ground flag.
    lo = xyz[:, 0].min()
    strip = np.floor((tx[:, 0] - lo) / s.STRIP)
    cell = np.floor((tx - np.array([lo, 0, 0], np.float32)) / s.GRID).astype(np.int64)
    assert len(np.unique(np.column_stack([strip, cell]), axis=0)) == len(tx)
    want = {tuple(v) + (int(f),) for v, f in zip(xyz.tolist(), g)}
    assert all(tuple(v) + (int(f),) in want for v, f in zip(tx.tolist(), tg))


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
