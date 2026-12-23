"""Separate fire areas: which cells are actively burning, how they group into fires, and which
fire every cell is nearest to. Shared by the first dispatch (response.py) and the replanner
(replan.py), so neither plans around a fire nobody has reported (in this simulation the run
knows every fire; the planners must only use what has been reported).
"""
from __future__ import annotations

import math

from ..spread import INF, N

LINK_DIRS = [(dr, dc) for dr in range(-2, 3) for dc in range(-2, 3) if dr or dc]
N8 = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]


def active_cells(run, T: float) -> list[int]:
    """Burning cells plus ignited cells that still border a pending (not yet reached) cell."""
    arr, edges = run.fire.arrival, run.grid.edges
    burn = run.fire.burn
    out = []
    for u in range(N):
        a = arr[u]
        if a > T:
            continue
        if T < a + burn[u] or any(T < arr[v] < INF for v, *_ in edges[u]):
            out.append(u)
    return out


def components(cells: list[int]) -> list[list[int]]:
    """Group cells that are within 2 cells of each other (one fire with a gap is still one fire)."""
    member = set(cells)
    seen: dict[int, int] = {}
    comps: list[list[int]] = []
    for s in sorted(cells):
        if s in seen:
            continue
        idx = len(comps)
        seen[s] = idx
        stack, members = [s], [s]
        while stack:
            u = stack.pop()
            r, c = divmod(u, 64)
            for dr, dc in LINK_DIRS:
                rr, cc = r + dr, c + dc
                if 0 <= rr < 64 and 0 <= cc < 64:
                    v = rr * 64 + cc
                    if v in member and v not in seen:
                        seen[v] = idx
                        stack.append(v)
                        members.append(v)
        comps.append(sorted(members))
    return comps


def attribute(comps: list[list[int]]) -> list[int]:
    """Label every grid cell with the index of the nearest component (multi-source BFS)."""
    label = [-1] * N
    frontier = []
    for i, comp in enumerate(comps):
        for cell in comp:
            label[cell] = i
            frontier.append(cell)
    while frontier:
        nxt = []
        for u in frontier:
            r, c = divmod(u, 64)
            for dr, dc in N8:
                rr, cc = r + dr, c + dc
                if 0 <= rr < 64 and 0 <= cc < 64:
                    v = rr * 64 + cc
                    if label[v] == -1:
                        label[v] = label[u]
                        nxt.append(v)
        frontier = nxt
    return label


def own_fire_mask(run, T: float, target: tuple[int, int]) -> list[bool] | None:
    """Cells a dispatch for `target` may plan around: those nearest the burning area closest to the
    target (the fire the alert came from). None when nothing is burning (then nothing is masked)."""
    comps = components(active_cells(run, T))
    if not comps:
        return None
    tr, tc = target
    best = min(range(len(comps)),
               key=lambda i: (min(math.hypot(x // 64 - tr, x % 64 - tc) for x in comps[i]), i))
    return [lab == best for lab in attribute(comps)]


def masked(f: list[float], mask: list[bool] | None) -> list[float]:
    """Arrival times outside `mask` become INF (never reached, as far as the planner knows)."""
    if mask is None:
        return f
    return [a if m else INF for a, m in zip(f, mask)]
