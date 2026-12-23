// Node test: the Wind Shift mission (disruptions without a restart, adaptive replanning) on the real database.
// From frontend/:  npm run wind:test        (add --study for the 10-seed original-vs-adaptive table)
//
// Mirrors the backend's tests/test_wind_shift.py, on this engine:
//  - a disruption changes the running engine; nothing restarts
//  - reweather with unchanged weather changes nothing, also with crews building lines; a wind reversal never
//    un-burns a cell
//  - reweather keeps each edge's timing: a line finished part-way across an edge does not slow it, and the distance
//    already covered uses the weather the edge really ran at (drifting weather, earlier shifts)
//  - the replanner ignores a fire nobody has reported
//  - a failed unit is never used again and no unit is ever added
//  - units never move faster than their speed (no teleporting)
//  - adaptive runs are deterministic, and match the original strategy until they first differ in policy
//  - replans cover both fronts and assign only usable units
//  - a disruption injected live gives the same run as the same disruption scheduled in the config
import * as server from '../../server/pyrasenseDb.mjs';

declare const process: { argv: string[]; exitCode?: number; cwd(): string };
const nodeImport = (m: string) => import(/* @vite-ignore */ m);

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };

async function main() {
  const fs = await nodeImport('node:fs');
  const path = await nodeImport('node:path');
  const pristine = path.resolve(process.cwd(), '..', 'database', server.PRISTINE_DB);
  fs.mkdirSync('.windtest', { recursive: true });
  const file = path.resolve('.windtest', 'test.db');
  fs.copyFileSync(pristine, file);
  const db = server.openDb(file, { readOnly: true });
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/bootstrap') return new Response(JSON.stringify(server.readBootstrap(db, { file: 'test.db' })), { status: 200 });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const { loadSource, sourceInfo } = await import('../services/source');
  await loadSource();
  const info = sourceInfo();
  const api = await import('../services/api');
  const data = await api.loadBootstrap();
  const { Engine } = await import('./engine');
  const { withDbScenarios } = await import('./persist');
  const { GRID } = await import('../config');
  const { N } = await import('../utils/spread');
  const { Fire, nearestBurnable } = await import('./fire');
  const { findFronts, replan } = await import('./replan');
  const inputs = {
    terrain: data.terrain, weather: data.weather, units: data.units, assets: data.assets,
    devices: data.devices.filter((d) => d.kind === 'camera_trap' || d.kind === 'thermal_camera'), herds: info.herds ?? undefined,
  };
  const scenarios = withDbScenarios(info.simConfigs);
  const ws = scenarios.find((s) => s.id === 'CFG-WIND-SHIFT');
  check(info.kind === 'database' && !!ws, `Wind Shift scenario read from the database (${ws?.name ?? 'missing'})`);
  if (!ws) { process.exitCode = 1; return; }
  check(ws.disruptions?.length === 1 && ws.disruptions[0].at_min === 240 && ws.policy.replan === 'adaptive',
    `its disruption: at ${ws.disruptions?.[0].at_min} min, wind ${JSON.stringify(ws.disruptions?.[0].wind)}, fails ${ws.disruptions?.[0].unit_failures}, new fire ${JSON.stringify(ws.disruptions?.[0].ignitions)}; replan ${ws.policy.replan}`);

  const dTick = Math.floor(ws.disruptions![0].at_min! / 10) + 1;
  const T = (dTick - 1) * 10;

  // ---- disruption applied to the running engine; burned cells never come back ----
  const e = new Engine(inputs, ws);
  while (e.tick < dTick - 1) e.step();
  const before = e.w.fire.arrival.slice();
  const unitsBefore = e.w.units.length;
  e.step();
  let unburned = 0;
  for (let k = 0; k < N; k++) if (before[k] <= T && e.w.fire.arrival[k] !== before[k]) unburned++;
  const rec = e.w.disruptions[0];
  check(!!rec && rec.tick === dTick && rec.t_min === T, `disruption applied at step ${rec?.tick} (minute ${rec?.t_min}) without a restart`);
  check(unburned === 0, `no cell reached before the disruption changed its time (${unburned})`);
  check(!!rec?.wind && Math.abs(((rec.wind.after.wind_from_deg - rec.wind.before.wind_from_deg + 540) % 360) - 180) > 90 && rec.wind.after.wind_speed_m_s === 8,
    `wind ${rec?.wind?.before.wind_from_deg}° ${rec?.wind?.before.wind_speed_m_s} m/s -> ${rec?.wind?.after.wind_from_deg}° ${rec?.wind?.after.wind_speed_m_s} m/s, ${rec?.wind?.cells_retimed} cells re-timed`);
  check(rec?.unit_failures.length === 1 && rec.unit_failures[0].unit_id === 'E-1', `E-1 failed (was ${rec?.unit_failures[0]?.was}, ${rec?.unit_failures[0]?.line_cells_kept} line cells kept)`);
  check(rec?.ignitions.length === 1, `second fire started at ${JSON.stringify(rec?.ignitions[0])}`);
  e.run();
  const s = e.summary!;
  const failedUsed = e.w.dispatches.some((d) => d.unit_id === 'E-1' && d.dispatched_min >= T);
  check(!failedUsed && e.w.units.find((u) => u.unit.id === 'E-1')!.failed, 'the failed unit is never dispatched again');
  check(e.w.units.length === unitsBefore, `no unit added (${e.w.units.length})`);

  // ---- reweather with unchanged weather is exact, mid-run, with crews building lines ----
  // Constant weather, as in the backend's test: with hourly weather every pending edge was timed with its own step's
  // weather, so re-timing them all to the current weather is a real change, not a no-op.
  // Minute 360: crews have been building lines for a while.
  const probe = new Engine(inputs, { ...ws, disruptions: [], weather: { wind_speed_m_s: 3, wind_from_deg: 200, relative_humidity_pct: 35 } });
  while (probe.tick < 36) probe.step();
  const Tp = probe.tick * 10;
  let lineCells = 0;
  for (let k = 0; k < N; k++) if (probe.w.fire.lineAt[k] <= Tp) lineCells++;
  const fx = probe.w.fire.clone();
  const wx = { wind_speed_m_s: probe.w.weather.wind_speed_m_s, wind_from_deg: probe.w.weather.wind_from_deg, rh_pct: probe.w.weather.relative_humidity_pct };
  const ref = probe.w.fire.clone();
  fx.reweather(Tp, wx, wx);
  fx.advance(Tp + 240, wx);
  ref.advance(Tp + 240, wx);
  let maxDiff = 0;
  for (let k = 0; k < N; k++) {
    const a = fx.arrival[k], b = ref.arrival[k];
    if (a === Infinity && b === Infinity) continue;
    maxDiff = Math.max(maxDiff, Math.abs(a - b));
  }
  if (process.argv.includes('--debug')) {
    for (let k = 0; k < N; k++) {
      const a = fx.arrival[k], b = ref.arrival[k];
      if ((a === Infinity) !== (b === Infinity) || Math.abs(a - b) > 1e-6) {
        const pre = probe.w.fire.arrival[k];
        console.log('diff cell', k, Math.floor(k / GRID.cols), k % GRID.cols, 'reweathered', a, 'reference', b, 'before', pre, 'line', probe.w.fire.lineAt[k], 'blocked', probe.w.fire.blocked[k]);
      }
    }
  }
  check(maxDiff < 1e-6 && lineCells > 0,
    `reweather with the same weather changes nothing at minute ${Tp}, with ${lineCells} line cells built by then (max difference ${maxDiff.toExponential(2)} min)`);

  // ---- reweather keeps each edge's timing, on the fire model alone (backend: the two reweather regression tests) ----
  const W = { wind_speed_m_s: 6, wind_from_deg: 90, rh_pct: 30 };
  const cell0 = e.ignitions[0].row * GRID.cols + e.ignitions[0].col;
  const fireTo = (until: number) => { const f = new Fire(data.terrain); f.ignite(cell0, 0); f.advance(until, W); return f; };
  const maxGap = (a: Float64Array, b: Float64Array) => {
    let d = 0;
    for (let k = 0; k < N; k++) if (a[k] !== Infinity || b[k] !== Infinity) d = Math.max(d, Math.abs(a[k] - b[k]));
    return d;
  };
  {
    // A line registered at minute 100 and finished at 105 on cells the fire reaches after 130. Edges that left their cell
    // before 105 run at full speed, as `advance` scheduled them; a reweather at 120 must keep that.
    const a = fireTo(100), b = fireTo(100);
    const ahead = Array.from({ length: N }, (_, k) => k).filter((k) => a.arrival[k] > 130 && a.arrival[k] < Infinity)
      .sort((p, q) => a.arrival[p] - a.arrival[q] || p - q).slice(0, 12);
    for (const f of [a, b]) { for (const k of ahead) f.lineAt[k] = 105; f.advance(120, W); }
    b.reweather(120, W, W);
    a.advance(600, W);
    b.advance(600, W);
    const d = maxGap(a.arrival, b.arrival);
    check(ahead.length > 0 && d < 1e-6,
      `reweather stays exact when a line is finished part-way across an edge (${ahead.length} line cells, max difference ${d.toExponential(2)} min)`);
  }
  {
    // Weather drifting step by step, then a shift. The distance already covered uses the weather each cell spread
    // with, then each earlier shift's weather, never the `before` argument.
    const drifting = () => {
      const f = new Fire(data.terrain);
      f.ignite(cell0, 0);
      for (let k = 1; k <= 12; k++) f.advance(10 * k, { ...W, wind_from_deg: 90 + 4 * k, wind_speed_m_s: 5 + 0.2 * k });
      return f;
    };
    const X = { ...W, wind_from_deg: 270, wind_speed_m_s: 8 };
    const a = drifting(), b = drifting(), c = drifting();
    let reached = 0;
    for (let k = 0; k < N; k++) if (a.arrival[k] <= 120) reached++;
    a.reweather(120, W, X);
    b.reweather(120, X, X); // a wrong `before` changes nothing: every reached cell has spread
    const d1 = maxGap(a.arrival, b.arrival);
    c.reweather(120, W, X);
    a.advance(200, X);
    c.advance(200, X);
    c.reweather(200, X, X); // a second shift to the same weather changes nothing
    a.advance(700, X);
    c.advance(700, X);
    const d2 = maxGap(a.arrival, c.arrival);
    check(reached > 1 && d1 < 1e-6 && d2 < 1e-6,
      `reweather uses each edge's real rate history: drifting weather, then a second shift (max differences ${d1.toExponential(2)} and ${d2.toExponential(2)} min)`);
  }

  // ---- units never teleport ----
  let worst = 0, who = '';
  for (let i = 1; i < e.frames.length; i++) {
    for (const u of e.frames[i].units) {
      const p = e.frames[i - 1].units.find((x) => x.id === u.id)!;
      const unit = data.units.find((x) => x.id === u.id)!;
      const km = Math.hypot(u.row - p.row, u.col - p.col) * GRID.cellMeters / 1000;
      const ratio = km / ((unit.speed_kmh / 60) * 10 / 1.35 + 1e-9);
      if (ratio > worst) { worst = ratio; who = `${u.id} at step ${i}`; }
    }
  }
  check(worst <= 1.0001, `no unit moves faster than its speed (worst ${(worst * 100).toFixed(0)}% of the allowed straight-line distance, ${who})`);

  // ---- replans: both fronts, only usable units ----
  const replans = e.w.replans;
  const badAssign = replans.flatMap((r) => r.assignments).filter((a) => a.unit_id === 'E-1' || !data.units.find((u) => u.id === a.unit_id && (u.status === 'available' || u.status === 'cooldown')));
  check(replans.length > 0 && badAssign.length === 0, `${replans.length} replans, ${replans.reduce((n, r) => n + r.assignments.length, 0)} assignments, none to a failed or held unit`);
  check((s.metrics.fronts_planned_max ?? 0) >= 2, `planner worked on ${s.metrics.fronts_planned_max} fronts at once`);
  check(replans.every((r) => r.elapsed_ms >= 0 && r.evaluations > 0), `every replan ran forecasts (max ${Math.max(...replans.map((r) => r.elapsed_ms))} ms in Node)`);

  // ---- every front has its own id at every step (the UI and unit assignments key on it) ----
  const dupAt = e.frames.findIndex((f) => new Set(f.fronts.map((x) => x.id)).size !== f.fronts.length);
  check(dupAt === -1, `front ids are unique at every step${dupAt >= 0 ? ` (duplicate at step ${dupAt}: ${e.frames[dupAt].fronts.map((x) => x.id).join(', ')})` : ''}`);

  // ---- the replanner ignores a fire nobody has reported (backend: test_replan_ignores_an_unreported_fire) ----
  // Without the scheduled disruption, so the only other fire is the test's own: lit by the settlement an hour before
  // the replan, once the first reported fire is a front. (In this engine the first alert comes after minute 240.)
  {
    const calm = { ...ws, disruptions: [] };
    const outs: ReturnType<typeof replan>[] = [];
    const texts: string[] = [];
    let lit = false, far = false, burning = 0, at = '', Tr = 0;
    for (const withSpot of [false, true]) {
      const r = new Engine(inputs, calm);
      while (!r.done && findFronts(r.w, r.tick * 10, false).fronts.length === 0) r.step();
      Tr = r.tick * 10;
      if (withSpot) {
        const [sr, sc] = nearestBurnable(data.terrain, 55, 46)!; // by the settlement, far from the reported fire
        const k = sr * GRID.cols + sc;
        at = `${sr}, ${sc}`;
        far = r.w.alerts.length > 0 && r.w.alerts.every((al) => Math.hypot(al.row - sr, al.col - sc) > 20);
        lit = r.w.fire.arrival[k] === Infinity && r.w.fire.ignite(k, Tr - 60);
        r.w.fire.advance(Tr, { wind_speed_m_s: r.w.weather.wind_speed_m_s, wind_from_deg: r.w.weather.wind_from_deg, rh_pct: r.w.weather.relative_humidity_pct });
        for (let j = 0; j < N; j++) if (r.w.fire.arrival[j] <= Tr && Math.hypot(Math.floor(j / GRID.cols) - sr, (j % GRID.cols) - sc) < 10) burning++;
      }
      const out = replan(r.w, Tr, ['test']);
      outs.push(out);
      texts.push(JSON.stringify({ before: out.before, after: out.after, assignments: out.assignments, kept: out.kept }));
    }
    const [x, y] = outs;
    check(lit && far && x.before.new_ha > 0 && texts[0] === texts[1],
      `the replanner ignores a fire nobody has reported (minute ${Tr}: a fire at ${at}, ${burning} cell${burning === 1 ? '' : 's'} burning, ${far ? 'over 20 cells from every alert' : 'TOO CLOSE TO AN ALERT'}): `
      + `3 h forecast ${x.before.new_ha} vs ${y.before.new_ha} ha before, ${x.after.new_ha} vs ${y.after.new_ha} ha after, `
      + `places threatened ${x.before.assets_threatened.length} vs ${y.before.assets_threatened.length}, `
      + `${x.assignments.length} vs ${y.assignments.length} assignments`);
  }

  // ---- determinism; original and adaptive identical until the policy first differs ----
  const h1: string[] = [], h2: string[] = [], h3: string[] = [];
  const a1 = new Engine(inputs, ws), a2 = new Engine(inputs, ws), o = new Engine(inputs, ws, { policy: { ...ws.policy, replan: 'none' } });
  while (!a1.done) { a1.step(); a2.step(); o.step(); h1.push(a1.stateHash()); h2.push(a2.stateHash()); h3.push(o.stateHash()); }
  check(h1.join() === h2.join(), 'two adaptive runs with the same seed match at every step');
  const firstReplanTick = a1.w.replans[0]?.tick ?? Infinity;
  const split = h1.findIndex((h, i) => h !== h3[i]) + 1;
  check(split >= Math.min(firstReplanTick, dTick), `original and adaptive match until step ${split - 1} (first replan at step ${firstReplanTick}, disruption at step ${dTick})`);

  // ---- a live disruption equals the scheduled one ----
  const live = new Engine(inputs, { ...ws, disruptions: [] });
  while (live.tick < dTick - 1) live.step();
  const { at_min: _skip, ...spec } = ws.disruptions![0];
  void _skip;
  live.act({ kind: 'disrupt', id: 'live', by: 'operator', spec });
  live.run();
  check(live.stateHash() === a1.stateHash() && live.summary!.metrics.final_area_ha === a1.summary!.metrics.final_area_ha,
    `live disruption gives the same run as the scheduled one (${live.summary!.metrics.final_area_ha} vs ${a1.summary!.metrics.final_area_ha} ha)`);

  if (process.argv.includes('--debug')) {
    for (const ev of a1.w.events) if (ev.t_min <= 300 && !/thermal_hot_spot|satellite_pass/.test(ev.kind)) console.log(`  t=${ev.t_min} ${ev.kind}: ${ev.text}`);
    for (const ev of a1.w.events) if (ev.t_min > 300 && /replan|dispatch|released|alert_raised|verified|contained|asset|no_units/.test(ev.kind)) console.log(`  t=${ev.t_min} ${ev.kind}: ${ev.text}`);
  }
  if (process.argv.includes('--debug')) for (const r of a1.w.replans) console.log(JSON.stringify({ id: r.replan_id, t: r.t_min, reasons: r.reasons, fronts: r.fronts.map((f) => `${f.label}:${f.id}@${f.centroid} ${f.active_cells}c`), kept: r.kept, assign: r.assignments.map((x) => `${x.unit_id}->${x.front_label} ${x.target} gain ${x.gain_ha}`), before: r.before, after: r.after, ev: r.evaluations }));
  const m = s.metrics, om = o.summary!.metrics;
  console.log(`\nSeed ${ws.seed}, in this simulation: burned after the disruption ${om.area_added_after_disruption_ha} ha original vs ${m.area_added_after_disruption_ha} ha adaptive;`
    + ` final ${om.final_area_ha} vs ${m.final_area_ha} ha; places reached after ${om.assets_reached_after_disruption} vs ${m.assets_reached_after_disruption};`
    + ` ${m.replans} replans, ${m.units_reassigned} reassignments, units busy ${m.unit_busy_after_disruption_pct}% after.`);

  if (process.argv.includes('--study')) {
    const rows: string[] = [];
    const med = (xs: number[]) => { const a = [...xs].sort((p, q) => p - q); return a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2; };
    const orig: number[] = [], adapt: number[] = [], diff: number[] = [];
    let better = 0, equal = 0, worse = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const x = new Engine(inputs, ws, { seed, policy: { ...ws.policy, replan: 'none' } }).run().metrics;
      const y = new Engine(inputs, ws, { seed }).run().metrics;
      const ox = x.area_added_after_disruption_ha ?? 0, ay = y.area_added_after_disruption_ha ?? 0;
      orig.push(ox); adapt.push(ay); diff.push(ay - ox);
      if (ay < ox) better++; else if (ay === ox) equal++; else worse++;
      rows.push(`seed ${seed}: original ${ox} ha after (final ${x.final_area_ha}, places ${x.assets_reached}) | adaptive ${ay} ha after (final ${y.final_area_ha}, places ${y.assets_reached}, ${y.replans} replans)`);
    }
    console.log(rows.join('\n'));
    console.log(`median burned after the disruption: original ${med(orig)} ha, adaptive ${med(adapt)} ha, paired difference ${med(diff)} ha; adaptive better/equal/worse ${better}/${equal}/${worse}`);
  }

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll Wind Shift checks passed.');
  process.exitCode = failures ? 1 : 0;
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
