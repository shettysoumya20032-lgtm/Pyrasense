// Shared mutable state of one simulation run, plus small helpers.
import type { Asset, CellRisk, Device, EvidenceItem, TerrainCell, Unit, WeatherHour, WildlifeAnomaly } from '../types';
import { PARAMS, type SpeciesParams } from './params';
import type { Fire } from './fire';
import type {
  ContainmentStatus,
  Capture, CaptureLabelKind, DisruptionRecord, DisruptionSpec, DispatchRecord, EventTone, FireAlert, HerdDef, HerdState, Ignition,
  Incident, MonitoringRequest, Policy, ReplanRecord, SatDetection, SimConfig, SimEvent, TickWeather, UnitPhase, WindShiftSpec,
} from './types';

export interface SimInputs {
  terrain: TerrainCell[];
  weather: WeatherHour[]; // hourly series, area-wide
  units: Unit[];
  devices: Device[]; // cameras only
  assets: Asset[];
  /** Herd definitions (from the database); the built-in HERDS when absent. */
  herds?: HerdDef[];
}

export interface HerdRT {
  def: HerdDef;
  idx: number;
  sp: SpeciesParams;
  row: number;
  col: number;
  prevRow: number;
  prevCol: number;
  heading: number;
  speed: number;
  state: HerdState;
  clearTicks: number;
  displacedLeft: number;
  disturbedLeft: number;
}

export interface CameraRT {
  dev: Device;
  idx: number;
  status: Device['status'];
  sampling: Device['sampling'];
  elevatedUntil: number; // tick
  saw: CaptureLabelKind | null;
}

export interface UnitRT {
  unit: Unit;
  deployable: boolean;
  phase: UnitPhase;
  from: [number, number];
  target: [number, number] | null;
  dispatchedMin: number | null;
  arrivalMin: number | null;
  lineDoneMin: number | null;
  arrivedLogged: boolean;
  doneLogged: boolean;
  /** Where the unit is at the end of the current step (it moves from `from` to `target`). */
  pos: [number, number];
  /** Minute it can leave again (cooldown, or breaking off a line). */
  availableAt: number;
  /** Lost to a disruption: kept where it is and never used again. */
  failed: boolean;
  /** The front (named after its first alert) the unit works on. */
  front: string | null;
  /** Minutes spent travelling or building after the first disruption (for the busy metric). */
  activeAfterMin: number;
}

export interface AnomalyRT {
  a: WildlifeAnomaly;
  species: string;
  createdTick: number;
  /** Truth, evaluation only: did the window at creation contain a fleeing herd? */
  createdTrue: boolean;
  contradictedSinceTick: number | null;
  alertId: string | null;
  /** First tick each nearby camera may contribute evidence from. */
  evidenceFromTick: number;
}

export type { ContainmentStatus };

export type OperatorAction =
  | { kind: 'verify_alert'; id: string; by: string; note?: string }
  | { kind: 'dismiss_alert'; id: string; by: string; reason: string }
  | { kind: 'dismiss_anomaly'; id: string; by: string; reason: string }
  | { kind: 'request_monitoring'; id: string; by: string }
  | { kind: 'disrupt'; id: string; by: string; spec: DisruptionSpec };


export interface World {
  cfg: SimConfig;
  policy: Policy;
  seed: number;
  terrain: TerrainCell[];
  series: WeatherHour[];
  assets: Asset[];
  risks: CellRisk[];
  startMs: number;
  seriesStartMs: number;
  tick: number;
  total: number;
  weather: TickWeather;
  fire: Fire;
  burning: number[];
  ignited: number;
  burned: number;
  herds: HerdRT[];
  cameras: CameraRT[];
  units: UnitRT[];
  captures: Capture[];
  requests: MonitoringRequest[];
  anomalies: AnomalyRT[];
  alerts: FireAlert[];
  incidents: Incident[];
  sat: SatDetection[];
  dispatches: DispatchRecord[];
  events: SimEvent[];
  queue: OperatorAction[];
  /** Warm-up: animals per day for each species, network-wide and per camera. */
  baselines: Record<string, number>;
  perCamera: Record<string, Record<string, number>>;
  ranges: Record<string, [number, number][][]>;
  /** Initial-attack containment progress, one entry per separate fire. */
  containment: ContainmentStatus[];
  containedFires: Map<number, number>;
  /** Every position merged into each alert, so one spreading fire stays one alert. */
  alertPoints: Map<string, [number, number][]>;
  milestone: number;
  assetsReached: string[];
  firstIgnitionMin: number | null;
  peakBurning: number;
  counters: Record<string, number>;
  /** Evidence items keyed by anomaly id + source, so one camera adds one item per stance. */
  evidenceIndex: Map<string, EvidenceItem>;
  // ---- Wind Shift ----
  /** The run's ignitions (config ones, then disruption ones). Shared with Engine.ignitions. */
  ignitions: Ignition[];
  /** Wind changes, each applying from its tick on (cumulative). */
  shifts: { fromTick: number; spec: WindShiftSpec }[];
  /** Disruptions from the config that have not happened yet. */
  scheduled: DisruptionSpec[];
  disruptions: DisruptionRecord[];
  replans: ReplanRecord[];
  /** True once the first dispatch sent units: from then on adaptive runs replan instead of dispatching. */
  planMade: boolean;
  /** Weather the current plan was made for (adaptive runs replan when it drifts). */
  planWeather: TickWeather | null;
  /** Alerts an adaptive run left to the replanner this step. */
  deferred: string[];
  unitsReassigned: number;
  evaluations: number;
  firstDisruptionMin: number | null;
  areaAtDisruption: number | null;
  assetsAtDisruption: number;
}

export const tMinOf = (w: World) => w.tick * 10;
export const utcAt = (w: World, tMin: number) => new Date(w.startMs + tMin * 60_000).toISOString();

export function emit(w: World, kind: string, tone: EventTone, text: string, extra: Partial<SimEvent> = {}) {
  w.events.push({ tick: w.tick, t_min: tMinOf(w), kind, tone, text, ...extra });
}

export function nextId(w: World, prefix: string, pad = 2): string {
  w.counters[prefix] = (w.counters[prefix] ?? 0) + 1;
  return `${prefix}-${String(w.counters[prefix]).padStart(pad, '0')}`;
}

export const cellDist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** "Gaur (Indian bison)" to "gaur"; words that come from a place keep their capital: "Asian elephant". */
export const shortSpecies = (s: string) => s.replace(/ \(.*\)$/, '').toLowerCase().replace(/\b(asian|indian|nilgiri|malabar)\b/g, (w) => w[0].toUpperCase() + w.slice(1));

export function compass8(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

/** Even-odd point-in-polygon on [row, col] vertices. */
export function inPolygon(p: [number, number], poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ri, ci] = poly[i], [rj, cj] = poly[j];
    if ((ri > p[0]) !== (rj > p[0]) && p[1] < ((cj - ci) * (p[0] - ri)) / (rj - ri) + ci) inside = !inside;
  }
  return inside;
}

export function isDaylight(w: World, tMin: number): boolean {
  const d = new Date(w.startMs + tMin * 60_000);
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  return m >= PARAMS.daylight_utc_min[0] && m < PARAMS.daylight_utc_min[1];
}
