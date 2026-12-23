import type { ReactNode } from 'react';
import { Check, CircleX, Minus, UserCheck } from 'lucide-react';
import { band, Chapter, seg, Tag, reducedMotion } from '../kit';
import { storyData } from '../data';
import { cellDistanceKm, compass } from '../../utils/geo';
import { C, DEVICE_STATUS, RISK_COLOR, RISK_LABEL, STATE, UNIT_STATUS } from '../../theme';
import { FUEL } from '../../utils/risk';
import type { EventState, RiskClass } from '../../types';
import { cellIndex, GRID } from '../../config';
const CX = GRID.cols / 2, CY = GRID.rows / 2;

function Hud({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`absolute hud-box p-4 animate-rise pointer-events-auto ${className}`}>{children}</div>;
}
const HudTitle = ({ children, tone = C.mute }: { children: ReactNode; tone?: string }) => <div className="hud mb-3" style={{ color: tone }}>{children}</div>;

/* ═══ 03 · Wildlife early warning ═══ */
export function WildlifeChapter() {
  const d = storyData();
  const a = d.lead;
  const near = a.nearby_device_ids.map((id) => d.devices.find((x) => x.id === id)!).filter(Boolean);
  const focus = { x: a.location.col - 3.5, y: a.location.row + 1.5, z: 1.75 };
  const LADDER: EventState[] = ['detected', 'investigating', 'corroborated', 'potential_fire', 'verified_incident'];

  return (
    <Chapter
      id="wildlife" n="03" eyebrow="Wildlife early-warning intelligence" side="right"
      title="Nature can signal a disturbance."
      intro={<>Animals know their ground. When they leave it suddenly, PYRASENSE treats that as a reason to <strong>look closer</strong>, never as proof of a fire.</>}
      stageLabel="Map of animal movement tracks, usual ranges, cameras around a movement anomaly"
      tags={<><Tag>Simulated demo data</Tag><Tag tone="plan">Anomaly model planned</Tag></>}
      initial={{ veg: 0.5, shade: 1 }}
      scene={(p) => {
        const z = seg(p, 0.12, 0.22);
        return {
          veg: 0.5 - 0.15 * z, ranges: seg(p, 0, 0.06), tracks: seg(p, 0.02, 0.13), anomaly: seg(p, 0.14, 0.2),
          devices: seg(p, 0.27, 0.32), coverage: seg(p, 0.29, 0.36), pulse: band(p, 0.42, 0.74, 0.04),
          cam: { x: CX + (focus.x - CX) * z, y: CY + (focus.y - CY) * z, z: 1 + (focus.z - 1) * z },
        };
      }}
      hud={(step) => {
        if (step === 0) return (
          <Hud className="left-4 top-4" key="s0">
            <HudTitle>LEGEND</HudTitle>
            <div className="flex flex-col gap-2 text-[12px] text-mute">
              <span className="flex items-center gap-2"><svg width="22" height="8"><line x1="0" y1="4" x2="22" y2="4" stroke="#ece8df" strokeDasharray="3 3" /></svg>Usual range (baseline)</span>
              <span className="flex items-center gap-2"><svg width="22" height="8"><line x1="0" y1="4" x2="22" y2="4" stroke="#ece8df" strokeWidth="1.5" /></svg>Movement track, last 6 h</span>
            </div>
          </Hud>
        );
        if (step === 1) return (
          <Hud className="left-4 top-4 w-[260px]" key="s1">
            <HudTitle tone={C.amber}>{a.id} · MOVEMENT ANOMALY</HudTitle>
            <div className="text-[15px] font-[560]">{a.species}</div>
            <div className="grid grid-cols-2 gap-3 mt-3 text-[12px]">
              <div><div className="text-dim">Detections</div><div className="tnum">{a.detections} <span className="text-dim">vs ~{a.baseline_detections_per_day}/day</span></div></div>
              <div><div className="text-dim">Heading</div><div>{a.heading_deg !== null ? `${compass(a.heading_deg)} · ${a.heading_deg}°` : '—'}</div></div>
            </div>
            <div className="mt-3 text-[12px] text-dim flex justify-between"><span>Anomaly score</span><span className="text-ink tnum">{a.anomaly_score.toFixed(2)}</span></div>
            <div className="h-1 bg-s3 rounded-full mt-1.5"><div className="h-full rounded-full bg-amber" style={{ width: `${a.anomaly_score * 100}%` }} /></div>
            <div className="mt-3"><span className="chip" style={{ color: STATE.detected.color }}><span className="dot" />Detected</span></div>
          </Hud>
        );
        if (step === 2 || step === 3) return (
          <Hud className="left-4 top-4 w-[280px]" key={`s${step}`}>
            <HudTitle tone={C.cyan}>{step === 2 ? 'NEARBY DEVICES' : 'MONITORING REQUESTED · SIMULATED'}</HudTitle>
            <ul className="flex flex-col gap-1.5 text-[12px]">
              {near.map((dv) => (
                <li key={dv.id} className="flex items-center gap-2">
                  <span className="dot" style={{ color: DEVICE_STATUS[dv.status].color }} />
                  <span className="font-mono">{dv.id}</span>
                  <span className="text-dim">{cellDistanceKm([dv.row, dv.col], [a.location.row, a.location.col]).toFixed(1)} km</span>
                  <span className="ml-auto" style={{ color: step === 3 && dv.status !== 'offline' ? C.cyan : DEVICE_STATUS[dv.status].color }}>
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
            <HudTitle>EVIDENCE · {a.evidence.filter((e) => e.stance === 'supports').length} SUPPORT · {a.evidence.filter((e) => e.stance === 'contradicts').length} CONTRADICT</HudTitle>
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
            <HudTitle>EVENT STATE</HudTitle>
            <ol className="flex flex-col gap-2">
              {LADDER.map((st) => {
                const cur = st === a.state, past = LADDER.indexOf(st) < LADDER.indexOf(a.state);
                return (
                  <li key={st} className="flex items-center gap-2.5 text-[13px]" style={{ color: cur ? STATE[st].color : past ? C.mute : C.dim }}>
                    <span className="w-2.5 h-2.5 rounded-full border" style={{ borderColor: 'currentColor', background: cur || past ? 'currentColor' : 'transparent' }} />
                    {STATE[st].label}{cur && <span className="ml-auto hud">CURRENT</span>}{st === 'verified_incident' && <span className="ml-auto hud text-dim">OPERATOR ONLY</span>}
                  </li>
                );
              })}
            </ol>
          </Hud>
        );
        return (
          <Hud className="left-4 top-4 w-[280px]" key="s6">
            <HudTitle tone={C.orange}>OPERATOR NOTIFIED</HudTitle>
            <div className="flex items-start gap-3">
              <UserCheck size={18} color={C.orange} className="mt-0.5" />
              <div className="text-[13px] leading-snug"><span className="font-[560]">Potential fire, not verified.</span><span className="text-mute"> Awaiting a duty operator. Verify and Dismiss both record who decided and why.</span></div>
            </div>
          </Hud>
        );
      }}
      steps={[
        { k: '01 · BASELINE', title: 'Animals keep to familiar ground.', body: 'Each group has a usual range and a usual level of activity. That baseline is what makes a change visible.' },
        { k: '02 · ANOMALY', title: 'Then the pattern breaks.', body: <>{a.species} detections jump to about {Math.round(a.detections / a.baseline_detections_per_day)}× the usual level, heading {a.heading_deg !== null ? compass(a.heading_deg) : 'away'}, out of their range. PYRASENSE raises a <span className="text-amber">movement anomaly</span>. That is all it is so far.</> },
        { k: '03 · DEVICES', title: 'Find what can look.', body: 'It lists the cameras within range of the anomaly and their current status. Offline devices are shown as offline, not hidden.' },
        { k: '04 · MONITORING', title: 'Ask for a closer look.', body: 'Nearby devices are asked to sample more often. In this demo the request is simulated and labelled that way.' },
        { k: '05 · EVIDENCE', title: 'Weigh what comes back.', body: 'Each reading is recorded with its source, time, confidence and whether it supports or contradicts a fire. Contradicting evidence stays on screen.' },
        { k: '06 · CLASSIFY', title: 'Classify, don’t conclude.', body: 'With several independent sources agreeing, the event moves to potential fire. The system cannot verify an incident by itself.' },
        { k: '07 · DECIDE', title: 'A person makes the call.', body: 'The operator sees the whole investigation in one place, then verifies it or dismisses it with a reason.' },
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
  const jump = (i: number) => document.getElementById(`environment-s${i}`)?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
  const legends: ReactNode[] = [
    <span key="0" className="text-mute">Pseudo true-colour: land cover shaded by terrain</span>,
    <span key="1" className="flex gap-3">{[['#2c4a31', 'Tree'], ['#62804f', 'Shrub'], ['#b4a96a', 'Grass'], ['#3a3b36', 'Other']].map(([c, l]) => <span key={l} className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm" style={{ background: c }} />{l}</span>)}</span>,
    <span key="2" className="flex gap-3">{[['#a3875a', 'Dry < 0.12'], ['#5a7377', 'Damp'], ['#5b93d8', 'Wet > 0.2']].map(([c, l]) => <span key={l} className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm" style={{ background: c }} />{l}</span>)}<span className="text-dim">m³/m³</span></span>,
    <span key="3" className="flex items-center gap-2">885 m <i className="w-20 h-2 rounded-full" style={{ background: 'linear-gradient(90deg,#1c2a22,#3a4b3b,#77775c,#c6bfa6)' }} /> 1,567 m</span>,
    <span key="4">{d.now.temperature_c} °C · {d.now.relative_humidity_pct}% RH · wind {d.now.wind_speed_m_s} m/s from {compass(d.now.wind_from_deg)}</span>,
    <span key="5" className="flex items-center gap-2">Low <i className="w-20 h-2 rounded-full" style={{ background: 'linear-gradient(90deg,#3f5a3d,#6a8a62,#cdb458,#e27840,#d9493a)' }} /> Critical</span>,
  ];
  return (
    <Chapter
      id="environment" n="04" eyebrow="Environmental intelligence" side="left"
      title="Understand the terrain. Anticipate the risk."
      intro={<>Fire behaviour starts with what is on the ground and what the air is doing. Each layer answers one question, and together they make the <strong>landscape baseline</strong>.</>}
      stageLabel="Map showing satellite, vegetation, moisture, terrain, wind and combined risk layers in turn"
      tags={<><Tag>Simulated demo data</Tag><Tag tone="hist">Real pack: WorldCover · Copernicus DEM · ERA5</Tag></>}
      scene={(p) => ({ sat: w(p, 0) + 0.35 * w(p, 4), veg: w(p, 1), moist: w(p, 2), terrain: w(p, 3) + 0.4 * w(p, 4), wind: w(p, 4), risk: w(p, 5), riskReveal: 1 })}
      hud={(step) => (
        <>
          <div className="absolute left-3 top-3 right-3 flex flex-wrap gap-1 pointer-events-auto" role="group" aria-label="Jump to layer">
            {ENV_LAYERS.map((l, i) => (
              <button key={l} onClick={() => jump(i)} aria-pressed={i === step}
                className={`px-3 h-7 rounded-full text-[12px] border transition-colors ${i === step ? 'bg-ink text-bg border-ink' : 'bg-bg/70 backdrop-blur border-line2 text-mute hover:text-ink'}`}>{l}</button>
            ))}
          </div>
          <div className="absolute left-3 bottom-12 hud-box px-3 py-2 text-[12px] animate-rise" key={step}>{legends[step]}</div>
        </>
      )}
      steps={[
        { k: '01 · SATELLITE', title: 'Start from the ground truth.', body: 'Land cover from ESA WorldCover and elevation from the Copernicus 30 m DEM, resampled to a 64 × 64 grid of 100 m cells.' },
        { k: '02 · VEGETATION', title: 'What can burn.', body: 'The share of tree, shrub and grass in each cell sets how much fuel there is and how quickly it catches. Grass catches and runs fast. Forest burns slower, but for longer.' },
        { k: '03 · MOISTURE', title: 'Wet, damp and dry.', body: 'Modelled soil moisture splits the landscape into wet, damp and dry ground. It is not fuel moisture, and the interface says so.' },
        { k: '04 · TERRAIN', title: 'Where fire climbs.', body: 'Elevation, slope and aspect. Fire runs uphill faster, and sun-facing slopes dry out first.' },
        { k: '05 · WEATHER', title: 'What the air is doing.', body: 'Hourly temperature, humidity and wind from ERA5 reanalysis, one value for the whole area. Wind sets the direction the fire will push.' },
        { k: '06 · COMBINED', title: 'One environmental picture.', body: 'The layers combine into a single landscape view: where conditions favour ignition right now, and why.' },
      ]}
    />
  );
}

/* ═══ 05 · Wildfire prediction ═══ */
export function PredictionChapter() {
  const d = storyData();
  const probe = (() => {
    let best = d.risks[0];
    for (const r of d.risks) if (r.risk === 'critical' && r.confidence === 'high' && r.score > best.score) best = r;
    return best;
  })();
  const pt = d.terrain[cellIndex(probe.row, probe.col)];
  const free = d.scenario.freeArrival;
  const reached = d.assets.filter((a) => a.cells.some(([r, c]) => isFinite(free[cellIndex(r, c)])));
  const ign = d.params.ignition;
  return (
    <Chapter
      id="prediction" n="05" eyebrow="Wildfire prediction" side="right"
      title="From environmental data to fire intelligence."
      intro={<>Two questions, kept apart: <strong>how likely is ignition here</strong>, and <strong>how sure are we</strong>. Then, if a fire did start, where would it go?</>}
      stageLabel="Risk heatmap developing, confidence hatching, a cell explanation and a simulated spread forecast"
      tags={<><Tag tone="model">Rule-based risk index</Tag><Tag>Forecast · simulated</Tag></>}
      initial={{ sat: 0.35 }}
      scene={(p) => {
        const s3 = seg(p, 0.58, 0.64);
        const zp = band(p, 0.4, 0.6, 0.05);
        return {
          sat: 0.35 + 0.3 * s3, risk: 1 - 0.7 * s3, riskReveal: seg(p, 0.0, 0.18), conf: band(p, 0.2, 0.6, 0.05),
          probe: p > 0.4 && p < 0.6 ? [probe.row, probe.col] : null,
          cam: { x: CX + (probe.col + 0.5 - CX) * zp, y: CY + (probe.row + 0.5 - CY) * zp, z: 1 + 0.9 * zp },
          ignition: p > 0.6 ? ign : null,
          spread: p > 0.6 ? { arrival: free, t: seg(p, 0.62, 0.86) * 360 } : null,
          assets: seg(p, 0.8, 0.86),
          dispatch: p > 0.8 ? { list: [], t: 360, arrival: free } : null,
        };
      }}
      hud={(step, p) => {
        if (step === 0) return (
          <Hud className="left-4 top-4" key="p0">
            <HudTitle>IGNITION RISK · {d.summary.overall.toUpperCase()} OVERALL</HudTitle>
            <div className="flex flex-col gap-1.5 text-[12px]">
              {(['critical', 'high', 'moderate', 'low'] as RiskClass[]).map((r) => (
                <span key={r} className="flex items-center gap-2"><i className="w-3 h-3 rounded-sm" style={{ background: RISK_COLOR[r] }} />{RISK_LABEL[r]}<span className="ml-auto pl-6 text-dim tnum">{Math.round((d.summary.counts[r] / 4096) * 100)}%</span></span>
              ))}
            </div>
          </Hud>
        );
        if (step === 1) return (
          <Hud className="left-4 top-4 w-[250px]" key="p1">
            <HudTitle>CONFIDENCE, SHOWN SEPARATELY</HudTitle>
            <div className="flex items-center gap-2 text-[12px]"><i className="w-4 h-4 rounded-sm" style={{ background: 'repeating-linear-gradient(135deg, rgba(236,232,223,.5) 0 1px, transparent 1px 5px)' }} />Hatched = medium or low confidence</div>
            <p className="text-[11.5px] text-dim mt-2 leading-snug">A cell can be high risk and low confidence: mixed vegetation, or far from the weather station.</p>
          </Hud>
        );
        if (step === 2) return (
          <Hud className="left-4 top-4 w-[270px]" key="p2">
            <HudTitle>WHY CELL {probe.row}, {probe.col} IS {probe.risk.toUpperCase()}</HudTitle>
            <ul className="flex flex-col gap-2">
              {Object.entries(probe.factors).sort((x, y) => y[1] - x[1]).map(([k, v]) => (
                <li key={k} className="text-[12px]">
                  <div className="flex justify-between"><span className="capitalize">{k}</span><span className="tnum">{Math.round(v * 100)}%</span></div>
                  <div className="h-1 bg-s3 rounded-full mt-1"><div className="h-full rounded-full" style={{ width: `${v * 100}%`, background: C.orange }} /></div>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-dim mt-2.5">Fuel index {FUEL[pt.land_cover].toFixed(2)} · slope {pt.slope_deg}° · moisture {pt.soil_moisture} m³/m³ · confidence {probe.confidence}</p>
          </Hud>
        );
        if (step === 3) return (
          <Hud className="left-4 top-4" key="p3">
            <HudTitle tone={C.amber}>FORECAST · SIMULATED SCENARIO</HudTitle>
            <div className="text-[28px] font-[560] tnum">T+{Math.round(seg(p, 0.62, 0.86) * 6 * 10) / 10} h</div>
            <div className="text-[12px] text-dim">Ignition at cell {ign[0]}, {ign[1]} · no response</div>
          </Hud>
        );
        return (
          <Hud className="left-4 top-4 w-[260px]" key="p4">
            <HudTitle tone={C.orange}>POTENTIAL IMPACT · NO RESPONSE · 6 H</HudTitle>
            <div className="text-[30px] font-[560] tnum">{d.scenario.freeBurnHa.toLocaleString()} ha</div>
            <div className="text-[12px] text-mute mt-1">{reached.length ? `Reaches ${reached.map((x) => x.name.toLowerCase()).join(', ')}` : 'No mapped asset reached'}</div>
            <p className="text-[11px] text-dim mt-2 leading-snug">Simulated with a grid spread model. Not a recorded fire.</p>
          </Hud>
        );
      }}
      steps={[
        { k: '01 · RISK', title: 'The heatmap develops.', body: 'Every cell is scored from fuel, weather, moisture and slope, then sorted into four classes: low, moderate, high and critical.' },
        { k: '02 · CONFIDENCE', title: 'Certainty is its own layer.', body: 'Hatching marks the cells where the model is less sure. High risk does not mean high confidence, and the map never blends the two.' },
        { k: '03 · EXPLANATION', title: 'Every class has a reason.', body: 'Select any cell to see which factors put it in its class. A high-consequence area is not the same thing as a likely ignition.' },
        { k: '04 · SPREAD', title: 'If it starts here, where does it go?', body: 'From a chosen ignition point, the spread model estimates when fire would reach each cell, given wind, slope, fuel and moisture.' },
        { k: '05 · IMPACT', title: 'What is in the way.', body: 'The forecast is checked against settlements, habitat and infrastructure, so the response can be planned around what matters most.' },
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
      id="resources" n="06" eyebrow="Intelligent resource allocation" side="left"
      title="The right resource. The right place. The right time."
      intro={<>Allocation is only useful if it is honest. PYRASENSE explains every assignment and <strong>never hides a zone it cannot cover</strong>.</>}
      stageLabel="Map of firefighting units, priority zones, routes with arrival times and an uncovered zone"
      tags={<><Tag>Simulated unit inventory</Tag><Tag tone="model">Risk-weighted heuristic</Tag></>}
      initial={{ risk: 0.45, sat: 0.3 }}
      scene={(p) => ({ risk: 0.45, sat: 0.3, units: seg(p, 0, 0.08), zones: seg(p, 0.2, 0.26), routes: seg(p, 0.4, 0.6), uncovered: seg(p, 0.8, 0.86) })}
      hud={(step) => {
        if (step === 0) return (
          <Hud className="right-4 top-4" key="r0">
            <HudTitle>UNITS · {d.units.length}</HudTitle>
            <div className="flex flex-col gap-1.5 text-[12px]">
              {Object.entries(counts).map(([s, n]) => <span key={s} className="flex items-center gap-2"><i className="w-0 h-0 border-x-[5px] border-x-transparent border-b-[9px]" style={{ borderBottomColor: UNIT_STATUS[s as keyof typeof UNIT_STATUS].color }} />{UNIT_STATUS[s as keyof typeof UNIT_STATUS].label}<span className="ml-auto pl-6 tnum">{n}</span></span>)}
            </div>
          </Hud>
        );
        if (step === 1) return (
          <Hud className="right-4 top-4" key="r1">
            <HudTitle>ZONES NEEDING COVER · {d.zones.length}</HudTitle>
            <ul className="flex flex-col gap-1.5 text-[12px]">{d.zones.map((z) => <li key={z.id} className="flex justify-between gap-6"><span>{z.name}</span><span style={{ color: RISK_COLOR[z.peak_risk] }}>{z.peak_risk}</span></li>)}</ul>
          </Hud>
        );
        if (step === 2 || step === 3) return (
          <Hud className="right-4 top-4 w-[300px]" key={`r${step}`}>
            <HudTitle tone={C.cyan}>{step === 2 ? 'ASSIGNMENTS · PLAN B' : 'WHY EACH UNIT'}</HudTitle>
            <ul className="flex flex-col gap-2.5 text-[12px]">
              {d.plan.assignments.map((as) => {
                const u = d.units.find((x) => x.id === as.unit_id)!, z = d.zones.find((x) => x.id === as.zone_id)!;
                return (
                  <li key={as.unit_id}>
                    <div className="flex justify-between gap-3"><span><span className="font-mono">{u.id}</span> → {z.name}</span><span className="tnum" style={{ color: as.eta_min > 30 ? '#f08a7c' : C.ink }}>{as.eta_min} min</span></div>
                    {step === 3 && <div className="text-dim leading-snug mt-0.5">{as.rationale}</div>}
                  </li>
                );
              })}
            </ul>
          </Hud>
        );
        return (
          <Hud className="right-4 top-4 w-[280px] !border-red/60" key="r4">
            <HudTitle tone="#f08a7c">RESOURCE SHORTAGE</HudTitle>
            <div className="text-[13px] leading-snug"><span className="font-[560]">{d.zones.length} zones, {avail} units available now.</span> <span className="text-mute">{d.plan.uncovered_zone_ids.length} zone cannot be reached within 30 minutes and is counted as uncovered.</span></div>
          </Hud>
        );
      }}
      steps={[
        { k: '01 · INVENTORY', title: 'Know what you actually have.', body: 'Every unit has a position, a capacity, a speed, a cooldown and its limits. Units that are unavailable stay on the map, shown hollow.' },
        { k: '02 · PRIORITIES', title: 'Know where it is needed.', body: 'Priority zones come from the risk map and the assets they protect.' },
        { k: '03 · ROUTES', title: 'Estimate arrival honestly.', body: 'Arrival time includes dispatch, driving, cooldown, and the walk-in on slopes that engines cannot climb.' },
        { k: '04 · RATIONALE', title: 'Explain every assignment.', body: 'Each choice states why this unit, and which unit would have been next best. Operators can compare plans side by side.' },
        { k: '05 · SHORTAGE', title: 'Show the gap.', body: <>When there are fewer units than zones, the gap is <span className="text-[#f08a7c]">drawn in red</span>, not hidden behind an average coverage score.</> },
      ]}
    />
  );
}
