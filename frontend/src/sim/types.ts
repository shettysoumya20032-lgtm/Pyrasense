// Types for the PYRASENSE simulation engine (Part S of docs/PYRASENSE_HANDOFF.md).
// Everything the engine produces is synthetic: provenance is always 'simulated'.
import type { Device, UnitKind, WildlifeAnomaly } from '../types';

export type Signal = 'satellite' | 'camera' | 'wildlife';
export type Strategy = 'baseline' | 'optimised' | 'none';

export interface Policy {
  /** Which detection pathways may raise fire alerts (cameras and satellites always operate). */
  signals: Signal[];
  /** Ask nearby cameras for a closer look as soon as a wildlife anomaly appears. */
  auto_request_monitoring: boolean;
  operator: {
    /** true = a written policy verifies and dismisses; false = you do it in the UI. */
    auto: boolean;
    verify_delay_min: number;
    dismiss_contradicted: boolean;
  };
  dispatch_on: 'verified_incident' | 'potential_fire';
  strategy: Strategy;
  /**
   * Wind Shift mission. 'none' (the original strategy): the first plan stands and only idle units go to new
   * alerts. 'adaptive': units are re-planned across all known fronts after a disruption, a new alert or a
   * large wind change (sim/replan.ts). Default 'none'.
   */
  replan?: ReplanMode;
}

export type ReplanMode = 'none' | 'adaptive';

/** A change to the wind from a given moment on. Give one of shift_deg / wind_from_deg, and of wind_speed_m_s / speed_factor. */
export interface WindShiftSpec {
  shift_deg?: number;
  wind_from_deg?: number;
  wind_speed_m_s?: number;
  speed_factor?: number;
  relative_humidity_pct?: number;
}

/** Something that hits a running simulation without restarting it (Wind Shift mission). */
export interface DisruptionSpec {
  /** Minutes after the run starts (a multiple of 10); applies at the start of the next step. Absent for live ones. */
  at_min?: number;
  wind?: WindShiftSpec;
  unit_failures?: string[];
  ignitions?: { row: number; col: number }[];
  note?: string;
}

interface WeatherBrief { wind_from_deg: number; wind_speed_m_s: number; relative_humidity_pct: number; }

export interface DisruptionRecord {
  id: string;
  tick: number;
  t_min: number;
  source: 'scheduled' | 'operator';
  actor: string;
  note: string | null;
  wind: { spec: WindShiftSpec; before: WeatherBrief; after: WeatherBrief; cells_retimed: number } | null;
  unit_failures: { unit_id: string; was: UnitPhase; line_cells_kept: number; line_cells_dropped: number }[];
  ignitions: { row: number; col: number; at_min: number }[];
  replan_id: string | null;
}

/** One separate, reported fire the planner works on. */
export interface FrontView {
  id: string;
  label: string;
  alert_ids: string[];
  active_cells: number;
  centroid: [number, number];
  units: string[];
  forecast_new_ha?: number;
}

export interface ReplanAssignment {
  unit_id: string;
  unit_name: string;
  from: 'idle' | 'reassigned';
  front: string;
  front_label: string;
  target: [number, number];
  eta_min: number;
  arrival_min: number;
  gain_ha: number;
  reason: string;
}

export interface ReplanRecord {
  replan_id: string;
  tick: number;
  t_min: number;
  reasons: string[];
  weather: WeatherBrief;
  fronts: FrontView[];
  assignments: ReplanAssignment[];
  kept: string[];
  horizon_min: number;
  /** Forecasts over the horizon, not outcomes. cost = new_ha + asset penalty x newly threatened assets. */
  before: { cost: number; new_ha: number; assets_threatened: string[] };
  after: { cost: number; new_ha: number; assets_threatened: string[] };
  evaluations: number;
  /** Wall-clock time of this replan in the browser. Never fed back into the simulation. */
  elapsed_ms: number;
}

export interface Ignition { row: number; col: number; at_min: number; }

export type DisturbanceKind = 'human' | 'predator' | 'weather';
export interface Disturbance {
  kind: DisturbanceKind;
  row: number;
  col: number;
  radius_m: number;
  at_min: number;
  duration_min: number;
}

export interface WeatherOverride {
  wind_speed_m_s?: number;
  wind_from_deg?: number;
  relative_humidity_pct?: number;
  temperature_c?: number;
}

export interface SimConfig {
  id: string;
  name: string;
  description: string;
  /** What this scenario is meant to test, in one line. */
  tests: string;
  start_utc: string;
  duration_min: number;
  ignitions: Ignition[];
  disturbances: Disturbance[];
  weather: WeatherOverride | null; // null = use the hourly series
  unit_overrides: Record<string, { status: 'available' | 'unavailable' | 'cooldown' }>;
  camera_overrides: Record<string, { status: Device['status'] }>;
  policy: Policy;
  seed: number;
  /** Scheduled disruptions (Wind Shift mission). */
  disruptions?: DisruptionSpec[];
}

export interface HerdDef {
  id: string;
  species: string;
  group_size: number;
  home: [number, number]; // cell units, fractional
  range: [number, number][]; // polygon [row, col]
}

export type HerdState = 'normal' | 'fleeing' | 'displaced' | 'disturbed' | 'aggregated';

export interface TickWeather {
  temperature_c: number;
  relative_humidity_pct: number;
  wind_speed_m_s: number;
  wind_from_deg: number;
  soil_moisture: number;
}

// ---------- things the engine records ----------

export type CaptureLabelKind = 'species' | 'fire_sign' | 'hot_spot' | 'object' | 'clear';

export interface Capture {
  id: string;
  tick: number;
  t_min: number;
  camera_id: string;
  camera_kind: Device['kind'];
  label: string; // species name, 'smoke', 'hot_spot', 'person', 'vehicle', 'clear'
  label_kind: CaptureLabelKind;
  confidence: number;
  count: number | null;
  heading_deg: number | null;
  max_temp_c: number | null;
  background_temp_c: number | null;
  /** Where the camera places what it saw (fire signs: nearest burning cell). */
  located: [number, number] | null;
  /** Truth, for evaluation only. The detector never reads these. */
  truth_herd_id: string | null;
  truth_herd_state: HerdState | null;
}

export type RequestStatus = 'pending' | 'acknowledged' | 'unreachable' | 'timed_out' | 'completed';
export interface MonitoringRequest {
  id: string;
  tick: number;
  anomaly_id: string;
  camera_id: string;
  requested_by: 'system' | 'operator';
  status: RequestStatus;
  resolved_tick: number | null;
}

export interface SatDetection {
  id: string;
  tick: number;
  t_min: number;
  utc: string;
  satellite: 'Terra' | 'Aqua';
  row: number;
  col: number;
  footprint: [number, number, number, number]; // r0, c0, r1, c1 inclusive
  confidence_pct: number;
  frp_mw: number;
}

export type AlertSource = 'wildlife_anomaly' | 'camera' | 'thermal' | 'satellite';
export type AlertState = 'potential_fire' | 'verified_incident' | 'dismissed';

export interface FireAlert {
  id: string;
  source_kind: AlertSource;
  anomaly_id: string | null;
  source_ref: string; // capture id, satellite detection id or anomaly id
  row: number;
  col: number;
  raised_tick: number;
  raised_min: number;
  state: AlertState;
  resolved_min: number | null;
  resolved_by: string | null;
  dismiss_reason: string | null;
  incident_id: string | null;
  summary: string;
}

export interface Incident {
  id: string;
  alert_id: string;
  row: number;
  col: number;
  verified_min: number;
  verified_by: string;
}

export interface DispatchRecord {
  incident_or_alert: string;
  unit_id: string;
  unit_name: string;
  unit_kind: UnitKind;
  from: [number, number];
  target: [number, number];
  dispatched_min: number;
  arrival_min: number; // absolute minutes since run start
  half_len: number;
  build_min_per_cell: number;
  axis_deg: number;
  reason: string;
  strategy: Strategy;
}

export type EventTone = 'fire' | 'wildlife' | 'camera' | 'satellite' | 'alert' | 'operator' | 'unit' | 'info';
export interface SimEvent {
  tick: number;
  t_min: number;
  kind: string;
  tone: EventTone;
  text: string;
  entity_id?: string;
  row?: number;
  col?: number;
}

// ---------- per-tick snapshot for playback ----------

export interface HerdView {
  id: string;
  species: string;
  group_size: number;
  row: number;
  col: number;
  heading_deg: number;
  speed_m_s: number;
  state: HerdState;
}

export type UnitPhase = 'standby' | 'unavailable' | 'cooldown' | 'en_route' | 'building_line' | 'holding';
export interface UnitView {
  id: string;
  name: string;
  kind: UnitKind;
  row: number;
  col: number;
  phase: UnitPhase;
  target: [number, number] | null;
  arrival_min: number | null;
  /** Lost to a disruption: never used again. */
  failed?: boolean;
  /** The front this unit works on, when it has one. */
  front?: string | null;
}

export interface CameraView {
  id: string;
  kind: Device['kind'];
  row: number;
  col: number;
  status: Device['status'];
  sampling: Device['sampling'];
  /** What it captured in this tick, if anything. */
  saw: CaptureLabelKind | null;
}

/** One separate fire and how close the units on it are to containing it. */
export interface ContainmentStatus {
  /** A cell of the fire, used to tell fires apart. */
  anchor: number;
  area_ha: number;
  perimeter_m: number;
  line_m: number;
  units: string[];
  contained_min: number | null;
}

export interface Frame {
  tick: number;
  t_min: number;
  utc: string;
  weather: TickWeather;
  burning_ha: number;
  burned_ha: number;
  line_cells: number;
  herds: HerdView[];
  units: UnitView[];
  cameras: CameraView[];
  anomalies: WildlifeAnomaly[];
  alerts: FireAlert[];
  incidents: Incident[];
  fires: ContainmentStatus[];
  sat_count: number;
  event_count: number;
  /** Reported fires being worked on (connected burning areas near a known alert). */
  fronts: FrontView[];
  disruption_count: number;
  replan_count: number;
}

export type MetricKey =
  | 'first_wildlife_anomaly_min'
  | 'first_true_anomaly_min'
  | 'first_camera_fire_sign_min'
  | 'first_thermal_hot_spot_min'
  | 'first_satellite_detection_min'
  | 'first_alert_min'
  | 'verified_min'
  | 'detection_lead_vs_satellite_min'
  | 'first_unit_arrival_min'
  | 'containment_min'
  | 'final_area_ha'
  | 'peak_burning_ha'
  | 'assets_reached'
  | 'high_risk_burned'
  | 'false_anomalies'
  | 'false_anomalies_dismissed'
  | 'false_alerts'
  | 'monitoring_requests'
  | 'unreachable_requests'
  // Wind Shift: null when the run had no disruption
  | 'first_disruption_min'
  | 'area_at_disruption_ha'
  | 'area_added_after_disruption_ha'
  | 'assets_reached_after_disruption'
  | 'units_failed'
  | 'replans'
  | 'units_reassigned'
  | 'replan_evaluations'
  | 'unit_busy_after_disruption_pct'
  | 'fronts_planned_max';

export type Metrics = Record<MetricKey, number | null>;

export interface RunSummary {
  config_id: string;
  seed: number;
  policy: Policy;
  metrics: Metrics;
  first_alert_source: AlertSource | null;
  assets_reached_names: string[];
}
