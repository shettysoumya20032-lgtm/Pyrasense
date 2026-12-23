import { useRef } from 'react';
import { GRID } from '../../config';
import { gsap } from 'gsap';
import { useGSAP } from '@gsap/react';
import { ArrowRight, Flame, PawPrint, Radio, TriangleExclamationPoint } from 'lucide-react';
import { Count, Eyebrow, ScrollWords, Stage, Tag, useReveal } from '../kit';
import type { StageRenderer } from '../stage';
import { storyData } from '../data';
import { RIDGE_COLORS, Ridge, useRidges } from './Hero';

const DUSK = ['#4a3a2a', '#382d22', '#2a231b', '#1f1b15', '#171511', '#100f0c', '#0a0a08'];
import { C, RISK_COLOR, STATE } from '../../theme';

/* ═══ 09 · Command centre preview ═══ */
export function CommandPreview() {
  const root = useRef<HTMLElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const api = useRef<StageRenderer | null>(null);
  useReveal(root);
  const d = storyData();
  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference) and (min-width: 768px)', () => {
      gsap.fromTo(frame.current, { rotateX: 20, scale: 0.9, y: 60 }, {
        rotateX: 0, scale: 1, y: 0, ease: 'none',
        scrollTrigger: { trigger: frame.current, start: 'top 95%', end: 'top 25%', scrub: 0.5 },
      });
    });
    return () => mm.revert();
  }, { scope: root });
  const kpis = [
    { k: 'Awaiting operator', v: d.anomalies.filter((a) => a.state === 'potential_fire').length, c: C.orange },
    { k: 'Wildlife anomalies', v: d.anomalies.filter((a) => a.state !== 'dismissed').length, c: C.ink },
    { k: 'Cameras reporting', v: `${d.devices.filter((x) => x.status === 'online' || x.status === 'idle').length}/${d.devices.length}`, c: C.ink },
    { k: 'Units available', v: `${d.units.filter((u) => u.status === 'available').length}/${d.units.length}`, c: C.amber },
    { k: 'Landscape risk', v: d.summary.overall, c: RISK_COLOR[d.summary.overall] },
  ];
  return (
    <section ref={root} id="command" className="relative py-24 md:py-40 overflow-hidden" aria-labelledby="command-t">
      <div className="wrap">
        <div className="grid lg:grid-cols-12 gap-8 items-end">
          <div className="lg:col-span-8">
            <Eyebrow n="09">Operational command centre</Eyebrow>
            <ScrollWords as="h2" text="One intelligent view of the entire forest." className="display h-section mt-6" />
          </div>
          <div className="lg:col-span-4" data-reveal>
            <p className="lede">Everything above, working together in one workspace: a persistent map, six modes, and a timeline you can replay.</p>
            <a href="#/command/control" className="btn btn-primary !rounded-full !min-h-11 !px-5 mt-6">Open command centre <ArrowRight size={15} /></a>
          </div>
        </div>
        <div className="mt-16 [perspective:1600px]">
          <div ref={frame} className="rounded-[18px] border border-line2 bg-s1 overflow-hidden shadow-[0_40px_120px_-40px_rgba(0,0,0,.9)] origin-top will-change-transform">
            <div className="flex items-center gap-3 h-11 px-4 border-b border-line text-[12px]">
              <span className="font-[640] tracking-[-0.02em] text-[13px]">PYRASENSE</span>
              <span className="text-dim">Nilgiris study area</span>
              <span className="chip ml-1" style={{ color: C.amber }}><span className="dot" />Simulated</span>
              <span className="ml-auto font-mono text-mute hidden sm:inline">2021-03-14 14:00 UTC</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 border-b border-line">
              {kpis.map((k) => (
                <div key={k.k} className="px-4 py-3 border-r border-line last:border-r-0">
                  <div className="text-[11px] text-dim">{k.k}</div>
                  <div className="text-[20px] font-[560] capitalize tnum" style={{ color: k.c }}>{k.v}</div>
                </div>
              ))}
            </div>
            <div className="grid md:grid-cols-[1fr_300px]">
              <div className="relative h-[52vh] md:h-[62vh] min-h-[360px]">
                <Stage api={api} label="Command centre map preview with risk, wildlife, cameras and units"
                  initial={{ risk: 0.75, sat: 0.3, conf: 0.35, tracks: 1, ranges: 0.7, anomaly: 1, devices: 1, units: 1, zones: 0.8, uncovered: 1, labels: 0.85, cam: { x: GRID.cols / 2, y: GRID.rows / 2 - 1, z: 1.02 } }} />
                <div className="absolute left-3 bottom-3 hud-box px-3 py-2 flex items-center gap-3 text-[11px] text-mute">
                  {(['low', 'moderate', 'high', 'critical'] as const).map((r) => <span key={r} className="flex items-center gap-1.5"><i className="w-2.5 h-2.5 rounded-sm" style={{ background: RISK_COLOR[r] }} />{r}</span>)}
                </div>
              </div>
              <aside className="border-l border-line hidden md:block">
                <div className="px-4 py-3 border-b border-line text-[13px] font-[560]">Attention queue</div>
                <ul className="p-3 flex flex-col gap-2">
                  {d.anomalies.filter((a) => a.state !== 'dismissed').map((a) => (
                    <li key={a.id} className={`rounded-[8px] border px-3 py-2.5 ${a.state === 'potential_fire' ? 'border-orange/60 bg-orange/[.06]' : 'border-line'}`}>
                      <div className="flex items-center gap-1.5 hud" style={{ color: STATE[a.state].color }}>{a.state === 'potential_fire' ? <Flame size={11} /> : <PawPrint size={11} />}{STATE[a.state].label.toUpperCase()}</div>
                      <div className="text-[13px] mt-1 leading-snug">{a.title}</div>
                    </li>
                  ))}
                  <li className="rounded-[8px] border border-red/50 px-3 py-2.5">
                    <div className="flex items-center gap-1.5 hud text-[#f08a7c]"><TriangleExclamationPoint size={11} />COVERAGE GAP</div>
                    <div className="text-[13px] mt-1 leading-snug">{d.zones.find((z) => z.id === d.plan.uncovered_zone_ids[0])?.name} has no unit within 30 min</div>
                  </li>
                  <li className="rounded-[8px] border border-line px-3 py-2.5">
                    <div className="flex items-center gap-1.5 hud text-amber"><Radio size={11} />NO RESPONSE</div>
                    <div className="text-[13px] mt-1">{d.devices.filter((x) => x.status === 'no_response').length} cameras silent</div>
                  </li>
                </ul>
              </aside>
            </div>
          </div>
        </div>
        <ul className="grid sm:grid-cols-3 lg:grid-cols-6 gap-px mt-10 border border-line rounded-[12px] overflow-hidden bg-line" data-reveal>
          {[['control', 'Mission control'], ['wildlife', 'Wildlife'], ['fire', 'Fire intelligence'], ['resources', 'Resources'], ['scenario', 'Scenario lab'], ['data', 'Data & health']].map(([m, l], i) => (
            <li key={m}><a href={`#/command/${m}`} className="flex items-center justify-between bg-bg hover:bg-s1 px-4 py-4 text-[13px] transition-colors group"><span><span className="num mr-2">{i + 1}</span>{l}</span><ArrowRight size={13} className="text-dim group-hover:text-ink group-hover:translate-x-0.5 transition-transform" /></a></li>
          ))}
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
    { t: 'Camera traps and thermal cameras', s: 'Field devices', st: 'planned' },
    { t: 'Elephant GPS tracks (Movebank, CC0)', s: '14 collared elephants, Kruger NP: training data for the movement model', st: 'built' },
    { t: 'Local wildlife telemetry', s: 'Nilgiris tracks and detections', st: 'planned' },
  ] },
  { name: 'Pipeline', note: 'Python · rasterio', items: [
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
  { name: 'Interface', note: 'Shared design system', items: [
    { t: 'React 19 · TypeScript', s: 'Typed data contracts in one module', st: 'built' },
    { t: 'MapLibre GL', s: 'Offline basemap computed from terrain', st: 'built' },
    { t: 'GSAP ScrollTrigger', s: 'Native scroll, reduced-motion aware', st: 'built' },
    { t: 'Tailwind CSS 4', s: 'One token set for story and command centre', st: 'built' },
  ] },
];
const ST = { built: { l: 'Built', c: '#62c6d3' }, demo: { l: 'Simulated', c: '#e4a84a' }, planned: { l: 'Planned', c: '#a4a297' } };

export function Architecture() {
  const root = useRef<HTMLElement>(null);
  useReveal(root);
  const counts = LAYERS.flatMap((l) => l.items).reduce<Record<St, number>>((m, i) => ({ ...m, [i.st]: m[i.st] + 1 }), { built: 0, demo: 0, planned: 0 });
  return (
    <section ref={root} id="architecture" className="relative py-24 md:py-40 border-t border-line" aria-labelledby="architecture-t">
      <div className="wrap">
        <div className="grid lg:grid-cols-12 gap-8 items-end">
          <div className="lg:col-span-8">
            <Eyebrow n="10">Technology and architecture</Eyebrow>
            <ScrollWords as="h2" text="Engineered for complexity. Designed for action." className="display h-section mt-6" />
          </div>
          <div className="lg:col-span-4 grid grid-cols-3 gap-4" data-reveal>
            {(Object.keys(ST) as St[]).map((k) => (
              <div key={k} className="border-t pt-3" style={{ borderColor: ST[k].c }}>
                <div className="text-[34px] font-[560] leading-none"><Count to={counts[k]} /></div>
                <div className="text-[12px] text-mute mt-1">{ST[k].l}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="mt-16 flex flex-col">
          {LAYERS.map((l, li) => (
            <div key={l.name} className="grid lg:grid-cols-12 gap-6 py-8 border-t border-line relative" data-reveal data-delay={li * 0.05}>
              <div className="lg:col-span-3">
                <div className="num">L{li + 1}</div>
                <div className="display text-[38px] mt-2 leading-none">{l.name}</div>
                <div className="text-[13px] text-dim mt-2">{l.note}</div>
              </div>
              <ul className="lg:col-span-9 grid sm:grid-cols-2 xl:grid-cols-3 gap-px bg-line border border-line rounded-[10px] overflow-hidden">
                {l.items.map((it) => (
                  <li key={it.t} className="bg-bg px-4 py-4 flex flex-col gap-1.5 min-h-[92px]">
                    <div className="flex items-start justify-between gap-3">
                      <span className="text-[14.5px] font-[520]">{it.t}</span>
                      <span className="flex items-center gap-1.5 hud whitespace-nowrap" style={{ color: ST[it.st].c }}><i className="w-1.5 h-1.5 rounded-full bg-current" />{ST[it.st].l}</span>
                    </div>
                    <span className="text-[13px] text-mute leading-snug">{it.s}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="text-[12.5px] text-dim mt-6" data-reveal>Statuses describe this build exactly. Nothing marked planned is shown working anywhere on this page.</p>
      </div>
    </section>
  );
}

/* ═══ Finale + footer ═══ */
export function Finale() {
  const root = useRef<HTMLElement>(null);
  useReveal(root);
  const ridges = useRidges(23);
  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.utils.toArray<HTMLElement>('[data-fdepth]').forEach((el) => {
        gsap.fromTo(el, { yPercent: Number(el.dataset.fdepth) }, { yPercent: 0, ease: 'none', scrollTrigger: { trigger: root.current, start: 'top bottom', end: 'bottom bottom', scrub: 0.4 } });
      });
    });
    return () => mm.revert();
  }, { scope: root });
  return (
    <footer ref={root} id="finale" className="relative">
      <div className="relative h-[100svh] min-h-[640px] overflow-hidden">
        <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg, #0a0b0a 0%, #12100c 30%, #2a1f14 58%, #3a2716 66%, #120f0b 100%)' }} />
        <div className="absolute inset-0" style={{ background: 'radial-gradient(48% 30% at 50% 64%, rgba(226,120,64,.22), transparent 70%)' }} />
        {RIDGE_COLORS.map((_, i) => (
          <div key={i} data-fdepth={(6 - i) * 5} className="absolute inset-0">
            <Ridge d={ridges[i]} i={i} colors={DUSK} haze="#c98a55" />
          </div>
        ))}
        <div className="absolute inset-x-0 bottom-0 h-1/2" style={{ background: 'linear-gradient(180deg, transparent, #0a0b0a)' }} />
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6">
          <ScrollWords as="h2" text="Protect what we cannot afford to lose." className="display text-[46px] md:text-[96px] lg:text-[120px] max-w-[1100px]" />
          <p className="lede mt-8 max-w-[560px]" data-reveal>Turning environmental signals into intelligence. Turning intelligence into preparedness.</p>
          <div className="flex flex-wrap justify-center gap-3 mt-10" data-reveal>
            <a href="#/command/control" className="btn btn-primary !rounded-full !min-h-12 !px-6">Open command centre <ArrowRight size={15} /></a>
            <a href="#top" className="btn !rounded-full !min-h-12 !px-6 !bg-transparent">Back to the start</a>
          </div>
        </div>
      </div>
      <div className="wrap py-14 grid md:grid-cols-12 gap-10 border-t border-line">
        <div className="md:col-span-5">
          <div className="text-[26px] font-[640] tracking-[-0.04em]">PYRASENSE</div>
          <div className="display italic text-[22px] text-mute mt-1">See the signals before the flames.</div>
          <p className="text-[12.5px] text-dim mt-6 max-w-[380px] leading-relaxed">Built for Ooty Hacks 2026. Everything on this page runs on simulated demonstration data unless it is labelled otherwise.</p>
          <div className="flex gap-2 mt-4"><Tag>Simulated data</Tag><Tag tone="model">Demo models</Tag></div>
        </div>
        {[
          { h: 'Story', l: [['The problem', '#problem'], ['Ecosystem', '#system'], ['Wildlife', '#wildlife'], ['Terrain', '#environment']] },
          { h: 'Intelligence', l: [['Prediction', '#prediction'], ['Resources', '#resources'], ['Simulation', '#simulation'], ['Workflow', '#workflow']] },
          { h: 'Product', l: [['Command centre', '#/command/control'], ['Wildlife workspace', '#/command/wildlife'], ['Data & health', '#/command/data'], ['Architecture', '#architecture']] },
        ].map((c) => (
          <nav key={c.h} className="md:col-span-2 md:col-start-auto" aria-label={c.h}>
            <div className="eyebrow mb-4">{c.h}</div>
            <ul className="flex flex-col gap-2.5">{c.l.map(([t, h]) => <li key={t}><a href={h} className="ulink text-[14px] text-mute hover:text-ink">{t}</a></li>)}</ul>
          </nav>
        ))}
      </div>
    </footer>
  );
}
