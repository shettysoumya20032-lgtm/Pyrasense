import type { ReactNode } from 'react';
import { Check, CircleX, Minus, UserCheck } from 'lucide-react';
import { band, Chapter, seg, Tag, reducedMotion } from '../kit';
import { storyData } from '../data';
import { cellDistanceKm, compass } from '../../utils/geo';
import { C, DEVICE_STATUS, elevationRange, LANDCOVER_LABEL, RISK_COLOR, RISK_LABEL, STATE, UNIT_STATUS } from '../theme';
import { fmtDuration } from '../../utils/format';
import { ArrivalGraph, Bars, CaseLog, Dots, Fact, Graph, Histogram, INK, Share, WeatherGraph, WhyGraph, WindRose } from '../charts';
import { sourceInfo } from '../../services/source';
import { FUEL } from '../../utils/risk';
import type { EventState, RiskClass } from '../../types';
import { cellIndex, GRID } from '../../config';
import { PHOTO_CREDIT } from '../../viz/photo';
import { useStudyPhoto } from '../../viz/useStudyPhoto';
const CX = GRID.cols / 2, CY = GRID.rows / 2;
const metres = (v: number) => `${Math.round(v).toLocaleString('en-IN')} m`;
const facing = (deg: number) => `facing ${compass(deg)}`;

/** Area of a polygon of [row, col] points, in squares. */
const area = (p: [number, number][]) => Math.abs(p.reduce((s, [r, c], i) => { const [q, k] = p[(i + 1) % p.length]; return s + r * k - q * c; }, 0)) / 2;

function Hud({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`absolute hud-box p-4 animate-rise pointer-events-auto ${className}`}>{children}</div>;
}
const HudTitle = ({ children, tone = C.mute }: { children: ReactNode; tone?: string }) => <div className="text-[12.5px] font-medium mb-3" style={{ color: tone }}>{children}</div>;

/* ═══ 03 · Wildlife early warning ═══ */
export function WildlifeChapter() {
  const d = storyData();
  const a = d.lead;
  const near = a.nearby_device_ids.map((id) => d.devices.find((x) => x.id === id)!).filter(Boolean);
  const focus = { x: a.location.col - 3.5, y: a.location.row + 1.5, z: 1.75 };
  const cams = (st: string) => d.devices.filter((x) => x.status === st && !a.nearby_device_ids.includes(x.id)).length;
  const network = [{ l: 'near the deer', n: near.length, c: INK.herd }, { l: 'online', n: cams('online'), c: INK.leaf }, { l: 'resting', n: cams('idle'), c: INK.quiet }, { l: 'silent or offline', n: cams('no_response') + cams('offline'), c: INK.quiet, hollow: true }];
  const LADDER: EventState[] = ['detected', 'investigating', 'corroborated', 'potential_fire', 'verified_incident'];

  return (
    <Chapter
      id="wildlife" side="right"
      hue="gold" title="Animals often move first."
      intro={<>Animals know their ground. When they leave it suddenly, PYRASENSE treats that as a reason to <strong>look closer</strong>, never as proof of a fire.</>}
      stageLabel="Map of animal movement tracks, usual ranges, cameras around a movement anomaly"
      tags={<><Tag>Simulated demo data</Tag><Tag tone="plan">Scores are demo values; the trained model is not connected yet</Tag></>}
      initial={{ veg: 0.42, shade: 1 }}
      read={() => (r, c) => {
        const t = d.terrain[cellIndex(r, c)];
        return [LANDCOVER_LABEL[t.land_cover], `${cellDistanceKm([r, c], [a.location.row, a.location.col]).toFixed(1)} km from the deer`];
      }}
      scene={(p) => {
        const z = seg(p, 0.12, 0.22);
        return {
          veg: 0.42 - 0.12 * z, ranges: seg(p, 0, 0.06), tracks: seg(p, 0.02, 0.13), anomaly: seg(p, 0.14, 0.2), heat: seg(p, 0.55, 0.6),
          devices: seg(p, 0.27, 0.32), coverage: seg(p, 0.29, 0.36), pulse: band(p, 0.42, 0.74, 0.04),
          cam: { x: CX + (focus.x - CX) * z, y: CY + (focus.y - CY) * z, z: 1 + (focus.z - 1) * z },
        };
      }}
      hud={(step) => {
        if (step === 0) return (
          <Hud className="left-4 top-4" key="s0">
            <HudTitle>On the map</HudTitle>
            <div className="flex flex-col gap-2 text-[12px] text-mute">
              <span className="flex items-center gap-2"><svg width="22" height="8" aria-hidden><line x1="0" y1="4" x2="22" y2="4" stroke="#ffb020" strokeDasharray="3 3" /></svg>Usual range (baseline)</span>
              <span className="flex items-center gap-2"><svg width="22" height="8" aria-hidden><line x1="0" y1="4" x2="22" y2="4" stroke="#e7e5e4" strokeWidth="1.5" /></svg>Movement track, last 6 h</span>
              <span className="flex items-center gap-2"><svg width="22" height="8" aria-hidden><circle cx="15" cy="4" r="3.5" fill="#ffecc8" style={{ filter: 'drop-shadow(0 0 4px #ffb020)' }} /><line x1="0" y1="4" x2="11" y2="4" stroke="#ffb020" strokeOpacity=".5" strokeWidth="2" /></svg>Direction the group moved</span>
            </div>
          </Hud>
        );
        if (step === 1) return (
          <Hud className="left-4 top-4 w-[260px]" key="s1">
            <HudTitle tone={C.amber}>Movement anomaly {a.id}</HudTitle>
            <div className="text-[15px] font-[560]">{a.species}</div>
            <div className="grid grid-cols-2 gap-3 mt-3 text-[12px]">
              <div><div className="text-dim">Detections</div><div className="tnum">{a.detections} <span className="text-dim">vs ~{a.baseline_detections_per_day}/day</span></div></div>
              <div><div className="text-dim">Heading</div><div>{a.heading_deg !== null ? `${compass(a.heading_deg)}, ${a.heading_deg}°` : '—'}</div></div>
            </div>
            <div className="mt-3 text-[12px] text-dim flex justify-between"><span>Anomaly score</span><span className="text-ink tnum">{a.anomaly_score.toFixed(2)}</span></div>
            <div className="h-1 bg-s3 rounded-full mt-1.5"><div className="h-full rounded-full bg-amber" style={{ width: `${a.anomaly_score * 100}%` }} /></div>
            <div className="mt-3"><span className="chip" style={{ color: STATE.detected.color }}><span className="dot" />Detected</span></div>
          </Hud>
        );
        if (step === 2 || step === 3) return (
          <Hud className="left-4 top-4 w-[280px]" key={`s${step}`}>
            <HudTitle tone={C.mist}>{step === 2 ? 'Nearby devices' : 'Closer look requested (simulated)'}</HudTitle>
            <ul className="flex flex-col gap-1.5 text-[12px]">
              {near.map((dv) => (
                <li key={dv.id} className="flex items-center gap-2">
                  <span className="dot" style={{ color: DEVICE_STATUS[dv.status].color }} />
                  <span className="font-mono">{dv.id}</span>
                  <span className="text-dim">{cellDistanceKm([dv.row, dv.col], [a.location.row, a.location.col]).toFixed(1)} km</span>
                  <span className="ml-auto" style={{ color: step === 3 && dv.status !== 'offline' ? C.mist : DEVICE_STATUS[dv.status].color }}>
                    {step === 3 ? (dv.status === 'offline' ? 'Unreachable' : 'Requested') : DEVICE_STATUS[dv.status].label}
                  </span>
                </li>
              ))}
            </ul>
            {step === 3 && <p className="text-[11px] text-dim mt-3 leading-snug">No hardware is contacted in this demo. A device counts as active only when real telemetry confirms it.</p>}
          </Hud>
        );
        if (step === 4) return (
          <Hud className="left-4 top-4 w-[300px]" key="s4">
            <HudTitle>Evidence: {a.evidence.filter((e) => e.stance === 'supports').length} for a fire, {a.evidence.filter((e) => e.stance === 'contradicts').length} against</HudTitle>
            <ul className="flex flex-col gap-2.5">
              {a.evidence.map((e) => (
                <li key={e.id} className="text-[12px]">
                  <div className="flex items-center gap-2">
                    {e.stance === 'supports' ? <Check size={12} color={C.orange} /> : e.stance === 'contradicts' ? <CircleX size={12} color={C.veg} /> : <Minus size={12} color={C.dim} />}
                    <span className="font-[520]">{e.source}</span>
                    <span className="ml-auto text-dim tnum">{Math.round(e.confidence * 100)}%</span>
                  </div>
                  <div className="text-dim leading-snug mt-0.5 pl-5">{e.summary}</div>
                </li>
              ))}
            </ul>
          </Hud>
        );
        if (step === 5) return (
          <Hud className="left-4 top-4 w-[260px]" key="s5">
            <HudTitle>Where the event stands</HudTitle>
            <ol className="flex flex-col gap-2">
              {LADDER.map((st) => {
                const cur = st === a.state, past = LADDER.indexOf(st) < LADDER.indexOf(a.state);
                return (
                  <li key={st} className="flex items-center gap-2.5 text-[13px]" style={{ color: cur ? STATE[st].color : past ? C.mute : C.dim }}>
                    <span className="w-2.5 h-2.5 rounded-full border" style={{ borderColor: 'currentColor', background: cur || past ? 'currentColor' : 'transparent' }} />
                    {STATE[st].label}{cur && <span className="ml-auto hud">Now</span>}{st === 'verified_incident' && <span className="ml-auto hud text-dim">Operator only</span>}
                  </li>
                );
              })}
            </ol>
          </Hud>
        );
        return (
          <Hud className="left-4 top-4 w-[280px]" key="s6">
            <HudTitle tone={C.orange}>Duty operator notified</HudTitle>
            <div className="flex items-start gap-3">
              <UserCheck size={18} color={C.orange} className="mt-0.5" />
              <div className="text-[13px] leading-snug"><span className="font-[560]">Potential fire, not verified.</span><span className="text-mute"> Awaiting a duty operator. Verify and Dismiss both record who decided and why.</span></div>
            </div>
          </Hud>
        );
      }}
      steps={[
        { k: '01, BASELINE', title: 'Animals keep to familiar ground.', body: 'Each group has a usual range and a usual level of activity. That baseline is what makes a change visible.',
          aside: <Fact n={`${(area(a.baseline_range) / 100).toFixed(1)} km²`}>is the usual ground of this herd, dashed on the map.</Fact> },
        { k: '02, ANOMALY', title: 'Then the pattern breaks.', body: <>{a.species} detections jump to about {Math.round(a.detections / a.baseline_detections_per_day)}× the usual level, heading {a.heading_deg !== null ? compass(a.heading_deg) : 'away'}, out of their range. PYRASENSE raises a <span className="text-amber">movement anomaly</span>. That is all it is so far.</>,
          aside: <Graph title="Times the cameras saw them" tag="Simulated"><Bars rows={[{ label: 'On a usual day', v: a.baseline_detections_per_day, tone: INK.quiet }, { label: 'In the last 3 hours', v: a.detections, tone: INK.herd }]} max={a.detections} /></Graph> },
        { k: '03, DEVICES', title: 'Find what can look.', body: 'It lists the cameras within range of the anomaly and their current status. Offline devices stay on the list, marked offline.',
          aside: <Graph title="The camera network" tag="Simulated"><Dots groups={network} /></Graph> },
        { k: '04, MONITORING', title: 'Ask for a closer look.', body: 'Nearby devices are asked to sample more often. In this demo the request is simulated and labelled that way.',
          aside: <Graph title="The case so far" tag="Simulated"><CaseLog d={d} upTo={3} /></Graph> },
        { k: '05, EVIDENCE', title: 'Weigh what comes back.', body: 'Each reading is recorded with its source, time, confidence and whether it supports or contradicts a fire. Contradicting evidence stays on screen.',
          aside: <Graph title="The case so far" tag="Simulated"><CaseLog d={d} upTo={5} /></Graph> },
        { k: '06, CLASSIFY', title: 'Classify, don’t conclude.', body: 'With several independent sources agreeing, the event moves to potential fire. The system cannot verify an incident by itself.',
          aside: <Fact n="20 min">from the first alert to potential fire, in this simulated case.</Fact> },
        { k: '07, DECIDE', title: 'A person makes the call.', body: 'The operator sees the whole investigation in one place, then verifies it or dismisses it with a reason.',
          aside: <Graph title="The case so far" tag="Simulated"><CaseLog d={d} upTo={6} /></Graph> },
      ]}
    />
  );
}

/* ═══ 04 · Environmental intelligence ═══ */
const ENV_LAYERS = ['Satellite view', 'Vegetation', 'Moisture', 'Terrain', 'Weather & wind', 'Environmental risk'];
export function EnvironmentChapter() {
  const d = storyData();
  const n = ENV_LAYERS.length;
  const w = (p: number, i: number) => {
    const a = i / n, b = (i + 1) / n, f = 0.035;
    if (i === 0) return 1 - seg(p, b - f, b + f);
    if (i === n - 1) return seg(p, a - f, a + f);
    return Math.min(seg(p, a - f, a + f), 1 - seg(p, b - f, b + f));
  };
  const [eLo, eHi] = elevationRange(d.terrain);
  const count = (k: string) => d.terrain.filter((t) => t.land_cover === k).length;
  const real = sourceInfo().terrainReal;
  const photo = useStudyPhoto();
  const jump = (i: number) => document.getElementById(`environment-s${i}`)?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
  const legends: ReactNode[] = [
    <span key="0" className="text-mute">{photo ? `Satellite photo: ${PHOTO_CREDIT}` : 'Pseudo true-colour: land cover shaded by terrain'}</span>,
    <span key="1" className="flex gap-3">{[['#1c7a48', 'Tree'], ['#9ac24a', 'Shrub'], ['#f0c646', 'Grass'], ['#3a3b36', 'Other']].map(([c, l]) => <span key={l} className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm" style={{ background: c }} />{l}</span>)}</span>,
    <span key="2" className="flex gap-3">{[['#e0a04a', 'Dry < 0.12'], ['#7cc4b8', 'Damp'], ['#2b6fe0', 'Wet > 0.2']].map(([c, l]) => <span key={l} className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm" style={{ background: c }} />{l}</span>)}<span className="text-dim">m³/m³</span></span>,
    <span key="3" className="flex items-center gap-2">{Math.round(eLo).toLocaleString()} m <i className="w-20 h-2 rounded-full" style={{ background: 'linear-gradient(90deg,#0f5c57,#1f8f68,#8fc455,#f2d163,#fff4d8)' }} /> {Math.round(eHi).toLocaleString()} m<span className="text-dim">, contours every 40 m</span></span>,
    <span key="4">{d.now.temperature_c} °C, {d.now.relative_humidity_pct}% RH, wind {d.now.wind_speed_m_s} m/s from {compass(d.now.wind_from_deg)}</span>,
    <span key="5" className="flex items-center gap-2">Low <i className="w-20 h-2 rounded-full" style={{ background: 'linear-gradient(90deg,#3f5a3d,#4ade80,#ffb020,#ff6b1a,#ff3d2e)' }} /> Critical</span>,
  ];
  return (
    <Chapter
      id="environment" side="left" stepNoun="Layer"
      hue="moss" title="What the ground and air are doing."
      intro={<>Fire behaviour starts with what is on the ground and what the air is doing. Each layer answers one question, and together they make the <strong>landscape baseline</strong>.</>}
      stageLabel="Map showing satellite, vegetation, moisture, terrain, wind and combined risk layers in turn"
      tags={real
        ? <><Tag tone="real">Real land cover and elevation</Tag><Tag tone="model">Weather and soil moisture: ERA5 reanalysis</Tag><Tag tone="model">Risk: rule-based model</Tag></>
        : <><Tag>Simulated demo data</Tag><Tag tone="hist">Real pack: WorldCover, Copernicus DEM, ERA5</Tag></>}
      read={(step) => (r, c) => {
        const i = cellIndex(r, c), t = d.terrain[i], pct = (v: number) => `${Math.round(v * 100)}%`;
        if (step === 1) return [LANDCOVER_LABEL[t.land_cover], `${pct(t.tree_fraction)} trees, ${pct(t.shrub_fraction)} shrub, ${pct(t.grass_fraction)} grass`];
        if (step === 2) return [`${t.soil_moisture.toFixed(3)} m³/m³`, 'soil moisture, 0 to 7 cm deep'];
        if (step === 3) return [metres(t.elevation_m), `${Math.round(t.slope_deg)}° slope, ${facing(t.aspect_deg)}`];
        if (step === 4) return [`${Math.round(t.slope_deg)}° slope`, `${facing(t.aspect_deg)}, wind from ${compass(d.now.wind_from_deg)}`];
        if (step === 5) return [RISK_LABEL[d.risks[i].risk], `score ${d.risks[i].score.toFixed(2)}, ${d.risks[i].confidence} confidence`];
        return [LANDCOVER_LABEL[t.land_cover], `${metres(t.elevation_m)} above the sea`];
      }}
      scene={(p) => ({ sat: w(p, 0) + 0.35 * w(p, 4), veg: w(p, 1), moist: w(p, 2), terrain: w(p, 3) + 0.4 * w(p, 4), wind: w(p, 4), risk: w(p, 5), riskReveal: 1 })}
      hud={(step) => (
        <>
          <div className="absolute left-3 top-3 right-3 flex flex-wrap gap-1 pointer-events-auto" role="group" aria-label="Jump to layer">
            {ENV_LAYERS.map((l, i) => (
              <button key={l} onClick={() => jump(i)} aria-pressed={i === step}
                className={`px-3 h-8 rounded-full text-[12.5px] font-medium border transition-colors duration-150 ${i === step ? 'bg-accent text-accent-ink border-accent' : 'bg-s1/90 border-line2 text-mute hover:text-ink'}`}>{l}</button>
            ))}
          </div>
          <div className="absolute left-3 bottom-12 hud-box px-3 py-2 text-[12px] animate-rise" key={step}>{legends[step]}</div>
        </>
      )}
      steps={[
        { k: '01, SATELLITE', title: 'Start from the ground truth.', body: 'A satellite photo over the real shape of the hills. Under it sit land cover from ESA WorldCover and heights from the Copernicus 30 m elevation model, on a 64 × 64 grid of 100 m cells.',
          aside: <Graph title="What covers the ground" tone="real" tag="Real data"><Share parts={[{ v: count('tree'), c: '#1f6b45', l: 'trees' }, { v: count('grass'), c: '#d9a520', l: 'grass' }, { v: count('built'), c: '#8f8a83', l: 'buildings' }, { v: count('cropland'), c: '#c26a3d', l: 'crops' }]} /></Graph> },
        { k: '02, VEGETATION', title: 'What can burn.', body: 'The share of tree, shrub and grass in each cell sets how much fuel there is and how quickly it catches. Grass catches and runs fast. Forest burns slower, but for longer.',
          aside: <Graph title="How much of each square is trees" tone="real" tag="Real data"><Histogram values={d.terrain.map((t) => t.tree_fraction * 100)} lo={0} hi={100} bins={20} tone="#1f6b45" ends={['no trees', 'all trees']} say={(x, y) => `${Math.round(x)} to ${Math.round(y)}% trees`} /></Graph> },
        { k: '03, MOISTURE', title: 'Wet, damp and dry.', body: 'Modelled soil moisture splits the landscape into wet, damp and dry ground. It is not fuel moisture, and the interface says so.',
          aside: <Graph title="The ground dried slowly over three days" tone="real" tag="Real data" note="One modelled value for the whole area. Below 0.12 counts as dry."><WeatherGraph d={d} only="soil" /></Graph> },
        { k: '04, TERRAIN', title: 'Where fire climbs.', body: 'Elevation, slope and aspect. Fire runs uphill faster, and sun-facing slopes dry out first.',
          aside: <Graph title="How high the squares are" tone="real" tag="Real data"><Histogram values={d.terrain.map((t) => t.elevation_m)} tone="#8a6a2f" ends={[metres(eLo), metres(eHi)]} say={(x, y) => `${Math.round(x)} to ${metres(y)}`} /></Graph> },
        { k: '05, WEATHER', title: 'What the air is doing.', body: 'Hourly temperature, humidity and wind from ERA5 reanalysis, one value for the whole area. Wind sets the direction the fire will push.',
          aside: <Graph title="Where the wind came from" tone="real" tag="Real data"><WindRose d={d} /></Graph> },
        { k: '06, COMBINED', title: 'One environmental picture.', body: 'The layers combine into a single landscape view: where conditions favour ignition right now, and why.',
          aside: <Graph title="Where that leaves the 4,096 squares" tone="model" tag="Rule-based model"><Share parts={(['low', 'moderate', 'high', 'critical'] as RiskClass[]).map((r) => ({ v: d.summary.counts[r], c: r === 'low' ? '#a9b8ae' : RISK_COLOR[r], l: `${r} risk` }))} /></Graph> },
      ]}
    />
  );
}

/* ═══ 05 · Wildfire prediction ═══ */
export function PredictionChapter() {
  const d = storyData();
  // the highest-scoring cell, the same one the System section hands on as its risk record
  const probe = d.top;
  // fly towards it, but keep the view over the map when the cell sits near an edge
  const lim = (v: number, n: number) => Math.min(n * 0.72, Math.max(n * 0.28, v));
  const px = lim(probe.col + 0.5, GRID.cols), py = lim(probe.row + 0.5, GRID.rows);
  const pt = d.terrain[cellIndex(probe.row, probe.col)];
  const free = d.scenario.freeArrival;
  const reached = d.assets.filter((a) => a.cells.some(([r, c]) => isFinite(free[cellIndex(r, c)])));
  const ign = d.params.ignition;
  return (
    <Chapter
      id="prediction" side="right"
      hue="rose" title="How likely, how sure, where next."
      intro={<>Two questions, kept apart: <strong>how likely is ignition here</strong>, and <strong>how sure are we</strong>. Then, if a fire did start, where would it go?</>}
      stageLabel="Risk heatmap developing, confidence hatching, a cell explanation and a simulated spread forecast"
      tags={<><Tag tone="model">Rule-based risk index</Tag><Tag>Simulated forecast</Tag></>}
      initial={{ sat: 0.35 }}
      read={(step) => (r, c) => {
        const i = cellIndex(r, c), k = d.risks[i];
        if (step >= 3) return isFinite(free[i]) ? [free[i] < 1 ? 'Ignition' : `After ${fmtDuration(Math.round(free[i]))}`, 'fire arrives here, simulated'] : ['Not reached', 'within 6 hours, simulated'];
        const [f, v] = Object.entries(k.factors).sort((x, y) => y[1] - x[1])[0];
        return [RISK_LABEL[k.risk], step === 1 ? `${k.confidence} confidence` : `score ${k.score.toFixed(2)}, most of it ${f} (${Math.round(v * 100)}%)`];
      }}
      scene={(p) => {
        const s3 = seg(p, 0.58, 0.64);
        const zp = band(p, 0.4, 0.6, 0.05);
        return {
          sat: 0.35 + 0.3 * s3, risk: 1 - 0.7 * s3, riskReveal: seg(p, 0.0, 0.18), conf: band(p, 0.2, 0.6, 0.05),
          probe: p > 0.4 && p < 0.6 ? [probe.row, probe.col] : null,
          cam: { x: CX + (px - CX) * zp, y: CY + (py - CY) * zp, z: 1 + 0.9 * zp },
          ignition: p > 0.6 ? ign : null,
          spread: p > 0.6 ? { arrival: free, t: seg(p, 0.62, 0.86) * 360 } : null,
          assets: seg(p, 0.8, 0.86),
          dispatch: p > 0.8 ? { list: [], t: 360, arrival: free } : null,
        };
      }}
      hud={(step, p) => {
        if (step === 0) return (
          <Hud className="left-4 top-4" key="p0">
            <HudTitle>Ignition risk, {d.summary.overall} overall</HudTitle>
            <div className="flex flex-col gap-1.5 text-[12px]">
              {(['critical', 'high', 'moderate', 'low'] as RiskClass[]).map((r) => (
                <span key={r} className="flex items-center gap-2"><i className="w-3 h-3 rounded-sm" style={{ background: RISK_COLOR[r] }} />{RISK_LABEL[r]}<span className="ml-auto pl-6 text-dim tnum">{Math.round((d.summary.counts[r] / 4096) * 100)}%</span></span>
              ))}
            </div>
          </Hud>
        );
        if (step === 1) return (
          <Hud className="left-4 top-4 w-[250px]" key="p1">
            <HudTitle>Confidence, shown separately</HudTitle>
            <div className="flex items-center gap-2 text-[12px]"><i className="w-4 h-4 rounded-sm" style={{ background: 'repeating-linear-gradient(135deg, rgba(236,233,225,.5) 0 1px, transparent 1px 5px)' }} />Hatched = medium or low confidence</div>
            <p className="text-[11.5px] text-dim mt-2 leading-snug">A cell can be high risk and low confidence: mixed vegetation, or far from the weather station.</p>
          </Hud>
        );
        if (step === 2) return (
          <Hud className="left-4 top-4 w-[270px]" key="p2">
            <HudTitle>Why cell {probe.row}, {probe.col} is {probe.risk}</HudTitle>
            <ul className="flex flex-col gap-2">
              {Object.entries(probe.factors).sort((x, y) => y[1] - x[1]).map(([k, v]) => (
                <li key={k} className="text-[12px]">
                  <div className="flex justify-between"><span className="capitalize">{k}</span><span className="tnum">{Math.round(v * 100)}%</span></div>
                  <div className="h-1 bg-s3 rounded-full mt-1"><div className="h-full rounded-full" style={{ width: `${v * 100}%`, background: C.orange }} /></div>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-dim mt-2.5">Fuel index {FUEL[pt.land_cover].toFixed(2)}, slope {Math.round(pt.slope_deg)}°, moisture {Number(pt.soil_moisture.toFixed(2))} m³/m³, confidence {probe.confidence}</p>
          </Hud>
        );
        if (step === 3) return (
          <Hud className="left-4 top-4" key="p3">
            <HudTitle tone={C.amber}>Forecast for a simulated ignition</HudTitle>
            <div className="text-[28px] font-[560] tnum">T+{Math.round(seg(p, 0.62, 0.86) * 6 * 10) / 10} h</div>
            <div className="text-[12px] text-dim">Ignition at cell {ign[0]}, {ign[1]}, no response</div>
          </Hud>
        );
        return (
          <Hud className="left-4 top-4 w-[260px]" key="p4">
            <HudTitle tone={C.orange}>After 6 hours with no response</HudTitle>
            <div className="text-[30px] font-[560] tnum">{d.scenario.freeBurnHa.toLocaleString()} ha</div>
            <div className="text-[12px] text-mute mt-1">{reached.length ? `Reaches ${reached.map((x) => x.name.toLowerCase()).join(', ')}` : 'No mapped asset reached'}</div>
            <p className="text-[11px] text-dim mt-2 leading-snug">Simulated with a grid spread model. Not a recorded fire.</p>
          </Hud>
        );
      }}
      steps={[
        { k: '01, RISK', title: 'The heatmap develops.', body: 'Every cell is scored from fuel, weather, moisture and slope, then sorted into four classes: low, moderate, high and critical.',
          aside: <Graph title="The score of every square" tone="model" tag="Rule-based model"><Histogram values={d.risks.map((r) => r.score)} lo={0} hi={1} bins={25} tone={INK.fire} ends={['0, no risk', '1, highest']} say={(x, y) => `${x.toFixed(2)} to ${y.toFixed(2)}`} /></Graph> },
        { k: '02, CONFIDENCE', title: 'Certainty is its own layer.', body: 'Hatching marks the cells where the model is less sure. High risk does not mean high confidence, and the map never blends the two.',
          aside: <Graph title="How sure the model is" tone="model" tag="Rule-based model"><Share parts={(['high', 'medium', 'low'] as const).map((k, i) => ({ v: d.risks.filter((r) => r.confidence === k).length, c: ['#5b3fbf', '#9b86dd', '#d5cbf4'][i], l: `${k} confidence` }))} /></Graph> },
        { k: '03, EXPLANATION', title: 'Every class has a reason.', body: 'Select any cell to see which factors put it in its class. A high-consequence area is not the same thing as a likely ignition.',
          aside: <Graph title="Why this square is the riskiest" tone="model" tag="Rule-based model"><WhyGraph d={d} /></Graph> },
        { k: '04, SPREAD', title: 'If it starts here, where does it go?', body: 'From a chosen ignition point, the spread model estimates when fire would reach each cell, given wind, slope, fuel and moisture.',
          aside: <Graph title="Hectares burnt if nobody comes" tag="Simulated"><Bars rows={[1, 2, 4, 6].map((h) => ({ label: `After ${h} h`, v: Array.from(free).filter((t) => t <= h * 60).length, tone: INK.fire }))} max={d.scenario.freeBurnHa} unit=" ha" /></Graph> },
        { k: '05, IMPACT', title: 'What is in the way.', body: 'The forecast is checked against settlements, habitat and infrastructure, so the response can be planned around what matters most.',
          aside: <Fact n={`${reached.length} of ${d.assets.length}`}>places that matter lie in the path of this simulated fire.</Fact> },
      ]}
    />
  );
}

/* ═══ 06 · Resource allocation ═══ */
export function ResourcesChapter() {
  const d = storyData();
  const avail = d.units.filter((u) => u.status === 'available').length;
  const counts = d.units.reduce<Record<string, number>>((m, u) => ({ ...m, [u.status]: (m[u.status] ?? 0) + 1 }), {});
  return (
    <Chapter
      id="resources" side="left"
      hue="azure" title="Send crews, and show the gaps."
      intro={<>Allocation is only useful if it is honest. PYRASENSE explains every assignment and <strong>never hides a zone it cannot cover</strong>.</>}
      stageLabel="Map of firefighting units, priority zones, routes with arrival times and an uncovered zone"
      tags={<><Tag>Simulated unit inventory</Tag><Tag tone="model">Risk-weighted heuristic</Tag></>}
      initial={{ risk: 0.45, sat: 0.3 }}
      read={() => (r, c) => {
        const best = d.units.filter((u) => u.status === 'available').map((u) => [u, cellDistanceKm([u.row, u.col], [r, c])] as const).sort((x, y) => x[1] - y[1])[0];
        return [RISK_LABEL[d.risks[cellIndex(r, c)].risk], best ? `${best[0].name} is ${best[1].toFixed(1)} km away` : 'no unit available'];
      }}
      scene={(p) => ({ risk: 0.45, sat: 0.3, units: seg(p, 0, 0.08), zones: seg(p, 0.2, 0.26), routes: seg(p, 0.4, 0.6), uncovered: seg(p, 0.8, 0.86) })}
      hud={(step) => {
        if (step === 0) return (
          <Hud className="right-4 top-4" key="r0">
            <HudTitle>{d.units.length} units</HudTitle>
            <div className="flex flex-col gap-1.5 text-[12px]">
              {Object.entries(counts).map(([s, n]) => <span key={s} className="flex items-center gap-2"><i className="w-0 h-0 border-x-[5px] border-x-transparent border-b-[9px]" style={{ borderBottomColor: UNIT_STATUS[s as keyof typeof UNIT_STATUS].color }} />{UNIT_STATUS[s as keyof typeof UNIT_STATUS].label}<span className="ml-auto pl-6 tnum">{n}</span></span>)}
            </div>
          </Hud>
        );
        if (step === 1) return (
          <Hud className="right-4 top-4" key="r1">
            <HudTitle>{d.zones.length} zones need cover</HudTitle>
            <ul className="flex flex-col gap-1.5 text-[12px]">{d.zones.map((z) => <li key={z.id} className="flex justify-between gap-6"><span>{z.name}</span><span style={{ color: RISK_COLOR[z.peak_risk] }}>{z.peak_risk}</span></li>)}</ul>
          </Hud>
        );
        if (step === 2 || step === 3) return (
          <Hud className="right-4 top-4 w-[300px]" key={`r${step}`}>
            <HudTitle tone={C.mist}>{step === 2 ? 'Assignments in plan B' : 'Why each unit'}</HudTitle>
            <ul className="flex flex-col gap-2.5 text-[12px]">
              {d.plan.assignments.map((as) => {
                const u = d.units.find((x) => x.id === as.unit_id)!, z = d.zones.find((x) => x.id === as.zone_id)!;
                return (
                  <li key={as.unit_id}>
                    <div className="flex justify-between gap-3"><span><span className="font-mono">{u.id}</span> → {z.name}</span><span className="tnum" style={{ color: as.eta_min > 30 ? '#ff8f85' : C.ink }}>{as.eta_min} min</span></div>
                    {step === 3 && <div className="text-dim leading-snug mt-0.5">{as.rationale}</div>}
                  </li>
                );
              })}
            </ul>
          </Hud>
        );
        return (
          <Hud className="right-4 top-4 w-[280px] !border-red/60" key="r4">
            <HudTitle tone="#ff8f85">Not enough units</HudTitle>
            <div className="text-[13px] leading-snug"><span className="font-[560]">{d.zones.length} zones, {avail} units available now.</span> <span className="text-mute">{d.plan.uncovered_zone_ids.length} zone cannot be reached within 30 minutes and is counted as uncovered.</span></div>
          </Hud>
        );
      }}
      steps={[
        { k: '01, INVENTORY', title: 'Know what you actually have.', body: 'Every unit has a position, a capacity, a speed, a cooldown and its limits. Units that are unavailable stay on the map, shown hollow.',
          aside: <Graph title="Seven units, not all of them free" tag="Simulated"><Dots groups={Object.entries(counts).map(([k, n]) => ({ l: UNIT_STATUS[k as keyof typeof UNIT_STATUS].label.toLowerCase(), n, c: k === 'available' ? INK.cool : k === 'unavailable' ? INK.fire : INK.quiet, hollow: k === 'unavailable' }))} /></Graph> },
        { k: '02, PRIORITIES', title: 'Know where it is needed.', body: 'Priority zones come from the risk map and the assets they protect.',
          aside: <Graph title="Squares to cover in each zone" tag="Simulated"><Bars rows={[...d.zones].sort((x, y) => y.cells.length - x.cells.length).map((z) => ({ label: z.name, v: z.cells.length, tone: INK.cool }))} max={Math.max(...d.zones.map((z) => z.cells.length))} /></Graph> },
        { k: '03, ROUTES', title: 'Estimate arrival honestly.', body: 'Arrival time includes dispatch, driving, cooldown, and the walk-in on slopes that engines cannot climb.',
          aside: <Graph title="Minutes until each unit is there" tag="Simulated"><ArrivalGraph d={d} /></Graph> },
        { k: '04, RATIONALE', title: 'Explain every assignment.', body: 'Each choice states why this unit, and which unit would have been next best. Operators can compare plans side by side.' },
        { k: '05, SHORTAGE', title: 'Show the gap.', body: <>When there are fewer units than zones, the gap is <span className="text-red">drawn in red</span>, not hidden behind an average coverage score.</>,
          aside: <Fact n={`${avail} for ${d.zones.length}`}>units ready now, against zones that need cover.</Fact> },
      ]}
    />
  );
}
