// The Nilgiris in 3D with all its larger wild animals. The landscape is real, the animals are simulated.
// This component holds the panels and tells the view what to do; everything that is drawn lives in view.ts.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Info, LayoutDashboard, PawPrint } from 'lucide-react';
import { EarthBar } from '../components/layout/Brand';
import { SettingsButton } from '../components/Settings';
import { webglAvailable } from '../utils/webgl';
import { C } from '../theme';
import { About, BASE, Clock, Face, Find, Hint, MapButtons, SpeciesCard, SpeciesList } from './parts';
import { byId, SPECIES, type GroupId, type Species } from './species';
import { FIRST_DAY, NilgirisView, type Pick, type Status } from './view';
import type { Mark } from './render/overlay';
import type { Quality } from './render/world';
import { DAY } from './wildlife';

type Phase = { kind: 'loading'; done: number } | { kind: 'ready' } | { kind: 'failed'; why: 'webgl' | 'lost' | 'files' };
const START = 8.4 * 3600;
const KEY = 'pyrasense.nilgiris.quality';
const stored = (): Quality | undefined => { try { const q = localStorage.getItem(KEY); return q === 'low' || q === 'medium' || q === 'high' ? q : undefined; } catch { return undefined; } };
/** #/nilgiris/elephant opens with that animal. */
const asked = () => byId.get(window.location.hash.split('/')[2] ?? '') ?? null;
const wide = () => window.innerWidth >= 1024;

export default function Nilgiris() {
  const host = useRef<HTMLDivElement>(null), view = useRef<NilgirisView | null>(null), needle = useRef<SVGSVGElement>(null), free = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading', done: 0 });
  const [run, setRun] = useState(0), [quality, setQuality] = useState<Quality | undefined>(stored), [drawn, setDrawn] = useState<Quality | null>(null);
  const [status, setStatus] = useState<Status | null>(null), [places, setPlaces] = useState<readonly Mark[]>([]);
  const [pick, setPick] = useState<Pick | null>(null), [following, setFollowing] = useState(false);
  const [group, setGroup] = useState<GroupId | 'all'>('all'), [only, setOnly] = useState(false);
  const [playing, setPlaying] = useState(true), [rate, setRate] = useState(1), [names, setNames] = useState(true), [pins, setPins] = useState(true);
  const [list, setList] = useState(wide), [about, setAbout] = useState(false), [hint, setHint] = useState(true);
  // carried over when the view is built again (other picture quality, or a lost graphics context)
  const kept = useRef<{ time: number; view: NilgirisView['orbit']['now']; group: number; animal: number; following: boolean } | null>(null);
  const now = useRef({ playing, rate, names, pins, pick, following });
  now.current = { playing, rate, names, pins, pick, following };

  const choose = useCallback((p: Pick | null, fly = true) => {
    const v = view.current;
    setPick(p); setHint(false);
    if (!p) setOnly(false);
    window.history.replaceState(null, '', p ? `#/nilgiris/${p.group.sp.id}` : '#/nilgiris');
    v?.choose(p, fly);
  }, []);
  const show = useCallback((s: Species) => {
    const p = view.current?.best(s.id);
    if (p) { choose(p); if (!wide()) setList(false); }
  }, [choose]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    if (!webglAvailable()) { setPhase({ kind: 'failed', why: 'webgl' }); return; }
    // made here and not in JSX: a canvas whose graphics context was released cannot be used a second time
    const canvas = document.createElement('canvas'), flat = document.createElement('canvas');
    canvas.className = 'absolute inset-0 h-full w-full touch-none outline-none'; flat.className = 'absolute inset-0 h-full w-full pointer-events-none';
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', 'The Nilgiris in 3D. Arrow keys move, Q and E turn, plus and minus zoom. The list of animals takes you to each of them.');
    flat.setAttribute('aria-hidden', 'true');
    el.append(canvas, flat);
    const old = kept.current;
    let v: NilgirisView, on = true, shown = -1;
    try {
      v = new NilgirisView(canvas, flat, { base: BASE, quality, time: old?.time ?? START, view: old?.view, still: window.matchMedia('(prefers-reduced-motion: reduce)').matches, onLost: () => { if (on) setPhase({ kind: 'failed', why: 'lost' }); } });
    } catch { setPhase({ kind: 'failed', why: 'webgl' }); canvas.remove(); flat.remove(); return; }
    setPhase({ kind: 'loading', done: 0 }); setDrawn(v.world.quality);
    v.onPick = (p) => choose(p);
    v.onStatus = setStatus;
    v.onFollow = setFollowing;
    v.onTurn = (a, tilt) => { if (needle.current) needle.current.style.transform = `rotate(${-a}deg) rotateX(${(90 - Math.max(0, -tilt)) * 0.55}deg)`; };
    v.load((k) => { const q = Math.round(k * 50) / 50; if (on && q !== shown) { shown = q; setPhase({ kind: 'loading', done: q }); } }).then(() => {
      if (!on || !v.orbit) return;
      view.current = v;
      if (import.meta.env.DEV) Object.assign(window, { nilgiris: v }); // for the browser's console
      const n = now.current;
      v.playing = n.playing; v.rate = n.rate; v.names = n.names; v.pins = n.pins;
      setPlaces(v.places); setPhase({ kind: 'ready' });
      if (old && old.group >= 0) { const p = { group: v.wild.groups[old.group], animal: old.animal }; setPick(p); v.choose(p, old.following); } else {
        const s = asked();
        if (s) window.setTimeout(() => { if (on && !now.current.pick) { const p = v.best(s.id); if (p) choose(p); } }, 700);
      }
    }, () => { if (on) setPhase({ kind: 'failed', why: 'files' }); });
    return () => {
      on = false;
      const n = now.current;
      if (v.orbit) kept.current = { time: v.time, view: { ...v.orbit.now }, group: n.pick?.group.id ?? -1, animal: n.pick?.animal ?? 0, following: n.following };
      view.current = null;
      v.dispose(); canvas.remove(); flat.remove();
    };
  }, [run, quality, choose]);

  // the camera looks at the middle of what the panels leave free
  useEffect(() => {
    const el = free.current;
    if (!el) return;
    const fit = () => { const b = el.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight; if (b.width > 40 && b.height > 40) view.current?.open(b.left / W, b.top / H, b.right / W, b.bottom / H); };
    const watch = new ResizeObserver(fit);
    watch.observe(el); fit();
    return () => watch.disconnect();
  }, [phase.kind]);

  // what the panels change
  useEffect(() => { const v = view.current; if (v) { v.playing = playing; v.rate = rate; v.names = names; v.pins = pins; } }, [playing, rate, names, pins, phase.kind]);
  const alone = only && pick ? pick.group.sp.id : null;
  useEffect(() => {
    view.current?.filter(alone ? new Set([alone]) : group === 'all' ? null : new Set(SPECIES.filter((s) => s.group === group).map((s) => s.id)));
  }, [group, alone, phase.kind]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || t.closest('input:not([type=range]):not([type=checkbox]), textarea, [role=dialog]')) return;
      if (e.key === ' ' && !t.closest('button, a, input')) { e.preventDefault(); setPlaying((p) => !p); }
      if (e.key === 'Escape' && now.current.pick) choose(null);
    };
    const hash = () => { const s = asked(); if (s && s.id !== now.current.pick?.group.sp.id) show(s); };
    window.addEventListener('keydown', key); window.addEventListener('hashchange', hash);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('hashchange', hash); };
  }, [choose, show]);

  const hour = status?.hour ?? START / 3600, day = status?.day ?? FIRST_DAY, live = pick ? status?.chosen ?? null : null;
  const which = useMemo<[number, number]>(() => { const all = view.current?.wild.groups.filter((g) => g.sp === pick?.group.sp) ?? []; return [pick ? all.indexOf(pick.group) + 1 : 0, all.length]; }, [pick]);
  const near = live && pick ? view.current?.nearest(pick) ?? null : null;
  const closeAbout = useCallback(() => setAbout(false), []), closeList = useCallback(() => setList(false), []);
  const setHour = (h: number) => { const v = view.current; if (v) v.setTime(Math.floor(v.time / DAY) * DAY + h * 3600); };
  const wake = () => { const v = view.current, t = v && pick ? v.awake(pick) : null; if (v && t !== null) { v.setTime(t); if (following) v.follow(true); } };
  const pickQuality = (q: Quality) => { try { localStorage.setItem(KEY, q); } catch { /* private window */ } setQuality(q); };
  const ready = phase.kind === 'ready';

  return (
    <main className="relative h-[100dvh] overflow-hidden bg-bg select-none">
      <h1 className="sr-only">Wild animals of the Nilgiris in 3D, simulated</h1>
      <div ref={host} className={`absolute inset-0 transition-opacity duration-300 ${ready ? 'opacity-100' : 'opacity-0'}`} />
      {!ready && <Curtain phase={phase} onRetry={() => setRun((r) => r + 1)} />}

      <div className="absolute inset-0 z-10 flex flex-col gap-2 sm:gap-2.5 p-2 sm:p-2.5 pointer-events-none">
        <header className="relative z-30 flex-none flex items-center gap-2">
          <div className="pointer-events-auto"><EarthBar><Find places={places} onSpecies={show} onPlace={(m) => { choose(null); view.current?.visit(m); }} /></EarthBar></div>
          <div className="flex-1" />
          <div className="pointer-events-auto float-card !rounded-full flex items-center gap-1.5 h-12 pl-3 pr-1.5 whitespace-nowrap">
            <span className="chip hidden md:inline-flex" style={{ color: C.amber }}><span className="dot" />Real landscape, simulated animals</span>
            <SettingsButton where="command" />
            <button className="icon-btn" aria-label="About this view" title="About this view" onClick={() => setAbout(true)}><Info size={16} /></button>
            <a className="btn !px-3" href="#/command"><LayoutDashboard size={15} aria-hidden /><span className="hidden lg:inline">Command centre</span><span className="sr-only lg:hidden">Command centre</span></a>
          </div>
        </header>

        <div className="relative flex-1 min-h-0 flex gap-2.5">
          {list && <div className="absolute inset-0 z-20 lg:static lg:w-[316px] lg:flex-none"><SpeciesList group={group} onGroup={setGroup} hour={Math.floor(hour)} chosen={pick?.group.sp.id ?? null} onPick={show} onClose={closeList} /></div>}
          <div className="relative flex-1 min-w-0 flex flex-col gap-2 sm:gap-2.5">
            {!list && (
              <button className="pointer-events-auto absolute top-0 left-0 z-10 float-card !rounded-full flex items-center gap-2 h-11 pl-2 pr-4 text-[13px] font-medium" onClick={() => setList(true)}>
                <span className="w-8 h-8 rounded-full grid place-items-center bg-s2 text-mute"><PawPrint size={15} aria-hidden /></span>{SPECIES.length} animals
              </button>
            )}
            <div className="relative flex-1 min-h-0 flex flex-col sm:flex-row gap-2.5">
              <div ref={free} className="flex-1 min-w-0 min-h-0" />
              {pick && (
                <div className="flex-none max-h-[52%] sm:max-h-full sm:w-[336px] flex flex-col justify-end sm:justify-start">
                  <SpeciesCard pick={pick} live={live} near={near} following={following} which={which} only={only} onOnly={setOnly} onClose={() => choose(null)}
                    onFollow={() => view.current?.follow(!following)} onNext={() => { const v = view.current; if (v) choose(v.next(pick)); }} onWake={wake} />
                </div>
              )}
              <div className={`flex-none self-end ${pick ? 'hidden sm:block' : 'absolute right-0 bottom-0 sm:static'}`}>
                <MapButtons needle={needle} names={names} pins={pins} onNames={setNames} onPins={setPins} quality={drawn} onQuality={pickQuality}
                  onNorth={() => view.current?.north()} onTilt={() => view.current?.tilt()} onZoom={(f) => view.current?.zoom(f)} onHome={() => { choose(null); view.current?.home(); }} />
              </div>
            </div>
            {ready && hint && !pick && <div className="hidden md:flex justify-center"><Hint onClose={() => setHint(false)} /></div>}
            <div className="flex-none w-full max-w-[760px] mx-auto"><Clock hour={hour} day={day} playing={playing} rate={rate} onPlay={() => setPlaying((q) => !q)} onRate={(r) => { setRate(r); setPlaying(true); }} onHour={setHour} /></div>
          </div>
        </div>

        <footer className="earth-status flex-none flex items-center gap-4 h-4 px-1 whitespace-nowrap overflow-hidden">
          <span className="truncate text-white/60">© OpenStreetMap contributors, Copernicus DEM and Sentinel-2, ESA WorldCover</span>
          <span className="flex-1" />
          {status && <span className="coord hidden md:inline">{status.lat.toFixed(4)}° N {status.lon.toFixed(4)}° E, eye at {Math.round(status.alt).toLocaleString('en-IN')} m</span>}
        </footer>
      </div>
      {about && <About onClose={closeAbout} />}
    </main>
  );
}

/** Before the first picture: progress, or what went wrong and what to do about it. */
function Curtain({ phase, onRetry }: { phase: Exclude<Phase, { kind: 'ready' }>; onRetry: () => void }) {
  const failed = phase.kind === 'failed';
  const text = !failed ? null : {
    webgl: ['This browser cannot draw the 3D view', 'It needs WebGL 2. Update the browser, or turn on hardware acceleration in its settings, then try again.'],
    lost: ['The 3D view stopped', 'The graphics card was reset or ran out of memory. Start the view again; your place and time are kept.'],
    files: ['The landscape could not be loaded', 'Check that the site’s nilgiris folder is there and that you are online, then try again.'],
  }[phase.why];
  return (
    <div className="absolute inset-0 grid place-items-center">
      <img src={`${BASE}poster.webp`} alt="" className="absolute inset-0 w-full h-full object-cover opacity-45" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
      <div className="relative float-card px-6 py-5 w-[min(420px,calc(100vw-32px))] text-center" role={failed ? 'alert' : 'status'}>
        {failed && text ? (
          <>
            <h2 className="text-[17px] font-semibold">{text[0]}</h2>
            <p className="text-[13.5px] text-mute mt-1">{text[1]}</p>
            <button className="btn btn-primary mt-4" onClick={onRetry}>Try again</button>
          </>
        ) : (
          <>
            <div className="flex justify-center -space-x-2 mb-3" aria-hidden>{['elephant', 'tiger', 'tahr', 'langur_nilgiri', 'hornbill_great'].map((id) => <span key={id} className="rounded-full ring-2 ring-s1"><Face id={id} size={38} /></span>)}</div>
            <div className="text-[15px] font-semibold">Loading the Nilgiris</div>
            <div className="text-[13px] text-mute">Terrain, forest and {SPECIES.length} kinds of animals</div>
            <div className="mt-4 h-1.5 rounded-full bg-white/10 overflow-hidden"><div className="h-full bg-accent rounded-full transition-[width] duration-200" style={{ width: `${Math.round((phase.kind === 'loading' ? phase.done : 0) * 100)}%` }} /></div>
          </>
        )}
      </div>
    </div>
  );
}
