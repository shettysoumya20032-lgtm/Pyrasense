// Checks and repairs data before the app uses it, so a dataset from another source
// (the team's database, a different study area, ESA WorldCover codes) cannot crash the
// simulation, the 2D map or the 3D view. Every repair is reported as a warning; nothing
// is silently invented. Runs on mock data too, which should produce no warnings.
import { GRID, inGrid } from '../config';
import type {
  Asset, Device, DeviceKind, FireObservation, LandCover, TerrainCell, Unit, UnitKind, WeatherHour, WildlifeAnomaly, Zone,
} from '../types';

export const LAND_COVERS: LandCover[] = ['tree', 'shrub', 'grass', 'cropland', 'built', 'bare', 'water'];

const key = (v: unknown) => String(v ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');

/** Other names for our land-cover classes, including ESA WorldCover names and codes. */
const LAND_ALIASES: Record<string, LandCover> = {
  forest: 'tree', trees: 'tree', tree_cover: 'tree', woodland: 'tree', shola: 'tree', plantation: 'tree', mangroves: 'tree', mangrove: 'tree',
  shrubland: 'shrub', shrubs: 'shrub', scrub: 'shrub', scrubland: 'shrub', bush: 'shrub',
  grassland: 'grass', grasses: 'grass', herbaceous: 'grass', meadow: 'grass', savanna: 'grass',
  herbaceous_wetland: 'grass', wetland: 'grass', moss_and_lichen: 'grass', moss: 'grass',
  crop: 'cropland', crops: 'cropland', agriculture: 'cropland', farmland: 'cropland', farm: 'cropland', tea: 'cropland',
  urban: 'built', built_up: 'built', settlement: 'built', buildings: 'built', road: 'built',
  barren: 'bare', bare_sparse_vegetation: 'bare', sparse_vegetation: 'bare', rock: 'bare', sand: 'bare', snow_and_ice: 'bare', snow: 'bare',
  permanent_water_bodies: 'water', water_body: 'water', river: 'water', lake: 'water', stream: 'water', reservoir: 'water',
  // ESA WorldCover 2021 class codes
  '10': 'tree', '20': 'shrub', '30': 'grass', '40': 'cropland', '50': 'built', '60': 'bare', '70': 'bare',
  '80': 'water', '90': 'grass', '95': 'tree', '100': 'grass',
};

const DEVICE_ALIASES: Record<string, DeviceKind> = {
  camera_trap: 'camera_trap', trap: 'camera_trap', camera: 'camera_trap', trail_camera: 'camera_trap', trailcam: 'camera_trap',
  thermal_camera: 'thermal_camera', thermal: 'thermal_camera', ir_camera: 'thermal_camera', infrared_camera: 'thermal_camera', flir: 'thermal_camera',
};

const UNIT_ALIASES: Record<string, UnitKind> = {
  engine: 'engine', fire_engine: 'engine', fire_truck: 'engine', truck: 'engine',
  water_tender: 'water_tender', tender: 'water_tender', tanker: 'water_tender', water_tanker: 'water_tender',
  hand_crew: 'hand_crew', crew: 'hand_crew', ground_crew: 'hand_crew', fire_crew: 'hand_crew',
  dozer: 'dozer', bulldozer: 'dozer',
};

export function landCoverOf(v: unknown): LandCover | null {
  const k = key(v);
  if ((LAND_COVERS as string[]).includes(k)) return k as LandCover;
  return LAND_ALIASES[k] ?? null;
}

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** Collects warnings, merging repeats of the same message into one line with a count. */
class Report {
  private counts = new Map<string, number>();
  add(msg: string, n = 1) { this.counts.set(msg, (this.counts.get(msg) ?? 0) + n); }
  list() { return [...this.counts].map(([m, n]) => (n > 1 ? `${m} (${n}×)` : m)); }
}

/** Terrain: exactly rows × cols cells in row-major order, with known land covers and finite numbers. */
export function sanitizeTerrain(input: TerrainCell[], r = new Report()): TerrainCell[] {
  const n = GRID.rows * GRID.cols;
  const out: (TerrainCell | undefined)[] = new Array(n);
  let elevSum = 0, elevN = 0, moistSum = 0, moistN = 0;
  for (const c of input ?? []) {
    if (Number.isFinite(c?.elevation_m)) { elevSum += c.elevation_m; elevN++; }
    if (Number.isFinite(c?.soil_moisture)) { moistSum += c.soil_moisture; moistN++; }
  }
  const elevMean = elevN ? elevSum / elevN : 0, moistMean = moistN ? moistSum / moistN : 0.2;
  for (const c of input ?? []) {
    if (!c || !isInt(c.row) || !isInt(c.col) || !inGrid(c.row, c.col)) { r.add(`Terrain cell outside the ${GRID.rows} × ${GRID.cols} grid ignored`); continue; }
    const k = c.row * GRID.cols + c.col;
    if (out[k]) { r.add('Duplicate terrain cell ignored'); continue; }
    let lc = landCoverOf(c.land_cover);
    if (!lc) { r.add(`Unknown land cover "${String(c.land_cover)}" treated as bare ground`); lc = 'bare'; }
    else if (lc !== c.land_cover) r.add(`Land cover "${String(c.land_cover)}" read as "${lc}"`);
    const bad = !Number.isFinite(c.elevation_m) || !Number.isFinite(c.slope_deg) || !Number.isFinite(c.aspect_deg) || !Number.isFinite(c.soil_moisture);
    if (bad) r.add('Terrain cell with a missing or invalid number filled with a default');
    out[k] = {
      row: c.row, col: c.col,
      elevation_m: num(c.elevation_m, elevMean),
      slope_deg: Math.min(90, Math.max(0, num(c.slope_deg, 0))),
      aspect_deg: ((num(c.aspect_deg, 0) % 360) + 360) % 360,
      land_cover: lc,
      tree_fraction: clamp01(num(c.tree_fraction, lc === 'tree' ? 0.7 : 0)),
      shrub_fraction: clamp01(num(c.shrub_fraction, lc === 'shrub' ? 0.6 : 0)),
      grass_fraction: clamp01(num(c.grass_fraction, lc === 'grass' ? 0.8 : 0)),
      soil_moisture: Math.max(0, num(c.soil_moisture, moistMean)),
    };
  }
  let missing = 0;
  for (let k = 0; k < n; k++) {
    if (out[k]) continue;
    missing++;
    out[k] = {
      row: Math.floor(k / GRID.cols), col: k % GRID.cols, elevation_m: elevMean, slope_deg: 0, aspect_deg: 0,
      land_cover: 'bare', tree_fraction: 0, shrub_fraction: 0, grass_fraction: 0, soil_moisture: moistMean,
    };
  }
  if (missing) r.add(`${missing} of ${n} terrain cells missing; filled as flat bare ground at the mean elevation`);
  return out as TerrainCell[];
}

export function sanitizeWeather(input: WeatherHour[], r = new Report()): WeatherHour[] {
  const rows = (input ?? []).filter((w) => w && !Number.isNaN(Date.parse(w.timestamp_utc)));
  if (rows.length < (input?.length ?? 0)) r.add('Weather hour without a valid timestamp dropped', (input?.length ?? 0) - rows.length);
  if (!rows.length) throw new Error('No usable weather data: at least one hour with a valid timestamp is needed.');
  rows.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc));
  const fields = ['temperature_c', 'relative_humidity_pct', 'precipitation_previous_hour_mm', 'wind_speed_m_s', 'wind_from_deg', 'soil_moisture_0_7cm_m3_m3'] as const;
  const defaults = { temperature_c: 25, relative_humidity_pct: 50, precipitation_previous_hour_mm: 0, wind_speed_m_s: 2, wind_from_deg: 270, soil_moisture_0_7cm_m3_m3: 0.2 };
  let prev = defaults as Record<(typeof fields)[number], number>;
  return rows.map((w) => {
    const o = { ...w };
    for (const f of fields) {
      if (!Number.isFinite(o[f])) { r.add(`Weather "${f}" missing; previous hour used`); o[f] = prev[f]; }
    }
    o.relative_humidity_pct = Math.min(100, Math.max(0, o.relative_humidity_pct));
    o.wind_speed_m_s = Math.max(0, o.wind_speed_m_s);
    o.wind_from_deg = ((o.wind_from_deg % 360) + 360) % 360;
    prev = o;
    return o;
  });
}

export function sanitizeDevices(input: Device[], r = new Report()): Device[] {
  const out: Device[] = [];
  for (const d of input ?? []) {
    const kind = DEVICE_ALIASES[key(d?.kind)];
    // The product is cameras-only; other sensors are not used anywhere in the app.
    if (!kind) { r.add(`Device "${d?.id}" of kind "${String(d?.kind)}" is not a camera and was left out`); continue; }
    if (!isInt(d.row) || !isInt(d.col) || !inGrid(d.row, d.col)) { r.add(`Camera "${d.id}" outside the study area left out`); continue; }
    if (kind !== d.kind) r.add(`Device kind "${String(d.kind)}" read as "${kind}"`);
    out.push({ ...d, kind });
  }
  return out;
}

export function sanitizeUnits(input: Unit[], r = new Report()): Unit[] {
  return (input ?? []).filter(Boolean).map((u) => {
    let kind = UNIT_ALIASES[key(u.kind)];
    if (!kind) { r.add(`Unit "${u.id}" has unknown kind "${String(u.kind)}"; treated as a fire engine`); kind = 'engine'; }
    else if (kind !== u.kind) r.add(`Unit kind "${String(u.kind)}" read as "${kind}"`);
    let { row, col } = u;
    if (!Number.isFinite(row) || !Number.isFinite(col)) { r.add(`Unit "${u.id}" has no position; placed at the grid centre`); row = GRID.rows / 2; col = GRID.cols / 2; }
    if (!inGrid(row, col)) {
      r.add(`Unit "${u.id}" stationed outside the study area; moved to the nearest edge cell`);
      row = Math.min(GRID.rows - 1, Math.max(0, row)); col = Math.min(GRID.cols - 1, Math.max(0, col));
    }
    return { ...u, kind, row: Math.round(row), col: Math.round(col), speed_kmh: Math.max(1, num(u.speed_kmh, 20)), cooldown_min: Math.max(0, num(u.cooldown_min, 0)) };
  });
}

/** Whole cells inside the grid, without duplicates. Fractional positions are rounded (and reported). */
function keepCells(cells: [number, number][], r: Report, what: string): [number, number][] {
  const seen = new Set<number>(), out: [number, number][] = [];
  let rounded = 0;
  for (const p of cells ?? []) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    const a = Math.round(p[0]), b = Math.round(p[1]);
    if (a !== p[0] || b !== p[1]) rounded++;
    if (!inGrid(a, b) || seen.has(a * GRID.cols + b)) continue;
    seen.add(a * GRID.cols + b);
    out.push([a, b]);
  }
  if (rounded) r.add(`${what} had cell positions that were not whole numbers; rounded`);
  return out;
}

export function sanitizeAssets(input: Asset[], r = new Report()): Asset[] {
  const out: Asset[] = [];
  for (const a of input ?? []) {
    const cells = keepCells(a?.cells, r, `Place "${a?.name}"`);
    if (cells.length < (a?.cells?.length ?? 0)) r.add(`Place "${a?.name}" partly outside the study area (or repeated cells); those cells dropped`);
    if (!cells.length) { r.add(`Place "${a?.name}" has no cells inside the study area and was left out`); continue; }
    out.push({ ...a, cells });
  }
  return out;
}

export function sanitizeZones(input: Zone[], r = new Report()): Zone[] {
  const out: Zone[] = [];
  for (const z of input ?? []) {
    const cells = keepCells(z?.cells, r, `Zone "${z?.name}"`);
    if (!cells.length) { r.add(`Zone "${z?.name}" outside the study area left out`); continue; }
    const center: [number, number] = inGrid(Math.floor(z.center?.[0]), Math.floor(z.center?.[1])) ? z.center : cells[Math.floor(cells.length / 2)];
    out.push({ ...z, cells, center });
  }
  return out;
}

export function sanitizePoints<T extends { row: number; col: number }>(input: T[], what: string, r = new Report()): T[] {
  const out = (input ?? []).filter((p) => p && isInt(p.row) && isInt(p.col) && inGrid(p.row, p.col));
  if (out.length < (input?.length ?? 0)) r.add(`${what} outside the study area left out`, (input?.length ?? 0) - out.length);
  return out;
}

export function sanitizeAnomalies(input: WildlifeAnomaly[], r = new Report()): WildlifeAnomaly[] {
  const out = (input ?? []).filter((a) => a?.location && inGrid(Math.floor(a.location.row), Math.floor(a.location.col)));
  if (out.length < (input?.length ?? 0)) r.add('Wildlife anomaly outside the study area left out', (input?.length ?? 0) - out.length);
  return out;
}

export interface Sanitizable {
  terrain: TerrainCell[];
  weather: WeatherHour[];
  devices: Device[];
  units: Unit[];
  assets: Asset[];
  zones: Zone[];
  detections: FireObservation[];
  anomalies: WildlifeAnomaly[];
}

/** Check and repair a whole dataset. Returns the repaired copy and a list of what changed. */
export function sanitizeData<T extends Sanitizable>(d: T): { data: T; warnings: string[] } {
  const r = new Report();
  const data = {
    ...d,
    terrain: sanitizeTerrain(d.terrain, r),
    weather: sanitizeWeather(d.weather, r),
    devices: sanitizeDevices(d.devices, r),
    units: sanitizeUnits(d.units, r),
    assets: sanitizeAssets(d.assets, r),
    zones: sanitizeZones(d.zones, r),
    detections: sanitizePoints(d.detections, 'Fire detection', r),
    anomalies: sanitizeAnomalies(d.anomalies, r),
  };
  return { data, warnings: r.list() };
}
