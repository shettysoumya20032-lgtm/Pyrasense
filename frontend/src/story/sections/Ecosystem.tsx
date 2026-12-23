import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Tag, useProgress, useReveal } from '../kit';
import { dryScenario, storyData, type StoryData } from '../data';
import { ArrivalGraph, EvidenceGraph, Graph, HerdGraph, LayersGraph, SpreadGraph, WeatherGraph, WhyGraph } from '../charts';
import { cellIndex, GRID } from '../../config';
import { compass } from '../../utils/geo';

// The seven parts in the order a signal moves through them, following the product workflow:
// understand the landscape, detect, verify, fuse, predict, allocate, test.
const PARTS = [
  { id: 'env', name: 'Environmental monitoring', role: 'usual state', color: '#0c6b41',
    title: 'Environmental monitoring keeps the baseline.', body: 'Vegetation, moisture, terrain and hourly weather for every 100 m cell. This is the slow-moving context that every other signal is read against.' },
  { id: 'wild', name: 'Wildlife intelligence', role: 'detect', color: '#9a5b00',
    title: 'Wildlife intelligence notices change.', body: 'It compares current movement with each group’s usual range and activity. When movement breaks the pattern, it raises an anomaly and asks the nearest cameras for a closer look.' },
  { id: 'cams', name: 'Cameras', role: 'verify', color: '#0b5cad',
    title: 'Cameras look closer.', body: 'Camera traps and thermal cameras near an anomaly are asked to capture more often. What they send back becomes evidence for or against a fire.' },
  { id: 'geo', name: 'Geospatial analysis', role: 'align', color: '#07676c',
    title: 'Geospatial analysis puts it all on one grid.', body: 'Every signal is placed on the same grid, so a camera frame, a slope and an animal track can be compared cell by cell.' },
  { id: 'pred', name: 'Risk prediction', role: 'predict', color: '#a83508',
    title: 'Prediction scores ignition risk.', body: 'Each cell gets a risk class and, separately, a confidence. In this build that comes from a transparent rule-based index; a trained model is planned to replace it.' },
  { id: 'res', name: 'Resource allocation', role: 'allocate', color: '#2453c9',
    title: 'Allocation matches crews to need.', body: 'It assigns available units to the zones that need cover first, explains every choice, and shows plainly which zones are left uncovered.' },
  { id: 'sim', name: 'Fire simulation', role: 'test', color: '#b0261c',
    title: 'Simulation tests the plan before the fire does.', body: 'Spread is modelled from one ignition point under the same weather and the same crews, so a baseline response and an optimised one can be compared fairly.' },
] as const;

type Payload = { record: string; rows: [string, string][] };

/** What each part hands to the next, filled from the demo scenario the rest of the page uses. */
function payloads(d: StoryData): Payload[] {
  const L = d.lead;
  const cell = d.terrain[cellIndex(L.location.row, L.location.col)];
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const near = d.devices.filter((x) => L.nearby_device_ids.includes(x.id)).slice(0, 3);
  const sup = L.evidence.filter((e) => e.stance === 'supports').length;
  const con = L.evidence.filter((e) => e.stance === 'contradicts').length;
  const top = d.top;
  const drivers = (Object.entries(top.factors) as [string, number][]).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, v]) => `${k} ${pct(v)}`).join(', ');
  const asg = d.plan.assignments[0];
  const unit = asg && d.units.find((u) => u.id === asg.unit_id);
  const zone = asg && d.zones.find((z) => z.id === asg.zone_id);
  const S = dryScenario();
  const kind = (k: string) => k.replace('_', ' ');
  return [
    { record: 'cell_baseline', rows: [
      ['cell', `row ${cell.row}, col ${cell.col}`],
      ['land cover', `${cell.land_cover}, ${pct(cell.tree_fraction)} trees`],
      ['slope', `${cell.slope_deg.toFixed(1)}°, facing ${compass(cell.aspect_deg)}`],
      ['soil moisture', `${cell.soil_moisture.toFixed(3)} m³/m³`],
      ['air', `${d.now.temperature_c} °C, ${d.now.relative_humidity_pct}% RH`],
      ['wind', `${d.now.wind_speed_m_s} m/s from ${compass(d.now.wind_from_deg)}`],
    ] },
    { record: 'wildlife_anomaly', rows: [
      ['id', L.id],
      ['group', L.species ?? 'not identified'],
      ['pattern', kind(L.pattern)],
      ['score', L.anomaly_score.toFixed(2)],
      ['detections', `${L.detections} (usual ${L.baseline_detections_per_day} a day)`],
      ['asks', `${L.nearby_device_ids.length} nearby cameras`],
    ] },
    { record: 'camera_request', rows: [
      ...near.map((x): [string, string] => [x.id, `${kind(x.kind)}, ${x.status}, sampling ${x.sampling}`]),
      ['evidence', `${sup} for, ${con} against`],
      ['state', kind(L.state)],
    ] },
    { record: 'aligned_cell', rows: [
      ['grid', `${GRID.rows} × ${GRID.cols} cells`],
      ['cell size', `${GRID.cellMeters} m`],
      ['per cell', 'land cover, elevation, slope, moisture'],
      ['per hour', 'temperature, humidity, wind'],
      ['placed on it', 'tracks, cameras, crews, assets'],
    ] },
    { record: 'cell_risk', rows: [
      ['cell', `row ${top.row}, col ${top.col}`],
      ['risk', top.risk],
      ['index', top.score.toFixed(2)],
      ['confidence', top.confidence],
      ['drivers', drivers],
      ['model', 'rule-based index'],
    ] },
    { record: 'assignment', rows: [
      ['unit', unit ? unit.name : 'none available'],
      ['zone', zone ? zone.name : '—'],
      ['eta', asg ? `${Math.round(asg.eta_min)} min` : '—'],
      ['30-min cover', `${pct(d.plan.coverage_30min_pct)} of high-risk cells`],
      ['uncovered', `${d.plan.uncovered_zone_ids.length} zone${d.plan.uncovered_zone_ids.length === 1 ? '' : 's'}, shown as gaps`],
    ] },
    { record: 'scenario_result', rows: [
      ['free burn', `${S.freeBurnHa.toLocaleString()} ha in 6 h`],
      ['baseline', `${Math.round(S.baseline.finalAreaHa).toLocaleString()} ha`],
      ['optimised', `${Math.round(S.optimised.finalAreaHa).toLocaleString()} ha`],
      ['assets kept', `${S.optimised.assetsProtected.length} of ${d.assets.length}`],
      ['weather', 'what-if: 6 m/s, 25% RH'],
    ] },
  ];
}

/** What each part works out, drawn. */
function graphs(d: StoryData): ReactNode[] {
  return [
    <Graph title="Three days of weather, hour by hour" tone="real" tag="Real data" note="ERA5 reanalysis, one value for the whole area. India time."><WeatherGraph d={d} /></Graph>,
    <Graph title="How far the deer are from their usual ground" tag="Simulated"><HerdGraph d={d} /></Graph>,
    <Graph title="Five sources, and how sure each one is" tag="Simulated"><EvidenceGraph d={d} /></Graph>,
    <Graph title="One square, five maps" tone="real" tag="Real ground" note={<><span className="by-hover">Move over the maps, or use the arrow keys.</span><span className="by-touch">Touch the maps.</span> Fire risk is modelled.</>}><LayersGraph d={d} /></Graph>,
    <Graph title="Why this square is the riskiest" tone="model" tag="Rule-based model" note="Points each factor adds to the score, which runs from 0 to 1."><WhyGraph d={d} /></Graph>,
    <Graph title="Minutes until each unit is there" tag="Simulated"><ArrivalGraph d={d} /></Graph>,
    <Graph title="Hectares burnt on a dry afternoon" tag="Simulated" note="What-if weather: 6 m/s of wind, 25% humidity. Same start, same four units."><SpreadGraph o={dryScenario()} /></Graph>,
  ];
}

function PayloadCard({ p, color, to }: { p: Payload; color: string; to: string | null }) {
  return (
    <div className="payload" translate="no" style={{ '--pc': color } as CSSProperties}>
      <div className="payload-head">
        <span className="font-mono text-ink">{p.record}</span>
        <span className="text-dim">{to ? <>hands to <span className="text-mute">{to}</span></> : 'shown to the operator'}</span>
      </div>
      <dl>
        {p.rows.map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
    </div>
  );
}

const ROW = 56;

export function Ecosystem() {
  const root = useRef<HTMLElement>(null);
  const steps = useRef<HTMLDivElement>(null);
  useReveal(root);
  const fill = useRef<HTMLSpanElement>(null);
  const [lit, setLit] = useState(-1);
  // The line follows the scroll continuously; a stage lights up when the line reaches its dot,
  // a quarter of a step after its text comes into view.
  const step = Math.max(0, useProgress(steps, PARTS.length, (p) => {
    const n = PARTS.length;
    const rows = Math.max(0, Math.min(n - 1, p * n - 0.25));
    if (fill.current) fill.current.style.transform = `scaleY(${rows / (n - 1)})`;
    const k = p <= 0 ? -1 : Math.floor(rows + 0.001);
    setLit((old) => (old === k ? old : k));
  }));
  const pay = useMemo(() => payloads(storyData()), []);
  const draw = useMemo(() => graphs(storyData()), []);
  const next = (i: number) => (i < PARTS.length - 1 ? PARTS[i + 1].name : null);

  return (
    <section ref={root} id="system" data-hue="mint" className="day relative py-24 md:py-36 overflow-x-clip" data-tone="day" aria-labelledby="system-t">
      <div className="wrap relative">
        <div className="grid lg:grid-cols-12 gap-x-14 gap-y-6 items-end">
          <h2 id="system-t" data-reveal className="display h-section lg:col-span-7">Seven parts, one job each.</h2>
          <div className="lg:col-span-5" data-reveal="0.1">
            <p className="lede">Each part hands a structured record to the next. Scroll to follow one signal from the landscape baseline to a tested response plan.</p>
            <div className="flex flex-wrap gap-2 mt-6"><Tag>Values from the demo scenario</Tag><Tag tone="model">Risk: rule-based model</Tag></div>
          </div>
        </div>

        <div className="grid lg:grid-cols-12 gap-x-14 mt-14 md:mt-20">
          {/* the pipeline: sticky on large screens */}
          <div className="hidden lg:block lg:col-span-6 sticky top-[14vh] h-[72vh] self-start">
            <ol className="pipe" aria-label="The seven parts in order">
              <span aria-hidden className="pipe-track" style={{ top: ROW / 2, height: (PARTS.length - 1) * ROW }} />
              <span aria-hidden ref={fill} className="pipe-fill" style={{ top: ROW / 2, height: (PARTS.length - 1) * ROW }} />
              {PARTS.map((p, i) => {
                const state = i < step ? 'done' : i === step ? 'now' : 'next';
                return (
                  <li key={p.id} className="pipe-row" data-state={state} data-lit={i <= lit} style={{ height: ROW, '--pc': p.color } as CSSProperties} aria-current={i === step ? 'step' : undefined}>
                    <i className="pipe-dot" />
                    <span className="pipe-name">{p.name}</span>
                    <span className="pipe-role">{p.role}</span>
                  </li>
                );
              })}
            </ol>
            <div key={step} className="mt-8 payload-in">
              <PayloadCard p={pay[step]} color={PARTS[step].color} to={next(step)} />
            </div>
          </div>

          <div ref={steps} className="lg:col-span-6 xl:col-span-5 xl:col-start-8 relative">
            {PARTS.map((p, i) => (
              <div key={p.id} className="step lg:min-h-[88vh] flex items-center py-10" data-active={i === step} style={{ '--pc': p.color } as CSSProperties}>
                <div className="step-body w-full">
                  <div className="num">Part {i + 1} of {PARTS.length}, {p.role}</div>
                  <h3 className="step-title">{p.title}</h3>
                  <p className="step-text">{p.body}</p>
                  <div className="mt-8">{draw[i]}</div>
                  <details className="record lg:hidden"><summary>The record it hands on</summary><PayloadCard p={pay[i]} color={p.color} to={next(i)} /></details>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
