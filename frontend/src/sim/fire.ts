// Incremental arrival-time fire spread (Part S.6).
// Same rate formula as the Scenario Lab (utils/spread.ts crossMinutes), but it
// advances in 10-minute steps so weather can change and fire lines can be added
// while the fire burns. Lines are only ever added for later times than anything
// already settled, so the result matches a one-shot run with the same lines.
import type { TerrainCell } from '../types';
import { GRID } from '../config';
import { BASE_ROS, MinHeap, N, STEPS, crossMinutes, type Dispatch, type FireWeather } from '../utils/spread';
import { PARAMS } from './params';

export const FIRE_UNBURNED = 0, FIRE_BURNING = 1, FIRE_BURNED = 2, FIRE_LINE = 3;

type LineSpec = Pick<Dispatch, 'axis_deg' | 'half_len' | 'target' | 'arrival_min' | 'build_min_per_cell'>;

/** Cells of a fire line and the minute each is built (same geometry as utils/spread paintLine). */
export function lineCells(d: LineSpec): [number, number][] {
  const a = (d.axis_deg * Math.PI) / 180;
  const ur = -Math.cos(a), uc = Math.sin(a);
  const reach = d.half_len + 2;
  const out: [number, number][] = [];
  for (let r = d.target[0] - reach; r <= d.target[0] + reach; r++)
    for (let c = d.target[1] - reach; c <= d.target[1] + reach; c++) {
      if (r < 0 || c < 0 || r >= GRID.rows || c >= GRID.cols) continue;
      const dr = r - d.target[0], dc = c - d.target[1];
      const along = dr * ur + dc * uc;
      const across = Math.abs(dr * uc - dc * ur);
      if (Math.abs(along) > d.half_len || across > 1.0) continue;
      out.push([r * GRID.cols + c, d.arrival_min + Math.abs(along) * d.build_min_per_cell]);
    }
  return out;
}

/** A fire line owned by one unit. `cutAt` set = the unit stopped building it then; what was built stays. */
export interface FireLine { unitId: string | null; cells: [number, number][]; cutAt: number | null; }

export class Fire {
  arrival: Float64Array;
  lineAt: Float64Array;
  heap: MinHeap;
  /** Cells sealed off by a completed containment line: fire can never enter them. */
  blocked: Uint8Array;
  /** When each sealed cell was sealed (it then counts as line). */
  sealAt: Float64Array;
  /** Every line, per unit, so a line can be cut when its unit fails or is reassigned. */
  lines: FireLine[];
  // Rate history, so `reweather` knows the rate every in-flight edge really ran at:
  /** the weathers the fire has spread with (one entry per change), */
  wxTable: FireWeather[];
  /** per cell, the wxTable index of the weather it spread with (-1: has not spread yet), */
  spreadWx: Int32Array;
  /** and every earlier reweather: [minute, wxTable index of its new weather]. */
  shifts: [number, number][];
  readonly terrain: TerrainCell[];
  readonly burnMin: Float64Array;

  constructor(terrain: TerrainCell[], src?: Fire) {
    this.terrain = terrain;
    if (src) {
      this.arrival = src.arrival.slice();
      this.lineAt = src.lineAt.slice();
      this.heap = src.heap.clone();
      this.blocked = src.blocked.slice();
      this.sealAt = src.sealAt.slice();
      this.burnMin = src.burnMin;
      this.lines = []; // copies are forecasts: they never cut lines
      this.wxTable = src.wxTable.slice();
      this.spreadWx = src.spreadWx.slice();
      this.shifts = src.shifts.map(([t, i]) => [t, i]);
    } else {
      this.arrival = new Float64Array(N).fill(Infinity);
      this.lineAt = new Float64Array(N).fill(Infinity);
      this.heap = new MinHeap();
      this.blocked = new Uint8Array(N);
      this.sealAt = new Float64Array(N).fill(Infinity);
      this.burnMin = Float64Array.from(terrain, (c) => PARAMS.fire.burn_min[c.land_cover]);
      this.lines = [];
      this.wxTable = [];
      this.spreadWx = new Int32Array(N).fill(-1);
      this.shifts = [];
    }
  }

  /** wxTable index for w (a weather equal to the last one is not stored again). */
  private wxIndex(w: FireWeather): number {
    const last = this.wxTable[this.wxTable.length - 1];
    if (!last || last.wind_speed_m_s !== w.wind_speed_m_s || last.wind_from_deg !== w.wind_from_deg || last.rh_pct !== w.rh_pct)
      this.wxTable.push({ wind_speed_m_s: w.wind_speed_m_s, wind_from_deg: w.wind_from_deg, rh_pct: w.rh_pct });
    return this.wxTable.length - 1;
  }

  /** A copy for forecasting (same fire, lines as they stand; it cannot cut lines). */
  clone(): Fire { return new Fire(this.terrain, this); }

  canBurn(k: number) { return BASE_ROS[this.terrain[k].land_cover] > 0 && !this.blocked[k]; }

  /** Starts a fire at cell k at time t. Returns false if the cell cannot burn. */
  ignite(k: number, t: number): boolean {
    if (!this.canBurn(k)) return false;
    if (t < this.arrival[k]) {
      this.arrival[k] = t;
      this.heap.push(t, k);
    }
    return true;
  }

  /** Settles every arrival time earlier than tEnd, using one weather for the step. */
  advance(tEnd: number, w: FireWeather) {
    const { arrival, lineAt, heap, terrain, blocked, spreadWx } = this;
    let wi = -1;
    while (heap.size && heap.peekKey() < tEnd) {
      const [t, u] = heap.pop();
      if (t > arrival[u] || blocked[u]) continue;
      if (wi < 0) wi = this.wxIndex(w);
      spreadWx[u] = wi; // every edge out of u is timed with this weather
      const ur = Math.floor(u / GRID.cols), uc = u % GRID.cols;
      for (const [dr, dc] of STEPS) {
        const vr = ur + dr, vc = uc + dc;
        if (vr < 0 || vc < 0 || vr >= GRID.rows || vc >= GRID.cols) continue;
        const v = vr * GRID.cols + vc;
        if (blocked[v]) continue;
        const step = crossMinutes(terrain, u, v, dr, dc, w, t >= lineAt[v]);
        if (step === Infinity) continue;
        const nt = t + step;
        if (nt < arrival[v]) {
          arrival[v] = nt;
          heap.push(nt, v);
        }
      }
    }
  }

  /** Registers a unit's line: each cell counts as line from the minute it is built. */
  addLine(d: LineSpec, unitId: string | null = null) {
    const cells = lineCells(d);
    for (const [k, t] of cells) if (t < this.lineAt[k]) this.lineAt[k] = t;
    this.lines.push({ unitId, cells, cutAt: null });
  }

  /** The unit stops building its open line at T: the part built by T stays, the rest goes. */
  cutLine(unitId: string, T: number): { kept: number; dropped: number } {
    let kept = 0, dropped = 0;
    for (const ln of this.lines) {
      if (ln.unitId !== unitId || ln.cutAt !== null) continue;
      ln.cutAt = T;
      for (const [, t] of ln.cells) { if (t <= T) kept++; else dropped++; }
    }
    if (dropped) this.lineAt = this.lineAtIfCut(new Set(), 0);
    return { kept, dropped };
  }

  /** The line layout if the open lines of `unitIds` stopped being built at T (forecasts use it). */
  lineAtIfCut(unitIds: Set<string>, T: number): Float64Array {
    const out = this.sealAt.slice();
    for (const ln of this.lines) {
      let cut = ln.cutAt;
      if (cut === null && ln.unitId !== null && unitIds.has(ln.unitId)) cut = T;
      for (const [k, t] of ln.cells) if ((cut === null || t <= cut) && t < out[k]) out[k] = t;
    }
    return out;
  }

  /** Seals cells (the unburned edge of a contained fire) from minute T on. */
  seal(cells: number[], T: number) {
    for (const k of cells) {
      if (this.arrival[k] <= T) continue;
      this.blocked[k] = 1;
      this.arrival[k] = Infinity;
      this.sealAt[k] = Math.min(this.sealAt[k], T);
      this.lineAt[k] = Math.min(this.lineAt[k], T);
    }
  }

  /**
   * Abrupt weather change at T (Wind Shift). Cells already reached (arrival <= T) never change, so burned
   * area is never restored. Every pending arrival is dropped and recomputed from the reached cells: the
   * share of each edge already covered is kept and the rest is covered at the new rate. "Already covered"
   * uses the rates the edge really ran at: the weather of the step in which its cell spread (recorded by
   * `advance`), then the weather of each earlier shift. A fire line slows an edge only if it was built when
   * the fire left the cell, exactly as in `advance`. So with unchanged weather this gives the same arrival
   * times as not calling it, also mid-run with lines. `before` is only used for reached cells that have not
   * spread yet (normally none). Returns cells re-timed.
   */
  reweather(T: number, before: FireWeather, after: FireWeather): number {
    const { arrival, lineAt, terrain, blocked, spreadWx, wxTable, shifts } = this;
    let retimed = 0;
    for (let v = 0; v < N; v++) if (arrival[v] > T && arrival[v] < Infinity) { arrival[v] = Infinity; retimed++; }
    const heap = new MinHeap();
    const segT: number[] = [], segW: FireWeather[] = [];
    for (let u = 0; u < N; u++) {
      const tu = arrival[u];
      if (tu > T || blocked[u]) continue;
      // The rate segments u's edges ran through: its own step's weather from tu, then each earlier shift's.
      segT.length = 0;
      segW.length = 0;
      segT.push(tu);
      segW.push(spreadWx[u] >= 0 ? wxTable[spreadWx[u]] : before);
      for (const [ts, i] of shifts) if (tu < ts && ts <= T) { segT.push(ts); segW.push(wxTable[i]); }
      const ur = Math.floor(u / GRID.cols), uc = u % GRID.cols;
      for (const [dr, dc] of STEPS) {
        const vr = ur + dr, vc = uc + dc;
        if (vr < 0 || vc < 0 || vr >= GRID.rows || vc >= GRID.cols) continue;
        const v = vr * GRID.cols + vc;
        if (blocked[v] || arrival[v] <= T) continue;
        const held = tu >= lineAt[v]; // the line rule of `advance`: decided when the fire leaves u
        const mNew = crossMinutes(terrain, u, v, dr, dc, after, held);
        if (mNew === Infinity) continue;
        let covered = 0; // share of the edge already crossed
        for (let j = 0; j < segT.length; j++) {
          const te = j + 1 < segT.length ? segT[j + 1] : T;
          covered += (te - segT[j]) / crossMinutes(terrain, u, v, dr, dc, segW[j], held);
        }
        const nt = T + Math.max(0, 1 - covered) * mNew;
        if (nt < arrival[v]) { arrival[v] = nt; heap.push(nt, v); }
      }
    }
    this.heap = heap;
    this.shifts.push([T, this.wxIndex(after)]);
    return retimed;
  }

  /**
   * The fire `horizon` minutes ahead with constant weather. `extra` = planned lines, `lineAt` = a replacement
   * line layout. Arrivals after the horizon come back as Infinity.
   */
  forecast(T: number, horizon: number, w: FireWeather, extra: LineSpec[] = [], lineAt?: Float64Array): Float64Array {
    const f = this.clone();
    if (lineAt) f.lineAt = lineAt.slice();
    for (const d of extra) for (const [k, t] of lineCells(d)) if (t < f.lineAt[k]) f.lineAt[k] = t;
    const end = T + horizon;
    f.advance(end, w);
    const out = f.arrival;
    for (let k = 0; k < N; k++) if (out[k] > end) out[k] = Infinity;
    return out;
  }

  /** State of cell k at time T (only valid for T up to the last advance). */
  stateAt(k: number, T: number): number {
    const a = this.arrival[k];
    if (a <= T) return T < a + this.burnMin[k] ? FIRE_BURNING : FIRE_BURNED;
    return this.lineAt[k] <= T ? FIRE_LINE : FIRE_UNBURNED;
  }
}

/** Nearest burnable cell to (row, col): ties go to the lower row, then the lower col. */
export function nearestBurnable(terrain: TerrainCell[], row: number, col: number): [number, number] | null {
  let best: [number, number] | null = null, bd = Infinity;
  for (const c of terrain) {
    if (BASE_ROS[c.land_cover] === 0) continue;
    const d = Math.hypot(c.row - row, c.col - col);
    if (d < bd - 1e-9) { bd = d; best = [c.row, c.col]; }
  }
  return best;
}
