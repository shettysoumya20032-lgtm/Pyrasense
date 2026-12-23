// The PYRASENSE simulation engine (Part S): one configuration + seed + policy
// becomes a reproducible, 10-minute-step world. Everything it produces is
// labelled simulated.
import { clampToGrid, GRID, inGrid } from '../config';
import { computeRisk } from '../utils/risk';
import { N } from '../utils/spread';
import { HERDS } from './params';
import { Fire, FIRE_BURNED, FIRE_BURNING, FIRE_LINE, nearestBurnable } from './fire';
import { cameraCaptures, cameraView, makeCameras, processRequests, warmupBaselines } from './cameras';
import { detectAnomalies } from './detector';
import { directAlerts, gatherEvidence, onAnomalyCreated } from './investigation';
import { computeMetrics } from './metrics';
import { applyAction, autoOperator, containmentStep, dispatchOnAlerts, failUnit, makeUnits, moveUnits, unitView } from './response';
import { frontViews, replan, windDrift } from './replan';
import { satellitePasses } from './satellite';
import { herdChangeEvent, herdView, makeHerds, stepHerds } from './wildlife';
import type { DisruptionRecord, DisruptionSpec, Frame, Ignition, Policy, RunSummary, SimConfig, TickWeather, WindShiftSpec } from './types';
import { emit, nextId as nextIdFor, tMinOf, utcAt, type OperatorAction, type SimInputs, type World } from './world';

/**
 * 1.1: Wind Shift (disruptions without a restart, adaptive replanning); ETAs count only the cooldown still left.
 * 1.2: the wind-model fixes of the Python engine 1.2 (docs/WIND_SHIFT.md §4a): `reweather` keeps each in-flight edge's
 *      real rate history and decides line slowdowns when the fire leaves a cell; the replanner ignores fires nobody
 *      has reported.
 */
export const ENGINE_VERSION = '1.2';

function weatherAt(w: World, tMin: number): TickWeather {
  const s = w.series;
  const x = (w.startMs + tMin * 60_000 - w.seriesStartMs) / 3_600_000;
  const i = Math.max(0, Math.min(s.length - 2, Math.floor(x)));
  const f = Math.max(0, Math.min(1, x - i));
  const a = s[i], b = s[i + 1];
  const lerp = (p: number, q: number) => p + (q - p) * f;
  const toXY = (deg: number) => [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)];
  const [ax, ay] = toXY(a.wind_from_deg), [bx, by] = toXY(b.wind_from_deg);
  const dir = ((Math.atan2(lerp(ax, bx), lerp(ay, by)) * 180) / Math.PI + 360) % 360;
  const o = w.cfg.weather ?? {};
  return {
    temperature_c: o.temperature_c ?? +lerp(a.temperature_c, b.temperature_c).toFixed(2),
    relative_humidity_pct: Math.min(100, Math.max(5, o.relative_humidity_pct ?? lerp(a.relative_humidity_pct, b.relative_humidity_pct))),
    wind_speed_m_s: Math.min(25, Math.max(0, o.wind_speed_m_s ?? lerp(a.wind_speed_m_s, b.wind_speed_m_s))),
    wind_from_deg: o.wind_from_deg ?? dir,
    soil_moisture: lerp(a.soil_moisture_0_7cm_m3_m3, b.soil_moisture_0_7cm_m3_m3),
  };
}

/** Wind changes from disruptions, applied on top of the hourly weather from their tick on (cumulative). */
function applyShifts(x: TickWeather, shifts: { fromTick: number; spec: WindShiftSpec }[], tick: number): TickWeather {
  const out = { ...x };
  for (const { fromTick, spec: s } of shifts) {
    if (fromTick > tick) continue;
    if (s.wind_from_deg !== undefined) out.wind_from_deg = ((s.wind_from_deg % 360) + 360) % 360;
    if (s.shift_deg !== undefined) out.wind_from_deg = (((out.wind_from_deg + s.shift_deg) % 360) + 360) % 360;
    if (s.wind_speed_m_s !== undefined) out.wind_speed_m_s = s.wind_speed_m_s;
    if (s.speed_factor !== undefined) out.wind_speed_m_s *= s.speed_factor;
    if (s.relative_humidity_pct !== undefined) out.relative_humidity_pct = s.relative_humidity_pct;
  }
  out.relative_humidity_pct = Math.min(100, Math.max(5, out.relative_humidity_pct));
  out.wind_speed_m_s = Math.min(25, Math.max(0, out.wind_speed_m_s));
  return out;
}

/** Weather for step `tick` (the interval ending at 10 x tick), sampled at its midpoint, shifts included. */
function tickWeather(w: World, tick: number): TickWeather {
  return applyShifts(weatherAt(w, Math.max(0, tick * 10 - 5)), w.shifts, tick);
}

const fireW = (x: TickWeather) => ({ wind_speed_m_s: x.wind_speed_m_s, wind_from_deg: x.wind_from_deg, rh_pct: x.relative_humidity_pct });
const brief = (x: TickWeather) => ({
  wind_from_deg: Math.round(x.wind_from_deg * 100) / 100, wind_speed_m_s: Math.round(x.wind_speed_m_s * 100) / 100,
  relative_humidity_pct: Math.round(x.relative_humidity_pct * 100) / 100,
});

export interface EngineOptions { policy?: Policy; seed?: number; recordFrames?: boolean; }

export class Engine {
  readonly w: World;
  readonly frames: Frame[] = [];
  readonly ignitions: Ignition[];
  private readonly record: boolean;
  summary: RunSummary | null = null;

  constructor(inputs: SimInputs, cfg: SimConfig, opts: EngineOptions = {}) {
    const policy = opts.policy ?? cfg.policy;
    const seed = opts.seed ?? cfg.seed;
    this.record = opts.recordFrames ?? true;
    const startMs = Date.parse(cfg.start_utc);
    const seriesStartMs = Date.parse(inputs.weather[0].timestamp_utc);
    const startHour = Math.max(0, Math.min(inputs.weather.length - 1, Math.round((startMs - seriesStartMs) / 3_600_000)));
    const cams = inputs.devices.filter((d) => d.kind === 'camera_trap' || d.kind === 'thermal_camera');
    const herdDefs = inputs.herds?.length ? inputs.herds : HERDS;
    const base = warmupBaselines(herdDefs, cams);
    // Scenario disturbances are placed for the demo area; keep them inside other grids.
    cfg = { ...cfg, disturbances: cfg.disturbances.map((d) => { const [row, col] = clampToGrid(d.row, d.col); return { ...d, row: Math.floor(row), col: Math.floor(col) }; }) };
    const w: World = {
      cfg, policy, seed, terrain: inputs.terrain, series: inputs.weather, assets: inputs.assets,
      risks: computeRisk(inputs.terrain, inputs.weather[startHour]),
      startMs, seriesStartMs, tick: 0, total: Math.round(cfg.duration_min / 10),
      weather: null as unknown as TickWeather,
      fire: new Fire(inputs.terrain), burning: [], ignited: 0, burned: 0,
      herds: makeHerds(herdDefs, seed), cameras: makeCameras(cams, cfg.camera_overrides), units: makeUnits(inputs.units, cfg.unit_overrides),
      captures: [], requests: [], anomalies: [], alerts: [], incidents: [], sat: [], dispatches: [], events: [], queue: [],
      baselines: base.perDay, perCamera: base.perCamera, ranges: base.ranges, alertPoints: new Map(), containment: [], containedFires: new Map(),
      milestone: 0, assetsReached: [], firstIgnitionMin: null, peakBurning: 0, counters: {}, evidenceIndex: new Map(),
      ignitions: [], shifts: [], scheduled: [...(cfg.disruptions ?? [])].filter((d) => typeof d.at_min === 'number').sort((a, b) => a.at_min! - b.at_min!),
      disruptions: [], replans: [], planMade: false, planWeather: null, deferred: [], unitsReassigned: 0, evaluations: 0,
      firstDisruptionMin: null, areaAtDisruption: null, assetsAtDisruption: 0,
    };
    w.weather = weatherAt(w, 0);
    this.w = w;
    // Ignitions outside the grid, or on cells that cannot burn, move to the nearest burnable cell.
    this.ignitions = cfg.ignitions.map((g) => {
      const inside = inGrid(g.row, g.col);
      const t = inside ? inputs.terrain[g.row * GRID.cols + g.col] : undefined;
      if (t && w.fire.canBurn(g.row * GRID.cols + g.col)) return g;
      const nb = nearestBurnable(inputs.terrain, g.row, g.col);
      return nb ? { row: nb[0], col: nb[1], at_min: g.at_min } : g;
    });
    w.ignitions = this.ignitions;
    emit(w, 'run_started', 'info', `Simulation starts: ${cfg.name} (seed ${seed})`);
    if (this.record) this.frames.push(this.snapshot());
  }

  get done() { return this.w.tick >= this.w.total; }
  get tick() { return this.w.tick; }

  /** Advances one 10-minute step. */
  step() {
    const w = this.w;
    if (this.done) return;
    w.tick++;
    const t1 = tMinOf(w), t0 = t1 - 10;
    // 1. Operator actions queued from the UI (a live disruption included), then disruptions scheduled for this step.
    for (const act of w.queue.splice(0)) {
      if (act.kind === 'disrupt') this.applyDisruption(act.spec, t0, 'operator', act.by);
      else applyAction(w, act);
    }
    for (const d of w.scheduled.filter((x) => Math.floor(x.at_min! / 10) + 1 === w.tick)) {
      w.scheduled.splice(w.scheduled.indexOf(d), 1);
      this.applyDisruption(d, t0, 'scheduled', 'system');
    }
    // 2. Weather for this step.
    w.weather = tickWeather(w, w.tick);
    // 3-4. Ignitions, then the fire.
    for (const g of this.ignitions) {
      if (g.at_min < t0 || g.at_min >= t1) continue;
      if (w.fire.ignite(g.row * GRID.cols + g.col, g.at_min)) {
        if (w.firstIgnitionMin === null) w.firstIgnitionMin = g.at_min;
        emit(w, 'ignition', 'fire', `Fire ignites at ${g.row}, ${g.col} (${w.terrain[g.row * GRID.cols + g.col].land_cover}). Simulation truth: the system does not know this.`, { row: g.row, col: g.col });
      }
    }
    w.fire.advance(t1, { wind_speed_m_s: w.weather.wind_speed_m_s, wind_from_deg: w.weather.wind_from_deg, rh_pct: w.weather.relative_humidity_pct });
    this.updateFireStats(t1);
    // 5. Units, and initial-attack containment.
    moveUnits(w);
    containmentStep(w);
    // 6. Herds react to fire, smoke and people.
    stepHerds(w.herds, w.seed, w.tick, t1, w.burning, w.weather, w.cfg.disturbances, herdChangeEvent(w));
    // 7. Cameras: answer requests, then capture.
    processRequests(w);
    const caps = cameraCaptures(w);
    // 8. Satellites.
    const sats = satellitePasses(w, t0, t1);
    // 9-10. Wildlife detector and investigation.
    if (w.policy.signals.includes('wildlife')) {
      for (const an of detectAnomalies(w)) onAnomalyCreated(w, an);
      gatherEvidence(w, caps, sats);
    }
    directAlerts(w, caps, sats);
    // 11. Operator and response. Adaptive runs re-plan when a new front is reported or the wind has moved.
    autoOperator(w);
    dispatchOnAlerts(w);
    if (w.planMade && !w.planWeather) w.planWeather = { ...w.weather };
    if (w.policy.replan === 'adaptive' && w.planMade) {
      const reasons = w.deferred.splice(0).map((id) => {
        const al = w.alerts.find((a) => a.id === id);
        return `new_alert: ${id}${al ? ` at [${al.row}, ${al.col}]` : ''}`;
      });
      const drift = windDrift(w);
      if (drift) reasons.push(drift);
      if (reasons.length) replan(w, t1, reasons);
    }
    if (this.done) {
      this.summary = computeMetrics(w);
      emit(w, 'run_finished', 'info', `Simulation finished: ${this.summary.metrics.final_area_ha} ha burned`);
    }
    if (this.record) this.frames.push(this.snapshot());
  }

  run(): RunSummary {
    while (!this.done) this.step();
    return this.summary ?? computeMetrics(this.w);
  }

  /**
   * Applies a disruption at minute T, the start of the current step, without restarting anything (Wind Shift).
   * Burned cells and built lines are never undone; a failed unit is never dispatched again.
   */
  private applyDisruption(d: DisruptionSpec, T: number, source: 'scheduled' | 'operator', actor: string): DisruptionRecord {
    const w = this.w;
    const rec: DisruptionRecord = {
      id: nextIdFor(w, 'DSR'), tick: w.tick, t_min: T, source, actor, note: d.note ?? null, wind: null, unit_failures: [], ignitions: [], replan_id: null,
    };
    const reasons: string[] = [];
    const spec = Object.fromEntries(Object.entries(d.wind ?? {}).filter(([, v]) => typeof v === 'number' && Number.isFinite(v))) as WindShiftSpec;
    if (Object.keys(spec).length) {
      const before = w.weather;
      w.shifts.push({ fromTick: w.tick, spec });
      const after = tickWeather(w, w.tick);
      w.weather = after;
      const retimed = w.fire.reweather(T, fireW(before), fireW(after));
      rec.wind = { spec, before: brief(before), after: brief(after), cells_retimed: retimed };
      emit(w, 'wind_shift', 'info', `Wind shift: from ${Math.round(before.wind_from_deg)}° at ${before.wind_speed_m_s.toFixed(1)} m/s to ${Math.round(after.wind_from_deg)}° at ${after.wind_speed_m_s.toFixed(1)} m/s (${retimed} cells re-timed)`, { entity_id: rec.id });
      reasons.push(`wind_shift: from ${before.wind_from_deg.toFixed(0)}° at ${before.wind_speed_m_s.toFixed(1)} m/s to ${after.wind_from_deg.toFixed(0)}° at ${after.wind_speed_m_s.toFixed(1)} m/s`);
    }
    for (const id of d.unit_failures ?? []) {
      const u = w.units.find((x) => x.unit.id === id);
      if (!u || u.failed) continue;
      const r = failUnit(w, u, T);
      rec.unit_failures.push(r);
      emit(w, 'unit_failed', 'alert', `${u.unit.name} fails and is out for the rest of the run (${r.line_cells_kept} line cells built stay${r.line_cells_dropped ? `, ${r.line_cells_dropped} not built` : ''})`,
        { entity_id: id, row: Math.round(u.pos[0]), col: Math.round(u.pos[1]) });
      reasons.push(`unit_failure: ${id}`);
    }
    for (const g of d.ignitions ?? []) {
      let [row, col] = clampToGrid(g.row, g.col).map(Math.floor) as [number, number];
      if (!w.fire.canBurn(row * GRID.cols + col)) {
        const nb = nearestBurnable(w.terrain, row, col);
        if (!nb) continue;
        [row, col] = nb;
      }
      const k = row * GRID.cols + col;
      if (!w.fire.canBurn(k) || w.fire.arrival[k] <= T) continue;
      w.ignitions.push({ row, col, at_min: T });
      rec.ignitions.push({ row, col, at_min: T });
      emit(w, 'secondary_ignition', 'fire', `A new fire starts at ${row}, ${col}. Simulation truth: the system does not know this until a camera or satellite sees it.`, { row, col });
      // Not a reason to re-plan by itself: the planner acts once the new fire is detected.
    }
    if (w.firstDisruptionMin === null) {
      w.firstDisruptionMin = T;
      let at = 0;
      for (let k = 0; k < N; k++) if (w.fire.arrival[k] <= T) at++;
      w.areaAtDisruption = at;
      w.assetsAtDisruption = w.assetsReached.length;
    }
    w.disruptions.push(rec);
    emit(w, 'disruption', 'alert', `Disruption ${rec.id}${rec.note ? `: ${rec.note}` : ''}`, { entity_id: rec.id });
    if (w.policy.replan === 'adaptive' && w.planMade && reasons.length) rec.replan_id = replan(w, T, reasons).replan_id;
    return rec;
  }

  /** Applies an operator action now and refreshes the latest frame. A disruption waits for the next step. */
  act(action: OperatorAction) {
    if (action.kind === 'disrupt') { this.w.queue.push(action); return; }
    applyAction(this.w, action);
    dispatchOnAlerts(this.w);
    if (this.record && this.frames.length) this.frames[this.frames.length - 1] = this.snapshot();
  }

  private updateFireStats(T: number) {
    const w = this.w;
    const { arrival, burnMin } = w.fire;
    const burning: number[] = [];
    let ignited = 0, burned = 0;
    for (let k = 0; k < N; k++) {
      const a = arrival[k];
      if (a > T) continue;
      ignited++;
      if (T < a + burnMin[k]) burning.push(k); else burned++;
    }
    w.burning = burning;
    w.ignited = ignited;
    w.burned = burned;
    w.peakBurning = Math.max(w.peakBurning, burning.length);
    while (ignited >= w.milestone + 25) {
      w.milestone += 25;
      emit(w, 'fire_area_milestone', 'fire', `Fire has now burned or is burning ${w.milestone} ha`);
    }
    for (const a of w.assets) {
      if (w.assetsReached.includes(a.name)) continue;
      const hit = a.cells.find(([r, c]) => arrival[r * GRID.cols + c] <= T);
      if (hit) { w.assetsReached.push(a.name); emit(w, 'asset_reached', 'fire', `Fire reaches the ${a.name.toLowerCase()}`, { row: hit[0], col: hit[1] }); }
    }
  }

  snapshot(): Frame {
    const w = this.w;
    const t = tMinOf(w);
    let line = 0;
    for (let k = 0; k < N; k++) if (w.fire.lineAt[k] <= t && w.fire.arrival[k] > t) line++;
    return {
      tick: w.tick, t_min: t, utc: utcAt(w, t), weather: { ...w.weather },
      burning_ha: w.burning.length, burned_ha: w.burned, line_cells: line,
      herds: w.herds.map(herdView),
      units: w.units.map((u) => unitView(u, t)),
      cameras: w.cameras.map(cameraView),
      anomalies: w.anomalies.map(({ a }) => ({
        ...a, location: { ...a.location }, track: a.track.map((p) => [p[0], p[1]] as [number, number]),
        nearby_device_ids: [...a.nearby_device_ids], evidence: a.evidence.map((e) => ({ ...e })), log: a.log.map((s) => ({ ...s })),
      })),
      alerts: w.alerts.map((a) => ({ ...a })),
      incidents: w.incidents.map((i) => ({ ...i })),
      fires: w.containment.map((f) => ({ ...f, units: [...f.units] })),
      sat_count: w.sat.length,
      event_count: w.events.length,
      fronts: frontViews(w, t),
      disruption_count: w.disruptions.length,
      replan_count: w.replans.length,
    };
  }

  /** Fire state of every cell at minute T (T must not be later than the current step). */
  fireStateAt(T: number): Uint8Array {
    const out = new Uint8Array(N);
    for (let k = 0; k < N; k++) out[k] = this.w.fire.stateAt(k, T);
    return out;
  }

  /** SHA-like fingerprint of the world, for determinism tests. */
  stateHash(): string {
    const w = this.w;
    let h = 2166136261;
    const add = (x: number | string) => {
      const s = typeof x === 'number' ? (isFinite(x) ? x.toFixed(6) : 'inf') : x;
      for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    };
    for (let k = 0; k < N; k++) { add(w.fire.arrival[k]); add(w.fire.lineAt[k]); }
    for (const hd of w.herds) { add(hd.row); add(hd.col); add(hd.state); }
    for (const u of w.units) { add(u.phase); add(u.arrivalMin ?? -1); add(u.pos[0]); add(u.pos[1]); add(u.failed ? 1 : 0); }
    for (const c of w.cameras) { add(c.sampling); }
    for (const a of w.anomalies) { add(a.a.id); add(a.a.state); }
    for (const a of w.alerts) { add(a.id); add(a.state); }
    add(w.events.length);
    return (h >>> 0).toString(16);
  }
}

export const FIRE_STATE = { burning: FIRE_BURNING, burned: FIRE_BURNED, line: FIRE_LINE };
