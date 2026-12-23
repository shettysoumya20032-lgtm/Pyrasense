import { useEffect, useRef, useState } from 'react';
import {
  Activity, Bell, Database, Flame, FlaskConical, Info, Map as MapIcon, PawPrint, Truck, User, X, CircleCheck, TriangleExclamationPoint,
} from 'lucide-react';
import { APP_NAME, GRID, NOW_INDEX } from '../../config';
import { useStore } from '../../state/store';
import { useSim } from '../../sim/SimProvider';
import { ist } from '../../modes/Simulation';
import type { ModeId } from '../../types';
import { fmtHour } from '../../utils/format';
import { sourceInfo } from '../../services/source';
import { C, RISK_COLOR, STATE } from '../../theme';

export const MODE_META: { id: ModeId; label: string; short: string; icon: typeof MapIcon; key: string }[] = [
  { id: 'control', label: 'Mission control', short: 'Control', icon: MapIcon, key: '1' },
  { id: 'wildlife', label: 'Wildlife early warning', short: 'Wildlife', icon: PawPrint, key: '2' },
  { id: 'fire', label: 'Fire intelligence', short: 'Fire', icon: Flame, key: '3' },
  { id: 'resources', label: 'Resource command', short: 'Units', icon: Truck, key: '4' },
  { id: 'scenario', label: 'Scenario lab', short: 'Scenario', icon: FlaskConical, key: '5' },
  { id: 'simulation', label: 'Live simulation', short: 'Simulate', icon: Activity, key: '6' },
  { id: 'data', label: 'Data and system health', short: 'Data', icon: Database, key: '7' },
];

export function Logo({ size = 22 }: { size?: number }) {
  // Same mark as the story site: contour rings around a signal point.
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <path d="M12 3 C 17 3, 21 7, 21 12" fill="none" stroke="#ece8df" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M12 7 C 14.8 7, 17 9.2, 17 12" fill="none" stroke="#ece8df" strokeWidth="1.6" strokeLinecap="round" opacity=".7" />
      <path d="M3 12 C 3 17, 7 21, 12 21" fill="none" stroke="#ece8df" strokeWidth="1.6" strokeLinecap="round" opacity=".45" />
      <circle cx="12" cy="12" r="2.4" fill="#e27840" />
    </svg>
  );
}

export function TopBar() {
  const { hour, anomalies, setMode, setSelectedAnomalyId, setShowGuide, devices, mode } = useStore();
  const simFrame = useSim().frame;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  const alerts = [
    ...anomalies.filter((a) => a.state !== 'dismissed').map((a) => ({ id: a.id, text: a.title, state: a.state, at: a.last_seen_utc })),
  ];
  const silent = devices.filter((d) => d.status === 'no_response').length;
  const src = sourceInfo();
  const realLandscape = src.kind === 'database' && src.terrainReal;
  const replay = hour !== NOW_INDEX;

  return (
    <header className="h-12 flex items-center gap-3 px-3 border-b border-line bg-s1 relative z-30">
      <a href="#/" className="flex items-center gap-2 pr-2 flex-none rounded-[6px] focus-visible:outline-2" title="Back to the PYRASENSE overview">
        <Logo />
        <span className="font-semibold tracking-[0.02em] text-[14px]">{APP_NAME}</span>
      </a>
      <span className="hidden md:inline text-mute text-[13px] border-l border-line pl-3">{GRID.regionLabel}</span>
      {realLandscape ? (
        <span className="chip ml-1 flex-none" style={{ color: C.amber }} title={`From the database (${src.dbFile}): terrain, land cover and weather are real public data. Wildlife, cameras, fires and units are simulated.`}>
          <span className="dot" /> <span className="hidden sm:inline">REAL LANDSCAPE · SIMULATED EVENTS</span><span className="sm:hidden">SIMULATED</span>
        </span>
      ) : (
        <span className="chip ml-1 flex-none" style={{ color: C.amber }} title={src.reason ? `Built-in demo data: ${src.reason}` : 'Every value on screen is synthetic demonstration data'}>
          <span className="dot" /> <span className="hidden sm:inline">UI DEMO · SIMULATED DATA</span><span className="sm:hidden">SIMULATED</span>
        </span>
      )}
      <div className="flex-1" />
      {mode === 'simulation' ? (
        <div className="hidden sm:flex flex-col items-end leading-tight">
          <span className="font-mono text-[12px] text-ink">{simFrame ? `${ist(simFrame.utc)} IST` : 'Not running'}</span>
          <span className="text-[11px] text-dim">Simulation clock</span>
        </div>
      ) : (
        <div className="hidden sm:flex flex-col items-end leading-tight">
          <span className="font-mono text-[12px] text-ink">{fmtHour(hour)} UTC</span>
          <span className="text-[11px] text-dim">{replay ? (hour > NOW_INDEX ? 'Forecast window (simulated)' : 'Replay') : 'Scenario now'}</span>
        </div>
      )}
      <button className="icon-btn" aria-label="How to read this map" onClick={() => setShowGuide(true)}><Info size={16} /></button>
      <div className="relative" ref={ref}>
        <button className="icon-btn relative" aria-label={`Notifications, ${alerts.length} open`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <Bell size={16} />
          {alerts.length > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-orange text-[10px] font-bold text-[#16110c] flex items-center justify-center">{alerts.length}</span>
          )}
        </button>
        {open && (
          <div className="absolute right-0 top-10 w-[340px] bg-s1 border border-line2 rounded-[6px] shadow-2xl animate-fade-in">
            <div className="px-3 h-10 flex items-center justify-between border-b border-line">
              <span className="panel-title">Notifications</span>
              <span className="text-[11px] text-amber">All simulated</span>
            </div>
            <ul className="max-h-[320px] overflow-auto scroll-thin">
              {alerts.map((a) => (
                <li key={a.id}>
                  <button
                    className="w-full text-left px-3 py-2 hover:bg-s2 border-b border-line flex gap-2"
                    onClick={() => { setMode('wildlife'); setSelectedAnomalyId(a.id); setOpen(false); }}
                  >
                    <span className="dot mt-[6px]" style={{ color: STATE[a.state].color }} />
                    <span className="flex-1">
                      <span className="block text-[13px]">{a.text}</span>
                      <span className="block text-[11px] text-dim">{a.id} · {STATE[a.state].label}</span>
                    </span>
                  </button>
                </li>
              ))}
              {silent > 0 && (
                <li className="px-3 py-2 text-[12px] text-mute flex gap-2 items-center">
                  <TriangleExclamationPoint size={13} className="text-amber" /> {silent} cameras not responding
                </li>
              )}
            </ul>
          </div>
        )}
      </div>
      <button className="flex items-center gap-2 pl-2 border-l border-line h-8" aria-label="Operator profile">
        <span className="w-7 h-7 rounded-full bg-s3 border border-line2 flex items-center justify-center"><User size={14} className="text-mute" /></span>
        <span className="hidden lg:flex flex-col leading-tight text-left">
          <span className="text-[12px]">Duty operator</span>
          <span className="text-[11px] text-dim">Demo account</span>
        </span>
      </button>
    </header>
  );
}

export function ModeRail() {
  const { mode, setMode } = useStore();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return;
      const m = MODE_META.find((x) => x.key === e.key);
      if (m) setMode(m.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setMode]);
  return (
    <nav aria-label="Modes" className="flex md:flex-col gap-1 p-1 md:p-2 md:pl-3 bg-s1 border-t md:border-t-0 md:border-r border-line md:w-[72px] justify-around md:justify-start order-last md:order-none">
      {MODE_META.map((m) => (
        <button key={m.id} className="rail-item" aria-current={mode === m.id ? 'page' : undefined} onClick={() => setMode(m.id)} title={`${m.label} (${m.key})`}>
          <m.icon size={18} strokeWidth={1.8} />
          <span>{m.short}</span>
        </button>
      ))}
    </nav>
  );
}

export function StatusStrip() {
  const { anomalies, devices, data, summary, plans, planId, setMode } = useStore();
  const verified = anomalies.filter((a) => a.state === 'verified_incident').length;
  const awaiting = anomalies.filter((a) => a.state === 'potential_fire').length;
  const active = anomalies.filter((a) => a.state !== 'dismissed' && a.state !== 'verified_incident');
  const investigating = anomalies.filter((a) => a.state === 'investigating').length;
  const online = devices.filter((d) => d.status === 'online' || d.status === 'idle').length;
  const deployable = data.units.filter((u) => u.status === 'available').length;
  const plan = plans.find((p) => p.id === planId)!;
  const items = [
    { k: 'Verified incidents', v: String(verified), sub: verified ? 'operator confirmed' : 'none verified', color: verified ? RISK_COLOR.critical : undefined, go: 'wildlife' as ModeId },
    { k: 'Awaiting operator', v: String(awaiting), sub: awaiting ? 'potential fire' : 'queue clear', color: awaiting ? C.orange : undefined, go: 'wildlife' as ModeId },
    { k: 'Wildlife anomalies', v: String(active.length), sub: `${investigating} investigating`, go: 'wildlife' as ModeId },
    { k: 'Cameras reporting', v: `${online} / ${devices.length}`, sub: `${devices.length - online} silent or offline`, go: 'data' as ModeId },
    { k: 'Units available', v: `${deployable} / ${data.units.length}`, sub: plan.uncovered_zone_ids.length ? `${plan.uncovered_zone_ids.length} zone uncovered` : 'all zones covered', color: plan.uncovered_zone_ids.length ? C.amber : undefined, go: 'resources' as ModeId },
    { k: 'Landscape risk', v: summary.overall[0].toUpperCase() + summary.overall.slice(1), sub: `${Math.round(((summary.counts.high + summary.counts.critical) / data.terrain.length) * 100)}% cells high+`, color: RISK_COLOR[summary.overall], go: 'fire' as ModeId },
  ];
  return (
    <div className="flex overflow-x-auto scroll-thin border-b border-line bg-s1">
      {items.map((it) => (
        <button key={it.k} onClick={() => setMode(it.go)} title={it.sub} className="flex-1 min-w-[128px] text-left px-4 py-2 border-r border-line last:border-r-0 hover:bg-s2 transition-colors">
          <span className="block text-[11px] text-mute">{it.k}</span>
          <span className="flex items-baseline justify-between gap-2">
            <span className="text-[19px] font-semibold leading-tight whitespace-nowrap" style={{ color: it.color }}>{it.v}</span>
            <span className="text-[11px] text-dim truncate hidden xl:block">{it.sub}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

export function Toasts() {
  const { toasts } = useStore();
  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-[min(360px,calc(100vw-32px))]" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="animate-slide-in bg-s1 border border-line2 rounded-[4px] px-3 py-2 shadow-xl flex gap-2 items-start text-[13px]">
          {t.tone === 'warn' ? <TriangleExclamationPoint size={15} className="text-amber mt-[2px]" /> : <CircleCheck size={15} className={t.tone === 'ok' ? 'text-veg mt-[2px]' : 'text-cyan mt-[2px]'} />}
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}

export function GuideSheet() {
  const { showGuide, setShowGuide } = useStore();
  if (!showGuide) return null;
  const rows = [
    sourceInfo().kind === 'database' && sourceInfo().terrainReal
      ? ['Real landscape, simulated events', `Terrain, land cover and weather are real public data read from the database (${sourceInfo().elevationSource ?? 'DEM'}, ${sourceInfo().landCoverSource ?? 'land cover'}, ERA5 weather). Wildlife, cameras, fires, alerts and units are simulated. No hardware is contacted.`]
      : ['Simulated data', 'This build runs on synthetic data generated in your browser. Nothing on screen is an observation, and no hardware is contacted.'],
    ['Risk is not confidence', 'Fill colour shows ignition risk class. Hatching and the "Conf." chip show how sure the model is. A high-risk cell can have low confidence.'],
    ['Wildlife is a signal, not proof', 'Animal movement can change for many reasons. An anomaly becomes a potential fire only with independent evidence, and only an operator can verify an incident.'],
    ['Satellite detections are approximate', 'A detection covers about 1 km. It may come from fire, hot smoke or agriculture, and cloud can hide fires. It is drawn as a footprint, not a pin.'],
    ['Simulations are not records', 'Scenario lab results come from a simple grid model. Both strategies use the same ignition, weather and unit budget.'],
  ];
  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4 animate-fade-in" role="dialog" aria-modal="true" aria-label="How to read this map">
      <div className="w-full max-w-[560px] bg-s1 border border-line2 rounded-[6px] shadow-2xl">
        <div className="flex items-center gap-3 px-5 pt-5">
          <Logo size={26} />
          <div>
            <h2 className="text-[18px] font-semibold leading-tight">How to read {APP_NAME}</h2>
            <p className="text-[13px] text-mute">Five things to know before you act on anything here.</p>
          </div>
          <button className="ml-auto btn btn-ghost !px-2" aria-label="Close" onClick={() => setShowGuide(false)}><X size={16} /></button>
        </div>
        <ul className="px-5 py-4 flex flex-col gap-3">
          {rows.map(([t, d], i) => (
            <li key={t} className="flex gap-3">
              <span className="w-6 h-6 flex-none rounded-full border border-line2 text-[12px] text-mute flex items-center justify-center">{i + 1}</span>
              <span>
                <span className="block font-semibold text-[14px]">{t}</span>
                <span className="block text-[13px] text-mute">{d}</span>
              </span>
            </li>
          ))}
        </ul>
        <div className="px-5 pb-5 flex justify-end">
          <button className="btn btn-primary" onClick={() => setShowGuide(false)}>I understand</button>
        </div>
      </div>
    </div>
  );
}
