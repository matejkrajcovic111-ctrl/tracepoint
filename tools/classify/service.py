"""tracepoint classification service: runs on a computer with an NVIDIA graphics card (PyTorch with CUDA) and gives
the tracepoint server a class for every point. Started by hand next to the server; the server reaches it at
TP_CLASSIFY_URL (default http://127.0.0.1:3500, e.g. through an SSH tunnel from this computer to the server).

    python service.py [--port 3500] [--weights models/ptv3_mls_threesource.pth] [--idle 120] [--check]

GET /health: the graphics card and the model, with its class names. POST /segment: uint32 n, n x (float32 x, y, z)
in metres, n x (uint8 r, g, b); answers n bytes, the class of every point (an index into the model's class names).

This process (the front) never loads PyTorch, so it holds no graphics memory and little RAM. The first tile starts a
worker (this file with --worker, the same Python) that loads the model; the worker exits --idle seconds after its
last tile, which frees everything it used. Front and worker talk through the worker's stdin/stdout: each message is
a uint32 length and its payload; a request is the /segment body as it came, an answer is a status byte (0 = the
classes follow, 1 = an error text follows).
"""
import argparse
import collections
import json
import os
import struct
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from classes import CLASSES

VERSION = 4
GPU_QUERY = ("nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits")
FAKE_CRASH_POINTS = 13  # --fake only: a tile of this many points makes the worker exit, standing in for a crash
FAKE_HANG_POINTS = 17  # ... hang (a stuck graphics driver)
FAKE_JUNK_POINTS = 19  # ... write to fd 1 first, as a native library might


class WorkerError(Exception):
    pass


def gpu_info(cmd=GPU_QUERY):
    """{name, memoryMB} of the first NVIDIA graphics card, or the reason there is none (a str)."""
    try:
        out = subprocess.run(list(cmd), capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError) as e:
        return f"No NVIDIA graphics card found (nvidia-smi: {e})"
    if out.returncode != 0 or not out.stdout.strip():
        return f"No NVIDIA graphics card found (nvidia-smi: {(out.stderr or out.stdout).strip()[:200]})"
    name, mem = [x.strip() for x in out.stdout.strip().splitlines()[0].rsplit(",", 1)]
    return {"name": name, "memoryMB": int(float(mem))}


def model_name(weights):
    which = "self-trained on your scans" if "selftrained" in os.path.basename(weights) else "street scans, 3 datasets"
    return f"Point Transformer V3 ({which})"


def read_msg(stream):
    head = stream.read(4)
    if len(head) < 4:
        return None
    n = struct.unpack("<I", head)[0]
    data = stream.read(n)
    if len(data) < n:
        return None
    return data


def write_msg(stream, data):
    stream.write(struct.pack("<I", len(data)) + data)
    stream.flush()


class Worker:
    """The model process: started on the first request, stopped after `idle` seconds without one."""

    def __init__(self, cmd, idle, tile_timeout=600):
        self.cmd, self.idle, self.tile_timeout = cmd, idle, tile_timeout
        self.proc = None
        self.last = 0.0
        self.err = collections.deque(maxlen=20)
        self.lock = threading.Lock()  # one tile at a time; the idle stop takes it too, so they never overlap
        threading.Thread(target=self._idle_loop, daemon=True).start()

    def running(self):
        return self.proc is not None and self.proc.poll() is None

    def _start(self):
        print("starting the model worker", flush=True)
        self.err.clear()
        self.proc = subprocess.Popen(self.cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        threading.Thread(target=self._copy_err, args=(self.proc,), daemon=True).start()

    def _copy_err(self, proc):
        for line in proc.stderr:
            text = line.decode(errors="replace").rstrip()
            self.err.append(text)
            print(f"  worker: {text}", flush=True)

    def _exchange(self, proc, body, got):
        try:
            write_msg(proc.stdin, body)
            got.append(read_msg(proc.stdout))
        except (OSError, ValueError):  # a closed or broken pipe: the worker is gone
            got.append(None)

    def segment(self, body):
        n = int.from_bytes(body[:4], "little")
        with self.lock:
            if not self.running():
                self._start()
            got = []
            t = threading.Thread(target=self._exchange, args=(self.proc, body, got), daemon=True)
            t.start()
            t.join(self.tile_timeout)
            self.last = time.time()
            if t.is_alive():  # stuck (a hung driver): kill it, which also ends the reader
                self._reap(kill=True)
                t.join(5)
                raise WorkerError(f"The model worker did not answer within {self.tile_timeout:.0f} s; it was stopped "
                                  "and the next tile starts a new one")
            answer = got[0] if got else None
            if answer is None:  # the worker died: say why, the next request starts a new one
                self._reap(kill=True)
                time.sleep(0.2)  # let the error reader catch the last lines
                tail = " | ".join(list(self.err)[-5:]) or "no error output"
                raise WorkerError(f"The model worker stopped unexpectedly: {tail}")
            if answer[:1] == b"\1":
                raise WorkerError(answer[1:].decode(errors="replace"))
            if answer[:1] != b"\0" or len(answer) - 1 != n:  # the stream is out of step: start over
                self._reap(kill=True)
                raise WorkerError(f"The model worker sent a malformed answer ({len(answer)} bytes for {n} points); "
                                  "it was stopped and the next tile starts a new one")
            return answer[1:]

    def _reap(self, kill=False):
        proc, self.proc = self.proc, None
        if proc is None:
            return
        if kill:
            proc.kill()
        else:
            try:
                proc.stdin.close()
            except OSError:
                pass
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        for pipe in (proc.stdin, proc.stdout):
            try:
                pipe.close()
            except OSError:
                pass

    def stop(self):
        with self.lock:
            if self.proc is not None:
                print("model worker idle: stopping it (graphics memory freed)", flush=True)
                self._reap()

    def _idle_loop(self):
        while True:
            time.sleep(min(1.0, self.idle / 4))
            if self.proc is not None and time.time() - self.last >= self.idle:
                with self.lock:
                    if self.proc is not None and time.time() - self.last >= self.idle:
                        print("model worker idle: stopping it (graphics memory freed)", flush=True)
                        self._reap()


class Front:
    def __init__(self, weights, idle, fake=False, tile_timeout=600):
        self.weights, self.fake = weights, fake
        self.gpu = {"name": "fake", "memoryMB": 0} if fake else gpu_info()
        cmd = [sys.executable, "-u", os.path.abspath(__file__), "--worker", "--weights", weights]
        self.worker = Worker(cmd + (["--fake"] if fake else []), idle, tile_timeout)

    def model_error(self):
        if not os.path.exists(self.weights):
            return f"Model weights not found: {os.path.abspath(self.weights)}"
        return None

    def health(self):
        info = {"ok": True, "version": VERSION, "gpu": None, "model": None,
                "worker": "running" if self.worker.running() else "stopped"}
        if isinstance(self.gpu, str):
            info["ok"], info["error"] = False, self.gpu
        else:
            info["gpu"] = self.gpu
        err = self.model_error()
        if err:
            info["ok"], info["modelError"] = False, err
            info.setdefault("error", err)
        else:
            info["model"] = {"name": model_name(self.weights), "classes": CLASSES}
        return info


def make_handler(front):
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path != "/health":
                return self.send_json(404, {"error": "Not found"})
            self.send_json(200, front.health())

        def do_POST(self):
            if self.path != "/segment":
                return self.send_json(404, {"error": "Not found"})
            size = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(size)
            n = int.from_bytes(body[:4], "little") if size >= 4 else 0
            if size < 4 or size != 4 + 15 * n:
                return self.send_json(400, {"error": f"Expected {4 + 15 * n} bytes for {n} points, got {size}"})
            err = front.model_error()
            if err:
                return self.send_json(503, {"error": err})
            t = time.time()
            try:
                data = front.worker.segment(body)
            except WorkerError as e:
                print(f"segment failed for {n} points: {e}", flush=True)
                return self.send_json(500, {"error": str(e)})
            print(f"segmented {n} points in {time.time() - t:.1f} s", flush=True)
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def send_json(self, code, body):
            data = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, fmt, *args):  # one short line per request
            print(f"{self.address_string()} {fmt % args}", flush=True)

    return Handler


def worker_main(weights, fake):
    """Answer tiles from stdin until it closes (the front stopped us, or the front itself is gone)."""
    # The answers get a private copy of fd 1, and fd 1 itself is pointed at stderr: whatever a library prints, even
    # from native code, goes to the log and never into the answer stream.
    sys.stdout.flush()
    out = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    inp = sys.stdin.buffer
    if fake:
        segment = lambda xyz_rgb, n: bytes(n)  # noqa: E731
    else:
        import numpy as np
        t = time.time()
        from ptv3seg import Segmenter
        seg = Segmenter(weights)
        print(f"model loaded in {time.time() - t:.1f} s", flush=True)

        def segment(body, n):
            xyz = np.frombuffer(body, np.float32, 3 * n, 4).reshape(n, 3)
            rgb = np.frombuffer(body, np.uint8, 3 * n, 4 + 12 * n).reshape(n, 3)
            return seg.segment(xyz, rgb).astype(np.uint8).tobytes()
    while True:
        body = read_msg(inp)
        if body is None:
            return
        n = int.from_bytes(body[:4], "little")
        if fake and n == FAKE_CRASH_POINTS:
            print("fake worker: crashing as asked", flush=True)
            os._exit(3)
        if fake and n == FAKE_HANG_POINTS:
            time.sleep(3600)
        if fake and n == FAKE_JUNK_POINTS:
            os.write(1, b"native library chatter on fd 1\n")
        t = time.time()
        try:
            data = b"\0" + segment(body, n)
        except Exception as e:  # say what went wrong instead of dying silently
            data = b"\1" + f"{type(e).__name__}: {e}".encode()
        if not fake:
            print(f"segmented {n} points in {time.time() - t:.1f} s", flush=True)
        write_msg(out, data)


def default_weights(folder):
    """The model fine-tuned on your own scans when selftrain.py has made one, else the downloaded street model."""
    own = os.path.join(folder, "models", "ptv3_selftrained.pth")
    return own if os.path.exists(own) else os.path.join(folder, "models", "ptv3_mls_threesource.pth")


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    sys.path.insert(0, here)
    ap = argparse.ArgumentParser(description="tracepoint classification service")
    ap.add_argument("--port", type=int, default=3500)
    ap.add_argument("--weights", default=default_weights(os.getcwd()),
                    help="model file (default: models/ptv3_selftrained.pth if it exists, else models/ptv3_mls_threesource.pth)")
    ap.add_argument("--idle", type=float, default=120, help="seconds without work before the model is unloaded")
    ap.add_argument("--tile-timeout", type=float, default=600, help="seconds a tile may take before the worker is killed")
    ap.add_argument("--check", action="store_true", help="print what the service can do and exit")
    ap.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    ap.add_argument("--fake", action="store_true", help=argparse.SUPPRESS)  # tests: no model, class 0 everywhere
    a = ap.parse_args()
    if a.worker:
        return worker_main(a.weights, a.fake)
    if a.idle <= 0 or a.tile_timeout <= 0:
        ap.error("--idle and --tile-timeout must be more than 0 seconds")
    front = Front(a.weights, a.idle, a.fake, a.tile_timeout)
    h = front.health()
    print(json.dumps(h, indent=2), flush=True)
    if a.check:
        sys.exit(0 if h["ok"] else 1)
    # Only this computer: the server reaches it through the SSH tunnel, nobody else on the network.
    srv = ThreadingHTTPServer(("127.0.0.1", a.port), make_handler(front))
    print(f"tracepoint classification service on http://127.0.0.1:{a.port}; the model loads on the first tile and "
          f"unloads after {a.idle:.0f} s without work (Ctrl+C to stop)", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        front.worker.stop()


if __name__ == "__main__":
    main()
