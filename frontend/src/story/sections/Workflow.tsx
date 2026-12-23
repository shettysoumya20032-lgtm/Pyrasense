import { useRef, useState, type KeyboardEvent } from 'react';
import { Tag, useReveal } from '../kit';
import { sourceInfo } from '../../services/source';

type Status = 'implemented' | 'simulated' | 'planned';
const STAGES: { name: string; status: Status; statusNote: string; does: string; data: string; process: string; output: string; next: string }[] = [
  { name: 'Forest observation', status: 'implemented', statusNote: 'Data pack script built. This page uses a generated stand-in with the same schema.',
    does: 'Keeps a current picture of the landscape that every other stage reads from.',
    data: 'ESA WorldCover 2021 land cover, the Copernicus 30 m DEM, ERA5 hourly weather via Open-Meteo, and NASA FIRMS MODIS 2021 detections (historical).',
    process: 'Crop to the study area, reproject to EPSG:32643, resample to a 64 × 64 grid of 100 m cells, then validate units, gaps and ranges.',
    output: 'terrain.csv, weather.csv, fire_observations.csv and a manifest.', next: 'Feeds the baseline for wildlife, risk and simulation.' },
  { name: 'Wildlife anomaly', status: 'simulated', statusNote: 'Interface and event model built. Scores are preset; no telemetry source is agreed yet.',
    does: 'Flags movement that breaks a group’s usual pattern.',
    data: 'Detections, tracks and usual ranges per group, from camera traps or telemetry.',
    process: 'Compare with the baseline: displacement from the range, activity against the usual daily level, and sudden changes of heading. The result is an anomaly score.',
    output: 'An anomaly event in the Detected state, with species and confidence where known.', next: 'Finds the devices that can check it.' },
  { name: 'Camera investigation', status: 'simulated', statusNote: 'Request and response flow built. Cameras are simulated.',
    does: 'Asks nearby cameras for a closer look.',
    data: 'Device registry: type, position, status, battery, last packet.',
    process: 'Select devices in range of the anomaly, skip unreachable ones, request more frequent sampling, and log each response.',
    output: 'Evidence items, each with source, time, confidence and stance (supports, contradicts or neutral).', next: 'Combined with the environmental context.' },
  { name: 'Environmental analysis', status: 'implemented', statusNote: 'Runs in the browser in this build.',
    does: 'Turns raw layers into the factors that drive fire behaviour.',
    data: 'Fuel class, vegetation share, soil moisture, slope, aspect and hourly weather.',
    process: 'Normalise each factor to 0–1: fuel index by land cover, dryness from moisture and humidity, and a slope term.',
    output: 'Factor layers per cell.', next: 'Scored for ignition risk.' },
  { name: 'Fire risk prediction', status: 'implemented', statusNote: 'Transparent rule-based index. A trained model is planned.',
    does: 'Estimates how likely ignition is in each cell, and how sure that estimate is.',
    data: 'Factor layers plus the current weather hour.',
    process: 'Weighted index: fuel 36%, weather 28%, moisture 20%, slope 16%. Thresholds give four classes. Confidence comes separately, from distance to the weather station and how mixed the cell is.',
    output: 'Risk class, score and confidence per cell, with each factor’s share.', next: 'Sets the priorities for allocation.' },
  { name: 'Resource allocation', status: 'implemented', statusNote: 'Heuristic runs in the browser. The unit inventory is simulated.',
    does: 'Matches the units that exist to the zones that need them.',
    data: 'Units (position, status, speed, cooldown, limits) and priority zones.',
    process: 'ETA = dispatch + drive time + cooldown, plus a walk-in on steep ground. Two strategies, nearest-first and risk-weighted, against a 30-minute cover target.',
    output: 'Assignments with rationale and next-best unit, plus the list of uncovered zones.', next: 'Tested in simulation.' },
  { name: 'Containment simulation', status: 'implemented', statusNote: 'Demonstration model, not calibrated fire behaviour.',
    does: 'Shows how a fire could spread, and what each response would change.',
    data: 'Ignition point, wind, humidity, terrain and the same unit budget for both strategies.',
    process: 'Shortest-path arrival time over the grid. Local rate depends on fuel, wind alignment, slope, moisture and humidity. Fire lines slow spread to 3% once built.',
    output: 'Arrival time per cell, area per hour, and assets reached, for baseline and optimised.', next: 'Measured in the impact evaluation.' },
  { name: 'Impact evaluation', status: 'implemented', statusNote: 'Comparison computed from both simulation runs.',
    does: 'Measures the improvement and makes the trade-offs visible.',
    data: 'Both simulation results.',
    process: 'Compare area burned, containment time, units used, assets protected and high-risk cells left without a line.',
    output: 'A side-by-side outcome table that an operator can defend.', next: 'The operator decides. New observations start the loop again.' },
];
const STATUS_TONE = { implemented: 'real', simulated: 'sim', planned: 'plan' } as const;
const STATUS_LABEL = { implemented: 'Implemented', simulated: 'Simulated in demo', planned: 'Planned' };

export function Workflow() {
  const root = useRef<HTMLElement>(null);
  useReveal(root);
  const [sel, setSel] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const s = STAGES[sel];
  const onKey = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (sel + d + STAGES.length) % STAGES.length;
    setSel(n); tabs.current[n]?.focus();
  };
  return (
    <section ref={root} id="workflow" data-hue="lilac" className="day relative py-24 md:py-36 overflow-x-clip" data-tone="day" aria-labelledby="workflow-t">
      <div className="wrap relative">
        <div className="max-w-[860px]">
          <h2 id="workflow-t" data-reveal className="display h-section">From first signal to response.</h2>
          <p className="lede mt-7 max-w-[34em]">Eight stages. Select one to see what it does, what it reads, how it works, what it produces, and whether it is <strong>built, simulated or planned</strong>.</p>
        </div>
        <div className="grid lg:grid-cols-12 gap-10 mt-16">
          <div className="lg:col-span-4" role="tablist" aria-label="Workflow stages" aria-orientation="vertical" onKeyDown={onKey}>
            {STAGES.map((st, i) => (
              <button key={st.name} ref={(el) => { tabs.current[i] = el; }} role="tab" id={`wf-tab-${i}`} aria-controls="wf-panel" aria-selected={i === sel} tabIndex={i === sel ? 0 : -1}
                onClick={() => setSel(i)} className="wf-tab w-full text-left py-3.5 pl-4 flex items-baseline gap-4 text-mute hover:text-ink border-b border-line">
                <span className="num w-5">{i + 1}</span>
                <span className="flex-1 text-[17px]">{st.name}</span>
              </button>
            ))}
          </div>
          <div id="wf-panel" role="tabpanel" aria-labelledby={`wf-tab-${sel}`} className="lg:col-span-8 glass rounded-[28px] p-6 md:p-10">
            {/* where this stage sits in the chain of eight */}
            <div className="flex gap-1.5 mb-7" aria-hidden>
              {STAGES.map((st, i) => (
                <span key={st.name} className="h-1.5 flex-1 rounded-full transition-colors duration-300"
                  style={{ background: i <= sel ? 'var(--color-accent)' : 'var(--color-s3)' }} />
              ))}
            </div>
            <div key={sel} className="animate-rise">
              <div className="flex flex-wrap items-center gap-3"><span className="num">Stage {sel + 1} of {STAGES.length}</span><Tag tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Tag></div>
              <h3 className="display h-sub mt-5">{s.name}</h3>
              <p className="text-[19px] text-ink/90 mt-4 max-w-[640px] leading-snug">{s.does}</p>
              <dl className="mt-10 grid sm:grid-cols-2 gap-x-10">
                {([['Data it uses', s.data], ['Processing', s.process], ['Output', s.output], ['What happens next', s.next]] as const).map(([k, v]) => (
                  <div key={k} className="border-t border-line py-5">
                    <dt className="eyebrow">{k}</dt>
                    <dd translate="no" className="text-[15px] text-mute mt-3 leading-[1.6]">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="fine mt-4">{sel === 0 && sourceInfo().terrainReal ? 'Data pack built. This page runs on it.' : s.statusNote}</p>
              <div className="flex gap-2 mt-8">
                <button className="btn" disabled={sel === 0} onClick={() => setSel(sel - 1)}>Previous stage</button>
                <button className="btn btn-primary" disabled={sel === STAGES.length - 1} onClick={() => setSel(sel + 1)}>Next stage</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
