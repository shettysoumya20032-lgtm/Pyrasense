// The trained wildlife-movement model (ai_engine/, Python), shown from its own reports.
// Every number here is read from data/ml/wildlifeModel.json, which is extracted from the
// model card and evaluation JSON files (their SHA-256 hashes are listed in the file).
// Nothing is computed or estimated in the browser, and the model is not run here.
import { BrainCircuit } from 'lucide-react';
import ml from '../data/ml/wildlifeModel.json';
import { C } from '../theme';

const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;
const f3 = (v: number) => v.toFixed(3);
const METHOD: Record<string, string> = {
  isolation_forest: 'Isolation Forest (used)',
  local_outlier_factor: 'Local Outlier Factor',
  one_class_svm: 'One-class SVM',
  robust_gaussian: 'Robust Gaussian',
  robust_z_max_baseline: 'Robust z-score baseline',
};
const KIND: Record<string, string> = {
  flight_strong: 'Strong flight',
  flight_moderate: 'Moderate flight',
  erratic: 'Erratic fast movement',
  night_movement: 'Night movement',
};

export function WildlifeModelSection() {
  const m = ml.model;
  const h = ml.heldout;
  const inj = ml.injection.overall;
  const mw = ml.firms.mann_whitney_near_gt_far;
  const methods = Object.entries(ml.comparison.methods).sort((a, b) => b[1].roc_auc_mean - a[1].roc_auc_mean);
  return (
    <section>
      <h2 className="panel-title mb-2 flex items-center gap-2">
        <BrainCircuit size={14} /> Wildlife movement model
        <span className="chip !text-[10px]" style={{ color: C.cyan }}>TRAINED · REAL TRACKS</span>
      </h2>
      <div className="border border-line rounded-[4px] bg-s1">
        <div className="px-4 py-3 border-b border-line text-[13px]">
          <p>
            <span className="font-semibold">{m.algorithm.name}</span> ({m.algorithm.library}, {m.algorithm.params.n_estimators} trees), version {m.model_version}.
            It learns what normal movement looks like from GPS collars and flags windows that depart from it. {m.limitations[0]}
          </p>
          <p className="text-[12px] mt-2" style={{ color: C.amber }}>
            Status: {ml.status.simulation} It is served by the Python backend, which this website does not need to run.
          </p>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-line">
          <Cell k="Training data" v={`${m.training.individuals} collared elephants`} sub={`${m.training.species.join(', ')} · ${m.training.rows.toLocaleString('en-IN')} GPS fixes · Kruger NP · ${m.training.licence}`} />
          <Cell k="Split" v={`${m.split.train_individuals.length} train / ${m.split.test_individuals.length} held out`} sub={`by animal · ${m.split.test_windows.toLocaleString('en-IN')} held-out windows`} />
          <Cell k="Input" v={`${m.features.length} movement features`} sub={`${m.feature_window.window_steps} × ${m.feature_window.grid_minutes} min windows, 24 h context`} />
          <Cell k="Output" v="Score, not a probability" sub="normal < p95 ≤ unusual < p99 ≤ anomalous" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-px bg-line border-t border-line">
          <div className="bg-s1 px-4 py-3">
            <div className="label mb-1">A · Real held-out animals</div>
            <p className="text-[11px] text-dim mb-2">{h.what}</p>
            <Row k="Flagged unusual or above" v={pct(h.unusual_or_above_rate, 2)} sub={`expected ${pct(h.expected_if_no_shift.unusual_or_above, 0)} by design`} />
            <Row k="Flagged anomalous" v={pct(h.anomalous_rate, 2)} sub={`expected ${pct(h.expected_if_no_shift.anomalous, 0)} by design`} />
            <Row k="Windows scored" v={h.windows.toLocaleString('en-IN')} />
            <Row k="Scoring time" v={`${h.inference_us_per_window_with_explanations} µs / window`} />
          </div>
          <div className="bg-s1 px-4 py-3">
            <div className="label mb-1">B · Synthetic anomalies injected</div>
            <p className="text-[11px] text-dim mb-2">{ml.injection.what}</p>
            <Row k="ROC-AUC" v={f3(inj.roc_auc)} />
            <Row k="PR-AUC" v={f3(inj.pr_auc)} sub={`base rate ${pct(inj.base_rate)}`} />
            <Row k="At the unusual threshold" v={`P ${f3(inj.unusual.precision)} · R ${f3(inj.unusual.recall)}`} />
            <Row k="At the anomalous threshold" v={`P ${f3(inj.anomalous.precision)} · R ${f3(inj.anomalous.recall)}`} />
            <table className="w-full text-[11px] mt-2">
              <tbody>
                {Object.entries(ml.injection.per_kind).map(([k, v]) => (
                  <tr key={k} className="border-t border-line">
                    <td className="py-1 text-mute">{KIND[k] ?? k}</td>
                    <td className="py-1 text-right font-mono">ROC-AUC {f3(v.roc_auc)}</td>
                    <td className="py-1 text-right font-mono text-dim">recall {f3(v.recall_unusual)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="bg-s1 px-4 py-3">
            <div className="label mb-1">C · Real satellite fires (weak check)</div>
            <p className="text-[11px] text-dim mb-2">{ml.firms.what}</p>
            <p className="text-[12px] mb-2">
              <span className="font-semibold" style={{ color: C.orange }}>No reliable link found.</span> Scores near fires ({ml.firms.near_definition}) were not higher
              than far from fires (Mann–Whitney p = {mw ? mw.p_value.toFixed(2) : '—'}, {mw?.n_near} vs {mw?.n_far.toLocaleString('en-IN')} windows).
            </p>
            <table className="w-full text-[11px]">
              <thead><tr className="text-dim"><th className="text-left font-normal py-1">Nearest fire, past 24 h</th><th className="text-right font-normal">windows</th><th className="text-right font-normal">unusual</th><th className="text-right font-normal">95% range</th></tr></thead>
              <tbody>
                {ml.firms.by_distance_24h.map((b) => (
                  <tr key={b.distance_km} className="border-t border-line">
                    <td className="py-1 text-mute">{b.distance_km.startsWith('20') ? 'none within 20 km' : `${b.distance_km} km`}</td>
                    <td className="py-1 text-right font-mono">{b.windows.toLocaleString('en-IN')}</td>
                    <td className="py-1 text-right font-mono">{pct(b.unusual_or_above_rate)}</td>
                    <td className="py-1 text-right font-mono text-dim">{pct(b.unusual_rate_ci95[0], 0)}–{pct(b.unusual_rate_ci95[1], 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="px-4 py-3 border-t border-line">
          <div className="label mb-1">Method comparison · {ml.comparison.folds}-fold, synthetic injections on training animals</div>
          <div className="overflow-x-auto scroll-thin">
            <table className="w-full text-[12px] min-w-[420px]">
              <thead><tr className="text-dim text-left"><th className="font-normal py-1">Method</th><th className="font-normal text-right">ROC-AUC</th><th className="font-normal text-right">PR-AUC</th><th className="font-normal text-right">µs / window</th></tr></thead>
              <tbody>
                {methods.map(([k, v]) => (
                  <tr key={k} className="border-t border-line">
                    <td className="py-1" style={{ color: k === 'isolation_forest' ? C.cyan : undefined }}>{METHOD[k] ?? k}</td>
                    <td className="py-1 text-right font-mono">{f3(v.roc_auc_mean)} ± {f3(v.roc_auc_sd)}</td>
                    <td className="py-1 text-right font-mono">{f3(v.pr_auc_mean)} ± {f3(v.pr_auc_sd)}</td>
                    <td className="py-1 text-right font-mono text-mute">{v.score_us_per_window_mean}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-dim mt-2">
            Isolation Forest and Local Outlier Factor are within each other's spread; Isolation Forest scores {(ml.comparison.methods.local_outlier_factor.score_us_per_window_mean / ml.comparison.methods.isolation_forest.score_us_per_window_mean).toFixed(1)} times faster. {ml.comparison.what}
          </p>
        </div>

        <div className="px-4 py-3 border-t border-line text-[11px] text-dim flex flex-col gap-1">
          <span>{m.limitations[1]}</span>
          <span>{m.limitations[2]} {ml.adapted.note}</span>
          <span>
            Read from the backend team's model reports: {ml.generated_from.map((g) => g.file.split('/').slice(-2).join('/')).join(', ')}. Training data doi:{m.training.doi}.
          </span>
        </div>
      </div>
    </section>
  );
}

function Cell({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div className="bg-s1 px-4 py-3 min-w-0">
      <div className="label">{k}</div>
      <div className="text-[13px] font-semibold mt-0.5">{v}</div>
      {sub && <div className="text-[11px] text-dim mt-0.5">{sub}</div>}
    </div>
  );
}

function Row({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2 py-0.5 text-[12px]">
      <span className="text-mute">{k}</span>
      <span className="text-right"><span className="font-mono">{v}</span>{sub && <span className="block text-[11px] text-dim">{sub}</span>}</span>
    </div>
  );
}
