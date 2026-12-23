"""Shared pre-packaging check: refuse to ship local user paths, email addresses or key-like values.

Used by package_model.py and package_project.py. Patterns are generic on purpose (no names hardcoded).
Every file is scanned as bytes decoded with latin-1, so binary files (.db, .joblib) are covered too.
"""
from __future__ import annotations

import re
from pathlib import Path

PATTERNS = {
    "user home path": re.compile(r"[A-Za-z]:[\\/]{1,2}Users[\\/]{1,2}[A-Za-z0-9._ -]+[\\/]|/(?:home|Users)/[a-z0-9._-]+/"),
    "OneDrive path": re.compile(r"OneDrive(?: - [^\\/]+)?[\\/]"),
    "email address": re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.(?:com|org|net|in|edu|io|co|ai|dev|gov)\b"),
    "key-like value": re.compile(r"(?i)\b(?:api[_-]?key|map[_-]?key|secret|token|password)\b\s*[=:]\s*['\"]?"
                                 r"[A-Za-z0-9_\-]{16,}"),
}
# Public contact addresses that are allowed (dataset citations, package metadata). Keep this list short.
ALLOWED = {"noreply@github.com"}


def scan_bytes(label: str, data: bytes) -> list[str]:
    text = data.decode("latin-1")
    hits = []
    for kind, pat in PATTERNS.items():
        for m in pat.finditer(text):
            if m.group(0) in ALLOWED:
                continue
            hits.append(f"{label}: {kind}")
            break
    return hits


def scan_files(files: list[Path], root: Path) -> list[str]:
    hits = []
    for p in files:
        hits += scan_bytes(p.relative_to(root).as_posix(), p.read_bytes())
    return hits
