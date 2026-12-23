import { useRef } from 'react';
import { storyData } from '../data';
import { Eyebrow, ScrollWords, useReveal } from '../kit';
import { HOURS } from '../../config';

function Spark({ values, color, h = 34 }: { values: number[]; color: string; h?: number }) {
  const w = 132;
  const min = Math.min(...values), max = Math.max(...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 3 - ((v - min) / (max - min || 1)) * (h - 6)}`).join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.4" strokeLinejoin="round" />
      <circle cx={w} cy={pts.split(' ').at(-1)!.split(',')[1]} r="2.4" fill={color} />
    </svg>
  );
}

function Shares({ parts }: { parts: { v: number; c: string; l: string }[] }) {
  const total = parts.reduce((a, b) => a + b.v, 0);
  return (
    <div className="w-[132px]" aria-hidden>
      <div className="flex h-[7px] rounded-full overflow-hidden gap-px">
        {parts.map((p) => <span key={p.l} style={{ width: `${(p.v / total) * 100}%`, background: p.c }} />)}
      </div>
      <div className="flex justify-between mt-1.5 hud !text-[9.5px] text-dim">{parts.map((p) => <span key={p.l}>{p.l}</span>)}</div>
    </div>
  );
}

export function Problem() {
  const root = useRef<HTMLElement>(null);
  useReveal(root);
  const d = storyData();
  const w = d.weather;
  const lc = (k: string) => d.terrain.filter((c) => c.land_cover === k).length;
  const moist = { dry: 0, damp: 0, wet: 0 };
  d.terrain.forEach((c) => { if (c.land_cover !== 'water') moist[c.soil_moisture < 0.12 ? 'dry' : c.soil_moisture < 0.2 ? 'damp' : 'wet']++; });
  const profile = Array.from({ length: 64 }, (_, c) => d.terrain[32 * 64 + c].elevation_m);

  const rows = [
    { name: 'Wildlife behaviour', tells: 'Animals leave ground that smells of smoke or feels too hot, sometimes before anyone else notices.', limit: 'Animals also move because of predators, people, weather and the seasons. It is a hint, never proof.', color: '#e4a84a',
      viz: <svg width="132" height="34" aria-hidden><path d="M4 26 C 30 26, 34 8, 58 12 S 86 30, 104 18 S 122 4, 128 6" fill="none" stroke="#e4a84a" strokeWidth="1.4" strokeDasharray="2 3" /><circle cx="128" cy="6" r="2.6" fill="#e4a84a" /></svg> },
    { name: 'Temperature', tells: 'Hot afternoons dry out the fine fuels that catch first.', limit: 'One hourly value for the whole area (ERA5 reanalysis), not one per slope.', color: '#e27840',
      viz: <Spark values={w.map((x) => x.temperature_c)} color="#e27840" /> },
    { name: 'Humidity', tells: 'Dry air lets fuels ignite more easily and burn faster.', limit: 'Same limit: the whole area shares one humidity value.', color: '#a9bfd8',
      viz: <Spark values={w.map((x) => x.relative_humidity_pct)} color="#a9bfd8" /> },
    { name: 'Wind', tells: 'Pushes the fire front forward and carries embers downwind.', limit: 'Wind at 10 m from reanalysis. Ridges and valleys channel the real wind locally.', color: '#ece8df',
      viz: <Spark values={w.map((x) => x.wind_speed_m_s)} color="#ece8df" /> },
    { name: 'Vegetation', tells: 'Grassland catches and runs fast. Shola forest burns slower, but for longer.', limit: 'Share of each land-cover class per 100 m cell, not a measured fuel load.', color: '#6a8a62',
      viz: <Shares parts={[{ v: lc('tree'), c: '#2e4a33', l: 'tree' }, { v: lc('shrub'), c: '#5d7247', l: 'shrub' }, { v: lc('grass'), c: '#a49d63', l: 'grass' }]} /> },
    { name: 'Moisture', tells: 'When the ground is dry, more of the fuel is ready to burn.', limit: 'Modelled soil moisture (0–7 cm), not measured fuel moisture.', color: '#5b93d8',
      viz: <Shares parts={[{ v: moist.dry, c: '#a3875a', l: 'dry' }, { v: moist.damp, c: '#5a7377', l: 'damp' }, { v: moist.wet, c: '#5b93d8', l: 'wet' }]} /> },
    { name: 'Terrain', tells: 'Fire climbs a slope faster than it comes down, and sun-facing slopes dry out first.', limit: 'A 30 m elevation model averaged to 100 m cells.', color: '#a4a297',
      viz: <Spark values={profile} color="#a4a297" /> },
    { name: 'Satellite', tells: 'Thermal detections from orbit confirm that a fire is already burning.', limit: 'Arrives after ignition, covers about 1 km per pixel, passes over only a few times a day, and cloud hides it.', color: '#62c6d3',
      viz: <svg width="132" height="34" aria-hidden>{[18, 62, 104].map((x, i) => <g key={x}><rect x={x - 11} y={6} width={22} height={22} fill="none" stroke="#62c6d3" strokeDasharray="2 2" opacity={0.8 - i * 0.2} /><circle cx={x} cy={17} r="2.2" fill="#62c6d3" opacity={0.9 - i * 0.25} /></g>)}</svg> },
  ];

  return (
    <section ref={root} id="problem" className="relative py-28 md:py-44" aria-labelledby="problem-t">
      <div className="wrap grid lg:grid-cols-12 gap-x-16 gap-y-16">
        <div className="lg:col-span-5">
          <div className="lg:sticky lg:top-[18vh]">
            <Eyebrow n="01">The problem</Eyebrow>
            <ScrollWords as="h2" text="The forest speaks before the fire." className="display h-section mt-6" />
            <p className="lede mt-8" data-reveal>
              Satellites see a fire once it is already burning. Patrols see what is near the road. The early signs in between are spread across sources that nobody reads together: <strong>dry air, shifting wind, animals leaving their usual ground</strong>.
            </p>
            <p className="lede mt-5" data-reveal><strong>PYRASENSE reads them together</strong>, and shows clearly what each signal can and cannot tell you.</p>
          </div>
        </div>
        <ol className="lg:col-span-7 border-t border-line">
          {rows.map((r, i) => (
            <li key={r.name} className="group grid grid-cols-[34px_1fr] md:grid-cols-[44px_1fr_150px] gap-x-4 py-7 md:py-8 border-b border-line" data-reveal data-delay={(i % 3) * 0.05}>
              <span className="num pt-3">{String(i + 1).padStart(2, '0')}</span>
              <div>
                <h3 className="display text-[34px] md:text-[44px] text-ink/90 group-hover:text-ink transition-colors">
                  <span className="inline-block w-2 h-2 rounded-full mr-3 align-middle -translate-y-1" style={{ background: r.color }} />{r.name}
                </h3>
                <p className="text-[15.5px] text-mute mt-2 max-w-[480px] leading-[1.55]">{r.tells}</p>
                <p className="text-[12.5px] text-dim mt-2 max-w-[480px] leading-[1.5]"><span className="eyebrow !text-[10px] mr-2">Limit</span>{r.limit}</p>
              </div>
              <div className="hidden md:flex items-start justify-end pt-4">{r.viz}</div>
            </li>
          ))}
          <li className="pt-5 hud text-dim">Sparklines: {HOURS} h of simulated demo weather in the same format as the real data pack.</li>
        </ol>
      </div>
    </section>
  );
}
