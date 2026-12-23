"""Download and verify the registered datasets.

    .venv\\Scripts\\python.exe -m ai_engine.datasets.fetch                      # all sources (about 600 MB)
    .venv\\Scripts\\python.exe -m ai_engine.datasets.fetch kruger_elephants     # one source
    .venv\\Scripts\\python.exe -m ai_engine.datasets.fetch --verify             # check existing files only

Every file is checked against the size and SHA-256 recorded in datasets/sources.py (and movebank_extra.py).
Files that already verify are skipped, so an interrupted run can simply be started again.
"""
from __future__ import annotations

import argparse
import http.client
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from ..models.anomaly import sha256_file
from .sources import SOURCES

UA = "pyrasense-ai-engine/2"
PIECE = 4 << 20                    # bytes per range request
WORKERS = 4
SMALL = 16 << 20                   # below this, one plain request


def _get(url: str, rng: tuple[int, int] | None = None, total: int | None = None) -> bytes:
    headers = {"User-Agent": UA}
    if rng:
        headers["Range"] = f"bytes={rng[0]}-{rng[1]}"
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=120) as r:
        if rng and (r.status != 206 or r.headers.get("Content-Range") != f"bytes {rng[0]}-{rng[1]}/{total}"):
            raise OSError(f"server answered {r.status} {r.headers.get('Content-Range')!r} to bytes={rng[0]}-{rng[1]}")
        data = r.read()            # raises IncompleteRead if the transfer is cut short
    if rng and len(data) != rng[1] - rng[0] + 1:
        raise OSError(f"bytes {rng[0]}-{rng[1]}: received {len(data):,}")
    return data


def _get_retry(url: str, rng: tuple[int, int] | None, total: int | None, tries: int = 8) -> bytes:
    last: Exception | None = None
    for i in range(tries):
        try:
            return _get(url, rng, total)
        except (OSError, http.client.HTTPException) as exc:
            last = exc
            time.sleep(min(30, 2 ** i))
    raise OSError(f"{'bytes %d-%d' % rng if rng else 'download'} failed {tries} times: {last}")


def _supports_ranges(url: str, total: int) -> bool:
    try:
        return len(_get(url, (0, 0), total)) == 1
    except (OSError, http.client.HTTPException):
        return False


def _download(url: str, p: Path, expected: int, sha256: str | None = None) -> None:
    """Fetch url into p. Large files come in 4 MB range requests, each checked for its exact length. The Movebank
    server sometimes cuts long transfers short, and a cut-short response can end in bytes that are not part of the
    file; so if the whole-file SHA-256 still fails, every piece is fetched again and a piece whose copies differ is
    settled by a third copy (two of three)."""
    tmp = p.with_name(p.name + ".part")
    if expected < SMALL or not _supports_ranges(url, expected):
        tmp.write_bytes(_get_retry(url, None, None))
        tmp.replace(p)
        return
    pieces = [(a, min(a + PIECE, expected) - 1) for a in range(0, expected, PIECE)]
    with open(tmp, "wb") as f:
        f.truncate(expected)

    def put(rng, data):
        with open(tmp, "r+b") as f:
            f.seek(rng[0])
            f.write(data)

    def have(rng):
        with open(tmp, "rb") as f:
            f.seek(rng[0])
            return f.read(rng[1] - rng[0] + 1)

    with ThreadPoolExecutor(WORKERS) as ex:
        for rng, data in zip(pieces, ex.map(lambda r: _get_retry(url, r, expected), pieces)):
            put(rng, data)
    if sha256 and sha256_file(tmp) != sha256:
        print("  checksum failed: fetching every piece again to find the damaged one(s)")

        def settle(rng):
            mine, again = have(rng), _get_retry(url, rng, expected)
            if again == mine:
                return rng, None
            third = _get_retry(url, rng, expected)
            return rng, third if third == again else None

        with ThreadPoolExecutor(WORKERS) as ex:
            for rng, fixed in ex.map(settle, pieces):
                if fixed is not None:
                    put(rng, fixed)
    tmp.replace(p)


def fetch(key: str, verify_only: bool = False) -> bool:
    src = SOURCES[key]
    src["dir"].mkdir(parents=True, exist_ok=True)
    ok = True
    for f in src["files"]:
        p = src["dir"] / f["name"]
        good = p.exists() and p.stat().st_size == f["bytes"] and sha256_file(p) == f["sha256"]
        attempt = 0
        while not good and not verify_only and attempt < 3:
            attempt += 1
            try:
                _download(f["url"], p, f["bytes"], f["sha256"])
            except OSError as exc:
                print(f"  attempt {attempt} failed for {f['name']}: {exc}")
                time.sleep(5)
                continue
            good = p.stat().st_size == f["bytes"] and sha256_file(p) == f["sha256"]
            if not good:
                print(f"  attempt {attempt}: {f['name']} failed its size/SHA-256 check; downloading again")
                p.unlink()
        if not p.exists():
            print(f"  MISSING  {p}")
            ok = False
            continue
        ok &= good
        print(f"  {'OK      ' if good else 'MISMATCH'} {f['name']} ({p.stat().st_size:,} B)")
    return ok


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("sources", nargs="*", default=list(SOURCES), help=f"any of {list(SOURCES)}")
    ap.add_argument("--verify", action="store_true", help="only verify files already downloaded")
    a = ap.parse_args()
    results = []
    for key in a.sources:
        print(f"{key}: {SOURCES[key]['title']} [{SOURCES[key]['licence']}]")
        results.append(fetch(key, a.verify))
    sys.exit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
