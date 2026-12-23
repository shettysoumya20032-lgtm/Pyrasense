import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { StageRenderer, EMPTY, type Scene } from './stage';
import { storyData } from './data';

gsap.registerPlugin(ScrollTrigger, useGSAP);

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** 0 → 1 as p moves from a to b. */
export const seg = (p: number, a: number, b: number) => clamp01((p - a) / (b - a));
/** Rises over [a, a+f] and falls over [b-f, b]. */
export const band = (p: number, a: number, b: number, f = 0.06) => Math.min(seg(p, a, a + f), 1 - seg(p, b - f, b));

/* ── Stage ─────────────────────────────────────────── */
export function Stage({ api, initial, className = '', onCell, cursor, label }: {
  api: RefObject<StageRenderer | null>;
  initial?: Partial<Scene>;
  className?: string;
  onCell?: (cell: [number, number]) => void;
  cursor?: string;
  label: string;
}) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const r = new StageRenderer(cv.current!, storyData());
    r.set({ ...EMPTY, ...initial });
    api.current = r;
    return () => { r.destroy(); api.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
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
    if (!ref.current) return;
    const st = ScrollTrigger.create({
      trigger: ref.current, start, end,
      onUpdate: (self) => {
        cb.current(self.progress);
        setStep(Math.min(steps - 1, Math.floor(self.progress * steps)));
      },
      onRefresh: (self) => cb.current(self.progress),
    });
    cb.current(st.progress);
    return () => st.kill();
  }, { dependencies: [steps] });
  return step;
}

/* ── Reveals: [data-reveal] children fade up as they enter ── */
export function useReveal(scope: RefObject<HTMLElement | null>) {
  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      document.documentElement.classList.add('js-motion');
      gsap.utils.toArray<HTMLElement>('[data-reveal]').forEach((el) => {
        const delay = Number(el.dataset.delay ?? 0);
        gsap.to(el, {
          opacity: 1, y: 0, filter: 'blur(0px)', duration: 1.1, delay, ease: 'expo.out',
          scrollTrigger: { trigger: el, start: 'top 90%', once: true },
        });
      });
      return () => document.documentElement.classList.remove('js-motion');
    });
    return () => mm.revert();
  }, { scope });
}

/* ── Type ──────────────────────────────────────────── */
export function Eyebrow({ n, children }: { n: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3" data-reveal>
      <span className="num">{n}</span>
      <span className="w-8 h-px bg-line2" />
      <span className="eyebrow">{children}</span>
    </div>
  );
}

/** Headline that resolves word by word from blur (inspired by Animate UI's text reveals). */
export function BlurWords({ text, className = '', delay = 0, as: Tag = 'h2' }: { text: string; className?: string; delay?: number; as?: 'h1' | 'h2' | 'p' | 'span' }) {
  const words = text.split(' ');
  return (
    <Tag className={className} aria-label={text}>
      {words.map((w, i) => (
        <span key={i} aria-hidden className="inline-block animate-rise" style={{ animationDelay: `${delay + i * 0.07}s` }}>
          {w}{i < words.length - 1 ? '\u00A0' : ''}
        </span>
      ))}
    </Tag>
  );
}

/** Headline revealed on scroll, word by word. */
export function ScrollWords({ text, className = '', as: Tag = 'h2' }: { text: string; className?: string; as?: 'h2' | 'h3' | 'p' }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.fromTo(ref.current!.querySelectorAll('[data-w]'), { opacity: 0, y: 24, filter: 'blur(8px)' }, {
        opacity: 1, y: 0, filter: 'blur(0px)', stagger: 0.06, duration: 1, ease: 'expo.out',
        scrollTrigger: { trigger: ref.current, start: 'top 85%', once: true },
      });
    });
    return () => mm.revert();
  }, { scope: ref });
  return (
    <Tag ref={ref} className={className} aria-label={text}>
      {text.split(' ').map((w, i, a) => (
        <span key={i} data-w aria-hidden className="inline-block">{w}{i < a.length - 1 ? '\u00A0' : ''}</span>
      ))}
    </Tag>
  );
}

export function Tag({ tone = 'sim', children }: { tone?: 'sim' | 'real' | 'model' | 'plan' | 'hist'; children: ReactNode }) {
  const color = { sim: '#e4a84a', real: '#62c6d3', model: '#b8a6e6', plan: '#a4a297', hist: '#a9bfd8' }[tone];
  return <span className="chip" style={{ color }}><span className="dot" />{children}</span>;
}

/** Counts up to a value when scrolled into view. */
export function Count({ to, suffix = '', decimals = 0 }: { to: number; suffix?: string; decimals?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useGSAP(() => {
    const el = ref.current!;
    if (reducedMotion()) { el.textContent = to.toFixed(decimals) + suffix; return; }
    const o = { v: 0 };
    gsap.to(o, {
      v: to, duration: 1.6, ease: 'expo.out',
      onUpdate: () => { el.textContent = o.v.toFixed(decimals) + suffix; },
      scrollTrigger: { trigger: el, start: 'top 90%', once: true },
    });
  }, { dependencies: [to] });
  return <span ref={ref} className="tnum">{(0).toFixed(decimals)}{suffix}</span>;
}

/* ── Chapter: sticky stage beside scrolling steps (the Apple pattern, with native scroll) ── */
export interface ChapterStep { k: string; title: string; body: ReactNode; aside?: ReactNode }

export function Chapter({ id, n, eyebrow, title, intro, steps, scene, hud, side = 'right', stageLabel, tags, initial }: {
  id: string; n: string; eyebrow: string; title: string; intro: ReactNode;
  steps: ChapterStep[];
  scene: (p: number) => Partial<Scene>;
  hud?: (step: number, p: number) => ReactNode;
  side?: 'left' | 'right';
  stageLabel: string;
  tags?: ReactNode;
  initial?: Partial<Scene>;
}) {
  const api = useRef<StageRenderer | null>(null);
  const stepsRef = useRef<HTMLDivElement>(null);
  const [p, setP] = useState(0);
  const step = useProgress(stepsRef, steps.length, (v) => {
    api.current?.set(scene(v));
    setP((old) => (Math.abs(old - v) > 0.01 || v === 0 || v === 1 ? v : old));
  });
  const stageCol = (
    <div className={`lg:col-span-7 sticky top-14 lg:top-[12vh] z-20 lg:z-10 bg-bg h-[46vh] lg:h-[76vh] -mx-6 md:mx-0 ${side === 'right' ? 'lg:order-last' : ''}`}>
      <div className="stage-frame h-full md:rounded-[14px] rounded-none">
        <Stage api={api} initial={{ ...initial, ...scene(0) }} label={stageLabel} />
        <div className="absolute inset-0 pointer-events-none z-[2]">{hud?.(step, p)}</div>
        <div className="absolute left-3 bottom-3 z-[3] flex gap-1.5 flex-wrap">{tags}</div>
        <div className="absolute right-3 bottom-3 z-[3] hud hidden md:flex items-center gap-2">
          <span>{String(step + 1).padStart(2, '0')} / {String(steps.length).padStart(2, '0')}</span>
          <span className="w-16 h-px bg-line2 relative overflow-hidden"><span className="absolute inset-y-0 left-0 bg-ink" style={{ width: `${p * 100}%` }} /></span>
        </div>
      </div>
    </div>
  );
  return (
    <section id={id} className="relative py-24 md:py-36" aria-labelledby={`${id}-t`}>
      <div className="wrap">
        <div className="max-w-[980px]">
          <Eyebrow n={n}>{eyebrow}</Eyebrow>
          <ScrollWords as="h2" text={title} className="display h-section mt-6" />
          <div className="lede mt-7 max-w-[640px]" data-reveal>{intro}</div>
        </div>
        <div className="grid lg:grid-cols-12 gap-x-14 mt-16 md:mt-24">
          {stageCol}
          <div ref={stepsRef} className="lg:col-span-5 relative z-10 lg:z-20">
            {steps.map((s, i) => (
              <div key={s.k} id={`${id}-s${i}`} className="step min-h-[64vh] lg:min-h-[76vh] flex items-center" data-active={i === step}>
                <div className="py-10">
                  <div className="flex items-center gap-3 mb-5"><span className="step-bar" /><span className="num">{s.k}</span></div>
                  <h3 className="text-[26px] md:text-[32px] leading-[1.12] tracking-[-0.02em] font-[520] text-ink">{s.title}</h3>
                  <div className="text-[16px] md:text-[17px] leading-[1.6] text-mute mt-4 max-w-[460px]">{s.body}</div>
                  {s.aside && <div className="mt-6">{s.aside}</div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
