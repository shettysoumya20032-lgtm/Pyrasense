"""S.6 — incremental arrival-time fire spread (the F.3 model, advanced tick by tick).

Wind-shift support (`reweather`): when the weather changes abruptly at time T, cells
that have already ignited (arrival <= T) are never touched, so burned area cannot be
restored. Every pending, not-yet-reached arrival is dropped and recomputed from the
ignited cells: the part of each edge already covered is kept and the remainder is covered
at the new rate. "Already covered" uses the rate the edge was really scheduled with: the
weather of the tick in which its cell spread (recorded by `advance`), then the weather of
each earlier shift. A fire line slows an edge only if it was built when the fire left the
cell, exactly as in `SpreadGrid.relax`. So with unchanged weather this gives exactly the
same arrival times as not calling it, also mid-run with lines and hourly weather (tested).

Fire lines are kept per unit (`lines`) so a line can be cut at a time T (unit failure or
reassignment): the part built by T stays, the unbuilt part is removed.
"""
from __future__ import annotations

import copy
import heapq

import numpy as np

from ..spread import INF, LINE_SLOWDOWN, MIN_ROS, N, SpreadGrid, line_cells

UNBURNED, BURNING, BURNED, LINE = 0, 1, 2, 3


class FireModel:
    def __init__(self, grid: SpreadGrid, land_cover: list[str], burn_min: dict):
        self.grid = grid
        self.arrival = [INF] * N
        self.line_at = [INF] * N
        self.heap: list[tuple[float, int]] = []
        self.burn = np.array([burn_min.get(lc, 0) for lc in land_cover], dtype=float)
        self.lines: list[dict] = []          # [{"unit_id", "cells": [(cell, t_built)], "cut_at": float | None}]
        # Rate history for exact re-timing (None in forecast copies, which never reweather):
        self.wx_table: list[tuple[list[float], float]] = []   # distinct (wind factors, moisture) used
        self.spread_wx: list[int] | None = [-1] * N          # per cell: wx_table index it spread with
        self.shifts: list[tuple[float, int]] = []            # (T, wx_table index) of each reweather

    def ignite(self, cell: int, at_min: float) -> bool:
        if not self.grid.burnable(cell) or at_min >= self.arrival[cell]:
            return False
        self.arrival[cell] = float(at_min)
        heapq.heappush(self.heap, (float(at_min), cell))
        return True

    def _wx_index(self, fac: tuple[list[float], float]) -> int:
        if not self.wx_table or self.wx_table[-1] != fac:
            self.wx_table.append(fac)
        return len(self.wx_table) - 1

    def advance(self, t_end: float, weather: dict) -> None:
        """Pop every arrival earlier than t_end, relaxing with the exact F.3 rate formula."""
        wf, m = self.grid.factors(weather["wind_speed_m_s"], weather["wind_from_deg"],
                                  weather["relative_humidity_pct"], weather["soil_moisture_0_7cm_m3_m3"])
        spread_wx = self.spread_wx
        idx = self._wx_index((wf, m)) if spread_wx is not None else -1
        heap, arrival = self.heap, self.arrival
        while heap and heap[0][0] < t_end:
            t, u = heapq.heappop(heap)
            if t > arrival[u]:
                continue
            if spread_wx is not None:
                spread_wx[u] = idx
            self.grid.relax(u, t, arrival, self.line_at, heap, wf, m)

    def reweather(self, T: float, old: dict, new: dict) -> int:
        """Recompute every pending arrival after an abrupt weather change at T. Returns cells re-timed.

        `old` is only used for ignited cells that have not spread yet (normally none: every cell
        ignited before T has been popped by `advance`, and a cell ignited exactly at T has covered
        nothing)."""
        f_old = self.grid.factors(old["wind_speed_m_s"], old["wind_from_deg"], old["relative_humidity_pct"],
                                  old["soil_moisture_0_7cm_m3_m3"])
        f_new = self.grid.factors(new["wind_speed_m_s"], new["wind_from_deg"], new["relative_humidity_pct"],
                                  new["soil_moisture_0_7cm_m3_m3"])
        table, spread_wx = self.wx_table, self.spread_wx
        arrival, line_at = self.arrival, self.line_at
        pending = [v for v in range(N) if T < arrival[v] < INF]
        for v in pending:
            arrival[v] = INF
        heap: list[tuple[float, int]] = []
        for u in range(N):
            tu = arrival[u]
            if tu > T:
                continue
            # The rate segments this cell's edges have run through: its own tick's weather from tu,
            # then each earlier shift's weather from that shift on.
            first = table[spread_wx[u]] if spread_wx is not None and spread_wx[u] >= 0 else f_old
            segs = [(tu, first)] + [(t_s, table[i]) for t_s, i in self.shifts if tu < t_s <= T]
            for v, dist, d, const in self.grid.edges[u]:
                if arrival[v] <= T:
                    continue
                slow = LINE_SLOWDOWN if tu >= line_at[v] else 1.0     # the line rule of SpreadGrid.relax
                covered = 0.0
                for j, (t_s, (wf, m)) in enumerate(segs):
                    t_e = segs[j + 1][0] if j + 1 < len(segs) else T
                    covered += (t_e - t_s) * max(const * wf[d] * m * slow, MIN_ROS)
                ros_new = max(const * f_new[0][d] * f_new[1] * slow, MIN_ROS)
                nt = T + max(0.0, dist - covered) / ros_new
                if nt < arrival[v]:
                    arrival[v] = nt
                    heap.append((nt, v))
        heapq.heapify(heap)
        self.heap = heap
        if spread_wx is not None:
            self.shifts.append((float(T), self._wx_index(f_new)))
        return len(pending)

    # ------------------------------------------------------------------ fire lines
    def add_line(self, target: tuple[int, int], axis_deg: float, half_len: int, build_min_per_cell: float,
                 arrival_min: float, unit_id: str | None = None) -> list[int]:
        cells = [(cell, arrival_min + along * build_min_per_cell)
                 for cell, along in line_cells(target, axis_deg, half_len)]
        for cell, t in cells:
            self.line_at[cell] = min(self.line_at[cell], t)
        self.lines.append({"unit_id": unit_id, "cells": cells, "cut_at": None})
        return [c for c, _ in cells]

    def cut_line(self, unit_id: str, T: float) -> tuple[int, int]:
        """Stop building the unit's open line at T. Returns (cells kept, cells dropped)."""
        kept = dropped = 0
        for ln in self.lines:
            if ln["unit_id"] == unit_id and ln["cut_at"] is None:
                ln["cut_at"] = float(T)
                kept += sum(1 for _, t in ln["cells"] if t <= T)
                dropped += sum(1 for _, t in ln["cells"] if t > T)
        if dropped:
            self._rebuild_lines()
        return kept, dropped

    def line_at_if_cut(self, unit_ids: set[str], T: float) -> list[float]:
        """The line layout if the open lines of `unit_ids` stopped being built at T (used by forecasts)."""
        line_at = [INF] * N
        for ln in self.lines:
            cut = ln["cut_at"]
            if cut is None and ln["unit_id"] in unit_ids:
                cut = T
            for cell, t in ln["cells"]:
                if (cut is None or t <= cut) and t < line_at[cell]:
                    line_at[cell] = t
        return line_at

    def _rebuild_lines(self) -> None:
        self.line_at = self.line_at_if_cut(set(), 0.0)

    # ------------------------------------------------------------------ queries
    def arrival_np(self) -> np.ndarray:
        return np.array(self.arrival, dtype=float)

    def state_at(self, T: float, arr: np.ndarray | None = None) -> np.ndarray:
        arr = self.arrival_np() if arr is None else arr
        st = np.zeros(N, dtype=np.int8)
        reached = arr <= T
        st[reached & (T < arr + self.burn)] = BURNING
        st[reached & (T >= arr + self.burn)] = BURNED
        st[~reached & (np.array(self.line_at) <= T)] = LINE
        return st

    def burning_cells(self, T: float, arr: np.ndarray | None = None) -> np.ndarray:
        arr = self.arrival_np() if arr is None else arr
        return np.flatnonzero((arr <= T) & (T < arr + self.burn))

    def copy_for_forecast(self) -> "FireModel":
        f = copy.copy(self)
        f.arrival = list(self.arrival)
        f.heap = list(self.heap)
        f.line_at = list(self.line_at)
        f.lines = []                          # forecasts never cut lines; keep them cheap to copy
        f.spread_wx = None                    # forecasts never reweather: no rate history to keep
        f.wx_table, f.shifts = [], []         # never share the run's history lists
        return f

    def forecast(self, t_now: float, horizon_min: float, weather: dict,
                 extra_lines: list[dict] | None = None, line_at: list[float] | None = None) -> list[float]:
        """Copy the fire and advance it with constant weather to t_now + horizon.

        extra_lines: planned lines [{target, axis_deg, half_len, build_min_per_cell, arrival_min}].
        line_at: a replacement line layout (e.g. from line_at_if_cut) instead of the current one.
        """
        f = self.copy_for_forecast()
        if line_at is not None:
            f.line_at = list(line_at)
        for d in extra_lines or ():
            for cell, along in line_cells(tuple(d["target"]), d["axis_deg"], d["half_len"]):
                f.line_at[cell] = min(f.line_at[cell], d["arrival_min"] + along * d["build_min_per_cell"])
        f.advance(t_now + horizon_min, weather)
        end = t_now + horizon_min
        return [a if a <= end else INF for a in f.arrival]

    def final_arrival(self, t_end: float) -> list[float | None]:
        return [a if a < t_end else None for a in self.arrival]
