import { Pause, Play, SkipBack, SkipForward, Thermometer, Droplets, Wind, Sprout } from 'lucide-react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore, type PlaySpeed } from '../../state/store';
import { HwSeg } from '../ui';
import { HOURS, NOW_INDEX } from '../../config';
import { fmtHour, fmtUtc } from '../../utils/format';
import { compass } from '../../utils/geo';
import { C, STATE } from '../../theme';

const tooltipStyle = {
  contentStyle: { background: '#15181b', border: '1px solid #3a424a', borderRadius: 4, fontSize: 12, color: '#e8eaec' },
  labelStyle: { color: '#9aa3ab' },
  itemStyle: { color: '#e8eaec' },
};
const axis = { stroke: '#6f7880', fontSize: 11, tickLine: false, axisLine: { stroke: '#2a3642' } };

/** 1x, 2x or 4x: for the time line of the map pages and the scenario, as in the simulation. */
export function PlaybackSpeed() {
  const { speed, setSpeed } = useStore();
  return <div className="flex-none"><HwSeg<`${PlaySpeed}`> label="Playback speed" value={`${speed}`} onChange={(v) => setSpeed(+v as PlaySpeed)} options={[{ value: '1', label: '1×' }, { value: '2', label: '2×' }, { value: '4', label: '4×' }]} /></div>;
}

export function TimelineScrubber() {
  const { hour, setHour, playing, setPlaying, anomalies, data } = useStore();
  const marks = [
    ...anomalies.map((a) => ({ h: (new Date(a.last_seen_utc).getTime() - new Date(data.weather[0].timestamp_utc).getTime()) / 3_600_000, color: STATE[a.state].color, label: a.id })),
    ...data.detections.map((d) => ({ h: (new Date(d.timestamp_utc).getTime() - new Date(data.weather[0].timestamp_utc).getTime()) / 3_600_000, color: C.orange, label: d.id })),
  ];
  return (
    // where the card is narrow the time line moves to a second row, as in the simulation's bar
    <div className="flex flex-wrap @min-[540px]:flex-nowrap items-center gap-x-2 @min-[540px]:gap-x-3 gap-y-1.5 px-3 py-2 @min-[540px]:py-0 @min-[540px]:h-14">
      <div className="hw-seg flex-none">
        <button type="button" aria-label="Step back one hour" onClick={() => setHour(Math.max(0, hour - 1))}><SkipBack size={13} /></button>
        <button type="button" aria-pressed={playing} aria-label={playing ? 'Pause replay' : 'Play replay'} onClick={() => setPlaying(!playing)}>
          {playing ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <button type="button" aria-label="Step forward one hour" onClick={() => setHour(Math.min(HOURS - 1, hour + 1))}><SkipForward size={13} /></button>
      </div>
      <PlaybackSpeed />
      <div className="relative @min-[364px]:order-last @min-[540px]:order-none basis-[150px] @min-[364px]:basis-full @min-[540px]:basis-0 flex-1 h-8 min-w-[120px]">
        <div className="absolute inset-x-0 top-[13px] h-[6px] rounded-full bg-white/[.09]" />
        <div className="absolute left-0 top-[13px] h-[6px] rounded-full bg-accent/70" style={{ width: `${(Math.min(hour, NOW_INDEX) / (HOURS - 1)) * 100}%` }} />
        <div
          className="absolute top-[13px] h-[6px] rounded-r-full"
          style={{ left: `${(NOW_INDEX / (HOURS - 1)) * 100}%`, right: 0, background: 'repeating-linear-gradient(45deg,rgba(255,255,255,.05) 0 3px,rgba(255,255,255,.14) 3px 6px)' }}
          title="Forecast window (simulated)"
        />
        {marks.map((m) => (
          <span key={m.label} title={m.label} className="absolute top-[11px] w-[10px] h-[10px] rounded-full border-2 border-[#14171c]" style={{ left: `calc(${(m.h / (HOURS - 1)) * 100}% - 5px)`, background: m.color }} />
        ))}
        <span className="absolute top-[6px] w-[2px] h-[20px] rounded-full bg-white/60" style={{ left: `${(NOW_INDEX / (HOURS - 1)) * 100}%` }} />
        <input
          type="range"
          min={0}
          max={HOURS - 1}
          value={hour}
          onChange={(e) => setHour(+e.target.value)}
          aria-label="Replay time"
          aria-valuetext={`${fmtHour(hour)} UTC`}
          className="absolute inset-0 w-full opacity-0 cursor-pointer"
        />
        <span className="absolute top-[7px] w-[18px] h-[18px] rounded-full bg-ink pointer-events-none border-2 border-accent" style={{ left: `calc(${(hour / (HOURS - 1)) * 100}% - 9px)` }} />
        <span className="absolute -bottom-[3px] left-0 text-[11px] text-dim font-mono hidden @min-[520px]:inline">{fmtHour(0)}</span>
        <span className="absolute -top-[5px] text-[11px] text-mute -translate-x-1/2" style={{ left: `${(NOW_INDEX / (HOURS - 1)) * 100}%` }}>now</span>
        <span className="absolute -bottom-[3px] right-0 text-[11px] text-dim font-mono hidden @min-[520px]:inline">{fmtHour(HOURS - 1)}</span>
      </div>
      <span className="hidden @min-[660px]:block font-mono text-[12px] flex-none text-right whitespace-nowrap">{fmtHour(hour)} UTC</span>
      {hour !== NOW_INDEX && <button className="btn !min-h-7 text-[12px] flex-none ml-auto @min-[540px]:ml-0" aria-label="Back to now" onClick={() => { setPlaying(false); setHour(NOW_INDEX); }}><span className="hidden @min-[520px]:inline">Back to now</span><span className="@min-[520px]:hidden">Now</span></button>}
    </div>
  );
}

export function Conditions() {
  const { data, hour } = useStore();
  const w = data.weather[hour];
  const items = [
    { icon: Thermometer, k: 'Temperature', v: `${w.temperature_c.toFixed(1)} °C` },
    { icon: Droplets, k: 'Relative humidity', v: `${w.relative_humidity_pct}%`, warn: w.relative_humidity_pct < 25 },
    { icon: Wind, k: 'Wind', v: `${w.wind_speed_m_s} m/s, ${compass(w.wind_from_deg)}` },
    { icon: Sprout, k: 'Soil moisture (modelled)', v: `${w.soil_moisture_0_7cm_m3_m3} m³/m³` },
  ];
  return (
    <div className="p-3 min-w-0">
      <div className="flex items-center justify-between mb-2">
        <h3 className="panel-title">Conditions, area-wide</h3>
        <span className="text-[11px] text-dim">hourly, one value for the study area</span>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        {items.map((it) => (
          <div key={it.k} className="flex gap-2 items-start">
            <it.icon size={14} className="text-dim mt-[3px]" />
            <div>
              <div className="label">{it.k}</div>
              <div className="text-[15px] font-semibold" style={{ color: it.warn ? C.amber : undefined }}>{it.v}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function RiskTrend() {
  const { trend, hour } = useStore();
  const rows = trend.map((t) => ({ h: t.hour, label: fmtHour(t.hour, false), high: +(t.hiShare * 100).toFixed(1), crit: +(t.critShare * 100).toFixed(1) }));
  return (
    <div className="p-3 min-w-0 flex flex-col">
      <div className="flex items-center justify-between mb-1">
        <h3 className="panel-title">Share of cells at high or critical risk</h3>
        <span className="text-[11px] text-dim">72 h, modelled</span>
      </div>
      <div className="flex-1 min-h-[96px]">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={rows} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#2a3642" vertical={false} />
            <XAxis dataKey="h" {...axis} tickFormatter={(h: number) => (h % 12 === 0 ? fmtHour(h, false) : '')} interval={0} />
            <YAxis {...axis} unit="%" width={38} />
            <Tooltip {...tooltipStyle} labelFormatter={(h) => `${fmtHour(Number(h))} UTC`} formatter={(v, n) => [`${v}%`, n === 'high' ? 'High + critical' : 'Critical']} />
            <ReferenceLine x={NOW_INDEX} stroke="#9aa3ab" strokeDasharray="3 3" />
            <ReferenceLine x={hour} stroke="#e8eaec" />
            <Area type="monotone" dataKey="high" stroke={C.orange} fill={C.orange} fillOpacity={0.18} strokeWidth={1.5} isAnimationActive={false} />
            <Area type="monotone" dataKey="crit" stroke={C.red} fill={C.red} fillOpacity={0.25} strokeWidth={1.5} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function EventLog() {
  const { anomalies, data } = useStore();
  const rows = [
    ...anomalies.flatMap((a) => a.log.filter((s) => s.at_utc).map((s) => ({ at: s.at_utc!, text: `${a.id}, ${s.label}${s.note ? `: ${s.note}` : ''}`, color: STATE[a.state].color }))),
    ...data.detections.map((d) => ({ at: d.timestamp_utc, text: `${d.id}, satellite detection, ${d.confidence_pct}% confidence`, color: C.orange })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 14);
  return (
    <div className="p-3 min-w-0 flex flex-col">
      <div className="flex items-center justify-between mb-1">
        <h3 className="panel-title">Event log</h3>
        <span className="text-[11px] text-amber">simulated</span>
      </div>
      <ul className="flex-1 min-h-0 overflow-auto scroll-thin text-[12px] pr-1">
        {rows.map((r, i) => (
          <li key={i} className="flex gap-2 py-[3px]">
            <span className="font-mono text-dim flex-none">{fmtUtc(r.at, false)}</span>
            <span className="dot mt-[6px]" style={{ color: r.color }} />
            <span className="text-mute truncate" title={r.text}>{r.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function WeatherChart() {
  const { data, hour } = useStore();
  const rows = data.weather.map((w, h) => ({ h, rh: w.relative_humidity_pct, wind: w.wind_speed_m_s, temp: w.temperature_c }));
  return (
    <div className="p-3 min-w-0 flex flex-col">
      <div className="flex items-center justify-between mb-1">
        <h3 className="panel-title">Weather contribution</h3>
        <span className="flex gap-3 text-[11px] text-mute">
          <span className="flex items-center gap-1"><span className="w-3 h-[2px]" style={{ background: C.blue }} />RH %</span>
          <span className="flex items-center gap-1"><span className="w-3 h-[2px]" style={{ background: C.ink }} />Wind m/s ×10</span>
        </span>
      </div>
      <div className="flex-1 min-h-[96px]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows.map((r) => ({ ...r, wind10: r.wind * 10 }))} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#2a3642" vertical={false} />
            <XAxis dataKey="h" {...axis} tickFormatter={(h: number) => (h % 12 === 0 ? fmtHour(h, false) : '')} interval={0} />
            <YAxis {...axis} width={38} />
            <Tooltip {...tooltipStyle} labelFormatter={(h) => `${fmtHour(Number(h))} UTC`} formatter={(v, n) => (n === 'wind10' ? [`${(Number(v) / 10).toFixed(1)} m/s`, 'Wind'] : [`${v}%`, 'Humidity'])} />
            <ReferenceLine x={hour} stroke="#e8eaec" />
            <Line type="monotone" dataKey="rh" stroke={C.blue} dot={false} strokeWidth={1.5} isAnimationActive={false} />
            <Line type="monotone" dataKey="wind10" stroke={C.ink} dot={false} strokeWidth={1.5} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function DetectionsVsBaseline() {
  const { anomalies, selectedAnomalyId } = useStore();
  const a = anomalies.find((x) => x.id === selectedAnomalyId);
  if (!a) return <div className="p-3 text-mute text-[13px]">Select an anomaly to compare its activity with the usual baseline.</div>;
  // Illustrative hourly profile reconstructed from the anomaly's totals.
  const perHour = a.baseline_detections_per_day / 24;
  const rows = Array.from({ length: 12 }, (_, i) => {
    const spike = i >= 9 ? a.detections / 3 : perHour * (0.7 + 0.6 * Math.abs(Math.sin(i)));
    return { h: `-${11 - i}h`, current: +spike.toFixed(1), baseline: +perHour.toFixed(2) };
  });
  return (
    <div className="p-3 min-w-0 flex flex-col">
      <div className="flex items-center justify-between mb-1">
        <h3 className="panel-title">{a.id} detections per hour vs usual</h3>
        <span className="text-[11px] text-amber">simulated</span>
      </div>
      <div className="flex-1 min-h-[96px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#2a3642" vertical={false} />
            <XAxis dataKey="h" {...axis} />
            <YAxis {...axis} width={38} />
            <Tooltip {...tooltipStyle} cursor={{ fill: 'rgba(255,255,255,.04)' }} />
            <ReferenceLine y={perHour} stroke={C.mute} strokeDasharray="4 3" label={{ value: 'usual', fill: C.mute, fontSize: 10, position: 'insideTopRight' }} />
            <Bar dataKey="current" name="Detections" fill={C.amber} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function CoverageBars() {
  const { plans } = useStore();
  return (
    <div className="p-3 min-w-0">
      <div className="flex items-center justify-between mb-2">
        <h3 className="panel-title">High-risk cells reachable within 30 min</h3>
        <span className="text-[11px] text-dim">same units, two plans</span>
      </div>
      <div className="flex flex-col gap-3">
        {plans.map((p) => (
          <div key={p.id}>
            <div className="flex justify-between text-[12px] mb-1"><span>Plan {p.id}, {p.name}</span><span className="font-semibold">{Math.round(p.coverage_30min_pct * 100)}%</span></div>
            <div className="h-[8px] rounded-[1px] bg-s3 overflow-hidden"><div className="h-full" style={{ width: `${p.coverage_30min_pct * 100}%`, background: C.mist }} /></div>
          </div>
        ))}
        <p className="text-[12px] text-mute">The rest of the high-risk area has no unit within 30 minutes under either plan. That is a resource shortage, not a planning choice.</p>
      </div>
    </div>
  );
}

export function SimAreaChart() {
  const { sim } = useStore();
  if (!sim.output) return <div className="p-3 text-[13px] text-mute">Run a scenario to see burned area over time for both strategies.</div>;
  const o = sim.output;
  const rows = o.baseline.areaByHour.map((b, h) => ({ h: `T+${h}h`, baseline: b, optimised: o.optimised.areaByHour[h] }));
  return (
    <div className="p-3 min-w-0 flex flex-col">
      <div className="flex items-center justify-between mb-1">
        <h3 className="panel-title">Burned area over time (ha)</h3>
        <span className="flex gap-3 text-[11px] text-mute">
          <span className="flex items-center gap-1"><span className="w-3 h-[2px] bg-ink" />Baseline</span>
          <span className="flex items-center gap-1"><span className="w-3 h-[2px]" style={{ background: C.mist }} />Optimised</span>
        </span>
      </div>
      <div className="flex-1 min-h-[96px]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#2a3642" vertical={false} />
            <XAxis dataKey="h" {...axis} />
            <YAxis {...axis} width={38} />
            <Tooltip {...tooltipStyle} formatter={(v, n) => [`${v} ha`, n === 'baseline' ? 'Baseline' : 'Optimised']} />
            <ReferenceLine x={`T+${Math.floor(sim.minute / 60)}h`} stroke="#9aa3ab" strokeDasharray="3 3" />
            <Line type="monotone" dataKey="baseline" stroke={C.ink} strokeWidth={1.8} dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="optimised" stroke={C.mist} strokeWidth={1.8} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
