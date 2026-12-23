"""Geometry helpers in grid units (1 unit = one 100 m cell; cell (r, c) has centre (r + .5, c + .5))."""
from __future__ import annotations

import math


def point_in_polygon(r: float, c: float, poly: list[list[float]]) -> bool:
    """Even-odd ray casting on a [row, col] polygon (S.4.4)."""
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        ri, ci = poly[i]
        rj, cj = poly[j]
        if (ci > c) != (cj > c):
            r_cross = ri + (c - ci) * (rj - ri) / (cj - ci)
            if r < r_cross:
                inside = not inside
        j = i
    return inside


def cell_in_polygon(row: int, col: int, poly) -> bool:
    return point_in_polygon(row + .5, col + .5, poly)


def segment_point_dist(p0: tuple[float, float], p1: tuple[float, float], q: tuple[float, float]) -> float:
    (ar, ac), (br, bc), (qr, qc) = p0, p1, q
    dr, dc = br - ar, bc - ac
    L2 = dr * dr + dc * dc
    t = 0.0 if L2 == 0 else max(0.0, min(1.0, ((qr - ar) * dr + (qc - ac) * dc) / L2))
    return math.hypot(ar + t * dr - qr, ac + t * dc - qc)


def bearing(dr: float, dc: float) -> float:
    """Compass bearing (deg) of a (row, col) displacement: row grows south, col grows east."""
    return (math.degrees(math.atan2(dc, -dr)) + 360) % 360


def angle_diff(a: float, b: float) -> float:
    return abs((a - b + 180) % 360 - 180)


def circular_mean(degrees: list[float]) -> tuple[float | None, float]:
    """(mean direction in [0, 360), mean resultant length R)."""
    if not degrees:
        return None, 0.0
    s = sum(math.sin(math.radians(d)) for d in degrees) / len(degrees)
    c = sum(math.cos(math.radians(d)) for d in degrees) / len(degrees)
    R = math.hypot(s, c)
    return (math.degrees(math.atan2(s, c)) + 360) % 360, R


def reflect(x: float, lo: float = 0.0, hi: float = 64.0) -> float:
    """Reflect a coordinate back into [lo, hi)."""
    span = hi - lo
    eps = 1e-9
    for _ in range(4):
        if x < lo:
            x = lo + (lo - x)
        elif x >= hi:
            x = hi - (x - hi) - eps
        else:
            return x
    return min(max(x, lo), hi - eps) if span > 0 else lo
