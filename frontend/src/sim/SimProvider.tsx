// React state for the Live simulation screen: one engine run, playback over
// its frames, operator actions, and the strategy comparison.
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useStore } from '../state/store';
import { canSave, savedWhere, saveSimComparison, saveSimRun } from '../services/api';
import { sourceInfo } from '../services/source';
import { Engine } from './engine';
import { comparisonPayload, configIdFor, runPayload, withDbScenarios } from './persist';
import { COMPARISON_VARIANTS, REPLAN_VARIANTS, SCENARIOS } from './params';
import { runComparison, type ComparisonResult } from './compare';
import type { DisruptionSpec, Frame, ReplanMode, Signal, SimConfig, SimEvent } from './types';
import type { OperatorAction, SimInputs } from './world';
import { SimContext } from './simContext';

export interface SimSettings {
  scenarioId: string;
  signals: Signal[];
  strategy: 'baseline' | 'optimised';
  /** true = the written operator policy decides; false = you verify and dismiss. */
  operatorAuto: boolean;
  seed: number;
  /** Replaces the scenario's first ignition when set. */
  ignition: [number, number] | null;
  /** Wind Shift: keep the first plan ('none') or re-plan units across fronts when things change ('adaptive'). */
  replan: ReplanMode;
}

/** What Compare runs: the four detection and response setups, or Original vs Adaptive replanning. */
export type CompareMode = 'strategies' | 'replan';

/** Whether the current run has been saved to the database. */
export interface SaveStatus {
  state: 'off' | 'waiting' | 'saving' | 'saved' | 'failed';
  id: string | null;
  error: string | null;
}

export type Speed = 1 | 2 | 4;
const TICK_MS: Record<Speed, number> = { 1: 420, 2: 210, 4: 90 };

interface SimCtx {
  inputs: SimInputs;
  scenarios: SimConfig[];
  scenario: SimConfig;
  config: SimConfig;
  settings: SimSettings;
  setSettings: (p: Partial<SimSettings>) => void;
  engine: Engine | null;
  /** Bumps whenever the engine changes, so memoised views refresh. */
  version: number;
  stale: boolean;
  start: () => void;
  reset: () => void;
  runToEnd: () => void;
  tick: number;
  setTick: (t: number) => void;
  maxTick: number;
  frame: Frame | null;
  /** True when the view shows the newest simulated step (actions only apply there). */
  atHead: boolean;
  events: SimEvent[];
  playing: boolean;
  setPlaying: (p: boolean) => void;
  speed: Speed;
  setSpeed: (s: Speed) => void;
  act: (a: OperatorAction) => void;
  /** Injects a disruption into the running simulation; it applies at the start of the next step. */
  disrupt: (spec: DisruptionSpec) => void;
  /** Disruptions sent but not yet applied (they wait for the next step). */
  pendingDisruptions: number;
  /** Picking a cell on the map for a new fire during a run. */
  pickingFire: boolean;
  setPickingFire: (p: boolean) => void;
  pickingIgnition: boolean;
  setPickingIgnition: (p: boolean) => void;
  showTruth: boolean;
  setShowTruth: (v: boolean) => void;
  /** Saving of the current run, and of the last comparison, to the database. */
  saved: SaveStatus;
  compareSaved: SaveStatus;
  compare: {
    running: boolean;
    done: number;
    total: number;
    seeds: number;
    setSeeds: (n: number) => void;
    mode: CompareMode;
    setMode: (m: CompareMode) => void;
    result: ComparisonResult | null;
    run: () => void;
    cancel: () => void;
  };
}

export function useSim(): SimCtx {
  const s = useContext(SimContext) as SimCtx | null;
  if (!s) throw new Error('useSim outside SimProvider');
  return s;
}

const allScenarios = () => withDbScenarios(sourceInfo().simConfigs);

const OFF: SaveStatus = { state: 'off', id: null, error: null };

export function SimProvider({ children }: { children: ReactNode }) {
  const { data, toast } = useStore();
  const herds = sourceInfo().herds;
  const inputs = useMemo<SimInputs>(() => ({
    terrain: data.terrain, weather: data.weather, units: data.units,
    devices: data.devices.filter((d) => d.kind === 'camera_trap' || d.kind === 'thermal_camera'),
    assets: data.assets,
    herds: herds ?? undefined,
  }), [data, herds]);
  const scenarios = useMemo(allScenarios, []);

  const [settings, setSettingsState] = useState<SimSettings>(() => ({
    scenarioId: SCENARIOS[0].id,
    signals: [...SCENARIOS[0].policy.signals],
    strategy: SCENARIOS[0].policy.strategy === 'baseline' ? 'baseline' : 'optimised',
    operatorAuto: true,
    seed: SCENARIOS[0].seed,
    ignition: null,
    replan: SCENARIOS[0].policy.replan ?? 'none',
  }));
  const scenario = scenarios.find((s) => s.id === settings.scenarioId) ?? scenarios[0];

  const config = useMemo<SimConfig>(() => {
    const ign = settings.ignition
      ? [{ row: settings.ignition[0], col: settings.ignition[1], at_min: scenario.ignitions[0]?.at_min ?? 60 }, ...scenario.ignitions.slice(1)]
      : scenario.ignitions;
    return {
      ...scenario,
      seed: settings.seed,
      ignitions: ign,
      policy: {
        ...scenario.policy,
        signals: settings.signals,
        strategy: settings.strategy,
        replan: settings.replan,
        operator: { ...scenario.policy.operator, auto: settings.operatorAuto },
      },
    };
  }, [scenario, settings]);

  const engineRef = useRef<Engine | null>(null);
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const [stale, setStale] = useState(false);
  const [tick, setTickRaw] = useState(0);
  const tickRef = useRef(0);
  const setTickState = useCallback((t: number) => { tickRef.current = t; setTickRaw(t); }, []);
  const seenAlerts = useRef(new Set<string>());
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>(1);
  const [pickingIgnition, setPickingIgnition] = useState(false);
  const [pickingFire, setPickingFire] = useState(false);
  const [showTruth, setShowTruth] = useState(true);
  const maxTick = Math.round(config.duration_min / 10);

  const setSettings = useCallback((p: Partial<SimSettings>) => {
    setSettingsState((prev) => {
      const next = { ...prev, ...p };
      if (p.scenarioId && p.scenarioId !== prev.scenarioId) {
        const sc = scenarios.find((s) => s.id === p.scenarioId) ?? scenarios[0];
        next.ignition = null;
        next.seed = p.seed ?? sc.seed;
        next.replan = p.replan ?? sc.policy.replan ?? 'none';
      }
      return next;
    });
    if (engineRef.current) { setStale(true); setPlaying(false); }
  }, [scenarios]);

  /** Advances the engine until it has simulated step t (or finished). */
  const ensure = useCallback((t: number) => {
    const e = engineRef.current;
    if (!e) return 0;
    while (e.w.tick < t && !e.done) e.step();
    return Math.min(t, e.w.tick);
  }, []);

  const setTick = useCallback((t: number) => {
    const e = engineRef.current;
    if (!e) return;
    const target = Math.max(0, Math.min(maxTick, Math.round(t)));
    setTickState(ensure(target));
    bump();
  }, [ensure, maxTick, bump, setTickState]);

  // Operator actions taken in this run (disruptions included), saved with it.
  const actions = useRef<{ tick: number; action: OperatorAction }[]>([]);
  const disruptSeq = useRef(0);
  const startedAt = useRef(0);
  const [saved, setSaved] = useState<SaveStatus>(OFF);
  const savedEngine = useRef<Engine | null>(null);

  const start = useCallback(() => {
    engineRef.current = new Engine(inputs, config);
    actions.current = [];
    startedAt.current = Date.now();
    setSaved(canSave() ? { state: 'waiting', id: null, error: null } : OFF);
    seenAlerts.current = new Set();
    setStale(false);
    setTickState(0);
    setPickingIgnition(false);
    setPickingFire(false);
    disruptSeq.current = 0;
    bump();
    setPlaying(true);
  }, [inputs, config, bump, setTickState]);

  const reset = useCallback(() => {
    engineRef.current = null;
    setPickingFire(false);
    setSaved(OFF);
    setStale(false);
    setPlaying(false);
    setTickState(0);
    bump();
  }, [bump, setTickState]);

  const runToEnd = useCallback(() => {
    setPlaying(false);
    setTick(maxTick);
  }, [setTick, maxTick]);

  // Playback. In manual-operator mode, pause when a new alert needs a decision.
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const e = engineRef.current;
      const t = tickRef.current;
      if (!e || t >= maxTick) { setPlaying(false); return; }
      const next = ensure(t + 1);
      if (!e.w.policy.operator.auto) {
        const waiting = e.frames[next]?.alerts.filter((a) => a.state === 'potential_fire' && !seenAlerts.current.has(a.id)) ?? [];
        if (waiting.length) {
          waiting.forEach((a) => seenAlerts.current.add(a.id));
          setPlaying(false);
          toast(`${waiting.map((a) => a.id).join(', ')} needs your decision: verify or dismiss`, 'warn');
        }
      }
      if (next >= maxTick || e.done) setPlaying(false);
      setTickState(next);
      bump();
    }, TICK_MS[speed]);
    return () => clearInterval(id);
  }, [playing, speed, maxTick, ensure, bump, toast, setTickState]);

  const engine = engineRef.current;
  const frame = engine ? engine.frames[Math.min(tick, engine.frames.length - 1)] ?? null : null;
  const atHead = !!engine && tick === engine.w.tick;

  const act = useCallback((a: OperatorAction) => {
    const e = engineRef.current;
    if (!e) return;
    if (tick !== e.w.tick) { toast('Go to the latest step to act: earlier steps are a replay', 'warn'); return; }
    e.act(a);
    actions.current.push({ tick: e.w.tick, action: a });
    bump();
  }, [tick, bump, toast]);

  const disrupt = useCallback((spec: DisruptionSpec) => {
    const e = engineRef.current;
    if (!e || e.done) return;
    disruptSeq.current += 1;
    act({ kind: 'disrupt', id: `OP-${disruptSeq.current}`, by: 'You', spec });
    toast(`Disruption sent: it applies at the start of the next step${e.w.policy.replan === 'adaptive' ? ', then units are re-planned' : ''}`, 'ok');
  }, [act, toast]);
  const pendingDisruptions = engine ? engine.w.queue.filter((q) => q.kind === 'disrupt').length : 0;

  // Save each finished run once: to the database (frames, events, metrics, operator actions), or online in this browser.
  useEffect(() => {
    const e = engineRef.current;
    if (!e || !e.done || savedEngine.current === e || !canSave()) return;
    savedEngine.current = e;
    setSaved({ state: 'saving', id: null, error: null });
    const cfg = { ...config, id: configIdFor(scenario, settings.ignition) };
    saveSimRun(runPayload(e, cfg, actions.current, startedAt.current))
      .then((r) => {
        if (engineRef.current !== e) return;
        setSaved({ state: 'saved', id: r.run_id, error: null });
        toast(`Run saved ${savedWhere()}${sourceInfo().savesIn === 'database' ? ` (sim_runs, ${r.run_id.slice(0, 8)})` : ''}`, 'ok');
      })
      .catch((err: unknown) => {
        if (engineRef.current !== e) return;
        const msg = err instanceof Error ? err.message : String(err);
        setSaved({ state: 'failed', id: null, error: msg });
        toast(`Run not saved ${savedWhere()}: ${msg}`, 'warn');
      });
  }, [version, config, scenario, settings.ignition, toast]);

  const events = useMemo(
    () => (engine ? engine.w.events.filter((ev) => ev.tick <= tick) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine, tick, version],
  );

  // ---- strategy comparison ----
  const [cmpRunning, setCmpRunning] = useState(false);
  const [cmpDone, setCmpDone] = useState(0);
  const [cmpTotal, setCmpTotal] = useState(0);
  const [cmpSeeds, setCmpSeeds] = useState(10);
  const [cmpMode, setCmpMode] = useState<CompareMode>(() => (scenario.disruptions?.length ? 'replan' : 'strategies'));
  const [cmpResult, setCmpResult] = useState<ComparisonResult | null>(null);
  const [compareSaved, setCompareSaved] = useState<SaveStatus>(OFF);
  const cancelled = useRef(false);
  const runCompare = useCallback(() => {
    cancelled.current = false;
    setCmpRunning(true);
    setCmpResult(null);
    setCmpDone(0);
    // Replanning variants keep this run's signals and strategy and change only the replanning policy.
    const variants = cmpMode === 'replan'
      ? REPLAN_VARIANTS.map((v) => ({ name: v.name, short: v.short, policy: { ...config.policy, replan: v.replan } }))
      : COMPARISON_VARIANTS.map((v) => ({ ...v, policy: { ...v.policy, replan: config.policy.replan } }));
    setCmpTotal(variants.length * cmpSeeds);
    const seeds = Array.from({ length: cmpSeeds }, (_, i) => i + 1);
    runComparison(inputs, config, variants, seeds, (d, t) => { setCmpDone(d); setCmpTotal(t); }, () => cancelled.current)
      .then((r) => {
        if (!r) return;
        setCmpResult(r);
        if (!canSave()) return;
        setCompareSaved({ state: 'saving', id: null, error: null });
        saveSimComparison(comparisonPayload({ ...config, id: configIdFor(scenario, settings.ignition) }, r))
          .then((s) => { setCompareSaved({ state: 'saved', id: s.comparison_id, error: null }); toast(`Comparison saved ${savedWhere()} (${s.runs} runs)`, 'ok'); })
          .catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            setCompareSaved({ state: 'failed', id: null, error: msg });
            toast(`Comparison not saved ${savedWhere()}: ${msg}`, 'warn');
          });
      })
      .catch((e: unknown) => toast(e instanceof Error ? e.message : 'Comparison failed', 'warn'))
      .finally(() => setCmpRunning(false));
  }, [inputs, config, cmpSeeds, cmpMode, toast, scenario, settings.ignition]);
  // A comparison only describes the scenario and setup it ran on.
  useEffect(() => { setCmpResult(null); setCompareSaved(OFF); }, [scenario.id, settings.ignition, cmpMode]);
  useEffect(() => { setCmpMode(scenario.disruptions?.length ? 'replan' : 'strategies'); }, [scenario.id, scenario.disruptions]);

  const value: SimCtx = {
    inputs, scenarios, scenario, config, settings, setSettings, saved, compareSaved,
    engine, version, stale, start, reset, runToEnd,
    tick, setTick, maxTick, frame, atHead, events,
    playing, setPlaying, speed, setSpeed, act, disrupt, pendingDisruptions, pickingFire, setPickingFire,
    pickingIgnition, setPickingIgnition, showTruth, setShowTruth,
    compare: {
      running: cmpRunning, done: cmpDone, total: cmpTotal, seeds: cmpSeeds, setSeeds: setCmpSeeds, mode: cmpMode, setMode: setCmpMode,
      result: cmpResult, run: runCompare, cancel: () => { cancelled.current = true; },
    },
  };
  return <SimContext.Provider value={value}>{children}</SimContext.Provider>;
}
