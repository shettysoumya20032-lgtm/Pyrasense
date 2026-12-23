import { useState } from 'react';
import { Binoculars, Camera, Check, CircleX, Minus, PawPrint, Radar as RadarIcon, ScanEye, Flame, Satellite, Activity } from 'lucide-react';
import { useStore } from '../state/store';
import { ConfidenceChip, EmptyState, KV, Meter, Modal, ProvenanceBadge, Radar, Section, StateChip } from '../components/ui';
import { C, DEVICE_STATUS, STATE } from '../theme';
import type { EventState, EvidenceItem, WildlifeAnomaly } from '../types';
import { cellDistanceKm, compass } from '../utils/geo';
import { ago, fmtUtc, hourToMs } from '../utils/format';
import { NOW_INDEX } from '../config';

const FILTERS: { id: 'all' | EventState; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'potential_fire', label: 'Potential fire' },
  { id: 'investigating', label: 'Investigating' },
  { id: 'detected', label: 'Detected' },
  { id: 'dismissed', label: 'Dismissed' },
];

const PATTERN: Record<WildlifeAnomaly['pattern'], string> = {
  displacement: 'Displacement from usual range',
  aggregation: 'Unusual gathering',
  direction_change: 'Sudden change of direction',
  activity_spike: 'Activity spike',
};

const nowMs = () => hourToMs(NOW_INDEX) + 20 * 60_000;

export function AnomalyList() {
  const { anomalies, selectedAnomalyId, setSelectedAnomalyId } = useStore();
  const [filter, setFilter] = useState<'all' | EventState>('all');
  const list = anomalies.filter((a) => filter === 'all' || a.state === filter).sort((a, b) => b.anomaly_score - a.anomaly_score);
  return (
    <div className="flex flex-col h-full">
      <div className="px-3 pt-3 pb-2 border-b border-line">
        <div className="flex items-center justify-between">
          <h2 className="panel-title">Movement anomalies</h2>
          <ProvenanceBadge p="simulated" compact />
        </div>
        <div className="flex flex-wrap gap-1 mt-2" role="group" aria-label="Filter by state">
          {FILTERS.map((f) => (
            <button key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}
              className={`px-2.5 h-7 rounded-full text-[12px] font-medium border transition-colors duration-150 ${filter === f.id ? 'bg-accent text-accent-ink border-accent' : 'border-line2 text-mute hover:text-ink'}`}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <ul className="flex-1 overflow-auto scroll-thin">
        {list.length === 0 && <EmptyState icon={<PawPrint size={18} />} title="No anomalies in this state" body="Change the filter to see other events." />}
        {list.map((a) => (
          <li key={a.id}>
            <button onClick={() => setSelectedAnomalyId(a.id)} aria-current={a.id === selectedAnomalyId}
              className={`w-full text-left px-3 py-2.5 border-b border-line hover:bg-s2 ${a.id === selectedAnomalyId ? 'bg-s2 shadow-[inset_0_0_0_1px_rgba(143,193,255,.45)]' : ''}`}>
              <span className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] text-dim">{a.id}</span>
                <StateChip state={a.state} />
              </span>
              <span className="block text-[13px] font-medium mt-1">{a.species ?? 'Unclassified detections'}</span>
              <span className="block text-[12px] text-mute">{PATTERN[a.pattern]}</span>
              <span className="flex items-center gap-2 mt-1.5">
                <span className="text-[11px] text-dim w-[64px]">score {a.anomaly_score.toFixed(2)}</span>
                <span className="flex-1"><Meter value={a.anomaly_score} color={STATE[a.state].color} label="Anomaly score" /></span>
              </span>
              <span className="block text-[11px] text-dim mt-1">{a.detections} detections, {ago(a.last_seen_utc, nowMs())}</span>
            </button>
          </li>
        ))}
      </ul>
      <a href="#/nilgiris" className="mx-3 my-2.5 btn !justify-start"><Binoculars size={15} aria-hidden /> All animals of the Nilgiris in 3D</a>
      <p className="px-3 py-2 text-[11px] text-dim border-t border-line">Animal movement can change for many reasons: predators, people, weather or normal behaviour. It is never treated as proof of fire.</p>
    </div>
  );
}

const EVIDENCE_ICON: Record<EvidenceItem['kind'], typeof Camera> = {
  movement: Activity, camera: Camera, thermal: ScanEye, satellite: Satellite,
};

const DISMISS_REASONS = ['Human activity', 'Predator presence', 'Weather event', 'Normal seasonal movement', 'Camera or model error'];

export function AnomalyDetail() {
  const { anomalies, selectedAnomalyId, devices, setAnomalyState, requestMonitoring, toast, flyToCell } = useStore();
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [dismissOpen, setDismissOpen] = useState(false);
  const [reason, setReason] = useState(DISMISS_REASONS[0]);
  const [requesting, setRequesting] = useState(false);
  const a = anomalies.find((x) => x.id === selectedAnomalyId);
  if (!a) return <EmptyState icon={<PawPrint size={18} />} title="No anomaly selected" body="Pick a movement anomaly from the list or the map to see its investigation." />;

  const nearby = a.nearby_device_ids.map((id) => devices.find((d) => d.id === id)!).filter(Boolean);
  const supports = a.evidence.filter((e) => e.stance === 'supports').length;
  const ratio = a.detections / Math.max(1, a.baseline_detections_per_day);
  const canVerify = a.state === 'potential_fire' || a.state === 'corroborated';
  const closed = a.state === 'dismissed' || a.state === 'verified_incident';

  return (
    <div className="flex flex-col animate-slide-in" key={a.id}>
      <div className="px-4 pt-3 pb-3 border-b border-line">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-mono text-[12px] text-dim">{a.id}</span>
          <StateChip state={a.state} />
          <ProvenanceBadge p={a.provenance} compact />
        </div>
        <h2 className="text-[16px] font-semibold leading-snug mt-1.5">{a.title}</h2>
        <p className="text-[12px] text-mute">{PATTERN[a.pattern]}, last seen {fmtUtc(a.last_seen_utc)} UTC</p>
        {a.state === 'potential_fire' && (
          <div className="mt-3 rounded-[10px] border border-orange/70 bg-[#2a1d17] px-3 py-2 text-[12px]">
            <span className="font-semibold text-orange">Potential fire, not verified.</span>{' '}
            <span className="text-mute">{supports} of {a.evidence.length} independent sources support this. An operator must verify before it becomes an incident.</span>
          </div>
        )}
      </div>

      <Section title="Movement">
        <div className="grid grid-cols-2 gap-x-4 gap-y-3">
          <KV k="Species" v={a.species ? <span>{a.species} <span className="text-dim font-normal">({Math.round((a.species_confidence ?? 0) * 100)}% conf.)</span></span> : <span className="text-dim">Not classified yet</span>} />
          <KV k="Detections" v={<span>{a.detections} <span className="text-dim font-normal">vs ~{a.baseline_detections_per_day}/day usual</span></span>} />
          <KV k="Direction" v={a.heading_deg === null ? <span className="text-dim">Not available</span> : `${compass(a.heading_deg)}, ${a.heading_deg}°`} />
          <KV k="Speed" v={a.speed_m_s === null ? <span className="text-dim">Not available</span> : `${a.speed_m_s} m/s`} />
          <div className="col-span-2">
            <div className="flex justify-between label mb-1"><span>Anomaly score</span><span className="text-ink font-medium">{a.anomaly_score.toFixed(2)}</span></div>
            <Meter value={a.anomaly_score} color={C.amber} label="Anomaly score" />
            <p className="text-[11px] text-dim mt-1">Activity is about {ratio.toFixed(1)}× the usual daily level. The dashed amber outline on the map is the usual range.</p>
            <p className="text-[11px] text-dim mt-1">
              This score is a demo value stored with the scenario, not the output of the trained model. The trained movement model (Isolation Forest on real
              elephant tracks) and its test results are on the <a href="#/command/data" className="underline hover:text-ink">Data page</a>.
            </p>
          </div>
        </div>
      </Section>

      <Section title="Nearby devices" aside={!closed && (
        <button className="btn !min-h-7 text-[12px]" disabled={requesting} onClick={async () => { setRequesting(true); await requestMonitoring(a.id); setRequesting(false); }}>
          {requesting ? <Radar small label="Requesting" /> : <RadarIcon size={13} />} Request monitoring
        </button>
      )}>
        <ul className="flex flex-col">
          {nearby.map((d) => (
            <li key={d.id} className="flex items-center gap-2 py-1.5 border-b border-line last:border-0 text-[12px]">
              <span className="dot" style={{ color: DEVICE_STATUS[d.status].color }} />
              <button className="font-mono hover:text-mist min-h-6 px-1 -mx-1 rounded-md" onClick={() => flyToCell(d.row, d.col)}>{d.id}</button>
              <span className="text-dim">{d.kind.replace('_', ' ')}</span>
              <span className="text-dim">{cellDistanceKm([d.row, d.col], [a.location.row, a.location.col]).toFixed(1)} km</span>
              <span className="ml-auto" style={{ color: d.sampling === 'normal' ? DEVICE_STATUS[d.status].color : C.mist }}>
                {d.sampling === 'requested' ? 'Requested (sim)' : d.sampling === 'elevated' ? 'Elevated sampling' : DEVICE_STATUS[d.status].label}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-[11px] text-dim mt-1">Requests are simulated. A device shows as active only when real telemetry confirms it.</p>
      </Section>

      <Section title="Evidence" aside={<span className="text-[12px] text-mute">{supports} support, {a.evidence.filter((e) => e.stance === 'contradicts').length} contradict</span>}>
        <ul className="flex flex-col gap-2">
          {a.evidence.map((e) => {
            const Icon = EVIDENCE_ICON[e.kind];
            const tone = e.stance === 'supports' ? C.orange : e.stance === 'contradicts' ? C.veg : C.dim;
            return (
              <li key={e.id} className="rounded-[10px] border border-line bg-s1 px-3 py-2">
                <div className="flex items-center gap-2 text-[12px]">
                  <Icon size={13} className="text-mute" />
                  <span className="font-medium">{e.source}</span>
                  <span className="ml-auto flex items-center gap-1 text-[11px] font-semibold" style={{ color: tone }}>
                    {e.stance === 'supports' ? <Check size={12} /> : e.stance === 'contradicts' ? <CircleX size={12} /> : <Minus size={12} />}
                    {e.stance}
                  </span>
                </div>
                <p className="text-[12px] text-mute mt-1">{e.summary}</p>
                <div className="flex items-center gap-2 mt-1.5 text-[11px] text-dim">
                  <span className="font-mono">{fmtUtc(e.timestamp_utc, false)} UTC</span>
                  <span>conf. {Math.round(e.confidence * 100)}%</span>
                  <span className="ml-auto"><ProvenanceBadge p={e.provenance} compact /></span>
                </div>
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title="Investigation log">
        <ol className="relative">
          {a.log.map((s, i) => {
            const color = s.status === 'done' ? C.veg : s.status === 'active' ? C.mist : C.dim;
            return (
              <li key={s.step} className="flex gap-3 pb-3 last:pb-0 relative">
                {i < a.log.length - 1 && <span className="absolute left-[9px] top-5 bottom-0 w-px bg-line2" />}
                <span className="w-[19px] h-[19px] rounded-full border flex-none flex items-center justify-center text-[11px] font-semibold z-[1] bg-bg" style={{ borderColor: color, color }}>
                  {s.status === 'done' ? <Check size={11} /> : s.step}
                </span>
                <span className="flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className={`text-[13px] ${s.status === 'pending' ? 'text-dim' : ''}`}>{s.label}</span>
                    {s.at_utc && <span className="font-mono text-[11px] text-dim">{fmtUtc(s.at_utc, false)}</span>}
                    {s.status === 'active' && <span className="text-[11px] text-mist flex items-center gap-1"><Radar small /> in progress</span>}
                  </span>
                  {s.note && <span className="block text-[12px] text-mute">{s.note}</span>}
                  {s.actor && <span className="block text-[11px] text-dim">{s.actor === 'operator' ? 'Operator' : 'System'}</span>}
                </span>
              </li>
            );
          })}
        </ol>
      </Section>

      {!closed && (
        <div className="px-4 py-3 flex flex-wrap gap-2 sticky bottom-0 bg-s1 border-t border-line">
          <button className="btn btn-fire" disabled={!canVerify} onClick={() => setVerifyOpen(true)} title={canVerify ? '' : 'Needs corroborating evidence first'}>
            <Flame size={14} /> Verify as incident
          </button>
          <button className="btn" onClick={() => setDismissOpen(true)}>Dismiss with reason</button>
          {!canVerify && <span className="text-[11px] text-dim w-full">Verification unlocks once independent evidence corroborates the anomaly.</span>}
        </div>
      )}
      {closed && (
        <div className="px-4 py-3 flex items-center gap-2 border-t border-line">
          <span className="text-[12px] text-mute flex-1">This event is closed.</span>
          <button className="btn" onClick={() => { setAnomalyState(a.id, 'investigating', 'Reopened by operator'); toast(`${a.id} reopened`); }}>Reopen</button>
        </div>
      )}

      <Modal open={verifyOpen} title={`Verify ${a.id} as a wildfire incident?`} onClose={() => setVerifyOpen(false)}
        footer={<>
          <button className="btn" onClick={() => setVerifyOpen(false)}>Cancel</button>
          <button className="btn btn-fire" onClick={() => { setAnomalyState(a.id, 'verified_incident', 'Verified by duty operator'); setVerifyOpen(false); toast(`${a.id} verified as an incident (demo)`, 'warn'); }}>Verify incident</button>
        </>}>
        <p className="text-[13px] text-mute">This records a verified incident under your name. In a real deployment it would alert response teams. This demo only changes the on-screen state.</p>
        <div className="mt-3 flex gap-2 flex-wrap"><ConfidenceChip c={supports >= 3 ? 'high' : 'medium'} /><span className="text-[12px] text-mute">{supports} of {a.evidence.length} sources support</span></div>
      </Modal>
      <Modal open={dismissOpen} title={`Dismiss ${a.id}`} onClose={() => setDismissOpen(false)}
        footer={<>
          <button className="btn" onClick={() => setDismissOpen(false)}>Cancel</button>
          <button className="btn" onClick={() => { setAnomalyState(a.id, 'dismissed', `Dismissed: ${reason}`); setDismissOpen(false); toast(`${a.id} dismissed: ${reason.toLowerCase()}`); }}>Dismiss</button>
        </>}>
        <fieldset>
          <legend className="text-[13px] text-mute mb-2">What explains this movement?</legend>
          {DISMISS_REASONS.map((r) => (
            <label key={r} className="flex items-center gap-2 py-1.5 text-[13px] cursor-pointer">
              <input type="radio" name="reason" className="accent-accent" checked={reason === r} onChange={() => setReason(r)} /> {r}
            </label>
          ))}
        </fieldset>
      </Modal>
    </div>
  );
}
