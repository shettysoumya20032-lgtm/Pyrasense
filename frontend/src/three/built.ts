// Fire lines that crews have built by a given minute. Kept apart from place.ts so that the 2D map can use it without the 3D code.

/** Cells within this many minutes of the predicted fire reaching them are drawn burning; older ones burned out. */
export const FRONT_MIN = 40;

export interface BuiltLine { unit?: string; target: [number, number]; axis_deg: number; /** cells built on each side of the target */ half: number }
/** The parts of a unit's lines that stand at a minute. Every dispatch has its line at the same place in the list. */
export function builtAt(dispatches: readonly { unit_id: string; target: [number, number]; axis_deg: number; half_len: number; arrival_min: number; build_min_per_cell: number }[], lines: readonly { cutAt: number | null }[] | null, minute: number): BuiltLine[] {
  const out: BuiltLine[] = [];
  dispatches.forEach((d, i) => {
    const cut = lines?.[i]?.cutAt ?? null, t = Math.min(minute, cut ?? minute) - d.arrival_min;
    if (t >= 0) out.push({ unit: d.unit_id, target: d.target, axis_deg: d.axis_deg, half: Math.min(d.half_len, t / d.build_min_per_cell) });
  });
  return out;
}
/** Direction of a line in region metres: a compass bearing as (east, south). */
export const along = (deg: number): [number, number] => { const a = (deg * Math.PI) / 180; return [Math.sin(a), -Math.cos(a)]; };
