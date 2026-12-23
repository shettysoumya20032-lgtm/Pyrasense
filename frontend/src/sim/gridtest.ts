// Node test: does the whole pipeline (data check -> simulation -> 3D scene building) work
// with a study area of another size and with messy data from another source?
// From frontend/:  npm run grid:test        (runs 64x64, 40x90 and 100x72)
//   or one size:   npx vite build --ssr src/sim/gridtest.ts --outDir .gridtest --emptyOutDir && node .gridtest/gridtest.js 40x90
// The grid is set before anything else is imported, because some modules read its size once on load.
import { GRID } from '../config';

declare const process: { argv: string[]; exitCode?: number };
const arg = process.argv[2] ?? '40x90';
const m = /^(\d+)x(\d+)$/.exec(arg);
if (!m) throw new Error(`Grid size like 40x90 expected, got "${arg}"`);
GRID.rows = +m[1];
GRID.cols = +m[2];

// Minimal stand-ins for the browser objects the 3D labels touch. Nothing is rendered.
const fakeEl = (): Record<string, unknown> => {
  const el: Record<string, unknown> = {
    style: {}, dataset: {}, textContent: '', className: '', parentNode: null, children: [],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {}, removeEventListener() {},
  };
  el.ownerDocument = { defaultView: { Element: Object } };
  return el;
};
const g = globalThis as unknown as Record<string, unknown>;
g.document ??= { createElement: fakeEl, createElementNS: fakeEl };
g.window ??= { matchMedia: () => ({ matches: false }), devicePixelRatio: 1 };

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'PASS' : 'FAIL'}  [${arg}] ${msg}`); if (!ok) failures++; };
const finite = (...v: number[]) => v.every(Number.isFinite);

async function main() {
  const mock = await import('../data/mock');
  const { sanitizeData, LAND_COVERS } = await import('../utils/sanitize');
  const { Engine } = await import('./engine');
  const { SCENARIOS } = await import('./params');
  const three = await import('three');
  const { HeightField, ROWS, COLS, HALF_C, HALF_R } = await import('../three/common');
  const { Terrain } = await import('../three/terrain');
  const { Vegetation } = await import('../three/vegetation');
  const { Herds } = await import('../three/animals');
  const { Cameras, Units, Markers } = await import('../three/props');
  const { Fire3D } = await import('../three/fire3d');
  const N = GRID.rows * GRID.cols;

  // ---- 1. Messy data, as another database might send it ----
  const terrain = mock.generateTerrain().map((c) => ({ ...c }));
  const odd = ['forest', '30', 'Herbaceous wetland', 'lava', 'Built-up', 'scrub'];
  for (let i = 0; i < odd.length * 40; i++) (terrain[(i * 97) % terrain.length] as { land_cover: string }).land_cover = odd[i % odd.length];
  terrain[5].elevation_m = NaN;
  terrain.splice(10, 3); // three cells missing
  terrain.push({ ...terrain[0], row: GRID.rows + 4, col: 2 }); // outside the grid
  terrain.reverse(); // wrong order
  const devices = [
    ...mock.generateDevices(),
    { ...mock.generateDevices()[0], id: 'SMOKE-1', kind: 'smoke_sensor' as never },
    { ...mock.generateDevices()[0], id: 'FAR-CAM', row: GRID.rows + 10, col: 1 },
    { ...mock.generateDevices()[0], id: 'TH-X', kind: 'thermal' as never },
  ];
  const units = [...mock.generateUnits(), { ...mock.generateUnits()[0], id: 'BD-9', kind: 'bulldozer' as never, row: -3, col: GRID.cols + 7 }];
  const weather = mock.generateWeather().map((w) => ({ ...w }));
  weather[3].wind_speed_m_s = NaN;
  const raw = {
    terrain, weather, devices, units,
    assets: mock.generateAssets(), zones: mock.generateZones(),
    detections: mock.generateDetections(), anomalies: mock.generateAnomalies(),
  };
  const { data, warnings } = sanitizeData(raw);
  console.log(`  data check made ${warnings.length} kinds of repair, e.g.:\n   - ${warnings.slice(0, 6).join('\n   - ')}`);

  check(data.terrain.length === N, `terrain has rows x cols = ${N} cells`);
  check(data.terrain.every((c, k) => c.row === Math.floor(k / GRID.cols) && c.col === k % GRID.cols), 'terrain is in row-major order');
  check(data.terrain.every((c) => (LAND_COVERS as string[]).includes(c.land_cover)), 'every land cover is a known class');
  check(data.terrain.every((c) => finite(c.elevation_m, c.slope_deg, c.aspect_deg, c.soil_moisture)), 'every terrain number is finite');
  check(data.weather.every((w) => finite(w.wind_speed_m_s, w.wind_from_deg, w.temperature_c)), 'every weather number is finite');
  check(data.devices.every((d) => d.kind === 'camera_trap' || d.kind === 'thermal_camera'), 'only cameras are kept');
  check(data.devices.some((d) => d.id === 'TH-X' && d.kind === 'thermal_camera'), '"thermal" read as thermal_camera');
  check(!data.devices.some((d) => d.id === 'SMOKE-1' || d.id === 'FAR-CAM'), 'non-camera and out-of-area devices left out');
  check(data.units.every((u) => u.row >= 0 && u.col >= 0 && u.row < GRID.rows && u.col < GRID.cols), 'every unit is inside the grid');
  check(data.units.some((u) => u.id === 'BD-9' && u.kind === 'dozer'), '"bulldozer" read as dozer');
  check(data.assets.every((a) => a.cells.length > 0), 'every place has cells inside the grid');
  check(warnings.length > 0, 'repairs are reported, not silent');

  // Clean demo data must need no repairs at the 64 x 64 design size.
  if (GRID.rows === 64 && GRID.cols === 64) {
    const clean = sanitizeData({
      terrain: mock.generateTerrain(), weather: mock.generateWeather(), devices: mock.generateDevices(), units: mock.generateUnits(),
      assets: mock.generateAssets(), zones: mock.generateZones(), detections: mock.generateDetections(), anomalies: mock.generateAnomalies(),
    });
    check(clean.warnings.length === 0, `clean demo data needs no repairs (${clean.warnings.join('; ') || 'none'})`);
  }

  // ---- 2. Every scenario runs to the end, with everything inside the grid ----
  const inputs = { terrain: data.terrain, weather: data.weather, units: data.units, devices: data.devices, assets: data.assets };
  let lastEngine: InstanceType<typeof Engine> | null = null;
  for (const cfg of SCENARIOS) {
    let ok = true, why = '';
    try {
      const e = new Engine(inputs, cfg);
      const s = e.run();
      lastEngine = e;
      for (const f of e.frames) {
        for (const h of f.herds) if (!(h.row >= 0 && h.col >= 0 && h.row < GRID.rows && h.col < GRID.cols)) { ok = false; why = `herd ${h.id} at ${h.row.toFixed(1)},${h.col.toFixed(1)}`; }
        for (const u of f.units) if (!finite(u.row, u.col)) { ok = false; why = `unit ${u.id} position not finite`; }
      }
      const st = e.fireStateAt(cfg.duration_min);
      if (st.length !== N) { ok = false; why = `fire state length ${st.length}`; }
      for (const ig of e.ignitions) if (!(ig.row >= 0 && ig.col >= 0 && ig.row < GRID.rows && ig.col < GRID.cols)) { ok = false; why = `ignition outside grid ${ig.row},${ig.col}`; }
      if (!Object.values(s.metrics).every((v) => v === null || typeof v !== 'number' || Number.isFinite(v))) { ok = false; why = 'metric not finite'; }
    } catch (err) { ok = false; why = String(err); }
    check(ok, `scenario "${cfg.id}" runs to the end${why ? ` - ${why}` : ''}`);
  }

  // ---- 3. The 3D scene builds from this data (geometry only; no GPU needed) ----
  try {
    const hf = new HeightField(data.terrain);
    check(ROWS === GRID.rows && COLS === GRID.cols, '3D view uses the configured grid size');
    const terr = new Terrain(data.terrain, hf);
    const pos = (terr.mesh.geometry.getAttribute('position') as InstanceType<typeof three.BufferAttribute>).array as Float32Array;
    check(pos.length / 3 === (GRID.rows * 2 + 1) * (GRID.cols * 2 + 1), '3D terrain mesh has one vertex grid for the whole area');
    check(pos.every(Number.isFinite), '3D terrain heights are all finite');
    const veg = new Vegetation(data.terrain, data.assets, hf);
    const fire = new Fire3D(hf);
    const herds = new Herds();
    const cams = new Cameras(data.devices, hf);
    const unitsV = new Units(hf);
    const markers = new Markers(data.assets, hf);
    const e = lastEngine!;
    for (const f of [e.frames[0], e.frames[Math.floor(e.frames.length / 2)], e.frames[e.frames.length - 1]]) {
      const st = e.fireStateAt(f.t_min);
      terr.setFire(st); veg.setFire(st, String(f.tick)); fire.setFire(st, String(f.tick));
      herds.sync(f.herds); cams.sync(f.cameras); unitsV.sync(f.units);
      markers.syncAlerts(f.alerts); markers.syncAnomalies(f.anomalies);
      markers.syncTruth(e.ignitions, SCENARIOS[SCENARIOS.length - 1].disturbances, f.t_min, true);
      for (let i = 0; i < 5; i++) { herds.update(0.05, i * 0.05, hf, false); unitsV.update(0.05, i * 0.05); fire.update(0.05, i * 0.05, false); }
    }
    let inside = true, where = '';
    for (const grp of [herds.group, unitsV.group, cams.group]) {
      grp.updateMatrixWorld(true);
      grp.traverse((o) => {
        const p = new three.Vector3();
        o.getWorldPosition(p);
        if (!finite(p.x, p.y, p.z) || Math.abs(p.x) > HALF_C + 2 || Math.abs(p.z) > HALF_R + 2) { inside = false; where = `${o.type} at ${p.x.toFixed(1)},${p.z.toFixed(1)}`; }
      });
    }
    check(inside, `animals, units and cameras are drawn on the model${where ? ` - ${where}` : ''}`);
    check(veg.count > 0, `vegetation built (${veg.count} trees and shrubs)`);

    // ---- 4. The map pages' 3D view (Mission control, Wildlife, Fire, Units, Scenario lab) ----
    const { buildMapView } = await import('../three/mapView');
    const { computeRisk } = await import('../utils/risk');
    const { runScenario } = await import('../utils/spread');
    const risks = computeRisk(data.terrain, data.weather[0]);
    const boot = { ...data, shade: [], datasets: [], services: [], warnings: [] } as never;
    const params = { ignition: [Math.floor(GRID.rows / 2), Math.floor(GRID.cols / 2)] as [number, number], wind_speed_m_s: 3, wind_from_deg: 200, rh_pct: 30, horizon_min: 240 };
    const scen = runScenario(data.terrain, risks, data.units, data.assets, params);
    const all = new Set(['detections', 'wildlife', 'devices', 'units', 'zones', 'assets', 'confidence']) as never;
    let mapOk = true, mapWhy = '';
    for (const mode of ['control', 'wildlife', 'fire', 'resources', 'scenario'] as const) {
      for (const base of ['risk', 'landcover', 'elevation', 'slope', 'moisture', 'none'] as const) {
        try {
          const v = buildMapView({
            mode, data: boot, risks, base, overlays: all, hour: 0, anomalies: data.anomalies, devices: data.devices,
            plan: null, scenario: mode === 'scenario' ? { output: scen, minute: 120, view: 'optimised', params } : null,
          });
          if (v.overlay && (v.overlay.length !== N * 4 || !v.overlay.every(Number.isFinite))) { mapOk = false; mapWhy = `${mode}/${base}: bad overlay`; }
          if (v.fire && v.fire.length !== N) { mapOk = false; mapWhy = `${mode}: fire state length ${v.fire.length}`; }
          for (const ln of v.lines) for (const [r, c] of ln.points) if (!finite(r, c)) { mapOk = false; mapWhy = `${mode}: line point not finite`; }
          terr.setOverlay(v.overlay, `${mode}:${base}`);
          veg.setFire(v.fire, `${mode}:${base}`, v.overlay);
          if (v.units.length) unitsV.sync(v.units);
          herds.sync(v.herds);
        } catch (err) { mapOk = false; mapWhy = `${mode}/${base}: ${String(err)}`; }
      }
    }
    check(mapOk, `map pages build their 3D view for every page and base layer${mapWhy ? ` - ${mapWhy}` : ''}`);
  } catch (err) {
    check(false, `3D scene builds - ${String(err)}`);
  }

  console.log(failures ? `\n${failures} check(s) FAILED for ${arg}` : `\nAll checks passed for ${arg}`);
  if (failures) process.exitCode = 1;
}

main().catch((err) => { console.log(`FAIL  [${arg}] crashed: ${String(err)}`); process.exitCode = 1; });
