import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { Cctv, Map as MapIcon, PawPrint, Wind } from 'lucide-react';
import { dryScenario, storyData } from '../data';
import { GRID } from '../../config';
import { sourceInfo } from '../../services/source';
import { HERDS } from '../../sim/params';
import { clamp01, reducedMotion, seg, Tag } from '../kit';
import { drawSquares, Squares, type Pile } from '../squares';
import { webglAvailable } from '../topo';
import { whenNeeded, type Steps } from '../lazy';
import { photoSettled } from '../../viz/photo';

/**
 * The study area as points of light, sixteen to a hectare. Scrolling takes them from the Earth into the hills, sorts
 * them, and burns them with the spread model; every number is counted from the data the rest of the page uses.
 */
export function Stats() {
  const root = useRef<HTMLElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const dots = useRef<Squares | null>(null);
  const stage = useRef<[number, number]>([0, 0]);
  const tip = useRef<HTMLDivElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const area = useRef<HTMLSpanElement>(null);
  const [calm] = useState(() => reducedMotion() || !webglAvailable());
  const [act, setAct] = useState(calm ? 1 : 0);
  const [piles, setPiles] = useState<{ cover: Pile[]; risk: Pile[] } | null>(null);
  const d = storyData();
  const info = sourceInfo();
  const real = info.terrainReal;
  const herds = info.herds ?? HERDS;
  const animals = herds.reduce((a, h) => a + h.group_size, 0);
  const n = d.terrain.length, ha = (GRID.rows * GRID.cols * GRID.cellMeters * GRID.cellMeters) / 10000;
  const online = d.devices.filter((x) => x.status === 'online').length;
  const watch = n - d.summary.counts.low;
  const num = (v: number) => v.toLocaleString('en-IN');
  const touch = window.matchMedia('(hover: none)').matches;
  const points = n * (Math.min(window.innerWidth, window.innerHeight) < 700 ? 4 : 16);
  // the demo fire on a dry afternoon with no response: when it reaches each hectare, in minutes
  const times = useMemo(() => [...dryScenario().freeArrival].filter(Number.isFinite).sort((a, b) => a - b), []);
  const items = [
    { icon: MapIcon, v: ha, label: 'hectares monitored', src: real ? 'Real elevation and land cover, 100 m cells' : 'Generated demo terrain', sim: !real },
    { icon: Cctv, v: d.devices.length, label: 'cameras on watch', src: `${online} online, simulated network`, sim: true },
    { icon: PawPrint, v: animals, label: 'animals tracked', src: `${herds.length} simulated herds`, sim: true },
    { icon: Wind, v: d.weather.length, label: 'hours of weather', src: real ? 'ERA5 reanalysis, hourly' : 'Generated demo weather', sim: !real },
  ];
  const ACTS = [
    { t: 'One square of hills, read every hour.', s: calm ? 'This is the whole study area.' : `Out of the whole Earth, ${(GRID.cols * GRID.cellMeters) / 1000} km of the Nilgiris. Scroll, and it comes together.` },
    { t: calm ? `${num(n)} hectares.` : `${num(points)} points of light.`, s: `${real ? 'Each has its real height, and its colour comes from the satellite photo.' : 'Generated demo terrain.'}${calm ? '' : touch ? ' Drag sideways to turn them, tap to send a wave.' : ' Move over them, drag to turn them, click to send a wave.'}` },
    { t: 'Sorted by what grows there.', s: `${calm ? '' : `Now every dot is one hectare, ${num(n)} in all. `}Forest nearly everywhere, with grass on the dry hilltops. Grass is what catches first.` },
    { t: `Sorted by fire risk, ${num(watch)} stand out.`, s: 'That is where the operator looks first. The score is modelled, for the evening of 14 March 2021.' },
    { t: 'Then one of them catches fire.', s: calm ? `After six hours of a dry, windy afternoon with nobody to stop it, ${times.length} hectares have burnt.` : 'Keep scrolling: six hours of a dry, windy afternoon with nobody to stop it.' },
  ];

  useEffect(() => {
    let dead = false, still: (() => void) | null = null, making: Squares | null = null;
    const make = function* (): Steps {
      // the photo gives each point its colour
      let settled = false;
      void photoSettled().then(() => { settled = true; });
      while (!settled) yield 'wait';
      if (dead || dots.current || still) return;
      if (!webglAvailable()) { still = drawSquares(host.current!, d); return; }
      const s = new Squares(host.current!, d, calm);
      making = s;
      yield;
      yield* s.build();
      making = null;
      dots.current = s;
      s.onLayout = setPiles;
      s.onPoint = (p) => {
        const el = tip.current;
        if (!el) return;
        el.dataset.on = String(!!p);
        if (!p) return;
        if (el.dataset.text !== p.text) el.textContent = el.dataset.text = p.text;
        el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -30px) translateY(-100%)`;
      };
      if (import.meta.env.DEV) (window as unknown as { __squares: unknown }).__squares = s;
      s.set(calm ? 1 : stage.current[0], stage.current[1], true);
      s.layout(); // tells where the piles are
    };
    const off = whenNeeded(host.current!, make);
    return () => { dead = true; off(); still?.(); making?.destroy(); dots.current?.destroy(); dots.current = null; };
  }, [calm, d]);

  useGSAP(() => {
    if (calm) return;
    const st = ScrollTrigger.create({
      trigger: track.current, start: 'top 75%', end: 'bottom bottom',
      onUpdate: ({ progress: p }) => {
        const v = seg(p, 0.08, 0.22) + seg(p, 0.35, 0.43) + seg(p, 0.53, 0.60) + seg(p, 0.69, 0.77), burn = seg(p, 0.785, 0.975) * 6, min = Math.round(burn * 60);
        stage.current = [v, burn];
        dots.current?.set(v, burn);
        setAct(p < 0.15 ? 0 : p < 0.38 ? 1 : p < 0.55 ? 2 : p < 0.72 ? 3 : 4);
        if (clock.current) clock.current.textContent = `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
        if (area.current) { let k = 0; while (k < times.length && times[k] <= min) k++; area.current.textContent = String(burn > 0 ? k : 0); }
      },
    });
    gsap.utils.toArray<HTMLElement>('[data-count]', root.current).forEach((el, i) => {
      const o = { v: 0 };
      el.textContent = '0';
      gsap.to(o, { v: Number(el.dataset.count), duration: 1.6, ease: 'expo.out', delay: i * 0.08, scrollTrigger: { trigger: '.numbers', start: 'top 88%', once: true }, onUpdate: () => { el.textContent = num(Math.round(o.v)); } });
    });
    return () => st.kill();
  }, { scope: root, dependencies: [calm] });

  const shown = act === 2 ? piles?.cover : act === 3 ? piles?.risk : null;
  return (
    <section ref={root} id="watch" className="night squares" data-tone="night" aria-labelledby="watch-t">
      <div ref={track} className="squares-track" data-calm={calm}>
        <div className="squares-pin" data-act={calm ? undefined : act}>
          <div ref={host} className="squares-host" role="img" aria-label={`${num(points)} points of light that form the study area, ${num(n)} hectares. ${ACTS.slice(1).map((a) => a.t).join(' ')}`}>
            {shown?.map((p) => (
              <span key={p.key} className="pile" data-low={p.r < 46} style={{ left: p.x, top: p.y + clamp01(p.r / 1) * p.r + 14, '--c': p.color } as CSSProperties}><b>{num(p.n)}</b>{p.label}</span>
            ))}
          </div>
          <div ref={tip} className="grain-tip" data-on="false" aria-hidden />
          <div className="wrap squares-words">
            {ACTS.map((a, i) => {
              const H = i ? 'h3' : 'h2';
              return <div key={a.t} data-on={calm || act === i} aria-hidden={!calm && act !== i ? true : undefined}><H id={i ? undefined : 'watch-t'} className="display h-section">{a.t}</H><p className="lede">{a.s}</p>{i === 4 && (
                <div className="burn"><Tag>Simulated spread</Tag>{!calm && <dl><div><dt>After</dt><dd><span ref={clock}>0 h 00 min</span></dd></div><div><dt>Burnt</dt><dd><span ref={area}>0</span> ha</dd></div></dl>}</div>
              )}</div>;
            })}
          </div>
        </div>
      </div>
      <div className="wrap pb-28 md:pb-36">
        <div className="numbers">
          {items.map((it) => (
            <div key={it.label}>
              <it.icon size={34} strokeWidth={1.6} aria-hidden />
              <strong data-count={it.v}>{num(it.v)}</strong>
              <p>{it.label}</p>
              <small>{it.src}</small>
              <div className="mt-4"><Tag tone={it.sim ? 'sim' : 'real'}>{it.sim ? 'Simulated' : 'Real data'}</Tag></div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
