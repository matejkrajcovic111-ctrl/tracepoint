# Tests for tools/normals.py (python -m unittest tools/test_normals.py, with numpy, scipy and laspy).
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
        one = laspy.read(normals.run([src], os.path.join(self.tmp, "one"), tile_points=2000, workers=1)[0])
        many = laspy.read(normals.run([src], os.path.join(self.tmp, "many"), tile_points=2000, workers=4)[0])
        for name in normals.NAMES:
            np.testing.assert_array_equal(np.asarray(one[name]), np.asarray(many[name]))

    def test_workers_follow_the_cores_and_the_free_memory(self):
        gb = 1 << 30
        # Plenty of memory: every core.
        self.assertEqual(normals.pick_workers(cores=8, mem_available=64 * gb), 8)
        self.assertEqual(normals.pick_workers(cores=32, mem_available=256 * gb), 32)
        # Memory short: fewer workers, so the server keeps its reserve.
        few = normals.pick_workers(cores=32, mem_available=4 * gb)
        self.assertGreaterEqual(few, 1)
        self.assertLessEqual(normals.RESERVE + few * normals.PER_WORKER, 4 * gb)
        # Never less than one, even when memory is unknown or very low.
        self.assertEqual(normals.pick_workers(cores=8, mem_available=0), 1)
        self.assertEqual(normals.pick_workers(cores=8, mem_available=None), 1)


if __name__ == "__main__":
    unittest.main()
