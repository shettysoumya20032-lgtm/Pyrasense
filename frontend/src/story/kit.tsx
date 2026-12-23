import { memo, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { StageRenderer, EMPTY, readyPainter, type Scene } from './stage';
import { TopoStage, webglAvailable, type TopoLook } from './topo';
import { storyData } from './data';
import { whenNeeded, type Steps } from './lazy';

gsap.registerPlugin(ScrollTrigger, useGSAP);

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** 0 → 1 as p moves from a to b. */
export const seg = (p: number, a: number, b: number) => clamp01((p - a) / (b - a));
/** Rises over [a, a+f] and falls over [b-f, b]. */
export const band = (p: number, a: number, b: number, f = 0.06) => Math.min(seg(p, a, a + f), 1 - seg(p, b - f, b));

/* ── Stage ─────────────────────────────────────────── */
/** What a story map can do, flat or 3D. */
export interface StageApi { set(s: Partial<Scene>): void; cellAt(px: number, py: number): [number, number] | null }
/** Two short lines about a square of the map, shown beside the pointer. */
export type Reader = (row: number, col: number) => [string, string];

export function Stage({ api, initial, className = '', onCell, cursor, label, three = false, look = 'chapter', read }: {
  api: RefObject<StageApi | null>;
  initial?: Partial<Scene>;
  className?: string;
  onCell?: (cell: [number, number]) => void;
  cursor?: string;
  label: string;
  /** Draw on the 3D relief (falls back to the flat map without WebGL). */
  three?: boolean;
  look?: TopoLook;
  /** 3D only: what to say about the square under the pointer. */
  read?: Reader;
}) {
  const reader = useRef(read);
  reader.current = read;
  const cv = useRef<HTMLCanvasElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [flat, setFlat] = useState(() => !three || !webglAvailable());
  // The map itself is built late (lazy.ts). What it is told before that is kept, so it opens on the right scene.
  const map = useRef<(StageApi & { destroy(): void }) | null>(null);
  const told = useRef<Partial<Scene>>({ ...initial });
  useEffect(() => {
    api.current = {
      set: (s) => { told.current = { ...told.current, ...s }; map.current?.set(s); },
      cellAt: (x, y) => map.current?.cellAt(x, y) ?? null,
    };
    let building: TopoStage | null = null;
    const off = whenNeeded((flat ? cv.current : host.current)!, function* (): Steps {
      if (flat) {
        yield* readyPainter(storyData(), false);
        map.current = new StageRenderer(cv.current!, storyData());
        map.current.set({ ...EMPTY, ...told.current });
      } else {
        try {
          const topo = building = new TopoStage(host.current!, storyData(), look);
          if (reader.current) topo.read = (r, c) => reader.current!(r, c);
          yield;
          yield* topo.build(told.current);
          map.current = topo;
          building = null;
          topo.set({ ...EMPTY, ...told.current });
          yield 'calm';
          yield* topo.sharpen();
        }
        catch (e) {
          if (map.current) { console.warn('[story] the map goes without its sharpest picture', e); return; }
          building?.destroy();
          building = null;
          console.warn('[story] 3D map unavailable, showing the flat map', e);
          setFlat(true);
        }
      }
    });
    return () => { off(); building?.destroy(); map.current?.destroy(); map.current = null; api.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flat]);
  if (!flat) {
    return (
      <div
        ref={host}
        role="img"
        aria-label={label}
        className={`relative w-full h-full ${className}`}
        style={{ cursor }}
        onClick={onCell ? (e) => {
          const b = e.currentTarget.getBoundingClientRect();
          const c = api.current?.cellAt(e.clientX - b.left, e.clientY - b.top);
          if (c) onCell(c);
        } : undefined}
      />
    );
  }
  return (
    <canvas
      ref={cv}
      role="img"
      aria-label={label}
      className={`block w-full h-full ${className}`}
      style={{ cursor }}
      onClick={onCell ? (e) => {
        const b = e.currentTarget.getBoundingClientRect();
        const c = api.current?.cellAt(e.clientX - b.left, e.clientY - b.top);
        if (c) onCell(c);
      } : undefined}
    />
  );
}

/* ── Scroll progress through an element (native scroll, never hijacked) ── */
export function useProgress(ref: RefObject<HTMLElement | null>, steps: number, onP: (p: number) => void, start = 'top 55%', end = 'bottom 55%') {
  const [step, setStep] = useState(0);
  const cb = useRef(onP);
  cb.current = onP;
  useGSAP(() => {
    const box = ref.current;
    if (!box) return;
    // Steps can differ in height: progress counts whole steps, each stretched over its own height.
    let tops: number[] = [], total = 1;
    const measure = () => {
      const kids = [...box.children].slice(0, steps) as HTMLElement[], from = box.getBoundingClientRect().top;
      tops = kids.map((k) => k.getBoundingClientRect().top - from);
      total = box.offsetHeight || 1;
    };
    const even = (q: number) => {
      if (tops.length < steps) return q;
      const y = q * total;
      let i = 0;
      while (i < steps - 1 && y >= tops[i + 1]) i++;
      const to = i < steps - 1 ? tops[i + 1] : total;
      return Math.min(1, (i + Math.max(0, Math.min(1, (y - tops[i]) / Math.max(1, to - tops[i])))) / steps);
    };
    const st = ScrollTrigger.create({
      trigger: box, start, end,
      onUpdate: (self) => {
        const q = even(self.progress);
        cb.current(q);
        setStep(Math.min(steps - 1, Math.floor(q * steps + 1e-6)));
      },
      onRefresh: (self) => { measure(); cb.current(even(self.progress)); },
    });
    measure();
    cb.current(even(st.progress));
    return () => st.kill();
  }, { dependencies: [steps] });
  return step;
}

/* ── Motion ───────────────────────────────────────────
   The hero's relief rising on load is the one orchestrated moment. Elsewhere motion is limited to short
   entrances and to maps that follow the scroll; with reduced motion nothing moves. */
/**
 * Quiet entrance for headlines and copy marked data-reveal: a short fade and rise the first time
 * each one scrolls into view. Nothing moves with reduced motion.
 */
export function useReveal(scope: RefObject<HTMLElement | null>) {
  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const els = gsap.utils.toArray<HTMLElement>('[data-reveal]', scope.current);
      els.forEach((el) => {
        gsap.fromTo(el, { opacity: 0, y: 16 }, {
          opacity: 1, y: 0, duration: 1.1, ease: 'expo.out', delay: Number(el.dataset.reveal || 0),
          scrollTrigger: { trigger: el, start: 'top 90%', once: true },
        });
      });
    });
    return () => mm.revert();
  }, { scope });
}

/** Pointer-following light for .glass-spot cards: sets --mx / --my on the card. */
export function spotlight(e: ReactPointerEvent<HTMLElement>) {
  const el = e.currentTarget;
  const b = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${e.clientX - b.left}px`);
  el.style.setProperty('--my', `${e.clientY - b.top}px`);
}

/* ── Type ──────────────────────────────────────────── */
/** Plain headline (the API is kept from the earlier word-by-word reveal). */
export function BlurWords({ text, className = '', as: Tag = 'h2' }: { text: string; className?: string; delay?: number; as?: 'h1' | 'h2' | 'p' | 'span' }) {
  return <Tag className={className}>{text}</Tag>;
}

/** Plain headline (the API is kept from the earlier scroll reveal). */
export function ScrollWords({ text, className = '', as: Tag = 'h2' }: { text: string; className?: string; as?: 'h2' | 'h3' | 'p' }) {
  return <Tag className={className}>{text}</Tag>;
}

export function Tag({ tone = 'sim', children }: { tone?: 'sim' | 'real' | 'model' | 'plan' | 'hist'; children: ReactNode }) {
  // colours come from the surrounding day or night theme (day.css)
  return <span className="chip" data-tone={tone}><span className="dot" />{children}</span>;
}

/** A number, shown as it is (no count-up). */
export function Count({ to, suffix = '', decimals = 0 }: { to: number; suffix?: string; decimals?: number }) {
  return <span className="tnum">{to.toFixed(decimals)}{suffix}</span>;
}

/* ── Chapter: sticky stage beside scrolling steps (native scroll) ── */
export interface ChapterStep { k?: string; title: string; body: ReactNode; aside?: ReactNode }

/** One step of a chapter. It is drawn again only when it becomes the current one, or stops being it. */
const Step = memo(function Step({ id, s, n, of, noun, active }: { id: string; s: ChapterStep; n: number; of: number; noun: string; active: boolean }) {
  return (
    <li id={id} className="step min-h-[64vh] lg:min-h-[84vh] flex items-center py-8" data-active={active}>
      <div className="step-body py-2">
        <div className="num">{noun} {n} of {of}</div>
        <h3 className="step-title">{s.title}</h3>
        <div className="step-text">{s.body}</div>
        {s.aside && <div className="mt-8">{s.aside}</div>}
      </div>
    </li>
  );
});

/** The panels over a map. Where they follow the scroll (the function takes `p`), they alone are drawn again for it. */
function Hud({ hud, step, tell }: { hud: (step: number, p: number) => ReactNode; step: number; tell: RefObject<((p: number) => void) | null> }) {
  const [p, setP] = useState(0);
  useEffect(() => {
    if (hud.length < 2) return;
    tell.current = (v) => setP((old) => (Math.abs(old - v) > 0.01 || v === 0 || v === 1 ? v : old));
    return () => { tell.current = null; };
  }, [hud.length, tell]);
  return <div className="absolute inset-0 pointer-events-none z-[2]">{hud(step, p)}</div>;
}

export function Chapter({ id, title, intro, steps, scene, hud, side = 'right', stageLabel, tags, initial, stepNoun = 'Step', hue, read }: {
  id: string; title: string; intro: ReactNode;
  /** Colour of the section, see day.css. */
  hue: 'gold' | 'moss' | 'rose' | 'azure';
  steps: ChapterStep[];
  scene: (p: number) => Partial<Scene>;
  hud?: (step: number, p: number) => ReactNode;
  side?: 'left' | 'right';
  stageLabel: string;
  tags?: ReactNode;
  initial?: Partial<Scene>;
  /** What to say about the square under the pointer, at each step. */
  read?: (step: number) => Reader;
  /** What one step is called in "Step 2 of 7" ("Layer" when the steps are map layers). */
  stepNoun?: string;
}) {
  const api = useRef<StageApi | null>(null);
  const stepsRef = useRef<HTMLOListElement>(null);
  const head = useRef<HTMLDivElement>(null);
  useReveal(head);
  const tell = useRef<((p: number) => void) | null>(null);
  const step = useProgress(stepsRef, steps.length, (v) => { api.current?.set(scene(v)); tell.current?.(v); });
  const stageCol = (
    <div data-tint="ember" className={`lg:col-span-7 sticky top-[52px] lg:top-[12vh] z-20 lg:z-10 bg-bg h-[46vh] lg:h-[76vh] -mx-5 md:mx-0 ${side === 'right' ? 'lg:order-last' : ''}`}>
      <div className="stage-frame night h-full max-md:!rounded-none">
        <Stage api={api} initial={{ ...initial, ...scene(0) }} label={stageLabel} three read={read?.(step)} />
        {hud && <Hud hud={hud} step={step} tell={tell} />}
        <div className="stage-tags absolute left-3 bottom-3 z-[3] flex gap-1.5 flex-wrap">{tags}</div>
      </div>
    </div>
  );
  return (
    <section id={id} className="day relative py-24 md:py-36" data-tone="day" data-hue={hue} aria-labelledby={`${id}-t`}>
      <div className="wrap">
        <div ref={head} className="max-w-[860px]">
          <h2 id={`${id}-t`} data-reveal className="display h-section">{title}</h2>
          <div data-reveal="0.08" className="lede mt-7 max-w-[34em]">{intro}</div>
        </div>
        <div className="grid lg:grid-cols-12 gap-x-14 mt-14 md:mt-20">
          {stageCol}
          <ol ref={stepsRef} className="lg:col-span-5 relative z-10 lg:z-20">
            {steps.map((s, i) => <Step key={s.title} id={`${id}-s${i}`} s={s} n={i + 1} of={steps.length} noun={stepNoun} active={i === step} />)}
          </ol>
        </div>
      </div>
    </section>
  );
}
