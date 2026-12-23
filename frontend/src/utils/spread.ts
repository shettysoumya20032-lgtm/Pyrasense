import type { Asset, CellRisk, LandCover, TerrainCell, Unit } from '../types';
import { GRID } from '../config';
import { etaMinutes, DEPLOYABLE } from './allocation';
import { cellIndex } from './geo';

// Grid arrival-time spread model (shortest-path on the 64 x 64 grid).
// It is a teaching/demo model, not a calibrated fire-behaviour model.

export interface SimParams {
  ignition: [number, number];
  wind_speed_m_s: number;
  wind_from_deg: number;
  rh_pct: number;
  horizon_min: number;
}

export interface Dispatch {
  unit_id: string;
  unit_name: string;
  target: [number, number];
  arrival_min: number;
  half_len: number; // cells of line built either side of the target
  build_min_per_cell: number;
  axis_deg: number; // compass bearing of the line
  reason: string;
}

export interface SimResult {
  strategy: 'baseline' | 'optimised';
  label: string;
  arrival: Float64Array; // minutes, Infinity = not reached
  dispatch: Dispatch[];
  areaByHour: number[]; // hectares at each hour
  finalAreaHa: number;
  containedMin: number | null;
  assetsLost: string[];
  assetsProtected: string[];
  highRiskBurned: number;
  uncoveredHighRisk: number;
}

export const BASE_ROS: Record<LandCover, number> = { grass: 6, shrub: 3.5, tree: 1.2, cropland: 2, bare: 0.2, built: 0.4, water: 0 };
export const N = GRID.rows * GRID.cols;
export const STEPS: [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]];

/** Weather inputs the spread rate needs. */
export interface FireWeather { wind_speed_m_s: number; wind_from_deg: number; rh_pct: number; }

/**
 * Minutes for fire to cross from cell u to its neighbour v (offset dr, dc).
 * Infinity if v cannot burn. `held` = v is already behind a finished fire line.
 * Shared by the Scenario Lab and the time-stepped engine so both give the same spread.
 */
export function crossMinutes(terrain: TerrainCell[], u: number, v: number, dr: number, dc: number, w: FireWeather, held: boolean): number {
  const tv = terrain[v];
  if (BASE_ROS[tv.land_cover] === 0) return Infinity;
  const base = (BASE_ROS[tv.land_cover] + BASE_ROS[terrain[u].land_cover]) / 2;
  const windTo = (w.wind_from_deg + 180) % 360;
  const rhF = Math.min(1.6, Math.max(0.4, (100 - w.rh_pct) / 55));
  const dist = dr && dc ? 141.4 : 100;
  const bearing = (Math.atan2(dc, -dr) * 180) / Math.PI;
  const align = Math.cos(((bearing - windTo) * Math.PI) / 180);
  const windF = align >= 0 ? 1 + 0.22 * w.wind_speed_m_s * align : Math.max(0.25, 1 + 0.08 * w.wind_speed_m_s * align);
  const slopeF = Math.min(3.5, Math.max(0.5, Math.exp((3 * (tv.elevation_m - terrain[u].elevation_m)) / dist)));
  const moistF = Math.min(1.3, Math.max(0.4, 1.5 - tv.soil_moisture * 4));
  let ros = base * windF * slopeF * moistF * rhF;
  if (held) ros *= 0.03; // held by a fire line
  return dist / Math.max(ros, 0.05);
}

/** Writes the time each cell of a dispatched fire line is finished into lineAt. */
export function paintLine(lineAt: Float64Array, d: Pick<Dispatch, 'axis_deg' | 'half_len' | 'target' | 'arrival_min' | 'build_min_per_cell'>) {
  const a = (d.axis_deg * Math.PI) / 180;
  const ur = -Math.cos(a), uc = Math.sin(a); // unit vector in (row, col)
  const reach = d.half_len + 2;
  for (let r = d.target[0] - reach; r <= d.target[0] + reach; r++)
    for (let c = d.target[1] - reach; c <= d.target[1] + reach; c++) {
      if (r < 0 || c < 0 || r >= GRID.rows || c >= GRID.cols) continue;
      const dr = r - d.target[0], dc = c - d.target[1];
      const along = dr * ur + dc * uc;
      const across = Math.abs(dr * uc - dc * ur);
      if (Math.abs(along) > d.half_len || across > 1.0) continue;
      const k = cellIndex(r, c);
      lineAt[k] = Math.min(lineAt[k], d.arrival_min + Math.abs(along) * d.build_min_per_cell);
    }
}

/** "Contained" hour: from it on, every later hour adds under 3% of the area (min 2 ha). */
export function containedHourOf(areaByHour: number[]): number | null {
  const hours = areaByHour.length - 1;
  for (let h = 1; h <= hours; h++) {
    let ok = areaByHour[h] > 0;
    for (let k = h + 1; k <= hours && ok; k++) ok = areaByHour[k] - areaByHour[k - 1] <= Math.max(2, 0.03 * areaByHour[k - 1]);
    if (ok && h < hours) return h;
  }
  return null;
}

export class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size() { return this.k.length; }
  peekKey() { return this.k.length ? this.k[0] : Infinity; }
  clone() { const h = new MinHeap(); h.k = this.k.slice(); h.v = this.v.slice(); return h; }
  push(key: number, val: number) {
    this.k.push(key); this.v.push(val);
    let i = this.k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.k[p] <= this.k[i]) break;
      this.swap(i, p); i = p;
    }
  }
  pop(): [number, number] {
    const top: [number, number] = [this.k[0], this.v[0]];
    const lk = this.k.pop()!, lv = this.v.pop()!;
    if (this.k.length) {
      this.k[0] = lk; this.v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < this.k.length && this.k[l] < this.k[m]) m = l;
        if (r < this.k.length && this.k[r] < this.k[m]) m = r;
        if (m === i) break;
        this.swap(i, m); i = m;
      }
    }
    return top;
  }
  private swap(a: number, b: number) {
    [this.k[a], this.k[b]] = [this.k[b], this.k[a]];
    [this.v[a], this.v[b]] = [this.v[b], this.v[a]];
  }
}

export function spread(terrain: TerrainCell[], p: SimParams, lines: Dispatch[]): Float64Array {
  const arrival = new Float64Array(N).fill(Infinity);
  // Earliest time a fire line protects each cell: crews build outward from
  // the target along the line axis at a fixed rate.
  const lineAt = new Float64Array(N).fill(Infinity);
  for (const d of lines) paintLine(lineAt, d);
  const heap = new MinHeap();
  const start = cellIndex(p.ignition[0], p.ignition[1]);
  if (BASE_ROS[terrain[start].land_cover] === 0) return arrival;
  arrival[start] = 0;
  heap.push(0, start);
  while (heap.size) {
    const [t, u] = heap.pop();
    if (t > arrival[u] || t > p.horizon_min) continue;
    const ur = Math.floor(u / GRID.cols), uc = u % GRID.cols;
    for (const [dr, dc] of STEPS) {
      const vr = ur + dr, vc = uc + dc;
      if (vr < 0 || vc < 0 || vr >= GRID.rows || vc >= GRID.cols) continue;
      const v = cellIndex(vr, vc);
      const step = crossMinutes(terrain, u, v, dr, dc, p, t >= lineAt[v]);
      if (step === Infinity) continue;
      const nt = t + step;
      if (nt < arrival[v]) {
        arrival[v] = nt;
        heap.push(nt, v);
      }
    }
  }
  for (let i = 0; i < N; i++) if (arrival[i] > p.horizon_min) arrival[i] = Infinity;
  return arrival;
}

function summarise(strategy: SimResult['strategy'], label: string, arrival: Float64Array, dispatch: Dispatch[], p: SimParams, assets: Asset[], risks: CellRisk[]): SimResult {
  const hours = Math.ceil(p.horizon_min / 60);
  const areaByHour = Array.from({ length: hours + 1 }, (_, h) => {
    let n = 0;
    for (let i = 0; i < N; i++) if (arrival[i] <= h * 60) n++;
    return n; // 100 m cell = 1 ha
  });
  const finalAreaHa = areaByHour[hours];
  // Cells behind a line still creep at 3% speed, so "zero growth" would never be reached.
  const containedHour = containedHourOf(areaByHour);
  const assetsLost: string[] = [], assetsProtected: string[] = [];
  for (const a of assets) (a.cells.some(([r, c]) => isFinite(arrival[cellIndex(r, c)])) ? assetsLost : assetsProtected).push(a.name);
  let highRiskBurned = 0, uncoveredHighRisk = 0;
  for (let i = 0; i < N; i++) {
    const hi = risks[i].risk === 'high' || risks[i].risk === 'critical';
    if (hi && isFinite(arrival[i])) highRiskBurned++;
  }
  // High-risk cells the fire reached with no fire line within 300 m.
  for (let i = 0; i < N; i++) {
    if (!isFinite(arrival[i])) continue;
    const r = Math.floor(i / GRID.cols), c = i % GRID.cols;
    const hi = risks[i].risk === 'high' || risks[i].risk === 'critical';
    if (hi && !dispatch.some((d) => Math.hypot(d.target[0] - r, d.target[1] - c) <= d.half_len + 3)) uncoveredHighRisk++;
  }
  return {
    strategy, label, arrival, dispatch, areaByHour, finalAreaHa,
    containedMin: containedHour === null ? null : containedHour * 60,
    assetsLost, assetsProtected, highRiskBurned, uncoveredHighRisk,
  };
}

// Line each unit can build: half-length in cells and minutes per 100 m.
export const LINE: Record<Unit['kind'], { half: number; rate: number }> = {
  engine: { half: 6, rate: 6 }, water_tender: { half: 7, rate: 5 }, hand_crew: { half: 5, rate: 10 }, dozer: { half: 9, rate: 4 },
};

/** Runs both strategies with identical inputs, weather and unit budget. */
export function runScenario(terrain: TerrainCell[], risks: CellRisk[], units: Unit[], assets: Asset[], p: SimParams) {
  const budget = units.filter((u) => DEPLOYABLE.includes(u.status));
  const free = spread(terrain, p, []);

  const across = (p.wind_from_deg + 90) % 360; // line axis perpendicular to the wind
  // Baseline: every unit drives to the ignition point and attacks there.
  const baseDispatch: Dispatch[] = budget.map((u) => ({
    unit_id: u.id, unit_name: u.name, target: p.ignition,
    arrival_min: etaMinutes(u, p.ignition, terrain),
    half_len: LINE[u.kind].half, build_min_per_cell: LINE[u.kind].rate, axis_deg: across,
    reason: 'Direct attack at the point of origin',
  }));

  // Optimised: place each unit ahead of the predicted head of the fire, or
  // in front of an asset the free-burn run would reach.
  const windTo = ((p.wind_from_deg + 180) * Math.PI) / 180;
  const optDispatch: Dispatch[] = [];
  const ranked = [...budget].sort((a, b) => etaMinutes(a, p.ignition) - etaMinutes(b, p.ignition));
  const threatened = assets.filter((a) => a.cells.some(([r, c]) => isFinite(free[cellIndex(r, c)])));
  for (const u of ranked) {
    let best: { k: number; score: number; eta: number; why: string } | null = null;
    for (let k = 0; k < N; k++) {
      const t = free[k];
      if (!isFinite(t)) continue;
      const r = Math.floor(k / GRID.cols), c = k % GRID.cols;
      const eta = etaMinutes(u, [r, c], terrain);
      if (t < eta + 15 || t > eta + 75) continue; // must arrive before the fire, not too early
      if (optDispatch.some((d) => Math.hypot(d.target[0] - r, d.target[1] - c) < 9)) continue;
      const dr = r - p.ignition[0], dc = c - p.ignition[1];
      const len = Math.hypot(dr, dc) || 1;
      const align = (Math.sin(windTo) * dc - Math.cos(windTo) * dr) / len;
      const nearAsset = threatened.find((a) => a.cells.some(([ar, ac]) => Math.hypot(ar - r, ac - c) < 5));
      const score = 2 * align + (nearAsset ? 1.6 : 0) + 0.3 * (risks[k].score) - eta / 120;
      if (!best || score > best.score)
        best = { k, score, eta, why: nearAsset ? `Holds the line in front of ${nearAsset.name.toLowerCase()}` : 'Cuts off the downwind head before it arrives' };
    }
    if (best) {
      optDispatch.push({
        unit_id: u.id, unit_name: u.name,
        target: [Math.floor(best.k / GRID.cols), best.k % GRID.cols],
        arrival_min: best.eta, half_len: LINE[u.kind].half, build_min_per_cell: LINE[u.kind].rate, axis_deg: across, reason: best.why,
      });
    } else {
      optDispatch.push({ ...baseDispatch.find((d) => d.unit_id === u.id)!, reason: 'No head position reachable in time; attacks at origin' });
    }
  }

  return {
    baseline: summarise('baseline', 'Baseline, direct attack', spread(terrain, p, baseDispatch), baseDispatch, p, assets, risks),
    optimised: summarise('optimised', 'Optimised, head-of-fire placement', spread(terrain, p, optDispatch), optDispatch, p, assets, risks),
    freeBurnHa: free.reduce((n, t) => n + (isFinite(t) ? 1 : 0), 0),
    freeArrival: free,
    budget: budget.map((u) => u.name),
  };
}

export type ScenarioOutput = ReturnType<typeof runScenario>;
