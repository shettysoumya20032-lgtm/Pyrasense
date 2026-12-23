import { useId, useRef, type ReactNode } from 'react';
import { CloudSun, Droplets, Flame, Mountain, PawPrint, Satellite, Thermometer, Trees, Wind } from 'lucide-react';
import { storyData } from '../data';
import { reducedMotion, spotlight, useReveal } from '../kit';
import { HOURS } from '../../config';
import { sourceInfo } from '../../services/source';
import { compass } from '../../utils/geo';

/** Area chart of an hourly series, full card width. */
function Area({ values, color, h = 84 }: { values: number[]; color: string; h?: number }) {
  const id = useId();
  const w = 300;
  const min = Math.min(...values), max = Math.max(...values);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 5 - ((v - min) / (max - min || 1)) * (h - 14)).toFixed(1)}`);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="w-full block" style={{ height: h }} aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity=".42" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`M0,${h} L${pts.join(' L')} L${w},${h} Z`} fill={`url(#${id})`} />
      <polyline points={pts.join(' ')} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

function Shares({ parts }: { parts: { v: number; c: string; l: string }[] }) {
  const total = parts.reduce((a, b) => a + b.v, 0) || 1;
  return (
    <div aria-hidden>
      <div className="flex h-3 rounded-full overflow-hidden gap-[2px]">
        {parts.map((p) => <span key={p.l} style={{ width: `${(p.v / total) * 100}%`, background: p.c }} />)}
      </div>
      <div className="flex justify-between mt-2.5 text-[12px] text-dim tnum">
        {parts.map((p) => <span key={p.l}><span className="text-mute font-medium">{Math.round((p.v / total) * 100)}%</span> {p.l}</span>)}
      </div>
    </div>
  );
}

/** Illustration: animals leaving their usual range, away from a fire. Not data; the card says so. */
function FleeingAnimals() {
  const calm = reducedMotion();
  const trails = [
    'M104,184 C150,160 190,128 246,116 S332,84 372,58',
    'M110,206 C164,206 214,190 262,176 S334,156 380,146',
    'M92,166 C116,124 152,98 202,84 S282,52 330,36',
  ];
  return (
    <svg viewBox="0 0 400 250" className="w-full h-full" role="img" aria-label="Illustration: animal tracks leading away from a fire">
      <defs>
        <radialGradient id="fa-fire" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#ffe2b8" />
          <stop offset=".25" stopColor="#ff8a3d" />
          <stop offset=".6" stopColor="#ff3d2e" stopOpacity=".45" />
          <stop offset="1" stopColor="#ff3d2e" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="fa-trail" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#ffb020" stopOpacity=".1" />
          <stop offset="1" stopColor="#ffb020" stopOpacity=".85" />
        </linearGradient>
      </defs>
      {/* contour-like ground */}
      {[0, 1, 2, 3, 4].map((i) => (
        <ellipse key={i} cx={240} cy={150} rx={70 + i * 42} ry={40 + i * 26} fill="none" stroke="rgba(255,255,255,.055)" transform="rotate(-12 240 150)" />
      ))}
      {/* the herd's usual range */}
      <ellipse cx={112} cy={186} rx={58} ry={34} fill="rgba(255,176,32,.05)" stroke="rgba(255,176,32,.55)" strokeDasharray="4 5" />
      <circle cx={84} cy={200} r={70} fill="url(#fa-fire)" className="breathe" />
      {trails.map((d, i) => (
        <g key={i}>
          <path d={d} fill="none" stroke="url(#fa-trail)" strokeWidth="1.6" strokeDasharray="2 5" strokeLinecap="round" />
          {(calm ? [0.95] : [0, 0.5]).map((k) => (
            <g key={k}>
              {calm ? (
                <circle r="4" fill="#ffd29a" cx={0} cy={0} transform={`translate(${d.split(' ').at(-1)!.split(',').join(' ')})`} />
              ) : (
                <>
                  <circle r="9" fill="rgba(255,176,32,.22)">
                    <animateMotion dur={`${5.2 + i * 0.7}s`} begin={`${k * (5.2 + i * 0.7)}s`} repeatCount="indefinite" path={d} />
                    <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;.15;.8;1" dur={`${5.2 + i * 0.7}s`} begin={`${k * (5.2 + i * 0.7)}s`} repeatCount="indefinite" />
                  </circle>
                  <circle r="3.6" fill="#ffe2b8">
                    <animateMotion dur={`${5.2 + i * 0.7}s`} begin={`${k * (5.2 + i * 0.7)}s`} repeatCount="indefinite" path={d} />
                    <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;.15;.8;1" dur={`${5.2 + i * 0.7}s`} begin={`${k * (5.2 + i * 0.7)}s`} repeatCount="indefinite" />
                  </circle>
                </>
              )}
            </g>
          ))}
        </g>
      ))}
      <text x={112} y={238} textAnchor="middle" fill="rgba(255,210,154,.8)" fontSize="11" fontFamily="Inter Variable, Inter, sans-serif">usual range</text>
    </svg>
  );
}

function Card({ icon: Icon, name, tells, limit, color, className = '', children }: {
  icon: typeof Flame; name: string; tells: string; limit: string; color: string; className?: string; children: ReactNode;
}) {
  return (
    <article className={`glass glass-spot bento-card ${className}`} onPointerMove={spotlight}>
      <div className="flex items-start justify-between gap-4">
        <h3 className="font-display text-[24px] md:text-[26px] leading-[1.1] tracking-[-0.025em] font-bold text-ink">{name}</h3>
        <span className="kpi-ico" style={{ ['--kc' as string]: color }}><Icon size={16} aria-hidden /></span>
      </div>
      <p className="text-[15px] leading-[1.55] text-mute mt-2.5 max-w-[34em]">{tells}</p>
      <div className="mt-auto pt-5">{children}</div>
      <p className="text-[13px] leading-[1.5] text-dim mt-4"><span className="text-mute font-medium">Can’t tell you:</span> {limit}</p>
    </article>
  );
}

export function Problem() {
  const root = useRef<HTMLElement>(null);
  useReveal(root);
  const d = storyData();
  const real = sourceInfo().terrainReal;
  const w = d.weather;
  const lc = (k: string) => d.terrain.filter((c) => c.land_cover === k).length;
  const moist = { dry: 0, damp: 0, wet: 0 };
  d.terrain.forEach((c) => { if (c.land_cover !== 'water') moist[c.soil_moisture < 0.12 ? 'dry' : c.soil_moisture < 0.2 ? 'damp' : 'wet']++; });
  const cols = Math.max(...d.terrain.map((c) => c.col)) + 1;
  const midRow = Math.floor((Math.max(...d.terrain.map((c) => c.row)) + 1) / 2);
  const profile = d.terrain.filter((c) => c.row === midRow).sort((a, b) => a.col - b.col).map((c) => c.elevation_m);
  const range = (xs: number[], dp = 0) => `${Math.min(...xs).toFixed(dp)}–${Math.max(...xs).toFixed(dp)}`;
  const weatherSrc = real ? 'ERA5 reanalysis' : 'generated demo weather';

  return (
    <section ref={root} id="problem" className="relative py-24 md:py-36 overflow-x-clip" aria-labelledby="problem-t">
      <div className="ember-glow" style={{ width: 760, height: 520, left: '-14%', top: '6%' }} aria-hidden />
      <div className="ember-glow" style={{ width: 620, height: 460, right: '-12%', bottom: '4%', opacity: 0.3 }} aria-hidden />
      <div className="wrap relative">
        <div className="grid lg:grid-cols-12 gap-x-12 gap-y-8 items-end">
          <h2 id="problem-t" data-reveal className="display h-section lg:col-span-8">The forest speaks before the fire.</h2>
          <div className="lg:col-span-4" data-reveal="0.1">
            <p className="lede">
              Satellites see a fire once it is already burning. The early signs in between are spread across sources nobody reads together: <strong>dry air, shifting wind, animals leaving their usual ground</strong>.
            </p>
            <p className="lede mt-4">PYRASENSE reads them together, and says plainly what each one cannot tell you.</p>
          </div>
        </div>

        <div className="bento mt-14 md:mt-20" data-reveal="0.05">
          <Card icon={PawPrint} color="#ffb020" className="bento-wide bento-tall" name="Wildlife behaviour"
            tells="Animals leave ground that smells of smoke or feels too hot, sometimes before anyone else notices. PYRASENSE compares each herd's movement with its usual range."
            limit="Animals also move because of predators, people, weather and the seasons. It is a hint, never proof.">
            <div className="relative rounded-[16px] overflow-hidden bg-black/40 border border-white/[.06] aspect-[16/10]">
              <FleeingAnimals />
              <span className="chip text-amber absolute left-3 top-3 !bg-black/50"><span className="dot" />Illustration</span>
            </div>
          </Card>
          <Card icon={Thermometer} color="#ff6b1a" name="Temperature"
            tells="Hot afternoons dry out the fine fuels that catch first."
            limit="One hourly value for the whole area, not one per slope.">
            <Area values={w.map((x) => x.temperature_c)} color="#ff6b1a" />
            <div className="text-[12px] text-dim mt-2 tnum">{range(w.map((x) => x.temperature_c))} °C over {HOURS} h, {weatherSrc}</div>
          </Card>
          <Card icon={CloudSun} color="#ffb020" name="Humidity"
            tells="Dry air lets fuels ignite more easily and burn faster."
            limit="The whole area shares one humidity value.">
            <Area values={w.map((x) => x.relative_humidity_pct)} color="#ffb020" />
            <div className="text-[12px] text-dim mt-2 tnum">{range(w.map((x) => x.relative_humidity_pct))}% over {HOURS} h, {weatherSrc}</div>
          </Card>
          <Card icon={Wind} color="#ffd29a" name="Wind"
            tells="Pushes the fire front forward and carries embers downwind."
            limit="Wind at 10 m. Ridges and valleys channel the real wind locally.">
            <Area values={w.map((x) => x.wind_speed_m_s)} color="#ffd29a" />
            <div className="text-[12px] text-dim mt-2 tnum">{range(w.map((x) => x.wind_speed_m_s), 1)} m/s, now from {compass(d.now.wind_from_deg)}</div>
          </Card>
          <Card icon={Trees} color="#4ade80" name="Vegetation"
            tells="Grassland catches and runs fast. Shola forest burns slower, but for longer."
            limit="Share of each land-cover class per 100 m cell, not a measured fuel load.">
            <Shares parts={[{ v: lc('tree'), c: '#2f855a', l: 'tree' }, { v: lc('shrub'), c: '#7a9a3f', l: 'shrub' }, { v: lc('grass'), c: '#c9b15c', l: 'grass' }]} />
          </Card>
          <Card icon={Droplets} color="#60a5fa" name="Moisture"
            tells="When the ground is dry, more of the fuel is ready to burn."
            limit="Modelled soil moisture (0–7 cm), not measured fuel moisture.">
            <Shares parts={[{ v: moist.dry, c: '#ff8a3d', l: 'dry' }, { v: moist.damp, c: '#8c8279', l: 'damp' }, { v: moist.wet, c: '#60a5fa', l: 'wet' }]} />
          </Card>
          <Card icon={Mountain} color="#e7e5e4" className="bento-wide" name="Terrain"
            tells="Fire climbs a slope faster than it comes down, and sun-facing slopes dry out first."
            limit="A 30 m elevation model averaged to 100 m cells.">
            <Area values={profile.length > 1 ? profile : [0, 1]} color="#e7e5e4" h={92} />
            <div className="text-[12px] text-dim mt-2 tnum">West to east across the middle of the area, {profile.length > 1 ? range(profile) : '—'} m, {cols} cells</div>
          </Card>
          <Card icon={Satellite} color="#7dd3fc" name="Satellite"
            tells="Thermal detections from orbit confirm that a fire is already burning."
            limit="Arrives after ignition, about 1 km per pixel, a few passes a day, and cloud hides it.">
            <svg viewBox="0 0 300 84" className="w-full block" style={{ height: 84 }} aria-hidden>
              {Array.from({ length: 5 }, (_, i) => (
                <g key={i}>
                  <rect x={8 + i * 58} y={8} width={52} height={52} rx={6} fill={i === 3 ? 'rgba(255,61,46,.14)' : 'rgba(255,255,255,.03)'} stroke={i === 3 ? '#ff6b1a' : 'rgba(255,255,255,.14)'} strokeDasharray={i === 3 ? undefined : '3 3'} />
                  {i === 3 && <circle cx={8 + i * 58 + 26} cy={34} r={6} fill="#ff6b1a" style={{ filter: 'drop-shadow(0 0 6px #ff6b1a)' }} />}
                </g>
              ))}
              <text x={8} y={78} fill="rgba(168,162,158,.95)" fontSize="11" fontFamily="Inter Variable, Inter, sans-serif">1 km pixels: one detection, hours after ignition</text>
            </svg>
          </Card>
        </div>
        <p className="mt-5 text-[12.5px] text-dim">The charts show the {HOURS} hours of {real ? 'ERA5 reanalysis weather in the data pack' : 'generated demo weather'}; land cover and moisture are counted over every cell.</p>
      </div>
    </section>
  );
}
