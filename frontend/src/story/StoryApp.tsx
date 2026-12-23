import { SettingsButton } from '../components/Settings';
import { Brand } from '../components/Brand';
import { useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { Arrival } from './sections/Arrival';
import { scrollPos, setLenis } from './scroll';
import { Found } from './sections/Found';
import { Signs } from './sections/Signs';
import { Ecosystem } from './sections/Ecosystem';
import { EnvironmentChapter, PredictionChapter, ResourcesChapter, WildlifeChapter } from './sections/Chapters';
import { SimLab } from './sections/SimLab';
import { Workflow } from './sections/Workflow';
import { Architecture, CommandPreview, Finale } from './sections/Closing';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { gsap } from 'gsap';
import Lenis from 'lenis';
import { Stats } from './sections/Stats';

/**
 * Smooth scrolling for the story page only (Lenis, driven by GSAP's ticker so scroll-linked animations
 * stay in step). It is off with reduced motion, and never runs in the command centre, whose panels
 * scroll on their own. In-page links (#problem) glide to their section and move focus there;
 * app routes (#/command/...) are left alone.
 */
function useSmoothScroll() {
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const lenis = new Lenis({ autoRaf: false, lerp: 0.17, allowNestedScroll: true }) // (higher: closer behind the wheel);
    setLenis(lenis);
    lenis.on('scroll', ScrollTrigger.update);
    const tick = (time: number) => lenis.raf(time * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href^="#"]');
      const href = a?.getAttribute('href') ?? '';
      if (!href || href === '#' || href.startsWith('#/')) return;
      const el = document.getElementById(href.slice(1));
      if (!el) return;
      e.preventDefault();
      lenis.scrollTo(href === '#top' ? 0 : el, { duration: 1.1 }); // sections leave room for the bar themselves
      history.replaceState(null, '', href);
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
      el.focus({ preventScroll: true });
    };
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('click', onClick);
      gsap.ticker.remove(tick);
      gsap.ticker.lagSmoothing(500, 33);
      lenis.destroy();
      setLenis(null);
    };
  }, []);
}

const LINKS = [
  ['found', 'The fire'], ['problem', 'Signs'], ['system', 'System'], ['wildlife', 'Wildlife'], ['environment', 'Terrain'],
  ['prediction', 'Prediction'], ['resources', 'Response'], ['simulation', 'Simulation'], ['workflow', 'Workflow'],
] as const;

function Nav() {
  const [tone, setTone] = useState<'clear' | 'space' | 'night' | 'day'>('clear');
  const [active, setActive] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    // The bar takes its colours from whichever section is under it, and the page the colour of the one in the middle.
    // Where the sections are is measured when the page changes size, not while it scrolls.
    let raf = 0, list: { top: number; bottom: number; tone: 'space' | 'night' | 'day'; hue?: string }[] = [], hue = '', over = '';
    const measure = () => {
      const y = window.scrollY;
      list = [...document.querySelectorAll<HTMLElement>('section[data-tone], footer[data-tone]')].map((el) => { const r = el.getBoundingClientRect(); return { top: r.top + y, bottom: r.bottom + y, tone: el.dataset.tone as 'space' | 'night' | 'day', hue: el.dataset.hue }; });
    };
    const read = () => {
      raf = 0;
      const y = scrollPos(), mid = y + window.innerHeight * 0.55;
      let t: 'clear' | 'space' | 'night' | 'day' = 'space';
      for (const s of list) if (s.top <= y + 30 && s.bottom > y + 30) t = s.tone;
      if (t === 'space' && y < 40) t = 'clear';
      setTone(t);
      const i = list.findIndex((s) => s.top <= mid && s.bottom > mid);
      // over a dark section the page takes the colour of the light one that can still be seen next to it
      const h = i < 0 ? undefined : list[i].hue ?? (list[i].top > y ? list[i - 1] : list[i + 1])?.hue;
      if (h && h !== hue) { hue = h; document.documentElement.dataset.hue = h; for (const el of document.querySelectorAll<HTMLElement>('[data-tint]')) el.dataset.tint = h; }
      if (t !== over) { over = t; document.documentElement.dataset.over = t; }
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(read); };
    const again = () => { measure(); onScroll(); };
    measure();
    read();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', again);
    const size = new ResizeObserver(again), main = document.querySelector('main');
    if (main) size.observe(main);
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) setActive(e.target.id); }), { rootMargin: '-45% 0px -50% 0px' });
    LINKS.forEach(([id]) => { const el = document.getElementById(id); if (el) io.observe(el); });
    return () => { cancelAnimationFrame(raf); delete document.documentElement.dataset.over; delete document.documentElement.dataset.hue; window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', again); size.disconnect(); io.disconnect(); };
  }, []);
  return (
    <header className="bar" data-tint="ember" data-open={open} data-over={open && tone === 'clear' ? 'space' : tone}>
      <div className="wrap h-[52px] flex items-center gap-6">
        <a href="#top" className="flex items-center gap-2.5 min-h-8" aria-label="PYRASENSE, back to top"><Brand /></a>
        <div className="flex-1" />
        <nav className="hidden xl:flex items-center gap-7" aria-label="Sections">
          {LINKS.map(([id, l]) => <a key={id} href={`#${id}`} className="bar-link" aria-current={active === id}>{l}</a>)}
        </nav>
        <SettingsButton where="story" />
        <a href="#/command/control" className="bar-cta at-top">Command centre</a>
        <button className="bar-menu xl:hidden" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? <X size={18} /> : <Menu size={18} />}</button>
      </div>
      {open && (
        <nav className="xl:hidden wrap pb-6 pt-2 grid gap-x-6" aria-label="Sections">
          {LINKS.map(([id, l]) => <a key={id} href={`#${id}`} onClick={() => setOpen(false)} className="bar-row">{l}</a>)}
          <a href="#/command/control" className="bar-cta at-foot">Open the command centre</a>
        </nav>
      )}
    </header>
  );
}

export default function StoryApp() {
  useSmoothScroll();
  // Re-measure scroll triggers once fonts have loaded and changed line heights.
  useEffect(() => {
    document.fonts?.ready.then(() => ScrollTrigger.refresh());
    // Arriving with a section anchor (e.g. from the command centre footer link): go there.
    const h = window.location.hash;
    if (h.length > 1 && !h.startsWith('#/')) requestAnimationFrame(() => document.getElementById(h.slice(1))?.scrollIntoView());
  }, []);
  return (
    <div className="story">
      <div className="tint" data-tint="ember" aria-hidden />
      <a href="#found" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] btn">Skip to content</a>
      <Nav />
      <main>
        <Arrival />
        <Found />
        <Signs />
        <Stats />
        <Ecosystem />
        <WildlifeChapter />
        <EnvironmentChapter />
        <PredictionChapter />
        <ResourcesChapter />
        <SimLab />
        <Workflow />
        <CommandPreview />
        <Architecture />
      </main>
      <Finale />
    </div>
  );
}
