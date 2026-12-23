// The only module that knows where data comes from. Components call these
// functions; swapping mock data for the real backend happens here alone.
import { NOW_INDEX } from '../config';
import * as mock from '../data/mock';
import type {
  Asset, Dataset, Device, FireObservation, ServiceStatus, TerrainCell, Unit, WeatherHour, WildlifeAnomaly, Zone,
} from '../types';
import { computeRisk, withPeakRisk } from '../utils/risk';
import { sanitizeData } from '../utils/sanitize';
import { runScenario, type SimParams, type ScenarioOutput } from '../utils/spread';
import type { comparisonPayload, runPayload } from '../sim/persist';
import { keepComparison, keepRun } from './browserRuns';
import { refreshSavedRuns, source, sourceInfo } from './source';

export interface Bootstrap {
  terrain: TerrainCell[];
  shade: number[];
  weather: WeatherHour[];
  detections: FireObservation[];
  anomalies: WildlifeAnomaly[];
  devices: Device[];
  units: Unit[];
  zones: Zone[];
  assets: Asset[];
  datasets: Dataset[];
  services: ServiceStatus[];
  /** What the data check repaired on load (empty for clean data). Shown on the Data page. */
  warnings: string[];
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function loadBootstrap(): Promise<Bootstrap> {
  const { raw, info } = source();
  if (info.kind === 'mock') await delay(400); // exercise the loading state
  // Every dataset goes through the same check, so data from the database (or a study area
  // of another size) is repaired and reported here instead of breaking a page later.
  const { data, warnings } = sanitizeData({
    terrain: raw.terrain, weather: raw.weather, detections: raw.detections, anomalies: raw.anomalies,
    devices: raw.devices, units: raw.units, zones: raw.zones, assets: raw.assets,
  });
  if (warnings.length) console.warn(`[data check] ${warnings.length} repair(s):\n- ${warnings.join('\n- ')}`);
  const now = data.weather[Math.min(NOW_INDEX, data.weather.length - 1)];
  return {
    ...data,
    // The database does not store a zone's peak risk; take it from the risk model at "now".
    zones: data.zones.every((z) => z.peak_risk) ? data.zones : withPeakRisk(data.zones, computeRisk(data.terrain, now)),
    shade: raw.shade && raw.shade.length === data.terrain.length ? raw.shade : mock.hillshade(data.terrain),
    datasets: raw.datasets,
    services: raw.services,
    warnings,
  };
}

export async function requestMonitoring(deviceIds: string[]): Promise<{ requested: string[]; unreachable: string[] }> {
  await delay(500);
  // Simulated: no hardware is contacted. Devices that are offline cannot accept requests.
  const all = source().raw.devices;
  const unreachable = deviceIds.filter((id) => all.find((d) => d.id === id)?.status === 'offline');
  return { requested: deviceIds.filter((id) => !unreachable.includes(id)), unreachable };
}

export async function runSimulation(
  terrain: TerrainCell[], weather: WeatherHour, units: Unit[], assets: Asset[], params: SimParams,
): Promise<ScenarioOutput> {
  await delay(450);
  const risks = computeRisk(terrain, weather);
  return runScenario(terrain, risks, units, assets, params);
}

// ---------- saving simulation results: to the database, or online in the visitor's browser ----------

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}

/** True when results can be saved (the site is showing the database, not the demo data). */
export const canSave = () => sourceInfo().savesIn !== null;
/** How the screen says it: "Run saved to the database", "Run saved in this browser". */
export const savedWhere = () => (sourceInfo().savesIn === 'browser' ? 'in this browser' : 'to the database');

export async function saveSimRun(body: unknown): Promise<{ run_id: string; config_id: string }> {
  const r = sourceInfo().savesIn === 'browser' ? keepRun(body as ReturnType<typeof runPayload>)
    : await post<{ run_id: string; config_id: string }>('/api/sim-runs', { scenario_id: sourceInfo().scenarioId, ...(body as object) });
  await refreshSavedRuns();
  return r;
}

export async function saveSimComparison(body: unknown): Promise<{ comparison_id: string; runs: number }> {
  const r = sourceInfo().savesIn === 'browser' ? keepComparison(body as ReturnType<typeof comparisonPayload>)
    : await post<{ comparison_id: string; runs: number }>('/api/sim-comparisons', { scenario_id: sourceInfo().scenarioId, ...(body as object) });
  await refreshSavedRuns();
  return r;
}
