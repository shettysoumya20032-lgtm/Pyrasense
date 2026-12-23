import { TriangleExclamationPoint, Truck } from 'lucide-react';
import { useStore } from '../state/store';
import { FlatSeg, ProvenanceBadge, RiskChip, Section } from '../components/ui';
import { C, UNIT_STATUS } from '../theme';
import { zonePeak } from '../utils/allocation';

export function ResourcesPanel() {
  const { data, plans, planId, setPlanId, risks, selectedUnitId, setSelectedUnitId, flyToCell } = useStore();
  const plan = plans.find((p) => p.id === planId)!;
  const other = plans.find((p) => p.id !== planId)!;
  const deployable = data.units.filter((u) => u.status === 'available' || u.status === 'cooldown');
  const shortage = data.zones.length - data.units.filter((u) => u.status === 'available').length;
  const critZone = data.zones.find((z) => zonePeak(z, risks) === 'critical');
  const etaTo = (p: typeof plan, zoneId?: string) => p.assignments.find((a) => a.zone_id === zoneId)?.eta_min;

  return (
    <div className="flex flex-col">
      {(plan.uncovered_zone_ids.length > 0 || shortage > 0) && (
        <div className="mx-4 mt-3 rounded-[10px] border border-red/70 bg-[#241817] px-3 py-2.5 text-[12px] flex gap-2">
          <TriangleExclamationPoint size={15} className="text-red flex-none mt-[1px]" />
          <span>
            <span className="font-semibold text-[#ff8a80]">Not every high-risk zone is covered.</span>{' '}
            <span className="text-mute">{data.zones.length} zones need cover and only {data.units.filter((u) => u.status === 'available').length} units are available now ({deployable.length} including cooldown). Under plan {plan.id}, {plan.uncovered_zone_ids.length} zone{plan.uncovered_zone_ids.length === 1 ? '' : 's'} cannot be reached within 30 min.</span>
          </span>
        </div>
      )}

      <Section title="Allocation plan" aside={<FlatSeg label="Allocation plan" value={planId} onChange={setPlanId} options={plans.map((p) => ({ value: p.id, label: `Plan ${p.id}` }))} />}>
        <p className="text-[12px] text-mute mb-2"><span className="text-ink font-medium">{plan.name}.</span> {plan.description}</p>
        <ul className="flex flex-col gap-2">
          {data.zones.map((z) => {
            const a = plan.assignments.find((x) => x.zone_id === z.id);
            const unit = a && data.units.find((u) => u.id === a.unit_id);
            const late = !a || a.eta_min > 30;
            return (
              <li key={z.id} className="rounded-[10px] border px-3 py-2" style={{ borderColor: late ? 'rgba(224,72,62,.6)' : '#2a3642', background: late ? '#1f1615' : undefined }}>
                <div className="flex items-center justify-between gap-2">
                  <button className="text-[13px] font-medium hover:text-mist text-left min-h-6 rounded-md" onClick={() => flyToCell(z.center[0], z.center[1], 13.6)}>{z.name}</button>
                  <RiskChip risk={zonePeak(z, risks)} />
                </div>
                {a && unit ? (
                  <>
                    <div className="flex items-center gap-2 mt-1 text-[12px]">
                      <Truck size={13} className="text-mist" />
                      <span className="font-medium">{unit.name}</span>
                      <span className="ml-auto font-semibold" style={{ color: late ? '#ff8a80' : C.ink }}>ETA {a.eta_min} min</span>
                    </div>
                    <p className="text-[11px] text-dim mt-1">Why: {a.rationale}</p>
                  </>
                ) : <p className="text-[12px] text-[#ff8a80] mt-1">No unit left to assign</p>}
                {late && a && <p className="text-[11px] text-[#ff8a80] mt-0.5">Outside the 30 min target: counted as uncovered</p>}
                {z.asset && <p className="text-[11px] text-asset mt-0.5">Protects {z.asset}</p>}
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title={`Compare plan ${plans[0].id} and plan ${plans[1].id}`} aside={<span className="text-[11px] text-dim">same units</span>}>
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-mute text-left">
              <th className="font-normal py-1">Measure</th>
              {plans.map((p) => <th key={p.id} className={`font-medium py-1 text-right ${p.id === planId ? 'text-amber' : ''}`}>Plan {p.id}</th>)}
            </tr>
          </thead>
          <tbody>
            <tr className="border-t border-line"><td className="py-1.5">Zones reached within 30 min</td>{plans.map((p) => <td key={p.id} className="text-right">{data.zones.length - p.uncovered_zone_ids.length} / {data.zones.length}</td>)}</tr>
            <tr className="border-t border-line"><td className="py-1.5">High-risk cells covered</td>{plans.map((p) => <td key={p.id} className="text-right">{Math.round(p.coverage_30min_pct * 100)}%</td>)}</tr>
            {critZone && <tr className="border-t border-line"><td className="py-1.5">ETA to {critZone.name.toLowerCase()}</td>{plans.map((p) => <td key={p.id} className="text-right">{etaTo(p, critZone.id) ?? '—'} min</td>)}</tr>}
            {critZone && <tr className="border-t border-line"><td className="py-1.5">Water on the critical zone</td>{plans.map((p) => {
              const u = data.units.find((x) => x.id === p.assignments.find((a) => a.zone_id === critZone.id)?.unit_id);
              return <td key={p.id} className="text-right">{u ? u.capacity.split(/ · |, /)[0] : '—'}</td>;
            })}</tr>}
          </tbody>
        </table>
        <p className="text-[11px] text-dim mt-2">Trade-off: {other.id === 'A' ? 'plan A' : 'plan B'} differs in who reaches the critical zone first and how much water arrives. Neither plan creates units that don't exist.</p>
      </Section>

      <Section title="Units" aside={<ProvenanceBadge p="simulated" compact />}>
        <ul className="flex flex-col">
          {data.units.map((u) => (
            <li key={u.id}>
              <button
                onClick={() => { setSelectedUnitId(u.id); flyToCell(u.row, u.col, 13.6); }}
                aria-current={u.id === selectedUnitId}
                className={`w-full text-left py-2 border-b border-line last:border-0 px-1 -mx-1 rounded-lg hover:bg-s2 ${u.id === selectedUnitId ? 'bg-s2' : ''}`}
              >
                <span className="flex items-center gap-2">
                  <svg width="11" height="11" viewBox="0 0 14 14" aria-hidden><path d="M7 1 L13 12 L1 12 Z" fill={u.status === 'unavailable' ? 'none' : UNIT_STATUS[u.status].color} stroke={UNIT_STATUS[u.status].color} strokeWidth="1.5" /></svg>
                  <span className="text-[13px] font-medium">{u.name}</span>
                  <span className="font-mono text-[11px] text-dim">{u.id}</span>
                  <span className="ml-auto text-[11px] font-semibold" style={{ color: UNIT_STATUS[u.status].color }}>{UNIT_STATUS[u.status].label}{u.status === 'cooldown' ? `, ${u.cooldown_min} min` : ''}</span>
                </span>
                <span className="block text-[11px] text-mute mt-0.5">{u.capacity}, {u.speed_kmh} km/h</span>
                <span className="block text-[11px] text-dim">{u.limitation}</span>
              </button>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
