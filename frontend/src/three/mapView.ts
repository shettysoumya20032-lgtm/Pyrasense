// Turns a command-centre page's data (the same store the 2D map reads) into what the
// 3D view shows. Pure functions: no three.js scene, no React.
import * as THREE from 'three';
import { FIRE_BURNED, FIRE_BURNING, FIRE_LINE } from '../sim/fire';
import type { HerdState, UnitPhase } from '../sim/types';
import { shortSpecies } from '../sim/world';
import type { BaseLayer, Overlay, SimView } from '../state/store';
import type { AllocationPlan, CellRisk, Device, ModeId, Unit, WildlifeAnomaly, Zone } from '../types';
import type { Bootstrap } from '../services/api';
import type { ScenarioOutput, SimParams } from '../utils/spread';
import { C, ELEVATION_STOPS, elevationRange, LANDCOVER_COLOR, RISK_COLOR, RISK_LABEL, STATE } from '../theme';
import { GRID } from '../config';
import { builtAt, FRONT_MIN } from './built';
import type { GroundLabel, GroundLine, MapViewState, SpreadTimes } from './scene3d';

// Stable ids for arrays and objects, so the scene only rebuilds what changed.
const ids = new WeakMap<object, number>();
let nextId = 1;
const idOf = (o: object | null | undefined) => {
  if (!o) return 0;
  let v = ids.get(o);
  if (!v) { v = nextId++; ids.set(o, v); }
  return v;
};

type Stops = [number, string][];
function ramp(stops: Stops, v: number, out: THREE.Color) {
  if (v <= stops[0][0]) return out.set(stops[0][1]);
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const t = (v - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]);
      return out.set(stops[i - 1][1]).lerp(new THREE.Color(stops[i][1]), t);
    }
  }
  return out.set(stops[stops.length - 1][1]);
}

/** The base layer as RGBA per cell, with the same colours as the 2D map. Without a layer the ground keeps its natural colours. */
export function overlayColors(base: BaseLayer, data: Bootstrap, risks: CellRisk[], alpha: number): Float32Array | null {
  if (base === 'none') return null;
  const n = data.terrain.length;
  const out = new Float32Array(n * 4);
  const c = new THREE.Color();
  let stops: Stops | null = null;
  if (base === 'elevation') {
    const [lo, hi] = elevationRange(data.terrain);
    stops = ELEVATION_STOPS.map((s, i) => [lo + ((hi - lo) * i) / (ELEVATION_STOPS.length - 1), s]);
  } else if (base === 'slope') stops = [[0, '#16222c'], [10, '#3b5568'], [20, '#8aa3b5'], [30, '#e8eef2']];
  else if (base === 'moisture') stops = [[0.07, '#5a4630'], [0.14, '#5a6a64'], [0.22, '#3f7fb5'], [0.34, '#8cc4f0']];
  for (let k = 0; k < n; k++) {
    const t = data.terrain[k];
    if (base === 'risk') {
      const r = risks[k];
      if (!r) continue;
      c.set(RISK_COLOR[r.risk]);
      // low risk stays clear so that the forest shows; high and critical stand out
      out.set([c.r, c.g, c.b, alpha * (r.risk === 'low' ? 0 : r.risk === 'moderate' ? 0.8 : 1)], k * 4);
      continue;
    }
    if (base === 'landcover') { c.set(LANDCOVER_COLOR[t.land_cover]); out.set([c.r, c.g, c.b, alpha], k * 4); continue; }
    const v = base === 'elevation' ? t.elevation_m : base === 'slope' ? t.slope_deg : t.soil_moisture;
    ramp(stops!, v, c);
    out.set([c.r, c.g, c.b, alpha], k * 4);
  }
  return out;
}

const PHASE_OF: Record<Unit['status'], UnitPhase> = {
  available: 'standby', assigned: 'holding', en_route: 'en_route', cooldown: 'cooldown', unavailable: 'unavailable',
};

const HERD_STATE_OF: Record<WildlifeAnomaly['pattern'], HerdState> = {
  displacement: 'displaced', aggregation: 'aggregated', direction_change: 'disturbed', activity_spike: 'disturbed',
};

/** Outline of a set of cells as edge segments, in [row, col] with fractional corners. */
function outline(cells: [number, number][]): [number, number][][] {
  const set = new Set(cells.map(([r, c]) => `${r},${c}`));
  const has = (r: number, c: number) => set.has(`${r},${c}`);
  const segs: [number, number][][] = [];
  for (const [r, c] of cells) {
    if (!has(r - 1, c)) segs.push([[r - 0.5, c - 0.5], [r - 0.5, c + 0.5]]);
    if (!has(r + 1, c)) segs.push([[r + 0.5, c - 0.5], [r + 0.5, c + 0.5]]);
    if (!has(r, c - 1)) segs.push([[r - 0.5, c - 0.5], [r + 0.5, c - 0.5]]);
    if (!has(r, c + 1)) segs.push([[r - 0.5, c + 0.5], [r + 0.5, c + 0.5]]);
  }
  return segs;
}

export interface MapInputs {
  mode: ModeId;
  data: Bootstrap;
  risks: CellRisk[];
  base: BaseLayer;
  overlays: Set<Overlay>;
  hour: number;
  anomalies: WildlifeAnomaly[];
  devices: Device[];
  plan: AllocationPlan | null;
  scenario: { output: ScenarioOutput | null; minute: number; view: SimView; params: SimParams } | null;
}

export function buildMapView(p: MapInputs): MapViewState {
  const { data, overlays, mode } = p;
  const weather = data.weather[Math.min(p.hour, data.weather.length - 1)];
  const out = mode === 'scenario' ? p.scenario?.output ?? null : null;
  const minute = p.scenario?.minute ?? 0;
  const lines: GroundLine[] = [];
  const labels: GroundLabel[] = [];

  // ---- base layer ----
  const alpha = out ? 0.3 : 0.6; // fainter under a spread result, like the 2D map
  const overlay = overlayColors(p.base, data, p.risks, alpha);
  const overlayKey = overlay ? `${p.base}:${idOf(p.risks)}:${idOf(data.terrain)}:${alpha}` : '';

  // ---- scenario lab: the predicted spread at the playback minute ----
  let fire: Uint8Array | null = null;
  let fireKey = '';
  let spread: SpreadTimes | null = null;
  const scenarioUnits: MapViewState['units'] = [];
  if (out && p.scenario) {
    // "difference" compares both strategies; 3D draws the optimised one and says so in the legend
    const st = p.scenario.view === 'baseline' ? out.baseline : out.optimised;
    fire = new Uint8Array(data.terrain.length);
    for (let k = 0; k < fire.length; k++) {
      const a = st.arrival[k];
      if (a <= minute) fire[k] = minute - a < FRONT_MIN ? FIRE_BURNING : FIRE_BURNED;
    }
    for (const d of st.dispatch) {
      const unit = data.units.find((u) => u.id === d.unit_id);
      if (minute >= d.arrival_min) {
        const built = Math.min(d.half_len, (minute - d.arrival_min) / d.build_min_per_cell);
        const a = (d.axis_deg * Math.PI) / 180;
        const ur = -Math.cos(a), uc = Math.sin(a);
        for (let s = -Math.floor(built); s <= Math.floor(built); s++) {
          const r = Math.round(d.target[0] + ur * s), c = Math.round(d.target[1] + uc * s);
          if (r < 0 || c < 0 || r >= GRID.rows || c >= GRID.cols) continue;
          const k = r * GRID.cols + c;
          if (fire[k] === 0) fire[k] = FIRE_LINE;
        }
      }
      const arrived = minute >= d.arrival_min;
      scenarioUnits.push({
        id: d.unit_id, name: d.unit_name, kind: unit?.kind ?? 'engine',
        row: arrived || !unit ? d.target[0] : unit.row, col: arrived || !unit ? d.target[1] : unit.col,
        phase: arrived ? 'building_line' : 'en_route', target: arrived ? null : d.target, arrival_min: d.arrival_min,
        label: `${d.unit_name}, ${arrived ? 'building line' : `arrives T+${Math.round(d.arrival_min)} min`}`,
      });
    }
    fireKey = `${idOf(out)}:${p.scenario.view}:${minute}`;
    spread = { arrival: st.arrival, stay: new Float32Array(data.terrain.length).fill(FRONT_MIN), minute, lines: builtAt(st.dispatch, null, minute) };
  }

  if (mode === 'scenario' && p.scenario) labels.push({ row: p.scenario.params.ignition[0], col: p.scenario.params.ignition[1], text: 'Ignition point', color: C.red });

  // ---- cameras ----
  const cameras = overlays.has('devices')
    ? p.devices
      .filter((d) => d.kind === 'camera_trap' || d.kind === 'thermal_camera')
      .map((d) => ({ id: d.id, kind: d.kind, row: d.row, col: d.col, status: d.status, sampling: d.sampling, saw: null }))
    : null;

  // ---- units ----
  let units: MapViewState['units'] = [];
  if (out) units = scenarioUnits;
  else if (overlays.has('units')) {
    const late = new Set(mode === 'resources' ? p.plan?.uncovered_zone_ids ?? [] : []);
    units = data.units.map((u) => {
      const a = mode === 'resources' ? p.plan?.assignments.find((x) => x.unit_id === u.id) : undefined;
      const zone = a ? data.zones.find((z) => z.id === a.zone_id) : undefined;
      if (a && zone) {
        return {
          id: u.id, name: u.name, kind: u.kind, row: u.row, col: u.col, phase: 'en_route' as UnitPhase, target: zone.center, arrival_min: a.eta_min,
          // assigned, but arriving after the 30-minute target: shown as late, like the panel
          label: `${u.name} to ${zone.name} in ${a.eta_min} min${late.has(zone.id) ? ' (late)' : ''}`, color: late.has(zone.id) ? C.amber : C.mist,
        };
      }
      return { id: u.id, name: u.name, kind: u.kind, row: u.row, col: u.col, phase: PHASE_OF[u.status], target: null, arrival_min: null };
    });
  }

  // ---- wildlife: anomaly rings, the detected groups, tracks and usual ranges ----
  const wildlife = overlays.has('wildlife');
  const anomalies = wildlife ? p.anomalies : [];
  const herds: MapViewState['herds'] = wildlife
    ? p.anomalies.filter((a) => a.species).map((a) => ({
      id: `map-${a.id}`, species: a.species!, row: a.location.row, col: a.location.col,
      // figures mark where cameras saw the group; their number is not a head count
      group_size: Math.max(2, Math.min(6, Math.round(a.detections / 4))),
      heading_deg: a.heading_deg ?? 0, speed_m_s: 0,
      state: a.state === 'dismissed' ? 'normal' : HERD_STATE_OF[a.pattern],
      label: `${a.id}, ${shortSpecies(a.species!)}, ${STATE[a.state].label.toLowerCase()}`,
      color: a.state === 'dismissed' ? C.dim : STATE[a.state].color,
      loud: a.state === 'potential_fire' || a.state === 'verified_incident', minor: a.state === 'dismissed',
    }))
    : [];
  if (wildlife) {
    for (const a of p.anomalies) {
      const color = a.state === 'dismissed' ? C.dim : STATE[a.state].color;
      if (a.track.length > 1) lines.push({ points: a.track, color });
      if (a.baseline_range.length > 2 && a.state !== 'dismissed') lines.push({ points: a.baseline_range, color: C.amber, dashed: true, closed: true, lift: 0.18 });
    }
  }

  // ---- satellite detections: ~1 km footprints, not pins ----
  if (overlays.has('detections')) {
    for (const d of data.detections) {
      const half = Math.max(1, Math.round((d.scan_km * 1000) / GRID.cellMeters / 2));
      // same cells as the 2D footprint: rows row-half .. row+half-1, outlined on their outer edges
      const r0 = d.row - half - 0.5, r1 = d.row + half - 0.5, c0 = d.col - half - 0.5, c1 = d.col + half - 0.5;
      lines.push({ points: [[r0, c0], [r0, c1], [r1, c1], [r1, c0]], color: '#e8eaec', dashed: true, closed: true, lift: 0.35 });
    }
  }

  // ---- zones ----
  if (overlays.has('zones')) {
    const uncovered = new Set(p.plan?.uncovered_zone_ids ?? []);
    for (const z of data.zones as Zone[]) {
      const isGap = uncovered.has(z.id);
      const color = isGap ? C.red : mode === 'resources' ? C.mist : RISK_COLOR[z.peak_risk];
      for (const seg of outline(z.cells)) lines.push({ points: seg, color, lift: 0.3 });
      const by = mode === 'resources' ? p.plan?.assignments.filter((a) => a.zone_id === z.id).map((a) => data.units.find((u) => u.id === a.unit_id)?.name ?? a.unit_id) ?? [] : [];
      labels.push({
        row: z.center[0], col: z.center[1], color, loud: isGap,
        text: mode === 'resources'
          ? `${z.name}, ${isGap ? (by.length ? 'not reached within 30 min' : 'not covered') : `covered by ${by.join(', ')}`}`
          : isGap ? `${z.name}: no unit within 30 min` : `${z.name}, peak ${RISK_LABEL[z.peak_risk].toLowerCase()}`,
      });
    }
  }

  const linesKey = [
    wildlife ? `w${idOf(p.anomalies)}` : '', overlays.has('detections') ? `d${idOf(data.detections)}` : '',
    overlays.has('zones') ? `z${idOf(data.zones)}:${mode}:${idOf(p.plan)}` : '',
  ].join('|');

  const sw = out && p.scenario ? p.scenario.params : null;
  return {
    utc: new Date(Date.parse(weather.timestamp_utc) + minute * 60_000).toISOString(),
    overlay, overlayKey, fire, fireKey, spread,
    weather: {
      temperature_c: weather.temperature_c,
      relative_humidity_pct: sw ? sw.rh_pct : weather.relative_humidity_pct,
      wind_speed_m_s: sw ? sw.wind_speed_m_s : weather.wind_speed_m_s,
      wind_from_deg: sw ? sw.wind_from_deg : weather.wind_from_deg,
      soil_moisture: weather.soil_moisture_0_7cm_m3_m3,
    },
    cameras, units, anomalies, herds, lines, linesKey, labels,
  };
}
