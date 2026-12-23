// Node test: the website on the real database, end to end, without a browser.
// From frontend/:  npm run db:test
//
// 1. Copies database/pyrasense_demo.db to .dbtest/test.db (the shipped file is never written).
// 2. Loads it through the same code the website uses (services/source.ts -> services/api.ts),
//    with fetch() answered by the same server functions the dev server uses (server/pyrasenseDb.mjs).
// 3. Runs every scenario, including the database's own sim_configs, on the database's terrain,
//    weather, cameras, units and herds.
// 4. Saves a run, an edited-ignition run and a strategy comparison, and reads them back.
// 5. Checks bad save requests are refused without leaving half-written rows.
import * as server from '../../server/pyrasenseDb.mjs';

declare const process: { argv: string[]; exitCode?: number; cwd(): string };
// Node built-ins are loaded at run time so the project needs no Node type package.
const nodeImport = (m: string) => import(/* @vite-ignore */ m);

let failures = 0;
const check = (ok: boolean, msg: string) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };
const finite = (...v: (number | null | undefined)[]) => v.every((x) => x === null || x === undefined || Number.isFinite(x));

type Sqlite = { prepare(sql: string): { all(...p: unknown[]): Record<string, unknown>[]; get(...p: unknown[]): Record<string, unknown> } ; close(): void };
const rows = (db: server.Db, sql: string) => (db as unknown as Sqlite).prepare(sql).all();
const count = (db: server.Db, table: string) => Number((db as unknown as Sqlite).prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);

async function main() {
  const fs = await nodeImport('node:fs');
  const path = await nodeImport('node:path');
  const crypto = await nodeImport('node:crypto');
  const sha = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') as string;

  const pristine = path.resolve(process.cwd(), '..', 'database', server.PRISTINE_DB);
  if (!fs.existsSync(pristine)) throw new Error(`Database not found: ${pristine} (run this from frontend/)`);
  const before = sha(pristine);
  fs.mkdirSync('.dbtest', { recursive: true });
  const file = path.resolve('.dbtest', 'test.db');
  fs.copyFileSync(pristine, file);
  const db = server.openDb(file);

  // fetch() as the website sees it, answered by the dev server's own functions.
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    try {
      if (url === '/api/bootstrap') return json(200, server.readBootstrap(db, { file: 'test.db' }));
      if (url === '/api/sim-runs' && method === 'GET') return json(200, { runs: server.listRuns(db), comparisons: server.listComparisons(db) });
      if (url === '/api/sim-runs' && method === 'POST') return json(201, server.saveRun(db, JSON.parse(String(init?.body))));
      if (url === '/api/sim-comparisons' && method === 'POST') return json(201, server.saveComparison(db, JSON.parse(String(init?.body))));
      return json(404, { error: `No route ${method} ${url}` });
    } catch (e) {
      return json(400, { error: e instanceof Error ? e.message : String(e) });
    }
  }) as typeof fetch;

  // ---- 1. Loading, exactly as the website does ----
  const cfg = await import('../config');
  const { loadSource, sourceInfo } = await import('../services/source');
  await loadSource();
  const info = sourceInfo();
  check(info.kind === 'database', `website reads the database (${info.kind}${info.reason ? `: ${info.reason}` : ''})`);
  check(cfg.GRID.rows === 64 && cfg.GRID.cols === 64, `study area comes from the database: ${cfg.GRID.rows} x ${cfg.GRID.cols}`);
  check(cfg.HOURS === 72 && cfg.NOW_INDEX === 62, `time window from the database: ${cfg.HOURS} h, now = hour ${cfg.NOW_INDEX}`);
  check(info.terrainReal && /Copernicus/.test(info.elevationSource ?? ''), `terrain labelled real: ${info.elevationSource} / ${info.landCoverSource}`);
  check(info.soilMoistureAreaWide, 'soil moisture is flagged as one area-wide value');

  const api = await import('../services/api');
  const data = await api.loadBootstrap();
  check(data.warnings.length === 0, `data check needs no repairs (${data.warnings.length}${data.warnings.length ? ': ' + data.warnings.join(' | ') : ''})`);
  check(data.terrain.length === 4096 && data.shade.length === 4096, `terrain ${data.terrain.length} cells, hillshade ${data.shade.length}`);
  check(data.weather.length === 72 && data.weather.every((w) => finite(w.temperature_c, w.wind_speed_m_s, w.soil_moisture_0_7cm_m3_m3)), `weather ${data.weather.length} hours, all numbers valid`);
  check(data.devices.length === 13 && data.devices.every((d) => d.kind === 'camera_trap' || d.kind === 'thermal_camera'), `${data.devices.length} devices, cameras only`);
  check(data.anomalies.length === 4 && data.anomalies.every((a) => a.evidence.length > 0 && a.log.length > 0), `${data.anomalies.length} wildlife anomalies with evidence and history`);
  check(data.zones.every((z) => z.peak_risk), `every zone has a peak risk (${data.zones.map((z) => `${z.id} ${z.peak_risk}`).join(', ')})`);
  check(!data.services.some((s) => /backend api/i.test(s.name) && s.status === 'connected'), 'no false "Backend API connected" row');
  check(data.services.some((s) => s.name === 'Database' && s.status === 'connected'), 'Database service row shown as connected');

  // ---- 2. Every scenario on the database's data ----
  const { Engine } = await import('./engine');
  const { COMPARISON_VARIANTS } = await import('./params');
  const { runComparison } = await import('./compare');
  const { withDbScenarios, configIdFor, runPayload, comparisonPayload } = await import('./persist');
  const inputs = {
    terrain: data.terrain, weather: data.weather, units: data.units, assets: data.assets,
    devices: data.devices.filter((d) => d.kind === 'camera_trap' || d.kind === 'thermal_camera'),
    herds: info.herds ?? undefined,
  };
  check((info.herds ?? []).length === 5, `${(info.herds ?? []).length} herds from wildlife_herds`);
  const scenarios = withDbScenarios(info.simConfigs);
  const dbSc = scenarios.find((s) => s.id === 'CFG-DEMO-NE') as (typeof scenarios)[number] & { from_database?: boolean } | undefined;
  check(!!dbSc && dbSc.from_database === true, `database scenario listed: ${dbSc?.name ?? 'missing'}`);

  const { GRID } = cfg;
  for (const sc of scenarios) {
    const e = new Engine(inputs, sc);
    const s = e.run();
    const f = e.frames[e.frames.length - 1];
    const inGrid = f.herds.every((h) => h.row >= 0 && h.row < GRID.rows && h.col >= 0 && h.col < GRID.cols)
      && f.units.every((u) => u.row >= 0 && u.row < GRID.rows && u.col >= 0 && u.col < GRID.cols);
    const m = s.metrics;
    if (process.argv.includes('--verbose')) console.log(sc.id, JSON.stringify(m), 'alerts', e.w.alerts.length, 'sat', e.w.events.filter((x) => x.kind.includes('sat')).length, 'cams', inputs.devices.map((d) => `${d.id}@${d.row},${d.col}:${d.status}`).join(' '));
    check(e.done && inGrid && finite(...Object.values(m) as (number | null)[]) && e.frames.length === e.w.total + 1,
      `${sc.id}: ${e.frames.length - 1} steps, ${m.final_area_ha} ha burned, first alert ${m.first_alert_min === null ? 'none' : `${m.first_alert_min} min`}, all in the study area`);
  }

  // Same seed, same run (the database scenario).
  const a = new Engine(inputs, dbSc!).run().metrics, b = new Engine(inputs, dbSc!).run().metrics;
  check(JSON.stringify(a) === JSON.stringify(b), 'database scenario is repeatable with the same seed');

  // ---- 3. Saving, as the website does ----
  const e = new Engine(inputs, dbSc!);
  e.run();
  const saved = await api.saveSimRun(runPayload(e, { ...dbSc!, id: configIdFor(dbSc!, null) }, [], Date.now()));
  check(saved.config_id === 'CFG-DEMO-NE', `run saved under the database scenario's own id (${saved.config_id})`);
  const run = server.listRuns(db).find((r) => r.id === saved.run_id);
  check(!!run && run.frames === e.frames.length && run.events === e.w.events.length && run.status === 'done',
    `run read back: ${run?.frames} frames, ${run?.events} events, status ${run?.status}`);
  check(run?.final_area_ha === e.summary!.metrics.final_area_ha, `saved burned area matches the run (${run?.final_area_ha} ha)`);
  check(info.runs.some((r) => r.id === saved.run_id), 'saved-runs list refreshed after saving');

  const moved = new Engine(inputs, { ...dbSc!, ignitions: [{ ...dbSc!.ignitions[0], row: 20, col: 20 }] });
  moved.run();
  const mv = await api.saveSimRun(runPayload(moved, { ...moved.w.cfg, id: configIdFor(dbSc!, [20, 20]) }, [], Date.now()));
  check(mv.config_id === 'web-CFG-DEMO-NE-r20c20', `edited fire start saved as its own config (${mv.config_id})`);
  check((server.readBootstrap(db).simConfigs as { id: string }[]).every((c) => !c.id.startsWith('web-')), 'website-made configs are not offered back as database scenarios');

  const cmp = await runComparison(inputs, dbSc!, COMPARISON_VARIANTS, [1, 2, 3]);
  const cs = await api.saveSimComparison(comparisonPayload({ ...dbSc!, id: configIdFor(dbSc!, null) }, cmp!));
  check(cs.runs === COMPARISON_VARIANTS.length * 3, `comparison saved with ${cs.runs} linked runs`);
  check(count(db, 'sim_comparison_runs') === cs.runs, `sim_comparison_runs has ${count(db, 'sim_comparison_runs')} rows`);

  // ---- 3b. Wind Shift: the database's own disruption scenario, and a live disruption saved as an operator action ----
  const wsc = scenarios.find((s) => s.id === 'CFG-WIND-SHIFT');
  check(!!wsc && wsc.disruptions?.length === 1 && !scenarios.some((s) => s.id === 'wind-shift'),
    `Wind Shift scenario from the database, built-in copy hidden (${scenarios.map((s) => s.id).join(', ')})`);
  const we = new Engine(inputs, { ...wsc!, disruptions: [] });
  const liveAct = { kind: 'disrupt' as const, id: 'DSR-live', by: 'operator', spec: { ...wsc!.disruptions![0], at_min: undefined } };
  while (we.tick < 24) we.step();
  we.act(liveAct);
  const actTick = we.tick;
  we.run();
  check(we.w.disruptions.length === 1 && we.w.disruptions[0].source === 'operator', `live disruption applied (${we.w.disruptions[0]?.id}, ${we.w.replans.length} replans)`);
  const wsSaved = await api.saveSimRun(runPayload(we, { ...we.w.cfg, id: configIdFor(wsc!, null) }, [{ tick: actTick, action: liveAct }], Date.now()));
  const actRows = rows(db, `SELECT action, payload FROM sim_operator_actions WHERE run_id = '${wsSaved.run_id}'`);
  check(actRows.length === 1 && actRows[0].action === 'disrupt' && JSON.parse(String(actRows[0].payload)).spec.unit_failures[0] === 'E-1',
    `disrupt action stored in sim_operator_actions (${actRows.map((r) => r.action).join(', ')})`);
  const wm = rows(db, `SELECT metric, value, unit FROM sim_metrics WHERE run_id = '${wsSaved.run_id}' AND metric IN ('replans', 'unit_busy_after_disruption_pct', 'area_added_after_disruption_ha')`);
  check(wm.length === 3 && wm.some((r) => r.metric === 'unit_busy_after_disruption_pct' && r.unit === '%'),
    `Wind Shift metrics stored: ${wm.map((r) => `${r.metric}=${r.value} ${r.unit}`).join(', ')}`);
  const cfgRow = rows(db, `SELECT disruptions FROM sim_configs WHERE id = 'CFG-WIND-SHIFT'`)[0];
  check(JSON.parse(String(cfgRow?.disruptions ?? '[]')).length === 1, 'the database scenario keeps its scheduled disruption');

  // ---- 3c. The online version (npm run build:online): the same contents inside the build, runs kept in the browser ----
  const { snapshot, siteUrl } = await import('../../server/online.mjs');
  const shipped = server.openDb(pristine, { readOnly: true });
  const local = server.readBootstrap(shipped, { file: server.PRISTINE_DB }), copy = snapshot(path.dirname(pristine));
  check(JSON.stringify({ ...copy, services: null }) === JSON.stringify({ ...local, services: null }), 'the online copy holds exactly what the local server reads from the shipped file');
  check(copy.meta.runs.length === local.meta.runs.length && copy.meta.db_file === server.PRISTINE_DB && !JSON.stringify(copy.services).includes('local web server'), `the online copy is of the shipped file, not of your own runs (${copy.meta.runs.length} runs in it)`);
  (shipped as unknown as Sqlite).close();
  check(siteUrl('/nowhere', { SITE_URL: 'https://example.org/' }) === 'https://example.org' && siteUrl('/nowhere', {}) === null, 'the site address comes from SITE_URL or .firebaserc, and is left out when there is none');
  const store = new Map<string, string>(); let full = false;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { if (full) throw new Error('storage is full'); store.set(k, v); } } });
  const kept = await import('../services/browserRuns');
  const same = (x: object, y: object) => { const t = (o: object) => JSON.stringify(Object.entries(o).filter(([k]) => !['id', 'created_at', 'finished_at'].includes(k)).sort()); return t(x) === t(y); };
  const own = { ...dbSc!, id: configIdFor(dbSc!, null) }, kr = kept.keepRun(runPayload(e, own, [], Date.now())), kc = kept.keepComparison(comparisonPayload(own, cmp!));
  check(kept.browserRuns().runs[0].id === kr.run_id && same(kept.browserRuns().runs[0], run!), 'a run kept in the browser is listed just like the same run in the database');
  check(kc.runs === cs.runs && same(kept.browserRuns().comparisons[0], server.listComparisons(db).find((c) => c.id === cs.comparison_id)!), 'so is a comparison');
  for (let i = 0; i < 30; i++) kept.keepRun(runPayload(e, own, [], Date.now()));
  check(kept.browserRuns().runs.length === 25 && kept.browserRuns().comparisons.length === 1, 'the browser keeps the 25 newest runs');
  full = true; let told = ''; try { kept.keepRun(runPayload(e, own, [], Date.now())); } catch (err) { told = String(err); }
  store.set('pyrasense-runs', '{broken'); check(/storage is full/.test(told) && kept.browserRuns().runs.length === 0, 'full or broken browser storage is reported, never a crash');

  // ---- 4. Bad requests are refused and leave nothing behind ----
  const runsBefore = count(db, 'sim_runs'), framesBefore = count(db, 'sim_frames');
  const refused = async (body: unknown) => { try { await api.saveSimRun(body); return false; } catch { return true; } };
  check(await refused({}), 'empty save request refused');
  check(await refused({ ...runPayload(e, { ...dbSc!, id: 'web-too-short', duration_min: 5 }, [], Date.now()) }), 'run shorter than an hour refused (CHECK constraint)');
  check(await refused({ ...runPayload(e, { ...dbSc!, id: configIdFor(dbSc!, null) }, [], Date.now()), seed: 'x' }), 'non-numeric seed refused');
  check(count(db, 'sim_runs') === runsBefore && count(db, 'sim_frames') === framesBefore, 'refused saves left no partial rows');

  // ---- 5. The database is still sound, and the shipped file was not touched ----
  check(rows(db, 'PRAGMA foreign_key_check').length === 0, 'foreign keys consistent');
  check(rows(db, 'PRAGMA integrity_check')[0].integrity_check === 'ok', 'SQLite integrity check ok');
  (db as unknown as Sqlite).close();
  check(sha(pristine) === before, 'database/pyrasense_demo.db unchanged');

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll database checks passed.');
  process.exitCode = failures ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
