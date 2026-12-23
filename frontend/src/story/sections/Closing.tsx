import { Brand } from '../../components/Brand';
import type { CSSProperties } from 'react';
import { Activity, Database, Flame, FlaskConical, Map as MapIcon, PawPrint, Truck, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Count, Tag, spotlight, useReveal } from '../kit';
import { releaseEarth, takeEarth } from '../earth';
import { sourceInfo } from '../../services/source';


/** South Asia after sunset, seen from the south. */
const NIGHT = { range: 5000, tilt: 50, heading: 4, lat: 15, lon: 78.5, sx: 0, sy: 0.36, sun: [284, -16] as [number, number], night: 1 };

/* ═══ Command centre preview ═══ */
/** In the order of the command centre's rail, so the position is the shortcut key (MODE_META in components/layout/Shell.tsx).
    The pictures are photographs of the real pages: public/command/, taken again when the pages change (scripts/preview/shoot.mjs). */
const TASKS: { mode: string; name: string; icon: LucideIcon; says: string; hue: string }[] = [
  { mode: 'control', name: 'Mission control', icon: MapIcon, says: 'What needs a decision now, and everything it takes to make it.', hue: '#ff7a2e' },
  { mode: 'wildlife', name: 'Wildlife', icon: PawPrint, says: 'Which animals left their usual ground, and what each camera reported.', hue: '#ffcf4a' },
  { mode: 'fire', name: 'Fire', icon: Flame, says: 'Where fire would start most easily, hour by hour.', hue: '#ff6152' },
  { mode: 'resources', name: 'Units', icon: Truck, says: 'Which crew reaches which zone, and in how many minutes.', hue: '#7fb0ff' },
  { mode: 'scenario', name: 'Scenario', icon: FlaskConical, says: 'Start a fire, turn the wind, and compare two plans.', hue: '#b9a0ff' },
  { mode: 'simulation', name: 'Simulate', icon: Activity, says: 'Play a whole story, from the first spark to containment.', hue: '#5fdcd4' },
  { mode: 'data', name: 'Data', icon: Database, says: 'Where every number comes from, and what is simulated.', hue: '#8fe3b4' },
];
export function CommandPreview() {
  const root = useRef<HTMLElement>(null), shot = useRef<HTMLDivElement>(null);
  useReveal(root);
  const [at, setAt] = useState(0), [near, setNear] = useState(false), t = TASKS[at], dir = `${import.meta.env.BASE_URL}command/`;
  // the other pictures load once this one is close, so pointing at a task switches at once
  useEffect(() => {
    const el = shot.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); io.disconnect(); } }, { rootMargin: '500px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <section ref={root} id="command" data-hue="aqua" className="day relative py-24 md:py-36 overflow-hidden" data-tone="day" aria-labelledby="command-t">
      <div className="wrap">
        <div className="grid lg:grid-cols-12 gap-8 items-end">
          <div className="lg:col-span-7">
            <h2 id="command-t" data-reveal className="display h-section">The duty operator’s screen.</h2>
          </div>
          <div className="lg:col-span-5">
            <p data-reveal="0.08" className="lede">Seven pages around one map, and three days you can replay. <span className="max-md:hidden">Point at a task to see its page.</span></p>
            <a href="#/command/control" className="btn btn-primary btn-lg mt-6">Open the command centre</a>
          </div>
        </div>
        <div ref={shot} className="desk max-md:hidden" style={{ '--h': t.hue } as CSSProperties}>
          <a href={`#/command/${t.mode}`} aria-label={`Open ${t.name}`}>
            {TASKS.map((x, i) => (near || i === 0) && <img key={x.mode} src={`${dir}${x.mode}.webp`} width={1680} height={924} loading="lazy" decoding="async" data-on={i === at || undefined} alt={i === at ? `The ${x.name} page. ${x.says}` : ''} aria-hidden={i !== at || undefined} />)}
          </a>
          <p aria-live="polite"><b>{t.name}</b> {t.says}</p>
        </div>
        <div className="max-md:hidden"><ul className="tasks">
          {TASKS.map((x, i) => (
            <li key={x.mode}><a href={`#/command/${x.mode}`} data-on={i === at || undefined} style={{ '--h': x.hue } as CSSProperties} onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)}><x.icon size={22} strokeWidth={1.7} aria-hidden /><kbd>{i + 1}</kbd><span>{x.name}</span></a></li>
          ))}
        </ul>
        <p className="mt-5 text-[13.5px] text-mute">The number is the page’s keyboard shortcut in the command centre.</p></div>
        {/* on a phone: the pages as they look on a phone, side by side */}
        <ul className="phones md:hidden">
          {TASKS.map((x) => <li key={x.mode}><a href={`#/command/${x.mode}`}><img src={`${dir}m/${x.mode}.webp`} width={546} height={1182} loading="lazy" decoding="async" alt="" /><b>{x.name}</b><span>{x.says}</span></a></li>)}
        </ul>
      </div>
    </section>
  );
}

/* ═══ 10 · Technology and architecture ═══ */
type St = 'built' | 'demo' | 'planned';
const LAYERS: { name: string; note: string; items: { t: string; s: string; st: St }[] }[] = [
  { name: 'Sources', note: 'Public, citable inputs', items: [
    { t: 'ESA WorldCover 2021', s: 'Land cover, 10 m', st: 'built' },
    { t: 'Copernicus DEM', s: 'Elevation, 30 m', st: 'built' },
    { t: 'ERA5 via Open-Meteo', s: 'Hourly weather and soil moisture', st: 'built' },
    { t: 'NASA FIRMS MODIS', s: '2021 thermal detections (historical)', st: 'built' },
    { t: 'Copernicus Sentinel-2', s: 'Satellite photo and infrared of 7 March 2021, 10 and 20 m', st: 'built' },
    { t: 'NASA Blue Marble and VIIRS', s: 'The globe, and that day’s clouds', st: 'built' },
    { t: 'Camera traps and thermal cameras', s: 'Field devices', st: 'planned' },
    { t: 'Elephant GPS tracks (Movebank, CC0)', s: '14 collared elephants, Kruger NP: training data for the movement model', st: 'built' },
    { t: 'Local wildlife telemetry', s: 'Nilgiris tracks and detections', st: 'planned' },
  ] },
  { name: 'Pipeline', note: 'Python and rasterio', items: [
    { t: 'prepare_public_data.py', s: 'Crop, reproject to EPSG:32643, 64 × 64 grid at 100 m', st: 'built' },
    { t: 'validate_data.py', s: 'Units, ranges and gap checks', st: 'built' },
    { t: 'SQLite database', s: '40-table schema (Alembic 5b1f3c9d2e7a). Runs, disruptions and comparisons are saved', st: 'built' },
    { t: 'FastAPI backend', s: 'Python simulation and model endpoints from the backend team. This site runs without it', st: 'built' },
  ] },
  { name: 'Intelligence', note: 'TypeScript in the browser; the model in Python', items: [
    { t: 'Risk index', s: 'Weighted factors with a separate confidence', st: 'built' },
    { t: 'Allocation', s: 'Nearest-first and risk-weighted heuristics', st: 'built' },
    { t: 'Spread simulator', s: 'Grid shortest-path arrival time', st: 'built' },
    { t: 'Simulation engine', s: '10-minute steps. Wind Shift: disruptions mid-run and adaptive replanning', st: 'built' },
    { t: 'Wildlife movement model', s: 'Isolation Forest on real elephant tracks. Synthetic-injection ROC-AUC 0.87', st: 'built' },
    { t: 'Model inside the simulation', s: 'Not connected yet. Anomaly scores in the demo are preset', st: 'demo' },
    { t: 'Camera image classifier', s: 'Computer vision on camera-trap images', st: 'planned' },
    { t: 'Trained risk model', s: 'To replace the rule baseline', st: 'planned' },
  ] },
  { name: 'Interface', note: 'In the browser', items: [
    { t: 'React 19 and TypeScript', s: 'Typed data contracts in one module', st: 'built' },
    { t: 'MapLibre GL', s: 'Offline map of the study area, drawn from above', st: 'built' },
    { t: 'three.js', s: 'The flight from space, the 3D maps and the live simulation', st: 'built' },
    { t: 'GSAP ScrollTrigger', s: 'Scroll-linked steps, reduced-motion aware', st: 'built' },
    { t: 'Tailwind CSS 4', s: 'Styles of the launch page and the command centre', st: 'built' },
  ] },
];
const ST = { built: { l: 'Built', c: 'var(--tone-real)' }, demo: { l: 'Simulated', c: 'var(--tone-sim)' }, planned: { l: 'Planned', c: 'var(--tone-plan)' } };

const PART_HUE = ['#0b5cad', '#0c6b41', '#5a38c4', '#b0261c'];

export function Architecture() {
  const root = useRef<HTMLElement>(null);
  useReveal(root);
  const counts = LAYERS.flatMap((l) => l.items).reduce<Record<St, number>>((m, i) => ({ ...m, [i.st]: m[i.st] + 1 }), { built: 0, demo: 0, planned: 0 });
  return (
    <section ref={root} id="architecture" data-hue="clay" className="day relative py-24 md:py-36 overflow-x-clip" data-tone="day" aria-labelledby="architecture-t">
      <div className="wrap relative">
        <div className="grid lg:grid-cols-12 gap-8 items-end">
          <div className="lg:col-span-8">
            <h2 id="architecture-t" data-reveal className="display h-section">Built, simulated and planned.</h2>
          </div>
          <p className="lg:col-span-4 text-[15px] leading-[1.6] text-mute">
            Of {counts.built + counts.demo + counts.planned} parts, <span className="text-ink"><Count to={counts.built} /> {counts.built === 1 ? 'is' : 'are'} built</span>, <span className="text-ink"><Count to={counts.demo} /> {counts.demo === 1 ? 'runs' : 'run'} on simulated input</span>, and <span className="text-ink"><Count to={counts.planned} /> {counts.planned === 1 ? 'is' : 'are'} planned</span>. Nothing marked planned is shown working anywhere on this page.
          </p>
        </div>
        <div className="mt-16 flex flex-col">
          {LAYERS.map((l, i) => (
            <div key={l.name} className="part grid lg:grid-cols-12 gap-6 py-8 border-t border-line relative" style={{ ['--pc' as string]: PART_HUE[i] }}>
              <div className="lg:col-span-3">
                <h3 className="text-[26px] font-semibold tracking-[-0.022em] leading-tight">{l.name}</h3>
                <div className="text-[13px] text-dim mt-1.5">{l.note}</div>
              </div>
              {/* Lines are drawn by each item's 1px ring, so an empty last cell stays background, not a grey block. */}
              <ul className="lg:col-span-9 grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {l.items.map((it) => (
                  <li key={it.t} className="glass glass-spot rounded-[18px] px-5 py-4 flex flex-col gap-1.5 min-h-[96px]" onPointerMove={spotlight}>
                    <div className="flex items-start justify-between gap-3">
                      <span translate="no" className="text-[15px] font-semibold text-ink">{it.t}</span>
                      <span className="status-pill whitespace-nowrap" style={{ ['--sc' as string]: ST[it.st].c }}>{ST[it.st].l}</span>
                    </div>
                    <span translate="no" className="text-[13px] text-mute leading-snug">{it.s}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="text-[12.5px] text-dim mt-6">Statuses describe this build exactly.</p>
      </div>
    </section>
  );
}

/* ═══ Finale + footer ═══ */
/** Back out to orbit, on the night side: the lamps are NASA's Black Marble. The Earth is the one from the opening. */
export function Finale() {
  const root = useRef<HTMLElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [flat, setFlat] = useState(false);
  useReveal(root);
  const real = sourceInfo().terrainReal;
  useEffect(() => {
    const earth = takeEarth();
    if (!earth) { setFlat(true); return; }
    const mine = host.current!;
    // It can only be in one place at a time, so it moves here when this section is near and back when it is not.
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { earth.attach(mine); earth.setView(NIGHT); }
      else if (mine.contains(earth.canvas)) { earth.setView(null); earth.home(); }
    }, { rootMargin: '40% 0px' });
    io.observe(mine);
    return () => { io.disconnect(); releaseEarth(); };
  }, []);
  return (
    <footer ref={root} id="finale" className="night finale" data-tone="night">
      <div className="finale-sky">
        <div ref={host} className="absolute inset-0" aria-hidden />
        {flat && <img className="arrival-still" src={`${import.meta.env.BASE_URL}earth/still-night.webp`} alt="" />}
        <div className="finale-words">
          <h2 data-reveal className="display h-section">Protect what we cannot afford to lose.</h2>
          <p data-reveal className="lede mt-7 max-w-[32em]">Turning environmental signals into intelligence, and intelligence into preparedness. Every alert still ends with a person deciding.</p>
          <div data-reveal className="flex flex-wrap justify-center gap-3 mt-9">
            <a href="#/command/control" className="pill pill-solid">Open the command centre</a>
            <a href="#top" className="pill pill-glass">Back to space</a>
          </div>
        </div>
      </div>
      <div className="wrap py-16 md:py-20 relative">
        <div className="grid md:grid-cols-12 gap-10">
          <div className="md:col-span-5">
            <Brand size={46} text={26} />
            <div className="text-[17px] text-mute mt-1">See the signals before the flames.</div>
            <p className="fine mt-6 max-w-[30em]">Built for Ooty Hacks 2026. {real ? 'The landscape, the weather and the fire of 7 March 2021 are real. Animals, cameras, crews and every other event are simulated.' : 'Everything below the opening runs on simulated demonstration data unless it is labelled otherwise.'}</p>
            <div className="flex flex-wrap gap-2 mt-5"><Tag tone="real">{real ? 'Real landscape' : 'Demo landscape'}</Tag><Tag>Simulated events</Tag><Tag tone="model">Demo models</Tag></div>
          </div>
          {[
            { h: 'Story', l: [['The fire', '#found'], ['The signs', '#problem'], ['The system', '#system'], ['Wildlife', '#wildlife'], ['Terrain', '#environment']] },
            { h: 'Intelligence', l: [['Prediction', '#prediction'], ['Resources', '#resources'], ['Simulation', '#simulation'], ['Workflow', '#workflow']] },
            { h: 'Product', l: [['Command centre', '#/command/control'], ['Wildlife workspace', '#/command/wildlife'], ['Data and health', '#/command/data'], ['Architecture', '#architecture']] },
          ].map((c) => (
            <nav key={c.h} className="md:col-span-2" aria-label={c.h}>
              <div className="text-[14px] font-semibold mb-3">{c.h}</div>
              <ul className="flex flex-col">{c.l.map(([t, h]) => <li key={t}><a href={h} className="ulink inline-flex items-center min-h-8 text-[15px] text-mute hover:text-ink">{t}</a></li>)}</ul>
            </nav>
          ))}
        </div>
        <p translate="no" className="fine mt-14 pt-6 border-t border-line max-w-none">
          Globe: NASA Blue Marble Next Generation and Black Marble 2016. Clouds: Suomi NPP VIIRS, 7 March 2021, from NASA GIBS, part of NASA’s Earth Science Data and Information System. Photos and infrared: contains modified Copernicus Sentinel data 2021, processed by the Copernicus programme, 7 March with 14 March filling the east; haze cleared, and lit as by a low morning sun using the real heights. Heights: Copernicus DEM, © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA; all rights reserved. Fire list: NASA FIRMS, MODIS Collection 6.03. Weather: ERA5 through Open-Meteo. Land cover: © ESA WorldCover project 2021.
        </p>
      </div>
    </footer>
  );
}
