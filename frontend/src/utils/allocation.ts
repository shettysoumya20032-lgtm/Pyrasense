import type { AllocationPlan, Assignment, CellRisk, TerrainCell, Unit, Zone } from '../types';
import { cellDistanceKm, cellIndex } from './geo';
import { RISK_ORDER } from './risk';

export const DEPLOYABLE: Unit['status'][] = ['available', 'cooldown'];

/** Simple ETA: mobilisation + cooldown + winding-road travel + walk-in on steep ground. */
export function etaMinutes(unit: Unit, target: [number, number], terrain?: TerrainCell[]): number {
  const km = cellDistanceKm([unit.row, unit.col], target) * 1.35;
  let eta = 6 + unit.cooldown_min + (km / unit.speed_kmh) * 60;
  if (terrain && (unit.kind === 'engine' || unit.kind === 'water_tender')) {
    const slope = terrain[cellIndex(target[0], target[1])]?.slope_deg ?? 0;
    if (slope > 20) eta += 12; // crews walk in from the road
  }
  return Math.round(eta);
}

function zoneScore(zone: Zone, risks: CellRisk[]): number {
  let max = 0, sum = 0;
  for (const [r, c] of zone.cells) {
    const s = risks[cellIndex(r, c)].score;
    sum += s;
    max = Math.max(max, s);
  }
  return max * 0.6 + (sum / zone.cells.length) * 0.4 + (zone.asset ? 0.15 : 0);
}

export function zonePeak(zone: Zone, risks: CellRisk[]) {
  let best = 0;
  for (const [r, c] of zone.cells) best = Math.max(best, RISK_ORDER.indexOf(risks[cellIndex(r, c)].risk));
  return RISK_ORDER[best];
}

function plan(id: string, name: string, description: string, order: Zone[], units: Unit[], terrain: TerrainCell[], risks: CellRisk[], weighted: boolean): AllocationPlan {
  const pool = units.filter((u) => DEPLOYABLE.includes(u.status));
  const assignments: Assignment[] = [];
  const uncovered: string[] = [];
  for (const zone of order) {
    if (!pool.length) {
      uncovered.push(zone.id);
      continue;
    }
    const ranked = pool
      .map((u) => ({ u, eta: etaMinutes(u, zone.center, terrain) }))
      .sort((a, b) => {
        if (!weighted) return a.eta - b.eta;
        // Risk-weighted plan prefers water capacity on critical zones.
        const bonus = (x: Unit) => (zonePeak(zone, risks) === 'critical' && x.kind !== 'dozer' ? -8 : 0) + (x.kind === 'water_tender' && zone.asset ? -6 : 0);
        return a.eta + bonus(a.u) - (b.eta + bonus(b.u));
      });
    const pick = ranked[0];
    const next = ranked[1] ?? null;
    const peak = zonePeak(zone, risks);
    const reasons = [
      `${peak} risk zone${zone.asset ? ` protecting ${zone.asset.toLowerCase()}` : ''}`,
      `ETA ${pick.eta} min`,
      next ? `next best ${next.u.name} at ${next.eta} min` : 'no other unit left',
      pick.u.status === 'cooldown' ? `includes ${pick.u.cooldown_min} min cooldown` : null,
    ].filter(Boolean);
    assignments.push({
      unit_id: pick.u.id,
      zone_id: zone.id,
      eta_min: pick.eta,
      rationale: reasons.join(', '),
      next_best: next ? { unit_id: next.u.id, eta_min: next.eta } : null,
    });
    pool.splice(pool.indexOf(pick.u), 1);
  }
  // Coverage = share of high/critical cells whose zone has a unit within 30 min.
  const hi = risks.filter((r) => r.risk === 'high' || r.risk === 'critical');
  const covered = new Set<number>();
  for (const a of assignments) {
    if (a.eta_min > 30) continue;
    const zone = order.find((z) => z.id === a.zone_id)!;
    for (const [r, c] of zone.cells) {
      const k = cellIndex(r, c);
      if (risks[k].risk === 'high' || risks[k].risk === 'critical') covered.add(k);
    }
  }
  // A zone counts as uncovered if nobody can reach it within 30 minutes.
  for (const a of assignments) if (a.eta_min > 30) uncovered.push(a.zone_id);
  return {
    id, name, description, assignments,
    uncovered_zone_ids: uncovered,
    coverage_30min_pct: hi.length ? covered.size / hi.length : 0,
  };
}

export function buildPlans(zones: Zone[], units: Unit[], terrain: TerrainCell[], risks: CellRisk[]): AllocationPlan[] {
  const byRisk = [...zones].sort((a, b) => zoneScore(b, risks) - zoneScore(a, risks));
  return [
    plan('A', 'Nearest unit first', 'Zones in listed order; each takes the closest free unit.', zones, units, terrain, risks, false),
    plan('B', 'Risk-weighted', 'Highest-risk zones first; water capacity goes to critical zones and assets.', byRisk, units, terrain, risks, true),
  ];
}
