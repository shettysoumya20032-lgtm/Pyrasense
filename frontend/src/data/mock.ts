// Synthetic demonstration data. Everything here is generated locally and is
// tagged provenance: 'simulated'. None of it is an observation.
import type {
  Asset, Dataset, Device, EvidenceItem, FireObservation, InvestigationStep, LandCover,
  ServiceStatus, TerrainCell, Unit, WeatherHour, WildlifeAnomaly, Zone,
} from '../types';
import { GRID, HOURS } from '../config';
import { cellCenter } from '../utils/geo';
import { isoAtHour } from '../utils/format';

// ---------- deterministic noise ----------
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNoise(seed: number) {
  const rand = mulberry32(seed);
  const size = 256;
  // Fisher–Yates: identical on every JS engine (a random sort comparator is not).
  const perm = Array.from({ length: size }, (_, i) => i);
  for (let i = size - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
  const vals = Array.from({ length: size }, () => rand());
  const lattice = (x: number, y: number) => vals[perm[(perm[x & 255] + y) & 255]];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const value = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = smooth(x - xi), yf = smooth(y - yi);
    const a = lattice(xi, yi), b = lattice(xi + 1, yi);
    const c = lattice(xi, yi + 1), d = lattice(xi + 1, yi + 1);
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
  };
  return (x: number, y: number, octaves = 4) => {
    let amp = 1, freq = 1, sum = 0, norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * value(x * freq, y * freq);
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return sum / norm;
  };
}

const n1 = makeNoise(11);
const n2 = makeNoise(29);
const n3 = makeNoise(47);

const riverCol = (row: number) => 14 + 7 * Math.sin(row / 9) + row * 0.12;
const SETTLEMENT: [number, number] = [52, 49];

// ---------- terrain ----------
export function generateTerrain(): TerrainCell[] {
  const elev: number[][] = [];
  for (let r = 0; r < GRID.rows; r++) {
    elev.push([]);
    for (let c = 0; c < GRID.cols; c++) {
      const ridge = Math.max(0, 1 - Math.abs((c - r * 0.55) - 30) / 26); // NE-trending ridge
      const valley = Math.exp(-((c - riverCol(r)) ** 2) / 40);
      const e = 880 + 420 * n1(c / 18, r / 18) + 330 * ridge - 140 * valley + 40 * n2(c / 5, r / 5);
      elev[r].push(e);
    }
  }
  const cells: TerrainCell[] = [];
  for (let r = 0; r < GRID.rows; r++) {
    for (let c = 0; c < GRID.cols; c++) {
      const e = elev[r][c];
      const dzdx = (elev[r][Math.min(c + 1, GRID.cols - 1)] - elev[r][Math.max(c - 1, 0)]) / 200;
      const dzdy = (elev[Math.max(r - 1, 0)][c] - elev[Math.min(r + 1, GRID.rows - 1)][c]) / 200; // north positive
      const slope = (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI;
      const aspect = ((Math.atan2(-dzdx, -dzdy) * 180) / Math.PI + 360) % 360; // direction slope faces
      const distRiver = Math.abs(c - riverCol(r));
      const distTown = Math.hypot(r - SETTLEMENT[0], c - SETTLEMENT[1]);
      const m = n3(c / 9, r / 9);
      let lc: LandCover;
      if (distRiver < 0.9) lc = 'water';
      else if (distTown < 3.2) lc = 'built';
      else if (distTown < 7.5 && m > 0.38) lc = 'cropland';
      else if (e > 1330 && m < 0.62) lc = 'grass';
      else if (distRiver < 4 || m > 0.56) lc = 'tree';
      else if (m > 0.42) lc = 'shrub';
      else if (slope > 26 && m < 0.3) lc = 'bare';
      else lc = 'grass';
      const mix = 0.55 + 0.4 * n2(c / 4 + 9, r / 4 + 3);
      const frac = { tree: 0, shrub: 0, grass: 0 };
      if (lc === 'tree' || lc === 'shrub' || lc === 'grass') {
        frac[lc] = mix;
        const others = (['tree', 'shrub', 'grass'] as const).filter((k) => k !== lc);
        frac[others[0]] = (1 - mix) * 0.6;
        frac[others[1]] = (1 - mix) * 0.4;
      }
      const soil = Math.min(0.34, Math.max(0.07,
        0.1 + 0.16 * Math.exp(-distRiver / 5) + 0.05 * n2(c / 7, r / 7) - (slope > 20 ? 0.02 : 0)));
      cells.push({
        row: r, col: c,
        elevation_m: Math.round(e),
        slope_deg: +slope.toFixed(1),
        aspect_deg: Math.round(aspect),
        land_cover: lc,
        tree_fraction: +frac.tree.toFixed(2),
        shrub_fraction: +frac.shrub.toFixed(2),
        grass_fraction: +frac.grass.toFixed(2),
        soil_moisture: +soil.toFixed(3),
      });
    }
  }
  return cells;
}

/** Simple NW-lit hillshade, 0..1, used as the offline basemap. */
export function hillshade(cells: TerrainCell[]): number[] {
  const az = (315 * Math.PI) / 180, alt = (45 * Math.PI) / 180;
  return cells.map((c) => {
    const s = (c.slope_deg * Math.PI) / 180;
    const a = (c.aspect_deg * Math.PI) / 180;
    return Math.max(0, Math.sin(alt) * Math.cos(s) + Math.cos(alt) * Math.sin(s) * Math.cos(az - a));
  });
}

// ---------- weather (scenario-wide, hourly, UTC) ----------
export function generateWeather(): WeatherHour[] {
  const rand = mulberry32(5);
  const out: WeatherHour[] = [];
  for (let h = 0; h < HOURS; h++) {
    const local = (h + 5.5) % 24; // IST
    const diurnal = Math.sin(((local - 8) / 24) * 2 * Math.PI); // peaks ~14:00 IST
    const trend = h / HOURS;
    out.push({
      timestamp_utc: isoAtHour(h),
      temperature_c: +(24 + 8 * diurnal + 2.5 * trend + (rand() - 0.5)).toFixed(1),
      relative_humidity_pct: Math.round(Math.min(96, Math.max(14, 55 - 33 * diurnal - 9 * trend + 4 * (rand() - 0.5)))),
      precipitation_previous_hour_mm: 0,
      wind_speed_m_s: +(Math.max(0.6, 3 + 2.4 * diurnal + 1.2 * trend + 1.1 * (rand() - 0.5))).toFixed(1),
      wind_from_deg: Math.round((242 + 18 * Math.sin(h / 7) + 10 * (rand() - 0.5) + 360) % 360),
      soil_moisture_0_7cm_m3_m3: +(0.165 - 0.035 * trend).toFixed(3),
    });
  }
  return out;
}

// ---------- satellite-style detections (simulated) ----------
export function generateDetections(): FireObservation[] {
  const mk = (id: string, row: number, col: number, h: number, min: number, conf: number, frp: number, sat: string): FireObservation => {
    const [lon, lat] = cellCenter(row, col);
    return {
      id, row, col, satellite: sat, confidence_pct: conf, frp_mw: frp, scan_km: 1.1, track_km: 1.0,
      latitude: +lat.toFixed(4), longitude: +lon.toFixed(4), timestamp_utc: isoAtHour(h, min), provenance: 'simulated',
    };
  };
  return [
    mk('DET-0314-A', 15, 45, 56, 25, 62, 18.4, 'Aqua'),
    mk('DET-0314-B', 19, 50, 62, 5, 48, 9.7, 'Terra'),
    mk('DET-0313-C', 44, 54, 33, 40, 31, 4.1, 'Terra'),
  ];
}

// ---------- devices ----------
export function generateDevices(): Device[] {
  const d = (id: string, kind: Device['kind'], row: number, col: number, status: Device['status'], battery: number | null, lastH: number, sampling: Device['sampling'] = 'normal'): Device =>
    ({ id, kind, row, col, status, battery_pct: battery, last_packet_utc: isoAtHour(lastH, 10), sampling, provenance: 'simulated' });
  return [
    d('CT-02', 'camera_trap', 22, 40, 'online', 71, 62),
    d('CT-04', 'camera_trap', 17, 38, 'online', 64, 62, 'elevated'),
    d('CT-07', 'camera_trap', 33, 22, 'online', 82, 61, 'requested'),
    d('CT-09', 'camera_trap', 40, 13, 'idle', 55, 58),
    d('CT-11', 'camera_trap', 50, 41, 'online', 90, 62),
    d('CT-13', 'camera_trap', 8, 26, 'offline', 0, 31),
    d('CT-15', 'camera_trap', 36, 18, 'no_response', 12, 55, 'requested'),
    d('CT-16', 'camera_trap', 54, 45, 'online', 77, 62),
    d('CT-17', 'camera_trap', 26, 52, 'no_response', 9, 59),
    d('TH-01', 'thermal_camera', 13, 48, 'online', null, 62, 'elevated'),
    d('TH-02', 'thermal_camera', 30, 30, 'idle', null, 60),
    d('TH-03', 'thermal_camera', 47, 56, 'online', null, 62),
    d('TH-04', 'thermal_camera', 14, 51, 'online', null, 62, 'elevated'),
  ];
}


// ---------- wildlife anomalies ----------
const STEP_LABELS = [
  'Anomaly detected',
  'Nearby devices identified',
  'Monitoring requested',
  'Device response received',
  'Evidence analysed',
  'Event classified',
  'Operator notified',
];

function log(doneUpTo: number, startHour: number, notes: Record<number, string> = {}, active = true): InvestigationStep[] {
  return STEP_LABELS.map((label, i) => {
    const step = i + 1;
    const done = step <= doneUpTo;
    const isActive = active && step === doneUpTo + 1;
    return {
      step, label,
      status: done ? 'done' : isActive ? 'active' : 'pending',
      at_utc: done ? isoAtHour(startHour, i * 4) : null,
      actor: done ? 'system' : null,
      note: notes[step],
    };
  });
}

const ev = (id: string, source: string, kind: EvidenceItem['kind'], h: number, m: number, conf: number, stance: EvidenceItem['stance'], summary: string): EvidenceItem =>
  ({ id, source, kind, provenance: 'simulated', timestamp_utc: isoAtHour(h, m), confidence: conf, stance, summary });

export function generateAnomalies(): WildlifeAnomaly[] {
  return [
    {
      id: 'W-01', title: 'Spotted deer moving away from the NE ridge', state: 'potential_fire', provenance: 'simulated',
      species: 'Chital (spotted deer)', species_confidence: 0.88, detections: 23, baseline_detections_per_day: 6,
      heading_deg: 228, speed_m_s: 1.9, anomaly_score: 0.86, pattern: 'displacement',
      location: { row: 22, col: 38 }, last_seen_utc: isoAtHour(62, 4),
      track: [[13, 47], [15, 45], [16, 43], [18, 42], [19, 40], [21, 39], [22, 38]],
      baseline_range: [[9, 44], [9, 52], [16, 54], [19, 49], [15, 43]],
      nearby_device_ids: ['TH-01', 'CT-04', 'TH-04', 'CT-02'],
      evidence: [
        ev('E1', 'Movement model', 'movement', 61, 38, 0.86, 'supports', '23 detections in 3 h against a baseline of about 6 per day. Herd left its usual range heading SW.'),
        ev('E2', 'TH-01 thermal camera', 'thermal', 61, 58, 0.71, 'supports', 'Hot spot about 41 °C above background on the NE ridge slope.'),
        ev('E3', 'CT-04 camera trap', 'camera', 62, 2, 0.55, 'supports', 'Smoke/flame detector flags a faint plume above the ridge in 2 of 6 frames.'),
        ev('E4', 'CT-02 camera trap', 'camera', 62, 0, 0.4, 'neutral', 'Deer crossing the frame; no smoke or flame visible.'),
        ev('E5', 'Satellite detection', 'satellite', 56, 25, 0.62, 'supports', 'Thermal anomaly with a ~1 km footprint that overlaps the hot spot area.'),
      ],
      log: log(7, 61, { 6: 'Classified as potential fire: 4 of 5 sources support.', 7: 'Awaiting a duty operator.' }, false),
    },
    {
      id: 'W-03', title: 'Gaur gathering at the river crossing', state: 'investigating', provenance: 'simulated',
      species: 'Gaur (Indian bison)', species_confidence: 0.74, detections: 11, baseline_detections_per_day: 3,
      heading_deg: 160, speed_m_s: 0.6, anomaly_score: 0.64, pattern: 'aggregation',
      location: { row: 34, col: 20 }, last_seen_utc: isoAtHour(61, 48),
      track: [[28, 24], [30, 23], [31, 21], [33, 21], [34, 20]],
      baseline_range: [[30, 14], [29, 22], [36, 25], [40, 18], [37, 12]],
      nearby_device_ids: ['CT-07', 'CT-15', 'TH-02'],
      evidence: [
        ev('E1', 'Movement model', 'movement', 61, 30, 0.64, 'supports', 'Unusual gathering: 11 detections in 2 h at a single crossing.'),
        ev('E2', 'CT-07 camera trap', 'camera', 61, 52, 0.52, 'neutral', 'Frames show gaur drinking. No smoke or flames visible.'),
      ],
      log: log(3, 61, { 3: 'Requested CT-07 burst mode and CT-15 short-interval capture.', 4: 'CT-15 has not responded (battery 12%).' }),
    },
    {
      id: 'W-05', title: 'Elephant group changed direction near the settlement', state: 'dismissed', provenance: 'simulated',
      species: 'Asian elephant', species_confidence: 0.93, detections: 7, baseline_detections_per_day: 4,
      heading_deg: 75, speed_m_s: 0.9, anomaly_score: 0.57, pattern: 'direction_change',
      location: { row: 47, col: 45 }, last_seen_utc: isoAtHour(58, 20),
      track: [[44, 36], [45, 39], [46, 41], [47, 44], [47, 45]],
      baseline_range: [[40, 32], [41, 42], [48, 44], [50, 36]],
      nearby_device_ids: ['CT-11', 'CT-16', 'TH-03'],
      evidence: [
        ev('E1', 'Movement model', 'movement', 57, 40, 0.57, 'supports', 'Heading changed by 70° toward cropland.'),
        ev('E2', 'CT-11 camera trap', 'camera', 58, 5, 0.81, 'contradicts', 'People and a vehicle near the field edge. Typical crop-raiding approach.'),
        ev('E3', 'TH-03 thermal camera', 'thermal', 58, 10, 0.77, 'contradicts', 'No hot spot in view.'),
      ],
      log: [
        ...log(6, 57, { 6: 'Dismissed by operator: human disturbance, no fire evidence.' }, false).slice(0, 6),
        { step: 7, label: 'Operator notified', status: 'done', at_utc: isoAtHour(58, 30), actor: 'operator', note: 'Dismissed: human activity.' },
      ],
    },
    {
      id: 'W-07', title: 'Activity spike in the west valley', state: 'detected', provenance: 'simulated',
      species: null, species_confidence: null, detections: 9, baseline_detections_per_day: 5,
      heading_deg: null, speed_m_s: null, anomaly_score: 0.51, pattern: 'activity_spike',
      location: { row: 40, col: 10 }, last_seen_utc: isoAtHour(62, 1),
      track: [[39, 9], [40, 10], [41, 9], [40, 11]],
      baseline_range: [[36, 5], [36, 14], [44, 14], [44, 5]],
      nearby_device_ids: ['CT-09', 'CT-15'],
      evidence: [
        ev('E1', 'Movement model', 'movement', 62, 1, 0.51, 'supports', 'Detections nearly doubled in the last hour. Species not yet classified.'),
      ],
      log: log(1, 62),
    },
  ];
}

// ---------- resources ----------
export function generateUnits(): Unit[] {
  const u = (id: string, name: string, kind: Unit['kind'], row: number, col: number, status: Unit['status'], capacity: string, speed: number, cooldown: number, limitation: string): Unit =>
    ({ id, name, kind, row, col, status, capacity, speed_kmh: speed, cooldown_min: cooldown, limitation, provenance: 'simulated' });
  return [
    u('E-1', 'Engine 1', 'engine', 60, 30, 'available', '3,000 L water, 4 crew', 28, 0, 'Road access only; cannot climb slopes above 20°'),
    u('E-2', 'Engine 2', 'engine', 6, 4, 'available', '3,000 L water, 4 crew', 28, 0, 'Road access only'),
    u('WT-1', 'Water tender 1', 'water_tender', 58, 58, 'available', '9,000 L water', 22, 0, 'Heavy; main roads only'),
    u('HC-A', 'Hand crew A', 'hand_crew', 30, 32, 'assigned', '10 crew, hand tools', 4, 0, 'On foot; reaches any terrain'),
    u('HC-B', 'Hand crew B', 'hand_crew', 32, 3, 'unavailable', '8 crew, hand tools', 4, 0, 'Mandatory crew rest until 18:00 UTC'),
    u('DZ-1', 'Dozer 1', 'dozer', 61, 12, 'cooldown', 'Firebreak 200 m/h', 8, 40, 'Refuelling; available in 40 min'),
    u('E-3', 'Engine 3', 'engine', 46, 60, 'en_route', '3,000 L water, 4 crew', 28, 0, 'Returning from a call; 25 min to station'),
  ];
}

export function generateZones(): Zone[] {
  const rect = (r0: number, r1: number, c0: number, c1: number) => {
    const cells: [number, number][] = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) cells.push([r, c]);
    return cells;
  };
  return [
    { id: 'Z-NE', name: 'NE ridge grassland', cells: rect(9, 20, 40, 53), center: [15, 46], peak_risk: 'critical', asset: 'Shola forest patch' },
    { id: 'Z-C', name: 'Central grass slope', cells: rect(23, 31, 26, 36), center: [27, 31], peak_risk: 'high', asset: null },
    { id: 'Z-SE', name: 'Settlement edge', cells: rect(44, 51, 38, 47), center: [47, 43], peak_risk: 'high', asset: 'Settlement' },
    { id: 'Z-W', name: 'West valley scrub', cells: rect(34, 43, 4, 12), center: [38, 8], peak_risk: 'high', asset: null },
  ];
}

export function generateAssets(): Asset[] {
  const ring = (cr: number, cc: number, rad: number): [number, number][] => {
    const cells: [number, number][] = [];
    // whole cells only: a fractional radius must not produce half-cell positions
    for (let r = Math.ceil(cr - rad); r <= Math.floor(cr + rad); r++)
      for (let c = Math.ceil(cc - rad); c <= Math.floor(cc + rad); c++)
        if (Math.hypot(r - cr, c - cc) <= rad && r >= 0 && c >= 0 && r < GRID.rows && c < GRID.cols) cells.push([r, c]);
    return cells;
  };
  return [
    { id: 'A-1', name: 'Settlement', kind: 'settlement', cells: ring(52, 49, 4) },
    { id: 'A-2', name: 'Shola forest patch', kind: 'habitat', cells: ring(8, 50, 4) },
    { id: 'A-3', name: 'Forest rest house', kind: 'infrastructure', cells: ring(26, 12, 1.5) },
  ];
}

// ---------- data & system health ----------
export function generateDatasets(): Dataset[] {
  return [
    { id: 'terrain', name: 'Terrain grid (elevation, slope, land cover)', source: 'Generated in browser (UI demo)', provenance: 'simulated', timestamp: 'Generated at load', crs: 'EPSG:4326 (approx.)', units: 'm, degrees, fraction', validation: 'valid', missing: 'None', note: 'Will be replaced by terrain.csv from the data pack.' },
    { id: 'weather', name: 'Hourly weather (area-wide)', source: 'Generated in browser (UI demo)', provenance: 'simulated', timestamp: '2021-03-12 to 2021-03-14 UTC', crs: 'Single point', units: '°C, %, m/s, degrees, m³/m³', validation: 'valid', missing: 'None', note: 'Real pack uses ERA5 via Open-Meteo, hourly, area-wide.' },
    { id: 'detections', name: 'Satellite thermal detections', source: 'Generated in browser (UI demo)', provenance: 'simulated', timestamp: '3 records', crs: 'EPSG:4326', units: '%, MW, km', validation: 'valid', missing: 'None', note: 'Real pack uses NASA FIRMS MODIS 2021 (historical).' },
    { id: 'wildlife', name: 'Wildlife movement and detections', source: 'Generated in browser (UI demo)', provenance: 'simulated', timestamp: '4 events', crs: 'Grid cells', units: 'count, degrees, m/s', validation: 'warnings', missing: 'Speed and species missing for W-07', note: 'No real telemetry source has been agreed yet.' },
    { id: 'devices', name: 'Camera network (camera traps, thermal cameras)', source: 'Generated in browser (UI demo)', provenance: 'simulated', timestamp: '13 cameras', crs: 'Grid cells', units: '%, status', validation: 'warnings', missing: 'Battery level not reported by 4 thermal cameras', note: 'Sampling requests are simulated; no hardware is contacted.' },
    { id: 'units', name: 'Firefighting units', source: 'Generated in browser (UI demo)', provenance: 'simulated', timestamp: '7 units', crs: 'Grid cells', units: 'km/h, min', validation: 'valid', missing: 'None', note: 'Data pack lists the unit inventory as a missing input.' },
    { id: 'pack', name: 'Public data pack (nilgiris_public_2021)', source: 'scripts/prepare_public_data.py', provenance: 'historical', timestamp: 'Feb–Mar 2021', crs: 'EPSG:32643', units: 'See manifest.json', validation: 'not_loaded', missing: '—', note: 'Not loaded in UI-only mode.' },
  ];
}

export function generateServices(): ServiceStatus[] {
  return [
    { name: 'Backend API', kind: 'api', status: 'mock', detail: 'UI-only mode: services/api.ts returns local mock data' },
    { name: 'Fire risk model', kind: 'model', status: 'mock', detail: 'Rules baseline running in the browser' },
    { name: 'Spread simulator', kind: 'model', status: 'mock', detail: 'Grid arrival-time model running in the browser' },
    { name: 'Wildlife anomaly model', kind: 'model', status: 'mock', detail: 'Rule-based detector runs inside the Live simulation; other screens show pre-set scores' },
    { name: 'Simulation engine', kind: 'model', status: 'mock', detail: '10-minute steps in the browser: fire, herds, cameras, satellites, operator, units' },
    { name: 'Camera image classifier', kind: 'model', status: 'not_connected', detail: 'Evidence text is pre-set in mock data' },
    { name: 'Satellite detection feed', kind: 'feed', status: 'not_connected', detail: 'No live feed in UI-only mode' },
    { name: 'Camera telemetry', kind: 'feed', status: 'not_connected', detail: 'Camera states are simulated' },
  ];
}
