// Shared data types. The first group mirrors the CSV columns written by
// scripts/prepare_public_data.py; the rest are DRAFT shapes that the
// backend contract must confirm before real integration.

export type Provenance = 'observed' | 'historical' | 'modelled' | 'simulated';
export type RiskClass = 'low' | 'moderate' | 'high' | 'critical';
export type Confidence = 'low' | 'medium' | 'high';
export type LandCover = 'tree' | 'shrub' | 'grass' | 'cropland' | 'built' | 'bare' | 'water';

export interface TerrainCell {
  row: number; // 0..63, rows run south
  col: number; // 0..63, cols run east
  elevation_m: number;
  slope_deg: number;
  aspect_deg: number;
  land_cover: LandCover;
  tree_fraction: number;
  shrub_fraction: number;
  grass_fraction: number;
  soil_moisture: number; // m3/m3, modelled, NOT fuel moisture
}

export interface WeatherHour {
  timestamp_utc: string;
  temperature_c: number;
  relative_humidity_pct: number;
  precipitation_previous_hour_mm: number;
  wind_speed_m_s: number;
  wind_from_deg: number;
  soil_moisture_0_7cm_m3_m3: number;
}

export interface FireObservation {
  id: string;
  timestamp_utc: string;
  latitude: number;
  longitude: number;
  row: number;
  col: number;
  satellite: string;
  confidence_pct: number;
  frp_mw: number;
  scan_km: number;
  track_km: number;
  provenance: Provenance;
}

// ---------- DRAFT: needs backend sign-off ----------
export type RiskFactor = 'fuel' | 'slope' | 'weather' | 'moisture';

export interface CellRisk {
  row: number;
  col: number;
  risk: RiskClass;
  score: number; // 0..1 ignition likelihood index
  confidence: Confidence;
  factors: Record<RiskFactor, number>; // contribution share, sums to 1
  provenance: Provenance;
}

export type EventState =
  | 'detected'
  | 'investigating'
  | 'corroborated'
  | 'dismissed'
  | 'potential_fire'
  | 'verified_incident';

export type EvidenceKind = 'movement' | 'camera' | 'thermal' | 'satellite';

export interface EvidenceItem {
  id: string;
  source: string;
  kind: EvidenceKind;
  provenance: Provenance;
  timestamp_utc: string;
  confidence: number; // 0..1
  stance: 'supports' | 'contradicts' | 'neutral';
  summary: string;
}

export interface InvestigationStep {
  step: number; // 1..7
  label: string;
  status: 'done' | 'active' | 'pending' | 'skipped';
  at_utc: string | null;
  actor: 'system' | 'operator' | 'operator_policy' | null;
  note?: string;
}

export interface WildlifeAnomaly {
  id: string;
  title: string;
  state: EventState;
  provenance: Provenance;
  species: string | null;
  species_confidence: number | null;
  detections: number;
  baseline_detections_per_day: number;
  heading_deg: number | null;
  speed_m_s: number | null;
  anomaly_score: number; // 0..1
  pattern: 'displacement' | 'aggregation' | 'direction_change' | 'activity_spike';
  location: { row: number; col: number };
  last_seen_utc: string;
  track: [number, number][]; // [row, col] path
  baseline_range: [number, number][]; // polygon in [row, col]
  nearby_device_ids: string[];
  evidence: EvidenceItem[];
  log: InvestigationStep[];
}

export type DeviceKind = 'camera_trap' | 'thermal_camera';
export type DeviceStatus = 'online' | 'idle' | 'no_response' | 'offline';

export interface Device {
  id: string;
  kind: DeviceKind;
  row: number;
  col: number;
  status: DeviceStatus;
  battery_pct: number | null;
  last_packet_utc: string;
  sampling: 'normal' | 'requested' | 'elevated';
  provenance: Provenance;
}

export type UnitKind = 'engine' | 'water_tender' | 'hand_crew' | 'dozer';
export type UnitStatus = 'available' | 'assigned' | 'en_route' | 'cooldown' | 'unavailable';

export interface Unit {
  id: string;
  name: string;
  kind: UnitKind;
  row: number;
  col: number;
  status: UnitStatus;
  capacity: string;
  speed_kmh: number;
  cooldown_min: number;
  limitation: string;
  provenance: Provenance;
}

export interface Zone {
  id: string;
  name: string;
  cells: [number, number][];
  center: [number, number];
  peak_risk: RiskClass;
  asset: string | null;
}

export interface Assignment {
  unit_id: string;
  zone_id: string;
  eta_min: number;
  rationale: string;
  next_best: { unit_id: string; eta_min: number } | null;
}

export interface AllocationPlan {
  id: string;
  name: string;
  description: string;
  assignments: Assignment[];
  uncovered_zone_ids: string[];
  coverage_30min_pct: number;
}

export interface Asset {
  id: string;
  name: string;
  kind: 'settlement' | 'habitat' | 'infrastructure';
  cells: [number, number][];
}

export interface Dataset {
  id: string;
  name: string;
  source: string;
  provenance: Provenance;
  timestamp: string;
  crs: string;
  units: string;
  validation: 'valid' | 'warnings' | 'invalid' | 'not_loaded';
  missing: string;
  note: string;
}

export interface ServiceStatus {
  name: string;
  kind: 'api' | 'model' | 'feed';
  status: 'connected' | 'mock' | 'not_connected' | 'degraded';
  detail: string;
}

export type ModeId = 'control' | 'wildlife' | 'fire' | 'resources' | 'scenario' | 'simulation' | 'data';

export type LayerId =
  | 'risk'
  | 'confidence'
  | 'landcover'
  | 'elevation'
  | 'slope'
  | 'moisture'
  | 'detections'
  | 'wildlife'
  | 'devices'
  | 'units'
  | 'assets'
  | 'zones';
