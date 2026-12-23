import { useId, useMemo, useRef } from 'react';
import { gsap } from 'gsap';
import { useGSAP } from '@gsap/react';
import { ArrowDown, ArrowRight } from 'lucide-react';
import { BlurWords } from '../kit';

/* Procedural Nilgiris ridgelines: layered hills with a forest canopy edge.
   Generated, not a photo, so it weighs a few kilobytes and never fails to load. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export const RIDGE_COLORS = ['#3c4741', '#313c36', '#28322c', '#1e2722', '#161e19', '#0f1512', '#090d0b'];
const FOG = [0.34, 0.27, 0.2, 0.13, 0.08, 0.04, 0];

export function useRidges(seed = 7, w = 1600, h = 900) {
  return useMemo(() => RIDGE_COLORS.map((_, i) => {
    const r = rng(seed * 97 + i * 31);
    const base = h * (0.4 + i * 0.072);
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
  }), [seed, w, h]);
}

/** One ridge layer with an atmospheric haze gradient (lighter at the crest). */
export function Ridge({ d, i, colors = RIDGE_COLORS, haze = '#8a948b' }: { d: string; i: number; colors?: string[]; haze?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" className="w-full h-full" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset={`${38 + i * 6}%`} stopColor={haze} stopOpacity={FOG[i]} />
          <stop offset={`${52 + i * 5}%`} stopColor={colors[i]} stopOpacity="1" />
          <stop offset="100%" stopColor="#070907" />
        </linearGradient>
      </defs>
      <path d={d} fill={colors[i]} />
      <path d={d} fill={`url(#${id})`} />
    </svg>
  );
}

export function Hero() {
  const root = useRef<HTMLElement>(null);
  const ridges = useRidges(7);

  useGSAP(() => {
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const tl = gsap.timeline({ scrollTrigger: { trigger: root.current, start: 'top top', end: 'bottom top', scrub: 0.4 } });
      gsap.utils.toArray<HTMLElement>('[data-depth]').forEach((el) => {
        tl.to(el, { yPercent: Number(el.dataset.depth), ease: 'none' }, 0);
      });
      tl.to('[data-hero-copy]', { y: -80, opacity: 0, ease: 'none' }, 0);
      tl.to('[data-wordmark]', { yPercent: 38, scale: 1.04, opacity: 0.25, ease: 'none' }, 0);
      gsap.from('[data-ridge]', { yPercent: 6, opacity: 0, duration: 2.2, ease: 'expo.out', stagger: 0.08 });
      gsap.from('[data-wordmark]', { yPercent: 12, opacity: 0, filter: 'blur(14px)', duration: 2.4, ease: 'expo.out', delay: 0.25 });
    });
    return () => mm.revert();
  }, { scope: root });

  const layer = (i: number) => (
    <div key={i} data-ridge data-depth={(6 - i) * 4.5} className="absolute inset-0 will-change-transform">
      <Ridge d={ridges[i]} i={i} />
    </div>
  );

  return (
    <section ref={root} id="top" className="relative h-[100svh] min-h-[680px] overflow-hidden" aria-label="PYRASENSE">
      {/* Sky: pre-dawn, with a low warm glow behind the far ridges */}
      <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg, #070908 0%, #0e1412 38%, #1c2420 58%, #2a2c24 70%, #141814 100%)' }} />
      <div data-depth="34" className="absolute inset-0" style={{ background: 'radial-gradient(60% 34% at 72% 58%, rgba(228,168,74,.16), transparent 70%)' }} />
      {[0, 1].map(layer)}

      {/* Wordmark sits between ridge layers so the near hills pass in front of it */}
      <div data-wordmark className="absolute inset-x-0 top-[27%] md:top-[25%] flex justify-center select-none" aria-hidden>
        <span className="h-hero font-[640] tracking-[-0.055em] leading-none"
          style={{ backgroundImage: 'linear-gradient(180deg, #f3efe6 0%, #d7d3c8 55%, rgba(215,211,200,.0) 100%)', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }}>
          PYRASENSE
        </span>
      </div>

      {[2, 3].map(layer)}
      <div data-depth="12" className="absolute inset-x-[-10%] top-[52%] h-[22%] fog opacity-60" style={{ background: 'radial-gradient(50% 50% at 50% 50%, rgba(200,206,196,.16), transparent 70%)', filter: 'blur(18px)' }} />
      {[4, 5].map(layer)}
      <div data-depth="6" className="absolute inset-x-[-10%] top-[66%] h-[20%] fog fog-2 opacity-70" style={{ background: 'radial-gradient(50% 50% at 40% 50%, rgba(200,206,196,.12), transparent 70%)', filter: 'blur(22px)' }} />

      {/* Sparse sensors on the mid ridge: cyan, and one amber signal */}
      <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden data-depth="14">
        {[[300, 492], [610, 478], [1010, 470], [1330, 486]].map(([x, y], i) => (
          <g key={i}><circle cx={x} cy={y} r="2.2" fill="#62c6d3" /><circle cx={x} cy={y} r="9" fill="none" stroke="rgba(98,198,211,.35)" /></g>
        ))}
        <circle cx="1160" cy="462" r="2.6" fill="#e4a84a" />
        <circle cx="1160" cy="462" r="14" fill="none" stroke="rgba(228,168,74,.45)">
          <animate attributeName="r" values="6;22" dur="2.8s" repeatCount="indefinite" />
          <animate attributeName="opacity" values="1;0" dur="2.8s" repeatCount="indefinite" />
        </circle>
      </svg>
      {layer(6)}
      <div className="absolute inset-x-0 bottom-0 h-[50%]" style={{ background: 'linear-gradient(180deg, transparent, rgba(10,11,10,.7) 45%, #0a0b0a 92%)' }} />

      <div data-hero-copy className="absolute inset-x-0 bottom-0 pb-14 md:pb-16">
        <div className="wrap grid md:grid-cols-12 gap-8 items-end">
          <div className="md:col-span-7">
            <p className="eyebrow animate-rise" style={{ animationDelay: '.5s' }}>AI-powered wildfire intelligence</p>
            <BlurWords as="h1" text="See the signals before the flames." delay={0.7} className="display italic text-[44px] md:text-[72px] lg:text-[84px] mt-5 text-ink" />
          </div>
          <div className="md:col-span-5 md:pl-6">
            <p className="text-[16px] md:text-[17px] leading-[1.6] text-mute animate-rise" style={{ animationDelay: '1.2s' }}>
              Turning wildlife behaviour, environmental observations and geospatial analysis into wildfire early-warning insight that an operator can check, question and act on.
            </p>
            <div className="flex flex-wrap gap-3 mt-7 animate-rise" style={{ animationDelay: '1.4s' }}>
              <a href="#system" className="btn btn-primary !min-h-11 !px-5 !rounded-full">Explore PYRASENSE <ArrowRight size={15} /></a>
              <a href="#workflow" className="btn !min-h-11 !px-5 !rounded-full !bg-transparent">See how it works</a>
            </div>
          </div>
        </div>
      </div>

      <a href="#problem" className="scroll-cue absolute left-1/2 -translate-x-1/2 bottom-4 hidden md:flex flex-col items-center gap-2 text-dim hover:text-ink transition-colors" aria-label="Scroll to the next section">
        <span className="block w-px h-9 bg-current" />
        <ArrowDown size={12} />
      </a>
      <div className="absolute top-20 right-6 md:right-12 hud text-right hidden md:block animate-rise" style={{ animationDelay: '1.6s' }}>
        <div>11.50° N · 76.46° E</div>
        <div className="text-dim">Nilgiris study area · 6.4 × 6.4 km</div>
      </div>
    </section>
  );
}
