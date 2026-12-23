// What is sent to the database when a run or a strategy comparison finishes.
// Shared by the Live simulation screen (SimProvider) and the database test (dbtest.ts),
// so the test checks exactly what the website saves.
import { ENGINE_VERSION, type Engine } from './engine';
import type { ComparisonResult } from './compare';
import { DEFAULT_POLICY, SCENARIOS } from './params';
import type { SimConfig } from './types';
import type { OperatorAction } from './world';

/** Scenarios: the built-in ones, then those stored in the database (sim_configs), with any missing policy fields filled in. */
export function withDbScenarios(fromDatabase: SimConfig[]): SimConfig[] {
  const fromDb = fromDatabase
    .filter((c) => !SCENARIOS.some((s) => s.id === c.id))
    .map((c) => ({ ...c, policy: { ...DEFAULT_POLICY, ...c.policy, operator: { ...DEFAULT_POLICY.operator, ...c.policy?.operator } } }));
  // The built-in Wind Shift scenario stands in for the database's own one; show only one of them.
  const dbWindShift = fromDb.some((c) => c.disruptions?.length);
  return [...SCENARIOS.filter((s) => !(dbWindShift && s.id === 'wind-shift')), ...fromDb];
}

/** A database scenario keeps its id while unchanged; anything else is saved as a website-made config. */
export function configIdFor(sc: SimConfig & { from_database?: boolean }, ignition: [number, number] | null): string {
  if (sc.from_database && !ignition) return sc.id;
  return ignition ? `web-${sc.id}-r${ignition[0]}c${ignition[1]}` : `web-${sc.id}`;
}

/** Body for POST /api/sim-runs. Frames keep only the columns sim_frames stores. */
export function runPayload(e: Engine, config: SimConfig, actions: { tick: number; action: OperatorAction }[], startedAt: number) {
  return {
    config, policy: e.w.policy, seed: e.w.seed, engine_version: ENGINE_VERSION, mode: 'interactive' as const,
    total_ticks: e.w.total, current_tick: e.w.tick, started_at: startedAt,
    fire_arrival_min: Array.from(e.w.fire.arrival, (a) => (Number.isFinite(a) ? Math.round(a * 10) / 10 : null)),
    frames: e.frames.map((f) => ({
      tick: f.tick, t_min: f.t_min, utc: f.utc, weather: f.weather, burning_cells: f.burning_ha, burned_cells: f.burned_ha,
      line_cells: f.line_cells, herds: f.herds, units: f.units, cameras: f.cameras,
    })),
    events: e.w.events,
    metrics: e.summary?.metrics ?? {},
    operator_actions: actions,
  };
}

/** Body for POST /api/sim-comparisons. */
export function comparisonPayload(config: SimConfig, r: ComparisonResult) {
  return {
    config, seeds: r.seeds, engine_version: ENGINE_VERSION,
    total_ticks: Math.round(config.duration_min / 10),
    variants: r.variants.map((v) => ({ name: v.name, short: v.short, policy: v.policy, stats: v.stats, runs: v.runs })),
  };
}
