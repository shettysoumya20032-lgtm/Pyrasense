// Types for pyrasenseDb.mjs (plain JavaScript so the project needs no Node type package).
import type { Plugin } from 'vite';

export const PRISTINE_DB: string;
export const LOCAL_DB: string;

/** Opaque handle to an open node:sqlite database. */
export interface Db { readonly __db: unique symbol }

export function iso(v: unknown): string | null;
export function dbTime(v?: number | string): string;
export function resolveDbPath(dir: string, env?: Record<string, string | undefined>): { file: string; created: boolean; upgradedFrom?: string | null; keptAs?: string };
export function revisionOf(file: string): string | null;
export function openDb(file: string, opts?: { readOnly?: boolean }): Db;
export function tableCounts(db: Db): Record<string, number>;
export function readBootstrap(db: Db, opts?: { scenarioId?: string | null; file?: string }): DbBootstrap;
export function listRuns(db: Db, limit?: number): SavedRun[];
export function listComparisons(db: Db, limit?: number): SavedComparison[];
export function saveRun(db: Db, body: unknown): { run_id: string; config_id: string };
export function saveComparison(db: Db, body: unknown): { comparison_id: string; runs: number };
export function pyrasenseDb(options?: { dir?: string }): Plugin;

export interface SavedRun {
  id: string;
  config_id: string;
  config_name: string;
  mode: 'batch' | 'interactive';
  seed: number;
  status: string;
  current_tick: number;
  total_ticks: number;
  created_at: string | null;
  finished_at: string | null;
  engine_version: string;
  final_area_ha: number | null;
  first_alert_min: number | null;
  verified_min: number | null;
  containment_min: number | null;
  frames: number;
  events: number;
}

export interface SavedComparison {
  id: string;
  config_id: string;
  config_name: string;
  name: string;
  status: string;
  created_at: string | null;
  runs: number;
}

export interface DbScenarioMeta {
  id: string;
  name: string;
  source_kind: string;
  crs: string;
  grid_rows: number;
  grid_cols: number;
  cell_size_m: number;
  center_lon: number;
  center_lat: number;
  window_start_utc: string;
  window_hours: number;
  now_index: number;
  data_start_utc: string | null;
  data_end_utc: string | null;
  sources: Record<string, { name?: string; url?: string }> | null;
}

export interface DbBootstrap {
  meta: {
    source: 'database';
    db_file: string;
    alembic_revision: string | null;
    scenario: DbScenarioMeta;
    terrain_provenance: string[];
    soil_moisture_scope: 'area-wide';
    counts: Record<string, number>;
    runs: SavedRun[];
    comparisons: SavedComparison[];
    baselines: { species: string; baseline_detections_per_day: number; method: string }[];
  };
  // Row shapes match frontend/src/types; checked again by utils/sanitize.ts on load.
  terrain: unknown[];
  shade: number[];
  weather: unknown[];
  detections: unknown[];
  anomalies: unknown[];
  devices: unknown[];
  units: unknown[];
  zones: unknown[];
  assets: unknown[];
  datasets: unknown[];
  services: unknown[];
  herds: unknown[];
  simConfigs: unknown[];
}
