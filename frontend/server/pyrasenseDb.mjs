// PYRASENSE database layer. Runs inside the Vite dev / preview server (Node), never in the
// browser. Reads the SQLite database made by the backend team (database/pyrasense_demo.db)
// and maps its rows to the shapes the website already uses; saves simulation runs and
// strategy comparisons back into its sim_* tables.
//
// Uses Node's built-in SQLite (node:sqlite, Node 22.13+), so nothing extra is installed.
// Plain JavaScript so it needs no Node type package; types are in pyrasenseDb.d.mts.
//
// Writes never touch the shipped file: on first start it is copied to
// database/pyrasense_local.db and the copy is used. Set PYRASENSE_DB to use another file.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
// Loaded this way so an older Node still starts the site: it then shows the demo data and says why.
const { DatabaseSync } = await import('node:sqlite').catch(() => ({ DatabaseSync: null }));

export const PRISTINE_DB = 'pyrasense_demo.db';
export const LOCAL_DB = 'pyrasense_local.db';
const MAX_BODY = 25 * 1024 * 1024;

// ---------- small helpers ----------

/** '2021-03-14 13:00:00.000000' (SQLAlchemy style) -> '2021-03-14T13:00:00.000Z'. */
export function iso(v) {
  if (v === null || v === undefined || v === '') return null;
  let s = String(v).trim().replace(' ', 'T');
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(s)) s += 'Z';
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** ISO or ms -> the format already used in this database ('YYYY-MM-DD HH:MM:SS.ffffff', UTC). */
export function dbTime(v = Date.now()) {
  const d = typeof v === 'number' ? new Date(v) : new Date(iso(v) ?? Date.now());
  return d.toISOString().replace('T', ' ').replace('Z', '000');
}

const json = (v, fallback) => {
  if (v === null || v === undefined) return fallback;
  try { return JSON.parse(v); } catch { return fallback; }
};
const plain = (r) => (r ? { ...r } : r);
const all = (db, sql, ...p) => db.prepare(sql).all(...p).map(plain);
const one = (db, sql, ...p) => plain(db.prepare(sql).get(...p));

// ---------- opening ----------

/**
 * Which database file to use. `dir` is the project's database/ folder.
 * Returns the path, and whether the working copy was just created.
 */
export function resolveDbPath(dir, env = process.env) {
  if (env.PYRASENSE_DB) return { file: path.resolve(env.PYRASENSE_DB), created: false };
  const pristine = path.join(dir, PRISTINE_DB);
  const local = path.join(dir, LOCAL_DB);
  if (fs.existsSync(local)) {
    // A newer shipped database (new schema revision) replaces an older working copy. The old copy
    // is kept beside it, renamed, so runs saved in it are not lost.
    const have = revisionOf(local), ship = fs.existsSync(pristine) ? revisionOf(pristine) : null;
    if (!ship || have === ship) return { file: local, created: false };
    const kept = path.join(dir, `pyrasense_local.before-${have ?? 'unknown'}.db`);
    fs.renameSync(local, kept);
    for (const ext of ['-wal', '-shm', '-journal']) if (fs.existsSync(local + ext)) fs.rmSync(local + ext);
    fs.copyFileSync(pristine, local);
    return { file: local, created: true, upgradedFrom: have, keptAs: path.basename(kept) };
  }
  if (!fs.existsSync(pristine)) throw new Error(`Database not found: ${pristine}`);
  fs.copyFileSync(pristine, local);
  return { file: local, created: true };
}

/** The Alembic schema revision of a database file, or null. */
export function revisionOf(file) {
  if (!DatabaseSync) return null;
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    return db.prepare('SELECT version_num FROM alembic_version LIMIT 1').get()?.version_num ?? null;
  } catch { return null; } finally { db?.close(); }
}

/** What this database's schema supports (older files lack the Wind Shift columns). */
function features(db) {
  const cols = all(db, 'PRAGMA table_info(sim_configs)').map((c) => c.name);
  const acts = one(db, "SELECT sql FROM sqlite_master WHERE name = 'sim_operator_actions'")?.sql ?? '';
  return { disruptions: cols.includes('disruptions'), disruptAction: acts.includes("'disrupt'") };
}

export function openDb(file, { readOnly = false } = {}) {
  if (!DatabaseSync) throw new Error(`node:sqlite not found: Node ${process.versions.node} is too old, the database needs Node 22.13 or newer`);
  if (!fs.existsSync(file)) throw new Error(`Database not found: ${file}`);
  // Foreign keys are on by default in node:sqlite; keep it explicit.
  const db = new DatabaseSync(file, { readOnly, enableForeignKeyConstraints: true });
  db.exec('PRAGMA busy_timeout = 3000');
  return db;
}

// ---------- reading ----------

function scenarioRow(db, scenarioId) {
  const sc = scenarioId
    ? one(db, 'SELECT * FROM scenarios WHERE scenario_id = ?', scenarioId)
    : one(db, 'SELECT * FROM scenarios ORDER BY created_at LIMIT 1');
  if (!sc) throw new Error(scenarioId ? `Scenario "${scenarioId}" is not in the database` : 'The database has no scenario');
  return sc;
}

/** Counts of every table, for the Data page and the health endpoint. */
export function tableCounts(db) {
  const out = {};
  for (const { name } of all(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")) {
    out[name] = one(db, `SELECT COUNT(*) AS n FROM "${name.replace(/"/g, '')}"`).n;
  }
  return out;
}

export function listRuns(db, limit = 25) {
  const runs = all(db, `
    SELECT r.id, r.config_id, c.name AS config_name, r.mode, r.seed, r.status, r.current_tick, r.total_ticks,
           r.created_at, r.finished_at, r.engine_version
    FROM sim_runs r JOIN sim_configs c ON c.id = r.config_id
    WHERE NOT EXISTS (SELECT 1 FROM sim_comparison_runs x WHERE x.run_id = r.id)
    ORDER BY r.created_at DESC LIMIT ?`, limit);
  const metric = db.prepare('SELECT metric, value FROM sim_metrics WHERE run_id = ?');
  const frames = db.prepare('SELECT COUNT(*) AS n FROM sim_frames WHERE run_id = ?');
  const events = db.prepare('SELECT COUNT(*) AS n FROM sim_events WHERE run_id = ?');
  return runs.map((r) => {
    const m = Object.fromEntries(metric.all(r.id).map((x) => [x.metric, x.value]));
    return {
      ...r, created_at: iso(r.created_at), finished_at: iso(r.finished_at),
      final_area_ha: m.final_area_ha ?? null, first_alert_min: m.first_alert_min ?? null,
      verified_min: m.verified_min ?? null, containment_min: m.containment_min ?? null,
      frames: frames.get(r.id).n, events: events.get(r.id).n,
    };
  });
}

export function listComparisons(db, limit = 10) {
  return all(db, `
    SELECT s.id, s.config_id, c.name AS config_name, s.name, s.status, s.created_at,
           (SELECT COUNT(*) FROM sim_comparison_runs x WHERE x.comparison_id = s.id) AS runs
    FROM sim_comparisons s JOIN sim_configs c ON c.id = s.config_id
    ORDER BY s.created_at DESC LIMIT ?`, limit).map((r) => ({ ...r, created_at: iso(r.created_at) }));
}

/** Everything the website loads at start, in the shapes of frontend/src/types. */
export function readBootstrap(db, { scenarioId = null, file = '' } = {}) {
  const sc = scenarioRow(db, scenarioId);
  const sid = sc.scenario_id;
  const windowStart = Date.parse(iso(sc.window_start_utc));
  const windowEnd = windowStart + (sc.window_hours - 1) * 3_600_000;

  // Weather: the replay window only (the table holds the whole data period).
  const allWeather = all(db, "SELECT * FROM weather_hours WHERE scenario_id = ? AND scope = 'scenario' ORDER BY timestamp_utc", sid);
  const weather = allWeather
    .map((w) => ({ ...w, timestamp_utc: iso(w.timestamp_utc) }))
    .filter((w) => { const t = Date.parse(w.timestamp_utc); return t >= windowStart && t <= windowEnd; })
    .map((w) => ({
      timestamp_utc: w.timestamp_utc, temperature_c: w.temperature_c, relative_humidity_pct: w.relative_humidity_pct,
      precipitation_previous_hour_mm: w.precipitation_previous_hour_mm, wind_speed_m_s: w.wind_speed_m_s,
      wind_from_deg: w.wind_from_deg, soil_moisture_0_7cm_m3_m3: w.soil_moisture_0_7cm_m3_m3,
    }));
  const nowIndex = Math.min(sc.now_index, Math.max(0, weather.length - 1));
  // The data pack has one area-wide soil-moisture value per hour (ERA5), not one per cell.
  const areaSoil = weather[nowIndex]?.soil_moisture_0_7cm_m3_m3 ?? null;

  const cells = all(db, `SELECT "row", col, elevation_m, slope_deg, aspect_deg, hillshade, land_cover, land_cover_code,
      tree_fraction, shrub_fraction, grass_fraction, provenance
    FROM terrain_cells WHERE scenario_id = ? ORDER BY "row", col`, sid);
  const terrain = cells.map((c) => ({
    row: c.row, col: c.col, elevation_m: c.elevation_m, slope_deg: c.slope_deg, aspect_deg: c.aspect_deg,
    land_cover: c.land_cover, tree_fraction: c.tree_fraction, shrub_fraction: c.shrub_fraction,
    grass_fraction: c.grass_fraction, soil_moisture: areaSoil,
  }));
  const shade = cells.map((c) => c.hillshade);

  const detections = all(db, 'SELECT * FROM fire_observations WHERE scenario_id = ? ORDER BY timestamp_utc', sid).map((d) => ({
    id: d.id, timestamp_utc: iso(d.timestamp_utc), latitude: d.latitude, longitude: d.longitude, row: d.row, col: d.col,
    satellite: d.satellite, confidence_pct: d.confidence_pct, frp_mw: d.frp_mw, scan_km: d.scan_km, track_km: d.track_km,
    provenance: d.provenance,
  }));

  const evidence = db.prepare('SELECT * FROM evidence_items WHERE anomaly_id = ? ORDER BY seq');
  const steps = db.prepare('SELECT * FROM investigation_steps WHERE anomaly_id = ? ORDER BY step');
  const cams = db.prepare('SELECT camera_id FROM anomaly_cameras WHERE anomaly_id = ? ORDER BY ordinal');
  const anomalies = all(db, 'SELECT * FROM wildlife_anomalies WHERE scenario_id = ? AND run_id IS NULL ORDER BY id', sid).map((a) => ({
    id: a.id, title: a.title, state: a.state, provenance: a.provenance, species: a.species, species_confidence: a.species_confidence,
    detections: a.detections, baseline_detections_per_day: a.baseline_detections_per_day, heading_deg: a.heading_deg,
    speed_m_s: a.speed_m_s, anomaly_score: a.anomaly_score, pattern: a.pattern, location: { row: a.row, col: a.col },
    last_seen_utc: iso(a.last_seen_utc), track: json(a.track, []), baseline_range: json(a.baseline_range, []),
    nearby_device_ids: cams.all(a.id).map((x) => x.camera_id),
    evidence: evidence.all(a.id).map((e) => ({
      id: e.id, source: e.source, kind: e.kind, provenance: e.provenance, timestamp_utc: iso(e.timestamp_utc),
      confidence: e.confidence, stance: e.stance, summary: e.summary,
    })),
    log: steps.all(a.id).map((s) => ({
      step: s.step, label: s.label, status: s.status, at_utc: iso(s.at_utc), actor: s.actor ?? null, ...(s.note ? { note: s.note } : {}),
    })),
    dismiss_reason: a.dismiss_reason ?? null,
  }));

  const devices = all(db, 'SELECT * FROM cameras WHERE scenario_id = ? ORDER BY ordinal', sid).map((d) => ({
    id: d.id, kind: d.kind, row: d.row, col: d.col, status: d.status, battery_pct: d.battery_pct,
    last_packet_utc: iso(d.last_packet_utc), sampling: d.sampling, provenance: d.provenance,
  }));
  const units = all(db, 'SELECT * FROM units WHERE scenario_id = ? ORDER BY ordinal', sid).map((u) => ({
    id: u.id, name: u.name, kind: u.kind, row: u.row, col: u.col, status: u.status, capacity: u.capacity,
    speed_kmh: u.speed_kmh, cooldown_min: u.cooldown_min, limitation: u.limitation, provenance: u.provenance,
  }));
  const assets = all(db, 'SELECT * FROM assets WHERE scenario_id = ? ORDER BY ordinal', sid).map((a) => ({
    id: a.id, name: a.name, kind: a.kind, cells: json(a.cells, []),
  }));
  const assetName = new Map(assets.map((a) => [a.id, a.name]));
  // peak_risk is not stored: the website computes it from its risk model for the current hour.
  const zones = all(db, 'SELECT * FROM zones WHERE scenario_id = ? ORDER BY ordinal', sid).map((z) => ({
    id: z.id, name: z.name, cells: json(z.cells, []), center: [z.center_row, z.center_col], peak_risk: null,
    asset: z.asset_id ? assetName.get(z.asset_id) ?? null : null,
  }));
  const datasets = all(db, 'SELECT * FROM datasets WHERE scenario_id = ? ORDER BY ordinal', sid).map((d) => ({
    id: d.id, name: d.name, source: d.source, provenance: d.provenance, timestamp: d.timestamp, crs: d.crs,
    units: d.units, validation: d.validation, missing: d.missing, note: d.note,
  }));
  // The stored "Backend API" row describes the backend that wrote the file. In this build
  // the website reads the file directly, so report that instead.
  const services = all(db, 'SELECT * FROM service_status ORDER BY ordinal').map((s) => (
    s.kind === 'api' && /backend/i.test(s.name)
      ? { name: 'Database', kind: 'api', status: 'connected', detail: `SQLite file ${path.basename(file)}, read by the local web server` }
      : { name: s.name, kind: s.kind, status: s.status, detail: s.detail }
  ));
  const herds = all(db, 'SELECT * FROM wildlife_herds WHERE scenario_id = ? ORDER BY ordinal', sid).map((h) => ({
    id: h.id, species: h.species, group_size: h.group_size, home: [h.home_center_row, h.home_center_col], range: json(h.home_range, []),
  }));
  // Scenarios that came with the database. Configs the website saved for its own runs start with "web-".
  const simConfigs = all(db, "SELECT * FROM sim_configs WHERE scenario_id = ? AND id NOT LIKE 'web-%' ORDER BY created_at", sid)
    .map((c) => {
      const weatherCfg = json(c.weather, {});
      const policy = json(c.policy, {});
      return {
        id: c.id, name: c.name, description: c.description,
        tests: 'Stored in the database',
        start_utc: iso(c.start_utc), duration_min: c.duration_min,
        ignitions: json(c.ignitions, []), disturbances: json(c.disturbances, []),
        disruptions: json(c.disruptions, []),
        weather: weatherCfg && weatherCfg.mode && weatherCfg.mode !== 'override' ? null : weatherCfg,
        unit_overrides: json(c.unit_overrides, {}), camera_overrides: json(c.camera_overrides, {}),
        policy: { ...policy, operator: { auto: true, ...(policy.operator ?? {}) } },
        seed: Number(c.seed),
        from_database: true,
      };
    });
  const baselines = all(db, 'SELECT species, baseline_detections_per_day, method FROM species_baselines WHERE scenario_id = ? ORDER BY species, method', sid);
  const manifest = json(sc.manifest, {});
  const alembic = one(db, 'SELECT version_num FROM alembic_version LIMIT 1');

  return {
    meta: {
      source: 'database',
      db_file: path.basename(file),
      alembic_revision: alembic?.version_num ?? null,
      scenario: {
        id: sid, name: sc.name, source_kind: sc.source_kind, crs: sc.crs,
        grid_rows: sc.grid_rows, grid_cols: sc.grid_cols, cell_size_m: sc.cell_size_m,
        center_lon: sc.center_lon, center_lat: sc.center_lat,
        window_start_utc: iso(sc.window_start_utc), window_hours: sc.window_hours, now_index: nowIndex,
        data_start_utc: iso(sc.data_start_utc), data_end_utc: iso(sc.data_end_utc),
        sources: manifest.sources ?? null,
      },
      terrain_provenance: [...new Set(cells.map((c) => c.provenance))],
      soil_moisture_scope: 'area-wide',
      counts: tableCounts(db),
      runs: listRuns(db),
      comparisons: listComparisons(db),
      baselines,
    },
    terrain, shade, weather, detections, anomalies, devices, units, zones, assets, datasets, services, herds, simConfigs,
  };
}

// ---------- writing ----------

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v, d = null) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const unitOf = (k) => (k.endsWith('_min') ? 'min' : k.endsWith('_ha') ? 'ha' : k.endsWith('_pct') ? '%' : 'count');
const ACTION = { verify_alert: 'verify', dismiss_alert: 'dismiss', dismiss_anomaly: 'dismiss', request_monitoring: 'request_monitoring', disrupt: 'disrupt' };

function upsertConfig(db, scenarioId, cfg) {
  if (!isObj(cfg) || typeof cfg.id !== 'string' || !cfg.id) throw new Error('config.id missing');
  const duration = Math.round(num(cfg.duration_min, 0));
  if (duration < 60 || duration > 1440) throw new Error('config.duration_min must be 60-1440');
  const disruptions = Array.isArray(cfg.disruptions) ? cfg.disruptions : [];
  const f = features(db);
  if (disruptions.length && !f.disruptions) throw new Error('This database has no disruptions column (schema older than 5b1f3c9d2e7a)');
  const extraCol = f.disruptions ? ', disruptions' : '';
  const extraVal = f.disruptions ? ', ?' : '';
  const args = [
    cfg.id, scenarioId, String(cfg.name ?? cfg.id), String(cfg.description ?? ''), dbTime(cfg.start_utc), duration,
    JSON.stringify(cfg.ignitions ?? []), JSON.stringify(cfg.disturbances ?? []),
    JSON.stringify(cfg.weather ? { mode: 'override', ...cfg.weather } : { mode: 'era5' }),
    JSON.stringify(cfg.unit_overrides ?? {}), JSON.stringify(cfg.camera_overrides ?? {}),
    JSON.stringify(cfg.policy ?? {}), Math.round(num(cfg.seed, 0)), dbTime(),
  ];
  if (f.disruptions) args.push(JSON.stringify(disruptions));
  db.prepare(`INSERT INTO sim_configs (id, scenario_id, name, description, start_utc, duration_min, step_seconds, ignitions,
      disturbances, weather, unit_overrides, camera_overrides, params, policy, seed, created_at, provenance${extraCol})
    VALUES (?, ?, ?, ?, ?, ?, 600, ?, ?, ?, ?, ?, '{}', ?, ?, ?, 'simulated'${extraVal})
    ON CONFLICT(id) DO NOTHING`).run(...args);
}

function insertRun(db, { configId, mode, policy, seed, engineVersion, totalTicks, currentTick, arrival, metrics, startedAt }) {
  // A run is only reproducible from its seed, so a missing or non-integer seed is refused rather than stored as 0.
  if (!Number.isInteger(seed)) throw new Error('seed must be an integer');
  const id = randomUUID();
  db.prepare(`INSERT INTO sim_runs (id, config_id, mode, policy, params, seed, engine_version, status, current_tick, total_ticks,
      fire_arrival_min, error, created_at, finished_at, provenance)
    VALUES (?, ?, ?, ?, '{}', ?, ?, 'done', ?, ?, ?, NULL, ?, ?, 'simulated')`).run(
    id, configId, mode, JSON.stringify(policy ?? {}), seed, String(engineVersion ?? 'unknown'),
    Math.round(num(currentTick, 0)), Math.round(num(totalTicks, 0)), arrival ? JSON.stringify(arrival) : null,
    dbTime(startedAt ?? Date.now()), dbTime(),
  );
  const m = db.prepare('INSERT INTO sim_metrics (run_id, metric, value, unit, detail) VALUES (?, ?, ?, ?, NULL)');
  for (const [k, v] of Object.entries(isObj(metrics) ? metrics : {})) m.run(id, k, num(v), unitOf(k));
  return id;
}

function tx(db, fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/** Saves one finished simulation run with its frames, events, metrics and operator actions. */
export function saveRun(db, body) {
  if (!isObj(body) || !isObj(body.config)) throw new Error('Expected { config, scenario_id, frames, events, metrics }');
  const scenarioId = String(body.scenario_id ?? scenarioRow(db, null).scenario_id);
  return tx(db, () => {
    upsertConfig(db, scenarioId, body.config);
    const runId = insertRun(db, {
      configId: body.config.id, mode: body.mode === 'batch' ? 'batch' : 'interactive', policy: body.policy ?? body.config.policy,
      seed: body.seed ?? body.config.seed, engineVersion: body.engine_version, totalTicks: body.total_ticks,
      currentTick: body.current_tick, arrival: Array.isArray(body.fire_arrival_min) ? body.fire_arrival_min : null,
      metrics: body.metrics, startedAt: body.started_at,
    });
    const f = db.prepare(`INSERT INTO sim_frames (run_id, tick, t_min, timestamp_utc, weather, burning_cells, burned_cells, line_cells, herds, units, cameras)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const fr of Array.isArray(body.frames) ? body.frames : []) {
      f.run(runId, Math.round(num(fr.tick, 0)), Math.round(num(fr.t_min, 0)), dbTime(fr.utc), JSON.stringify(fr.weather ?? {}),
        Math.round(num(fr.burning_cells, 0)), Math.round(num(fr.burned_cells, 0)), Math.round(num(fr.line_cells, 0)),
        JSON.stringify(fr.herds ?? []), JSON.stringify(fr.units ?? []), JSON.stringify(fr.cameras ?? []));
    }
    const ev = db.prepare(`INSERT INTO sim_events (run_id, tick, t_min, kind, entity_type, entity_id, "row", col, payload)
      VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)`);
    for (const e of Array.isArray(body.events) ? body.events : []) {
      ev.run(runId, Math.round(num(e.tick, 0)), Math.round(num(e.t_min, 0)), String(e.kind ?? 'event'), e.entity_id ?? null,
        num(e.row) === null ? null : Math.floor(e.row), num(e.col) === null ? null : Math.floor(e.col),
        JSON.stringify({ text: e.text ?? '', tone: e.tone ?? 'info' }));
    }
    const act = db.prepare(`INSERT INTO sim_operator_actions (run_id, tick, action, target_id, payload, actor, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    const canDisrupt = features(db).disruptAction;
    for (const a of Array.isArray(body.operator_actions) ? body.operator_actions : []) {
      const kind = ACTION[a?.action?.kind];
      if (!kind) continue;
      if (kind === 'disrupt' && !canDisrupt) throw new Error("This database cannot store 'disrupt' actions (schema older than 5b1f3c9d2e7a)");
      act.run(runId, Math.round(num(a.tick, 0)), kind, String(a.action.id ?? ''), JSON.stringify(a.action), String(a.action.by ?? 'operator'), dbTime());
    }
    db.prepare(`INSERT INTO audit_log (at_utc, actor, run_id, action, entity_type, entity_id, "before", "after", reason)
      VALUES (?, 'website', NULL, 'sim_run', 'sim_run', ?, NULL, ?, NULL)`).run(
      dbTime(), runId, JSON.stringify({ config_id: body.config.id, seed: body.seed ?? body.config.seed, final_area_ha: num(body.metrics?.final_area_ha) }));
    return { run_id: runId, config_id: body.config.id };
  });
}

/** Saves a strategy comparison: one sim_runs row (metrics only) per variant and seed. */
export function saveComparison(db, body) {
  if (!isObj(body) || !isObj(body.config) || !Array.isArray(body.variants)) throw new Error('Expected { config, variants }');
  const scenarioId = String(body.scenario_id ?? scenarioRow(db, null).scenario_id);
  return tx(db, () => {
    upsertConfig(db, scenarioId, body.config);
    const id = randomUUID();
    db.prepare(`INSERT INTO sim_comparisons (id, config_id, name, seeds, variants, status, summary, created_at)
      VALUES (?, ?, ?, ?, ?, 'done', ?, ?)`).run(
      id, body.config.id, String(body.name ?? `${body.config.name} · strategy comparison`), JSON.stringify(body.seeds ?? []),
      JSON.stringify(body.variants.map((v) => ({ name: v.name, short: v.short, policy: v.policy }))),
      JSON.stringify(body.variants.map((v) => ({ name: v.name, stats: v.stats ?? null }))), dbTime(),
    );
    const link = db.prepare('INSERT INTO sim_comparison_runs (comparison_id, run_id, variant_name, seed) VALUES (?, ?, ?, ?)');
    let n = 0;
    for (const v of body.variants) {
      for (const r of Array.isArray(v.runs) ? v.runs : []) {
        const runId = insertRun(db, {
          configId: body.config.id, mode: 'batch', policy: r.policy ?? v.policy, seed: r.seed, engineVersion: body.engine_version,
          totalTicks: body.total_ticks, currentTick: body.total_ticks, arrival: null, metrics: r.metrics,
        });
        link.run(id, runId, String(v.name), Math.round(num(r.seed, 0)));
        n++;
      }
    }
    db.prepare(`INSERT INTO audit_log (at_utc, actor, run_id, action, entity_type, entity_id, "before", "after", reason)
      VALUES (?, 'website', NULL, 'create_comparison', 'sim_comparison', ?, NULL, ?, NULL)`).run(
      dbTime(), id, JSON.stringify({ config_id: body.config.id, runs: n }));
    return { comparison_id: id, runs: n };
  });
}

// ---------- the Vite plugin ----------

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('Request body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new Error('Body is not valid JSON')); }
    });
    req.on('error', reject);
  });
}

function send(res, status, body) {
  const s = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(s);
}

/**
 * Adds /api/* routes, backed by the SQLite database, to the Vite dev and preview servers.
 * GET  /api/health          database file, scenario, row counts
 * GET  /api/bootstrap       everything the website loads at start
 * GET  /api/sim-runs        saved simulation runs and comparisons
 * POST /api/sim-runs        save a finished run
 * POST /api/sim-comparisons save a strategy comparison
 */
export function pyrasenseDb(options = {}) {
  let dbDir = options.dir ?? null;
  let db = null;
  let file = null;
  let logger = console;

  const get = () => {
    if (db) return db;
    const r = resolveDbPath(dbDir);
    file = r.file;
    db = openDb(file);
    if (r.upgradedFrom !== undefined) logger.info(`[pyrasense-db] the shipped database has a newer schema; the old working copy (revision ${r.upgradedFrom ?? 'unknown'}) was kept as ${r.keptAs}`);
    logger.info(`[pyrasense-db] ${r.created ? 'created working copy' : 'using'} ${file}`);
    return db;
  };

  const handler = async (req, res, next) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return next();
    try {
      const d = get();
      const scenarioId = url.searchParams.get('scenario') || process.env.PYRASENSE_SCENARIO || null;
      if (req.method === 'GET' && url.pathname === '/api/health') {
        const sc = scenarioRow(d, scenarioId);
        return send(res, 200, { ok: true, db_file: path.basename(file), scenario: sc.scenario_id, counts: tableCounts(d) });
      }
      if (req.method === 'GET' && url.pathname === '/api/bootstrap') return send(res, 200, readBootstrap(d, { scenarioId, file }));
      if (req.method === 'GET' && url.pathname === '/api/sim-runs') return send(res, 200, { runs: listRuns(d), comparisons: listComparisons(d) });
      if (req.method === 'POST' && url.pathname === '/api/sim-runs') return send(res, 201, saveRun(d, await readBody(req)));
      if (req.method === 'POST' && url.pathname === '/api/sim-comparisons') return send(res, 201, saveComparison(d, await readBody(req)));
      return send(res, 404, { error: `No route ${req.method} ${url.pathname}` });
    } catch (e) {
      logger.error(`[pyrasense-db] ${req.method} ${url.pathname}: ${e instanceof Error ? e.message : String(e)}`);
      const status = /not found|no scenario|not in the database/i.test(String(e?.message)) ? 503 : 400;
      return send(res, status, { error: e instanceof Error ? e.message : String(e) });
    }
  };

  return {
    name: 'pyrasense-db',
    configResolved(config) {
      dbDir ??= path.resolve(config.root, '..', 'database');
      logger = config.logger ?? console;
    },
    configureServer(server) { server.middlewares.use(handler); },
    configurePreviewServer(server) { server.middlewares.use(handler); },
  };
}
