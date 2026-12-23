import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Map as MLMap } from 'maplibre-gl';
import type { Bootstrap } from '../services/api';
import * as api from '../services/api';
import type { AllocationPlan, CellRisk, EventState, LayerId, ModeId, WildlifeAnomaly } from '../types';
import { DEFAULT_IGNITION, HOURS, NOW_INDEX } from '../config';
import { computeRisk, summarize } from '../utils/risk';
import { buildPlans } from '../utils/allocation';
import type { ScenarioOutput, SimParams } from '../utils/spread';
import { isoAtHour } from '../utils/format';
import { goTo } from '../command/goTo';

export type BaseLayer = 'risk' | 'landcover' | 'elevation' | 'slope' | 'moisture' | 'none';
export type Overlay = Exclude<LayerId, 'risk' | 'landcover' | 'elevation' | 'slope' | 'moisture'>;
export type SimView = 'baseline' | 'optimised' | 'difference';
export type PlaySpeed = 1 | 2 | 4;

export interface Toast { id: number; tone: 'info' | 'warn' | 'ok'; text: string; }

const MODE_PRESETS: Record<ModeId, { base: BaseLayer; overlays: Overlay[] }> = {
  control: { base: 'risk', overlays: ['confidence', 'detections', 'wildlife', 'units', 'zones'] },
  wildlife: { base: 'none', overlays: ['wildlife', 'devices'] },
  fire: { base: 'risk', overlays: ['confidence', 'detections', 'assets'] },
  resources: { base: 'risk', overlays: ['units', 'zones', 'assets'] },
  scenario: { base: 'none', overlays: ['assets'] },
  simulation: { base: 'none', overlays: ['assets'] },
  data: { base: 'risk', overlays: [] },
};

const MODES: ModeId[] = ['control', 'wildlife', 'fire', 'resources', 'scenario', 'simulation', 'data'];
const modeFromHash = (): ModeId => {
  const h = window.location.hash.replace(/^#\/command\/?/, '') as ModeId;
  return MODES.includes(h) ? h : 'control';
};

interface Store {
  data: Bootstrap;
  mode: ModeId;
  setMode: (m: ModeId) => void;
  hour: number;
  setHour: (h: number) => void;
  playing: boolean;
  setPlaying: (p: boolean) => void;
  /** playback speed of the time line and of the scenario */
  speed: PlaySpeed;
  setSpeed: (s: PlaySpeed) => void;
  base: BaseLayer;
  setBase: (b: BaseLayer) => void;
  overlays: Set<Overlay>;
  toggleOverlay: (o: Overlay) => void;
  risks: CellRisk[];
  summary: ReturnType<typeof summarize>;
  trend: { hour: number; mean: number; hiShare: number; critShare: number }[];
  plans: AllocationPlan[];
  planId: string;
  setPlanId: (id: string) => void;
  selectedCell: [number, number] | null;
  setSelectedCell: (c: [number, number] | null) => void;
  selectedAnomalyId: string | null;
  setSelectedAnomalyId: (id: string | null) => void;
  selectedUnitId: string | null;
  setSelectedUnitId: (id: string | null) => void;
  anomalies: WildlifeAnomaly[];
  setAnomalyState: (id: string, state: EventState, note: string) => void;
  requestMonitoring: (anomalyId: string) => Promise<void>;
  devices: Bootstrap['devices'];
  sim: {
    params: SimParams;
    setParams: (p: Partial<SimParams>) => void;
    output: ScenarioOutput | null;
    running: boolean;
    run: () => Promise<void>;
    minute: number;
    setMinute: (m: number) => void;
    playing: boolean;
    setPlaying: (p: boolean) => void;
    view: SimView;
    setView: (v: SimView) => void;
    pickingIgnition: boolean;
    setPickingIgnition: (p: boolean) => void;
  };
  toasts: Toast[];
  toast: (text: string, tone?: Toast['tone']) => void;
  mapRef: React.MutableRefObject<MLMap | null>;
  flyToCell: (row: number, col: number, zoom?: number) => void;
  showGuide: boolean;
  setShowGuide: (v: boolean) => void;
}

const Ctx = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('useStore outside provider');
  return s;
}

export function StoreProvider({ data, children }: { data: Bootstrap; children: ReactNode }) {
  const [mode, setModeState] = useState<ModeId>(modeFromHash);
  const [hour, setHour] = useState(NOW_INDEX);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaySpeed>(1);
  const [base, setBase] = useState<BaseLayer>(MODE_PRESETS[modeFromHash()].base);
  const [overlays, setOverlays] = useState<Set<Overlay>>(new Set(MODE_PRESETS[modeFromHash()].overlays));
  const [planId, setPlanId] = useState('B');
  const [selectedCell, setSelectedCell] = useState<[number, number] | null>(null);
  const [selectedAnomalyId, setSelectedAnomalyId] = useState<string | null>('W-01');
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [anomalies, setAnomalies] = useState(data.anomalies);
  const [devices, setDevices] = useState(data.devices);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [showGuide, setShowGuide] = useState(() => {
    try { return localStorage.getItem('ts-guide-seen') !== '1'; } catch { return true; }
  });
  const mapRef = useRef<MLMap | null>(null);

  const now = data.weather[Math.min(NOW_INDEX, data.weather.length - 1)];
  const [params, setParamsState] = useState<SimParams>({
    ignition: DEFAULT_IGNITION,
    wind_speed_m_s: now.wind_speed_m_s,
    wind_from_deg: now.wind_from_deg,
    rh_pct: now.relative_humidity_pct,
    horizon_min: 360,
  });
  const [output, setOutput] = useState<ScenarioOutput | null>(null);
  const [running, setRunning] = useState(false);
  const [minute, setMinute] = useState(0);
  const [simPlaying, setSimPlaying] = useState(false);
  const [view, setView] = useState<SimView>('optimised');
  const [pickingIgnition, setPickingIgnition] = useState(false);

  const toast = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, tone, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);

  const setMode = useCallback((m: ModeId) => {
    if (window.location.hash !== `#/command/${m}`) window.location.hash = `/command/${m}`;
    setModeState(m);
    setBase(MODE_PRESETS[m].base);
    setOverlays(new Set(MODE_PRESETS[m].overlays));
  }, []);

  useEffect(() => {
    const onHash = () => {
      const m = modeFromHash();
      setModeState(m);
      setBase(MODE_PRESETS[m].base);
      setOverlays(new Set(MODE_PRESETS[m].overlays));
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Replay playback over the 72 h series.
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setHour((h) => (h + 1) % HOURS), 700 / speed);
    return () => clearInterval(id);
  }, [playing, speed]);

  // Scenario playback.
  useEffect(() => {
    if (!simPlaying || !output) return;
    const id = setInterval(() => {
      setMinute((m) => {
        const next = m + (speed === 4 ? 20 : 10);
        if (next >= params.horizon_min) { setSimPlaying(false); return params.horizon_min; }
        return next;
      });
    }, speed === 1 ? 120 : 60);
    return () => clearInterval(id);
  }, [simPlaying, output, params.horizon_min, speed]);

  const toggleOverlay = useCallback((o: Overlay) => {
    setOverlays((prev) => {
      const next = new Set(prev);
      if (next.has(o)) next.delete(o); else next.add(o);
      return next;
    });
  }, []);

  const risks = useMemo(() => computeRisk(data.terrain, data.weather[hour]), [data, hour]);
  const summary = useMemo(() => summarize(risks), [risks]);
  const trend = useMemo(
    () => data.weather.map((w, h) => {
      const s = summarize(computeRisk(data.terrain, w));
      const n = data.terrain.length;
      return { hour: h, mean: s.mean, hiShare: (s.counts.high + s.counts.critical) / n, critShare: s.counts.critical / n };
    }),
    [data],
  );
  const plans = useMemo(() => buildPlans(data.zones, data.units, data.terrain, risks), [data, risks]);

  const setAnomalyState = useCallback((id: string, state: EventState, note: string) => {
    setAnomalies((list) => list.map((a) => {
      if (a.id !== id) return a;
      const log = a.log.map((s) => (s.step === 7 ? { ...s, status: 'done' as const, at_utc: isoAtHour(NOW_INDEX, 20), actor: 'operator' as const, note } : s));
      return { ...a, state, log };
    }));
  }, []);

  const requestMonitoringFor = useCallback(async (anomalyId: string) => {
    const a = anomalies.find((x) => x.id === anomalyId);
    if (!a) return;
    const res = await api.requestMonitoring(a.nearby_device_ids);
    setDevices((ds) => ds.map((d) => (res.requested.includes(d.id) && d.sampling === 'normal' ? { ...d, sampling: 'requested' } : d)));
    setAnomalies((list) => list.map((x) => {
      if (x.id !== anomalyId) return x;
      const log = x.log.map((s) => {
        if (s.step === 2 && s.status !== 'done') return { ...s, status: 'done' as const, at_utc: isoAtHour(NOW_INDEX, 15), actor: 'system' as const };
        if (s.step === 3) return { ...s, status: 'done' as const, at_utc: isoAtHour(NOW_INDEX, 16), actor: 'operator' as const, note: `Requested ${res.requested.join(', ')} (simulated)` };
        if (s.step === 4 && s.status === 'pending') return { ...s, status: 'active' as const };
        return s;
      });
      return { ...x, state: x.state === 'detected' ? 'investigating' : x.state, log };
    }));
    toast(
      `Monitoring requested from ${res.requested.length} device${res.requested.length === 1 ? '' : 's'} (simulated)` +
        (res.unreachable.length ? `. ${res.unreachable.join(', ')} offline` : ''),
      res.unreachable.length ? 'warn' : 'ok',
    );
  }, [anomalies, toast]);

  const run = useCallback(async () => {
    setRunning(true);
    setSimPlaying(false);
    try {
      const out = await api.runSimulation(data.terrain, data.weather[hour], data.units, data.assets, params);
      setOutput(out);
      setMinute(0);
      setSimPlaying(true);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Simulation failed', 'warn');
    } finally {
      setRunning(false);
    }
  }, [data, hour, params, toast]);

  const setParams = useCallback((p: Partial<SimParams>) => {
    setParamsState((prev) => ({ ...prev, ...p }));
    setOutput(null);
    setSimPlaying(false);
    setMinute(0);
  }, []);

  const flyToCell = useCallback((row: number, col: number, zoom = 14.2) => {
    goTo(row, col, zoom);
  }, []);

  const value: Store = {
    data, mode, setMode, hour, setHour, playing, setPlaying, speed, setSpeed, base, setBase, overlays, toggleOverlay,
    risks, summary, trend, plans, planId, setPlanId,
    selectedCell, setSelectedCell, selectedAnomalyId, setSelectedAnomalyId, selectedUnitId, setSelectedUnitId,
    anomalies, setAnomalyState, requestMonitoring: requestMonitoringFor, devices,
    sim: {
      params, setParams, output, running, run, minute, setMinute, playing: simPlaying, setPlaying: setSimPlaying,
      view, setView, pickingIgnition, setPickingIgnition,
    },
    toasts, toast, mapRef, flyToCell,
    showGuide,
    setShowGuide: (v: boolean) => {
      setShowGuide(v);
      if (!v) { try { localStorage.setItem('ts-guide-seen', '1'); } catch { /* storage unavailable */ } }
    },
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
