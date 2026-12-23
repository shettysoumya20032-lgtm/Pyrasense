import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { storyData } from '../data';
import { Stage, Tag, useReveal, type StageApi } from '../kit';
import { FIRE07 as F, HUMIDITY07, PHOTO_STEP } from '../evidence';
import { HOURS } from '../../config';
import { sourceInfo } from '../../services/source';

const IMG = `${import.meta.env.BASE_URL}earth/`;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current!);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** 00:30 + i hours, as people say it. */
const clock = (i: number) => { const h = i % 24; return `${h % 12 === 0 ? 12 : h % 12}:30 ${h < 12 ? 'am' : 'pm'}`; };

/** Humidity through the day of the fire. One line, the moment of the photo marked on it, a readout on hover or focus. */
function HumidityDay() {
  const [box, W] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const V = HUMIDITY07, H = W < 560 ? 280 : 380, top = 46, base = H - 28, right = 44;
  const x = (i: number) => (i / (V.length - 1)) * (W - right), y = (v: number) => base - (v / 100) * (base - top);
  // smooth line through the hourly values (Catmull-Rom as Béziers)
  const path = V.map((v, i) => {
    if (!i) return `M${x(0)},${y(v)}`;
    const a = V[Math.max(0, i - 2)], b = V[i - 1], d = V[Math.min(V.length - 1, i + 1)], s = (x(1) - x(0)) / 3;
    return `C${x(i - 1) + s},${y(b + (v - a) / 6)} ${x(i) - s},${y(v - (d - b) / 6)} ${x(i)},${y(v)}`;
  }).join(' ');
  const i0 = Math.floor(PHOTO_STEP), pv = V[i0] + (V[i0 + 1] - V[i0]) * (PHOTO_STEP - i0), px = x(PHOTO_STEP);
  const move = (e: PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    setAt(Math.max(0, Math.min(V.length - 1, Math.round(((e.clientX - r.left) / (W - right)) * (V.length - 1)))));
  };
  return (
    <div ref={box} className="chart">
      <svg width={W} height={H} role="img" tabIndex={0} aria-label={`Humidity over the study area on ${F.dateLabel}: ${V[6]} percent at 6:30 am, ${V[10]} percent at 10:30 am, ${Math.min(...V)} percent by 2:30 pm. The photo of the fire was taken at ${F.timeLabel}.`}
        onPointerMove={move} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (d) { e.preventDefault(); setAt((v) => Math.max(0, Math.min(V.length - 1, (v ?? i0) + d))); }
        }}>
        {[0, 50, 100].map((v) => (
          <g key={v}>
            <line x1={0} x2={W - right} y1={y(v)} y2={y(v)} stroke="var(--color-line)" />
            <text x={W} y={y(v) + 4} textAnchor="end">{v}%</text>
          </g>
        ))}
        {[['12:30 am', 0], ['6:30 am', 6], ['12:30 pm', 12], ['6:30 pm', 18]].map(([l, i]) => <text key={l} x={x(i as number)} y={H - 6} textAnchor={i === 0 ? 'start' : 'middle'}>{W < 420 && i !== 0 && i !== 12 ? '' : l}</text>)}
        <path d={path} fill="none" stroke="var(--stroke, #1f5fbf)" strokeWidth={2.5} strokeLinecap="round" />
        <line x1={px} x2={px} y1={top - 14} y2={y(pv) - 9} stroke="var(--color-ink)" strokeWidth={1} />
        <text className="strong" x={px} y={top - 24} textAnchor="middle">{W < 420 ? 'Photo' : 'Photo of the fire'}, {F.timeLabel}</text>
        <circle cx={px} cy={y(pv)} r={6.5} fill="#ff6b1a" stroke="var(--color-s1)" strokeWidth={3} />
        {at !== null && (
          <g>
            <line x1={x(at)} x2={x(at)} y1={top} y2={base} stroke="var(--color-dim)" strokeWidth={1} />
            <circle cx={x(at)} cy={y(V[at])} r={5} fill="var(--stroke, #1f5fbf)" stroke="var(--color-s1)" strokeWidth={2} />
          </g>
        )}
      </svg>
      {at !== null && <div className="tip" style={{ left: Math.max(64, Math.min(W - 64, x(at))), top: y(V[at]) - 14 }}><b>{V[at]}%</b>{clock(at)}</div>}
    </div>
  );
}

/** West to east across the middle of the area: the real shape of the ground. */
function Profile({ values }: { values: number[] }) {
  const [box, W] = useWidth();
  const lo = Math.min(...values), hi = Math.max(...values), H = 74;
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * W).toFixed(1)},${(H - 6 - ((v - lo) / (hi - lo || 1)) * (H - 16)).toFixed(1)}`);
  return (
    <div ref={box} className="chart">
      <svg width={W} height={H} aria-hidden>
        <path d={`M0,${H} L${pts.join(' L')} L${W},${H} Z`} fill="var(--color-ink)" fillOpacity={0.08} />
        <polyline points={pts.join(' ')} fill="none" stroke="var(--color-ink)" strokeWidth={2} strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function Shares({ parts }: { parts: { v: number; c: string; l: string }[] }) {
  const total = parts.reduce((a, b) => a + b.v, 0) || 1;
  const pct = (v: number) => Math.round((v / total) * 100);
  const shown = parts.filter((p) => pct(p.v) > 0);
  return (
    <div>
      <div className="shares" aria-hidden>{shown.map((p) => <span key={p.l} style={{ width: `${(p.v / total) * 100}%`, background: p.c }} />)}</div>
      <div className="shares-key">{shown.map((p) => <span key={p.l}><i style={{ background: p.c }} aria-hidden /><b>{pct(p.v)}%</b>{p.l}</span>)}</div>
    </div>
  );
}

/** Soil moisture on its own scale: the three classes the risk model uses, and where the ground is now. */
function Moisture({ values }: { values: number[] }) {
  const TOP = 0.4, mean = values.reduce((a, b) => a + b, 0) / (values.length || 1);
  const lo = Math.min(...values), hi = Math.max(...values), at = (v: number) => `${Math.min(100, (v / TOP) * 100)}%`;
  return (
    <div>
      <div className="relative pt-7">
        <span className="absolute top-0 -translate-x-1/2 text-[14px] font-semibold tnum whitespace-nowrap" style={{ left: at(mean) }}>{hi - lo < 0.01 ? mean.toFixed(2) : `${lo.toFixed(2)}–${hi.toFixed(2)}`} m³/m³</span>
        <div className="shares" aria-hidden><span style={{ width: at(0.12), background: '#bcd3ee' }} /><span style={{ width: at(0.08), background: '#6ea3de' }} /><span style={{ flex: 1, background: '#2a5fa8' }} /></div>
        <i className="absolute bottom-[-4px] h-[22px] w-[3px] -ml-[1.5px] rounded-full bg-ink" style={{ left: at(mean), boxShadow: '0 0 0 2px var(--color-s1)' }} aria-hidden />
      </div>
      <div className="relative h-5 mt-3 text-[14px] text-mute"><span className="absolute left-0">dry</span><span className="absolute" style={{ left: at(0.12) }}>damp</span><span className="absolute" style={{ left: at(0.21) }}>wet</span></div>
    </div>
  );
}

const Limit = ({ children }: { children: ReactNode }) => <p className="limit"><b>Can’t tell you:</b> {children}</p>;

export function Signs() {
  const root = useRef<HTMLElement>(null);
  const herd = useRef<StageApi | null>(null);
  useReveal(root);
  const d = storyData();
  const real = sourceInfo().terrainReal;
  const lc = (k: string) => d.terrain.filter((c) => c.land_cover === k).length;
  const midRow = Math.floor((Math.max(...d.terrain.map((c) => c.row)) + 1) / 2);
  const profile = d.terrain.filter((c) => c.row === midRow).sort((a, b) => a.col - b.col).map((c) => c.elevation_m);
  const at = d.lead.location;

  return (
    <section ref={root} id="problem" data-hue="sky" className="day py-24 md:py-36" data-tone="day" aria-labelledby="problem-t">
      <div className="wrap">
        <div className="max-w-[900px]">
          <h2 id="problem-t" data-reveal className="display h-section say">The signs come before the fire.</h2>
          <p data-reveal="0.08" className="lede mt-7 max-w-[36em]">
            Satellites see a fire once it is burning. Before that there is <strong>dry air, shifting wind and animals leaving their usual ground</strong>. PYRASENSE reads them together, and says plainly what each one can’t tell you.
          </p>
        </div>

        <div className="cards mt-14 md:mt-20">
          <article className="card wide" data-c="sky">
            <h3>On the morning of the fire, humidity fell from {HUMIDITY07[6]}% to {HUMIDITY07[10]}%.</h3>
            <div className="art"><HumidityDay /></div>
            <Limit>which slope is driest. The weather record (ERA5) has one value for the whole area.</Limit>
          </article>

          <article className="card" data-c="teal">
            <h3>The smoke follows the {F.windFrom} wind.</h3>
            <div className="art">
              <div className="shot aspect-square">
                <img src={`${IMG}fire-close.webp`} alt="Hillside from above, 1.6 km across: smoke trails to the south-west from the burning patch" loading="lazy" decoding="async" />
                <svg viewBox="0 0 100 100" aria-hidden>
                  <defs><marker id="wind-head" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M1 1L9 5L1 9" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></marker></defs>
                  <line x1="88" y1="9" x2="64" y2="29" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" markerEnd="url(#wind-head)" />
                </svg>
                <span className="cap">Wind {F.windMs} m/s</span>
              </div>
            </div>
            <Limit>how ridges and valleys bend it close to the ground.</Limit>
          </article>

          <article className="card" data-c="violet">
            <h3>Fire satellites see the ground in squares 1 km wide.</h3>
            <div className="art">
              <div className="shot aspect-square">
                <img src={`${IMG}fire-grid.webp`} alt="Three kilometres of hillside with a one kilometre grid drawn over it; the smoking patch fills a small part of one square" loading="lazy" decoding="async" />
                {/* 2.88 km across: grid lines every 1 km, placed so the burn sits inside one square */}
                <svg viewBox="0 0 288 288" aria-hidden>
                  <path d="M88 0V288M188 0V288M0 82H288M0 182H288" stroke="rgba(255,255,255,.62)" strokeWidth="1" fill="none" />
                  <rect x="88" y="82" width="100" height="100" fill="rgba(255,255,255,.12)" stroke="#fff" strokeWidth="2" />
                </svg>
                <span className="cap">The burn fills about 7% of its square</span>
              </div>
            </div>
            <Limit>anything before ignition. They pass a few times a day, and cloud hides the ground.</Limit>
          </article>

          <article className="card wide" data-c="green">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h3 className="max-w-[17em]">A herd that leaves its usual ground in a hurry is worth a closer look.</h3>
              <Tag>Simulated herd</Tag>
            </div>
            <div className="art">
              <div className="shot night aspect-[16/10] md:aspect-[2/1]">
                <Stage api={herd} label="The study area from above with a simulated deer track leading out of the herd’s usual range"
                  initial={{ sat: 1, shade: 1, ranges: 1, tracks: 1, anomaly: 1, heat: 0, labels: 0.9, cam: { x: at.col - 2, y: at.row + 1, z: 1.9 } }} />
              </div>
            </div>
            <Limit>why they moved. Predators, people, weather and the seasons move animals too, so it is a hint, never proof.</Limit>
          </article>

          <article className="card full" data-c="gold">
            <h3 className="max-w-[24em]">What can burn, how dry it is and how steep it is, for every 100 m.</h3>
            <div className="grid md:grid-cols-3 gap-x-12 gap-y-12 mt-10">
              <div className="flex flex-col"><Shares parts={[{ v: lc('tree'), c: '#1f6b45', l: 'tree' }, { v: lc('shrub'), c: '#5fa777', l: 'shrub' }, { v: lc('grass'), c: '#c2621d', l: 'grass' }]} />
                <p className="text-[16px] leading-[1.5] text-mute mt-5">Grass catches and runs fast. Forest burns slower, but for longer.</p>
                <Limit>a measured fuel load. These are land-cover classes from ESA WorldCover.</Limit></div>
              <div className="flex flex-col"><Moisture values={d.terrain.filter((c) => c.land_cover !== 'water').map((c) => c.soil_moisture)} />
                <p className="text-[16px] leading-[1.5] text-mute mt-5">When the ground dries out, more of the fuel is ready to burn.</p>
                <Limit>how dry the leaves are. This is modelled soil moisture, 0 to 7 cm deep.</Limit></div>
              <div className="flex flex-col"><Profile values={profile.length > 1 ? profile : [0, 1]} />
                <p className="text-[16px] leading-[1.5] text-mute mt-4">Fire climbs faster than it comes down. West to east across the middle: {Math.round(Math.min(...profile))} to {Math.round(Math.max(...profile))} m.</p>
                <Limit>small gullies. The elevation model is averaged to 100 m.</Limit></div>
            </div>
          </article>
        </div>
        <p className="fine mt-6">Land cover, soil moisture and height are counted over every cell of the study area{real ? '' : ' (generated demo terrain)'}, for the {HOURS} hours of the demo scenario.</p>
      </div>
    </section>
  );
}
