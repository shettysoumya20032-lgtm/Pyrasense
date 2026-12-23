// Small graphs for the story. Every number comes from storyData(): real terrain and weather, or the simulated
// scenario, and each card says which. One idea per graph, direct labels, and a readout on hover, touch or arrow keys.
// Pairs of colours were checked for colour blindness: orange with blue passes, orange with green does not.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { cellIndex, GRID } from '../config';
import { LANDCOVER_COLOR, LANDCOVER_LABEL, RISK_COLOR, RISK_LABEL } from './theme';
import { compass } from '../utils/geo';
import { studyPhoto } from '../viz/photo';
import { useStudyPhoto } from '../viz/useStudyPhoto';
import type { StoryData } from './data';
import type { ScenarioOutput } from '../utils/spread';
import { Tag } from './kit';

export const INK = { fire: '#e8500f', cool: '#1f5fbf', leaf: '#14794a', warm: '#b8551c', wind: '#3d6b73', herd: '#b36a00', quiet: '#a3a3a8' };

/* ── Pieces ── */
export function useWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(440);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))));
    ro.observe(ref.current!);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** A card with one graph. It draws itself in the first time it is properly in view. */
export function Graph({ title, tone, tag, note, children, className = '' }: { title: ReactNode; tone?: 'sim' | 'real' | 'model'; tag?: string; note?: ReactNode; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { threshold: 0.35 });
    io.observe(ref.current!);
    return () => io.disconnect();
  }, []);
  return (
    <figure ref={ref} className={`graph ${className}`} data-seen={seen}>
      <figcaption><span>{title}</span>{tag && <Tag tone={tone}>{tag}</Tag>}</figcaption>
      {children}
      {note && <p className="graph-note">{note}</p>}
    </figure>
  );
}

/** Which of n evenly spaced places the pointer or the arrow keys are at. */
function useCursor(n: number, x0: number, x1: number) {
  const [at, setAt] = useState<number | null>(null);
  return {
    at,
    props: {
      tabIndex: 0,
      onPointerMove: (e: PointerEvent<SVGSVGElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        setAt(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left - x0) / (x1 - x0)) * (n - 1)))));
      },
      onPointerLeave: () => setAt(null),
      onBlur: () => setAt(null),
      onKeyDown: (e: KeyboardEvent) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        setAt((v) => (v === null ? (d > 0 ? 0 : n - 1) : Math.max(0, Math.min(n - 1, v + d))));
      },
    },
  };
}
const Tip = ({ x, y, w, children }: { x: number; y: number; w: number; children: ReactNode }) => <div className="tip" style={{ left: Math.max(76, Math.min(w - 76, x)), top: y }}>{children}</div>;

/** Horizontal bars. The value is written at the tip; `limit` draws a dashed line across them. */
export function Bars({ rows, max, limit, unit = '' }: { rows: { label: string; v: number; tone?: string; sub?: string }[]; max: number; limit?: { v: number; label: string }; unit?: string }) {
  return (
    <div className="bars" style={{ '--limit': limit ? limit.v / max : 0 } as CSSProperties}>
      {rows.map((r, i) => (
        <div key={r.label} className="bars-row">
          <span className="bars-label">{r.label}{r.sub && <small>{r.sub}</small>}</span>
          <span className="bars-track"><i style={{ width: `${(r.v / max) * 100}%`, background: r.tone ?? INK.leaf, transitionDelay: `${i * 70}ms` }} /></span>
          <b className="bars-v">{r.v.toLocaleString('en-IN')}{unit}</b>
        </div>
      ))}
      {limit && <span className="bars-limit"><em>{limit.label}</em></span>}
    </div>
  );
}

/** Parts of a whole, one bar. */
export function Share({ parts }: { parts: { v: number; c: string; l: string }[] }) {
  const total = parts.reduce((a, b) => a + b.v, 0) || 1, shown = parts.filter((p) => p.v > 0);
  const pct = (v: number) => { const x = (v / total) * 100; return x >= 1 ? `${Math.round(x)}%` : 'under 1%'; };
  return (
    <div>
      <div className="shares is-tall" aria-hidden>{shown.map((p) => <span key={p.l} style={{ flex: `${Math.max(p.v / total, 0.008)} 1 0`, background: p.c }} />)}</div>
      <div className="shares-key">{shown.map((p) => <span key={p.l}><i style={{ background: p.c }} aria-hidden /><b>{pct(p.v)}</b>{p.l}</span>)}</div>
    </div>
  );
}

/** How many squares have which value. */
export function Histogram({ values, bins = 28, lo, hi, tone = INK.leaf, say, ends }: { values: number[]; bins?: number; lo?: number; hi?: number; tone?: string; say: (a: number, b: number) => string; ends: [string, string] }) {
  const [box, W] = useWidth();
  const { h, a, b, top } = useMemo(() => {
    const a = lo ?? Math.min(...values), b = hi ?? Math.max(...values), h = new Array<number>(bins).fill(0);
    for (const v of values) h[Math.max(0, Math.min(bins - 1, Math.floor(((v - a) / (b - a || 1)) * bins)))]++;
    return { h, a, b, top: Math.max(...h) };
  }, [values, bins, lo, hi]);
  const H = 104, slot = W / bins, { at, props } = useCursor(bins, slot / 2, W - slot / 2), edge = (i: number) => a + ((b - a) * i) / bins;
  const peak = h.indexOf(top);
  return (
    <div ref={box} className="chart">
      <svg width={W} height={H + 22} role="img" aria-label={`Most squares, ${top} of ${values.length}, are ${say(edge(peak), edge(peak + 1))}.`} {...props}>
        {h.map((v, i) => {
          const y = Math.max(v ? 2 : 0, (v / top) * (H - 6));
          return <rect key={i} className="col" x={i * slot + 1} y={H - y} width={Math.max(1, slot - 2)} height={y} rx={Math.min(3, y / 2)} fill={tone} opacity={at === null || at === i ? 1 : 0.35} style={{ transitionDelay: `${i * 12}ms`, transformOrigin: `0 ${H}px` }} />;
        })}
        <line x1={0} x2={W} y1={H + 0.5} y2={H + 0.5} stroke="var(--color-line2)" />
        <text x={0} y={H + 18}>{ends[0]}</text><text x={W} y={H + 18} textAnchor="end">{ends[1]}</text>
      </svg>
      {at !== null && <Tip x={(at + 0.5) * slot} y={H - (h[at] / top) * (H - 6) - 8} w={W}><b>{h[at].toLocaleString('en-IN')}</b>squares, {say(edge(at), edge(at + 1))}</Tip>}
    </div>
  );
}

/* ── The seven graphs of the System section ── */

/** Hours are UTC in the data; people here live by India time. */
const local = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000);
const DAY = (d: Date) => `${d.getUTCDate()} March`;
const CLOCK = (d: Date) => { const h = d.getUTCHours(), m = d.getUTCMinutes(); return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };

/** 1. Three days of weather: one line for each reading, on one clock. */
export function WeatherGraph({ d, only }: { d: StoryData; only?: 'soil' }) {
  const [box, W] = useWidth();
  const w = d.weather, n = w.length, now = w.indexOf(d.now);
  const { at, props } = useCursor(n, 0, W), i = at ?? (now < 0 ? n - 1 : now), t = local(w[i].timestamp_utc);
  const rows = only === 'soil' ? [{ l: 'Soil moisture', u: ' m³/m³', c: INK.cool, v: w.map((x) => x.soil_moisture_0_7cm_m3_m3) }] : [
    { l: 'Humidity', u: '%', c: INK.cool, v: w.map((x) => x.relative_humidity_pct) },
    { l: 'Temperature', u: ' °C', c: INK.warm, v: w.map((x) => x.temperature_c) },
    { l: 'Wind', u: ' m/s', c: INK.wind, v: w.map((x) => x.wind_speed_m_s) },
  ];
  const H = 62, x = (k: number) => (k / (n - 1)) * W;
  const nights = w.flatMap((h, k) => { const l = local(h.timestamp_utc); return l.getUTCHours() === 0 ? [k - l.getUTCMinutes() / 60] : []; });
  return (
    <div ref={box} className="chart">
      <div className="graph-when">{at === null ? 'Now in the scenario' : ''} {CLOCK(t)}, {DAY(t)}</div>
      <svg width={W} height={rows.length * (H + 26) + 14} role="img" aria-label={`Three days, hour by hour. Now: ${rows.map((r) => `${r.l.toLowerCase()} ${r.v[now < 0 ? n - 1 : now]}${r.u}`).join(', ')}.`} {...props}>
        {rows.map((r, k) => {
          const lo = Math.min(...r.v), hi = Math.max(...r.v), top = k * (H + 26) + 22, y = (v: number) => top + H - 6 - ((v - lo) / (hi - lo || 1)) * (H - 14);
          const line = r.v.map((v, q) => `${q ? 'L' : 'M'}${x(q).toFixed(1)},${y(v).toFixed(1)}`).join('');
          return (
            <g key={r.l}>
              <text x={0} y={top - 8} className="strong">{r.l}</text>
              <text x={W} y={top - 8} textAnchor="end" className="strong">{r.v[i]}{r.u}</text>
              <path d={`${line}L${W},${top + H}L0,${top + H}Z`} fill={r.c} opacity={0.09} className="wash" />
              <path d={line} pathLength={1} fill="none" stroke={r.c} strokeWidth={2} strokeLinejoin="round" className="draw" />
              <circle cx={x(i)} cy={y(r.v[i])} r={4.5} fill={r.c} stroke="var(--color-s1)" strokeWidth={2} />
            </g>
          );
        })}
        <line x1={x(i)} x2={x(i)} y1={18} y2={rows.length * (H + 26) - 4} stroke="var(--color-dim)" strokeWidth={1} opacity={0.5} />
        {nights.map((k) => { const l = local(w[Math.ceil(k)].timestamp_utc); return x(k) < W - 44 && <text key={k} x={x(k)} y={rows.length * (H + 26) + 10}>{DAY(l)}</text>; })}
      </svg>
    </div>
  );
}

/** Distance from a point to a polygon, both in [row, col]; 0 inside. Kilometres. */
function outside([r, c]: [number, number], poly: [number, number][]) {
  let inside = false, best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ar, ac] = poly[i], [br, bc] = poly[j];
    if (ac > c !== bc > c && r < ((br - ar) * (c - ac)) / (bc - ac) + ar) inside = !inside;
    const dr = br - ar, dc = bc - ac, t = Math.max(0, Math.min(1, ((r - ar) * dr + (c - ac) * dc) / (dr * dr + dc * dc || 1)));
    best = Math.min(best, Math.hypot(r - ar - t * dr, c - ac - t * dc));
  }
  return inside ? 0 : (best * GRID.cellMeters) / 1000;
}

/** 2. How far the herd is from its usual ground, hour by hour. */
export function HerdGraph({ d }: { d: StoryData }) {
  const [box, W] = useWidth();
  const L = d.lead, v = useMemo(() => L.track.map((p) => outside(p, L.baseline_range)), [L]);
  const n = v.length, H = 186, base = H - 34, max = Math.max(0.5, Math.ceil(Math.max(...v) * 4) / 4), pad = 14;
  const x = (i: number) => pad + (i / (n - 1)) * (W - pad * 2), y = (k: number) => base - (k / max) * (base - 26);
  const { at, props } = useCursor(n, pad, W - pad), ago = (i: number) => (n - 1 - i === 0 ? 'now' : `${n - 1 - i} h ago`), km = (k: number) => (k < 0.05 ? 'inside' : `${k.toFixed(1)} km out`);
  return (
    <div ref={box} className="chart">
      <svg width={W} height={H} role="img" aria-label={`Six hours ago the deer were on their usual ground. Now they are ${v[n - 1].toFixed(1)} kilometres outside it.`} {...props}>
        <rect x={0} y={base - 8} width={W} height={16} rx={8} fill={INK.leaf} opacity={0.13} />
        <text x={pad} y={base + 26}>{ago(0)}</text><text x={W - pad} y={base + 26} textAnchor="end">now</text>
        <text x={W / 2} y={base + 26} textAnchor="middle">usual ground</text>
        <line x1={0} x2={W} y1={y(max)} y2={y(max)} stroke="var(--color-line)" /><text x={0} y={y(max) - 7}>{max} km</text>
        <path d={v.map((k, i) => `${i ? 'L' : 'M'}${x(i)},${y(k)}`).join('')} pathLength={1} fill="none" stroke={INK.herd} strokeWidth={2.5} strokeLinejoin="round" className="draw" />
        {v.map((k, i) => <circle key={i} className="pop" style={{ transitionDelay: `${300 + i * 90}ms`, transformOrigin: `${x(i)}px ${y(k)}px` }} cx={x(i)} cy={y(k)} r={at === i ? 7 : 5} fill={k < 0.05 ? INK.leaf : INK.herd} stroke="var(--color-s1)" strokeWidth={2} />)}
        {at === null && <text x={x(n - 1)} y={y(v[n - 1]) - 14} textAnchor="end" className="strong">{km(v[n - 1])}</text>}
      </svg>
      {at !== null && <Tip x={x(at)} y={y(v[at]) - 12} w={W}><b>{km(v[at])}</b>{ago(at)}</Tip>}
    </div>
  );
}

const STANCE = { supports: { c: INK.fire, l: 'Points to a fire' }, neutral: { c: INK.quiet, l: 'Says nothing either way' }, contradicts: { c: INK.cool, l: 'Speaks against a fire' } } as const;
/** 3. What the cameras and the other sources say, and how sure each one is. */
export function EvidenceGraph({ d }: { d: StoryData }) {
  const ev = d.lead.evidence, [on, setOn] = useState(0), kinds = (Object.keys(STANCE) as (keyof typeof STANCE)[]).filter((k) => ev.some((e) => e.stance === k));
  return (
    <div>
      <ul className="evidence">
        {ev.map((e, i) => (
          <li key={e.id}>
            <button type="button" aria-pressed={i === on} onClick={() => setOn(i)} onPointerEnter={() => setOn(i)} onFocus={() => setOn(i)}>
              <span>{e.source}</span>
              <span className="bars-track"><i style={{ width: `${e.confidence * 100}%`, background: STANCE[e.stance].c, transitionDelay: `${i * 80}ms` }} /><b style={{ left: `${e.confidence * 100}%` }}>{Math.round(e.confidence * 100)}%</b></span>
            </button>
          </li>
        ))}
      </ul>
      <p className="evidence-say" aria-live="polite">{ev[on].summary}</p>
      <div className="shares-key">{kinds.map((k) => <span key={k}><i style={{ background: STANCE[k].c }} aria-hidden />{STANCE[k].l}</span>)}</div>
    </div>
  );
}

const mix = (a: string, b: string, t: number) => { const p = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16); return [1, 3, 5].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t)) as [number, number, number]; };
const ramp = (stops: string[], t: number) => { const k = Math.max(0, Math.min(0.9999, t)) * (stops.length - 1), i = Math.floor(k); return mix(stops[i], stops[i + 1], k - i); };
const solid = (h: string) => mix(h, h, 0);

/** 4. The same square read through every map: move over the stack and all of them answer. */
export function LayersGraph({ d }: { d: StoryData }) {
  const has = useStudyPhoto();
  const [at, setAt] = useState<[number, number]>([d.top.row, d.top.col]);
  const cv = useRef<(HTMLCanvasElement | null)[]>([]);
  const { rows, cols } = GRID;
  const eL = useMemo(() => { let a = Infinity, b = -Infinity; for (const t of d.terrain) { a = Math.min(a, t.elevation_m); b = Math.max(b, t.elevation_m); } return [a, b]; }, [d]);
  const LAYERS = useMemo(() => [
    { l: 'Fire risk', of: (i: number) => (d.risks[i].risk === 'low' ? solid('#dfe5df') : solid(RISK_COLOR[d.risks[i].risk])), say: (i: number) => RISK_LABEL[d.risks[i].risk].replace(' risk', '') },
    { l: 'Slope', of: (i: number) => ramp(['#f2f0ea', '#b9b4a8', '#4d4a45'], d.terrain[i].slope_deg / 32), say: (i: number) => `${Math.round(d.terrain[i].slope_deg)}°` },
    { l: 'Height', of: (i: number) => ramp(['#2f6b4f', '#8fae6b', '#e6d9a8', '#fbf7ea'], (d.terrain[i].elevation_m - eL[0]) / (eL[1] - eL[0])), say: (i: number) => `${Math.round(d.terrain[i].elevation_m).toLocaleString('en-IN')} m` },
    { l: 'Land cover', of: (i: number) => solid(LANDCOVER_COLOR[d.terrain[i].land_cover]), say: (i: number) => LANDCOVER_LABEL[d.terrain[i].land_cover] },
    { l: 'Photo', of: null, say: () => 'Sentinel-2, 10 m' },
  ], [d, eL]);
  useEffect(() => {
    LAYERS.forEach((L, k) => {
      const c = cv.current[k], p = L.of ? null : studyPhoto();
      if (!c) return;
      c.width = p ? 384 : cols; c.height = p ? 384 : rows;
      const g = c.getContext('2d')!;
      if (p) { g.imageSmoothingQuality = 'high'; g.drawImage(p, 0, 0, 384, 384); return; }
      const im = g.createImageData(cols, rows), of = L.of ?? ((i: number) => solid(LANDCOVER_COLOR[d.terrain[i].land_cover]));
      for (let i = 0; i < rows * cols; i++) { const [r, q, b] = of(i); im.data.set([r, q, b, 255], i * 4); }
      g.putImageData(im, 0, 0);
    });
  }, [LAYERS, rows, cols, d, has]);
  const i = cellIndex(at[0], at[1]);
  const move = (e: PointerEvent<HTMLElement>) => {
    const n = e.nativeEvent, t = e.currentTarget;
    const c = Math.floor((n.offsetX / t.offsetWidth) * cols), r = Math.floor((n.offsetY / t.offsetHeight) * rows);
    if (r >= 0 && c >= 0 && r < rows && c < cols) setAt([r, c]);
  };
  const key = (e: KeyboardEvent) => {
    const s = { ArrowUp: [-2, 0], ArrowDown: [2, 0], ArrowLeft: [0, -2], ArrowRight: [0, 2] }[e.key];
    if (!s) return;
    e.preventDefault();
    setAt(([r, c]) => [Math.max(0, Math.min(rows - 1, r + s[0])), Math.max(0, Math.min(cols - 1, c + s[1]))]);
  };
  return (
    <div className="stack" style={{ '--u': (at[1] + 0.5) / cols, '--v': (at[0] + 0.5) / rows } as CSSProperties}>
      <div className="stack-3d" tabIndex={0} role="img" aria-label="Five maps of the same ground, stacked: satellite photo, land cover, height, slope and fire risk. The arrow keys move a pin through all of them." onKeyDown={key}>
        <div className="stack-tilt">
          {LAYERS.map((L, k) => (
            <div key={L.l} className="stack-layer" style={{ '--k': LAYERS.length - 1 - k } as CSSProperties} onPointerMove={move}>
              <canvas ref={(el) => { cv.current[k] = el; }} />
            </div>
          ))}
        </div>
        <span className="stack-pin" aria-hidden>{LAYERS.map((L) => <i key={L.l} />)}</span>
      </div>
      <dl className="stack-say">
        {LAYERS.map((L) => <div key={L.l}><dt>{L.l}</dt><dd>{L.say(i)}</dd></div>)}
        <div className="is-at"><dt>Square</dt><dd>{at[0]}, {at[1]}</dd></div>
      </dl>
    </div>
  );
}

/** 5. What makes the riskiest square risky, against the average one. */
export function WhyGraph({ d }: { d: StoryData }) {
  const F = { fuel: 'Fuel', slope: 'Slope', weather: 'Weather', moisture: 'Dry ground' } as const, keys = Object.keys(F) as (keyof typeof F)[];
  const { avg, top, mean } = useMemo(() => {
    const avg = { fuel: 0, slope: 0, weather: 0, moisture: 0 } as Record<keyof typeof F, number>;
    let mean = 0;
    for (const r of d.risks) { mean += r.score; for (const k of keys) avg[k] += r.score * (r.factors[k] ?? 0); }
    for (const k of keys) avg[k] /= d.risks.length;
    const top = Object.fromEntries(keys.map((k) => [k, d.top.score * (d.top.factors[k] ?? 0)])) as Record<keyof typeof F, number>;
    return { avg, top, mean: mean / d.risks.length };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d]);
  const max = Math.ceil(Math.max(...keys.map((k) => Math.max(avg[k], top[k]))) * 10) / 10, at = (v: number) => `${(v / max) * 100}%`;
  return (
    <div className="dumb">
      {keys.map((k, i) => (
        <div key={k} className="dumb-row">
          <span>{F[k]}</span>
          <span className="dumb-track">
            <i style={{ left: at(Math.min(avg[k], top[k])), width: at(Math.abs(top[k] - avg[k])), transitionDelay: `${i * 80}ms` }} />
            <b style={{ left: at(avg[k]), background: INK.quiet }} /><b style={{ left: at(top[k]), background: INK.fire }} />
          </span>
          <span className="dumb-v">{top[k] >= avg[k] ? '+' : '−'}{Math.abs(top[k] - avg[k]).toFixed(2)}</span>
        </div>
      ))}
      <div className="shares-key"><span><i style={{ background: INK.fire }} aria-hidden />Riskiest square, <b>{d.top.score.toFixed(2)}</b> in all</span><span><i style={{ background: INK.quiet }} aria-hidden />Average square, <b>{mean.toFixed(2)}</b></span></div>
    </div>
  );
}

/** 6. Minutes until each unit is there, against the half-hour target. */
export function ArrivalGraph({ d }: { d: StoryData }) {
  const rows = [...d.plan.assignments].sort((a, b) => a.eta_min - b.eta_min).map((a) => {
    const u = d.units.find((x) => x.id === a.unit_id)!, z = d.zones.find((x) => x.id === a.zone_id)!;
    return { label: u.name, sub: z.name, v: Math.round(a.eta_min), tone: a.eta_min > 30 ? INK.fire : INK.cool };
  });
  return <Bars rows={rows} max={Math.max(40, ...rows.map((r) => r.v))} limit={{ v: 30, label: '30 min target' }} unit=" min" />;
}

/** 7. The same fire under three responses. */
export function SpreadGraph({ o }: { o: ScenarioOutput }) {
  const [box, W] = useWidth();
  const n = o.baseline.areaByHour.length;
  const free = useMemo(() => Array.from({ length: n }, (_, h) => { let c = 0; for (const t of o.freeArrival) if (t <= h * 60) c++; return c; }), [o, n]);
  const S = [{ l: 'No response', v: free, c: INK.quiet }, { l: 'All units at the start point', v: o.baseline.areaByHour, c: INK.fire }, { l: 'Lines ahead of the fire', v: o.optimised.areaByHour, c: INK.cool }];
  const H = 210, base = H - 24, top = 14, right = 46, max = Math.ceil(Math.max(...S.flatMap((s) => s.v)) / 10) * 10;
  const x = (i: number) => (i / (n - 1)) * (W - right), y = (v: number) => base - (v / max) * (base - top);
  const { at, props } = useCursor(n, 0, W - right);
  // end labels keep apart when the lines end close together
  const ends = S.map((s, i) => ({ i, y: y(s.v[n - 1]) })).sort((a, b) => a.y - b.y);
  ends.forEach((e, k) => { if (k && e.y < ends[k - 1].y + 16) e.y = ends[k - 1].y + 16; });
  return (
    <div ref={box} className="chart">
      <svg width={W} height={H} role="img" aria-label={`Burnt after six hours: ${S.map((s) => `${s.l.toLowerCase()} ${s.v[n - 1]} hectares`).join(', ')}.`} {...props}>
        {[0, max / 2, max].map((v) => <g key={v}><line x1={0} x2={W - right} y1={y(v)} y2={y(v)} stroke="var(--color-line)" />{v > 0 && <text x={0} y={y(v) - 6}>{v} ha</text>}</g>)}
        {S.map((s) => <path key={s.l} d={s.v.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')} pathLength={1} fill="none" stroke={s.c} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" className="draw" />)}
        {at !== null && <line x1={x(at)} x2={x(at)} y1={top} y2={base} stroke="var(--color-dim)" opacity={0.5} />}
        {S.map((s) => <circle key={s.l} cx={x(at ?? n - 1)} cy={y(s.v[at ?? n - 1])} r={4.5} fill={s.c} stroke="var(--color-s1)" strokeWidth={2} />)}
        {ends.map((e) => <text key={e.i} x={W} y={e.y + 5} textAnchor="end" className="strong">{S[e.i].v[n - 1]} ha</text>)}
        <text x={0} y={H - 5}>Fire starts</text><text x={W - right} y={H - 5} textAnchor="end">6 h</text>
      </svg>
      {at !== null && at > 0 && <Tip x={x(at)} y={y(Math.max(...S.map((s) => s.v[at]))) - 12} w={W}><b>{S.map((s) => s.v[at]).join(' / ')} ha</b>after {at} h</Tip>}
      <div className="shares-key">{S.map((s) => <span key={s.l}><i style={{ background: s.c }} aria-hidden />{s.l}</span>)}</div>
    </div>
  );
}

/* ── Smaller ones, beside the chapter maps ── */

/** Hours by wind direction: eight petals, longer for more hours, darker for stronger wind. */
export function WindRose({ d }: { d: StoryData }) {
  const N = 8, p = Array.from({ length: N }, () => ({ h: 0, s: 0 }));
  d.weather.forEach((w) => { const k = Math.round(w.wind_from_deg / 45) % N; p[k].h++; p[k].s += w.wind_speed_m_s; });
  const max = Math.max(...p.map((q) => q.h)), R = 74, C = 96, best = p.findIndex((q) => q.h === max);
  const [on, setOn] = useState(best), q = p[on];
  const petal = (k: number, r: number) => { const a = (k * 45 - 17) * Math.PI / 180, b = (k * 45 + 17) * Math.PI / 180; return `M${C},${C}L${C + Math.sin(a) * r},${C - Math.cos(a) * r}A${r},${r} 0 0 1 ${C + Math.sin(b) * r},${C - Math.cos(b) * r}Z`; };
  return (
    <div className="rose">
      <svg viewBox="0 0 192 192" width={192} height={192} role="img" aria-label={`Wind over three days. Most often from the ${compass(best * 45)}: ${max} of ${d.weather.length} hours.`}>
        {[0.5, 1].map((f) => <circle key={f} cx={C} cy={C} r={R * f} fill="none" stroke="var(--color-line)" />)}
        {p.map((q, k) => <path key={k} className="petal" d={petal(k, Math.max(5, (q.h / max) * R))} fill={INK.wind} opacity={k === on ? 1 : 0.42} onPointerEnter={() => setOn(k)} style={{ transitionDelay: `${k * 50}ms`, transformOrigin: `${C}px ${C}px` }} />)}
        {['N', 'E', 'S', 'W'].map((l, k) => <text key={l} x={C + [0, 1, 0, -1][k] * (R + 14)} y={C - [1, 0, -1, 0][k] * (R + 14) + 4} textAnchor="middle">{l}</text>)}
      </svg>
      <p><b>{q.h} of {d.weather.length} hours</b>from the {compass(on * 45)}{q.h ? `, ${(q.s / q.h).toFixed(1)} m/s on average` : ''}</p>
    </div>
  );
}

/** One number that says it all. */
export const Fact = ({ n, children }: { n: ReactNode; children: ReactNode }) => <p className="fact"><b>{n}</b><span>{children}</span></p>;

/** One dot per thing, grouped and named. */
export function Dots({ groups }: { groups: { l: string; n: number; c: string; hollow?: boolean }[] }) {
  let k = 0;
  return (
    <div className="dots">
      <div aria-hidden>{groups.flatMap((g) => Array.from({ length: g.n }, (_, i) => <i key={g.l + i} style={{ '--c': g.c, transitionDelay: `${k++ * 40}ms` } as CSSProperties} data-hollow={g.hollow} />))}</div>
      <ul>{groups.filter((g) => g.n).map((g) => <li key={g.l}><i style={{ '--c': g.c } as CSSProperties} data-hollow={g.hollow} /><b>{g.n}</b>{g.l}</li>)}</ul>
    </div>
  );
}

/** The event log of the case, up to entry `upTo`. */
export function CaseLog({ d, upTo }: { d: StoryData; upTo: number }) {
  return (
    <ol className="caselog">
      {d.lead.log.map((s, i) => (
        <li key={s.step} data-state={i < upTo ? 'done' : i === upTo ? 'now' : 'next'}>
          <time>{s.at_utc ? CLOCK(local(s.at_utc)) : 'waiting'}</time><span>{s.label}</span>
        </li>
      ))}
    </ol>
  );
}
