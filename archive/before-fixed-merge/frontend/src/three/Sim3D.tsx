// 3D view of the live simulation. Loaded on demand, so three.js is only downloaded
// when someone opens the 3D view.
import { useEffect, useRef, useState } from 'react';
import { Flame, Home, PawPrint, Tag, View } from 'lucide-react';
import { useSim } from '../sim/SimProvider';
import { Scene3D } from './scene3d';
import { C } from '../theme';
import { GRID } from '../config';
import { sourceInfo } from '../services/source';
import { ClockCompass, HUD_BTN, useCompact, WindChip } from './hud';

export default function Sim3D() {
  const sim = useSim();
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<Scene3D | null>(null);
  const compassRef = useRef<HTMLDivElement>(null);
  const windRef = useRef<HTMLSpanElement>(null);
  const windTo = useRef(0);
  const heading = useRef(0);
  const [clock, setClock] = useState('');
  const [labels, setLabels] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [legend, setLegend] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  // narrow map area: icon-only toolbar on its own row below the 2D/3D switch
  const compact = useCompact(rootRef);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let v: Scene3D;
    try {
      v = new Scene3D(host, sim.inputs);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    v.onCompass = (deg) => {
      heading.current = deg;
      if (compassRef.current) compassRef.current.style.transform = `rotate(${-deg}deg)`;
      // wind arrow drawn relative to where the camera is looking
      if (windRef.current) windRef.current.style.transform = `rotate(${windTo.current - deg}deg)`;
    };
    v.onClock = setClock;
    viewRef.current = v;
    return () => { v.dispose(); viewRef.current = null; };
  }, [sim.inputs]);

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
    });
  }, [frame, engine, config, showTruth, sim.version]);

  useEffect(() => { viewRef.current?.setLabels(labels); }, [labels]);
  useEffect(() => {
    if (!note) return;
    const id = setTimeout(() => setNote(null), 2600);
    return () => clearTimeout(id);
  }, [note]);

  const btn = HUD_BTN;
  return (
    <div ref={rootRef} className="absolute inset-0 z-[5] bg-bg">
      <div ref={hostRef} className="absolute inset-0 overflow-hidden" aria-label="3D view of the simulated study area" role="img" />
      {error && (
        <div className="absolute inset-0 grid place-items-center p-6 text-center">
          <div className="max-w-sm">
            <p className="text-[14px] text-ink font-semibold">The 3D view could not start</p>
            <p className="text-[12px] text-mute mt-1">This browser may not support WebGL. Switch back to the 2D map. ({error})</p>
          </div>
        </div>
      )}

      {/* toolbar */}
      <div className={`absolute ${compact ? 'top-14 left-3' : 'top-3'} right-3 z-10 flex gap-1.5 flex-wrap justify-end`}>
        <button className={btn} title="Overview: reset the camera" aria-label="Overview" onClick={() => viewRef.current?.resetView()}><Home size={14} />{!compact && ' Overview'}</button>
        <button className={btn} title="Look straight down" aria-label="Top view" onClick={() => viewRef.current?.topView()}><View size={14} />{!compact && ' Top'}</button>
        <button className={btn} title="Fly to the fire" aria-label="Fly to the fire" onClick={() => { if (!viewRef.current?.focusFire()) setNote('No fire burning at this step'); }}><Flame size={14} style={{ color: C.orange }} />{!compact && ' Fire'}</button>
        <button className={btn} title="Fly to the next animal herd" aria-label="Fly to the next animal herd" onClick={() => { const n = viewRef.current?.nextHerd(); setNote(n ?? 'Turn on "Show simulation truth" to see the animals'); }}><PawPrint size={14} style={{ color: C.amber }} />{!compact && ' Animals'}</button>
        <button className={btn} aria-pressed={labels} title="Show or hide labels" aria-label="Labels" onClick={() => setLabels((l) => !l)}><Tag size={14} />{!compact && (labels ? ' Labels on' : ' Labels off')}</button>
      </div>

      {/* clock and compass */}
      <ClockCompass ref={compassRef} clock={clock} className={compact ? 'top-[100px]' : 'top-14'} />
      {wind && <WindChip ref={windRef} speed={wind.wind_speed_m_s} fromDeg={wind.wind_from_deg} className={compact ? 'top-[144px]' : 'top-[100px]'} />}

      {note && <div className={`absolute ${compact ? 'top-[184px]' : 'top-[140px]'} right-3 z-10 chip !bg-s1/95 text-[12px]`}>{note}</div>}

      {/* legend */}
      <div className="absolute bottom-3 left-3 z-10 w-[250px] max-w-[calc(100%-24px)] rounded-md border border-line bg-s1/95 text-[12px]">
        <button className="w-full flex items-center justify-between px-3 py-2" aria-expanded={legend} onClick={() => setLegend((l) => !l)}>
          <span className="font-semibold text-ink">3D view</span>
          <span className="chip text-[10px]" style={{ color: C.amber, borderColor: C.amber }}>SIMULATED</span>
        </button>
        {legend && (
          <div className="px-3 pb-3 flex flex-col gap-1.5 text-mute">
            <label className="flex items-center gap-2 text-ink cursor-pointer">
              <input type="checkbox" checked={sim.showTruth} onChange={(e) => sim.setShowTruth(e.target.checked)} />
              Show simulation truth (animals, fire start, people)
            </label>
            <Row color={C.orange} text="Flames and glowing ground: burning now" />
            <Row color="#1b1815" text="Charred ground and black trunks: burned" />
            <Row color={C.cyan} text="Blue strip: fire line built by crews" />
            <Row color={C.cyan} ring text="Camera trap (pulsing ring: closer look)" />
            <Row color={C.amber} ring text="Thermal camera" />
            <Row color={C.red} diamond text="Fire alert (orange: potential, red: verified)" />
            <Row color={C.cyan} ring text="Ground ring: wildlife anomaly being checked" />
            <p className="text-[11px] text-dim leading-snug mt-1">
              {sourceInfo().kind === 'database' && sourceInfo().terrainReal ? `Real terrain (${sourceInfo().elevationSource ?? 'DEM'})` : 'Synthetic terrain'},{' '}
              {+((GRID.cols * GRID.cellMeters) / 1000).toFixed(1)} km across, heights ×1.35. Animals, trees and vehicles are drawn larger than life so you can see them. Drag to rotate, right-drag to pan, scroll to zoom.
            </p>
          </div>
        )}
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
