// 3D view for the command-centre map pages (Mission control, Wildlife, Fire, Units,
// Scenario lab). It shows the same data as the 2D map, follows the same Layers panel
// and timeline, and is loaded on demand like the simulation's 3D view.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useStore } from '../state/store';
import { follow3D } from '../command/goTo';
import { useCellClick } from '../components/maps/useCellClick';
import { MapNote, MapTools, useNote, usePageFires } from '../components/maps/MapTools';
import { closeView, openView } from './open';
import type { View3D } from './scene3d';
import { FRONT_MIN } from './built';
import { buildMapView } from './mapView';
import { ClockCompass, ContextLost, FreeAreaNote, LANDSCAPE_SOURCES, Loading3D, useCompact, WindChip } from './hud';
import { C } from '../theme';
import { GRID } from '../config';
import { sourceInfo } from '../services/source';

export default function Map3D({ labels, onLabels }: { labels: boolean; onLabels: (v: boolean) => void }) {
  const s = useStore();
  const { data, mode, base, overlays, risks, hour, anomalies, devices, plans, planId, sim } = s;
  const hostRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<View3D | null>(null);
  const compassRef = useRef<HTMLDivElement>(null);
  const windRef = useRef<HTMLSpanElement>(null);
  const windTo = useRef(0);
  const [clock, setClock] = useState('');
  const [note, say] = useNote();
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(0);
  // share of the landscape that has loaded (null: done), and whether it is the real one or the plain model
  const [loading, setLoading] = useState<number | null>(0);
  const [landscape, setLandscape] = useState(false);
  // `lost`: the browser took the WebGL context away; `restart` rebuilds the scene.
  const [lost, setLost] = useState(false);
  const [restart, setRestart] = useState(0);
  const hudRef = useRef<HTMLDivElement>(null);
  const compact = useCompact(hudRef);

  const inputs = useMemo(() => ({
    terrain: data.terrain, weather: data.weather, units: data.units, assets: data.assets,
    devices: data.devices.filter((d) => d.kind === 'camera_trap' || d.kind === 'thermal_camera'),
  }), [data]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let on = true, v: View3D | null = null, seen = -1;
    setError(null);
    setLoading(0);
    openView(host, inputs, (k) => { const q = Math.round(k * 50); if (on && q !== seen) { seen = q; setLoading(q / 50); } }, () => on).then(({ view, real }) => {
      if (!on) { closeView(view); return; }
      v = view;
      view.onCompass = (deg) => {
        if (compassRef.current) compassRef.current.style.transform = `rotate(${-deg}deg)`;
        if (windRef.current) windRef.current.style.transform = `rotate(${windTo.current - deg}deg)`;
      };
      view.onClock = setClock;
      view.onContextLost = () => setLost(true);
      viewRef.current = view;
      setLandscape(real);
      setLoading(null);
      setReady((n) => n + 1);
    }, (e: unknown) => { if (on) { setLoading(null); setError(e instanceof Error ? e.message : String(e)); } });
    return () => { on = false; if (v) closeView(v); viewRef.current = null; };
  }, [inputs, restart]);

  const plan = plans.find((p) => p.id === planId) ?? null;
  const state = useMemo(() => buildMapView({
    mode, data, risks, base, overlays, hour, anomalies, devices, plan,
    scenario: mode === 'scenario' ? { output: sim.output, minute: sim.minute, view: sim.view, params: sim.params } : null,
  }), [mode, data, risks, base, overlays, hour, anomalies, devices, plan, sim.output, sim.minute, sim.view, sim.params]);

  const wind = state.weather;
  if (wind) windTo.current = (wind.wind_from_deg + 180) % 360;
  useEffect(() => { viewRef.current?.showMap(state); }, [state, ready]);
  useEffect(() => { viewRef.current?.setLabels(labels); }, [labels, ready]);
  // clicks on the ground and "show me this cell" from the panels
  const click = useCellClick(), clickRef = useRef(click);
  clickRef.current = click;
  useEffect(() => { const v = viewRef.current; if (v) v.onCell = (r, c) => clickRef.current([r, c]); }, [ready]);
  useEffect(() => { const v = viewRef.current; return v ? follow3D(v) : undefined; }, [ready]);
  const picking = mode === 'scenario' && sim.pickingIgnition, cell = mode === 'scenario' ? null : s.selectedCell;
  useEffect(() => { viewRef.current?.mark?.(cell, picking); }, [cell, picking, ready]);

  // Fire: the running prediction, or the next place where a fire is possible. Animals: the next group, switching their layer on if it is off.
  const page = usePageFires(), fireAt = useRef(-1), wantHerd = useRef(false);
  const fire = () => {
    const v = viewRef.current;
    if (!v) return;
    if (mode === 'scenario' && sim.output) { if (!v.focusFire()) say('No fire at this minute'); return; }
    if (!page.spots.length) { say('No possible fire on the map'); return; }
    const p = page.spots[++fireAt.current % page.spots.length];
    v.goTo?.(p.row, p.col, p.reach); say(p.text);
  };
  const herd = () => { const v = viewRef.current; if (v) say(v.nextHerd()?.replace(/^map-/, '') ?? 'No animals detected'); };
  const animals = () => { if (overlays.has('wildlife')) herd(); else { wantHerd.current = true; s.toggleOverlay('wildlife'); } };
  useEffect(() => { if (wantHerd.current && overlays.has('wildlife')) { wantHerd.current = false; herd(); } });

  // folded to one line at first, so that it leaves the map free
  const [infoOpen, setInfo] = useState(false);
  const real = sourceInfo().kind === 'database' && sourceInfo().terrainReal;
  const km = +((GRID.cols * GRID.cellMeters) / 1000).toFixed(1);
  const scenarioNote = mode === 'scenario'
    ? sim.output
      ? `Predicted spread (${sim.view === 'baseline' ? 'baseline' : 'optimised'} strategy${sim.view === 'difference' ? '; the difference view is 2D only' : ''}). Flames mark the last ${FRONT_MIN} min of the front. Simulation result, not a record.`
      : 'Run a scenario in the panel to see the predicted spread here.'
    : null;

  return (
    <div ref={rootRef} className={`absolute inset-0 z-[5] ${loading === null ? 'bg-bg' : ''}`}>
      <div ref={hostRef} className={`absolute inset-0 overflow-hidden transition-opacity duration-300 ${loading === null ? '' : 'opacity-0 pointer-events-none'}`} aria-label="3D view of the study area" role="img" />
      {loading !== null && <Loading3D done={loading} />}
      {error && (
        <FreeAreaNote title="The 3D view could not start">
          This browser may not support WebGL. Switch back to the 2D map. ({error})
        </FreeAreaNote>
      )}
      {lost && <ContextLost onRestart={() => { setLost(false); setRestart((n) => n + 1); }} />}

      {/* HUD sits in the part of the screen no panel covers */}
      <div ref={hudRef} className="absolute z-10 pointer-events-none [&>*]:pointer-events-auto [container-type:size]" style={{ inset: 'var(--free-inset, 0px)' }}>
      <MapTools compact={compact} labels={labels} onLabels={onLabels} fire={page.hint} onFire={fire} onAnimals={animals}
        onOverview={() => viewRef.current?.resetView()} onTop={() => viewRef.current?.topView()} />

      <ClockCompass ref={compassRef} clock={clock} className="top-14" day />
      {wind && <WindChip ref={windRef} speed={wind.wind_speed_m_s} fromDeg={wind.wind_from_deg} className="top-[100px]" note={mode === 'scenario' && sim.output ? 'scenario' : undefined} />}
      <MapNote text={note} />

      {/* what this view is, kept short; the 2D legend stays at the bottom left. Hidden where the area is too low for it and the wind;
          in a narrow area beside the legend (from 768px) it stands under the wind instead */}
      <div className="absolute bottom-3 md:bottom-10 right-3 z-10 max-w-[340px] rounded-md border border-line bg-s1/95 px-3 py-2 text-[11px] text-mute leading-snug [@container(max-height:180px)]:hidden md:[@container(max-width:560px)]:bottom-auto md:[@container(max-width:560px)]:top-[172px]" data-solid>
        <button className="flex items-center gap-2 w-full text-left" aria-expanded={infoOpen} onClick={() => setInfo(!infoOpen)} title={infoOpen ? 'Hide notes' : 'Show notes about this view'}>
          {!compact && <span className="font-semibold text-ink text-[12px]">3D view</span>}
          <span className="chip" style={{ color: real ? C.mist : C.amber }}>{real ? 'Real terrain' : 'Demo terrain'}</span>
          <span className="chip" style={{ color: C.amber }}>Simulated events</span>
          <span className="ml-auto text-dim">{infoOpen ? <ChevronDown size={13} /> : <ChevronUp size={13} />}</span>
        </button>
        {infoOpen && (
          <div className="mt-1">
            {scenarioNote && <p className="text-ink/90 mb-0.5">{scenarioNote}</p>}
            {state.herds.length > 0 && <p>Animal figures mark where cameras detected each group; their number is not a head count.</p>}
            {landscape
              ? <p>Real landscape, true to scale; the study area is {km} km across. Layers and the timeline drive this view. Drag to move, right-drag to turn, scroll to zoom, click a marker to go there. Drawn in daylight at every hour, so that the data can be read. {LANDSCAPE_SOURCES}.</p>
              : <p>{real ? sourceInfo().elevationSource ?? 'DEM' : 'Synthetic terrain'}, {km} km across, heights ×1.35. Layers and the timeline drive this view. Drag to rotate, right-drag to pan, scroll to zoom.</p>}
          </div>
        )}
      </div>
      </div>
    </div>
  );
}
