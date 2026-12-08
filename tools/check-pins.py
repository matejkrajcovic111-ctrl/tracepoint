"""Which of install.sh's pinned downloads have newer releases (.github/workflows/deps-check.yml, weekly).

  python3 tools/check-pins.py [install.sh]   -> a Markdown table of what is behind (nothing when all is current)

Node.js: the newest release of the same major version (and whether a newer one fixes security issues). uv: its newest
release. Python: the newest of the same minor version that uv downloads (uv's own list). laspy, lazrs, scipy: PyPI.
The AI classification's packages are left out: they belong to its model and CUDA builds and move with them.
Dependabot (.github/dependabot.yml) watches the npm packages and the GitHub Actions.
"""
import json
import re
import sys
import urllib.request

PINS = {"NODE_VERSION": "Node.js", "UV_VERSION": "uv", "PY_VERSION": "Python", "SCIPY_VERSION": "scipy"}


def read_pins(text):
    """{name: version} from install.sh's NAME=value lines; ValueError when one is missing."""
    found = dict(re.findall(r"^([A-Z_]+)=([^\s#]+)", text, re.M))
    out = {}
    for var, name in PINS.items():
        if var not in found:
            raise ValueError(f"install.sh has no {var}")
        out[name] = found[var].lstrip("v")
    if "LAZ_PY_VERSION" not in found:
        raise ValueError("install.sh has no LAZ_PY_VERSION")
    out["laspy"], out["lazrs"] = found["LAZ_PY_VERSION"].split("+")
    return out


def parse(v):
    return tuple(int(x) for x in re.findall(r"\d+", v))


def newer(a, b):
    """Whether version a is newer than b."""
    return parse(a) > parse(b)


def node_newest(index, pinned):
    """(newest version of the pinned major, whether a release newer than the pin is a security release)."""
    major = parse(pinned)[0]
    same = [r for r in index if parse(r["version"])[0] == major]
    newest = max((r["version"].lstrip("v") for r in same), key=parse)
    security = any(r.get("security") and newer(r["version"], pinned) for r in same)
    return newest, security


def python_newest(meta, pinned):
    """The newest final CPython of the pinned minor version that uv downloads for x86_64 Linux (glibc)."""
    minor = parse(pinned)[:2]
    found = []
    for key in meta:
        m = re.fullmatch(r"cpython-(\d+)\.(\d+)\.(\d+)-linux-x86_64-gnu", key)
        if m and (int(m[1]), int(m[2])) == minor:
            found.append(f"{m[1]}.{m[2]}.{m[3]}")
    return max(found, key=parse) if found else pinned


def report(rows):
    """Markdown table of the rows (name, pinned, newest, note) whose newest is newer; '' when none."""
    behind = [r for r in rows if newer(r[2], r[1])]
    if not behind:
        return ""
    lines = ["| Pin in install.sh | Pinned | Newest | |", "|---|---|---|---|"]
    lines += [f"| {n} | {p} | {v} | {note} |" for n, p, v, note in behind]
    return "\n".join(lines) + "\n"


def fetch_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": "tracepoint-deps-check"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def main(path="install.sh"):
    with open(path, encoding="utf-8") as f:
        pinned = read_pins(f.read())
    rows = []
    node, security = node_newest(fetch_json("https://nodejs.org/dist/index.json"), pinned["Node.js"])
    rows.append(("Node.js", pinned["Node.js"], node, "security release" if security else ""))
    uv = fetch_json("https://api.github.com/repos/astral-sh/uv/releases/latest")["tag_name"]
    rows.append(("uv", pinned["uv"], uv, ""))
    # uv's list of the Pythons it downloads, wherever it is in uv's repository (it has moved before).
    tree = fetch_json("https://api.github.com/repos/astral-sh/uv/git/trees/main?recursive=1")["tree"]
    where = next(t["path"] for t in tree if t["path"].endswith("/download-metadata.json") and "python" in t["path"])
    meta = fetch_json(f"https://raw.githubusercontent.com/astral-sh/uv/main/{where}")
    rows.append(("Python", pinned["Python"], python_newest(meta, pinned["Python"]), "may need a newer uv"))
    for pkg in ("laspy", "lazrs", "scipy"):
        rows.append((pkg, pinned[pkg], fetch_json(f"https://pypi.org/pypi/{pkg}/json")["info"]["version"], ""))
    sys.stdout.write(report(rows))


if __name__ == "__main__":
    main(*sys.argv[1:])
