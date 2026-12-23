import { ChevronRight, Flame, PawPrint, Radio, Satellite, TriangleExclamationPoint } from 'lucide-react';
import { useStore } from '../state/store';
import { Section, RiskChip, ConfidenceChip, ProvenanceBadge, Meter } from '../components/ui';
import { DEVICE_STATUS, RISK_COLOR, STATE } from '../theme';
import { zonePeak } from '../utils/allocation';
import { cellIndex } from '../utils/geo';
import { RISK_ORDER } from '../utils/risk';
import { ago, hourToMs } from '../utils/format';
import { NOW_INDEX } from '../config';
import type { DeviceStatus } from '../types';

export function MissionControlPanel() {
  const { anomalies, data, risks, devices, setMode, setSelectedAnomalyId, flyToCell, setSelectedCell, plans, planId } = useStore();
  const now = hourToMs(NOW_INDEX) + 20 * 60_000;
  const plan = plans.find((p) => p.id === planId)!;
  const queue = [
    ...anomalies.filter((a) => a.state === 'potential_fire').map((a) => ({
      key: a.id, tone: STATE.potential_fire.color, kicker: 'Potential fire', title: a.title,
      body: `${a.evidence.filter((e) => e.stance === 'supports').length} of ${a.evidence.length} evidence sources support`,
      foot: 'Awaiting operator verification', urgent: true, icon: Flame,
      go: () => { setMode('wildlife'); setSelectedAnomalyId(a.id); },
    })),
    ...anomalies.filter((a) => a.state === 'investigating' || a.state === 'detected').map((a) => ({
      key: a.id, tone: STATE[a.state].color, kicker: STATE[a.state].label, title: a.title,
      body: `Anomaly score ${a.anomaly_score.toFixed(2)} · ${a.detections} detections`, foot: `Last seen ${ago(a.last_seen_utc, now)}`, urgent: false, icon: PawPrint,
      go: () => { setMode('wildlife'); setSelectedAnomalyId(a.id); },
    })),
    ...plan.uncovered_zone_ids.map((id) => {
      const z = data.zones.find((x) => x.id === id)!;
      return {
        key: id, tone: RISK_COLOR.critical, kicker: 'Coverage gap', title: `${z.name} has no unit within 30 min`,
        body: `Peak ${zonePeak(z, risks)} risk · ${data.units.filter((u) => u.status === 'available').length} units available in total`,
        foot: 'Resource shortage', urgent: false, icon: TriangleExclamationPoint,
        go: () => setMode('resources'),
      };
    }),
    ...devices.filter((d) => d.status === 'no_response').map((d) => ({
      key: d.id, tone: DEVICE_STATUS.no_response.color, kicker: 'No response', title: `Camera ${d.id}`,
      body: `Last packet ${ago(d.last_packet_utc, now)}${d.battery_pct !== null ? ` · battery ${d.battery_pct}%` : ''}`, foot: 'Simulated device', urgent: false, icon: Radio,
      go: () => { setSelectedCell([d.row, d.col]); flyToCell(d.row, d.col); },
    })),
  ];

  const zones = data.zones
    .map((z) => {
      let max = 0, conf = 'high' as 'low' | 'medium' | 'high';
      for (const [r, c] of z.cells) {
        const k = cellIndex(r, c);
        if (risks[k].score > max) { max = risks[k].score; conf = risks[k].confidence; }
      }
      return { z, peak: zonePeak(z, risks), max, conf };
    })
    .sort((a, b) => b.max - a.max);

  const counts = devices.reduce((acc, d) => ({ ...acc, [d.status]: (acc[d.status] ?? 0) + 1 }), {} as Record<DeviceStatus, number>);

  return (
    <div className="flex flex-col">
      <Section title="Attention queue" aside={<span className="text-[12px] text-mute">{queue.length} open</span>}>
        <ul className="flex flex-col gap-2">
          {queue.map((q) => (
            <li key={q.key}>
              <button onClick={q.go} className={`w-full text-left rounded-[4px] border px-3 py-2.5 hover:bg-s2 transition-colors ${q.urgent ? 'pulse-ring bg-[#221d18]' : 'bg-s1'}`} style={{ borderColor: q.urgent ? q.tone : '#2b3137' }}>
                <span className="flex items-center gap-2 text-[11px] font-semibold" style={{ color: q.tone }}><q.icon size={12} />{q.kicker.toUpperCase()}</span>
                <span className="block text-[14px] font-semibold mt-0.5">{q.title}</span>
                <span className="block text-[12px] text-mute">{q.body}</span>
                <span className="flex items-center justify-between mt-1 text-[11px]">
                  <span className={q.urgent ? 'text-orange' : 'text-dim'}>{q.foot}</span>
                  <ChevronRight size={14} className="text-dim" />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Highest-risk zones" aside={<ProvenanceBadge p="simulated" compact />}>
        <ul className="flex flex-col">
          {zones.map(({ z, peak, max, conf }) => (
            <li key={z.id}>
              <button className="w-full text-left py-2 border-b border-line last:border-0 hover:bg-s2 -mx-1 px-1 rounded-[2px]" onClick={() => { setMode('fire'); setSelectedCell(z.center); flyToCell(z.center[0], z.center[1], 13.6); }}>
                <span className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-medium truncate">{z.name}</span>
                  <RiskChip risk={peak} />
                </span>
                <span className="flex items-center gap-2 mt-1.5">
                  <span className="flex-1"><Meter value={max} color={RISK_COLOR[RISK_ORDER[RISK_ORDER.indexOf(peak)]]} label="Peak risk score" /></span>
                  <ConfidenceChip c={conf} />
                </span>
                {z.asset && <span className="block text-[11px] text-asset mt-1">Protects: {z.asset}</span>}
              </button>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Camera network" aside={<span className="text-[12px] text-mute">{devices.length} devices</span>}>
        <div className="flex h-2 rounded-[1px] overflow-hidden mb-2">
          {(Object.keys(DEVICE_STATUS) as DeviceStatus[]).map((s) => (
            <span key={s} style={{ width: `${((counts[s] ?? 0) / devices.length) * 100}%`, background: DEVICE_STATUS[s].color }} />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-y-1 text-[12px]">
          {(Object.keys(DEVICE_STATUS) as DeviceStatus[]).map((s) => (
            <span key={s} className="flex items-center gap-2 text-mute"><span className="dot" style={{ color: DEVICE_STATUS[s].color }} />{DEVICE_STATUS[s].label}<span className="text-ink font-medium">{counts[s] ?? 0}</span></span>
          ))}
        </div>
        <p className="text-[11px] text-dim mt-2 flex items-center gap-1"><Satellite size={12} /> Device states are simulated. No hardware telemetry is connected.</p>
      </Section>
    </div>
  );
}

export function SelectedCellCard() {
  const { selectedCell, data, risks, setSelectedCell, setMode } = useStore();
  if (!selectedCell) return null;
  const i = cellIndex(selectedCell[0], selectedCell[1]);
  const r = risks[i];
  const t = data.terrain[i];
  return (
    <div className="w-[248px] rounded-[4px] border border-amber/60 bg-s1/95 backdrop-blur px-3 py-2 text-[12px] animate-fade-in">
      <div className="flex items-center justify-between">
        <span className="font-mono text-mute">selected · {selectedCell[0]}, {selectedCell[1]}</span>
        <button className="text-dim hover:text-ink text-[11px]" onClick={() => setSelectedCell(null)}>Clear</button>
      </div>
      <div className="flex gap-2 mt-1.5 flex-wrap"><RiskChip risk={r.risk} /><ConfidenceChip c={r.confidence} /></div>
      <div className="text-mute mt-1.5">{t.elevation_m} m · slope {t.slope_deg}° · score {r.score.toFixed(2)}</div>
      <button className="mt-2 text-cyan text-[12px] flex items-center gap-1" onClick={() => setMode('fire')}>Why this class <ChevronRight size={12} /></button>
    </div>
  );
}
