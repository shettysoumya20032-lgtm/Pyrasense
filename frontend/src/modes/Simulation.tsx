// Live simulation: pick a scenario, run the engine step by step, act as the
import HoldButton from '../components/vendor/react-bits/HoldButton';
// operator, and compare detection and response strategies on identical runs.
import { useMemo, useState } from 'react';
import { BellRing, ChevronDown, ChevronRight, Clock, Crosshair, Hourglass, PawPrint, Truck, Dices, FastForward, Flame, HardDrive, Pause, Play, RotateCcw, SkipBack, SkipForward, Square, Wind, Wrench } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useStore } from '../state/store';
import { useSim, type SaveStatus, type Speed } from '../sim/SimProvider';
import { canSave, savedWhere } from '../services/api';
import { sourceInfo } from '../services/source';
import { METRIC_META } from '../sim/metrics';
import { COMPARISON_VARIANTS, REPLAN_VARIANTS } from '../sim/params';
import type { AlertSource, AlertState, DisruptionSpec, EventTone, FireAlert, HerdState, MetricKey, Signal, SimConfig, UnitPhase } from '../sim/types';
import type { WildlifeAnomaly } from '../types';
import { HwSeg, Meter, Section, StateChip, Switch } from '../components/ui';
import { C, STATE } from '../theme';
import { GRID } from '../config';
import { Kpi } from '../components/layout/Shell';
import { mapped } from '../three/open';

// ---------- shared labels ----------
export const SOURCE_LABEL: Record<AlertSource, string> = {
  wildlife_anomaly: 'Wildlife anomaly', camera: 'Camera trap smoke', thermal: 'Thermal hot spot', satellite: 'Satellite',
};
export const ALERT_STATE: Record<AlertState, { label: string; color: string }> = {
  potential_fire: { label: 'Potential fire', color: C.orange },
  verified_incident: { label: 'Verified incident', color: C.red },
  dismissed: { label: 'Dismissed', color: C.dim },
};
export const HERD_STATE: Record<HerdState, { label: string; color: string }> = {
  normal: { label: 'Normal', color: '#b9b6aa' },
  fleeing: { label: 'Fleeing', color: C.red },
  displaced: { label: 'Displaced', color: C.amber },
  disturbed: { label: 'Disturbed by people', color: C.lichen },
  aggregated: { label: 'Gathered', color: C.blue },
};
export const PHASE: Record<UnitPhase, { label: string; color: string }> = {
  standby: { label: 'Standby', color: C.veg },
  unavailable: { label: 'Unavailable', color: C.dim },
  cooldown: { label: 'Cooldown', color: C.amber },
  en_route: { label: 'En route', color: C.mist },
  building_line: { label: 'Building line', color: C.orange },
  holding: { label: 'Holding line', color: C.mist },
};
export const TONE: Record<EventTone, string> = {
  fire: C.red, wildlife: C.amber, camera: C.mist, satellite: '#d6d3c8', alert: C.orange, operator: C.lichen, unit: C.blue, info: C.dim,
};
const SIGNALS: { id: Signal; label: string; hint: string }[] = [
  { id: 'satellite', label: 'Satellite', hint: 'Terra and Aqua overpasses, 1 km pixels, four passes a day' },
  { id: 'camera', label: 'Camera network', hint: 'Camera trap smoke sightings and thermal hot spots' },
  { id: 'wildlife', label: 'Wildlife signal', hint: 'Unusual animal movement, then a closer look by nearby cameras' },
];

/** IST clock time for a UTC instant. */
export function ist(utc: string) {
  const d = new Date(Date.parse(utc) + 330 * 60_000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}
const tPlus = (m: number) => `T+${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
const fmtMetric = (k: MetricKey, v: number | null) => {
  if (v === null) return '—';
  const u = METRIC_META[k].unit;
  return u === 'min' ? `${Math.round(v)} min` : u === 'ha' ? `${Math.round(v)} ha` : u === '%' ? `${Math.round(v)}%` : String(Math.round(v * 10) / 10);
};

/** Plain words for one scheduled or injected disruption. */
export function describeDisruption(d: DisruptionSpec, unitName: (id: string) => string): string {
  const parts: string[] = [];
  const w = d.wind;
  if (w) {
    const bits: string[] = [];
    if (w.shift_deg !== undefined) bits.push(Math.abs(w.shift_deg) === 180 ? 'wind reverses' : `wind turns ${w.shift_deg}°`);
    if (w.wind_from_deg !== undefined) bits.push(`wind from ${w.wind_from_deg}°`);
    if (w.wind_speed_m_s !== undefined) bits.push(`${w.wind_speed_m_s} m/s`);
    if (w.speed_factor !== undefined) bits.push(`wind ×${w.speed_factor}`);
    if (w.relative_humidity_pct !== undefined) bits.push(`humidity ${w.relative_humidity_pct}%`);
    if (bits.length) parts.push(bits.join(' at '));
  }
  for (const id of d.unit_failures ?? []) parts.push(`${unitName(id)} fails`);
  for (const g of d.ignitions ?? []) parts.push(`new fire at ${g.row}, ${g.col}`);
  return parts.join(', ') || 'nothing';
}

function SimBadge() {
  return <span className="chip" style={{ color: C.amber, height: 18, fontSize: 11 }}>Simulated</span>;
}

// ---------- right panel ----------
export function SimulationPanel() {
  const sim = useSim();
  return (
    <div className="flex flex-col">
      <div className="px-4 py-2.5 border-b border-line text-[12px] text-mute bg-s2/60">
        <span className="text-amber font-semibold">Every event here is simulated.</span> The engine moves in 10-minute steps over{' '}
        {sourceInfo().kind === 'database' && sourceInfo().terrainReal ? 'real terrain and real hourly weather from the database' : 'synthetic terrain and weather'}.
        Fire, animals, cameras, satellites, alerts and units all come from it. Nothing is an observation and no hardware is contacted.
      </div>
      {!sim.engine ? <Setup /> : <Live />}
      <Comparison />
    </div>
  );
}

function Setup() {
  const sim = useSim();
  const { settings, setSettings, scenario, config } = sim;
  const realMap = sourceInfo().kind === 'database' && sourceInfo().terrainReal;
  const toggleSignal = (s: Signal, on: boolean) =>
    setSettings({ signals: on ? [...settings.signals, s] : settings.signals.filter((x) => x !== s) });
  return (
    <>
      <Section title="1. Scenario">
        <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Scenario">
          {sim.scenarios.map((sc) => {
            const on = sc.id === settings.scenarioId;
            return (
              <button
                key={sc.id} type="button" role="radio" aria-checked={on}
                onClick={() => setSettings({ scenarioId: sc.id })}
                className={`text-left rounded-[10px] border px-3 py-2 transition-colors ${on ? 'border-amber bg-s2' : 'border-line hover:border-line2 hover:bg-s2/60'}`}
              >
                <span className="flex items-center gap-2">
                  <span className={`w-3 h-3 rounded-full border-2 flex-none ${on ? 'border-amber bg-amber' : 'border-line2'}`} />
                  <span className="text-[13px] font-semibold">{sc.name}</span>
                  {(sc as { from_database?: boolean }).from_database && <span className="chip ml-auto flex-none" style={{ color: C.mist }} title="Stored in the database (sim_configs)">From database</span>}
                </span>
                {on && (
                  <span className="block mt-1 pl-5">
                    <span className="block text-[12px] text-mute">{sc.description}</span>
                    <span className="block text-[12px] mt-1"><span className="text-dim">Tests: </span>{sc.tests}</span>
                    {realMap && !(sc as { from_database?: boolean }).from_database && (
                      <span className="block text-[11px] mt-1 text-dim">
                        Written for the demo map. Fires spread differently on the real landscape and weather (here, humid nights and light wind keep
                        them small), so this run can play out differently from its description. Compare strategies shows the range over many seeds.
                      </span>
                    )}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex items-center gap-2 text-[12px]">
          <span className="text-mute flex-1">
            {config.ignitions.length
              ? `Fire start: ${config.ignitions.map((i) => `${i.row}, ${i.col} at ${tPlus(i.at_min)}`).join(' and ')}${settings.ignition ? ' (moved by you)' : ''}`
              : 'No fire in this scenario'}
          </span>
          {settings.ignition && <button className="btn !min-h-7 text-[12px]" onClick={() => setSettings({ ignition: null })}>Reset</button>}
          <button className="btn !min-h-7 text-[12px]" aria-pressed={sim.pickingIgnition} onClick={() => sim.setPickingIgnition(!sim.pickingIgnition)}>
            <Crosshair size={13} /> {sim.pickingIgnition ? 'Click the map…' : scenario.ignitions.length ? 'Move fire' : 'Add a fire'}
          </button>
        </div>
      </Section>

      <Section title="2. Detection signals">
        <p className="text-[12px] text-dim mb-2">Cameras and satellites always run. This sets which of them may raise a fire alert.</p>
        {SIGNALS.map((s) => (
          <label key={s.id} htmlFor={`sig-${s.id}`} className="flex items-center gap-3 py-1.5 cursor-pointer">
            <Switch id={`sig-${s.id}`} label={s.label} checked={settings.signals.includes(s.id)} onChange={(v) => toggleSignal(s.id, v)} />
            <span>
              <span className="block text-[13px]">{s.label}</span>
              <span className="block text-[11px] text-dim">{s.hint}</span>
            </span>
          </label>
        ))}
      </Section>

      <Section title="3. Response and operator">
        <div className="flex flex-col gap-3">
          <div>
            <div className="label mb-1">Where units go</div>
            <HwSeg label="Response strategy" value={settings.strategy} onChange={(v) => setSettings({ strategy: v })}
              options={[{ value: 'baseline', label: 'Baseline' }, { value: 'optimised', label: 'Optimised' }]} />
            <p className="text-[11px] text-dim mt-1">
              {settings.strategy === 'baseline'
                ? 'Each unit drives to the reported fire location and builds line there.'
                : 'Units forecast the fire 6 hours ahead and cut off its head or protect threatened places.'}
            </p>
          </div>
          <div>
            <div className="label mb-1">When things change</div>
            <HwSeg label="Replanning" value={settings.replan} onChange={(v) => setSettings({ replan: v })}
              options={[{ value: 'none', label: 'Original plan' }, { value: 'adaptive', label: 'Adaptive' }]} />
            <p className="text-[11px] text-dim mt-1">
              {settings.replan === 'none'
                ? 'The first plan stands. Units already working stay put; only idle units go to a new fire.'
                : 'After a wind change, a lost unit or a newly reported fire, the planner forecasts 3 hours ahead and moves units between fires when that saves at least 1 ha.'}
            </p>
            <ScheduledDisruptions sc={config} />
          </div>
          <div>
            <div className="label mb-1">Who verifies alerts</div>
            <HwSeg label="Operator" value={settings.operatorAuto ? 'auto' : 'manual'} onChange={(v) => setSettings({ operatorAuto: v === 'auto' })}
              options={[{ value: 'auto', label: 'Written policy' }, { value: 'manual', label: 'You decide' }]} />
            <p className="text-[11px] text-dim mt-1">
              {settings.operatorAuto
                ? 'A fixed policy verifies each potential fire 10 minutes after it is raised and dismisses contradicted wildlife anomalies.'
                : 'Playback pauses at every new alert. Nothing is dispatched until you verify it.'}
            </p>
          </div>
          <div>
            <div className="label mb-1">Random seed</div>
            <div className="flex items-center gap-2">
              <input
                type="number" min={0} value={settings.seed}
                onChange={(e) => setSettings({ seed: Math.max(0, Math.floor(+e.target.value || 0)) })}
                className="w-24 h-8 px-2 rounded-[10px] bg-s2 border border-line2 font-mono text-[13px]" aria-label="Random seed"
              />
              <button className="btn !min-h-8" onClick={() => setSettings({ seed: Math.floor(Math.random() * 10_000) })}><Dices size={14} /> New</button>
              <span className="text-[11px] text-dim">Same seed, same run.</span>
            </div>
          </div>
        </div>
      </Section>

      <div className="px-4 py-3 border-b border-line">
        <button className="btn btn-primary w-full justify-center" onClick={sim.start}><Play size={14} /> Run simulation</button>
        <p className="text-[11px] text-dim mt-2">
          {Math.round(config.duration_min / 60)} simulated hours from {ist(config.start_utc)} IST, in 10-minute steps.
          {canSave() ? ` The finished run is saved ${savedWhere()}.` : ''}
        </p>
      </div>
    </>
  );
}

function Live() {
  const sim = useSim();
  const { frame, config, engine } = sim;
  if (!frame || !engine) return null;
  const done = engine.done && sim.tick === sim.maxTick;
  const manual = !config.policy.operator.auto;
  return (
    <>
      <div className="px-4 py-3 border-b border-line flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-semibold truncate">{config.name}</div>
            <div className="text-[11px] text-dim">
              {config.policy.signals.map((s) => SIGNALS.find((x) => x.id === s)!.label).join(' + ') || 'No alert signals'} , {' '}
              {config.policy.strategy} response, {config.policy.replan === 'adaptive' ? 'adaptive replanning' : 'original plan'}, {manual ? 'you decide' : 'written policy'}, seed {config.seed}
            </div>
          </div>
          <button className="btn !min-h-8" onClick={sim.start} title="Run again with the same setup"><RotateCcw size={14} /></button>
          <button className="btn !min-h-8" onClick={sim.reset}><Square size={13} /> Setup</button>
        </div>
        <SaveLine s={sim.saved} what="Run" />
        {sim.stale && <p className="text-[12px] text-amber">Setup changed. Press Setup or the restart button to run with the new settings.</p>}
        {manual && !sim.atHead && <p className="text-[12px] text-amber">You are viewing an earlier step. Go to the latest step to act.</p>}
      </div>

      <Section title="Now" aside={<SimBadge />}>
        <div className="flex items-baseline gap-3">
          <span className="font-mono text-[26px] font-semibold leading-none">{ist(frame.utc)}</span>
          <span className="text-[12px] text-mute">IST, {tPlus(frame.t_min)}, step {frame.tick} of {sim.maxTick}</span>
        </div>
        <div className="grid grid-cols-3 gap-3 mt-3">
          <Stat k="Wind" v={`${frame.weather.wind_speed_m_s.toFixed(1)} m/s`} sub={`from ${Math.round(frame.weather.wind_from_deg)}°`} />
          <Stat k="Humidity" v={`${Math.round(frame.weather.relative_humidity_pct)}%`} />
          <Stat k="Air" v={`${frame.weather.temperature_c.toFixed(1)} °C`} />
          <Stat k="Burning now" v={`${frame.burning_ha} ha`} color={frame.burning_ha ? C.red : undefined} />
          <Stat k="Burned out" v={`${frame.burned_ha} ha`} />
          <Stat k="Fire line" v={`${((frame.line_cells * GRID.cellMeters) / 1000).toFixed(1)} km`} color={frame.line_cells ? C.mist : undefined} />
        </div>
        {sim.showTruth && frame.burning_ha + frame.burned_ha === 0 && config.ignitions.some((i) => i.at_min > frame.t_min) && (
          <p className="text-[11px] text-dim mt-2">Truth: the fire starts at {tPlus(config.ignitions[0].at_min)}.</p>
        )}
      </Section>

      {frame.fires.length > 0 && (
        <Section title="Containment" aside={<span className="text-[11px] text-dim">truth</span>}>
          <ul className="flex flex-col gap-2.5">
            {frame.fires.map((f, i) => (
              <li key={f.anchor}>
                <div className="flex items-center justify-between text-[12px]">
                  <span className="font-semibold">Fire {i + 1}: {f.area_ha} ha</span>
                  {f.contained_min !== null
                    ? <span className="chip" style={{ color: C.veg }}>Contained {tPlus(f.contained_min)}</span>
                    : <span className="text-dim">{f.units.length ? `${f.units.length} unit${f.units.length > 1 ? 's' : ''} working` : 'no units'}</span>}
                </div>
                {f.contained_min === null && (
                  <>
                    <div className="mt-1"><Meter value={f.perimeter_m ? f.line_m / f.perimeter_m : 0} color={C.mist} label="Line built against open edge" /></div>
                    <div className="text-[11px] text-dim mt-0.5">{(f.line_m / 1000).toFixed(1)} km of line against {(f.perimeter_m / 1000).toFixed(1)} km of open edge</div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {!engine.done && <DisruptNow />}
      <WindShiftLog />

      <Section title={`Fire alerts, ${frame.alerts.length}`}>
        {frame.alerts.length === 0 ? <p className="text-[12px] text-dim">No alert yet. The system has not seen a fire.</p> : (
          <ul className="flex flex-col gap-2">
            {[...frame.alerts].reverse().map((a) => <AlertRow key={a.id} a={a} manual={manual} />)}
          </ul>
        )}
      </Section>

      <Section title={`Wildlife anomalies, ${frame.anomalies.length}`}>
        {!config.policy.signals.includes('wildlife') ? <p className="text-[12px] text-dim">The wildlife signal is switched off for this run.</p>
          : frame.anomalies.length === 0 ? <p className="text-[12px] text-dim">No unusual animal movement detected.</p> : (
            <ul className="flex flex-col gap-2">
              {[...frame.anomalies].reverse().map((a) => <AnomalyRow key={a.id} a={a} manual={manual} />)}
            </ul>
          )}
      </Section>

      <Section title="Units">
        <ul className="flex flex-col">
          {frame.units.map((u) => (
            <li key={u.id} className="flex items-center gap-2 py-1 text-[12px] border-b border-line last:border-b-0">
              <span className="w-2 h-2 rounded-full flex-none" style={{ background: PHASE[u.phase].color }} />
              <span className="flex-1 truncate">{u.name}{u.front && !u.failed ? <span className="text-dim">, {frame.fronts.find((f) => f.id === u.front)?.label ?? u.front}</span> : null}</span>
              {u.failed ? <span style={{ color: C.red }}>Failed</span> : <span style={{ color: PHASE[u.phase].color }}>{PHASE[u.phase].label}</span>}
              {u.phase === 'en_route' && u.arrival_min !== null && <span className="text-dim font-mono">ETA {tPlus(u.arrival_min)}</span>}
            </li>
          ))}
        </ul>
      </Section>

      {done && engine.summary && <Results />}
    </>
  );
}

function Stat({ k, v, sub, color }: { k: string; v: string; sub?: string; color?: string }) {
  return (
    <div className="min-w-0">
      <div className="label">{k}</div>
      <div className="text-[14px] font-semibold" style={{ color }}>{v}</div>
      {sub && <div className="text-[11px] text-dim">{sub}</div>}
    </div>
  );
}

function AlertRow({ a, manual }: { a: FireAlert; manual: boolean }) {
  const sim = useSim();
  const { flyToCell } = useStore();
  const st = ALERT_STATE[a.state];
  const canAct = manual && a.state === 'potential_fire' && sim.atHead;
  return (
    <li className="rounded-[10px] border border-line px-3 py-2">
      <button className="w-full text-left" onClick={() => flyToCell(a.row, a.col, 13.6)}>
        <span className="flex items-center gap-2">
          <span className="text-[13px] font-semibold">{a.id}</span>
          <span className="chip" style={{ color: st.color }}><span className="dot" />{st.label}</span>
          <span className="ml-auto text-[11px] text-dim font-mono">{tPlus(a.raised_min)}</span>
        </span>
        <span className="block text-[11px] text-mute mt-0.5">First signal: {SOURCE_LABEL[a.source_kind]}, cell {a.row}, {a.col}</span>
        <span className="block text-[12px] mt-1">{a.summary}</span>
        {a.state !== 'potential_fire' && a.resolved_min !== null && (
          <span className="block text-[11px] text-dim mt-1">
            {a.state === 'verified_incident' ? `Verified ${tPlus(a.resolved_min)} by ${a.resolved_by}${a.incident_id ? `, ${a.incident_id}` : ''}` : `Dismissed ${tPlus(a.resolved_min)}: ${a.dismiss_reason}`}
          </span>
        )}
      </button>
      {canAct && (
        <div className="flex gap-2 mt-2">
          {/* Dispatching crews is the one consequential action here, so it needs a short hold, not a click. */}
          <HoldButton size="sm" holdTime={900} radius={999} wave={false} glow={false} resetAfter={0}
            backgroundColor={C.accent} fillColor={C.orange} textColor="#0d1b2d" fillTextColor="#1f0c03"
            doneLabel="Dispatched" onHold={() => sim.act({ kind: 'verify_alert', id: a.id, by: 'You' })}
            className="!h-8 !px-3.5 !text-[12.5px] !font-semibold">
            Hold to verify and dispatch
          </HoldButton>
          <button className="btn !min-h-8 text-[12.5px]" onClick={() => sim.act({ kind: 'dismiss_alert', id: a.id, by: 'You', reason: 'Operator judged it not a fire' })}>Dismiss</button>
        </div>
      )}
    </li>
  );
}

function AnomalyRow({ a, manual }: { a: WildlifeAnomaly; manual: boolean }) {
  const sim = useSim();
  const { flyToCell } = useStore();
  const [open, setOpen] = useState(false);
  const open_ = a.state !== 'dismissed' && a.state !== 'verified_incident';
  const supports = a.evidence.filter((e) => e.stance === 'supports' && e.kind !== 'movement').length;
  const contradicts = a.evidence.filter((e) => e.stance === 'contradicts').length;
  return (
    <li className="rounded-[10px] border border-line">
      <button className="w-full text-left px-3 py-2 flex gap-2 items-start" aria-expanded={open} onClick={() => { setOpen(!open); flyToCell(a.location.row, a.location.col, 13.4); }}>
        {open ? <ChevronDown size={14} className="mt-[3px] text-dim" /> : <ChevronRight size={14} className="mt-[3px] text-dim" />}
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-2 flex-wrap">
            <span className="text-[13px] font-semibold">{a.id}</span>
            <StateChip state={a.state} />
          </span>
          <span className="block text-[12px] mt-0.5">{a.title}</span>
          <span className="block text-[11px] text-dim mt-0.5">
            Score {a.anomaly_score.toFixed(2)} from {a.detections} sightings, {supports} supporting and {contradicts} against
          </span>
        </span>
      </button>
      {open && (
        <div className="px-3 pb-3 flex flex-col gap-2 animate-fade-in">
          <div>
            <div className="label mb-1">Evidence</div>
            <ul className="flex flex-col gap-1">
              {a.evidence.map((e) => (
                <li key={e.id} className="text-[12px] flex gap-2">
                  <span className="dot mt-[6px]" style={{ color: e.stance === 'supports' ? C.orange : e.stance === 'contradicts' ? C.veg : C.dim }} />
                  <span><span className="text-mute">{e.source}, {e.stance}, {Math.round(e.confidence * 100)}%</span><br />{e.summary}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <div className="label mb-1">Investigation</div>
            <ol className="flex flex-col gap-0.5">
              {a.log.map((s) => (
                <li key={s.step} className="text-[12px] flex gap-2">
                  <span className={`w-4 text-right font-mono ${s.status === 'done' ? 'text-mist' : s.status === 'active' ? 'text-amber' : 'text-dim'}`}>{s.step}</span>
                  <span className={s.status === 'pending' || s.status === 'skipped' ? 'text-dim' : ''}>
                    {s.label}{s.at_utc ? <span className="text-dim">, {ist(s.at_utc)}</span> : null}{s.note ? <span className="text-mute">, {s.note}</span> : null}
                  </span>
                </li>
              ))}
            </ol>
          </div>
          {manual && open_ && sim.atHead && (
            <div className="flex gap-2">
              <button className="btn !min-h-7 text-[12px]" onClick={() => sim.act({ kind: 'request_monitoring', id: a.id, by: 'You' })}>Ask cameras again</button>
              <button className="btn !min-h-7 text-[12px]" onClick={() => sim.act({ kind: 'dismiss_anomaly', id: a.id, by: 'You', reason: 'Operator judged the movement ordinary' })}>Dismiss anomaly</button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

const RESULT_KEYS: MetricKey[] = [
  'first_alert_min', 'verified_min', 'detection_lead_vs_satellite_min', 'first_unit_arrival_min', 'containment_min',
  'final_area_ha', 'peak_burning_ha', 'assets_reached', 'first_wildlife_anomaly_min', 'first_camera_fire_sign_min',
  'first_thermal_hot_spot_min', 'first_satellite_detection_min', 'false_anomalies', 'false_alerts', 'monitoring_requests', 'unreachable_requests',
];

function Results() {
  const { engine } = useSim();
  const s = engine!.summary!;
  const keys = s.metrics.first_disruption_min === null ? RESULT_KEYS : [...RESULT_KEYS, ...WIND_KEYS];
  return (
    <Section title="Run results" aside={<SimBadge />}>
      <p className="text-[11px] text-dim mb-2">Times are minutes after the fire started. Rows marked truth use knowledge the system did not have.</p>
      <table className="w-full text-[12px]">
        <tbody>
          {keys.map((k) => (
            <tr key={k} className={`border-b border-line last:border-b-0 ${k === WIND_KEYS[0] ? 'border-t-2 border-t-line2' : ''}`}>
              <td className="py-1 text-mute">{METRIC_META[k].label}{METRIC_META[k].truth && <span className="text-dim">, truth</span>}</td>
              <td className="py-1 text-right font-mono">{fmtMetric(k, s.metrics[k])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-[12px] mt-2">
        First alert came from: <span className="font-semibold">{s.first_alert_source ? SOURCE_LABEL[s.first_alert_source] : 'nothing'}</span>
        {s.assets_reached_names.length > 0 && <>, Fire reached: {s.assets_reached_names.join(', ')}</>}
      </p>
    </Section>
  );
}

const WIND_KEYS: MetricKey[] = [
  'first_disruption_min', 'area_at_disruption_ha', 'area_added_after_disruption_ha', 'assets_reached_after_disruption', 'units_failed',
  'replans', 'units_reassigned', 'replan_evaluations', 'unit_busy_after_disruption_pct', 'fronts_planned_max',
];

const COMPARE_KEYS: MetricKey[] = ['first_alert_min', 'first_unit_arrival_min', 'containment_min', 'final_area_ha', 'assets_reached', 'false_anomalies'];
const REPLAN_KEYS: MetricKey[] = [
  'area_added_after_disruption_ha', 'final_area_ha', 'assets_reached_after_disruption', 'assets_reached', 'replans', 'units_reassigned', 'unit_busy_after_disruption_pct',
];

function Comparison() {
  const sim = useSim();
  const c = sim.compare;
  const r = c.result;
  const replanMode = c.mode === 'replan';
  const hasDisruption = !!sim.config.disruptions?.length;
  const keys = replanMode ? REPLAN_KEYS : COMPARE_KEYS;
  return (
    <Section title="Compare strategies" aside={<SimBadge />}>
      <div className="mb-2">
        <HwSeg label="What to compare" value={c.mode} onChange={c.setMode}
          options={[{ value: 'strategies', label: 'Detection and response' }, { value: 'replan', label: 'Original vs Adaptive' }]} />
      </div>
      <p className="text-[12px] text-mute mb-2">
        {replanMode
          ? <>Runs this scenario {c.seeds} times with the first plan kept, and {c.seeds} times with adaptive replanning. Each seed gives both the same fire, weather, disruptions, cameras and units; only the replanning differs.</>
          : <>Runs this scenario {c.seeds} times for each of four setups. Every setup gets the same fire, weather, animals, cameras and units on each seed; only the signals and response differ.</>}
      </p>
      {replanMode && !hasDisruption && (
        <p className="text-[12px] text-amber mb-2">This scenario has no scheduled disruption, so replanning only reacts to new fires and wind drift. Pick Wind Shift to see it under a disruption.</p>
      )}
      <div className="flex items-center gap-2 mb-2">
        <HwSeg label="Runs per setup" value={String(c.seeds)} onChange={(v) => c.setSeeds(+v)}
          options={[{ value: '5', label: '5' }, { value: '10', label: '10' }, { value: '20', label: '20' }]} />
        {c.running
          ? <button className="btn !min-h-8" onClick={c.cancel}>Stop</button>
          : <button className="btn btn-primary !min-h-8" onClick={c.run}><FastForward size={14} /> Compare</button>}
      </div>
      <SaveLine s={sim.compareSaved} what="Comparison" />
      {c.running && (
        <div className="flex flex-col gap-1">
          <Meter value={c.total ? c.done / c.total : 0} color={C.amber} label="Comparison progress" />
          <span className="text-[11px] text-dim">{c.done} of {c.total} runs</span>
        </div>
      )}
      {r && (
        <div className="overflow-x-auto scroll-thin">
          <table className="w-full text-[11px] mt-1">
            <thead>
              <tr className="text-dim">
                <th className="text-left font-normal py-1 pr-2">Median [middle half]</th>
                {r.variants.map((v) => <th key={v.short} className="text-right font-normal py-1 pl-2 whitespace-nowrap">{v.short}</th>)}
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => {
                const meds = r.variants.map((v) => v.stats[k].median);
                const vals = meds.filter((x): x is number => x !== null);
                const better = METRIC_META[k].better;
                const best = better === 'lower' ? Math.min(...vals) : better === 'higher' ? Math.max(...vals) : NaN;
                return (
                  <tr key={k} className="border-t border-line">
                    <td className="py-1 pr-2 text-mute">{METRIC_META[k].label}</td>
                    {r.variants.map((v) => {
                      const st = v.stats[k];
                      const isBest = st.median !== null && st.median === best && new Set(vals).size > 1;
                      return (
                        <td key={v.short} className="py-1 pl-2 text-right font-mono whitespace-nowrap" title={`Happened in ${st.n_happened} of ${st.n} runs`}>
                          <span style={{ color: isBest ? C.mist : undefined }}>{fmtMetric(k, st.median)}</span>
                          {st.median !== null && st.p25 !== st.p75 && <span className="block text-dim">{Math.round(st.p25!)}–{Math.round(st.p75!)}</span>}
                          {st.n_happened < st.n && <span className="block text-dim">{st.n_happened}/{st.n} runs</span>}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="text-[11px] text-dim mt-2">
            {(replanMode ? REPLAN_VARIANTS : COMPARISON_VARIANTS).map((v) => v.name).join(', ')}. Times are minutes after ignition. Blue marks the better median where lower or higher is better.
            {replanMode && r.variants.length === 2 && <> {pairedLine(r.variants[0].runs.map((x) => x.metrics.area_added_after_disruption_ha), r.variants[1].runs.map((x) => x.metrics.area_added_after_disruption_ha))}</>}
            {' '}These numbers describe this simulation under its assumptions, not real-world performance. Took {(r.ms / 1000).toFixed(1)} s.
          </p>
        </div>
      )}
    </Section>
  );
}

/** Seed-by-seed: how often adaptive burned less after the disruption than the original plan. */
function pairedLine(orig: (number | null)[], adapt: (number | null)[]) {
  let better = 0, equal = 0, worse = 0;
  const diffs: number[] = [];
  orig.forEach((o, i) => {
    const a = adapt[i];
    if (o === null || a === null) return;
    diffs.push(a - o);
    if (a < o) better++; else if (a === o) equal++; else worse++;
  });
  if (!diffs.length) return '';
  diffs.sort((x, y) => x - y);
  const m = diffs.length % 2 ? diffs[(diffs.length - 1) / 2] : (diffs[diffs.length / 2 - 1] + diffs[diffs.length / 2]) / 2;
  return `Seed by seed, adaptive burned less after the disruption in ${better} of ${diffs.length} runs, the same in ${equal} and more in ${worse} (median difference ${m > 0 ? '+' : ''}${Math.round(m * 10) / 10} ha).`;
}

/** The disruptions written into the scenario (Setup). */
function ScheduledDisruptions({ sc }: { sc: SimConfig }) {
  const { data } = useStore();
  const name = (id: string) => data.units.find((u) => u.id === id)?.name ?? id;
  if (!sc.disruptions?.length) return null;
  return (
    <div className="mt-2 rounded-[10px] border border-line px-3 py-2">
      <div className="text-[12px] font-semibold flex items-center gap-1.5"><Wind size={13} /> Scheduled disruption{sc.disruptions.length > 1 ? 's' : ''}</div>
      <ul className="mt-1 flex flex-col gap-0.5">
        {sc.disruptions.map((d, i) => (
          <li key={i} className="text-[12px]">
            <span className="font-mono text-dim">{d.at_min !== undefined ? tPlus(d.at_min) : 'live'}</span> {describeDisruption(d, name)}
            {d.note && <span className="block text-[11px] text-dim">{d.note}</span>}
          </li>
        ))}
      </ul>
      <p className="text-[11px] text-dim mt-1">Applied to the running simulation without a restart. Burned ground and built line stay; a failed unit is out for the rest of the run.</p>
    </div>
  );
}

/** Live: change the situation mid-run (Wind Shift). Applies at the start of the next step. */
function DisruptNow() {
  const sim = useSim();
  const { frame } = sim;
  const [unit, setUnit] = useState('');
  if (!frame) return null;
  const usable = frame.units.filter((u) => !u.failed && u.phase !== 'unavailable');
  const pick = usable.find((u) => u.id === unit) ?? usable[0];
  const disabled = !sim.atHead;
  return (
    <Section title="Disrupt now" aside={<SimBadge />}>
      <p className="text-[12px] text-mute mb-2">
        Change the situation while the simulation runs. It applies at the start of the next step{sim.config.policy.replan === 'adaptive' ? ', and the planner then re-plans units across all fires' : '; with the original plan, units already working stay put'}.
      </p>
      <div className="flex flex-wrap gap-2">
        <button className="btn !min-h-8 text-[12px]" disabled={disabled} onClick={() => sim.disrupt({ wind: { shift_deg: 180 }, note: 'Wind reversed by you' })}><Wind size={13} /> Reverse wind</button>
        <button className="btn !min-h-8 text-[12px]" disabled={disabled} onClick={() => sim.disrupt({ wind: { shift_deg: 90 }, note: 'Wind turned 90° by you' })}><Wind size={13} /> Turn wind 90°</button>
        <button className="btn !min-h-8 text-[12px]" disabled={disabled} onClick={() => sim.disrupt({ wind: { wind_speed_m_s: 8 }, note: 'Gusts to 8 m/s, set by you' })}><Wind size={13} /> Gusts to 8 m/s</button>
        <button className="btn !min-h-8 text-[12px]" disabled={disabled} aria-pressed={sim.pickingFire} onClick={() => sim.setPickingFire(!sim.pickingFire)}>
          <Flame size={13} /> {sim.pickingFire ? (mapped() ? 'Click the map…' : 'Click the 2D map…') : 'Start a fire'}
        </button>
      </div>
      <div className="flex items-center gap-2 mt-2">
        <select
          aria-label="Unit to fail" value={pick?.id ?? ''} onChange={(e) => setUnit(e.target.value)} disabled={disabled || !usable.length}
          className="h-8 px-2 rounded-[10px] bg-s2 border border-line2 text-[12px] flex-1 min-w-0"
        >
          {usable.map((u) => <option key={u.id} value={u.id}>{u.name}, {PHASE[u.phase].label.toLowerCase()}</option>)}
        </select>
        <button className="btn !min-h-8 text-[12px]" disabled={disabled || !pick} onClick={() => pick && sim.disrupt({ unit_failures: [pick.id], note: `${pick.name} failure, set by you` })}>
          <Wrench size={13} /> Fail unit
        </button>
      </div>
      {sim.pendingDisruptions > 0 && <p className="text-[11px] text-amber mt-2">{sim.pendingDisruptions} disruption{sim.pendingDisruptions > 1 ? 's' : ''} waiting for the next step.</p>}
      {disabled && <p className="text-[11px] text-dim mt-2">Go to the latest step to disrupt: earlier steps are a replay.</p>}
    </Section>
  );
}

/** Live: fronts the planner sees, and every disruption and replan so far. */
function WindShiftLog() {
  const sim = useSim();
  const { frame, engine, tick } = sim;
  const { flyToCell } = useStore();
  if (!frame || !engine) return null;
  const disruptions = engine.w.disruptions.filter((d) => d.tick <= tick);
  const replans = engine.w.replans.filter((r) => r.tick <= tick);
  if (!disruptions.length && !replans.length && frame.fronts.length < 2) return null;
  const items = [
    ...disruptions.map((d) => ({ tick: d.tick, t: d.t_min, kind: 'd' as const, d })),
    ...replans.map((r) => ({ tick: r.tick, t: r.t_min, kind: 'r' as const, r })),
  ].sort((a, b) => a.t - b.t || (a.kind === 'd' ? -1 : 1)).reverse();
  const unitName = (id: string) => engine.w.units.find((u) => u.unit.id === id)?.unit.name ?? id;
  return (
    <Section title="Fronts, disruptions and replans" aside={<SimBadge />}>
      {frame.fronts.length > 0 && (
        <div className="mb-2">
          <div className="label mb-1">Fires the system knows about</div>
          <ul className="flex flex-col">
            {frame.fronts.map((f) => (
              <li key={f.id}>
                <button className="w-full text-left flex items-center gap-2 py-1 text-[12px] border-b border-line hover:bg-s2" onClick={() => flyToCell(Math.round(f.centroid[0]), Math.round(f.centroid[1]), 13.4)}>
                  <span className="font-semibold">{f.label}</span>
                  <span className="text-dim">{f.alert_ids.join(', ')}, {f.active_cells} burning cells</span>
                  <span className="ml-auto text-mute truncate">{f.units.length ? f.units.map(unitName).join(', ') : <span style={{ color: C.orange }}>no units</span>}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {items.length === 0 ? <p className="text-[12px] text-dim">No disruption or replan yet.</p> : (
        <ul className="flex flex-col gap-2">
          {items.map((it) => it.kind === 'd' ? (
            <li key={it.d.id} className="rounded-[10px] border border-line px-3 py-2">
              <div className="flex items-center gap-2 text-[12px]">
                <span className="font-semibold">{it.d.id}</span>
                <span className="chip" style={{ color: C.lichen }}>{it.d.source === 'operator' ? 'By you' : 'Scheduled'}</span>
                <span className="ml-auto font-mono text-dim">{tPlus(it.d.t_min)}</span>
              </div>
              {it.d.wind && (
                <div className="text-[12px] mt-1">
                  Wind {Math.round(it.d.wind.before.wind_from_deg)}° {it.d.wind.before.wind_speed_m_s} m/s → {Math.round(it.d.wind.after.wind_from_deg)}° {it.d.wind.after.wind_speed_m_s} m/s
                  <span className="text-dim">, {it.d.wind.cells_retimed} cells re-timed</span>
                </div>
              )}
              {it.d.unit_failures.map((u) => (
                <div key={u.unit_id} className="text-[12px] mt-0.5" style={{ color: C.red }}>
                  {unitName(u.unit_id)} failed while {PHASE[u.was].label.toLowerCase()}<span className="text-dim">, {u.line_cells_kept} line cells stay{u.line_cells_dropped ? `, ${u.line_cells_dropped} never built` : ''}</span>
                </div>
              ))}
              {it.d.ignitions.map((g) => (
                <div key={`${g.row}-${g.col}`} className="text-[12px] mt-0.5">
                  New fire at {g.row}, {g.col}<span className="text-dim">, truth: the system learns of it only when a camera or satellite sees it</span>
                </div>
              ))}
              {it.d.note && <div className="text-[11px] text-dim mt-0.5">{it.d.note}</div>}
            </li>
          ) : (
            <li key={it.r.replan_id} className="rounded-[10px] border border-line px-3 py-2">
              <div className="flex items-center gap-2 text-[12px]">
                <span className="font-semibold">{it.r.replan_id}</span>
                <span className="text-dim truncate">{it.r.reasons.map((x) => x.split(':')[0].replace('_', ' ')).join(', ')}</span>
                <span className="ml-auto font-mono text-dim">{tPlus(it.r.t_min)}</span>
              </div>
              {it.r.assignments.length === 0
                ? <div className="text-[12px] mt-1 text-mute">No unit moved: no move saved at least 1 ha in the 3-hour forecast.</div>
                : it.r.assignments.map((a) => (
                  <div key={a.unit_id} className="text-[12px] mt-1">
                    <span className="font-semibold">{a.unit_name}</span> → {a.front_label}
                    <span className="text-dim">, {a.from === 'reassigned' ? 'moved from another task' : 'was idle'}, arrives {tPlus(a.arrival_min)}, saves {a.gain_ha} ha in the forecast</span>
                  </div>
                ))}
              <div className="text-[11px] text-dim mt-1">
                3-hour forecast: {it.r.before.new_ha} → {it.r.after.new_ha} ha newly burned{it.r.after.assets_threatened.length ? `, still threatened: ${it.r.after.assets_threatened.join(', ')}` : ''}
                {', '}{it.r.fronts.length} front{it.r.fronts.length === 1 ? '' : 's'}, {it.r.evaluations} forecasts, {Math.round(it.r.elapsed_ms)} ms
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// ---------- top strip ----------
export function SimStatusStrip() {
  const sim = useSim();
  const f = sim.frame;
  const s = sim.engine?.summary;
  const awaiting = f?.alerts.filter((a) => a.state === 'potential_fire').length ?? 0;
  const firstAlert = f?.alerts[0];
  const committed = f?.units.filter((u) => u.phase === 'en_route' || u.phase === 'building_line' || u.phase === 'holding').length ?? 0;
  const items = [
    { k: 'Simulated time', icon: Clock, v: f ? `${ist(f.utc)} IST` : '—', sub: f ? tPlus(f.t_min) : 'not started' },
    { k: 'Fire (truth)', icon: Flame, v: f ? `${f.burning_ha + f.burned_ha} ha` : '—', sub: f ? `${f.burning_ha} ha burning` : '', color: f?.burning_ha ? C.red : undefined },
    { k: 'First alert', icon: BellRing, v: firstAlert ? tPlus(firstAlert.raised_min) : '—', sub: firstAlert ? SOURCE_LABEL[firstAlert.source_kind] : 'none yet' },
    { k: 'Awaiting decision', icon: Hourglass, v: String(awaiting), sub: awaiting ? 'potential fire' : 'queue clear', color: awaiting ? C.orange : undefined },
    { k: 'Wildlife anomalies', icon: PawPrint, v: String(f?.anomalies.filter((a) => a.state !== 'dismissed').length ?? 0), sub: `${f?.anomalies.filter((a) => a.state === 'dismissed').length ?? 0} dismissed` },
    { k: 'Units committed', icon: Truck, v: f ? `${committed} / ${f.units.filter((u) => u.phase !== 'unavailable').length}` : '—', sub: s?.metrics.containment_min != null ? `contained in ${s.metrics.containment_min} min` : '' },
  ];
  return (
    <div className="flex gap-0.5 p-1 overflow-x-auto scroll-thin">
      {items.map((it) => <Kpi key={it.k} icon={it.icon} label={it.k} value={it.v} sub={it.sub || undefined} color={it.color} />)}
    </div>
  );
}

// ---------- dock ----------
export function SimPlayback() {
  const sim = useSim();
  const { engine, tick, maxTick, frame } = sim;
  const marks = useMemo(() => {
    if (!engine) return [];
    const keep: Record<string, string> = { ignition: C.red, alert_raised: C.orange, verified: C.red, dispatched: C.blue, contained: C.veg, anomaly_created: C.amber, satellite_detection: '#d6d3c8', disruption: C.lichen, replan: C.mist };
    const seen = new Set<string>();
    return sim.events.filter((e) => keep[e.kind] && !seen.has(`${e.kind}${e.tick}`) && seen.add(`${e.kind}${e.tick}`))
      .map((e) => ({ tick: e.tick, color: keep[e.kind], label: e.text }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, sim.events]);
  const simulated = engine ? Math.min(engine.w.tick, maxTick) : 0;
  if (!engine) {
    return (
      <div className="flex items-center gap-3 px-3 h-14 text-[13px] text-mute">
        <Play size={14} /> Choose a scenario in the panel and press Run simulation.
      </div>
    );
  }
  return (
    // Where the card is narrow (phones, tablets with the panel open) the time line moves to a second row; below 364 px
    // the first row has no room for "To end" either, and it stands beside the time line.
    <div className="flex flex-wrap @min-[540px]:flex-nowrap items-center gap-x-2 @min-[540px]:gap-x-3 gap-y-1.5 px-3 py-2 @min-[540px]:py-0 @min-[540px]:h-14">
      <div className="hw-seg flex-none">
        <button type="button" aria-label="Back one step" onClick={() => sim.setTick(tick - 1)}><SkipBack size={13} /></button>
        <button type="button" aria-pressed={sim.playing} aria-label={sim.playing ? 'Pause' : 'Play'} onClick={() => sim.setPlaying(!sim.playing)} disabled={tick >= maxTick}>
          {sim.playing ? <Pause size={13} /> : <Play size={13} />}
        </button>
        <button type="button" aria-label="Forward one step" onClick={() => sim.setTick(tick + 1)}><SkipForward size={13} /></button>
      </div>
      <div className="flex-none"><HwSeg<`${Speed}`> label="Playback speed" value={String(sim.speed) as `${Speed}`} onChange={(v) => sim.setSpeed(+v as Speed)}
        options={[{ value: '1', label: '1×' }, { value: '2', label: '2×' }, { value: '4', label: '4×' }]} /></div>
      <div className="relative @min-[364px]:order-last @min-[540px]:order-none basis-[150px] @min-[364px]:basis-full @min-[540px]:basis-0 flex-1 h-8 min-w-[120px]">
        <div className="absolute inset-x-0 top-[13px] h-[6px] rounded-[1px] bg-s3" />
        <div className="absolute left-0 top-[13px] h-[6px] rounded-[1px] bg-line2" style={{ width: `${(simulated / maxTick) * 100}%` }} title="Simulated so far" />
        {marks.map((m, i) => (
          <span key={i} title={m.label} className="absolute top-[11px] w-[3px] h-[10px] rounded-[1px] pointer-events-none" style={{ left: `calc(${(m.tick / maxTick) * 100}% - 1px)`, background: m.color }} />
        ))}
        <input type="range" min={0} max={maxTick} value={tick} onChange={(e) => { sim.setPlaying(false); sim.setTick(+e.target.value); }}
          aria-label="Simulation step" aria-valuetext={frame ? `${ist(frame.utc)} IST` : ''} className="absolute inset-0 w-full opacity-0 cursor-pointer" />
        <span className="absolute top-[7px] w-[3px] h-[18px] bg-ink rounded-[1px] pointer-events-none" style={{ left: `calc(${(tick / maxTick) * 100}% - 1px)` }} />
        <span className="absolute -bottom-[3px] left-0 text-[11px] text-dim font-mono">{ist(sim.config.start_utc)}</span>
        <span className="absolute -bottom-[3px] right-0 text-[11px] text-dim font-mono">+{Math.round(sim.config.duration_min / 60)} h</span>
      </div>
      <span className="hidden @min-[660px]:block flex-none whitespace-nowrap font-mono text-[12px] w-[112px] text-right">{frame ? `${ist(frame.utc)} IST` : ''}</span>
      {tick < maxTick && <button className="btn !min-h-7 text-[12px] flex-none ml-auto @min-[540px]:ml-0" onClick={sim.runToEnd}><FastForward size={13} className="hidden @min-[540px]:block" /> To end</button>}
    </div>
  );
}

export function SimFireChart() {
  const sim = useSim();
  const { engine } = sim;
  const rows = useMemo(
    () => (engine ? engine.frames.map((f) => ({ t: f.t_min, burning: f.burning_ha, burned: f.burned_ha })) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine, sim.version],
  );
  if (!engine) return <div className="p-3 text-[13px] text-mute">Fire area over time appears here once a run starts.</div>;
  const s = engine.summary;
  const ign = engine.w.firstIgnitionMin;
  const mark = (rel: number | null | undefined) => (rel == null || ign == null ? null : ign + rel);
  const refs = [
    { at: mark(s?.metrics.first_alert_min ?? null), label: 'alert', color: C.orange },
    { at: mark(s?.metrics.first_unit_arrival_min ?? null), label: 'units', color: C.blue },
    { at: mark(s?.metrics.containment_min ?? null), label: 'contained', color: C.veg },
    { at: engine.w.firstDisruptionMin, label: 'disruption', color: C.lichen },
  ].filter((r) => r.at !== null);
  return (
    <div className="p-3 min-w-0 flex flex-col">
      <div className="flex items-center justify-between mb-1">
        <h3 className="panel-title">Fire area (ha, truth)</h3>
        <span className="flex gap-3 text-[11px] text-mute">
          <span className="flex items-center gap-1"><span className="w-3 h-[6px]" style={{ background: C.red }} />Burning</span>
          <span className="flex items-center gap-1"><span className="w-3 h-[6px]" style={{ background: '#6b3a2a' }} />Burned out</span>
        </span>
      </div>
      <div className="flex-1 min-h-[96px]">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={rows} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#2a3642" vertical={false} />
            <XAxis dataKey="t" type="number" domain={[0, sim.config.duration_min]} tickFormatter={(v) => `${Math.round(v / 60)}h`} stroke="#6f7880" fontSize={11} tickLine={false} />
            <YAxis stroke="#6f7880" fontSize={11} tickLine={false} width={38} />
            <Tooltip contentStyle={{ background: '#15181b', border: '1px solid #3a424a', borderRadius: 4, fontSize: 12 }} labelFormatter={(v) => tPlus(Number(v))} />
            <Area type="stepAfter" dataKey="burned" stackId="a" stroke="#6b3a2a" fill="#6b3a2a" fillOpacity={0.8} isAnimationActive={false} />
            <Area type="stepAfter" dataKey="burning" stackId="a" stroke={C.red} fill={C.red} fillOpacity={0.7} isAnimationActive={false} />
            {sim.frame && <ReferenceLine x={sim.frame.t_min} stroke="#ece9e1" strokeDasharray="3 3" />}
            {refs.map((r) => <ReferenceLine key={r.label} x={r.at!} stroke={r.color} label={{ value: r.label, fill: r.color, fontSize: 10, position: 'insideTopRight' }} />)}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function SimEventLog() {
  const sim = useSim();
  const { flyToCell } = useStore();
  const [all, setAll] = useState(false);
  const noisy = new Set(['camera_detection', 'satellite_pass', 'fire_area_milestone', 'evidence_added', 'alert_merged', 'monitoring_ack']);
  const rows = sim.events.filter((e) => all || !noisy.has(e.kind)).slice(-60).reverse();
  return (
    <div className="p-3 min-w-0 flex flex-col">
      <div className="flex items-center justify-between mb-1">
        <h3 className="panel-title">Event log</h3>
        <span className="flex items-center gap-3">
          <button className="text-[11px] text-dim hover:text-ink" onClick={() => setAll(!all)}>{all ? 'Key events only' : 'Show all'}</button>
          <span className="text-[11px] text-amber">simulated</span>
        </span>
      </div>
      {rows.length === 0 ? <p className="text-[12px] text-dim">Nothing has happened yet.</p> : (
        <ul className="flex-1 min-h-0 overflow-auto scroll-thin text-[12px] pr-1">
          {rows.map((r, i) => (
            <li key={`${r.tick}-${i}`}>
              <button className="w-full text-left flex gap-2 py-[3px] hover:bg-s2" onClick={() => r.row !== undefined && flyToCell(r.row, r.col!, 13.6)}>
                <span className="font-mono text-dim flex-none">{tPlus(r.t_min)}</span>
                <span className="dot mt-[6px] flex-none" style={{ color: TONE[r.tone] }} />
                <span className="text-mute truncate" title={r.text}>{r.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- map legend ----------
export function SimLegend() {
  const { showTruth, setShowTruth } = useSim();
  const sw = (color: string, label: string, shape: 'sq' | 'line' | 'dot' = 'sq') => (
    <div className="flex items-center gap-2">
      <span style={{ width: 14, height: shape === 'line' ? 3 : 10, background: color, borderRadius: shape === 'dot' ? 6 : 1, flex: 'none', boxShadow: 'inset 0 0 0 1px rgba(238,242,246,.2)' }} />
      <span>{label}</span>
    </div>
  );
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="sim-truth" className="flex items-center gap-2 cursor-pointer">
        <Switch id="sim-truth" label="Show simulation truth" checked={showTruth} onChange={setShowTruth} />
        <span>Show simulation truth</span>
      </label>
      <div className="flex flex-col gap-1">
        <div className="label">Fire (truth)</div>
        {sw('#ff7a2a', 'Fire front')}
        {sw('#231d1a', 'Burnt ground')}
        {sw(C.mist, 'Fire line built by units', 'line')}
      </div>
      {showTruth && (
        <div className="flex flex-col gap-1">
          <div className="label">Animal herds (truth)</div>
          {(Object.keys(HERD_STATE) as HerdState[]).map((k) => <span key={k}>{sw(HERD_STATE[k].color, HERD_STATE[k].label, 'dot')}</span>)}
        </div>
      )}
      <div className="flex flex-col gap-1">
        <div className="label">What the system sees</div>
        {sw(STATE.investigating.color, 'Wildlife anomaly track', 'line')}
        {sw('#f1f3f4', 'Satellite 1 km footprint', 'line')}
        {sw(C.orange, 'Fire alert: potential fire', 'dot')}
        {sw(C.red, 'Fire alert: verified', 'dot')}
        <div className="text-[11px] text-dim">A camera’s ring lights up when it captures something. A dashed ring means it was asked for a closer look.</div>
      </div>
    </div>
  );
}

/** One line saying whether a run or comparison was saved, and where. */
function SaveLine({ s, what }: { s: SaveStatus; what: string }) {
  if (s.state === 'off') return null;
  const text = {
    waiting: `${what} is saved ${savedWhere()} when it finishes`,
    saving: `Saving ${what.toLowerCase()} ${savedWhere()}…`,
    saved: `${what} saved ${savedWhere()}${s.id && sourceInfo().savesIn === 'database' ? `, ${s.id.slice(0, 8)}` : ''}`,
    failed: `${what} not saved: ${s.error ?? 'unknown error'}`,
  }[s.state];
  const color = s.state === 'saved' ? C.veg : s.state === 'failed' ? C.red : C.dim;
  return <div className="flex items-center gap-1.5 text-[11px]" style={{ color }}><HardDrive size={12} /> {text}</div>;
}
