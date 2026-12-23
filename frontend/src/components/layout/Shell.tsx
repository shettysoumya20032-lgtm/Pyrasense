import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Activity, Bell, Binoculars, Camera, Database, Flame, FlaskConical, Hourglass, Info, Map as MapIcon, PawPrint, ShieldCheck, Truck, User, X, CircleCheck, TriangleExclamationPoint,
} from 'lucide-react';
import { APP_NAME, GRID, NOW_INDEX } from '../../config';
import { useStore } from '../../state/store';
import { useSim } from '../../sim/SimProvider';
import { ist } from '../../modes/Simulation';
import type { ModeId } from '../../types';
import { fmtHour, share } from '../../utils/format';
import { sourceInfo } from '../../services/source';
import { C, RISK_COLOR, STATE } from '../../theme';
import { SettingsButton } from '../Settings';
import { useDialog } from '../ui';
import { EarthBar, Logo } from './Brand';

export { EarthBar, Logo };

export const MODE_META: { id: ModeId; label: string; short: string; icon: typeof MapIcon; key: string; blurb: string }[] = [
  { id: 'control', label: 'Mission control', short: 'Control', icon: MapIcon, key: '1', blurb: 'What needs the operator now' },
  { id: 'wildlife', label: 'Wildlife early warning', short: 'Wildlife', icon: PawPrint, key: '2', blurb: 'Animals leaving their usual ground' },
  { id: 'fire', label: 'Fire intelligence', short: 'Fire', icon: Flame, key: '3', blurb: 'Where ignition risk is building' },
  { id: 'resources', label: 'Resource command', short: 'Units', icon: Truck, key: '4', blurb: 'Crews, coverage and travel time' },
  { id: 'scenario', label: 'Scenario lab', short: 'Scenario', icon: FlaskConical, key: '5', blurb: 'Test a fire against two plans' },
  { id: 'simulation', label: 'Live simulation', short: 'Simulate', icon: Activity, key: '6', blurb: 'Every event here is simulated' },
  { id: 'data', label: 'Data and system health', short: 'Data', icon: Database, key: '7', blurb: 'Sources, devices and saved runs' },
];

/** One situation number: label, value and its scope. The icon is one colour; the value takes a state colour only when it needs the operator. */
export function Kpi({ icon: Icon, label, value, sub, color, onClick }: {
  icon: typeof MapIcon; label: string; value: string; sub?: string; color?: string; onClick?: () => void;
}) {
  const body = (
    <>
      <Icon size={17} strokeWidth={1.9} className="flex-none text-dim" aria-hidden />
      <span className="min-w-0 leading-tight">
        <span className="block text-[12px] text-mute truncate">{label}</span>
        <span className="flex items-baseline gap-1.5">
          <span className="flex-none text-[18px] font-semibold tracking-[-0.01em] whitespace-nowrap tnum" style={{ color }}>{value}</span>
          {sub && <span className="min-w-0 text-[11.5px] text-dim truncate hidden 2xl:inline">{sub}</span>}
        </span>
      </span>
    </>
  );
  const cls = 'flex-1 min-w-[150px] flex items-center gap-2.5 px-3 py-2 rounded-[14px] text-left transition-colors duration-150';
  return onClick
    ? <button onClick={onClick} title={sub} className={`${cls} hover:bg-white/[.06]`}>{body}</button>
    : <div title={sub} className={cls}>{body}</div>;
}

export function TopBar({ search, left }: { search?: ReactNode; left?: ReactNode }) {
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
    <header className="flex flex-wrap sm:flex-nowrap items-center gap-2 relative z-30 flex-none pointer-events-none [&>*]:pointer-events-auto">
      <EarthBar tight>{search}</EarthBar>
      {left}
      <div className="hidden sm:block flex-1 !pointer-events-none" />
      <div className="float-card !rounded-full !overflow-visible flex items-center gap-1 sm:gap-1.5 h-12 pl-1.5 sm:pl-3 pr-1.5 flex-none whitespace-nowrap ml-auto">
      <span className="hidden 2xl:inline text-mute text-[12.5px] pr-1 whitespace-nowrap">{GRID.regionLabel}</span>
      {realLandscape ? (
        <span className="chip flex-none" style={{ color: C.amber }} title={`From the database (${src.dbFile}): terrain, land cover and weather are real public data. Wildlife, cameras, fires and units are simulated.`}>
          <span className="dot" /> <span className="hidden xl:inline">Real landscape, simulated events</span><span className="xl:hidden">Simulated events</span>
        </span>
      ) : (
        <span className="chip flex-none" style={{ color: C.amber }} title={src.reason ? `Built-in demo data: ${src.reason}` : 'Every value on screen is synthetic demonstration data'}>
          <span className="dot" /> <span className="hidden sm:inline">Demo data only</span><span className="sm:hidden">Simulated</span>
        </span>
      )}
      {/* the dock shows the same clock, so it is left out where the bar is short */}
      {mode === 'simulation' ? (
        <div className="hidden xl:flex flex-col items-end leading-tight px-2">
          <span className={`text-[12px] text-ink ${simFrame ? 'font-mono' : ''}`}>{simFrame ? `${ist(simFrame.utc)} IST` : 'Not running'}</span>
          <span className="text-[11px] text-dim">Simulation clock</span>
        </div>
      ) : (
        <div className="hidden xl:flex flex-col items-end leading-tight px-2">
          <span className="font-mono text-[12px] text-ink">{fmtHour(hour)} UTC</span>
          <span className="text-[11px] text-dim">{replay ? (hour > NOW_INDEX ? 'Forecast window (simulated)' : 'Replay') : 'Scenario now'}</span>
        </div>
      )}
      <SettingsButton where="command" />
      <button className="icon-btn" aria-label="How to read this map" onClick={() => setShowGuide(true)}><Info size={16} /></button>
      <div className="relative" ref={ref}>
        <button className="icon-btn relative" aria-label={`Notifications, ${alerts.length} open`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <Bell size={16} />
          {alerts.length > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-orange text-[11px] font-bold text-[#1f0c03] flex items-center justify-center">{alerts.length}</span>
          )}
        </button>
        {open && (
          <div className="absolute right-0 top-11 w-[340px] float-card animate-fade-in">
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
                      <span className="block text-[11.5px] text-dim">{STATE[a.state].label}, {a.id}</span>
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
      <button className="flex items-center gap-2 pl-1 pr-1 h-9 rounded-full hover:bg-white/[.06]" aria-label="Operator profile">
        <span className="w-8 h-8 rounded-full bg-s3 border border-line2 flex items-center justify-center text-mute"><User size={15} /></span>
        <span className="sr-only">Duty operator, demo account</span>
      </button>
      </div>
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
    <nav aria-label="Modes" className="pointer-events-auto flex md:flex-col gap-0.5 p-1 md:py-2 float-card md:w-[76px] justify-around md:justify-start items-center order-last md:order-none flex-none">
      {MODE_META.map((m, i) => (
        <button key={m.id} className={`rail-item ${i === MODE_META.length - 1 ? 'md:mt-auto' : ''}`} aria-current={mode === m.id ? 'page' : undefined} onClick={() => setMode(m.id)} title={`${m.label} (${m.key})`}>
          <span className="rail-pill"><m.icon size={18} strokeWidth={1.9} /></span>
          <span>{m.short}</span>
        </button>
      ))}
      <a className="rail-item !hidden md:!flex" href="#/nilgiris" title="All animals of the Nilgiris in 3D">
        <span className="rail-pill"><Binoculars size={18} strokeWidth={1.9} /></span>
        <span>Animals</span>
      </a>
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
    { k: 'Verified incidents', icon: ShieldCheck, v: String(verified), sub: verified ? 'operator confirmed' : 'none verified', color: verified ? RISK_COLOR.critical : undefined, go: 'wildlife' as ModeId },
    { k: 'Awaiting operator', icon: Hourglass, v: String(awaiting), sub: awaiting ? 'potential fire' : 'queue clear', color: awaiting ? C.orange : undefined, go: 'wildlife' as ModeId },
    { k: 'Wildlife anomalies', icon: PawPrint, v: String(active.length), sub: `${investigating} investigating`, go: 'wildlife' as ModeId },
    { k: 'Cameras reporting', icon: Camera, v: `${online} / ${devices.length}`, sub: `${devices.length - online} silent or offline`, go: 'data' as ModeId },
    { k: 'Units available', icon: Truck, v: `${deployable} / ${data.units.length}`, sub: plan.uncovered_zone_ids.length ? `${plan.uncovered_zone_ids.length} zone uncovered` : 'all zones covered', color: plan.uncovered_zone_ids.length ? C.amber : undefined, go: 'resources' as ModeId },
    { k: 'Landscape risk', icon: Flame, v: summary.overall[0].toUpperCase() + summary.overall.slice(1), sub: `${share(summary.counts.high + summary.counts.critical, data.terrain.length)} cells high+`, color: RISK_COLOR[summary.overall], go: 'fire' as ModeId },
  ];
  // Values stay in ink unless they need the operator, then they take that state's colour.
  return (
    <div className="flex gap-0.5 p-1 overflow-x-auto scroll-thin">
      {items.map((it) => <Kpi key={it.k} icon={it.icon} label={it.k} value={it.v} sub={it.sub} color={it.color} onClick={() => setMode(it.go)} />)}
    </div>
  );
}

export function Toasts() {
  const { toasts } = useStore();
  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-[min(360px,calc(100vw-32px))]" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className="animate-slide-in float-card !rounded-[14px] px-3.5 py-2.5 flex gap-2 items-start text-[13px]">
          {t.tone === 'warn' ? <TriangleExclamationPoint size={15} className="text-amber mt-[2px]" /> : <CircleCheck size={15} className={t.tone === 'ok' ? 'text-veg mt-[2px]' : 'text-mist mt-[2px]'} />}
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}

export function GuideSheet() {
  const { showGuide, setShowGuide } = useStore();
  const box = useDialog(showGuide, () => setShowGuide(false));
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
      <div ref={box} tabIndex={-1} className="w-full max-w-[560px] max-h-full overflow-auto bg-s1 border border-line2 rounded-[6px] shadow-2xl outline-none">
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
