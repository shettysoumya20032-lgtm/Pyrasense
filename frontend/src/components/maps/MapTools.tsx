// The same controls over every map of the command centre, in 2D and in 3D: Overview, Top, Fire, Animals and Labels, with the
// clock, the compass and the wind below them.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Flame, Home, PawPrint, Tag, View } from 'lucide-react';
import { lookAt } from '../../command/goTo';
import { GRID, NOW_INDEX } from '../../config';
import { FIRE_BURNING } from '../../sim/fire';
import { useSim } from '../../sim/SimProvider';
import { useStore } from '../../state/store';
import { C } from '../../theme';
import { ClockCompass, HUD_BTN, useCompact, WindChip } from '../../three/hud';
import { FRONT_MIN } from '../../three/built';
import { istClock } from '../../utils/format';
import { useMapCamera } from './MapChrome';
import { burningSpots, possibleFires, type Spot } from './spots';

interface ToolsProps {
  compact: boolean;
  labels: boolean; onLabels: (v: boolean) => void;
  onOverview: () => void; onTop: () => void; onFire: () => void; onAnimals: () => void;
  /** what the Fire button flies to on this page */
  fire?: string;
}

/** The row of buttons. compact: icons only. */
export function MapTools({ compact, labels, onLabels, onOverview, onTop, onFire, onAnimals, fire = 'Fly to the fire' }: ToolsProps) {
  return (
    <div className={`absolute top-3 ${compact ? 'left-3' : ''} right-3 z-10 flex gap-1.5 flex-wrap justify-end !pointer-events-none [&>*]:pointer-events-auto`} role="toolbar" aria-label="Map controls">
      <button className={HUD_BTN} data-solid title="Overview: the whole study area" aria-label="Overview" onClick={onOverview}><Home size={14} />{!compact && ' Overview'}</button>
      <button className={HUD_BTN} data-solid title="Look straight down, north up" aria-label="Top view" onClick={onTop}><View size={14} />{!compact && ' Top'}</button>
      <button className={HUD_BTN} data-solid title={fire} aria-label={fire} onClick={onFire}><Flame size={14} style={{ color: C.orange }} />{!compact && ' Fire'}</button>
      <button className={HUD_BTN} data-solid title="Fly to the next group of animals" aria-label="Fly to the next group of animals" onClick={onAnimals}><PawPrint size={14} style={{ color: C.amber }} />{!compact && ' Animals'}</button>
      <button className={HUD_BTN} data-solid aria-pressed={labels} title="Show or hide labels" aria-label="Labels" onClick={() => onLabels(!labels)}><Tag size={14} />{!compact && (labels ? ' Labels on' : ' Labels off')}</button>
    </div>
  );
}

/** A short message under the wind that leaves by itself. */
export function useNote(): [string | null, (t: string | null) => void] {
  const [note, setNote] = useState<{ t: string } | null>(null);
  useEffect(() => {
    if (!note) return;
    const id = setTimeout(() => setNote(null), 3200);
    return () => clearTimeout(id);
  }, [note]);
  return [note?.t ?? null, (t) => setNote(t === null ? null : { t })];
}
export function MapNote({ text }: { text: string | null }) {
  return text ? <div className="absolute top-[140px] right-3 z-10 chip !bg-s1/95 text-[12px] max-w-[calc(100%-24px)]" role="status"><span className="truncate">{text}</span></div> : null;
}

/** Fires for the Fire button of the map pages: the predicted fire in the Scenario lab, possible fires elsewhere. */
export function usePageFires(): { spots: Spot[]; hint: string } {
  const { mode, data, anomalies, sim } = useStore();
  return useMemo(() => {
    if (mode !== 'scenario') return { spots: possibleFires(data.detections, anomalies), hint: 'Fly to the next possible fire' };
    const out = sim.output, [row, col] = sim.params.ignition;
    if (!out) return { spots: [{ row, col, reach: 6, text: 'Ignition point. Run the scenario to see the fire' }], hint: 'Fly to the ignition point' };
    const a = (sim.view === 'baseline' ? out.baseline : out.optimised).arrival, m = sim.minute;
    return { spots: burningSpots((k) => a[k] <= m, (k) => a[k] <= m && m - a[k] < FRONT_MIN, GRID.rows, GRID.cols), hint: 'Fly to the predicted fire' };
  }, [mode, data.detections, anomalies, sim.output, sim.params.ignition, sim.view, sim.minute]);
}

/** Controls over the 2D map, in the place and the look they have in 3D. */
export function Map2DTools({ labels, onLabels }: { labels: boolean; onLabels: (v: boolean) => void }) {
  const { mode, data, hour, sim, mapRef, anomalies, overlays, toggleOverlay } = useStore();
  const live = useSim(), cam = useMapCamera(), page = usePageFires();
  const ref = useRef<HTMLDivElement>(null), compass = useRef<HTMLDivElement>(null), arrow = useRef<HTMLSpanElement>(null);
  const compact = useCompact(ref);
  const [note, say] = useNote();
  const at = useRef({ fire: -1, herd: -1 });
  const simMode = mode === 'simulation', { frame, engine } = live;
  const weather = data.weather[Math.min(hour, data.weather.length - 1)] ?? data.weather[NOW_INDEX];
  const wind = simMode ? frame?.weather ?? null : mode === 'scenario' ? sim.params : weather;
  const clock = istClock(simMode ? Date.parse(frame?.utc ?? live.config.start_utc) : Date.parse(weather.timestamp_utc) + (mode === 'scenario' && sim.output ? sim.minute * 60_000 : 0));

  useEffect(() => {
    if (compass.current) compass.current.style.transform = `rotate(${-cam.bearing}deg)`;
    if (arrow.current && wind) arrow.current.style.transform = `rotate(${wind.wind_from_deg + 180 - cam.bearing}deg)`;
  }, [cam.bearing, wind]);

  const next = (list: Spot[], which: 'fire' | 'herd') => { const s = list[++at.current[which] % list.length]; lookAt({ ...s, reach: Math.max(4, s.reach) }); say(s.text); };
  const fire = () => {
    if (!simMode) { if (page.spots.length) next(page.spots, 'fire'); else say(mode === 'scenario' ? 'No fire at this minute' : 'No possible fire on the map'); return; }
    const st = engine && frame ? engine.fireStateAt(frame.t_min) : null, list = st ? burningSpots((k) => st[k] > 0, (k) => st[k] === FIRE_BURNING, GRID.rows, GRID.cols) : [];
    if (list.length) next(list, 'fire'); else say(frame ? 'No fire burning at this step' : 'Run the simulation to see the fire');
  };
  const animals = () => {
    const spot = (row: number, col: number, text: string): Spot => ({ row, col, text, reach: 3 });
    if (simMode) {
      const list = live.showTruth && frame ? frame.herds.map((h) => spot(h.row, h.col, `${h.id}, ${h.species}`)) : (frame?.anomalies ?? []).filter((a) => a.state !== 'dismissed').map((a) => spot(a.location.row, a.location.col, `${a.id}, ${a.species ?? 'animals'}`));
      if (list.length) next(list, 'herd'); else say(frame ? 'Turn on "Show simulation truth" to see the animals' : 'Run the simulation to see the animals');
      return;
    }
    const list = anomalies.filter((a) => a.species).map((a) => spot(a.location.row, a.location.col, `${a.id}, ${a.species}`));
    if (!overlays.has('wildlife')) toggleOverlay('wildlife');
    if (list.length) next(list, 'herd'); else say('No animals detected');
  };

  return (
    <div ref={ref} className="absolute inset-0 z-10 pointer-events-none [&>*]:pointer-events-auto [container-type:size]">
      <MapTools compact={compact} labels={labels} onLabels={onLabels} fire={simMode ? 'Fly to the fire' : page.hint} onFire={fire} onAnimals={animals}
        onOverview={() => lookAt(null)}
        onTop={() => mapRef.current?.easeTo({ bearing: 0, pitch: 0, duration: 600 })} />
      <ClockCompass ref={compass} clock={clock} className="top-14" day />
      {wind && <WindChip ref={arrow} speed={wind.wind_speed_m_s} fromDeg={wind.wind_from_deg} className="top-[100px]" note={mode === 'scenario' ? 'scenario' : undefined} />}
      <MapNote text={note} />
    </div>
  );
}
