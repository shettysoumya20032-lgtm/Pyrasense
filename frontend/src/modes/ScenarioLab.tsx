import { Crosshair, FastForward, FlaskConical, Pause, Play, RotateCcw, Shield, ShieldAlert, SkipBack, SkipForward } from 'lucide-react';
import { PlaybackSpeed } from '../components/dock/Dock';
import { useStore } from '../state/store';
import { EmptyState, HwSeg, ProvenanceBadge, Radar, Section } from '../components/ui';
import { LANDCOVER_LABEL } from '../theme';
import { cellIndex, compass } from '../utils/geo';
import { fmtDuration } from '../utils/format';
import type { SimResult } from '../utils/spread';

function Slider({ id, label, value, min, max, step, unit, onChange }: { id: string; label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label htmlFor={id} className="block">
      <span className="flex justify-between text-[12px]"><span className="text-mute">{label}</span><span className="font-mono">{value}{unit}</span></span>
      <input id={id} type="range" className="range mt-1" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} />
    </label>
  );
}

export function ScenarioPanel() {
  const { sim, data, hour, setHour } = useStore();
  const p = sim.params;
  const ign = data.terrain[cellIndex(p.ignition[0], p.ignition[1])];
  const unburnable = ign.land_cover === 'water';
  const w = data.weather[hour];
  return (
    <div className="flex flex-col">
      <Section title="Scenario inputs" aside={<ProvenanceBadge p="simulated" compact />}>
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <div className="flex-1">
              <div className="label">Ignition point</div>
              <div className="text-[13px] font-medium">Cell {p.ignition[0]}, {p.ignition[1]}, {LANDCOVER_LABEL[ign.land_cover]}, {Math.round(ign.slope_deg)}° slope</div>
            </div>
            <button className={`btn ${sim.pickingIgnition ? '!border-amber !text-amber' : ''}`} aria-pressed={sim.pickingIgnition} onClick={() => sim.setPickingIgnition(!sim.pickingIgnition)}>
              <Crosshair size={14} /> {sim.pickingIgnition ? 'Click the map…' : 'Pick on map'}
            </button>
          </div>
          {unburnable && <p className="text-[12px] text-amber">Water cells cannot ignite. Pick another cell.</p>}
          <Slider id="ws" label="Wind speed" value={p.wind_speed_m_s} min={0} max={12} step={0.5} unit=" m/s" onChange={(v) => sim.setParams({ wind_speed_m_s: v })} />
          <Slider id="wd" label={`Wind from (${compass(p.wind_from_deg)})`} value={p.wind_from_deg} min={0} max={359} step={1} unit="°" onChange={(v) => sim.setParams({ wind_from_deg: v })} />
          <Slider id="rh" label="Relative humidity" value={p.rh_pct} min={10} max={90} step={1} unit="%" onChange={(v) => sim.setParams({ rh_pct: v })} />
          <div>
            <div className="label mb-1">Time horizon</div>
            <HwSeg label="Time horizon" value={String(p.horizon_min)} onChange={(v) => sim.setParams({ horizon_min: +v })}
              options={[120, 240, 360, 480].map((m) => ({ value: String(m), label: `${m / 60} h` }))} />
          </div>
          <div className="flex gap-2 flex-wrap">
            <button className="btn btn-ghost !px-2 text-[12px]" onClick={() => sim.setParams({ wind_speed_m_s: w.wind_speed_m_s, wind_from_deg: w.wind_from_deg, rh_pct: w.relative_humidity_pct })}>
              <RotateCcw size={13} /> Use conditions at replay hour
            </button>
            <button className="btn btn-ghost !px-2 text-[12px]" onClick={() => { const dry = data.weather.reduce((a, b, i) => (b.relative_humidity_pct < data.weather[a].relative_humidity_pct ? i : a), 0); setHour(dry); sim.setParams({ wind_speed_m_s: data.weather[dry].wind_speed_m_s, wind_from_deg: data.weather[dry].wind_from_deg, rh_pct: data.weather[dry].relative_humidity_pct }); }}>
              Driest hour preset
            </button>
          </div>
          <button className="btn btn-primary w-full !min-h-10" disabled={sim.running || unburnable} onClick={sim.run}>
            {sim.running ? <><Radar small label="Running simulation" /> Running both strategies…</> : <><FlaskConical size={15} /> Run simulation</>}
          </button>
          <p className="text-[11px] text-dim">Both strategies get the same ignition, weather and unit budget: {data.units.filter((u) => u.status === 'available' || u.status === 'cooldown').map((u) => u.id).join(', ')}.</p>
        </div>
      </Section>
      {sim.output ? <Results /> : !sim.running && (
        <EmptyState icon={<FlaskConical size={18} />} title="No scenario run yet" body="Set an ignition point and conditions, then run. You will see predicted spread and a baseline vs optimised comparison." />
      )}
    </div>
  );
}

function Results() {
  const { sim } = useStore();
  const o = sim.output!;
  const rows: { k: string; b: string; o: string; better: 'b' | 'o' | null }[] = [
    { k: 'Burned area', b: `${o.baseline.finalAreaHa} ha`, o: `${o.optimised.finalAreaHa} ha`, better: o.optimised.finalAreaHa < o.baseline.finalAreaHa ? 'o' : o.optimised.finalAreaHa > o.baseline.finalAreaHa ? 'b' : null },
    { k: 'Containment', b: o.baseline.containedMin ? fmtDuration(o.baseline.containedMin) : `Not within ${sim.params.horizon_min / 60} h`, o: o.optimised.containedMin ? fmtDuration(o.optimised.containedMin) : `Not within ${sim.params.horizon_min / 60} h`, better: !!o.optimised.containedMin && !o.baseline.containedMin ? 'o' : !!o.baseline.containedMin && !o.optimised.containedMin ? 'b' : null },
    { k: 'Units used', b: String(o.baseline.dispatch.length), o: String(o.optimised.dispatch.length), better: null },
    { k: 'High-risk cells burned', b: String(o.baseline.highRiskBurned), o: String(o.optimised.highRiskBurned), better: o.optimised.highRiskBurned < o.baseline.highRiskBurned ? 'o' : null },
    { k: 'Burned high-risk cells with no line nearby', b: String(o.baseline.uncoveredHighRisk), o: String(o.optimised.uncoveredHighRisk), better: o.optimised.uncoveredHighRisk < o.baseline.uncoveredHighRisk ? 'o' : null },
  ];
  const saved = o.baseline.finalAreaHa - o.optimised.finalAreaHa;
  return (
    <>
      <Section title="Baseline vs optimised" aside={<span className="text-[11px] text-dim">free burn {o.freeBurnHa} ha</span>}>
        <div className="mb-3">
          <HwSeg label="Map view" value={sim.view} onChange={sim.setView}
            options={[{ value: 'baseline', label: 'Baseline' }, { value: 'optimised', label: 'Optimised' }, { value: 'difference', label: 'Difference' }]} />
        </div>
        <table className="w-full text-[12px]">
          <thead><tr className="text-mute text-left"><th className="font-normal py-1">Outcome at T+{sim.params.horizon_min / 60} h</th><th className="font-medium text-right">Baseline</th><th className="font-medium text-right text-mist">Optimised</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.k} className="border-t border-line">
                <td className="py-1.5 pr-2">{r.k}</td>
                <td className={`text-right whitespace-nowrap pl-3 ${r.better === 'b' ? 'text-veg font-semibold' : ''}`}>{r.b}</td>
                <td className={`text-right whitespace-nowrap pl-3 ${r.better === 'o' ? 'text-veg font-semibold' : ''}`}>{r.o}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="grid grid-cols-2 gap-2 mt-3">
          <AssetBox r={o.baseline} />
          <AssetBox r={o.optimised} />
        </div>
        <p className="text-[12px] mt-3">
          {saved > 0
            ? <>Placing lines at the head of the fire saves about <span className="font-semibold text-veg">{saved} ha</span> compared with attacking at the origin, using the same units.</>
            : saved < 0 ? <>In this scenario the baseline does better by {-saved} ha. Head placement is not always the right call.</> : <>Both strategies give the same area in this scenario.</>}
        </p>
      </Section>
      <Section title={`Dispatch, ${sim.view === 'baseline' ? 'baseline' : 'optimised'}`}>
        <ul className="flex flex-col gap-1.5">
          {(sim.view === 'baseline' ? o.baseline : o.optimised).dispatch.map((d) => (
            <li key={d.unit_id} className="text-[12px]">
              <span className="flex justify-between"><span className="font-medium">{d.unit_name}</span><span className="font-mono text-mute">arrives T+{Math.round(d.arrival_min)} min</span></span>
              <span className="block text-[11px] text-dim">{d.reason}, line {((d.half_len * 2 * 100) / 1000).toFixed(1)} km at {Math.round(60 / d.build_min_per_cell * 100)} m/h</span>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Model limits">
        <p className="text-[12px] text-mute">Grid shortest-path spread with wind, slope, fuel and moisture factors. It is a demonstration model, not calibrated fire behaviour, and these results are simulations, not recorded fires.</p>
      </Section>
    </>
  );
}

function AssetBox({ r }: { r: SimResult }) {
  return (
    <div className="rounded-[10px] border border-line px-2.5 py-2 text-[12px]">
      <div className="label mb-1">{r.strategy === 'baseline' ? 'Baseline' : 'Optimised'}</div>
      {r.assetsProtected.map((a) => <div key={a} className="flex items-center gap-1.5 text-veg"><Shield size={12} /> {a}</div>)}
      {r.assetsLost.map((a) => <div key={a} className="flex items-center gap-1.5 text-[#ff8a80]"><ShieldAlert size={12} /> {a}</div>)}
    </div>
  );
}

export function ScenarioPlayback() {
  const { sim } = useStore();
  const disabled = !sim.output, end = sim.params.horizon_min;
  const step = (by: number) => { sim.setPlaying(false); sim.setMinute(Math.min(end, Math.max(0, sim.minute + by))); };
  return (
    <div className="flex flex-wrap @min-[540px]:flex-nowrap items-center gap-x-2 @min-[540px]:gap-x-3 gap-y-1.5 px-3 py-2 @min-[540px]:py-0 @min-[540px]:h-14">
      <div className="hw-seg flex-none">
        <button type="button" aria-label="Back ten minutes" disabled={disabled} onClick={() => step(-10)}><SkipBack size={13} /></button>
        <button type="button" aria-pressed={sim.playing} aria-label={sim.playing ? 'Pause' : 'Play'} disabled={disabled} onClick={() => { if (sim.minute >= end) sim.setMinute(0); sim.setPlaying(!sim.playing); }}>
          {sim.playing ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <button type="button" aria-label="Forward ten minutes" disabled={disabled} onClick={() => step(10)}><SkipForward size={13} /></button>
      </div>
      <PlaybackSpeed />
      <input type="range" className="@min-[364px]:order-last @min-[540px]:order-none basis-[150px] @min-[364px]:basis-full @min-[540px]:basis-0 flex-1 min-w-[120px]" min={0} max={end} step={10} value={sim.minute} disabled={disabled}
        onChange={(e) => { sim.setPlaying(false); sim.setMinute(+e.target.value); }} aria-label="Simulation time" aria-valuetext={`T plus ${sim.minute} minutes`} />
      <span className="font-mono text-[12px] flex-none text-right whitespace-nowrap @min-[540px]:w-[84px]">T+{fmtDuration(sim.minute)}</span>
      {!disabled && sim.minute < end && <button className="btn !min-h-7 text-[12px] flex-none ml-auto @min-[540px]:ml-0" onClick={() => { sim.setPlaying(false); sim.setMinute(end); }}><FastForward size={13} className="hidden @min-[540px]:block" /> To end</button>}
    </div>
  );
}
