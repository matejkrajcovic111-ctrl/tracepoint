"""LAS -> LAZ for the tracepoint point cloud export: python las2laz.py in.las out.laz

Uses laspy with lazrs (an open-source LAZ implementation, on all cores). Prints "PROGRESS done total" lines.
"""
import sys

import laspy


def main(src, dst):
    with laspy.open(src) as r:
        total = r.header.point_count
        with laspy.open(dst, mode="w", header=r.header, do_compress=True,
                        laz_backend=laspy.LazBackend.LazrsParallel) as w:
            done = 0
            for chunk in r.chunk_iterator(2_000_000):
                w.write_points(chunk)
                done += len(chunk)
                print(f"PROGRESS {done} {total}", flush=True)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
