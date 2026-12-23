// 3D view of the live simulation. Loaded on demand, so three.js is only downloaded
// when someone opens the 3D view.
import { useEffect, useRef, useState } from 'react';
import { useSim } from '../sim/SimProvider';
import { follow3D } from '../command/goTo';
import { useCellClick } from '../components/maps/useCellClick';
import { MapNote, MapTools, useNote } from '../components/maps/MapTools';
import { closeView, openView } from './open';
import { builtAt } from './built';
import type { View3D } from './scene3d';
import { C } from '../theme';
import { GRID } from '../config';
import { sourceInfo } from '../services/source';
import { ClockCompass, ContextLost, FreeAreaNote, LANDSCAPE_SOURCES, Loading3D, useCompact, WindChip } from './hud';

export default function Sim3D({ labels, onLabels }: { labels: boolean; onLabels: (v: boolean) => void }) {
  const sim = useSim();
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<View3D | null>(null);
  const compassRef = useRef<HTMLDivElement>(null);
  const windRef = useRef<HTMLSpanElement>(null);
  const windTo = useRef(0);
  const heading = useRef(0);
  const [clock, setClock] = useState('');
  const [note, say] = useNote();
  const [error, setError] = useState<string | null>(null);
  const [legend, setLegend] = useState(false);
  // `lost`: the browser took the WebGL context away; `restart` rebuilds the scene; `ready` counts scenes built.
  const [lost, setLost] = useState(false);
  const [restart, setRestart] = useState(0);
  const [ready, setReady] = useState(0);
  // share of the landscape that has loaded (null: done), and whether it is the real one or the plain model
  const [loading, setLoading] = useState<number | null>(0);
  const [landscape, setLandscape] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // narrow map area: icon-only toolbar
  const hudRef = useRef<HTMLDivElement>(null);
  const compact = useCompact(hudRef);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let on = true, v: View3D | null = null, seen = -1;
    setError(null);
    setLoading(0);
    openView(host, sim.inputs, (k) => { const q = Math.round(k * 50); if (on && q !== seen) { seen = q; setLoading(q / 50); } }, () => on).then(({ view, real }) => {
      if (!on) { closeView(view); return; }
      v = view;
      view.onCompass = (deg) => {
        heading.current = deg;
        if (compassRef.current) compassRef.current.style.transform = `rotate(${-deg}deg)`;
        // wind arrow drawn relative to where the camera is looking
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
  }, [sim.inputs, restart]);

  const { frame, engine, config, showTruth } = sim;
  const wind = frame?.weather ?? null;
  if (wind) windTo.current = (wind.wind_from_deg + 180) % 360;
  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    v.update({
      frame,
      fire: engine && frame ? engine.fireStateAt(frame.t_min) : null,
      utc: frame?.utc ?? config.start_utc,
      ignitions: engine?.ignitions ?? [],
      disturbances: config.disturbances,
      showTruth,
      spread: engine && frame ? { arrival: engine.w.fire.arrival, stay: engine.w.fire.burnMin, minute: frame.t_min, lines: builtAt(engine.w.dispatches, engine.w.fire.lines, frame.t_min) } : null,
    });
  }, [frame, engine, config, showTruth, sim.version, ready]);

  useEffect(() => { viewRef.current?.setLabels(labels); }, [labels, ready]);
  // clicks on the ground and "show me this cell" from the panels
  const click = useCellClick(), clickRef = useRef(click);
  clickRef.current = click;
  useEffect(() => { const v = viewRef.current; if (v) v.onCell = (r, c) => clickRef.current([r, c]); }, [ready]);
  useEffect(() => { const v = viewRef.current; return v ? follow3D(v) : undefined; }, [ready]);
  const picking = sim.pickingFire || sim.pickingIgnition;
  useEffect(() => { viewRef.current?.mark?.(null, picking); }, [picking, ready]);

  return (
    <div ref={rootRef} className={`absolute inset-0 z-[5] ${loading === null ? 'bg-bg' : ''}`}>
      <div ref={hostRef} className={`absolute inset-0 overflow-hidden transition-opacity duration-300 ${loading === null ? '' : 'opacity-0 pointer-events-none'}`} aria-label="3D view of the simulated study area" role="img" />
      {loading !== null && <Loading3D done={loading} />}
      {error && (
        <FreeAreaNote title="The 3D view could not start">
          This browser may not support WebGL. Switch back to the 2D map. ({error})
        </FreeAreaNote>
      )}
      {lost && <ContextLost onRestart={() => { setLost(false); setRestart((n) => n + 1); }} />}

      {/* HUD sits in the part of the screen no panel covers */}
      <div ref={hudRef} className="absolute z-10 pointer-events-none [&>*]:pointer-events-auto [container-type:size]" style={{ inset: 'var(--free-inset, 0px)' }}>
      <MapTools compact={compact} labels={labels} onLabels={onLabels}
        onOverview={() => viewRef.current?.resetView()} onTop={() => viewRef.current?.topView()}
        onFire={() => { if (!viewRef.current?.focusFire()) say(frame ? 'No fire burning at this step' : 'Run the simulation to see the fire'); }}
        onAnimals={() => say(viewRef.current?.nextHerd() ?? (frame ? 'Turn on "Show simulation truth" to see the animals' : 'Run the simulation to see the animals'))} />

      {/* clock and compass */}
      <ClockCompass ref={compassRef} clock={clock} className="top-14" />
      {wind && <WindChip ref={windRef} speed={wind.wind_speed_m_s} fromDeg={wind.wind_from_deg} className="top-[100px]" />}

      <MapNote text={note} />

      {/* legend; where the area is too low it would lie on the clock and the wind */}
      <div className={`absolute bottom-3 left-3 z-10 ${legend || !compact ? 'w-[250px]' : ''} max-w-[calc(100%-24px)] max-h-[calc(100%-24px)] overflow-auto scroll-thin rounded-md border border-line bg-s1/95 text-[12px] [@container(max-height:180px)]:hidden`} data-solid>
        <button className="w-full flex items-center justify-between gap-2 px-3 py-2" aria-expanded={legend} onClick={() => setLegend((l) => !l)}>
          <span className="font-semibold text-ink">3D view</span>
          <span className="chip" style={{ color: C.amber }}>Simulated</span>
        </button>
        {legend && (
          <div className="px-3 pb-3 flex flex-col gap-1.5 text-mute">
            <label className="flex items-center gap-2 text-ink cursor-pointer">
              <input type="checkbox" checked={sim.showTruth} onChange={(e) => sim.setShowTruth(e.target.checked)} />
              Show simulation truth (animals, fire start, people)
            </label>
            <Row color={C.orange} text={landscape ? 'Flames and smoke: burning now' : 'Flames and glowing ground: burning now'} />
            <Row color="#1b1815" text={landscape ? 'Black ground and scorched trees: burnt' : 'Charred ground and black trunks: burned'} />
            <Row color={landscape ? '#a4603a' : C.mist} text={landscape ? 'Strip of bare red soil: fire line built by crews' : 'Blue strip: fire line built by crews'} />
            <Row color={C.mist} ring text={landscape ? 'Camera trap' : 'Camera trap (pulsing ring: closer look)'} />
            <Row color={C.amber} ring text={landscape ? 'Thermal camera on its mast' : 'Thermal camera'} />
            {landscape ? <Row color={C.red} ring text="Flame marker: fire alert (orange: potential, red: verified)" /> : <Row color={C.red} diamond text="Fire alert (orange: potential, red: verified)" />}
            <Row color={C.mist} ring text="Ground ring: wildlife anomaly being checked" />
            <p className="text-[11px] text-dim leading-snug mt-1">
              {landscape ? (
                <>Real landscape, true to scale; the study area is {+((GRID.cols * GRID.cellMeters) / 1000).toFixed(1)} km across. The fire, animals, crews and cameras are simulated. Drag to move, right-drag to turn, scroll to zoom, click a marker to go there. {LANDSCAPE_SOURCES}.</>
              ) : (
                <>
                  {sourceInfo().kind === 'database' && sourceInfo().terrainReal ? `Real terrain (${sourceInfo().elevationSource ?? 'DEM'})` : 'Synthetic terrain'},{' '}
                  {+((GRID.cols * GRID.cellMeters) / 1000).toFixed(1)} km across, heights ×1.35. Animals, trees and vehicles are drawn larger than life so you can see them. Drag to rotate, right-drag to pan, scroll to zoom.
                </>
              )}
            </p>
          </div>
        )}
      </div>
      </div>
    </div>
  );
}

function Row({ color, text, ring, diamond }: { color: string; text: string; ring?: boolean; diamond?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span
        className="flex-none w-3 h-3"
        style={ring ? { border: `2px solid ${color}`, borderRadius: 999 } : diamond ? { background: color, transform: 'rotate(45deg) scale(.8)' } : { background: color, borderRadius: 2 }}
      />
      <span>{text}</span>
    </div>
  );
}
