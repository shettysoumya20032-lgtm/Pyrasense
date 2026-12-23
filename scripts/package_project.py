"""Pack the whole project into exports/pyrasense_project.zip, ready to unzip and run.

    .venv\\Scripts\\python.exe scripts\\package_project.py

Read-only on the project. Contents = every file .gitignore keeps (what the first commit would hold), under a
top-level pyrasense/ folder, plus two database files git ignores but a runnable copy needs:
    backend/pyrasense.db        the clean demo database (from exports/pyrasense_demo.db), so the backend starts
                                without the loader/seed/warm-up steps
    exports/pyrasense_demo.db   the same file, where exports/README.md describes it
Left out (as .gitignore says): .venv, caches, .env files, data/raw downloads (public, re-downloadable), the
live dev database and its backups, exports/*.zip, editor settings. A generated ZIP_CONTENTS.txt lists all this.
Refuses to pack if the demo database is stale (row counts differ from backend/pyrasense.db: run
scripts/export_db.py first) or if any file fails scripts/privacy_check.py. Every member is verified
byte-for-byte after writing.
"""
from __future__ import annotations

import fnmatch
import hashlib
import os
import sqlite3
import zipfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from privacy_check import scan_bytes

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "exports" / "pyrasense_project.zip"
TOP = "pyrasense"
DEMO_DB = ROOT / "exports" / "pyrasense_demo.db"
LIVE_DB = ROOT / "backend" / "pyrasense.db"
FORCE = {"backend/pyrasense.db": DEMO_DB, "exports/pyrasense_demo.db": DEMO_DB}   # zip path -> source file


def load_rules() -> list[tuple[bool, bool, bool, str]]:
    """(negated, dir_only, anchored, pattern) per .gitignore line, in order."""
    rules = []
    for raw in (ROOT / ".gitignore").read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        neg = line.startswith("!")
        line = line[1:] if neg else line
        dir_only = line.endswith("/")
        line = line.rstrip("/")
        anchored = "/" in line
        rules.append((neg, dir_only, anchored, line.lstrip("/")))
    return rules


def ignored(rel: str, is_dir: bool, rules) -> bool:
    """Last matching rule wins, like git. Patterns with a slash match the path from the root; others match the name."""
    name = rel.rsplit("/", 1)[-1]
    result = False
    for neg, dir_only, anchored, pat in rules:
        if dir_only and not is_dir:
            continue
        if fnmatch.fnmatchcase(rel if anchored else name, pat):
            result = not neg
    return result


def collect(rules) -> tuple[list[str], Counter, Counter]:
    keep, skipped_bytes, skipped_files = [], Counter(), Counter()
    for dirpath, dirnames, filenames in os.walk(ROOT):
        base = Path(dirpath).relative_to(ROOT).as_posix()
        base = "" if base == "." else base
        for d in list(dirnames):
            rel = f"{base}/{d}" if base else d
            if ignored(rel, True, rules):          # git never looks inside an ignored folder
                dirnames.remove(d)
                size = sum(f.stat().st_size for f in (ROOT / rel).rglob("*") if f.is_file())
                skipped_bytes[rel + "/"] += size
                skipped_files[rel + "/"] += sum(1 for f in (ROOT / rel).rglob("*") if f.is_file())
        for f in filenames:
            rel = f"{base}/{f}" if base else f
            if ignored(rel, False, rules) or rel == DEST.relative_to(ROOT).as_posix():
                skipped_bytes[rel] += (ROOT / rel).stat().st_size
                skipped_files[rel] += 1
            else:
                keep.append(rel)
    return sorted(keep), skipped_bytes, skipped_files


def counts(path: Path) -> dict[str, int]:
    con = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True)
    out = {t: con.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0]
           for (t,) in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    ok = con.execute("PRAGMA integrity_check").fetchone()[0]
    con.close()
    if ok != "ok":
        raise SystemExit(f"{path.name} failed integrity_check")
    return out


def check_demo_db() -> None:
    if not DEMO_DB.exists():
        raise SystemExit("exports/pyrasense_demo.db is missing: run scripts/export_db.py first")
    if LIVE_DB.exists() and counts(DEMO_DB) != counts(LIVE_DB):
        raise SystemExit("exports/pyrasense_demo.db is older than backend/pyrasense.db (row counts differ): "
                         "run scripts/export_db.py first")


def skipped_summary(skipped_bytes: Counter, skipped_files: Counter) -> list[tuple[str, int, int]]:
    """Merge cache folders and SQLite side files into one line each; drop files the zip adds back unchanged."""
    b, f = Counter(), Counter()
    for k, v in skipped_bytes.items():
        if k in FORCE and FORCE[k] == ROOT / k:
            continue                                   # e.g. exports/pyrasense_demo.db: ignored by git, but packed
        if "__pycache__" in k or ".pytest_cache" in k:
            label = "Python caches (__pycache__, .pytest_cache)"
        elif k.endswith(("-shm", "-wal", "-journal")):
            label = "SQLite temporary files (*-shm, *-wal)"
        elif k == "backend/pyrasense.db":
            label = "backend/pyrasense.db (live dev DB; the zip has the clean demo copy instead)"
        elif k.endswith(".zip"):
            label = "exports/*.zip (zips are never packed inside each other)"
        else:
            label = k
        b[label] += v
        f[label] += skipped_files[k]
    return [(k, v, f[k]) for k, v in b.most_common()]


def contents_txt(n_files: int, summary: list[tuple[str, int, int]]) -> str:
    lines = [
        "PyraSense: whole project",
        "=" * 24,
        f"Packed {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC by scripts/package_project.py: {n_files} files.",
        "Everything .gitignore keeps, plus a ready-to-use demo database (backend/pyrasense.db, a clean copy of the",
        "dev database: demo snapshot, no simulation runs, no local paths). Start with README.md.",
        "",
        "Quick start (Windows, PowerShell, inside this pyrasense folder):",
        "  py -3.12 -m venv .venv",
        "  .venv\\Scripts\\python.exe -m pip install -r backend\\requirements.txt",
        "  cd backend",
        "  ..\\.venv\\Scripts\\python.exe -m uvicorn app.main:app --port 8000",
        "Then open http://localhost:8000/docs. The database is already built, so README.md's loader/seed/warm-up",
        "steps are only needed to rebuild it.",
        "",
        "Tests:  cd backend; ..\\.venv\\Scripts\\python.exe -m pytest -q        (from the repo root:",
        "        .venv\\Scripts\\python.exe -m pytest ai_engine\\tests -q)",
        "ML model: ai_engine/README.md. Database reference: docs/DATABASE.md.",
        "",
        "Not included (on purpose):",
        "  .venv/ (machine-specific; recreate with the commands above)",
        "  data/raw/ (public downloads used to rebuild the data pack and retrain the model; fetch again with",
        "    scripts/prepare_public_data.py and python -m ai_engine.datasets.fetch)",
        "  .env files (secrets never ship; copy backend/.env.example if you need one)",
        "  the live dev database and its backups, caches, exports/*.zip, editor settings",
        "",
        "Excluded here, by size:",
        *[f"  {k:<75} {v / 1e6:8.2f} MB  {n:6,} files" for k, v, n in summary],
        "",
    ]
    return "\n".join(lines)


def main() -> None:
    check_demo_db()
    rules = load_rules()
    keep, skipped_bytes, skipped_files = collect(rules)
    members = {rel: ROOT / rel for rel in keep}
    for rel, src in FORCE.items():
        members[rel] = src
    hits = []
    for rel, src in members.items():
        hits += scan_bytes(rel, src.read_bytes())
    if hits:
        raise SystemExit("refusing to pack, privacy check failed:\n  " + "\n  ".join(hits))
    summary = skipped_summary(skipped_bytes, skipped_files)
    text = contents_txt(len(members) + 1, summary)
    DEST.parent.mkdir(exist_ok=True)
    tmp = DEST.with_name(DEST.name + ".tmp")
    with zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        z.writestr(f"{TOP}/ZIP_CONTENTS.txt", text)
        for rel, src in sorted(members.items()):
            z.write(src, arcname=f"{TOP}/{rel}")
    bad = None
    with zipfile.ZipFile(tmp) as z:
        bad = z.testzip()
        for rel, src in members.items():
            if hashlib.sha256(z.read(f"{TOP}/{rel}")).digest() != hashlib.sha256(src.read_bytes()).digest():
                bad = rel
        unpacked = sum(i.file_size for i in z.infolist())
        tops = Counter()
        for i in z.infolist():
            tops[i.filename.split("/")[1] if i.filename.count("/") > 1 else "(root files)"] += i.file_size
    if bad:
        tmp.unlink()
        raise SystemExit(f"zip member {bad} failed verification")
    tmp.replace(DEST)
    print(f"zip {DEST} ({DEST.stat().st_size:,} B compressed, {unpacked:,} B unpacked, {len(members) + 1} files)")
    print("  included, by folder:")
    for k, v in tops.most_common():
        print(f"    {k:<20} {v / 1e6:7.2f} MB")
    print("  excluded:")
    for k, v, n in summary:
        print(f"    {k:<75} {v / 1e6:8.2f} MB  {n:6,} files")
    print("  every member verified byte-for-byte; privacy check passed; demo DB current and intact")


if __name__ == "__main__":
    main()
