import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Box, ChartNoAxesColumn, ChevronDown, ChevronUp, Map as MapIcon, PanelRightClose, PanelRightOpen } from 'lucide-react';
import { loadBootstrap, type Bootstrap } from '../services/api';
import { StoreProvider, useStore } from '../state/store';
import { GuideSheet, Logo, ModeRail, StatusStrip, Toasts, TopBar, MODE_META } from '../components/layout/Shell';
import MapCanvas from '../components/maps/MapCanvas';
import { MapGuard } from '../components/maps/MapGuard';
import { EarthControls, HoverReadout, LayerManager, Legend, MapSearch, StatusBar } from '../components/maps/MapChrome';
import { Map2DTools } from '../components/maps/MapTools';
import { mapped } from '../three/open';
import { setFreeInsets } from './freeArea';
import { Conditions, CoverageBars, DetectionsVsBaseline, EventLog, RiskTrend, SimAreaChart, TimelineScrubber, WeatherChart } from '../components/dock/Dock';
import { MissionControlPanel, SelectedCellCard } from '../modes/MissionControl';
import { AnomalyDetail, AnomalyList } from '../modes/Wildlife';
import { FireIntelPanel } from '../modes/FireIntel';
import { ResourcesPanel } from '../modes/Resources';
import { ScenarioPanel, ScenarioPlayback } from '../modes/ScenarioLab';
import { DataHealthPage } from '../modes/DataHealth';
import { SimEventLog, SimFireChart, SimPlayback, SimStatusStrip, SimulationPanel } from '../modes/Simulation';
import { SimProvider } from '../sim/SimProvider';
import { ErrorState, Radar, Skeleton } from '../components/ui';
import { APP_NAME, APP_TAGLINE } from '../config';

// three.js is only downloaded when the 3D view is opened.
const Sim3D = lazy(() => import('../three/Sim3D'));
const Map3D = lazy(() => import('../three/Map3D'));

export default function CommandApp() {
  const [data, setData] = useState<Bootstrap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    loadBootstrap().then(setData).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);
  useEffect(load, [load]);

  if (error) {
    return (
      <div className="h-full flex items-center justify-center">
        <ErrorState title="Could not load the workspace" detail={error} onRetry={load} />
      </div>
    );
  }
  if (!data) return <BootScreen />;
  return (
    <StoreProvider data={data}>
      <SimProvider>
        <Workspace />
      </SimProvider>
    </StoreProvider>
  );
}

function BootScreen() {
  return (
    <div className="h-full flex flex-col">
      <div className="h-14 flex items-center gap-2 px-4"><Logo /><span className="font-semibold tracking-[0.02em] text-[14px]">{APP_NAME}</span></div>
      <div className="flex-1 flex items-center justify-center flex-col gap-4">
        <Radar label="Loading workspace" />
        <div className="text-center">
          <div className="font-semibold">Preparing the study area</div>
          <div className="text-[13px] text-mute">Generating terrain, weather and demo events locally</div>
        </div>
        <div className="w-[280px] flex flex-col gap-2 mt-2">
          <Skeleton className="h-3 w-full" /><Skeleton className="h-3 w-4/5" /><Skeleton className="h-3 w-3/5" />
        </div>
        <p className="text-[12px] text-dim mt-4">{APP_TAGLINE}</p>
      </div>
    </div>
  );
}

/** The view a visit starts with: the last one chosen, otherwise the 3D landscape on computers and the lighter 2D map on touch devices. */
const VIEW = 'pyrasense.view';
function firstView(): boolean {
  try { const v = localStorage.getItem(VIEW); if (v) return v === '3d'; } catch { /* private window */ }
  return mapped() && window.matchMedia('(pointer: fine)').matches;
}

function Workspace() {
  const { mode } = useStore();
  const [hover, setHover] = useState<[number, number] | null>(null);
  // On a phone the map comes first; the panel opens from its button.
  const [panelOpen, setPanelOpen] = useState(() => window.innerWidth >= 768);
  const [view3d, setView] = useState(firstView);
  const setView3d = (v: boolean) => { setView(v); try { localStorage.setItem(VIEW, v ? '3d' : '2d'); } catch { /* private window */ } };
  // names beside the markers, in both views
  const [labels, setLabels] = useState(true);
  // Every map page can switch to 3D; the choice is kept when moving between pages.
  const show3d = mode !== 'data' && view3d;
  const simMode = mode === 'simulation';
  const meta = MODE_META.find((m) => m.id === mode)!;
  const title = meta.label;

  // Measure the part of the map no panel covers; the 2D map frames the study area in it
  // and the 3D camera centres on it.
  const rootRef = useRef<HTMLDivElement>(null);
  const freeRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = rootRef.current, free = freeRef.current;
    if (!root || !free) return;
    const measure = () => {
      const r = root.getBoundingClientRect(), f = free.getBoundingClientRect();
      const i = { top: Math.round(f.top - r.top), left: Math.round(f.left - r.left), right: Math.round(r.right - f.right), bottom: Math.round(r.bottom - f.bottom) };
      setFreeInsets(i);
      root.style.setProperty('--free-inset', `${i.top}px ${i.right}px ${i.bottom}px ${i.left}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root); ro.observe(free);
    return () => ro.disconnect();
  }, [mode]);

  const panel = {
    control: <MissionControlPanel />,
    wildlife: <AnomalyDetail />,
    fire: <FireIntelPanel />,
    resources: <ResourcesPanel />,
    scenario: <ScenarioPanel />,
    simulation: <SimulationPanel />,
    data: null,
  }[mode];

  return (
    <div ref={rootRef} className="relative h-full overflow-hidden bg-bg" data-map-root>
      {mode !== 'data' && <h1 className="sr-only">{MODE_META.find((m) => m.id === mode)?.label ?? 'Command centre'}, PYRASENSE command centre</h1>}
      {/* The map fills the whole screen; everything else floats over it. */}
      <div className={`absolute inset-0 transition-[filter] duration-300 ${mode === 'data' ? 'blur-[3px] brightness-[.55]' : ''}`}>
        <MapGuard>
          <MapCanvas onHover={setHover} covered={show3d} labels={labels} />
          {show3d && (
            <Suspense fallback={<div className="absolute inset-0 z-[5] bg-bg grid place-items-center"><Radar label="Loading 3D view" /></div>}>
              {simMode ? <Sim3D labels={labels} onLabels={setLabels} /> : <Map3D labels={labels} onLabels={setLabels} />}
            </Suspense>
          )}
        </MapGuard>
      </div>
      {/* soft vignette so floating glass stays readable at the edges */}
      <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(120%_90%_at_50%_45%,transparent_55%,rgba(5,5,5,.45))]" />
      {/* and a darker lower edge, or the status line would not read over a bright forest */}
      {mode !== 'data' && <div className="absolute inset-x-0 bottom-0 h-12 pointer-events-none hidden md:block bg-[linear-gradient(to_top,rgba(6,10,13,.82),transparent)]" />}

      <div className="absolute inset-0 z-10 flex flex-col gap-2.5 p-2.5 pointer-events-none">
        <TopBar
          search={mode !== 'data' ? <span className="hidden min-[880px]:block min-w-0"><MapSearch /></span> : <span className="text-[13px] text-mute pr-3 hidden lg:block truncate">{meta.blurb}</span>}
          left={mode !== 'data' && (
            <>
              <ViewSwitch is3d={view3d} onChange={setView3d} />
              {/* Layers drive the 3D map pages too */}
              {(!show3d || !simMode) && <LayerManager />}
            </>
          )}
        />
        <div className="flex-1 min-h-0 flex flex-col md:flex-row gap-2.5">
          <ModeRail />
          {mode === 'wildlife' && (
            <aside className="pointer-events-auto hidden xl:flex w-[300px] flex-none float-card flex-col min-h-0" aria-label="Anomaly list">
              <AnomalyList />
            </aside>
          )}
          {/* stacked (phones): this column keeps the height its parts need, and the panel below gives way */}
          <div className={`flex-1 min-w-0 ${mode === 'data' ? 'min-h-0' : 'min-h-min md:min-h-0'} flex flex-col gap-2.5`}>
            {mode !== 'data' && (
              <div className="pointer-events-auto float-card flex-none">{simMode ? <SimStatusStrip /> : <StatusStrip />}</div>
            )}
            <div ref={freeRef} className="flex-1 min-h-[120px] relative" data-map-area>
              {mode === 'data' ? (
                <div className="pointer-events-auto absolute inset-0 float-card overflow-auto scroll-thin"><DataHealthPage /></div>
              ) : (
                <>
                  {!show3d && <Map2DTools labels={labels} onLabels={setLabels} />}
                  {!show3d && <div className="absolute bottom-0 right-0 z-10 hidden md:block pointer-events-auto" data-solid><EarthControls /></div>}
                  {!show3d && (
                    <div className="absolute bottom-0 left-0 max-w-[calc(100%-54px)] hidden md:flex flex-col gap-2 z-10 items-start pointer-events-auto" data-solid>
                      <HoverReadout cell={hover} />
                      {mode !== 'fire' && mode !== 'simulation' && <SelectedCellCard />}
                      <Legend />
                    </div>
                  )}
                  {show3d && !simMode && (
                    <div className="absolute bottom-0 left-0 z-10 hidden md:block pointer-events-auto" data-solid><Legend /></div>
                  )}
                </>
              )}
            </div>
            {mode !== 'data' && <BottomDock />}
          </div>
          {panel && panelOpen && (
            <aside
              className="pointer-events-auto w-full md:w-[360px] xl:w-[392px] max-h-[40vh] md:max-h-none flex-initial md:flex-none float-card flex flex-col min-h-0 animate-slide-in"
              aria-label={`${title} panel`}
            >
              <PanelHeader meta={meta} onClose={() => setPanelOpen(false)} />
              {mode === 'wildlife' && (
                <div className="xl:hidden border-b border-white/[.07] max-h-[40%] overflow-auto scroll-thin"><AnomalyList /></div>
              )}
              <div className="flex-1 overflow-auto scroll-thin">{panel}</div>
            </aside>
          )}
          {panel && !panelOpen && (
            <div className="pointer-events-auto flex-none self-center md:self-start">
              <button className="float-card !rounded-full flex items-center gap-2 h-11 pl-2 pr-4 text-[13px] font-medium" onClick={() => setPanelOpen(true)}>
                <span className="w-8 h-8 rounded-full grid place-items-center bg-s2 text-mute"><meta.icon size={15} aria-hidden /></span>
                {title} <PanelRightOpen size={15} className="text-mute" />
              </button>
            </div>
          )}
        </div>
        {mode !== 'data' && <div className="hidden md:block flex-none -mt-1"><StatusBar cell={hover} is3d={show3d} /></div>}
      </div>
      <Toasts />
      <GuideSheet />
    </div>
  );
}

/** Panel title: the mode's icon, name and one-line purpose. The page's h1 is the visually hidden mode name, so this is an h2. */
function PanelHeader({ meta, onClose }: { meta: (typeof MODE_META)[number]; onClose: () => void }) {
  return (
    <div className="relative flex items-center gap-3 px-4 py-3 border-b border-white/[.07] flex-none">
      <meta.icon size={19} strokeWidth={1.9} className="flex-none text-mute" aria-hidden />
      <div className="min-w-0 flex-1">
        <h2 className="text-[16px] font-semibold tracking-[-0.01em] leading-tight truncate">{meta.label}</h2>
        <p className="text-[12.5px] text-mute truncate">{meta.blurb}</p>
      </div>
      <button className="icon-btn !w-8 !h-8 flex-none" aria-label="Hide panel" onClick={onClose}><PanelRightClose size={15} /></button>
    </div>
  );
}

function BottomDock() {
  const { mode } = useStore();
  // Short screens start with trends hidden so the map keeps most of the height.
  const [collapsed, setCollapsed] = useState(() => window.innerHeight < 1000);
  const cols = {
    control: [<Conditions key="c" />, <RiskTrend key="r" />, <EventLog key="e" />],
    wildlife: [<DetectionsVsBaseline key="d" />, <EventLog key="e" />],
    fire: [<RiskTrend key="r" />, <WeatherChart key="w" />],
    resources: [<CoverageBars key="c" />, <Conditions key="w" />],
    scenario: [<SimAreaChart key="s" />],
    simulation: [<SimFireChart key="f" />, <SimEventLog key="e" />],
    data: [],
  }[mode];
  return (
    // a container: side panels leave the dock little room even in a wide window, so everything in it goes by its own width
    <section className="pointer-events-auto flex-none relative @container" aria-label="Timeline and trends">
      {/* Trends drawer handle on the dock's top edge: centred, or beside the zoom buttons where the legend needs the middle */}
      <button
        className="hidden @min-[480px]:flex absolute -top-[38px] right-[58px] @min-[680px]:right-auto @min-[680px]:left-1/2 @min-[680px]:-translate-x-1/2 float-card !rounded-full items-center gap-1.5 h-8 px-3.5 text-[12px] font-medium text-mute hover:text-ink" data-solid
        aria-expanded={!collapsed} onClick={() => setCollapsed((c) => !c)}
      >
        <ChartNoAxesColumn size={14} /> {collapsed ? 'Show trends' : 'Hide trends'} {collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      <div className="float-card">
        {mode === 'scenario' ? <ScenarioPlayback /> : mode === 'simulation' ? <SimPlayback /> : <TimelineScrubber />}
        {!collapsed && (
          <div className={`hidden @min-[480px]:grid h-[168px] border-t border-white/[.07] grid-rows-[minmax(0,1fr)] [&>*]:min-h-0 [&>*]:overflow-hidden divide-x divide-white/[.07] ${cols.length === 3 ? 'grid-cols-[1fr_1.4fr_1.2fr]' : cols.length === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {cols}
          </div>
        )}
      </div>
    </section>
  );
}

/** Switch between the 2D map and the 3D landscape. */
function ViewSwitch({ is3d, onChange }: { is3d: boolean; onChange: (v: boolean) => void }) {
  const item = (on: boolean, label: string, icon: ReactNode, v: boolean) => (
    <button
      role="radio"
      aria-checked={on}
      className={`flex items-center gap-1.5 px-3.5 h-9 text-[12.5px] font-medium rounded-full whitespace-nowrap transition-colors ${on ? 'bg-accent text-[#0d1b2d] shadow-[0_2px_10px_rgba(77,142,247,.45)]' : 'text-mute hover:text-ink'}`}
      onClick={() => onChange(v)}
    >
      {icon}<span className="hidden sm:inline">{label}</span>
    </button>
  );
  return (
    <div role="radiogroup" aria-label="Map view" className="float-card !rounded-full flex items-center p-1.5 h-12 flex-none">
      {item(!is3d, '2D map', <MapIcon size={14} />, false)}
      {item(is3d, '3D view', <Box size={14} />, true)}
    </div>
  );
}
