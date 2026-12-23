import { useCallback, useEffect, useRef, useState } from 'react';
import { cellIndex } from '../../config';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { Crosshair, FlaskConical, Pause, Play, RotateCcw } from 'lucide-react';
import { Stage, Tag, reducedMotion, useReveal } from '../kit';
import type { StageRenderer } from '../stage';
import { DEFAULT_IGNITION, DRY, dryScenario, storyData } from '../data';
import { runScenario, type ScenarioOutput, type SimParams, type SimResult } from '../../utils/spread';
import { compass } from '../../utils/geo';
import { fmtDuration } from '../../utils/format';
import { LANDCOVER_LABEL } from '../theme';

const areaAt = (arr: Float64Array, t: number) => { let n = 0; for (let i = 0; i < arr.length; i++) if (arr[i] <= t) n++; return n; };

function Slider({ id, label, value, min, max, step, unit, onChange }: { id: string; label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label htmlFor={id} className="block min-w-[150px] flex-1">
      <span className="flex justify-between text-[12px]"><span className="text-mute">{label}</span><span className="tnum">{value}{unit}</span></span>
      <input id={id} type="range" className="range mt-2" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
    </label>
  );
}

function AreaChart({ o, t, horizon }: { o: ScenarioOutput; t: number; horizon: number }) {
  const W = 560, H = 120, max = Math.max(...o.baseline.areaByHour, 1);
  const line = (r: SimResult) => r.areaByHour.map((v, i) => `${(i / (r.areaByHour.length - 1)) * W},${H - (v / max) * (H - 8)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H + 18}`} className="w-full h-auto" role="img" aria-label="Burned area over time for both strategies">
      {[0.25, 0.5, 0.75, 1].map((f) => <line key={f} x1="0" x2={W} y1={H - f * (H - 8)} y2={H - f * (H - 8)} stroke="rgba(255,255,255,.1)" />)}
      <polyline points={line(o.baseline)} fill="none" stroke="#ff6b1a" strokeWidth="1.8" />
      <polyline points={line(o.optimised)} fill="none" stroke="#2dd4bf" strokeWidth="1.8" />
      <line x1={(t / horizon) * W} x2={(t / horizon) * W} y1="0" y2={H} stroke="#fff" strokeOpacity=".6" />
      {o.baseline.areaByHour.map((_, i) => <text key={i} x={(i / (o.baseline.areaByHour.length - 1)) * W} y={H + 14} fontSize="10" fill="#98989f" textAnchor={i === 0 ? 'start' : i === o.baseline.areaByHour.length - 1 ? 'end' : 'middle'} className="hud">T+{i}h</text>)}
      <text x="4" y="12" fontSize="10" fill="#98989f" className="hud">{max} ha</text>
    </svg>
  );
}

// Weather for the comparison. 'hour' is the study area's weather for the shown hour (ERA5 with the
// database, demo values otherwise); 'dry' is a what-if dry-season afternoon. Neither is a forecast.
const WEATHER = {
  hour: { label: 'This hour', note: 'reanalysis weather for the hour shown' },
  dry: { label: 'Dry afternoon', note: 'what-if: 6 m/s wind, 25% humidity' },
} as const;
type WeatherKey = keyof typeof WEATHER;

export function SimLab() {
  const root = useRef<HTMLElement>(null);
  useReveal(root);
  const d = storyData();
  const preset = useCallback((k: WeatherKey, base: SimParams): SimParams => (
    k === 'dry' ? { ...base, ...DRY } : { ...base, wind_speed_m_s: d.params.wind_speed_m_s, wind_from_deg: d.params.wind_from_deg, rh_pct: d.params.rh_pct }
  ), [d.params]);
  const [weather, setWeather] = useState<WeatherKey>('dry');
  const [params, setParams] = useState<SimParams>(() => preset('dry', d.params));
  const [out, setOut] = useState<ScenarioOutput>(dryScenario);
  const [ran, setRan] = useState<SimParams>(() => preset('dry', d.params));
  const [running, setRunning] = useState(false);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [picking, setPicking] = useState(false);
  const A = useRef<StageRenderer | null>(null), B = useRef<StageRenderer | null>(null);
  const horizon = ran.horizon_min;

  const paint = useCallback((tt: number, o: ScenarioOutput, ign: [number, number]) => {
    A.current?.set({ spread: { arrival: o.baseline.arrival, t: tt }, dispatch: { list: o.baseline.dispatch, t: tt, arrival: o.baseline.arrival }, ignition: ign });
    B.current?.set({ spread: { arrival: o.optimised.arrival, t: tt }, dispatch: { list: o.optimised.dispatch, t: tt, arrival: o.optimised.arrival }, ignition: ign });
  }, []);
  useEffect(() => { paint(t, out, params.ignition); }, [t, out, params.ignition, paint]);

  // Playback: 6 simulated hours in about 12 seconds.
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.max(0, now - last);
      if (dt < 32) return; // thirty pictures a second are plenty for a growing patch, and leave room for scrolling
      last = now;
      setT((v) => {
        const nv = Math.min(horizon, v + (dt / 12000) * horizon);
        if (nv >= horizon) setPlaying(false);
        return nv;
      });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, horizon]);

  // Start playback the first time the lab scrolls into view.
  useGSAP(() => {
    const st = ScrollTrigger.create({
      trigger: root.current, start: 'top 45%', once: true,
      onEnter: () => { if (reducedMotion()) setT(horizon); else { setT(0); setPlaying(true); } },
    });
    return () => st.kill();
  }, { scope: root });

  const run = () => {
    setRunning(true); setPlaying(false);
    setTimeout(() => {
      const o = runScenario(d.terrain, d.risks, d.units, d.assets, params);
      setOut(o); setRan(params); setRunning(false); setT(0);
      if (reducedMotion()) setT(params.horizon_min); else setPlaying(true);
    }, 40);
  };
  const pick = (c: [number, number]) => {
    if (!picking) return;
    if (d.terrain[cellIndex(c[0], c[1])].land_cover === 'water') return;
    setParams((p) => ({ ...p, ignition: c })); setPicking(false);
  };
  const dirty = JSON.stringify(params) !== JSON.stringify(ran);
  const ign = d.terrain[cellIndex(params.ignition[0], params.ignition[1])];

  const rows = [
    { k: 'Estimated affected area', b: `${out.baseline.finalAreaHa} ha`, o: `${out.optimised.finalAreaHa} ha`, win: out.optimised.finalAreaHa < out.baseline.finalAreaHa ? 'o' : out.optimised.finalAreaHa > out.baseline.finalAreaHa ? 'b' : '' },
    { k: 'Estimated containment', b: out.baseline.containedMin ? fmtDuration(out.baseline.containedMin) : `Not within ${horizon / 60} h`, o: out.optimised.containedMin ? fmtDuration(out.optimised.containedMin) : `Not within ${horizon / 60} h`, win: out.optimised.containedMin && !out.baseline.containedMin ? 'o' : '' },
    { k: 'Resources deployed', b: `${out.baseline.dispatch.length} units`, o: `${out.optimised.dispatch.length} units`, win: '' },
    { k: 'Protected areas', b: out.baseline.assetsProtected.join(', ') || 'None', o: out.optimised.assetsProtected.join(', ') || 'None', win: out.optimised.assetsProtected.length > out.baseline.assetsProtected.length ? 'o' : '' },
    { k: 'Assets reached by fire', b: out.baseline.assetsLost.join(', ') || 'None', o: out.optimised.assetsLost.join(', ') || 'None', win: out.optimised.assetsLost.length < out.baseline.assetsLost.length ? 'o' : '' },
    { k: 'Burned high-risk cells with no line nearby', b: String(out.baseline.uncoveredHighRisk), o: String(out.optimised.uncoveredHighRisk), win: out.optimised.uncoveredHighRisk < out.baseline.uncoveredHighRisk ? 'o' : '' },
  ];

  const panel = (which: 'baseline' | 'optimised') => {
    const r = out[which];
    const api = which === 'baseline' ? A : B;
    return (
      <figure className="stage-frame aspect-[4/3] lg:aspect-[5/4]">
        <Stage api={api} label={`${which} strategy spread map`} initial={{ sat: 0.6, assets: 1, labels: 1, cam: { x: Math.min(40, Math.max(24, params.ignition[1] + 0.5)), y: Math.min(38, Math.max(26, params.ignition[0] + 0.5)), z: 1.18 } }}
          onCell={pick} cursor={picking ? 'crosshair' : undefined} />
        <figcaption className="absolute left-3 top-3 right-3 flex items-start justify-between gap-2 z-[3] pointer-events-none">
          <span className="hud-box px-3 py-2">
            <span className="block text-[12.5px] font-medium" style={{ color: which === 'baseline' ? '#ff6b1a' : '#2dd4bf' }}>{which === 'baseline' ? 'Baseline' : 'Optimised'}</span>
            <span className="text-[12px] text-mute">{which === 'baseline' ? 'Every unit attacks at the origin' : 'Lines placed ahead of the head'}</span>
          </span>
          <span className="hud-box px-3 py-2 text-right">
            <span className="text-[22px] font-[560] tnum leading-none">{areaAt(r.arrival, t)}<span className="text-[12px] text-mute font-normal"> ha</span></span>
          </span>
        </figcaption>
      </figure>
    );
  };

  return (
    <section ref={root} id="simulation" className="night relative py-24 md:py-36" data-tone="night" aria-labelledby="simulation-t">
      <div className="wrap">
        <div className="grid lg:grid-cols-12 gap-8 items-end">
          <div className="lg:col-span-8">
            <h2 id="simulation-t" data-reveal className="display h-section">Run the same fire twice.</h2>
          </div>
          <div className="lg:col-span-4">
            <p className="lede">Two responses to <strong>one ignition, one weather, one budget</strong>. Pick a point, change the wind, and run it again.</p>
            <div className="flex flex-wrap gap-2 mt-4"><Tag>Simulated spread</Tag><Tag tone="plan">{WEATHER[weather].note}</Tag></div>
          </div>
        </div>

        <div className="mt-14 rounded-[32px] bg-s1 p-3 md:p-5">
          <div className="flex flex-wrap items-end gap-x-6 gap-y-4 px-2 pt-1 pb-4">
            <div className="min-w-[200px]">
              <div className="text-[12px] text-mute">Ignition point</div>
              <div className="text-[13px] mt-1">Cell {params.ignition[0]}, {params.ignition[1]} <span className="text-mute">({LANDCOVER_LABEL[ign.land_cover].toLowerCase()}, {Math.round(ign.slope_deg)}° slope)</span></div>
            </div>
            <button className={`btn ${picking ? '!border-amber !text-amber' : ''}`} aria-pressed={picking} onClick={() => setPicking((v) => !v)}><Crosshair size={14} />{picking ? 'Click a map…' : 'Pick ignition'}</button>
            <div>
              <div className="text-[12px] text-mute mb-2">Weather</div>
              <div className="hw-seg" role="group" aria-label="Weather for the comparison">
                {(Object.keys(WEATHER) as WeatherKey[]).map((k) => (
                  <button key={k} aria-pressed={weather === k} onClick={() => { setWeather(k); setParams((p) => preset(k, p)); }} title={WEATHER[k].note}>{WEATHER[k].label}</button>
                ))}
              </div>
            </div>
            <Slider id="sl-ws" label="Wind speed" value={params.wind_speed_m_s} min={0} max={12} step={0.5} unit=" m/s" onChange={(v) => setParams((p) => ({ ...p, wind_speed_m_s: v }))} />
            <Slider id="sl-wd" label={`Wind from ${compass(params.wind_from_deg)}`} value={params.wind_from_deg} min={0} max={359} step={1} unit="°" onChange={(v) => setParams((p) => ({ ...p, wind_from_deg: v }))} />
            <Slider id="sl-rh" label="Relative humidity" value={params.rh_pct} min={10} max={90} step={1} unit="%" onChange={(v) => setParams((p) => ({ ...p, rh_pct: v }))} />
            <div className="flex gap-2 ml-auto">
              <button className="btn btn-ghost" onClick={() => setParams(preset(weather, { ...d.params, ignition: DEFAULT_IGNITION }))}><RotateCcw size={14} /> Reset</button>
              <button className={`btn ${dirty ? 'btn-fire' : 'btn-primary'} !px-5`} onClick={run} disabled={running}>
                {running ? <span className="radar radar-sm" aria-label="Running" /> : <FlaskConical size={15} />} {running ? 'Running…' : dirty ? 'Run with new inputs' : 'Run again'}
              </button>
            </div>
          </div>
          <div className="grid md:grid-cols-2 gap-3">{panel('baseline')}{panel('optimised')}</div>
          <div className="flex items-center gap-4 px-2 pt-4">
            <div className="hw-seg">
              <button type="button" aria-label="Restart" onClick={() => { setT(0); setPlaying(true); }}><RotateCcw size={13} /></button>
              <button type="button" aria-pressed={playing} onClick={() => { if (t >= horizon) setT(0); setPlaying((v) => !v); }}>{playing ? <Pause size={13} /> : <Play size={13} />}{playing ? 'Pause' : 'Play'}</button>
            </div>
            <input type="range" className="flex-1" min={0} max={horizon} step={5} value={t} onChange={(e) => { setPlaying(false); setT(+e.target.value); }} aria-label="Simulation time" aria-valuetext={`T plus ${Math.round(t)} minutes`} />
            <span className="text-[13px] w-[92px] text-right tnum">T+{fmtDuration(Math.round(t))}</span>
          </div>
        </div>

        <div className="grid lg:grid-cols-12 gap-10 mt-14">
          <div className="lg:col-span-5">
            <div className="eyebrow mb-4">Burned area over time</div>
            <AreaChart o={out} t={t} horizon={horizon} />
            <div className="flex gap-5 mt-3 text-[12px] text-mute">
              <span className="flex items-center gap-2"><i className="w-4 h-[2px] bg-orange" />Baseline</span>
              <span className="flex items-center gap-2"><i className="w-4 h-[2px] bg-teal" />Optimised</span>
              <span className="flex items-center gap-2"><i className="w-4 h-[2px] bg-dim" />Free burn {out.freeBurnHa} ha</span>
            </div>
          </div>
          <div className="lg:col-span-7">
            <table className="w-full text-[14px]">
              <thead><tr className="text-left"><th className="eyebrow font-normal pb-3">Outcome at T+{horizon / 60} h</th><th className="eyebrow font-normal pb-3 !text-orange">Baseline</th><th className="eyebrow font-normal pb-3 !text-teal">Optimised</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.k} className="border-t border-line align-top">
                    <td className="py-3.5 pr-4 text-mute">{r.k}</td>
                    <td className={`py-3.5 pr-4 ${r.win === 'b' ? 'text-ink font-[560]' : ''}`}>{r.b}</td>
                    <td className={`py-3.5 ${r.win === 'o' ? 'text-ink font-[560]' : ''}`}>{r.o}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex flex-wrap gap-2 mt-5"><Tag>Simulation, not recorded fire data</Tag><Tag tone="model">Uncalibrated demo model</Tag></div>
            <p className="text-[12.5px] text-dim mt-3 max-w-[560px] leading-relaxed">Spread is a shortest-path arrival-time model over the 100 m grid. Wind alignment, slope, fuel, soil moisture and humidity set the local rate, and a finished fire line slows spread to 3%. Both strategies use units {out.budget.join(', ')}.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
