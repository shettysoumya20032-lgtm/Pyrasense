// Where the website's data comes from: the SQLite database (through the local web server,
// see server/pyrasenseDb.mjs), a copy of its contents inside the build (the online version, see
// server/online.mjs) or, if neither is available, the built-in demo generator.
// Loaded once in main.tsx before the rest of the app is imported, so the study-area size
// and time window from the database apply to every module.
import { applyStudyArea, DATA_SOURCE, GRID_OVERRIDDEN } from '../config';
import * as mock from '../data/mock';
import type { HerdDef, SimConfig } from '../sim/types';
import type {
  Asset, Dataset, Device, FireObservation, ServiceStatus, TerrainCell, Unit, WeatherHour, WildlifeAnomaly, Zone,
} from '../types';
import type { DbBootstrap, SavedComparison, SavedRun } from '../../server/pyrasenseDb.mjs';
import { browserRuns } from './browserRuns';

export type { SavedComparison, SavedRun } from '../../server/pyrasenseDb.mjs';

export interface RawData {
  terrain: TerrainCell[];
  weather: WeatherHour[];
  detections: FireObservation[];
  anomalies: WildlifeAnomaly[];
  devices: Device[];
  units: Unit[];
  /** peak_risk may be missing (null) in database zones; services/api.ts fills it in. */
  zones: Zone[];
  assets: Asset[];
  datasets: Dataset[];
  services: ServiceStatus[];
  /** Per-cell hillshade from the database; null means compute it from the terrain. */
  shade: number[] | null;
}

export interface SourceInfo {
  kind: 'database' | 'mock';
  /** Where finished runs are kept: in the database, or in the visitor's browser when there is no server (online version). */
  savesIn: 'database' | 'browser' | null;
  /** Why the demo data is used (only when kind is 'mock'). */
  reason: string | null;
  dbFile: string | null;
  alembicRevision: string | null;
  scenarioId: string | null;
  scenarioName: string | null;
  /** Real landscape inputs ('observed') or generated ones ('simulated'). */
  terrainReal: boolean;
  elevationSource: string | null;
  landCoverSource: string | null;
  soilMoistureAreaWide: boolean;
  herds: HerdDef[] | null;
  simConfigs: (SimConfig & { from_database?: boolean })[];
  counts: Record<string, number>;
  runs: SavedRun[];
  comparisons: SavedComparison[];
}

let state: { raw: RawData; info: SourceInfo } | null = null;

function mockState(reason: string): { raw: RawData; info: SourceInfo } {
  return {
    raw: {
      terrain: mock.generateTerrain(), weather: mock.generateWeather(), detections: mock.generateDetections(),
      anomalies: mock.generateAnomalies(), devices: mock.generateDevices(), units: mock.generateUnits(),
      zones: mock.generateZones(), assets: mock.generateAssets(), datasets: mock.generateDatasets(),
      services: mock.generateServices(), shade: null,
    },
    info: {
      kind: 'mock', savesIn: null, reason, dbFile: null, alembicRevision: null, scenarioId: null, scenarioName: null,
      terrainReal: false, elevationSource: null, landCoverSource: null, soilMoistureAreaWide: false,
      herds: null, simConfigs: [], counts: {}, runs: [], comparisons: [],
    },
  };
}

/** From the local web server, which reads the database. */
async function fromServer(): Promise<DbBootstrap> {
  const r = await fetch('/api/bootstrap', { cache: 'no-store' });
  const body = (await r.json().catch(() => null)) as (DbBootstrap & { error?: string }) | null;
  if (!r.ok || !body || !body.meta) throw new Error(body?.error ?? `HTTP ${r.status}`);
  return body;
}

/** From the build itself: the online version carries a copy of the database's contents. */
async function fromBuild(): Promise<DbBootstrap> {
  const { default: body } = await import('virtual:pyrasense-snapshot');
  if (!body) throw new Error('this build carries no data');
  return { ...body, meta: { ...body.meta, runs: browserRuns().runs, comparisons: browserRuns().comparisons } };
}

/** Fetches the database once. Never throws: on failure the demo data is used, and the reason is shown. */
export async function loadSource(): Promise<void> {
  if (state) return;
  if (DATA_SOURCE === 'mock') { state = mockState('VITE_DATA_SOURCE=mock is set'); return; }
  if (GRID_OVERRIDDEN) { state = mockState('A test grid (?grid=) is open; the database grid does not fit it'); return; }
  try {
    const body = DATA_SOURCE === 'online' ? await fromBuild() : await fromServer();
    const sc = body.meta.scenario;
    const km = (sc.grid_rows * sc.cell_size_m) / 1000;
    applyStudyArea({
      rows: sc.grid_rows, cols: sc.grid_cols, cellMeters: sc.cell_size_m, center: [sc.center_lon, sc.center_lat],
      label: `${sc.name.split(',')[0]}, ${Number.isInteger(km) ? km : km.toFixed(1)} km square`,
      windowStartUtc: sc.window_start_utc, windowHours: (body.weather as unknown[]).length || sc.window_hours, nowIndex: sc.now_index,
    });
    const src = sc.sources ?? {};
    state = {
      raw: {
        terrain: body.terrain as TerrainCell[], weather: body.weather as WeatherHour[], detections: body.detections as FireObservation[],
        anomalies: body.anomalies as WildlifeAnomaly[], devices: body.devices as Device[], units: body.units as Unit[],
        zones: body.zones as Zone[], assets: body.assets as Asset[], datasets: body.datasets as Dataset[],
        services: body.services as ServiceStatus[],
        shade: Array.isArray(body.shade) && body.shade.length === body.terrain.length ? body.shade : null,
      },
      info: {
        kind: 'database', savesIn: DATA_SOURCE === 'online' ? 'browser' : 'database', reason: null, dbFile: body.meta.db_file, alembicRevision: body.meta.alembic_revision,
        scenarioId: sc.id, scenarioName: sc.name,
        terrainReal: body.meta.terrain_provenance.every((p) => p === 'observed'),
        elevationSource: src.elevation?.name ?? null,
        landCoverSource: src.land_cover?.name ?? src.landcover?.name ?? null,
        soilMoistureAreaWide: body.meta.soil_moisture_scope === 'area-wide',
        herds: (body.herds as HerdDef[]).length ? (body.herds as HerdDef[]) : null,
        simConfigs: body.simConfigs as SimConfig[],
        counts: body.meta.counts, runs: body.meta.runs, comparisons: body.meta.comparisons,
      },
    };
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    state = mockState(DATA_SOURCE === 'online'
      ? `The site's data could not be loaded (${why}). Check the connection and reload the page.`
      : `The database could not be reached (${why}). Start the site with "npm run dev" or "npm run preview".`);
    console.warn(`[data] ${state.info.reason}`);
  }
}

export function source(): { raw: RawData; info: SourceInfo } {
  return (state ??= mockState('Data was requested before it was loaded'));
}

export const sourceInfo = () => source().info;

/** Re-reads the list of saved runs (after a save). */
export async function refreshSavedRuns(): Promise<void> {
  const s = source();
  if (s.info.kind !== 'database') return;
  if (s.info.savesIn === 'browser') { Object.assign(s.info, browserRuns()); return; }
  try {
    const r = await fetch('/api/sim-runs', { cache: 'no-store' });
    if (!r.ok) return;
    const j = (await r.json()) as { runs: SavedRun[]; comparisons: SavedComparison[] };
    s.info.runs = j.runs;
    s.info.comparisons = j.comparisons;
  } catch { /* the list is informational */ }
}
