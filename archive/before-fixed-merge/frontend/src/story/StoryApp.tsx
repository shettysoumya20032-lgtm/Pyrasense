import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import { Hero } from './sections/Hero';
import { Problem } from './sections/Problem';
import { Ecosystem } from './sections/Ecosystem';
import { EnvironmentChapter, PredictionChapter, ResourcesChapter, WildlifeChapter } from './sections/Chapters';
import { SimLab } from './sections/SimLab';
import { Workflow } from './sections/Workflow';
import { Architecture, CommandPreview, Finale } from './sections/Closing';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

const LINKS = [
  ['problem', 'Problem'], ['system', 'System'], ['wildlife', 'Wildlife'], ['environment', 'Terrain'],
  ['prediction', 'Prediction'], ['resources', 'Response'], ['simulation', 'Simulation'], ['workflow', 'Workflow'],
] as const;

export function Mark({ size = 22 }: { size?: number }) {
  // Contour rings around a signal point: terrain + sensing.
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path d="M12 3 C 17 3, 21 7, 21 12" fill="none" stroke="#ece8df" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M12 7 C 14.8 7, 17 9.2, 17 12" fill="none" stroke="#ece8df" strokeWidth="1.6" strokeLinecap="round" opacity=".7" />
      <path d="M3 12 C 3 17, 7 21, 12 21" fill="none" stroke="#ece8df" strokeWidth="1.6" strokeLinecap="round" opacity=".45" />
      <circle cx="12" cy="12" r="2.4" fill="#e27840" />
    </svg>
  );
}

function Nav() {
  const [solid, setSolid] = useState(false);
  const [active, setActive] = useState('');
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onScroll = () => {
      setSolid(window.scrollY > 40);
      const h = document.documentElement.scrollHeight - window.innerHeight;
      if (bar.current) bar.current.style.transform = `scaleX(${h > 0 ? window.scrollY / h : 0})`;
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) setActive(e.target.id); }), { rootMargin: '-45% 0px -50% 0px' });
    LINKS.forEach(([id]) => { const el = document.getElementById(id); if (el) io.observe(el); });
    return () => { window.removeEventListener('scroll', onScroll); io.disconnect(); };
  }, []);
  return (
    <header className="nav-shell fixed inset-x-0 top-0 z-50" data-solid={solid || open}>
      <div className="wrap h-14 flex items-center gap-6">
        <a href="#top" className="flex items-center gap-2.5" aria-label="PYRASENSE, back to top"><Mark /><span className="font-[640] tracking-[-0.03em] text-[15px]">PYRASENSE</span></a>
        <nav className="hidden xl:flex items-center gap-6 ml-6" aria-label="Sections">
          {LINKS.map(([id, l]) => <a key={id} href={`#${id}`} className="nav-link" aria-current={active === id}>{l}</a>)}
        </nav>
        <div className="flex-1" />
        <a href="#/command/control" className="btn btn-primary !rounded-full !min-h-9 hidden sm:inline-flex">Open command centre <ArrowUpRight size={14} /></a>
        <button className="icon-btn xl:hidden !bg-transparent !border-line2" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? <X size={16} /> : <Menu size={16} />}</button>
      </div>
      {open && (
        <nav className="xl:hidden wrap pb-6 grid grid-cols-2 gap-x-6 animate-fade-in" aria-label="Sections">
          {LINKS.map(([id, l]) => <a key={id} href={`#${id}`} onClick={() => setOpen(false)} className="py-3 border-b border-line text-[15px] text-mute hover:text-ink">{l}</a>)}
          <a href="#/command/control" className="btn btn-primary !rounded-full col-span-2 mt-5 sm:hidden">Open command centre</a>
        </nav>
      )}
      <div ref={bar} className="absolute left-0 right-0 bottom-0 h-px bg-ink/60 origin-left" style={{ transform: 'scaleX(0)' }} />
    </header>
  );
}

export default function StoryApp() {
  // Re-measure scroll triggers once fonts have loaded and changed line heights.
  useEffect(() => {
    document.fonts?.ready.then(() => ScrollTrigger.refresh());
    // Arriving with a section anchor (e.g. from the command centre footer link): go there.
    const h = window.location.hash;
    if (h.length > 1 && !h.startsWith('#/')) requestAnimationFrame(() => document.getElementById(h.slice(1))?.scrollIntoView());
  }, []);
  return (
    <div className="story">
      <a href="#problem" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] btn">Skip to content</a>
      <Nav />
      <main>
        <Hero />
        <Problem />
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
