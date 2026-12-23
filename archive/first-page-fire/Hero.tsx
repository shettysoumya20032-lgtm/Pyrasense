import { useId, useMemo, useRef } from 'react';
import { gsap } from 'gsap';
import { useGSAP } from '@gsap/react';
import { TopoBackdrop } from '../TopoBackdrop';
import type { TopoStage } from '../topo';
import { EXAGGERATION } from '../topo';
import { GRID } from '../../config';
import { sourceInfo } from '../../services/source';
import { storyData, type StoryData } from '../data';
import { FireFx } from '../fireFx';
import { compass } from '../../utils/geo';
import { spread } from '../../utils/spread';
import { fmtUtc } from '../../utils/format';

/** Minutes after ignition that the hero shows. */
const HERO_FIRE_MIN = 360;

/**
 * The hero's fire: the product's own spread model, from the scenario's ignition point, under the hour
 * of the weather record with the strongest fire weather (wind speed times dryness), six hours in.
 * Nothing is scaled up: with the mild 2021 record this is a fire of a few tens of hectares.
 */
function heroFire(d: StoryData) {
  const score = (h: StoryData['now']) => h.wind_speed_m_s * (100 - h.relative_humidity_pct) / 100;
  let hour = d.weather[0];
  for (const h of d.weather) if (score(h) > score(hour)) hour = h;
  const arrival = spread(d.terrain, {
    ignition: d.params.ignition, wind_speed_m_s: hour.wind_speed_m_s, wind_from_deg: hour.wind_from_deg,
    rh_pct: hour.relative_humidity_pct, horizon_min: HERO_FIRE_MIN,
  }, []);
  let ha = 0, r = 0, c = 0;
  arrival.forEach((a, i) => { if (a <= HERO_FIRE_MIN) { ha++; r += Math.floor(i / GRID.cols); c += i % GRID.cols; } });
  // where the camera looks: the burn's centre, nudged north so the embers rise into open sky
  const at = ha ? { x: c / ha + 0.5, y: r / ha - 3 } : { x: GRID.cols / 2, y: GRID.rows / 2 - 2 };
  return { arrival, t: HERO_FIRE_MIN, hour, at, ha: ha * (GRID.cellMeters * GRID.cellMeters) / 10000 };
}

/* Procedural Nilgiris ridgelines: layered hills with a forest canopy edge.
   Generated, not a photo, so it weighs a few kilobytes and never fails to load.
   Nilgiri means "blue mountains": the far ridges go blue in the dusk haze. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export const RIDGE_COLORS = ['#3a332d', '#3d4d5d', '#31404e', '#26333f', '#1c2731', '#141d25', '#0a0a0a'];
const FOG = [0.34, 0.27, 0.2, 0.13, 0.08, 0.04, 0];

/** `top` is where the farthest ridge sits, as a share of the height (lower = higher on screen). */
export function useRidges(seed = 7, w = 1600, h = 900, top = 0.4) {
  return useMemo(() => RIDGE_COLORS.map((_, i) => {
    const r = rng(seed * 97 + i * 31);
    const base = h * (top + i * 0.072);
    const amp = 34 + i * 20;
    const f = [0.0014 + r() * 0.001, 0.0039 + r() * 0.002, 0.009 + r() * 0.004, 0.021 + r() * 0.01];
    const ph = f.map(() => r() * 10);
    const ridgeY = (x: number) => base - amp * (
      Math.sin(x * f[0] + ph[0]) * 0.5 + (1 - Math.abs(Math.sin(x * f[1] + ph[1]))) * 0.45 + Math.sin(x * f[2] + ph[2]) * 0.14 + Math.sin(x * f[3] + ph[3]) * 0.05);
    let d = `M0 ${h} L0 ${ridgeY(0).toFixed(1)}`;
    if (i < 3) {
      for (let x = 6; x <= w; x += 6) d += ` L${x} ${(ridgeY(x) - r() * (1 + i)).toFixed(1)}`;
    } else {
      // Canopy edge: irregular crowns and the occasional tall tree.
      const k = (i - 2) * 0.62;
      let x = 0;
      while (x < w) {
        const tw = 5 + r() * 9 * k;
        const th = (4 + r() * 10 + (r() > 0.93 ? 12 : 0)) * k;
        const y0 = ridgeY(x);
        d += ` L${(x + tw * 0.5).toFixed(1)} ${(y0 - th).toFixed(1)} L${(x + tw).toFixed(1)} ${(ridgeY(x + tw) - th * 0.25).toFixed(1)}`;
        x += tw;
      }
    }
    return `${d} L${w} ${h} Z`;
  }), [seed, w, h, top]);
}

/** One ridge layer with an atmospheric haze gradient (lighter at the crest). */
export function Ridge({ d, i, colors = RIDGE_COLORS, haze = '#c9b39c' }: { d: string; i: number; colors?: string[]; haze?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" className="w-full h-full" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset={`${38 + i * 6}%`} stopColor={haze} stopOpacity={FOG[i]} />
          <stop offset={`${52 + i * 5}%`} stopColor={colors[i]} stopOpacity="1" />
          <stop offset="100%" stopColor="#080a09" />
        </linearGradient>
      </defs>
      <path d={d} fill={colors[i]} />
      <path d={d} fill={`url(#${id})`} />
    </svg>
  );
}

export function Hero() {
  const root = useRef<HTMLElement>(null);
  const stage = useRef<TopoStage | null>(null);
  const ridges = useRidges(7, 1600, 900, 0.47);
  const info = sourceInfo();
  const real = info.terrainReal;
  const d = storyData();
  const fire = useMemo(() => heroFire(d), [d]);

  // One orchestrated moment: the relief rises out of the dark and the words settle in.
  // Scrolling lifts the camera over the area, handing over to the story below.
  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.fromTo('[data-hero-relief]', { opacity: 0 }, { opacity: 1, duration: 2.4, ease: 'power2.out' });
      // The headline is the page's largest paint, so it is never hidden: it only settles 10px.
      // The supporting text fades in after it.
      gsap.fromTo('#hero-t', { y: 10 }, { y: 0, duration: 0.9, ease: 'expo.out' });
      gsap.fromTo('[data-hero-words]', { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.9, ease: 'expo.out', delay: 0.25, stagger: 0.1 });
      // the camera starts low and rises to its resting angle
      stage.current?.setView({ pitch: 23 });
    });
    mm.add('all', () => {
      gsap.timeline({
        scrollTrigger: {
          trigger: root.current, start: 'top top', end: 'bottom top', scrub: 0.6,
          onUpdate: (self) => stage.current?.setView({ pitch: 23 + self.progress * 26, lift: 5.5 * (1 - self.progress), zoom: 1.34 - self.progress * 0.22 }),
        },
      }).to('[data-hero-fade]', { opacity: 0, y: -40, ease: 'none' }, 0);
    });
    return () => mm.revert();
  }, { scope: root });

  const fallback = (
    <div className="absolute inset-0">
      {[0, 1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="absolute inset-0"><Ridge d={ridges[i]} i={i} /></div>)}
    </div>
  );

  return (
    <section ref={root} id="top" className="relative flex flex-col min-h-[100svh] md:h-[100svh] md:min-h-[720px] overflow-hidden" aria-labelledby="hero-t">
      {/* Phones: the words flow (title, a window onto the relief, then the copy) so nothing overlaps; from md up they float over a full-screen relief. */}
      {/* Night sky over the Nilgiris, lit from below by the simulated fire */}
      <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg, #070605 0%, #0a0a0a 36%, #140c08 60%, #0a0a0a 100%)' }} />
      <div className="absolute inset-0" style={{ background: 'radial-gradient(60% 34% at 62% 58%, rgba(255,94,36,.20), transparent 72%)' }} />
      <div className="absolute inset-0" style={{ background: 'radial-gradient(50% 30% at 14% 50%, rgba(255,150,80,.10), transparent 72%)' }} />

      <div data-hero-relief className="absolute inset-x-0 top-0 h-[100svh] md:h-auto md:inset-0">
        <TopoBackdrop
          look="hero"
          stageRef={stage}
          className="absolute inset-0"
          scene={{ shade: 1, sat: 0.9, devices: 0.9, tracks: 1, anomaly: 1, wind: 0, labels: 0, cam: { x: GRID.cols / 2 + (fire.at.x - GRID.cols / 2) * 0.7, y: GRID.rows / 2 + (fire.at.y - GRID.rows / 2) * 0.7, z: 1.08 } }}
          view={{ pitch: 10, lift: 5.5, zoom: 1.34 }}
          fx={(ctx) => new FireFx(ctx, { arrival: fire.arrival, t: fire.t, windFromDeg: fire.hour.wind_from_deg, windSpeed: fire.hour.wind_speed_m_s })}
          fallback={fallback}
        />
      </div>
      {/* keep the words readable over the relief */}
      <div className="absolute inset-x-0 top-0 h-[34svh] md:h-[46%] pointer-events-none" style={{ background: 'linear-gradient(180deg, rgba(8,7,6,.9), rgba(8,7,6,.5) 55%, transparent)' }} />
      <div className="absolute inset-x-0 bottom-0 h-[calc(100%-62svh)] md:h-[44%] pointer-events-none" style={{ background: 'linear-gradient(0deg, #0a0a0a 8%, rgba(10,10,10,.8) 42%, transparent)' }} />

      <div data-hero-fade className="relative pt-24 md:pt-0 md:absolute md:inset-x-0 md:top-[12%] z-10">
        <div className="wrap">
          <h1 id="hero-t" className="display h-hero fire-text hero-title">
            <span className="md:block">See the signals</span> <span className="md:block">before the flames.</span>
          </h1>
        </div>
      </div>

      <div aria-hidden className="h-[30svh] flex-none md:hidden" />
      <div data-hero-fade className="relative mt-auto pb-10 md:absolute md:inset-x-0 md:bottom-0 md:pb-14 z-10">
        <div className="wrap grid md:grid-cols-12 gap-x-8 gap-y-8 items-end">
          <div data-hero-words className="md:col-span-6">
            <p className="text-[17px] md:text-[19px] leading-[1.6] text-ink/90 max-w-[34em] [text-shadow:0_1px_14px_rgba(0,0,0,.95),0_0_2px_rgba(0,0,0,.8)]">
              PYRASENSE reads dry air, wind, terrain and animals leaving their usual ground across one stretch of the Nilgiris, and shows the duty operator where to look first. Only the operator can confirm a fire.
            </p>
            <div className="flex flex-wrap gap-3 mt-8">
              <a href="#/command/control" className="btn btn-primary btn-lg">Open the command centre</a>
              <a href="#problem" className="btn btn-lg !bg-transparent">How it works</a>
            </div>
          </div>
          <div data-hero-words className="md:col-span-5 md:col-start-8 flex flex-col md:items-end gap-3">
            <span className="truth">{real ? 'Real landscape' : 'Demo landscape'}, <b>simulated events</b></span>
            <ul className="hero-legend md:justify-end" aria-label="On the relief">
              <li><i className="fire" />Simulated fire, {Math.round(fire.ha)} ha after {HERO_FIRE_MIN / 60} h</li>
              <li><i className="wind" />Wind from {compass(fire.hour.wind_from_deg)}, {fire.hour.wind_speed_m_s} m/s</li>
              <li><i className="sq" />Camera</li>
              <li><i className="ln" />Animal track</li>
              <li><i className="ring" />Movement anomaly</li>
            </ul>
            <p className="text-[12.5px] leading-[1.55] text-dim md:text-right max-w-[30em]">
              {GRID.regionLabel}, <span className="font-mono text-[11.5px] text-mute">{GRID.center[1].toFixed(2)}° N {GRID.center[0].toFixed(2)}° E</span>.{' '}
              {real ? 'Real elevation and land cover' : 'Generated demo terrain'}, heights ×{EXAGGERATION}; fine surface texture is illustrative. Every event on it is simulated: the fire is the spread model's run from the scenario's ignition point under the record's strongest fire weather ({fmtUtc(fire.hour.timestamp_utc)} UTC, {fire.hour.relative_humidity_pct}% humidity).
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
