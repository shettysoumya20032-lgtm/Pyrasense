// 3D view for the command-centre map pages (Mission control, Wildlife, Fire, Units,
// Scenario lab). It shows the same data as the 2D map, follows the same Layers panel
// and timeline, and is loaded on demand like the simulation's 3D view.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Flame, Home, PawPrint, Tag, View } from 'lucide-react';
import { useStore } from '../state/store';
import { Scene3D } from './scene3d';
import { buildMapView, FRONT_MIN } from './mapView';
import { ClockCompass, HUD_BTN, useCompact, WindChip } from './hud';
import { C } from '../theme';
import { GRID } from '../config';
import { sourceInfo } from '../services/source';

export default function Map3D() {
  const s = useStore();
  const { data, mode, base, overlays, risks, hour, anomalies, devices, plans, planId, sim } = s;
  const hostRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<Scene3D | null>(null);
  const compassRef = useRef<HTMLDivElement>(null);
  const windRef = useRef<HTMLSpanElement>(null);
  const windTo = useRef(0);
  const [clock, setClock] = useState('');
  const [labels, setLabels] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(0);
  const compact = useCompact(rootRef);

  const inputs = useMemo(() => ({
    terrain: data.terrain, weather: data.weather, units: data.units, assets: data.assets,
    devices: data.devices.filter((d) => d.kind === 'camera_trap' || d.kind === 'thermal_camera'),
  }), [data]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let v: Scene3D;
    try {
      v = new Scene3D(host, inputs);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    v.onCompass = (deg) => {
      if (compassRef.current) compassRef.current.style.transform = `rotate(${-deg}deg)`;
      if (windRef.current) windRef.current.style.transform = `rotate(${windTo.current - deg}deg)`;
    };
    v.onClock = setClock;
    viewRef.current = v;
    setReady((n) => n + 1);
    return () => { v.dispose(); viewRef.current = null; };
  }, [inputs]);

  const plan = plans.find((p) => p.id === planId) ?? null;
  const state = useMemo(() => buildMapView({
    mode, data, risks, base, overlays, hour, anomalies, devices, plan,
    scenario: mode === 'scenario' ? { output: sim.output, minute: sim.minute, view: sim.view, params: sim.params } : null,
  }), [mode, data, risks, base, overlays, hour, anomalies, devices, plan, sim.output, sim.minute, sim.view, sim.params]);

  const wind = state.weather;
  if (wind) windTo.current = (wind.wind_from_deg + 180) % 360;
  useEffect(() => { viewRef.current?.showMap(state); }, [state, ready]);
  useEffect(() => { viewRef.current?.setLabels(labels); }, [labels, ready]);
  useEffect(() => {
    if (!note) return;
    const id = setTimeout(() => setNote(null), 2600);
    return () => clearTimeout(id);
  }, [note]);

  const fireShown = !!state.fire;
  const real = sourceInfo().kind === 'database' && sourceInfo().terrainReal;
  const km = +((GRID.cols * GRID.cellMeters) / 1000).toFixed(1);
  const scenarioNote = mode === 'scenario'
    ? sim.output
      ? `Predicted spread (${sim.view === 'baseline' ? 'baseline' : 'optimised'} strategy${sim.view === 'difference' ? '; the difference view is 2D only' : ''}). Flames mark the last ${FRONT_MIN} min of the front. Simulation result, not a record.`
      : 'Run a scenario in the panel to see the predicted spread here.'
    : null;

  return (
    <div ref={rootRef} className="absolute inset-0 z-[5] bg-bg">
      <div ref={hostRef} className="absolute inset-0 overflow-hidden" aria-label="3D view of the study area" role="img" />
      {error && (
        <div className="absolute inset-0 grid place-items-center p-6 text-center">
          <div className="max-w-sm">
            <p className="text-[14px] text-ink font-semibold">The 3D view could not start</p>
            <p className="text-[12px] text-mute mt-1">This browser may not support WebGL. Switch back to the 2D map. ({error})</p>
          </div>
        </div>
      )}

      <div className={`absolute ${compact ? 'top-14 left-3' : 'top-3'} right-3 z-10 flex gap-1.5 flex-wrap justify-end pointer-events-none [&>*]:pointer-events-auto`}>
        <button className={HUD_BTN} title="Overview: reset the camera" aria-label="Overview" onClick={() => viewRef.current?.resetView()}><Home size={14} />{!compact && ' Overview'}</button>
        <button className={HUD_BTN} title="Look straight down" aria-label="Top view" onClick={() => viewRef.current?.topView()}><View size={14} />{!compact && ' Top'}</button>
        {mode === 'scenario' && (
          <button className={HUD_BTN} title="Fly to the predicted fire" aria-label="Fly to the fire" disabled={!fireShown}
            onClick={() => { if (!viewRef.current?.focusFire()) setNote('No fire at this minute'); }}>
            <Flame size={14} style={{ color: C.orange }} />{!compact && ' Fire'}
          </button>
        )}
        {state.herds.length > 0 && (
          <button className={HUD_BTN} title="Fly to the next detected animal group" aria-label="Fly to the next animal group"
            onClick={() => { const n = viewRef.current?.nextHerd(); if (n) setNote(n.replace(/^map-/, '')); }}>
            <PawPrint size={14} style={{ color: C.amber }} />{!compact && ' Animals'}
          </button>
        )}
        <button className={HUD_BTN} aria-pressed={labels} title="Show or hide labels" aria-label="Labels" onClick={() => setLabels((l) => !l)}><Tag size={14} />{!compact && (labels ? ' Labels on' : ' Labels off')}</button>
      </div>

      <ClockCompass ref={compassRef} clock={clock} className={compact ? 'top-[100px]' : 'top-14'} />
      {wind && <WindChip ref={windRef} speed={wind.wind_speed_m_s} fromDeg={wind.wind_from_deg} className={compact ? 'top-[144px]' : 'top-[100px]'} note={mode === 'scenario' && sim.output ? 'scenario' : undefined} />}
      {note && <div className={`absolute ${compact ? 'top-[184px]' : 'top-[140px]'} right-3 z-10 chip !bg-s1/95 text-[12px]`}>{note}</div>}

      {/* what this view is, kept short; the 2D legend stays at the bottom left */}
      <div className="absolute bottom-3 right-3 z-10 max-w-[340px] rounded-md border border-line bg-s1/95 px-3 py-2 text-[11px] text-mute leading-snug">
        <div className="flex items-center gap-2 mb-0.5">
          <span className="font-semibold text-ink text-[12px]">3D view</span>
          <span className="chip !text-[10px]" style={{ color: real ? C.cyan : C.amber }}>{real ? 'REAL TERRAIN' : 'DEMO TERRAIN'}</span>
          <span className="chip !text-[10px]" style={{ color: C.amber }}>EVENTS SIMULATED</span>
        </div>
        {scenarioNote && <p className="text-ink/90 mb-0.5">{scenarioNote}</p>}
        {state.herds.length > 0 && <p>Animal figures mark where cameras detected each group; their number is not a head count.</p>}
        <p>{real ? sourceInfo().elevationSource ?? 'DEM' : 'Synthetic terrain'}, {km} km across, heights ×1.35. Layers and the timeline drive this view. Drag to rotate, right-drag to pan, scroll to zoom.</p>
      </div>
    </div>
  );
}
