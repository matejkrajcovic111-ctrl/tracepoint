# Per-point normals for shading like 3Dsurvey (viewer: shaderfix.ts). Reads LAS/LAZ parts of one scan and writes each
# part back as LAZ with the extra attributes NormalX/NormalY/NormalZ (int8, ×127), which PotreeConverter 2 keeps and
# potree-core joins into the shader's `normal`. A normal is the direction of least spread of the point's 16 nearest
# neighbours (plane fit); its sign is not known (the viewer uses the absolute value). Points with no plane around
# them (fewer than 3 neighbours, or neighbours on a line) get 0, 0, 0 and are not shaded.
#
# Built for scans larger than memory: coordinates, tile numbers, the tile order and the normals live in files on
# disk (numpy memmaps) next to the output; the points are worked through tile by tile, each with its neighbouring
# tiles up to a margin, so neighbours across tile and part borders are found. The tiles are shared out to worker
# processes (fork; Linux), one per core, each writing its own points' rows of the normals file; the result is the same
# as on one core. Memory decides how many run at once: a tile's need is estimated from its points and its neighbours'
# (tile_memory, measured), a tile starts only while the estimates of the running ones plus its own fit in the free
# memory less a reserve (Admission), and tiles are made smaller where the scan is dense, so that every core can work
# even on the densest tile (plan_tiles). Real scans are far denser along the scanner's path than on average.
#
#   python normals.py --out DIR part1.las [part2.las ...]   → prints "progress N" lines, then the output paths (JSON)
import argparse
import copy
import json
import math
import multiprocessing as mp
import os
from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, wait
from concurrent.futures.process import BrokenProcessPool
import shutil
import sys
import tempfile

import laspy
import numpy as np
from scipy.spatial import cKDTree

NAMES = ("NormalX", "NormalY", "NormalZ")
CHUNK = 2_000_000
BATCH = 300_000
MARGIN = 2_000_000_000
# Worker processes need fork (they share the memory-mapped files); elsewhere the tiles are worked through on one core.
CAN_FORK = "fork" in mp.get_all_start_methods()
# Memory kept free for the web server, the system and this script's main process.
RESERVE = 1536 << 20
# One tile's memory (tile_memory): measured peaks of single tiles (2026-12-02, 0.5-16 M candidate points: 232 MB to
# 1.1 GB) all lie under 300 MB + 70 B per candidate (its own and its neighbouring tiles' points) + 300 B per queried
# point of a batch.
TILE_BASE = 300 << 20
PER_CANDIDATE = 70
PER_QUERY = 300
# Tiles are made smaller (side x SHRINK) at most this often while the densest one is too big for every core.
SHRINK = 0.7
SHRINK_STEPS = 10
# Memory of one process counting / numbering a CHUNK of points, and of one writing an output piece (CHUNK records
# read and copied, plus the LAZ compressor), with room to spare.
CHUNK_MEMORY = 256 << 20
WRITE_MEMORY = 512 << 20


def _read(path):
    try:
        with open(path) as f:
            return f.read()
    except OSError:
        return None


def _levels(root, rel):
    """A cgroup folder and its parents up to root (limits apply at every level)."""
    parts = [p for p in rel.split("/") if p]
    return [root + "/" + "/".join(parts[:i]) for i in range(len(parts), 0, -1)] + [root]


def cgroup_limits(read=_read):
    """(cpus, memory bytes free) under the tightest cgroup this process runs in (a container, an LXC guest, a systemd
    service with MemoryMax or CPUQuota); math.inf where there is no limit. cgroup v2 and v1, as server/lib/parallel.js."""
    cpus = mem = math.inf

    def num(p):
        t = read(p)
        try:
            return None if t is None else float(t.split()[0])
        except (ValueError, IndexError):
            return math.nan  # "max"

    for line in (read("/proc/self/cgroup") or "").splitlines():
        parts = line.split(":", 2)
        if len(parts) != 3:
            continue
        _, controllers, rel = parts
        if controllers == "":  # v2
            for d in _levels("/sys/fs/cgroup", rel):
                mx = num(d + "/memory.max")
                if mx is not None and math.isfinite(mx):
                    mem = min(mem, mx - (num(d + "/memory.current") or 0))
                cpu = (read(d + "/cpu.max") or "").split()
                if cpu and cpu[0] != "max":
                    cpus = min(cpus, float(cpu[0]) / float(cpu[1] if len(cpu) > 1 else 100000))
            continue
        names = controllers.split(",")
        if "memory" in names:
            for d in _levels("/sys/fs/cgroup/memory", rel):
                mx = num(d + "/memory.limit_in_bytes")
                if mx is not None and mx < 2 ** 60:
                    mem = min(mem, mx - (num(d + "/memory.usage_in_bytes") or 0))
        if "cpu" in names:
            for d in _levels("/sys/fs/cgroup/" + controllers, rel):
                quota = num(d + "/cpu.cfs_quota_us")
                if quota is not None and quota > 0:
                    cpus = min(cpus, quota / (num(d + "/cpu.cfs_period_us") or 100000))
    return cpus, mem


def cpu_cores(read=_read):
    """The cores this process may run on: its CPU affinity, within a container's or service's CPU limit."""
    try:
        cores = len(os.sched_getaffinity(0))
    except AttributeError:
        cores = os.cpu_count() or 1
    cpus, _ = cgroup_limits(read)
    return max(1, min(cores, int(cpus) if math.isfinite(cpus) else cores))


def available_memory(read=_read):
    """Bytes of memory free for new work: MemAvailable, less when a container's or service's limit (cgroup) is
    tighter. None when the system does not tell (not Linux)."""
    try:
        avail = next(int(l.split()[1]) * 1024 for l in (read("/proc/meminfo") or "").splitlines()
                     if l.startswith("MemAvailable:"))
    except (StopIteration, ValueError, IndexError):
        return None
    _, mem = cgroup_limits(read)
    return int(max(0, min(avail, mem)))


def memory_budget(mem_available):
    """Bytes the tile workers may use together: the free memory less the reserve; None when the system does not tell."""
    return None if mem_available is None else max(0, mem_available - RESERVE)


def tile_memory(candidates, own):
    """Estimated peak memory of one tile worker: candidates = its own and its 8 neighbouring tiles' points."""
    return TILE_BASE + PER_CANDIDATE * int(candidates) + PER_QUERY * min(int(own), BATCH)


def neighbourhood(sizes, nx, ny):
    """Per tile: its points plus those of the (up to) 8 tiles around it."""
    g = np.pad(np.asarray(sizes, np.int64).reshape(ny, nx), 1)
    return sum(g[1 + dy:1 + dy + ny, 1 + dx:1 + dx + nx] for dy in (-1, 0, 1) for dx in (-1, 0, 1)).ravel()


class Admission:
    """Which tiles may run now: at most `slots` at once, and only while their estimated memory together stays within
    `budget` (None: no limit). One tile may always run, so the work goes on even when a single tile is larger."""

    def __init__(self, budget, slots):
        self.budget, self.slots, self.used, self.running = budget, slots, 0, 0

    def fits(self, need):
        if self.running == 0:
            return True
        return self.running < self.slots and (self.budget is None or self.used + need <= self.budget)

    def start(self, need):
        self.used += need
        self.running += 1

    def finish(self, need):
        self.used -= need
        self.running -= 1


class NotEnoughDisk(Exception):
    pass


def run(inputs, out_dir, k=16, tile_points=1_500_000, progress=lambda p: None, workers=None, memory=None):
    """workers: tiles worked on at once at most (default: every core); memory: bytes they may use together (default:
    the free memory less RESERVE)."""
    os.makedirs(out_dir, exist_ok=True)
    counts, mins, maxs = [], [], []
    for f in inputs:
        with laspy.open(f) as r:
            counts.append(r.header.point_count)
            mins.append(r.header.mins)
            maxs.append(r.header.maxs)
    n_all = int(sum(counts))
    # Working files (about 23 B per point) and the LAZ output (about 11 B), with a margin left for everything else.
    need = 40 * n_all + MARGIN
    free = shutil.disk_usage(out_dir).free
    if free < need:
        raise NotEnoughDisk(f"not enough free disk space for normals (need {need / 1e9:.1f} GB, {free / 1e9:.1f} GB free)")
    lo = np.min(mins, axis=0)
    hi = np.max(maxs, axis=0)
    work = tempfile.mkdtemp(prefix="normals-", dir=out_dir)
    slots = max(1, int(workers if workers is not None else cpu_cores())) if CAN_FORK else 1
    budget = memory if memory is not None else memory_budget(available_memory())
    try:
        normals = _normals(inputs, work, n_all, lo, hi, k, tile_points, progress, slots, budget)
        # The output in pieces written side by side (PotreeConverter takes any number of files).
        writers = _processes(slots, budget, WRITE_MEMORY)
        pieces = _pieces(inputs, counts, out_dir, writers)
        # Several writers read and write LAZ on one thread each: lazrs's multi-core mode hangs in a forked process
        # once the parent has used it.
        _STATE.update(normals=normals)
        try:
            _map(writers, _write_piece, [p + (writers == 1,) for p in pieces])
        finally:
            _STATE.clear()
        progress(100)
        return [p[1] for p in pieces]
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _processes(slots, budget, each):
    """How many processes a step may use: the slots, as many as fit in the memory budget at `each` bytes."""
    if not CAN_FORK:
        return 1
    return max(1, slots if budget is None else min(slots, budget // each))


def _map(procs, fn, items):
    """fn over items on `procs` forked processes (they see _STATE as it is now), in order; here when one."""
    if procs <= 1 or len(items) <= 1:
        return [fn(i) for i in items]
    try:
        with ProcessPoolExecutor(max_workers=min(procs, len(items)), mp_context=mp.get_context("fork")) as pool:
            return list(pool.map(fn, items))
    except BrokenProcessPool:
        raise RuntimeError("a normals worker was stopped by the system (out of memory?); the scan is left as it is")


def _pieces(inputs, counts, out_dir, writers):
    """(source, output, first point, points, row in the normals file) per output piece: each input in pieces of
    about an equal share of all points (at least CHUNK), so `writers` processes have about the same work."""
    share = max(CHUNK, -(-int(sum(counts)) // max(1, writers)))
    pieces, row = [], 0
    for f, n in zip(inputs, counts):
        base = os.path.join(out_dir, os.path.splitext(os.path.basename(f))[0])
        parts = max(1, -(-int(n) // share))
        step = -(-int(n) // parts) if n else 0
        for i in range(parts):
            a = i * step
            pieces.append((f, f"{base}.laz" if parts == 1 else f"{base}-{i + 1}.laz", a, max(0, min(int(n), a + step) - a), row + a))
        row += int(n)
    return pieces


def _normals(inputs, work, n_all, lo, hi, k, tile_points, progress, slots, budget):
    mm = lambda name, dtype, shape: np.lib.format.open_memmap(os.path.join(work, name), "w+", dtype, shape)
    normals = mm("normals.npy", np.int8, (max(n_all, 1), 3))
    if n_all == 0:
        return normals
    # Coordinates relative to the scan's minimum: float32 keeps well under a millimetre over a few kilometres.
    xyz = mm("xyz.npy", np.float32, (n_all, 3))
    off = 0
    for f in inputs:
        with laspy.open(f) as r:
            for ch in r.chunk_iterator(CHUNK):
                n = len(ch)
                xyz[off:off + n, 0] = ch.x - lo[0]
                xyz[off:off + n, 1] = ch.y - lo[1]
                xyz[off:off + n, 2] = ch.z - lo[2]
                off += n
    w, d = max(hi[0] - lo[0], 1e-6), max(hi[1] - lo[1], 1e-6)
    if budget is None:
        slots = 1  # nothing to go by: one tile at a time
    tid = mm("tile.npy", np.int32, (n_all,))
    # Counting the points per tile and numbering them, chunk by chunk on every core (forked: they share xyz and tid).
    chunks = [(a, min(n_all, a + CHUNK)) for a in range(0, n_all, CHUNK)]
    procs = _processes(slots, budget, CHUNK_MEMORY)
    _STATE.update(xyz=xyz, tid=tid)
    try:
        count = lambda tile, nx, ny: sum(_map(procs, _count_chunk, [(a, b, tile, nx, ny) for a, b in chunks]))
        tile, nx, ny, margin, sizes = plan_tiles(xyz, n_all, w, d, tile_points, budget, slots, count)
        _map(procs, _number_chunk, [(a, b, tile, nx, ny) for a, b in chunks])
    finally:
        _STATE.clear()
    starts = np.concatenate([[0], np.cumsum(sizes)[:-1]])
    # Point indices grouped by tile (a counting sort, chunk by chunk; ascending within each tile).
    order = mm("order.npy", np.int32 if n_all < 2**31 else np.int64, (n_all,))
    pos = starts.copy()
    for a in range(0, n_all, CHUNK):
        b = min(n_all, a + CHUNK)
        t = np.asarray(tid[a:b], np.int64)
        s = np.argsort(t, kind="stable")
        ts = t[s]
        u, first, cnt = np.unique(ts, return_index=True, return_counts=True)
        dest = pos[ts] + (np.arange(len(ts)) - np.repeat(first, cnt))
        order[dest] = (np.arange(a, b))[s]
        pos[u] += cnt
    near = neighbourhood(sizes, nx, ny)
    need = {t: tile_memory(near[t], sizes[t]) for t in np.nonzero(sizes)[0].tolist()}
    # Largest first: the big ones are not left for the end, when the other cores would be idle.
    pending = sorted(need, key=need.get, reverse=True)
    slots = min(slots, len(pending)) if pending else 1
    # What the tile workers read (forked: they share these, the memory-mapped files included).
    _STATE.update(xyz=xyz, order=order, starts=starts, sizes=sizes, normals=normals, nx=nx, ny=ny, tile=tile,
                  margin=margin, k=k, threads=-1 if slots == 1 else 1)
    done = 0
    try:
        if slots == 1:
            for t in pending:
                done += _tile(t)
                progress(int(95 * done / n_all))
        else:
            gate = Admission(budget, slots)
            running = {}
            with ProcessPoolExecutor(max_workers=slots, mp_context=mp.get_context("fork")) as pool:
                while pending or running:
                    for t in list(pending):
                        if gate.running >= gate.slots:
                            break  # every slot busy: no need to look at the rest
                        if not gate.fits(need[t]):
                            continue
                        gate.start(need[t])
                        running[pool.submit(_tile, t)] = t
                        pending.remove(t)
                    finished, _ = wait(running, return_when=FIRST_COMPLETED)
                    for f in finished:
                        gate.finish(need[running.pop(f)])
                        done += f.result()
                        progress(int(95 * done / n_all))
    except BrokenProcessPool:
        raise RuntimeError("a normals worker was stopped by the system (out of memory?); the scan is left as it is")
    finally:
        _STATE.clear()
    return normals


def _tile_ids(xy, tile, nx, ny):
    """The tile number of each point (rows of x, y, ...)."""
    return (xy[:, 0] // tile).astype(np.int64).clip(0, nx - 1) + nx * (xy[:, 1] // tile).astype(np.int64).clip(0, ny - 1)


def _count_chunk(job):
    a, b, tile, nx, ny = job
    return np.bincount(_tile_ids(_STATE["xyz"][a:b], tile, nx, ny), minlength=nx * ny)


def _number_chunk(job):
    a, b, tile, nx, ny = job
    _STATE["tid"][a:b] = _tile_ids(_STATE["xyz"][a:b], tile, nx, ny)


def plan_tiles(xyz, n_all, w, d, tile_points, budget, slots, count=None):
    """Square tiles in plan of about tile_points points each on average, made smaller (down to the neighbour margin)
    while the densest tile's memory would not let every slot work: tile_memory of the largest neighbourhood at most
    budget / slots. count(tile, nx, ny): the points per tile (default: counted here, chunk by chunk). Returns tile side,
    nx, ny, margin and the points per tile."""
    spacing = math.sqrt(w * d / n_all)
    smallest = max(0.5, 10 * spacing)
    tile = max(math.sqrt(w * d * tile_points / n_all), 0.5)
    for step in range(SHRINK_STEPS + 1):
        nx, ny = int(w // tile) + 1, int(d // tile) + 1
        if count is not None:
            sizes = np.asarray(count(tile, nx, ny), np.int64)
        else:
            sizes = np.zeros(nx * ny, np.int64)
            for a in range(0, n_all, CHUNK):
                sizes += np.bincount(_tile_ids(xyz[a:min(n_all, a + CHUNK)], tile, nx, ny), minlength=nx * ny)
        if budget is None or step == SHRINK_STEPS or tile * SHRINK < smallest:
            break
        if tile_memory(neighbourhood(sizes, nx, ny).max(), sizes.max()) * slots <= budget:
            break
        tile *= SHRINK
    margin = min(tile, max(0.2, 10 * spacing))
    return tile, nx, ny, margin, sizes


_STATE = {}


def _tile(t):
    """Normals for the points of tile t (written into the shared normals file); returns how many points it has."""
    s = _STATE
    xyz, order, starts, sizes, normals = s["xyz"], s["order"], s["starts"], s["sizes"], s["normals"]
    nx, ny, tile, margin, k = s["nx"], s["ny"], s["tile"], s["margin"], s["k"]
    tx, ty = t % nx, t // nx
    own = np.asarray(order[starts[t]:starts[t] + sizes[t]], np.int64)
    around = [own]
    for jy in range(max(0, ty - 1), min(ny, ty + 2)):
        for jx in range(max(0, tx - 1), min(nx, tx + 2)):
            j = jy * nx + jx
            if j != t and sizes[j]:
                around.append(np.asarray(order[starts[j]:starts[j] + sizes[j]], np.int64))
    cand = np.sort(np.concatenate(around))
    pts = np.asarray(xyz[cand])
    x0, y0 = tx * tile - margin, ty * tile - margin
    keep = (pts[:, 0] >= x0) & (pts[:, 0] <= x0 + tile + 2 * margin) & (pts[:, 1] >= y0) & (pts[:, 1] <= y0 + tile + 2 * margin)
    pts = pts[keep]
    kk = min(k, len(pts))
    if kk >= 3:
        tree = cKDTree(pts)
        for a in range(0, len(own), BATCH):
            idx = own[a:a + BATCH]
            _, nb = tree.query(np.asarray(xyz[idx]), k=kk, workers=s["threads"])
            q = pts[nb].astype(np.float64)
            q -= q.mean(axis=1, keepdims=True)
            cov = np.einsum("bki,bkj->bij", q, q)
            ev, vec = np.linalg.eigh(cov)
            nrm = vec[:, :, 0]
            flat = ev[:, 1] <= 1e-12 * np.maximum(ev[:, 2], 1e-30)  # neighbours on a line: no plane
            out = np.round(nrm * 127).astype(np.int8)
            out[flat] = 0
            normals[idx] = out
    return len(own)


def _laz_backend(parallel=True):
    """laspy's LAZ compressor: lazrs on every core (parallel) or on one (when several pieces are written side by
    side) when it is installed (the output is the same LAZ), else the default."""
    available = laspy.LazBackend.detect_available()
    want = laspy.LazBackend.LazrsParallel if parallel else laspy.LazBackend.Lazrs
    return want if want in available else None


def _write_piece(piece):
    src, out, first, n, row, alone = piece
    _write(src, out, _STATE["normals"], row, first, n, alone)


def _write(src, out, normals, offset, first=0, count=None, alone=True):
    """Points first .. first + count of src (all by default) with their normals (rows from offset) to out. alone:
    the only writer, so LAZ is read and written on every core; else on one each."""
    with laspy.open(src, laz_backend=_laz_backend(parallel=alone)) as r:
        header = r.header
        have = set(header.point_format.extra_dimension_names)
        # A copy: adding the normals to the reader's own point format would change how the source is read.
        new = laspy.LasHeader(point_format=copy.deepcopy(header.point_format), version=header.version)
        new.scales, new.offsets = header.scales, header.offsets
        for v in header.vlrs:
            if not isinstance(v, laspy.vlrs.known.ExtraBytesVlr):
                new.vlrs.append(v)
        missing = [laspy.ExtraBytesParams(name=n, type=np.int8) for n in NAMES if n not in have]
        if missing:
            new.add_extra_dims(missing)
        dims = [d for d in header.point_format.dimension_names if d not in NAMES]
        left = header.point_count - first if count is None else count
        if first:
            r.seek(first)
        with laspy.open(out, mode="w", header=new, do_compress=True, laz_backend=_laz_backend(parallel=alone)) as w:
            pos = offset
            while left > 0:
                ch = r.read_points(min(CHUNK, left))
                n = len(ch)
                if n == 0:
                    break
                left -= n
                rec = laspy.ScaleAwarePointRecord.zeros(n, header=new)
                for d in dims:
                    rec[d] = ch[d]
                for i, name in enumerate(NAMES):
                    rec[name] = normals[pos:pos + n, i]
                w.write_points(rec)
                pos += n


def main():
    p = argparse.ArgumentParser(description="Per-point normals (NormalX/Y/Z extra bytes) for LAS/LAZ parts of one scan.")
    p.add_argument("--out", required=True)
    p.add_argument("inputs", nargs="+")
    a = p.parse_args()
    last = [-1]

    def say(pct):
        if pct != last[0]:
            last[0] = pct
            print(f"progress {pct}", flush=True)

    try:
        outs = run(a.inputs, a.out, progress=say)
    except NotEnoughDisk as e:
        print(str(e), file=sys.stderr, flush=True)
        return 3
    print(json.dumps(outs), flush=True)


if __name__ == "__main__":
    sys.exit(main())
