// Strategy comparison (Part D.6): the same scenario, ignitions, weather, herds,
// cameras and units, run with several policies over several seeds. Only the
// policy differs between variants, so differences come from the policy.
import { Engine } from './engine';
import type { MetricKey, Policy, RunSummary, SimConfig } from './types';
import type { SimInputs } from './world';

export interface Stat { median: number | null; p25: number | null; p75: number | null; n_happened: number; n: number; }
export interface VariantResult { name: string; short: string; policy: Policy; runs: RunSummary[]; stats: Record<MetricKey, Stat>; }
export interface ComparisonResult { config_id: string; seeds: number[]; variants: VariantResult[]; ms: number; }

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function statsOf(runs: RunSummary[]): Record<MetricKey, Stat> {
  const keys = Object.keys(runs[0].metrics) as MetricKey[];
  const out = {} as Record<MetricKey, Stat>;
  for (const k of keys) {
    const vals = runs.map((r) => r.metrics[k]).filter((v): v is number => v !== null).sort((a, b) => a - b);
    out[k] = vals.length
      ? { median: quantile(vals, 0.5), p25: quantile(vals, 0.25), p75: quantile(vals, 0.75), n_happened: vals.length, n: runs.length }
      : { median: null, p25: null, p75: null, n_happened: 0, n: runs.length };
  }
  return out;
}

export async function runComparison(
  inputs: SimInputs, cfg: SimConfig, variants: { name: string; short: string; policy: Policy }[], seeds: number[],
  onProgress?: (done: number, total: number) => void, isCancelled?: () => boolean,
): Promise<ComparisonResult | null> {
  const t0 = performance.now();
  const total = variants.length * seeds.length;
  const res: VariantResult[] = variants.map((v) => ({ ...v, runs: [], stats: {} as Record<MetricKey, Stat> }));
  let done = 0;
  for (const seed of seeds) {
    for (let i = 0; i < variants.length; i++) {
      if (isCancelled?.()) return null;
      const policy = { ...variants[i].policy, operator: { ...variants[i].policy.operator, auto: true } };
      res[i].runs.push(new Engine(inputs, cfg, { policy, seed, recordFrames: false }).run());
      done++;
      onProgress?.(done, total);
      await new Promise((r) => setTimeout(r, 0)); // keep the page responsive
    }
  }
  for (const v of res) v.stats = statsOf(v.runs);
  return { config_id: cfg.id, seeds, variants: res, ms: performance.now() - t0 };
}
