// Counter-based random streams (Part S.2).
// A draw is keyed by (seed, subsystem, entity, tick, purpose), never by how many
// numbers were drawn before. Two runs that differ only in policy therefore see
// the same random numbers for the same event, and stay identical until a
// policy decision actually changes something.

export const STREAM = { weather: 1, herd: 2, camera: 3, satellite: 4, disturbance: 5, misc: 9 } as const;
export type StreamName = keyof typeof STREAM;

function mix(h: number, k: number): number {
  k = Math.imul(k, 0xcc9e2d51);
  k = (k << 15) | (k >>> 17);
  k = Math.imul(k, 0x1b873593);
  h ^= k;
  h = (h << 13) | (h >>> 19);
  return (Math.imul(h, 5) + 0xe6546b64) | 0;
}

function fmix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export class Rng {
  private s: number;
  constructor(state: number) { this.s = state | 0; }
  /** Uniform in [0, 1). mulberry32. */
  random(): number {
    this.s = (this.s + 0x6d2b79f5) | 0;
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  uniform(a: number, b: number): number { return a + (b - a) * this.random(); }
  normal(mu = 0, sd = 1): number {
    const u = Math.max(1e-12, this.random());
    const v = this.random();
    return mu + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  poisson(lambda: number): number {
    if (lambda <= 0) return 0;
    const L = Math.exp(-lambda);
    let k = 0, p = 1;
    do { k++; p *= this.random(); } while (p > L && k < 200);
    return k - 1;
  }
}

/** A fresh generator for one (seed, stream, ...keys) combination. */
export function rng(seed: number, stream: StreamName, ...keys: number[]): Rng {
  let h = mix(0x9e3779b9, seed | 0);
  h = mix(h, STREAM[stream]);
  for (const k of keys) h = mix(h, k | 0);
  return new Rng(fmix(h));
}
