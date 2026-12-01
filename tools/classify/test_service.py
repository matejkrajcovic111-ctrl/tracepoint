"""Checks for service.py without PyTorch or a graphics card: python test_service.py

The front runs with --fake: its worker answers class 0 for every point (and exits on a tile of 13 points, to stand in
for a crash), so starting on demand, idling out and recovering can be tested anywhere.
"""
import json
import os
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Front:
    def __init__(self, *args, weights=None):
        self.dir = tempfile.mkdtemp()
        if weights is None:
            weights = os.path.join(self.dir, "ptv3_selftrained.pth")
            open(weights, "wb").close()
        self.port = free_port()
        self.proc = subprocess.Popen([sys.executable, "-u", os.path.join(HERE, "service.py"), "--port", str(self.port),
                                      "--weights", weights, "--fake", *args],
                                     stdout=open(os.path.join(self.dir, "front.log"), "wb"), stderr=subprocess.STDOUT)
        for _ in range(100):
            try:
                self.health()
                return
            except OSError:
                time.sleep(0.05)
        raise RuntimeError("front did not start")

    def url(self, path):
        return f"http://127.0.0.1:{self.port}{path}"

    def health(self):
        with urllib.request.urlopen(self.url("/health"), timeout=3) as r:
            return json.load(r)

    def segment(self, n, size=None):
        body = struct.pack("<I", n) + b"\0" * (12 * n) + b"\0" * (3 * n)
        if size is not None:
            body = body[:size]
        req = urllib.request.Request(self.url("/segment"), data=body, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.status, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def close(self):
        self.proc.terminate()
        self.proc.wait(10)


def worker_pids(front):
    """PIDs of worker processes whose parent is this front."""
    out = subprocess.run(["powershell", "-NoProfile", "-c",
                          f"(Get-CimInstance Win32_Process -Filter 'ParentProcessId={front.proc.pid}').ProcessId"]
                         if os.name == "nt" else ["pgrep", "-P", str(front.proc.pid)],
                         capture_output=True, text=True).stdout
    return [int(x) for x in out.split()]


def test_front_does_not_import_torch():
    import service  # noqa: F401
    assert "torch" not in sys.modules


def test_health_without_worker():
    f = Front()
    try:
        t = time.time()
        h = f.health()
        assert time.time() - t < 1
        assert h["ok"] is True, h
        assert h["worker"] == "stopped"
        assert len(h["model"]["classes"]) == 11
        assert "self-trained" in h["model"]["name"]
        assert worker_pids(f) == []
    finally:
        f.close()


def test_segment_starts_worker_and_answers():
    f = Front()
    try:
        status, data = f.segment(5)
        assert status == 200 and data == b"\0" * 5, (status, data)
        assert f.health()["worker"] == "running"
    finally:
        f.close()


def test_worker_exits_when_idle():
    f = Front("--idle", "1")
    try:
        assert f.segment(5)[0] == 200
        pids = worker_pids(f)
        assert len(pids) == 1
        time.sleep(3)
        assert f.health()["worker"] == "stopped"
        assert worker_pids(f) == []
    finally:
        f.close()


def test_request_at_idle_expiry():
    f = Front("--idle", "1")
    try:
        for pause in (0.9, 1.0, 1.1, 1.2):
            assert f.segment(7) == (200, b"\0" * 7)
            time.sleep(pause)
        assert f.segment(7) == (200, b"\0" * 7)
    finally:
        f.close()


def test_worker_crash_gives_500_then_recovers():
    f = Front()
    try:
        status, data = f.segment(13)  # the fake worker exits on 13 points
        assert status == 500, status
        assert "worker" in json.loads(data)["error"].lower()
        assert f.segment(5) == (200, b"\0" * 5)
    finally:
        f.close()


def test_hung_worker_times_out_then_recovers():
    f = Front("--tile-timeout", "2")
    try:
        t = time.time()
        status, data = f.segment(17)  # the fake worker hangs on 17 points
        assert status == 500, status
        assert time.time() - t < 15
        assert "did not answer" in json.loads(data)["error"]
        assert f.segment(5) == (200, b"\0" * 5)
    finally:
        f.close()


def test_native_output_does_not_corrupt_answers():
    f = Front()
    try:
        assert f.segment(19) == (200, b"\0" * 19)  # the fake worker writes junk straight to fd 1 first
        assert f.segment(5) == (200, b"\0" * 5)
    finally:
        f.close()


def test_missing_weights():
    f = Front(weights=os.path.join(tempfile.mkdtemp(), "nothere.pth"))
    try:
        h = f.health()
        assert h["ok"] is False and "nothere.pth" in h["modelError"], h
        status, _ = f.segment(5)
        assert status == 503
    finally:
        f.close()


def test_no_nvidia_smi():
    import service
    assert isinstance(service.gpu_info(("no-such-command-here",)), str)


def test_bad_body():
    f = Front()
    try:
        status, _ = f.segment(5, size=20)
        assert status == 400
        assert f.health()["worker"] == "stopped"
    finally:
        f.close()


def test_default_weights_fall_back_to_the_downloaded_model():
    import service
    d = tempfile.mkdtemp()
    assert service.default_weights(d) == os.path.join(d, "models", "ptv3_mls_threesource.pth")
    os.makedirs(os.path.join(d, "models"))
    open(os.path.join(d, "models", "ptv3_selftrained.pth"), "wb").close()
    assert service.default_weights(d) == os.path.join(d, "models", "ptv3_selftrained.pth")


if __name__ == "__main__":
    failed = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            try:
                fn()
                print("ok", name, flush=True)
            except Exception as e:
                failed += 1
                print("FAIL", name, repr(e), flush=True)
    sys.exit(1 if failed else 0)
