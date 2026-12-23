// Simulation runs and comparisons finished on the online version. A web host has no database to write to, so a short
// summary of each stays in the visitor's own browser. Frames and events are not kept: the same scenario and seed always
// give the same run again.
import type { SavedComparison, SavedRun } from '../../server/pyrasenseDb.mjs';
import type { comparisonPayload, runPayload } from '../sim/persist';

const KEY = 'pyrasense-runs', RUNS = 25, COMPARISONS = 10; // as many as the database lists
interface Kept { runs: SavedRun[]; comparisons: SavedComparison[] }

export function browserRuns(): Kept {
  try {
    const k = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Kept>;
    return { runs: Array.isArray(k.runs) ? k.runs : [], comparisons: Array.isArray(k.comparisons) ? k.comparisons : [] };
  } catch { return { runs: [], comparisons: [] }; }
}

/** Throws when the browser refuses (storage full or switched off), so the screen can say that nothing was saved. */
function keep(k: Kept) { localStorage.setItem(KEY, JSON.stringify({ runs: k.runs.slice(0, RUNS), comparisons: k.comparisons.slice(0, COMPARISONS) })); }

export function keepRun(b: ReturnType<typeof runPayload>): { run_id: string; config_id: string } {
  const k = browserRuns(), id = crypto.randomUUID(), m = b.metrics as Record<string, number | null | undefined>;
  k.runs.unshift({
    id, config_id: b.config.id, config_name: b.config.name, mode: b.mode, seed: b.seed, status: 'done', current_tick: b.current_tick, total_ticks: b.total_ticks,
    created_at: new Date(b.started_at).toISOString(), finished_at: new Date().toISOString(), engine_version: b.engine_version,
    final_area_ha: m.final_area_ha ?? null, first_alert_min: m.first_alert_min ?? null, verified_min: m.verified_min ?? null, containment_min: m.containment_min ?? null,
    frames: b.frames.length, events: b.events.length,
  });
  keep(k);
  return { run_id: id, config_id: b.config.id };
}

export function keepComparison(b: ReturnType<typeof comparisonPayload>): { comparison_id: string; runs: number } {
  const k = browserRuns(), id = crypto.randomUUID(), runs = b.variants.reduce((n, v) => n + v.runs.length, 0);
  k.comparisons.unshift({ id, config_id: b.config.id, config_name: b.config.name, name: `${b.config.name} · strategy comparison`, status: 'done', created_at: new Date().toISOString(), runs });
  keep(k);
  return { comparison_id: id, runs };
}
