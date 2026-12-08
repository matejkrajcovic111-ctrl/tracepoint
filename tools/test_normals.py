# Tests for tools/normals.py (python -m unittest tools/test_normals.py, with numpy, scipy and laspy).
import math
import os
import sys
import tempfile
import unittest

import laspy
import numpy as np

sys.path.insert(0, os.path.dirname(__file__))
import normals  # noqa: E402


def write_las(path, xyz, rgb=30000):
    h = laspy.LasHeader(point_format=7, version="1.4")
    h.scales = [0.001] * 3
    h.offsets = [float(np.floor(xyz[:, 0].min())), float(np.floor(xyz[:, 1].min())), float(np.floor(xyz[:, 2].min()))]
    las = laspy.LasData(h)
    las.x, las.y, las.z = xyz[:, 0], xyz[:, 1], xyz[:, 2]
    las.red = las.green = las.blue = np.full(len(xyz), rgb, np.uint16)
    las.classification = np.full(len(xyz), 6, np.uint8)
    las.write(path)


def read_normals(path):
    las = laspy.read(path)
    n = np.stack([las.NormalX, las.NormalY, las.NormalZ], axis=1).astype(np.float64)
    return las, n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)


class NormalsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.rng = np.random.default_rng(7)

    def test_flat_ground_points_up_and_fields_are_kept(self):
        # National-grid sized coordinates, like real scans.
        xy = self.rng.uniform(0, 30, (20000, 2)) + [-487300.0, -1212548.0]
        xyz = np.column_stack([xy, np.full(len(xy), 266.0) + self.rng.normal(0, 0.002, len(xy))])
        src = os.path.join(self.tmp, "a.las")
        write_las(src, xyz)
        outs = normals.run([src], os.path.join(self.tmp, "out"), tile_points=4000)
        las, n = read_normals(outs[0])
        self.assertEqual(len(las.points), len(xyz))
        self.assertGreater(np.median(np.abs(n[:, 2])), 0.99)
        self.assertTrue(np.all(las.classification == 6), "other fields kept")
        self.assertTrue(np.allclose(las.x, xyz[:, 0], atol=0.002))
        self.assertEqual(str(las.NormalX.dtype), "int8")

    def test_wall_normals_are_horizontal_across_parts_and_tiles(self):
        # A wall in the plane x = 5, split over two files: neighbours are found across the split and tile borders.
        yz = self.rng.uniform(0, 20, (16000, 2))
        xyz = np.column_stack([np.full(len(yz), 5.0) + self.rng.normal(0, 0.002, len(yz)), yz])
        a, b = os.path.join(self.tmp, "p1.las"), os.path.join(self.tmp, "p2.las")
        write_las(a, xyz[:8000])
        write_las(b, xyz[8000:])
        outs = normals.run([a, b], os.path.join(self.tmp, "out"), tile_points=3000)
        self.assertEqual(len(outs), 2)
        for o in outs:
            _, n = read_normals(o)
            self.assertGreater(np.median(np.abs(n[:, 0])), 0.99, "facing along x")

    def test_sphere_normals_point_along_the_radius(self):
        v = self.rng.normal(size=(30000, 3))
        v /= np.linalg.norm(v, axis=1, keepdims=True)
        src = os.path.join(self.tmp, "s.las")
        write_las(src, v * 10.0 + [100.0, 200.0, 50.0])
        las, n = read_normals(normals.run([src], os.path.join(self.tmp, "out"))[0])
        r = np.stack([las.x - 100.0, las.y - 200.0, las.z - 50.0], axis=1)
        r /= np.linalg.norm(r, axis=1, keepdims=True)
        self.assertGreater(np.median(np.abs(np.sum(n * r, axis=1))), 0.97)

    def test_isolated_points_get_no_normal(self):
        xyz = np.array([[0.0, 0.0, 0.0], [50.0, 0.0, 0.0]])
        src = os.path.join(self.tmp, "two.las")
        write_las(src, xyz)
        las = laspy.read(normals.run([src], os.path.join(self.tmp, "out"))[0])
        self.assertTrue(np.all(las.NormalX == 0) and np.all(las.NormalY == 0) and np.all(las.NormalZ == 0))


    def test_too_little_disk_stops_before_writing(self):
        src = os.path.join(self.tmp, "d.las")
        write_las(src, self.rng.uniform(0, 10, (100, 3)))
        old = normals.MARGIN
        normals.MARGIN = 10**18
        try:
            with self.assertRaises(normals.NotEnoughDisk):
                normals.run([src], os.path.join(self.tmp, "out"))
        finally:
            normals.MARGIN = old
        self.assertEqual(os.listdir(os.path.join(self.tmp, "out")), [])

    @unittest.skipUnless(normals.CAN_FORK, "parallel workers need fork (Linux)")
    def test_parallel_workers_give_the_same_normals_as_one(self):
        # A wavy surface over many small tiles, so the workers share the tiles between them.
        xy = self.rng.uniform(0, 40, (60000, 2))
        xyz = np.column_stack([xy, np.sin(xy[:, 0] / 3) + 0.2 * np.cos(xy[:, 1] / 2)])
        src = os.path.join(self.tmp, "w.las")
        write_las(src, xyz)
        plenty = 1 << 40  # no tile is made smaller: both runs use the same tiles
        one = laspy.read(normals.run([src], os.path.join(self.tmp, "one"), tile_points=2000, workers=1, memory=plenty)[0])
        many = laspy.read(normals.run([src], os.path.join(self.tmp, "many"), tile_points=2000, workers=4, memory=plenty)[0])
        for name in normals.NAMES:
            np.testing.assert_array_equal(np.asarray(one[name]), np.asarray(many[name]))

    @unittest.skipUnless(normals.CAN_FORK, "parallel workers need fork (Linux)")
    def test_output_in_pieces_written_side_by_side_holds_the_same_points_and_normals(self):
        xy = self.rng.uniform(0, 40, (30000, 2))
        a, b = os.path.join(self.tmp, "a.las"), os.path.join(self.tmp, "b.laz")
        write_las(a, np.column_stack([xy[:20000], np.sin(xy[:20000, 0] / 3)]))
        write_las(b, np.column_stack([xy[20000:], np.sin(xy[20000:, 0] / 3)]))  # a LAZ input is split as well
        plenty = 1 << 40
        whole = [laspy.read(f) for f in normals.run([a, b], os.path.join(self.tmp, "one"), tile_points=2000, workers=1, memory=plenty)]
        chunk = normals.CHUNK
        normals.CHUNK = 3000  # small chunks: counting, numbering and writing in many pieces
        try:
            outs = normals.run([a, b], os.path.join(self.tmp, "many"), tile_points=2000, workers=4, memory=plenty)
        finally:
            normals.CHUNK = chunk
        self.assertEqual(len(whole), 2)
        self.assertGreater(len(outs), 2, outs)
        pieces = [laspy.read(f) for f in outs]
        self.assertEqual(sum(len(p) for p in pieces), 30000)
        for dim in ("X", "Y", "Z", "classification", "red") + normals.NAMES:
            np.testing.assert_array_equal(np.concatenate([np.asarray(p[dim]) for p in pieces]),
                                          np.concatenate([np.asarray(w[dim]) for w in whole]), dim)

    @unittest.skipUnless(normals.CAN_FORK, "parallel workers need fork (Linux)")
    def test_too_little_memory_still_finishes_one_tile_at_a_time(self):
        xy = self.rng.uniform(0, 20, (20000, 2))
        src = os.path.join(self.tmp, "m.las")
        write_las(src, np.column_stack([xy, 0.1 * xy[:, 0]]))
        one = laspy.read(normals.run([src], os.path.join(self.tmp, "one"), tile_points=2000, workers=1, memory=1)[0])
        many = laspy.read(normals.run([src], os.path.join(self.tmp, "many"), tile_points=2000, workers=4, memory=1)[0])
        for name in normals.NAMES:
            np.testing.assert_array_equal(np.asarray(one[name]), np.asarray(many[name]))
        self.assertGreater(np.median(np.abs(np.asarray(many.NormalZ))), 100, "a plane: the normals were made")

    def test_admission_keeps_the_running_tiles_within_the_memory(self):
        gate = normals.Admission(budget=10, slots=3)
        self.assertTrue(gate.fits(25), "one tile may always run, even a larger one")
        gate.start(25)
        self.assertFalse(gate.fits(1), "nothing else while it is over the budget")
        gate.finish(25)
        for need in (4, 4):
            self.assertTrue(gate.fits(need))
            gate.start(need)
        self.assertFalse(gate.fits(3), "4 + 4 + 3 > 10")
        self.assertTrue(gate.fits(2))
        gate.start(2)
        self.assertFalse(gate.fits(0), "all 3 slots taken")
        unlimited = normals.Admission(budget=None, slots=2)
        unlimited.start(10**12)
        self.assertTrue(unlimited.fits(10**12))

    def test_dense_scans_get_smaller_tiles_so_every_core_fits(self):
        # Like a real scan: a dense strip along the scanner's path in a sparse surrounding.
        sparse = self.rng.uniform(0, 200, (20000, 2))
        strip = np.column_stack([self.rng.uniform(0, 200, 200000), self.rng.uniform(99, 101, 200000)])
        xy = np.vstack([sparse, strip])
        xyz = np.column_stack([xy, np.zeros(len(xy))]).astype(np.float32)
        n = len(xyz)
        slots = 4
        big = normals.plan_tiles(xyz, n, 200.0, 200.0, 50000, None, slots)
        cand = normals.neighbourhood(big[4], big[1], big[2]).max()
        budget = slots * normals.tile_memory(cand // 4, big[4].max())  # too little for the first tiles
        tile, nx, ny, margin, sizes = normals.plan_tiles(xyz, n, 200.0, 200.0, 50000, budget, slots)
        self.assertLess(tile, big[0])
        self.assertEqual(int(sizes.sum()), n)
        fits = normals.tile_memory(normals.neighbourhood(sizes, nx, ny).max(), sizes.max()) * slots <= budget
        self.assertTrue(fits or tile * normals.SHRINK < max(0.5, 10 * math.sqrt(200 * 200 / n)))

    def test_neighbourhood_counts_the_tile_and_the_eight_around_it(self):
        sizes = np.arange(1, 13)  # 4 x 3 tiles
        near = normals.neighbourhood(sizes, 4, 3)
        g = sizes.reshape(3, 4)
        self.assertEqual(near[5], g[0:3, 0:3].sum())  # tile (1, 1): all nine
        self.assertEqual(near[0], g[0:2, 0:2].sum())  # corner: four


class LimitsTest(unittest.TestCase):
    """A container's or service's limits (cgroups) count, not the whole host; the same cases as server/test/parallel.test.js."""
    GB = 2 ** 30
    MEMINFO = f"MemTotal: 67108864 kB\nMemAvailable: {60 * 1024 * 1024} kB\n"

    def on(self, files):
        read = files.get
        return normals.cgroup_limits(read), normals.available_memory(read)

    def test_no_limits(self):
        self.assertEqual(self.on({"/proc/meminfo": self.MEMINFO}), ((math.inf, math.inf), 60 * self.GB))

    def test_v2_the_tightest_level_of_the_cgroup_and_its_parents(self):
        (cpus, _), avail = self.on({
            "/proc/meminfo": self.MEMINFO,
            "/proc/self/cgroup": "0::/system.slice/tracepoint.service\n",
            "/sys/fs/cgroup/system.slice/tracepoint.service/memory.max": "max\n",
            "/sys/fs/cgroup/system.slice/tracepoint.service/cpu.max": "400000 100000\n",
            "/sys/fs/cgroup/system.slice/memory.max": f"{8 * self.GB}\n",
            "/sys/fs/cgroup/system.slice/memory.current": f"{3 * self.GB}\n",
            "/sys/fs/cgroup/system.slice/cpu.max": "max 100000\n",
        })
        self.assertEqual((cpus, avail), (4, 5 * self.GB))

    def test_v1_memory_and_cpu_controllers(self):
        (cpus, _), avail = self.on({
            "/proc/meminfo": self.MEMINFO,
            "/proc/self/cgroup": "12:memory:/docker/abc\n5:cpu,cpuacct:/docker/abc\n1:name=systemd:/docker/abc\n",
            "/sys/fs/cgroup/memory/docker/abc/memory.limit_in_bytes": f"{6 * self.GB}\n",
            "/sys/fs/cgroup/memory/docker/abc/memory.usage_in_bytes": f"{2 * self.GB}\n",
            "/sys/fs/cgroup/memory/memory.limit_in_bytes": "9223372036854771712\n",
            "/sys/fs/cgroup/cpu,cpuacct/docker/abc/cpu.cfs_quota_us": "800000\n",
            "/sys/fs/cgroup/cpu,cpuacct/docker/abc/cpu.cfs_period_us": "100000\n",
            "/sys/fs/cgroup/cpu,cpuacct/cpu.cfs_quota_us": "-1\n",
        })
        self.assertEqual((cpus, avail), (8, 4 * self.GB))

    def test_cores_within_the_limit_never_below_one(self):
        files = {"/proc/self/cgroup": "0::/\n", "/sys/fs/cgroup/cpu.max": "50000 100000\n"}
        self.assertEqual(normals.cpu_cores(files.get), 1)


if __name__ == "__main__":
    unittest.main()
