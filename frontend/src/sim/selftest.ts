// Node self-test for the simulation engine. Not part of the app bundle.
import { GRID } from '../config';
// From frontend/:
//   npx vite build --ssr src/sim/selftest.ts --outDir .simtest --emptyOutDir
//   node .simtest/selftest.js tests           pass/fail checks (determinism, fire model, pathways)
//   node .simtest/selftest.js scenarios       metrics and key events for every scenario
//   node .simtest/selftest.js compare ridge   4 setups x 10 seeds on one scenario
//   node .simtest/selftest.js trace camera-gap 1   every event of one run
//   node .simtest/selftest.js seeds camera-gap     cameras vs + wildlife over 20 seeds
import { generateAssets, generateDevices, generateTerrain, generateUnits, generateWeather } from '../data/mock';
declare const process: { argv: string[]; exitCode?: number };
import { spread } from '../utils/spread';
import { Engine } from './engine';
import { COMPARISON_VARIANTS, SCENARIOS } from './params';
import { runComparison } from './compare';
import type { SimInputs } from './world';

const inputs: SimInputs = { terrain: generateTerrain(), weather: generateWeather(), units: generateUnits(), devices: generateDevices(), assets: generateAssets() };
const log = (...a: unknown[]) => console.log(...a);
let failures = 0;
const check = (ok: boolean, msg: string) => { log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };

const mode = process.argv[2] ?? 'all';

if (mode === 'all' || mode === 'scenarios') {
  for (const cfg0 of SCENARIOS) {
    const seedArg = process.argv[3] ? +process.argv[3] : null;
    const cfg = seedArg === null ? cfg0 : { ...cfg0, seed: seedArg };
    const t0 = performance.now();
    const e = new Engine(inputs, cfg);
    const s = e.run();
    const ms = performance.now() - t0;
    log(`\n=== ${cfg.id} (${ms.toFixed(0)} ms) ===`);
    log(JSON.stringify(s.metrics));
    log('first alert source:', s.first_alert_source, '| assets:', s.assets_reached_names.join(', ') || 'none');
    const keep = new Set(['ignition', 'herd_state_change', 'anomaly_created', 'monitoring_requested', 'monitoring_ack', 'monitoring_timeout', 'camera_fire_sign', 'thermal_hot_spot', 'satellite_detection', 'satellite_pass', 'alert_raised', 'verified', 'dismissed', 'dispatched', 'unit_arrived', 'asset_reached', 'person_detected', 'anomaly_state_change', 'no_units', 'alert_merged', 'evidence_added']);
    const seen = new Map<string, number>();
    for (const ev of e.w.events) {
      if (!keep.has(ev.kind)) continue;
      const n = (seen.get(ev.kind) ?? 0) + 1; seen.set(ev.kind, n);
      if (n > 6 && !['alert_raised', 'verified', 'dismissed', 'anomaly_created', 'anomaly_state_change'].includes(ev.kind)) continue;
      log(`  T+${String(ev.t_min).padStart(3)}  ${ev.text}`);
    }
  }
}

if (mode === 'all' || mode === 'tests') {
  log('\n=== tests ===');
  const cfg = SCENARIOS[0];
  const a = new Engine(inputs, cfg), b = new Engine(inputs, cfg);
  let same = true;
  while (!a.done) { a.step(); b.step(); if (a.stateHash() !== b.stateHash()) { same = false; break; } }
  check(same && JSON.stringify(a.summary) === JSON.stringify(b.summary), 'determinism: same config + seed gives identical state every step');

  const vA = new Engine(inputs, cfg, { policy: COMPARISON_VARIANTS[0].policy });
  const vB = new Engine(inputs, cfg, { policy: COMPARISON_VARIANTS[3].policy });
  let firstDiff = -1;
  while (!vA.done) { vA.step(); vB.step(); if (firstDiff < 0 && vA.stateHash() !== vB.stateHash()) firstDiff = vA.tick; }
  const policyActs = (e: Engine) => e.w.events.filter((x) => ['anomaly_created', 'alert_raised', 'dispatched', 'monitoring_requested'].includes(x.kind)).map((x) => x.tick);
  const firstAct = Math.min(...policyActs(vA), ...policyActs(vB), Infinity);
  check(firstDiff === -1 || firstDiff >= firstAct, `variant isolation: worlds identical until the first policy action (diverge at tick ${firstDiff}, first action tick ${firstAct})`);

  // Fire exactness: constant weather, no response, ignition at minute 0.
  const fx = { ...cfg, id: 'fx', ignitions: [{ row: 24, col: 33, at_min: 0 }], weather: { wind_speed_m_s: 3.9, wind_from_deg: 248, relative_humidity_pct: 44 }, duration_min: 360 };
  const ef = new Engine(inputs, fx, { policy: { ...cfg.policy, strategy: 'none' } });
  ef.run();
  const ref = spread(inputs.terrain, { ignition: [24, 33], wind_speed_m_s: 3.9, wind_from_deg: 248, rh_pct: 44, horizon_min: 360 }, []);
  let maxErr = 0, mism = 0;
  for (let k = 0; k < ref.length; k++) {
    const x = ef.w.fire.arrival[k] < 360 ? ef.w.fire.arrival[k] : Infinity;
    const y = ref[k] < 360 ? ref[k] : Infinity;
    if (isFinite(x) !== isFinite(y)) mism++;
    else if (isFinite(x)) maxErr = Math.max(maxErr, Math.abs(x - y));
  }
  check(mism === 0 && maxErr < 1e-6, `fire exactness vs Scenario Lab spread (mismatched cells ${mism}, max error ${maxErr.toExponential(1)})`);

  const nofire = SCENARIOS.find((s) => s.id === 'false-alarm')!;
  const en = new Engine(inputs, nofire); const sn = en.run();
  const fireAlerts = en.w.alerts.filter((x) => x.source_kind === 'satellite' || x.source_kind === 'thermal').length;
  check(sn.metrics.final_area_ha === 0 && fireAlerts === 0, `no fire: 0 ha burned and no satellite/thermal alerts (got ${fireAlerts})`);
  check(en.w.events.some((x) => x.kind === 'person_detected'), 'no fire: cameras see the people');

  const sat = new Engine(inputs, cfg, { policy: COMPARISON_VARIANTS[0].policy }); sat.run();
  check(!sat.w.events.some((x) => x.kind === 'anomaly_created') && sat.w.alerts.every((x) => x.source_kind === 'satellite'), 'signals gate pathways: satellite-only raises only satellite alerts');

  const gap = new Engine(inputs, SCENARIOS.find((x) => x.id === 'camera-gap')!); const gs = gap.run();
  check(gs.first_alert_source === 'wildlife_anomaly', `camera-gap demo seed: wildlife raises the first alert (got ${gs.first_alert_source})`);
  const fa = new Engine(inputs, SCENARIOS.find((x) => x.id === 'false-alarm')!); fa.run();
  check(fa.w.anomalies.length > 0 && fa.w.anomalies.every((x) => x.a.state === 'dismissed') && fa.w.alerts.length === 0,
    `false-alarm demo seed: anomaly raised, dismissed, no fire alert (${fa.w.anomalies.map((x) => x.a.state).join(',')})`);

  const ok = sat.w.sat.every((d) => { const m = new Date(d.utc); const mm = m.getUTCHours() * 60 + m.getUTCMinutes(); return [324, 504, 1044, 1224].includes(mm); });
  check(ok, 'satellite detections only at overpass times');
}

if (mode === 'trace') {
  const cfg0 = SCENARIOS.find((x) => x.id === process.argv[3])!;
  const cfg = process.argv[4] ? { ...cfg0, seed: +process.argv[4] } : cfg0;
  const e = new Engine(inputs, cfg); const s = e.run();
  for (const ev of e.w.events) if (!['satellite_pass', 'fire_area_milestone'].includes(ev.kind)) log(`T+${String(ev.t_min).padStart(3)} ${ev.kind.padEnd(22)} ${ev.text}`);
  for (const a of e.w.anomalies) { log(a.a.id, a.a.state); for (const ev of a.a.evidence) log('   ', ev.source, ev.stance, ev.confidence, ev.summary); }
  log(JSON.stringify(s.metrics));
}

if (mode === 'fseeds') {
  const cfg0 = SCENARIOS.find((x) => x.id === 'false-alarm')!;
  for (let seed = 1; seed <= 60; seed++) {
    const e = new Engine(inputs, { ...cfg0, seed }, { recordFrames: false }); e.run();
    for (const an of e.w.anomalies) {
      const dis = e.w.events.find((x) => x.kind === 'dismissed' && x.entity_id === an.a.id);
      log(`seed ${seed} ${an.a.id} created T+${an.createdTick * 10} ${an.a.state} ${dis ? `T+${dis.t_min} ${dis.text}` : ''} | contra: ${an.a.evidence.filter((x) => x.stance === 'contradicts').map((x) => x.source).join(',')}`);
    }
  }
}

if (mode === 'dscan') {
  const base0 = SCENARIOS.find((x) => x.id === 'false-alarm')!;
  for (const [r, c] of [[39, 33], [41, 33], [42, 37], [44, 37], [45, 35], [43, 39], [46, 36]]) {
    let made = 0, dismissed = 0, alerts = 0, people = 0, human = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const cfg = { ...base0, seed, disturbances: [{ ...base0.disturbances[0], row: r, col: c }] };
      const e = new Engine(inputs, cfg, { recordFrames: false }); const m = e.run().metrics;
      people += e.w.events.some((x) => x.kind === 'person_detected') ? 1 : 0;
      human += e.w.anomalies.some((a) => a.a.evidence.some((x) => x.stance === 'contradicts' && x.summary.includes('People'))) ? 1 : 0;
      made += (m.false_anomalies ?? 0) > 0 ? 1 : 0; dismissed += (m.false_anomalies_dismissed ?? 0) > 0 ? 1 : 0; alerts += (m.false_alerts ?? 0) > 0 ? 1 : 0;
    }
    log(`${r},${c}: anomaly in ${made}/20, dismissed in ${dismissed}/20, false alert in ${alerts}/20, people seen ${people}/20, people as evidence ${human}/20`);
  }
}

if (mode === 'seeds') {
  const cfg = SCENARIOS.find((x) => x.id === process.argv[3])!;
  let wins = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const a = new Engine(inputs, cfg, { policy: COMPARISON_VARIANTS[1].policy, seed, recordFrames: false }).run();
    const b = new Engine(inputs, cfg, { policy: COMPARISON_VARIANTS[2].policy, seed, recordFrames: false }).run();
    if (b.first_alert_source === 'wildlife_anomaly') wins++;
    log(`seed ${String(seed).padStart(2)}  cams: ${a.metrics.first_alert_min ?? '—'} (${a.first_alert_source})  +wild: ${b.metrics.first_alert_min ?? '—'} (${b.first_alert_source})  area ${a.metrics.final_area_ha}/${b.metrics.final_area_ha}  falseAnom ${b.metrics.false_anomalies}`);
  }
  log(`wildlife first in ${wins}/20`);
}

if (mode === 'scan') {
  // Where does the wildlife signal raise the first alert earlier than cameras alone?
  const startUtc = process.argv[3] ?? '2021-03-14T04:30:00Z';
  const rows: string[] = [];
  for (let r = 2; r < GRID.rows; r += 3) for (let c = 2; c < GRID.cols; c += 3) {
    const t = inputs.terrain[r * GRID.cols + c];
    if (t.land_cover === 'water' || t.land_cover === 'built') continue;
    const cfg = { ...SCENARIOS[0], id: 'scan', start_utc: startUtc, ignitions: [{ row: r, col: c, at_min: 60 }] };
    let cam = 0, wild = 0, n = 0, wildFirst = 0;
    for (const seed of [1, 2, 3]) {
      const a = new Engine(inputs, cfg, { policy: COMPARISON_VARIANTS[1].policy, seed, recordFrames: false }).run();
      const b = new Engine(inputs, cfg, { policy: COMPARISON_VARIANTS[2].policy, seed, recordFrames: false }).run();
      cam += a.metrics.first_alert_min ?? 480; wild += b.metrics.first_alert_min ?? 480; n++;
      if (b.first_alert_source === 'wildlife_anomaly') wildFirst++;
    }
    rows.push(`${r},${c} ${t.land_cover.padEnd(8)} cams ${(cam / n).toFixed(0).padStart(3)}  +wild ${(wild / n).toFixed(0).padStart(3)}  gain ${((cam - wild) / n).toFixed(0).padStart(4)}  wildFirst ${wildFirst}/3`);
  }
  rows.sort((x, y) => +y.split('gain')[1].split('wild')[0] - +x.split('gain')[1].split('wild')[0]);
  log(rows.slice(0, 25).join('\n'));
  const gains = rows.map((x) => +x.split('gain')[1].split('wild')[0]);
  log(`cells ${gains.length}, wildlife earlier in ${gains.filter((g) => g > 0).length}, mean gain ${(gains.reduce((a, b) => a + b, 0) / gains.length).toFixed(1)} min`);
}

if (mode === 'all' || mode === 'compare') {
  const cfgId = process.argv[3] ?? 'central';
  const cfg = SCENARIOS.find((s) => s.id === cfgId)!;
  runComparison(inputs, cfg, COMPARISON_VARIANTS, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).then((r) => {
    log(`\n=== comparison ${cfgId}: ${r!.variants.length} x ${r!.seeds.length} runs in ${r!.ms.toFixed(0)} ms ===`);
    for (const v of r!.variants) {
      const s = v.stats;
      const f = (k: keyof typeof s) => s[k].median === null ? '—' : `${s[k].median!.toFixed(0)} [${s[k].p25!.toFixed(0)}–${s[k].p75!.toFixed(0)}] (${s[k].n_happened}/${s[k].n})`;
      log(`${v.short.padEnd(14)} alert ${f('first_alert_min')} | verified ${f('verified_min')} | arrival ${f('first_unit_arrival_min')} | area ${f('final_area_ha')} | assets ${f('assets_reached')} | falseAnom ${f('false_anomalies')}`);
    }
    if (failures) process.exitCode = 1;
  });
} else if (failures) process.exitCode = 1;
