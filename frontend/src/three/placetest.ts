// Node test: what the realistic 3D view of the command centre shows is what the simulation says. No browser, no graphics.
// From frontend/:  npm run fire3d:test
//
// Checks where the study area lies on the real landscape, the fire map against the engine's fire, the fire lines against the
// line cells, the places of vehicles, houses, camera traps and herds, and where the buttons over the maps go to.
import { fillGaps } from '../nilgiris/front';
import { Burn } from '../nilgiris/render/burn';
import type { Frame } from '../nilgiris/render/frame';
import { Pins, type Pin } from '../nilgiris/render/pins';
import { decodeHeights, Region, type MapFile } from '../nilgiris/region';
import { trunksNear } from '../nilgiris/planting';
import { SPECIES } from '../nilgiris/species';
import { newBody } from '../nilgiris/wildlife';
import { followPlace, goTo, justAsked, lookAt } from '../command/goTo';
import { zoomFor } from '../components/maps/look';
import { burningSpots, possibleFires } from '../components/maps/spots';
import { applyStudyArea, GRID } from '../config';
import { Engine } from '../sim/engine';
import { FIRE_BURNED, FIRE_BURNING, FIRE_UNBURNED } from '../sim/fire';
import { HERDS, SCENARIOS } from '../sim/params';
import type { HerdDef } from '../sim/types';
import type { SimInputs } from '../sim/world';
import type { Bootstrap } from '../services/api';
import type { AllocationPlan, Asset, Device, EventState, FireObservation, TerrainCell, Unit, WeatherHour, WildlifeAnomaly } from '../types';
import { computeRisk, withPeakRisk } from '../utils/risk';
import { buildMapView } from './mapView';
import { along, builtAt, covered, flock, mismatch, parking, speciesOf, hamlets, stray, stripOf, studyAt, trapPlace, xOf, zOf } from './place';

declare const process: { env: Record<string, string | undefined>; exitCode?: number; cwd(): string };
const nodeImport = (m: string) => import(/* @vite-ignore */ m);
let failed = 0, n = 0;
const check = (name: string, ok: boolean, note = '') => { n++; if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`); };

async function main() {
  const { existsSync, readFileSync } = await nodeImport('node:fs'), { gunzipSync } = await nodeImport('node:zlib'), path = await nodeImport('node:path'), { pathToFileURL } = await nodeImport('node:url');
  const dir = process.env.NILGIRIS_DATA ?? 'public/nilgiris/';
  const raw = (f: string) => { const b = readFileSync(`${dir}region/${f}`) as Uint8Array; return new Uint8Array(b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b); };
  const region = new Region(decodeHeights(raw('height.bin')), raw('kinds.bin'), raw('water.bin'), JSON.parse(readFileSync(`${dir}region/map.json`, 'utf8')) as MapFile);

  // the shipped database, only read
  const root = process.cwd(), file = [path.resolve(root, '../database/pyrasense_demo.db'), process.env.PYRASENSE_TEST_DB ?? ''].find((p) => p && existsSync(p));
  if (!file) { check('the shipped database was found', false, 'set PYRASENSE_TEST_DB to its path'); process.exitCode = 1; return; }
  const db = await nodeImport(pathToFileURL(path.resolve(root, 'server/pyrasenseDb.mjs')).href), con = db.openDb(file, { readOnly: true }), boot = db.readBootstrap(con, { file });
  con.close();
  const sc = boot.meta.scenario;
  applyStudyArea({ rows: sc.grid_rows, cols: sc.grid_cols, cellMeters: sc.cell_size_m, center: [sc.center_lon, sc.center_lat], label: sc.name, windowStartUtc: sc.window_start_utc, windowHours: boot.weather.length, nowIndex: sc.now_index });
  const terrain = boot.terrain as TerrainCell[], inputs: SimInputs = { terrain, weather: boot.weather as WeatherHour[], units: boot.units as Unit[], devices: boot.devices as Device[], assets: boot.assets as Asset[], herds: boot.herds as HerdDef[] };

  // ---- the study area on the landscape
  const S = studyAt(GRID.center, GRID.rows, GRID.cols, GRID.cellMeters), at = (r: number, c: number) => terrain[r * GRID.cols + c].elevation_m, off = mismatch(region, S, at);
  check('the study area lies on the grid its data was made on', S.x === -21190 && S.z === -9000, `west edge ${S.x}, north edge ${S.z} in region metres`);
  check('it lies inside the mapped region', covered(S) && !covered({ ...S, x: -60000 }));
  check('its heights are those of the landscape', off < 6, `middle difference ${off.toFixed(1)} m`);
  check('another place would not match', mismatch(region, { ...S, x: S.x + 9000 }, at) > 25 && mismatch(region, S, (r, c) => at(GRID.rows - 1 - r, c)) > 25);

  // ---- the fire map
  const X = Infinity, g = fillGaps([X, 5, X, X, X, X, X, X, X, 200, 220], 1, 11);
  check('gaps in the arrival times are filled from their neighbours only', g.time[1] === 5 && g.time[0] === 5 && g.time[2] === 5 && g.time[4] === 5 && g.known.join('') === '01000000011' && fillGaps([X, X, X, X, X, 5], 1, 6).time[0] === 1e6);
  check('ahead of a front that still moves they follow its pace', fillGaps([X, 200, 220, X], 1, 4).time[3] === 240 && fillGaps([X, 200, 215, 220, X], 1, 5).time[4] === 225);
  check('a cell not reached by the end is never dated before it', g.time[8] > 220 && fillGaps([X, 180, 215, 220, X], 1, 5).time[0] > 220);
  const cfg = SCENARIOS.find((s) => s.id === 'wind-shift')!, e = new Engine(inputs, cfg);
  e.run();
  const frame = { u: { uCloudMap: { value: null } } } as unknown as Frame, burn = new Burn(frame, S), F = e.w.fire, N = GRID.rows * GRID.cols;
  burn.setFire(F.arrival, F.burnMin);
  let ages = true, burns = true, calm = true, tested = 0;
  for (const T of [90, 180, 240, 300, 420, 600, 720]) {
    burn.now = T;
    const st = e.fireStateAt(T), hot = new Map(burn.burning().map((q) => [q.cell, q.heat]));
    for (let k = 0; k < N; k++) {
      const r = Math.floor(k / GRID.cols), c = k % GRID.cols, a = burn.age(xOf(S, c), zOf(S, r));
      if (st[k] === FIRE_BURNING) { tested++; if (!((hot.get(k) ?? 0) > 0)) burns = false; if (a === null || Math.abs(a - (T - F.arrival[k])) > 0.01) ages = false; }
      if (st[k] === FIRE_BURNED && (a === null || a < 0)) ages = false;
      if (st[k] === FIRE_UNBURNED && (hot.get(k) ?? 0) > 0) calm = false;
    }
  }
  // the front where a run is stopped: only the past is known then, as in the live simulation
  let fronts = 0, stops = 0;
  for (let T = 70; T <= 600; T += 10) {
    const past = Float64Array.from(F.arrival, (a) => (a <= T ? a : Infinity)), now = new Burn(frame, S);
    now.setFire(past, F.burnMin); now.now = T;
    let moving = false, shown = false;
    for (let k = 0; k < N; k++) {
      if (!(past[k] > T - 10 && past[k] <= T)) continue;
      const r = Math.floor(k / GRID.cols), c = k % GRID.cols;
      for (const [y, x] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        const u = (r + y) * GRID.cols + c + x;
        if (r + y < 0 || c + x < 0 || r + y >= GRID.rows || c + x >= GRID.cols || Number.isFinite(past[u])) continue;
        // flames stand from the front to some metres behind it, deeper in a fast fire, and end half way to the next cell (burn.ts)
        const pace = now.time[u] - now.time[k], fast = Math.min(1, Math.max(0, (100 / pace - 0.4) / 8.6)), deep = 7 + 17 * fast * fast * (3 - 2 * fast);
        moving = true;
        for (let d = 0; d < 49 && !shown; d += 3) { const a = now.age(xOf(S, c) + x * d, zOf(S, r) + y * d); if (a !== null && pace > 0 && (a / pace) * 100 > -2 && (a / pace) * 100 < deep) shown = true; }
      }
    }
    if (moving) { stops++; if (shown) fronts++; }
  }
  check('whenever a run is stopped while the fire moves, its front is there to be drawn', stops > 8 && fronts === stops, `${fronts} of ${stops} moments`);
  check('every burning cell of the engine can show flames', burns && tested > 60, `${tested} cells at 7 moments`);
  check('no cell that the engine has not reached shows flames of its own', calm);
  check('the picture knows how long each cell has burnt', ages);
  const before = burn.version; burn.setFire(F.arrival, F.burnMin);
  check('the same fire is not worked out twice', burn.version === before);

  // ---- fire lines
  const D = e.w.dispatches, L = F.lines;
  check('every dispatch has its line at the same place in the list', D.length > 2 && D.length === L.length && D.every((d, i) => d.unit_id === L[i].unitId));
  let wide = 0, seen = 0, straight = true;
  for (const T of [200, 300, 400, 720]) {
    const built = builtAt(D, L, T), started = D.flatMap((d, i) => (T >= d.arrival_min && !(L[i].cutAt !== null && L[i].cutAt! < d.arrival_min) ? [i] : []));
    if (built.length !== started.length) straight = false;
    built.forEach((b, q) => {
      const i = started[q], cut = L[i].cutAt ?? Infinity, cells = L[i].cells.filter(([, t]) => t <= Math.min(T, cut)), [ex, sz] = along(b.axis_deg);
      let far = 0;
      for (const [k] of cells) { const r = Math.floor(k / GRID.cols), c = k % GRID.cols; far = Math.max(far, Math.abs((c - b.target[1]) * ex + (r - b.target[0]) * sz)); }
      seen++; wide = Math.max(wide, Math.abs(far - b.half));
      const s = stripOf(S, b), len = Math.hypot(s.bx - s.ax, s.bz - s.az);
      if (Math.abs(len - 2 * b.half * GRID.cellMeters) > 0.01 || Math.hypot((s.ax + s.bx) / 2 - xOf(S, b.target[1]), (s.az + s.bz) / 2 - zOf(S, b.target[0])) > 0.01) straight = false;
    });
  }
  check('the cleared strips are as long as the built part of each line', seen > 4 && wide <= 1.05, `${seen} lines, largest difference ${wide.toFixed(2)} cells`);
  check('strips run through the middle of their line', straight);

  // ---- places
  let clear = 0, dry = true;
  for (const u of inputs.units) { const p = parking(region, xOf(S, u.col), zOf(S, u.row), 6.5), T = trunksNear(region, p.x, p.z, 6.5); let hit = 0; for (let k = 0; k < T.length; k += 3) if (Math.hypot(T[k] - p.x, T[k + 1] - p.z) < 3 + T[k + 2]) hit++; if (!hit) clear++; if (region.shoreAt(p.x, p.z) > -2 || Math.hypot(p.x - xOf(S, u.col), p.z - zOf(S, u.row)) > 45) dry = false; }
  check('vehicles park beside the trees, not in them', clear >= inputs.units.length - 1 && dry, `${clear} of ${inputs.units.length} free`);
  const town = inputs.assets.find((a) => a.kind === 'settlement')!, yards = hamlets(region, S, town.cells, 5), houses = yards.flatMap((y) => y.houses);
  check('the settlement gets its houses, apart from each other and on its own cells', yards.length >= 3 && houses.every((h, i) => houses.every((o, j) => i === j || Math.hypot(h.x - o.x, h.z - o.z) >= 9.5)) && yards.every((y) => town.cells.some(([r, c]) => Math.abs(y.x - xOf(S, c)) <= 50 && Math.abs(y.z - zOf(S, r)) <= 50) && y.houses.every((h) => Math.hypot(h.x - y.x, h.z - y.z) + 4 < y.yard)), `${houses.length} houses in ${yards.length} hamlets`);
  const traps = inputs.devices.filter((d) => d.kind === 'camera_trap').map((d) => ({ d, t: trapPlace(region, xOf(S, d.col), zOf(S, d.row)) }));
  check('camera traps hang on trees near their cell', traps.length > 5 && traps.every(({ d, t }) => Math.hypot(t.x - xOf(S, d.col), t.z - zOf(S, d.row)) < 27) && traps.filter(({ t }) => !t.post).length >= traps.length / 2, `${traps.filter(({ t }) => !t.post).length} on trees, ${traps.filter(({ t }) => t.post).length} on posts`);

  // ---- herds
  const names: [string, string][] = [['Chital (spotted deer)', 'chital'], ['Gaur (Indian bison)', 'gaur'], ['Asian elephant', 'elephant'], ['Wild boar', 'boar'], ['Spotted Deer', 'chital'], ['Barking Deer', 'muntjac'], ['Nilgiri Tahr', 'tahr']];
  check('species of the simulation find their animals', names.every(([a, b]) => speciesOf(a).id === b) && [...HERDS, ...(inputs.herds ?? [])].every((h) => SPECIES.includes(speciesOf(h.species))));
  const herd = flock('H-1', 'Chital (spotted deer)', 24), same = flock('H-1', 'Chital (spotted deer)', 24);
  check('a herd has all its animals, always the same ones', herd.animals.length === 24 && JSON.stringify(herd.animals) === JSON.stringify(same.animals) && new Set(herd.animals.map((a) => a.look.id)).size === 2);
  check('their 3D models are there', [...HERDS, ...(inputs.herds ?? [])].every((h) => flock(h.id, h.species, h.group_size).animals.every((a) => existsSync(`${dir}animals/${a.look.id}.bin`))));
  const b = newBody(), q = newBody(); let jump = 0, reach = 0, poses = true;
  for (let i = 0; i < 24; i += 3) for (let t = 0; t < 400; t += 0.5) {
    stray(herd, i, t, { tight: 1, going: 0, heading: 0 }, b); stray(herd, i, t + 0.5, { tight: 1, going: 0, heading: 0 }, q);
    jump = Math.max(jump, Math.hypot(q.x - b.x, q.z - b.z) / 0.5); reach = Math.max(reach, Math.hypot(b.x, b.z));
    if (b.graze < 0 || b.graze > 1 || b.alert < 0 || b.alert > 1 || !Number.isFinite(b.yaw) || b.speed < 0) poses = false;
  }
  check('grazing animals walk, they never jump', jump < herd.sp.walk * 1.6 && poses, `fastest step ${jump.toFixed(2)} m/s`);
  check('and they stay with their herd', reach < herd.sp.spread * 4.2, `${reach.toFixed(0)} m at most`);
  stray(herd, 3, 10, { tight: 0.7, going: 5, heading: 1.2 }, b);
  check('a herd on the run faces the way it goes', Math.abs(b.yaw - 1.2) < 0.2 && b.speed > 4 && b.graze === 0);
  const s1 = { ...stray(herd, 5, 10, { tight: 1, going: 0, heading: 0, still: true }, b) }, s2 = stray(herd, 5, 200, { tight: 1, going: 0, heading: 0, still: true }, q);
  check('with reduced motion nothing wanders', s1.x === s2.x && s1.z === s2.z && s1.speed === 0);

  // ---- the buttons over the maps
  const plan = ['xx.....X', 'x.......', '....XX..', '...xxX..', '..XX....', '.......x'], cell = (k: number) => plan[Math.floor(k / 8)][k % 8];
  const two = burningSpots((k) => cell(k) !== '.', (k) => cell(k) === 'X', 6, 8);
  check('Fire goes to each fire that still burns, the largest first', two.length === 2 && two[0].text === 'Fire, 5 cells burning' && two[1].text === 'Fire, 1 cell burning' && two[1].row === 0 && two[1].col === 7);
  check('to the middle of the whole fire, burnt ground included', two[0].row === 3 && two[0].col === 3.5 && two[0].reach === 4);
  let same2 = true, most = 0;
  for (const T of [180, 300, 420]) {
    const st = e.fireStateAt(T), list = burningSpots((k) => st[k] > 0, (k) => st[k] === FIRE_BURNING, GRID.rows, GRID.cols), count = st.filter((s) => s === FIRE_BURNING).length;
    if (list.reduce((s, f) => s + Number(/\d+/.exec(f.text)![0]), 0) !== count || !count) same2 = false;
    most = Math.max(most, count);
    for (let k = 0; k < N; k++) if (st[k] === FIRE_BURNING && !list.some((f) => Math.abs(Math.floor(k / GRID.cols) - f.row) <= f.reach / 2 && Math.abs((k % GRID.cols) - f.col) <= f.reach / 2)) same2 = false;
  }
  check('it names every burning cell of the engine once, and each lies in the picture', same2, `up to ${most} cells`);
  const herdAt = (id: string, state: string) => ({ id, state, location: { row: 1, col: 2 } }) as unknown as WildlifeAnomaly, seenFrom = (pct: number) => ({ row: 3, col: 4, confidence_pct: pct }) as unknown as FireObservation;
  const might = possibleFires([seenFrom(40), seenFrom(90)], [herdAt('W-1', 'detected'), herdAt('W-2', 'potential_fire'), herdAt('W-3', 'dismissed'), herdAt('W-4', 'verified_incident'), herdAt('W-5', 'investigating')]).map((s) => s.text);
  check('an animal event is listed as a possible fire only once it was made one', might.join('; ') === 'W-4, verified incident; W-2, potential fire; Satellite detection, 90% confidence; Satellite detection, 40% confidence');
  const seq: string[] = [], flat = {}, deep = {}, note = (name: string) => (p: { row: number } | null) => { seq.push(name + (p ? p.row : 'all')); }, early = justAsked();
  lookAt({ row: 5, col: 6, reach: 3 });
  const off2 = followPlace(flat, note('2D ')); followPlace(flat, note('again '))(); const off3 = followPlace(deep, note('3D '));
  lookAt(null); off2(); goTo(9, 9); const late = justAsked(); off3(); lookAt(null);
  check('the 2D map and the 3D view follow the same place, each once', seq.join('; ') === '2D 5; 3D 5; 2D all; 3D all; 3D 9', seq.join('; '));
  check('a page that opens knows when a panel has just named a place', !early && late);
  const zoom = zoomFor(10, 600), across = (40_075_017 * Math.cos((GRID.center[1] * Math.PI) / 180)) / 512 / 2 ** zoom * 300;
  check('ten cells take half of the free part of the map, and the map never comes closer than its picture is sharp', Math.abs(across - 10 * GRID.cellMeters) < 0.01 && zoomFor(20, 600) < zoom && zoomFor(1, 5000) === 15.2, `zoom ${zoom.toFixed(1)}`);
  check('the pictures of the landscape from above are there', ['study_1024', 'study_2048', 'study_4096', 'around_1536', 'around_3072', 'far_2560'].every((f) => existsSync(`${dir}aerial/${f}.webp`)));

  // ---- names on the maps
  const states: EventState[] = ['detected', 'potential_fire', 'dismissed', 'verified_incident', 'investigating'], data = { ...(boot as Bootstrap), zones: withPeakRisk(boot.zones, computeRisk(terrain, inputs.weather[sc.now_index])) }, bare = data.zones[0];
  const events = states.map((state, i) => ({ ...data.anomalies[0], id: `W-${i}`, species: 'Asian elephant', state }));
  const view = buildMapView({ mode: 'control', data, risks: [], base: 'none', overlays: new Set(['wildlife', 'zones']), hour: 0, anomalies: events, devices: [], plan: { uncovered_zone_ids: [bare.id], assignments: [] } as unknown as AllocationPlan, scenario: null });
  check('an animal event is named after its state, a possible fire only once it was made one', view.herds.map((h) => h.label).join('; ') === 'W-0, Asian elephant, detected; W-1, Asian elephant, potential fire; W-2, Asian elephant, dismissed; W-3, Asian elephant, verified incident; W-4, Asian elephant, investigating');
  check('possible fires, incidents and zones without cover must be read', view.herds.map((h) => Number(!!h.loud)).join('') === '01010' && view.labels.filter((l) => l.loud).map((l) => l.text).join() === `${bare.name}: no unit within 30 min`);

  // a crowd round one place, drawn with a pen that only writes down where names and badges come
  const W = 800, H = 500, words: { t: string; x: number; y: number; w: number }[] = [], discs: [number, number, number][] = [], kept: Record<string, unknown> = {}; let pill = [0, 0, 0];
  const does: Record<string, (...a: never[]) => unknown> = { measureText: (t: string) => ({ width: t.length * 6.2 }), roundRect: (x: number, y: number, w: number) => { pill = [x, y, w]; }, fillText: (t: string) => { words.push({ t, x: pill[0], y: pill[1], w: pill[2] }); }, drawImage: (_: unknown, x: number, y: number, w: number) => { discs.push([x + w / 2, y + w / 2, w / 2 - 3]); } };
  const paper = () => ({ width: 0, height: 0, getContext: () => new Proxy(kept, { get: (o, k) => does[k as string] ?? o[k as string] ?? (() => undefined), set: (o, k, v) => { o[k as string] = v; return true; } }) }) as unknown as HTMLCanvasElement;
  const page = globalThis as unknown as { document?: unknown; Path2D?: unknown };
  page.Path2D = class {}; page.document = { createElement: paper };
  const crowd = (turn: number): Pin[] => [
    ...Array.from({ length: 11 }, (_, i): Pin => ({ key: `u${i}`, x: 400 + Math.cos(i * 2.4 + turn) * (14 + i * 9), y: 0, z: 250 + Math.sin(i * 2.4 + turn) * (10 + i * 6), text: `Engine ${i}, standby`, colour: '#62d286', icon: 'engine', rank: 6 })),
    { key: 'g', x: 386, y: 0, z: 268, text: 'W-03, gaur, investigating', colour: '#87c6da', face: 2, rank: 7 },
    { key: 'f', x: 418, y: 0, z: 236, text: 'W-01, chital, potential fire', colour: '#fc7f41', face: 1, rank: 9, loud: true },
    { key: 'z', x: 380, y: 0, z: 284, text: 'West valley scrub: no unit within 30 min', colour: '#f75265', rank: 6.5, loud: true },
  ];
  let read = 0, hidden = 0, outside = 0, badges = true;
  for (let turn = 0; turn < 12; turn++) {
    const pins = new Pins(paper()), list = crowd(turn / 2); pins.size(W, H, 1); pins.keep = [200, 60, 640, 440]; pins.solid = [560, 60, 640, 120];
    for (let i = 0; i < 40; i++) { words.length = discs.length = 0; pins.draw(list, (p, o) => { o.sx = p.x; o.sy = p.z; o.d = 500; return true; }, () => false, 0.1, false); }
    const must = words.filter((w) => /potential fire|no unit/.test(w.t)), free = (a: typeof words[0]) => words.every((b) => a === b || a.x >= b.x + b.w || b.x >= a.x + a.w || Math.abs(a.y - b.y) >= 20) && discs.every(([x, y, q]) => x + q <= a.x || x - q >= a.x + a.w || y + q <= a.y || y - q >= a.y + 20);
    read += must.length; hidden += must.filter((w) => !free(w)).length; outside += words.filter((w) => w.x < 200 || w.x + w.w > 640 || w.y < 56 || w.y + 20 > 444).length;
    for (const p of list) if (p.rank >= 7 && !discs.some(([x, y]) => Math.hypot(x - p.x, y - (p.z - 20)) < 1)) badges = false;
  }
  // a warning takes the place above the ring of an open event, the legend the one below
  const tight = new Pins(paper()), pair: Pin[] = [{ key: 'z', x: 382, y: 0, z: 321, text: 'West valley scrub: no unit within 30 min', colour: '#f75265', rank: 6.5, loud: true }, { key: 'n', x: 406, y: 0, z: 334, text: 'W-07, wildlife anomaly, detected', colour: '#ffca43', rank: 7, ring: true }];
  tight.size(W, H, 1); tight.keep = [96, 60, 700, 480]; tight.solid = [96, 348, 360, 480];
  for (let i = 0; i < 40; i++) { words.length = discs.length = 0; tight.draw(pair, (p, o) => { o.sx = p.x; o.sy = p.z; o.d = 500; return true; }, () => false, 0.1, false); }
  const [one, other] = words, apart = words.length === 2 && (one.x >= other.x + other.w || other.x >= one.x + one.w || Math.abs(one.y - other.y) >= 20), onLegend = words.some((w) => w.x < 360 && w.y + 20 > 348);
  delete page.document; delete page.Path2D;
  check('in a crowd the names that must be read are all there', read === 24, `${read} of 24`);
  check('nothing lies on them, and no name leaves the free part of the map', hidden === 0 && outside === 0, `${hidden} covered, ${outside} outside`);
  check('the badges of open animal events stay whole', badges);
  check('an open event is named beside its ring when a warning and the legend leave no other place', apart && !onLegend, words.map((w) => w.t).join('; '));

  console.log(`${failed ? 'FAILED' : 'OK'}: ${n - failed} of ${n} checks passed`);
  if (failed) process.exitCode = 1;
}
void main();
