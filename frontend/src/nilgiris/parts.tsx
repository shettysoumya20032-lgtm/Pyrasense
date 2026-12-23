// Building blocks of the Nilgiris screen: species list, species card, clock, map buttons and the "about" sheet.
import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Compass, Crosshair, ExternalLink, House, Minus, Pause, Play, Plus, Rotate3d, Search, SlidersHorizontal, X } from 'lucide-react';
import { KIND_NAMES } from './region';
import { ACTIVE, GROUPS, NOT_SHOWN, SOURCES, SPECIES, STATUS, type GroupId, type Species } from './species';
import type { Pick, Status } from './view';
import { busy, says } from './wildlife';
import type { Mark } from './render/overlay';
import type { Quality } from './render/world';

export const BASE = `${import.meta.env.BASE_URL}nilgiris/`;
const ORDER = new Map(SPECIES.map((s, i) => [s.id, i]));
const SHORT: Record<GroupId | 'all', string> = { all: 'All', grazers: 'Grazers', hunters: 'Hunters', small: 'Small', monkeys: 'Monkeys', reptiles: 'Reptiles', birds: 'Birds' };

export const clock = (hour: number) => { const m = Math.floor(hour * 60 + 1e-6); return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
export const date = (day: number) => new Date(Date.UTC(2021, 0, day)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const metres = (v: number) => `${Math.round(v).toLocaleString('en-IN')} m`;

/** Head of a species, cut from the sheet that the map markers use too. */
export function Face({ id, size = 40 }: { id: string; size?: number }) {
  const i = ORDER.get(id) ?? 0;
  return <span aria-hidden className="block flex-none rounded-full bg-s3" style={{ width: size, height: size, backgroundImage: `url(${BASE}faces.webp)`, backgroundSize: '1000% 500%', backgroundPosition: `${((i % 10) / 9) * 100}% ${(Math.floor(i / 10) / 4) * 100}%` }} />;
}

// ------------------------------------------------------------------ species list

export const SpeciesList = memo(function SpeciesList({ group, onGroup, hour, chosen, onPick, onClose }: {
  group: GroupId | 'all'; onGroup: (g: GroupId | 'all') => void; /** whole hour, for who is awake */ hour: number; chosen: string | null; onPick: (s: Species) => void; onClose: () => void;
}) {
  const list = group === 'all' ? SPECIES : SPECIES.filter((s) => s.group === group);
  return (
    <section className="pointer-events-auto float-card flex flex-col min-h-0 h-full" aria-label="Animals of the Nilgiris">
      <header className="flex items-start gap-3 px-4 pt-3.5 pb-3 flex-none">
        <div className="flex-1">
          <h2 className="text-[16px] font-semibold leading-tight">Animals of the Nilgiris</h2>
          <p className="text-[12.5px] text-mute">{SPECIES.length} kinds, with the forest department’s names</p>
        </div>
        <button className="icon-btn !w-8 !h-8 flex-none" aria-label="Hide the list" onClick={onClose}><X size={15} /></button>
      </header>
      <div className="flex flex-wrap gap-1.5 px-4 pb-3 flex-none border-b border-white/[.07]" role="group" aria-label="Kind of animal">
        {(['all', ...Object.keys(GROUPS)] as (GroupId | 'all')[]).map((g) => (
          <button key={g} aria-pressed={group === g} aria-label={g === 'all' ? 'All animals' : GROUPS[g]} onClick={() => onGroup(g)}
            className={`h-7 px-2.5 rounded-full text-[12.5px] font-medium transition-colors ${group === g ? 'bg-accent text-accent-ink' : 'bg-white/[.06] text-mute hover:text-ink'}`}>{SHORT[g]}</button>
        ))}
      </div>
      <ul className="flex-1 overflow-auto scroll-thin py-1.5">
        {list.map((s) => {
          const up = busy(s.active, hour + 0.5) > 0.42;
          return (
            <li key={s.id} className="px-1.5">
              <button aria-current={chosen === s.id || undefined} onClick={() => onPick(s)}
                className={`w-full flex items-center gap-3 rounded-[12px] px-2.5 py-1.5 text-left transition-colors ${chosen === s.id ? 'bg-white/[.1]' : 'hover:bg-white/[.05]'}`}>
                <Face id={s.id} />
                <span className="flex-1 leading-tight">
                  <span className="block text-[13.5px] truncate">{s.en}</span>
                  <span className="block text-[12px] text-dim truncate" lang="ta">{s.ta}</span>
                </span>
                {/* what most of them do at this hour; the card says what the chosen one does */}
                {!up && chosen !== s.id && <span className="text-[11.5px] text-dim flex-none" title="Most of them rest at this hour">resting</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
});

// ------------------------------------------------------------------ search

export function Find({ places, onSpecies, onPlace }: { places: readonly Mark[]; onSpecies: (s: Species) => void; onPlace: (m: Mark) => void }) {
  const [q, setQ] = useState(''), [open, setOpen] = useState(false), [at, setAt] = useState(0);
  const w = q.trim().toLowerCase();
  const found = !w ? [] : [
    ...SPECIES.filter((s) => `${s.en} ${s.ta} ${s.sci} ${s.also ?? ''}`.toLowerCase().includes(w)).map((s) => ({ key: s.id, title: s.en, line: s.ta, ta: true, face: s.id, go: () => onSpecies(s) })),
    ...places.filter((m) => m.name.toLowerCase().includes(w) || (m.name === 'Ooty' && 'udhagamandalam'.includes(w))).map((m) => ({ key: m.kind + m.name, title: m.name, line: { town: 'Town', village: 'Village', peak: 'Peak', lake: 'Lake', reserve: 'Protected area' }[m.kind], ta: false, face: '', go: () => onPlace(m) })),
  ].slice(0, 8);
  const take = (i: number) => { const f = found[i]; if (!f) return; f.go(); setQ(''); setOpen(false); };
  return (
    <div className="relative w-[min(290px,calc(100vw-150px))]">
      <label className="flex items-center gap-2 h-9 px-3 rounded-full bg-white/[.05] border border-transparent focus-within:border-accent/60 focus-within:bg-white/[.08] transition-colors">
        <Search size={15} className="text-mute flex-none" aria-hidden />
        <input value={q} placeholder="Find an animal or a place" aria-label="Find an animal or a place" role="combobox" aria-expanded={open && found.length > 0} aria-controls="nil-found" aria-activedescendant={open && found[at] ? `nil-found-${at}` : undefined} autoComplete="off"
          className="bg-transparent outline-none w-full text-[13px] placeholder:text-dim"
          onChange={(e) => { setQ(e.target.value); setAt(0); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') take(at);
            else if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(found.length - 1, i + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(0, i - 1)); }
            else if (e.key === 'Escape') { setQ(''); setOpen(false); }
          }} />
      </label>
      {open && w && (
        <ul id="nil-found" role="listbox" className="absolute top-12 left-0 right-0 float-card !rounded-[14px] z-30 py-1">
          {found.map((f, i) => (
            <li key={f.key} id={`nil-found-${i}`} role="option" aria-selected={i === at}
              className={`flex items-center gap-2.5 px-3 py-1.5 cursor-pointer ${i === at ? 'bg-white/[.09]' : ''}`} onPointerEnter={() => setAt(i)} onPointerDown={(e) => { e.preventDefault(); take(i); }}>
              {f.face ? <Face id={f.face} size={28} /> : <span className="w-7 h-7 grid place-items-center text-dim"><Crosshair size={15} aria-hidden /></span>}
              <span className="flex-1 min-w-0 leading-tight">
                <span className="block text-[13px] truncate">{f.title}</span>
                <span className="block text-[12px] text-dim truncate" lang={f.ta ? 'ta' : undefined}>{f.line}</span>
              </span>
            </li>
          ))}
          {!found.length && <li className="px-3 py-2 text-[13px] text-mute">Nothing by that name here</li>}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ species card

export function SpeciesCard({ pick, live, near, following, which, only, onOnly, onFollow, onNext, onWake, onClose }: {
  pick: Pick; live: Status['chosen']; near: { name: string; km: number; way: string } | null; following: boolean; which: [number, number];
  only: boolean; onOnly: (v: boolean) => void; onFollow: () => void; onNext: () => void; onWake: () => void; onClose: () => void;
}) {
  const sp = pick.group.sp, who = pick.group.animals[pick.animal].look.who, n = pick.group.animals.length, [source, link] = SOURCES[sp.source];
  const asleep = !!live && (live.hidden || live.doing === 'resting' || live.doing === 'roosting');
  return (
    <section className="pointer-events-auto float-card flex flex-col min-h-0 max-h-full animate-fade-in" aria-label={sp.en}>
      <div className="relative flex-none hidden sm:block">
        <img key={sp.id} src={`${BASE}portraits/${sp.id}.webp`} width={640} height={400} alt="" className="block w-full aspect-[16/10] object-cover bg-s2" />
        <button className="icon-btn !w-8 !h-8 absolute top-2.5 right-2.5" aria-label={`Close ${sp.en}`} onClick={onClose}><X size={15} /></button>
      </div>
      <div className="flex-1 overflow-auto scroll-thin px-4 pt-3.5 pb-3">
        <div className="flex items-start gap-3">
          <span className="sm:hidden"><Face id={sp.id} size={44} /></span>
          <div className="flex-1">
            <h2 className="text-[19px] font-semibold leading-tight tracking-[-0.01em]">{sp.en}</h2>
            <p className="text-[14.5px] text-ink/90 leading-snug" lang="ta">{sp.ta}</p>
            <p className="text-[13px] text-dim italic">{sp.sci}</p>
          </div>
          <button className="icon-btn !w-8 !h-8 flex-none sm:hidden" aria-label={`Close ${sp.en}`} onClick={onClose}><X size={15} /></button>
        </div>

        {live && (
          <div className="mt-3 rounded-[12px] bg-white/[.05] px-3 py-2.5 text-[13px] leading-snug">
            {live.unusual && <p className="text-amber font-medium mb-0.5">Unusual movement: it has left its usual ground</p>}
            <p>
              <span className="font-medium">{live.hidden ? (sp.way === 'fly' || sp.way === 'soar' || sp.way === 'sit' ? 'Out of sight in the trees' : 'Out of sight, resting under cover') : says(live.doing, sp)}</span>
              {!live.hidden && live.speed > 0.25 && <span className="text-mute tnum">, {(live.speed * 3.6).toFixed(live.speed > 2.7 ? 0 : 1)} km/h</span>}
              {who && <span className="text-mute">, {who}</span>}{n > 1 && <span className="text-mute">, {n} together</span>}
            </p>
            <p className="text-mute">{KIND_NAMES[live.kind]}, {metres(live.alt)} above the sea</p>
            {near && <p className="text-mute">{near.km < 1 ? `Close to ${near.name}` : `${near.km < 10 ? near.km.toFixed(1) : Math.round(near.km)} km ${near.way} of ${near.name}`}</p>}
            {asleep && <button className="btn mt-2 !min-h-[30px] !px-3 !text-[12.5px]" onClick={onWake}>{live.hidden ? 'Skip to when it can be seen' : 'Skip to when it wakes'}</button>}
          </div>
        )}

        <p className="mt-3 text-[13.5px] text-mute leading-[1.55]">{sp.about}</p>

        <dl className="mt-3 grid grid-cols-[104px_1fr] gap-x-3 gap-y-1.5 text-[13px]">
          <dt className="text-dim">Red List status</dt><dd>{STATUS[sp.iucn]}</dd>
          <dt className="text-dim">Active</dt><dd>{ACTIVE[sp.active]}</dd>
          <dt className="text-dim">Height range</dt><dd className="tnum">{sp.alt[0].toLocaleString('en-IN')} to {metres(sp.alt[1])}</dd>
          <dt className="text-dim">Group here</dt><dd className="tnum">{sp.size[0] === sp.size[1] ? (sp.size[0] === 1 ? 'Alone' : `${sp.size[0]} animals`) : `${sp.size[0]} to ${sp.size[1]} animals`}{sp.lone ? ', some alone' : ''}</dd>
          {sp.also && <><dt className="text-dim">Also called</dt><dd>{sp.also}</dd></>}
          <dt className="text-dim">Source</dt><dd><a className="ulink text-accent" href={link} target="_blank" rel="noreferrer">{source}<ExternalLink size={12} className="inline ml-1 -mt-0.5" aria-label="(opens a new tab)" /></a></dd>
        </dl>
        <label className="mt-3 flex items-center gap-3 text-[13px] cursor-pointer">
          <span className="switch"><input type="checkbox" checked={only} onChange={(e) => onOnly(e.target.checked)} /><span className="track" /><span className="knob" /></span>
          Show only this species on the map
        </label>
      </div>
      <footer className="flex-none border-t border-white/[.07] px-3 py-2.5 flex items-center gap-2">
        <button className={`btn ${following ? '' : 'btn-primary'}`} onClick={onFollow}>{following ? 'Stop following' : 'Follow'}</button>
        <button className="btn" onClick={onNext} disabled={which[1] < 2}>Next group <ChevronRight size={14} aria-hidden /></button>
        <span className="ml-auto text-[12px] text-dim tnum whitespace-nowrap">{which[0]} of {which[1]}</span>
      </footer>
    </section>
  );
}

// ------------------------------------------------------------------ clock

export const RATES: [number, string, string][] = [[1, '1×', 'Real time'], [60, '60×', 'One minute every second'], [600, '600×', 'Ten minutes every second']];

/** Time of day: the track shows night, dawn and day in mid-March (sunrise about 06:25, sunset about 18:30). */
export function Clock({ hour, day, playing, rate, onPlay, onRate, onHour }: {
  hour: number; day: number; playing: boolean; rate: number; onPlay: () => void; onRate: (r: number) => void; onHour: (h: number) => void;
}) {
  const [drag, setDrag] = useState<number | null>(null), h = drag ?? hour, at = Math.max(0, RATES.findIndex((r) => r[0] === rate));
  return (
    <section className="pointer-events-auto float-card flex items-center gap-2.5 sm:gap-3.5 px-2.5 sm:px-3 h-[62px]" aria-label="Time of day">
      <button className="icon-btn flex-none" aria-label={playing ? 'Pause' : 'Play'} title={`${playing ? 'Pause' : 'Play'} (space)`} onClick={onPlay}>{playing ? <Pause size={16} /> : <Play size={16} />}</button>
      <div className="flex-none w-[52px] sm:w-[74px] leading-tight">
        <div className="font-mono text-[15px] tnum">{clock(h)}</div>
        <div className="text-[11.5px] text-dim whitespace-nowrap">{date(day)}</div>
      </div>
      <div className="flex-1 pt-1">
        <input type="range" className="day-range" min={0} max={1439} step={1} value={Math.round(h * 60)} aria-label="Time of day" aria-valuetext={clock(h)}
          onChange={(e) => { const v = +e.target.value / 60; setDrag(v); onHour(v); }} onPointerUp={() => setDrag(null)} onBlur={() => setDrag(null)} onKeyUp={() => setDrag(null)} />
        <div className="relative h-3.5 text-[10.5px] text-dim tnum select-none" aria-hidden>
          {[6, 12, 18].map((x) => <span key={x} className={`absolute -translate-x-1/2 ${x === 12 ? 'hidden sm:inline' : ''}`} style={{ left: `${(x / 24) * 100}%` }}>{clock(x)}</span>)}
        </div>
      </div>
      <div className="hw-seg flex-none !hidden sm:!inline-flex" role="radiogroup" aria-label="Speed">
        {RATES.map(([r, label, title]) => <button key={r} role="radio" aria-checked={rate === r} title={title} aria-label={title} onClick={() => onRate(r)}>{label}</button>)}
      </div>
      <button className="btn sm:hidden flex-none !px-0 w-[58px] tnum" aria-label={`Speed: ${RATES[at][2]}. Change it`} onClick={() => onRate(RATES[(at + 1) % RATES.length][0])}>{RATES[at][1]}</button>
    </section>
  );
}

// ------------------------------------------------------------------ map buttons

export function MapButtons({ needle, onNorth, onTilt, onZoom, onHome, names, pins, onNames, onPins, quality, onQuality }: {
  needle: React.RefObject<SVGSVGElement | null>; onNorth: () => void; onTilt: () => void; onZoom: (f: number) => void; onHome: () => void;
  names: boolean; pins: boolean; onNames: (v: boolean) => void; onPins: (v: boolean) => void; quality: Quality | null; onQuality: (q: Quality) => void;
}) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }, esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', away); window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc); };
  }, [open]);
  const toggle = (label: string, on: boolean, set: (v: boolean) => void) => (
    <label className="flex items-center justify-between gap-4 py-1.5 text-[13px] cursor-pointer">{label}
      <span className="switch"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /><span className="track" /><span className="knob" /></span>
    </label>
  );
  return (
    <div className="pointer-events-auto flex flex-col items-center gap-2.5">
      <button className="earth-btn" aria-label="Turn north up" title="Turn north up" onClick={onNorth}>
        <svg ref={needle} width="26" height="26" viewBox="-13 -13 26 26" aria-hidden>
          <path d="M0 -11 L4 0 L-4 0 Z" fill="var(--color-red)" /><path d="M0 11 L4 0 L-4 0 Z" fill="#d7dbe2" /><circle r="1.6" fill="#090f14" />
        </svg>
      </button>
      <button className="earth-btn hidden sm:grid" aria-label="Tilt the view" title="Look down or across" onClick={onTilt}><Rotate3d size={17} /></button>
      <div className="earth-stack hidden sm:flex">
        <button aria-label="Zoom in" onClick={() => onZoom(0.6)}><Plus size={17} /></button>
        <button aria-label="Zoom out" onClick={() => onZoom(1.7)}><Minus size={17} /></button>
      </div>
      <button className="earth-btn" aria-label="Show the whole district" title="Show the whole district" onClick={onHome}><House size={17} /></button>
      <div className="relative" ref={box}>
        <button className="earth-btn" aria-label="Display settings" title="Display settings" aria-expanded={open} onClick={() => setOpen((o) => !o)}><SlidersHorizontal size={16} /></button>
        {open && (
          <div className="absolute right-[52px] bottom-0 w-[236px] float-card !rounded-[16px] px-3.5 py-2.5 animate-fade-in">
            {toggle('Animal markers', pins, onPins)}
            {toggle('Place names', names, onNames)}
            <div className="pt-1.5 pb-1 text-[13px]">Picture quality</div>
            <div className="hw-seg w-full" role="radiogroup" aria-label="Picture quality">
              {(['low', 'medium', 'high'] as Quality[]).map((q) => <button key={q} role="radio" aria-checked={quality === q} className="flex-1 justify-center !px-1" onClick={() => onQuality(q)}>{q[0].toUpperCase() + q.slice(1)}</button>)}
            </div>
            <p className="text-[11.5px] text-dim leading-snug pt-2">Lower it if the view stutters. Sharpness also adapts by itself.</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ about

interface Credit { title: string; author: string; url: string; license: string; /** a vehicle, person or building of the fire view */ thing?: boolean }

export function About({ onClose }: { onClose: () => void }) {
  const [credits, setCredits] = useState<Credit[] | null>(null), first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let on = true;
    fetch(`${BASE}credits.json`).then((r) => (r.ok ? r.json() : [])).then((c: Credit[]) => { if (on) setCredits(c); }, () => {});
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }, back = document.activeElement as HTMLElement | null;
    window.addEventListener('keydown', esc, true);
    first.current?.focus();
    return () => { on = false; window.removeEventListener('keydown', esc, true); back?.focus?.(); };
  }, [onClose]);
  const part = (title: string, body: ReactNode) => <section className="mt-4"><h3 className="text-[14px] font-semibold">{title}</h3><div className="text-[13.5px] text-mute leading-[1.55] mt-0.5">{body}</div></section>;
  const out = (href: string, text: string) => <a className="ulink text-accent" href={href} target="_blank" rel="noreferrer">{text}</a>;
  const models = (thing: boolean) => (credits === null ? 'Loading the list…' : (
    <ul className="columns-1 sm:columns-2 gap-6 mt-1">
      {credits.filter((c) => !!c.thing === thing).map((c) => <li key={c.url} className="break-inside-avoid text-[12.5px] py-0.5">{out(c.url, c.title)} by {c.author}, {c.license}</li>)}
    </ul>
  ));
  return (
    <div className="absolute inset-0 z-40 bg-black/60 grid place-items-center p-4 animate-fade-in" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="About this view" className="float-card w-full max-w-[620px] max-h-[calc(100dvh-32px)] flex flex-col">
        <header className="flex items-center gap-3 px-5 pt-4 pb-3 border-b border-white/[.07]">
          <h2 className="flex-1 text-[18px] font-semibold">About this view</h2>
          <button ref={first} className="icon-btn !w-8 !h-8" aria-label="Close" onClick={onClose}><X size={15} /></button>
        </header>
        <div className="overflow-auto scroll-thin px-5 pb-5">
          {part('The landscape is real', <>Heights come from the Copernicus DEM (30 m), colours from cloud-free Sentinel-2 satellite pictures, and land cover from ESA WorldCover 2021. The district border, reserves, rivers and names come from OpenStreetMap. Forest types and the place of each tree are worked out from land cover, height and the satellite pictures; nobody mapped them tree by tree.</>)}
          {part('The animals are simulated', <>No animal here is a sighting, and the numbers are not a census. Groups are placed on ground that suits their species, follow a daily routine, and avoid towns. Every visit starts from the same simulated herds, so what you see can be found again.</>)}
          {part('Names and status', <>English and Tamil names follow the {out(SOURCES.atlas[1], 'Trek Tamilnadu Atlas')} of the Tamil Nadu Forest Department; species missing there use the {out(SOURCES.checklist[1], 'published checklist of Tamil Nadu’s mammals')} or the department’s {out(SOURCES.policy[1], 'policy note')}. The Tamil name of the King Cobra is common usage. Status is the IUCN Red List category.</>)}
          {part('Animals left out', NOT_SHOWN.replace(/^Not shown: /, ''))}
          {part('Data credits', <>© {out('https://www.openstreetmap.org/copyright', 'OpenStreetMap contributors')}. Contains modified Copernicus Sentinel data 2020 and 2024. Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved. © ESA WorldCover project 2021, contains modified Copernicus Sentinel data (2021) processed by the ESA WorldCover consortium. Skies, ground, bark and leaves: Poly Haven (CC0). Flames in the command centre’s 3D view: simulated flame footage by Unity Labs (CC0).</>)}
          {part('3D animal models', models(false))}
          {part('Vehicles, people and buildings in the command centre’s 3D view', models(true))}
          <p className="text-[12.5px] text-dim mt-3">All models are under the {out('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0 licence')} and were changed. The animals’ proportions, coats and posture were adapted to the species, and they were given new skeletons; vehicles, people and buildings were simplified, repainted and posed.</p>
        </div>
      </div>
    </div>
  );
}

/** Small round key hint in the opening message. */
export function Hint({ onClose }: { onClose: () => void }) {
  return (
    <div className="pointer-events-auto float-card !rounded-full flex items-center gap-3 h-11 pl-4 pr-1.5 text-[13px] text-mute animate-fade-in">
      <Compass size={15} className="flex-none text-dim" aria-hidden />
      <span>Drag to move, right-drag to turn, scroll to zoom. Click a marker to meet the animal.</span>
      <button className="icon-btn !w-8 !h-8 flex-none" aria-label="Hide this hint" onClick={onClose}><X size={14} /></button>
    </div>
  );
}
