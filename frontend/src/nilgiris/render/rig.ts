// How an animal moves. Every model ships with a plain skeleton (joint positions in metres, animal facing +x, y up).
// This file turns "walking at 1.2 m/s, head down, on this slope" into one matrix per bone, so no recorded animation
// is needed: feet are placed on the ground first and the legs are then solved to reach them.

export type Gait =
  | 'ungulate' | 'bovine' | 'pig' | 'carnivore' | 'bear' | 'elephant' | 'low' | 'slink'
  | 'bound' | 'primate' | 'sit' | 'croc' | 'bird' | 'flap' | 'soar' | 'snake';

/** name, parent index, start joint xyz, end joint xyz */
export type BoneRow = [string, number, number, number, number, number, number, number];

interface Leg {
  up: number; lo: number; ca: number; ft: number;
  front: boolean; side: 1 | -1;
  l1: number; l2: number;
  /** resting place of the foot joint and its height above the ground */
  nx: number; ny: number; nz: number;
  /** last leg segment (hock or wrist to foot joint) and where it starts to be vertical */
  cx: number; cy: number; cz: number;
  reach: number;
}

export interface Rig {
  gait: Gait;
  n: number;
  h: number;
  parent: Int16Array;
  a: Float64Array;
  /** unit direction of every bone */
  d: Float64Array;
  len: Float64Array;
  legs: Leg[];
  hip: number;
  belly: number;
  /** walks on the whole hind foot (hare, marten): the foot is raised when it runs */
  flat: boolean;
  spine: number[]; neck: number[]; head: number; tail: number[]; trunk: number[];
  earL: number; earR: number;
  wingL: number[]; wingR: number[];
  /** neck and head turns that bring the muzzle to the ground */
  down: { neck: number; head: number; crouch: number; reach: number };
}

/** Everything the solver needs to know about one animal at one moment. */
export interface Pose {
  x: number; y: number; z: number;
  yaw: number;
  size: number;
  /** ground slope along and across the body, metres per metre */
  slopeX: number; slopeZ: number;
  speed: number;
  /** position in the stride, in cycles */
  phase: number;
  graze: number; rest: number; alert: number;
  look: number; bend: number; bank: number;
  t: number; seed: number;
}

export const MAX_BONES = 40;
const Q = new Float64Array(MAX_BONES * 4);
const P = new Float64Array(MAX_BONES * 3);
let vx = 0, vy = 0, vz = 0;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const TAU = Math.PI * 2;
/** share of the neck's bend that happens at the shoulders, and how far a pecking bird tips over */
const LOWER = 0.74, TIP = 0.42;

/** Rotates a vector by bone i's rotation; the result is left in vx, vy, vz. */
function rot(i: number, x: number, y: number, z: number) {
  const k = i * 4, a = Q[k], b = Q[k + 1], c = Q[k + 2], w = Q[k + 3];
  const tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x);
  vx = x + w * tx + b * tz - c * ty;
  vy = y + w * ty + c * tx - a * tz;
  vz = z + w * tz + a * ty - b * tx;
}

function setQ(i: number, x: number, y: number, z: number, w: number) {
  const k = i * 4;
  Q[k] = x; Q[k + 1] = y; Q[k + 2] = z; Q[k + 3] = w;
}

/** Bone i = parent p's rotation, then turns about the animal's own axes: x roll, y sideways, z up and down. */
function turn(i: number, p: number, rx: number, ry: number, rz: number) {
  const cx = Math.cos(rx / 2), sx = Math.sin(rx / 2), cy = Math.cos(ry / 2), sy = Math.sin(ry / 2), cz = Math.cos(rz / 2), sz = Math.sin(rz / 2);
  // y * z * x
  const x = cy * cz * sx + sy * sz * cx, y = sy * cz * cx + cy * sz * sx, z = cy * sz * cx - sy * cz * sx, w = cy * cz * cx - sy * sz * sx;
  if (p < 0) { setQ(i, x, y, z, w); return; }
  const k = p * 4, a = Q[k], b = Q[k + 1], c = Q[k + 2], d = Q[k + 3];
  setQ(i, d * x + a * w + b * z - c * y, d * y - a * z + b * w + c * x, d * z + a * y - b * x + c * w, d * w - a * x - b * y - c * z);
}

/** Puts bone i's start joint where its parent carries it. */
function attach(r: Rig, i: number) {
  const p = r.parent[i], a = r.a;
  rot(p, a[i * 3] - a[p * 3], a[i * 3 + 1] - a[p * 3 + 1], a[i * 3 + 2] - a[p * 3 + 2]);
  P[i * 3] = P[p * 3] + vx; P[i * 3 + 1] = P[p * 3 + 1] + vy; P[i * 3 + 2] = P[p * 3 + 2] + vz;
}

/** Bone i points along (x, y, z); otherwise it keeps the rotation of bone p. */
function aim(r: Rig, i: number, p: number, x: number, y: number, z: number) {
  const m = Math.hypot(x, y, z) || 1;
  x /= m; y /= m; z /= m;
  rot(p, r.d[i * 3], r.d[i * 3 + 1], r.d[i * 3 + 2]);
  let ax = vy * z - vz * y, ay = vz * x - vx * z, az = vx * y - vy * x, aw = 1 + vx * x + vy * y + vz * z;
  const n = Math.hypot(ax, ay, az, aw);
  if (n < 1e-6) { ax = 0; ay = 0; az = 1; aw = 0; } else { ax /= n; ay /= n; az /= n; aw /= n; }
  const k = p * 4, qx = Q[k], qy = Q[k + 1], qz = Q[k + 2], qw = Q[k + 3];
  setQ(i, aw * qx + ax * qw + ay * qz - az * qy, aw * qy - ax * qz + ay * qw + az * qx, aw * qz + ax * qy - ay * qx + az * qw, aw * qw - ax * qx - ay * qy - az * qz);
}

export function buildRig(bones: BoneRow[], h: number, gait: Gait, belly: number): Rig {
  const n = bones.length;
  const parent = new Int16Array(n), a = new Float64Array(n * 3), d = new Float64Array(n * 3), len = new Float64Array(n);
  const id = new Map<string, number>();
  bones.forEach((b, i) => {
    id.set(b[0], i);
    parent[i] = b[1];
    const dx = b[5] - b[2], dy = b[6] - b[3], dz = b[7] - b[4], l = Math.hypot(dx, dy, dz) || 1e-6;
    a.set([b[2], b[3], b[4]], i * 3);
    d.set([dx / l, dy / l, dz / l], i * 3);
    len[i] = l;
  });
  const at = (k: string) => id.get(k) ?? -1;
  const chain = (k: string) => { const o: number[] = []; for (let i = 0; at(k + i) >= 0; i++) o.push(at(k + i)); return o; };
  const legs: Leg[] = [];
  for (const f of ['F', 'H']) {
    if (at(`${f}L_up`) < 0) continue;
    // the two sides of some models were built in mid-stride: the resting stance is the mean of both
    const side = (s: string) => {
      const up = at(`${f}${s}_up`), lo = at(`${f}${s}_lo`), ca = at(`${f}${s}_ca`), ft = at(`${f}${s}_ft`);
      return { up, lo, ca, ft, off: a[ft * 3] - a[up * 3] };
    };
    const L = side('L'), R = side('R');
    for (const [k, s] of [[L, 1], [R, -1]] as const) {
      const sg = (Math.sign(a[k.ft * 3 + 2]) || s) as 1 | -1;
      legs.push({
        up: k.up, lo: k.lo, ca: k.ca, ft: k.ft, front: f === 'F', side: sg, l1: len[k.up], l2: len[k.lo],
        nx: (a[L.ft * 3] + a[R.ft * 3]) / 2, ny: (a[L.ft * 3 + 1] + a[R.ft * 3 + 1]) / 2, nz: sg * (Math.abs(a[L.ft * 3 + 2]) + Math.abs(a[R.ft * 3 + 2])) / 2,
        cx: a[k.ft * 3] - a[k.ca * 3], cy: a[k.ft * 3 + 1] - a[k.ca * 3 + 1], cz: a[k.ft * 3 + 2] - a[k.ca * 3 + 2],
        reach: len[k.up] + len[k.lo] + len[k.ca],
      });
    }
  }
  const hind = legs.find((l) => !l.front);
  const r: Rig = {
    gait, n, h, parent, a, d, len, legs,
    hip: hind ? a[hind.up * 3 + 1] : h * 0.6,
    belly,
    flat: !!hind && Math.abs(hind.cx) > Math.abs(hind.cy) * 1.5,
    spine: [at('pelvis'), at('spine'), at('chest')].filter((i) => i >= 0),
    neck: [at('neck1'), at('neck2')].filter((i) => i >= 0),
    head: at('head'), tail: chain('tail'), trunk: chain('trunk'),
    earL: at('earL'), earR: at('earR'), wingL: chain('wingL'), wingR: chain('wingR'),
    down: { neck: 0, head: 0, crouch: 0, reach: 0 },
  };
  if (legs.length && r.neck.length && gait !== 'sit' && gait !== 'croc' && gait !== 'elephant') solveDown(r);
  return r;
}

/** Finds how far the neck has to bend for the muzzle to touch the ground. Short necks also reach out a little and dip in front. */
function solveDown(r: Rig) {
  const bird = r.gait === 'bird';
  const nose = (neck: number, head: number, k: number) => {
    r.down = { neck, head, crouch: k * 0.16 * r.h, reach: k * 0.75 };
    body(r, { ...IDLE, graze: 1 }, 0, bird ? -TIP : 0, 0, 0, 0);
    neckHead(r, { ...IDLE, graze: 1 }, 0, 0);
    rot(r.head, r.d[r.head * 3], r.d[r.head * 3 + 1], r.d[r.head * 3 + 2]);
    return P[r.head * 3 + 1] + vy * r.len[r.head];
  };
  const goal = r.h * 0.03;
  const headDir = Math.atan2(r.d[r.head * 3 + 1], r.d[r.head * 3]), aimAt = bird ? -1.2 : -0.95;
  // the least effort wins: bending the neck costs as much as reaching out
  let best = Infinity, keep = r.down;
  for (let k = 0; k <= 1.001; k += 0.1) {
    const dip = Math.atan((k * 0.16 * r.h) / Math.max(0.2 * r.h, Math.abs((r.legs[0]?.nx ?? 0) - (r.legs[r.legs.length - 1]?.nx ?? 0))));
    const f = (v: number) => nose(v, clamp(aimAt - headDir + v + (bird ? TIP : dip), -0.2, 1.9), k);
    let lo = 0, hi = 0;
    while (hi < 2.15 && f(hi) > goal) { lo = hi; hi += 0.1; }
    if (f(hi) > goal && k < 0.95) continue;
    for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (f(m) > goal) lo = m; else hi = m; }
    f(hi);
    const cost = hi + k * 0.95;
    if (cost < best) { best = cost; keep = r.down; }
  }
  r.down = keep;
}
const IDLE: Pose = { x: 0, y: 0, z: 0, yaw: 0, size: 1, slopeX: 0, slopeZ: 0, speed: 0, phase: 0, graze: 0, rest: 0, alert: 0, look: 0, bend: 0, bank: 0, t: 0, seed: 0 };

/** Length of one full stride at a given speed (animals of every size follow the same rule: Alexander's relative stride length). */
export function strideLength(r: Rig, speed: number, size: number): number {
  const hip = r.hip * size, fr = speed / Math.sqrt(9.81 * hip);
  if (r.gait === 'croc') return hip * 3.2;
  const k = r.gait === 'bound' || r.gait === 'slink' ? 3.4 : r.gait === 'bird' ? 2.2 : 2.6;
  return hip * Math.max(r.gait === 'bound' ? 1.6 : 0.75, k * Math.pow(fr, 0.6));
}

/** Trunk, from the hips forward. fx is spine flexion (positive: back arched, hind legs tucked). */
function body(r: Rig, p: Pose, lift: number, pitch: number, roll: number, yaw: number, flex: number) {
  const [pel, spi, che] = r.spine;
  const slope = Math.atan(p.slopeX) * 0.92;
  const hindX = r.legs.length ? r.legs[r.legs.length - 1].nx : 0;
  const crouch = p.graze * r.down.crouch, sit = r.gait === 'elephant' ? 0 : p.rest * Math.max(0, r.belly - r.h * 0.015);
  const trunk = Math.max(0.2 * r.h, Math.abs((r.legs[0]?.nx ?? 0) - hindX));
  const pz = slope + pitch - Math.atan(crouch / trunk);
  turn(pel, -1, roll - Math.atan(p.slopeZ) * 0.35, yaw + p.bend * 0.3, pz + flex * 0.5);
  P[pel * 3] = r.a[pel * 3];
  P[pel * 3 + 1] = r.a[pel * 3 + 1] + lift - sit - (r.gait === 'bird' ? crouch * 1.4 : 0) + p.slopeX * hindX - Math.abs(flex) * 0.05 * r.h;
  P[pel * 3 + 2] = r.a[pel * 3 + 2];
  attach(r, spi); turn(spi, pel, -roll * 0.5, p.bend * 0.35 - yaw, -flex * 0.5);
  attach(r, che); turn(che, spi, -roll * 0.5, p.bend * 0.35 - yaw * 0.6, -flex * 0.5);
}

/** Joint i placed further out along its parent: lets a grazing neck reach the ground. */
function attachOut(r: Rig, i: number, k: number) {
  const p = r.parent[i], a = r.a;
  rot(p, a[i * 3] - a[p * 3], a[i * 3 + 1] - a[p * 3 + 1], a[i * 3 + 2] - a[p * 3 + 2]);
  P[i * 3] = P[p * 3] + vx * k; P[i * 3 + 1] = P[p * 3 + 1] + vy * k; P[i * 3 + 2] = P[p * 3 + 2] + vz * k;
}

function neckHead(r: Rig, p: Pose, bob: number, pitch: number) {
  const [n1, n2] = r.neck, che = r.spine[2];
  const g = p.graze, up = p.alert * (1 - g) * 0.15, out = 1 + g * r.down.reach;
  const swing = Math.sin(p.t * 0.7 + p.seed * 40) * 0.05 * (1 - p.alert);
  const munch = g * Math.sin(p.t * 1.1 + p.seed * 20) * 0.05;
  attach(r, n1); turn(n1, che, 0, p.look * 0.32 + p.bend * 0.2 + g * swing * 3, -g * r.down.neck * LOWER + up + bob - pitch * 0.4 + munch);
  attachOut(r, n2, out); turn(n2, n1, 0, p.look * 0.33 + p.bend * 0.1, -g * r.down.neck * (1 - LOWER) + up * 0.5 + bob * 0.4);
  attachOut(r, r.head, out); turn(r.head, n2, 0, p.look * 0.35 + swing, g * r.down.head - up * 1.4 - bob * 1.4 - pitch * 0.3 - munch);
}
/** One leg from hip or shoulder to toe. (x, y, z) is where the foot joint goes, ca and ft the turns of the last two segments. */
function leg(r: Rig, l: Leg, x: number, y: number, z: number, ca: number, ft: number) {
  attach(r, l.up);
  const c = Math.cos(ca), s = Math.sin(ca);
  const ax = P[l.up * 3], ay = P[l.up * 3 + 1], az = P[l.up * 3 + 2];
  let kx = x - (l.cx * c - l.cy * s), ky = y - (l.cx * s + l.cy * c), kz = z - l.cz;
  let dx = kx - ax, dy = ky - ay, dz = kz - az, d = Math.hypot(dx, dy, dz) || 1e-6;
  const max = (l.l1 + l.l2) * 0.998, min = Math.abs(l.l1 - l.l2) * 1.02 + 1e-5;
  if (d > max || d < min) { const k = (d > max ? max : min) / d; dx *= k; dy *= k; dz *= k; d *= k; kx = ax + dx; ky = ay + dy; kz = az + dz; }
  // the knee bends the way it does in the model: carry the bind bend along with the hip-to-hock line
  const u = l.up * 3, w = l.lo * 3, v = l.ca * 3, A = r.a;
  let bx = A[v] - A[u], by = A[v + 1] - A[u + 1], bz = A[v + 2] - A[u + 2];
  const bl = Math.hypot(bx, by, bz) || 1e-6; bx /= bl; by /= bl; bz /= bl;
  let px = A[w] - A[u], py = A[w + 1] - A[u + 1], pz = A[w + 2] - A[u + 2];
  const o = px * bx + py * by + pz * bz; px -= bx * o; py -= by * o; pz -= bz * o;
  const ex = dx / d, ey = dy / d, ez = dz / d;
  // shortest turn from the bind line to the new line, applied to the bend direction
  const cxx = by * ez - bz * ey, cyy = bz * ex - bx * ez, czz = bx * ey - by * ex, cw = 1 + bx * ex + by * ey + bz * ez;
  const cn = Math.hypot(cxx, cyy, czz, cw) || 1;
  setQ(MAX_BONES - 1, cxx / cn, cyy / cn, czz / cn, cw / cn);
  rot(MAX_BONES - 1, px, py, pz);
  const pl = Math.hypot(vx, vy, vz) || 1e-6, m = (l.l1 * l.l1 - l.l2 * l.l2 + d * d) / (2 * d), q = Math.sqrt(Math.max(0, l.l1 * l.l1 - m * m));
  const jx = ax + ex * m + (vx / pl) * q, jy = ay + ey * m + (vy / pl) * q, jz = az + ez * m + (vz / pl) * q;
  aim(r, l.up, r.parent[l.up], jx - ax, jy - ay, jz - az);
  P[l.lo * 3] = jx; P[l.lo * 3 + 1] = jy; P[l.lo * 3 + 2] = jz;
  aim(r, l.lo, l.up, kx - jx, ky - jy, kz - jz);
  P[l.ca * 3] = kx; P[l.ca * 3 + 1] = ky; P[l.ca * 3 + 2] = kz;
  setQ(l.ca, 0, 0, Math.sin(ca / 2), Math.cos(ca / 2));
  attach(r, l.ft);
  setQ(l.ft, 0, 0, Math.sin(ft / 2), Math.cos(ft / 2));
}

//                     FL    FR    HL   HR
const WALK = [0.25, 0.75, 0, 0.5], TROT = [0.5, 1, 0, 0.5], GALLOP = [0.46, 0.58, 0, 0.11], BOUND = [0.5, 0.57, 0, 0.04], PRIMATE = [0.75, 0.25, 0, 0.5];

function quad(r: Rig, p: Pose) {
  const G = r.gait, sz = Math.sqrt(p.size), v = p.speed / sz, fr = v / Math.sqrt(9.81 * r.hip);
  const move = smooth(0.01, 0.09, fr);
  const slow = G === 'elephant';
  let run = slow ? 0 : smooth(0.55, 0.85, fr), gal = slow ? 0 : smooth(1.35, 1.9, fr);
  if (G === 'bound') { run = 1; gal = 1; }
  if (G === 'slink') { gal = smooth(0.7, 1.1, fr); run = Math.max(run, gal); }
  const small = G === 'slink' || G === 'bound', walk = G === 'primate' ? PRIMATE : WALK, fast = small ? BOUND : GALLOP;
  const stride = strideLength(r, p.speed, p.size) / p.size;
  let duty = mix(mix(slow ? 0.7 : 0.64, 0.46, run), small ? 0.34 : 0.27, gal);
  duty = Math.min(duty, (r.hip * (gal > 0.5 ? 1.15 : 0.95)) / stride);
  const S = stride * duty, w = p.phase * TAU;
  const flexy = G === 'carnivore' ? 0.34 : small ? 0.62 : G === 'bear' ? 0.2 : G === 'primate' ? 0.4 : 0.13;
  const flex = gal * flexy * Math.cos(w - 0.95 * TAU) * move;
  const lift = move * r.h * (0.010 * (1 - run) * Math.cos(2 * w + 0.6) + 0.022 * run * (1 - gal) * Math.cos(2 * w) + gal * (small ? 0.16 : 0.045) * Math.cos(w - 0.72 * TAU))
    + (r.flat ? run * move * 0.07 * r.h : 0) + 0.004 * r.h * Math.sin(p.t * 1.7 + p.seed * 9) * (1 - move);
  const pitch = move * gal * 0.075 * Math.cos(w - 0.28 * TAU);
  const sway = move * (1 - gal);
  body(r, p, lift, pitch, sway * 0.035 * Math.sin(w), sway * 0.05 * Math.cos(w), flex);
  neckHead(r, p, move * (0.035 * (1 - run) * Math.sin(2 * w + 1) + 0.05 * gal * Math.sin(w + 2)), pitch + flex * 0.3);

  // elephants doze on their feet
  const R = slow ? 0 : smooth(0, 1, p.rest), paws = G === 'carnivore' || G === 'bear' || G === 'low' || small || G === 'primate';
  for (let i = 0; i < r.legs.length; i++) {
    const l = r.legs[i];
    const off = mix(mix(walk[i], TROT[i], run), fast[i], gal);
    let f = p.phase - off; f -= Math.floor(f);
    let x: number, up = 0, ca = 0, ft = 0;
    if (f < duty) {
      const s = f / duty;
      x = S * (0.5 - s);
      ca = (0.5 - s) * (S / r.hip) * (l.front ? 0.85 : 0.55);
      ft = s > 0.72 ? -(s - 0.72) * 2.2 : 0;
    } else {
      // swing: the foot leaves and meets the ground at the speed of the ground
      const s = (f - duty) / (1 - duty), m = -S * (1 - duty) / duty, s2 = s * s, s3 = s2 * s;
      x = (2 * s3 - 3 * s2 + 1) * (-S / 2) + (s3 - 2 * s2 + s) * m + (3 * s2 - 2 * s3) * (S / 2) + (s3 - s2) * m;
      const e = Math.sin(Math.PI * Math.pow(s, 0.85));
      up = e * r.hip * (slow ? 0.07 : mix(0.11, l.front ? 0.24 : 0.2, run));
      const back = Math.sin(Math.PI * Math.min(1, s * 1.25)) * (l.front ? mix(slow ? 0.55 : 0.75, 1.25, run) : mix(slow ? 0.3 : 0.45, 0.85, run));
      ca = mix(-0.5, 0.5, smooth(0, 1, s)) * (S / r.hip) * (l.front ? 0.85 : 0.55) - back;
      ft = ca * 0.55 - e * (slow ? 0.15 : 0.45);
    }
    x *= move; up *= move; ca *= move; ft *= move;
    if (r.flat && !l.front) { const k = move * run * 0.95; ca -= k; ft -= k * 0.25; }
    // shifting weight from leg to leg while standing
    if (move < 0.5 && !p.rest && !l.front && !slow) {
      const k = Math.max(0, Math.sin(p.t * 0.23 + p.seed * 30 + (l.side > 0 ? 0 : Math.PI))) ** 6 * (1 - move * 2);
      up += k * r.h * 0.012; ft -= k * 0.35;
    }
    const narrow = mix(1, 0.72, run * (G === 'croc' ? 0 : 1));
    let tx = l.nx + x, tz = l.nz * narrow, ty = l.ny + up + p.slopeX * tx + p.slopeZ * tz;
    if (R > 0) {
      const sx = r.a[l.up * 3];
      let rx: number, ry = r.h * 0.045, rc: number;
      if (l.front) { if (paws) { rx = sx + l.l2 * 0.72 + Math.abs(l.cy) * 0.8; rc = 1.25 + (r.flat ? 0 : 0.05); } else { rx = sx - r.h * 0.03; rc = -1.42; } } else {
        rx = r.flat ? l.nx : sx + r.h * 0.04 + Math.hypot(l.cx, l.cy) * 0.95; rc = r.flat ? 0 : 1.3;
      }
      ry = Math.max(ry, r.flat && !l.front ? l.ny : ry) + p.slopeX * rx + p.slopeZ * l.nz;
      tx = mix(tx, rx, R); ty = mix(ty, ry, R) + Math.sin(Math.PI * R) * r.h * 0.03; tz = mix(tz, l.nz * (l.front ? 0.8 : 1.1), R); ca = mix(ca, rc, R); ft = mix(ft, paws ? 0.12 : rc * (l.front ? 1.05 : 0.95), R);
    }
    leg(r, l, tx, ty, tz, ca, ft + Math.atan(p.slopeX) * (1 - R) * (f < duty || move < 0.5 ? 1 : 0));
  }
  tail(r, p, G === 'ungulate' ? run * 1.1 : G === 'carnivore' ? run * 0.55 : small ? run * 0.3 : 0, w * (gal > 0.5 ? 1 : 2), move);
  ears(r, p);
  if (r.trunk.length) trunk(r, p, move, w);
}

function tail(r: Rig, p: Pose, raise: number, w: number, move: number) {
  const n = r.tail.length;
  for (let i = 0; i < n; i++) {
    const b = r.tail[i];
    const k = (i + 1) / n;
    const idle = Math.sin(p.t * 1.35 + p.seed * 50 - i * 0.9) * 0.13 * k + Math.max(0, Math.sin(p.t * 0.41 + p.seed * 12)) ** 8 * Math.sin(p.t * 5 - i) * 0.3;
    attach(r, b);
    turn(b, r.parent[b], 0, idle * (1 - 0.5 * move) + move * 0.07 * Math.sin(w - i * 0.9) + p.bend * -0.25, -raise / n + 0.04 * Math.sin(p.t * 0.9 - i));
  }
}

function ears(r: Rig, p: Pose) {
  if (r.earL < 0) return;
  const big = r.gait === 'elephant';
  const flick = (o: number) => Math.max(0, Math.sin(p.t * 0.83 + p.seed * 70 + o)) ** 24 * 0.7;
  const fan = big ? 0.12 + 0.22 * Math.sin(p.t * 1.9 + p.seed * 6) * (0.5 + 0.5 * Math.sin(p.t * 0.21 + p.seed * 3)) + p.alert * 0.4 : 0;
  attach(r, r.earL); turn(r.earL, r.head, 0, big ? -fan : flick(0), big ? 0 : flick(1) * 0.4);
  attach(r, r.earR); turn(r.earR, r.head, 0, big ? fan : -flick(2.4), big ? 0 : flick(3) * 0.4);
}

// angle of each trunk segment from straight down, forward positive
const REACH = [0.30, 0.12, 0.0, -0.12, -0.75], CURL = [0.7, 0.3, -0.9, -2.2, -3.3];

/** Elephant's trunk: swings with the walk; while feeding it reaches down, curls round a tuft and brings it to the mouth. */
function trunk(r: Rig, p: Pose, move: number, w: number) {
  const c = (p.t / 7.5 + p.seed * 7) % 1;
  const curl = p.graze * smooth(0.42, 0.6, c) * (1 - smooth(0.84, 1, c)), reach = p.graze - curl;
  r.trunk.forEach((b, i) => {
    attach(r, b);
    const bind = Math.atan2(r.d[b * 3], -r.d[b * 3 + 1]), sway = Math.sin(p.t * 0.8 + p.seed * 9 - i * 0.6);
    const z = bind * (1 - p.graze) + REACH[i] * reach + CURL[i] * curl - bind + 0.05 * sway * (1 - p.graze) + move * 0.05 * Math.sin(w - i * 0.7);
    // turned about the animal's own axes, so the segments keep these angles whatever the head does
    turn(b, r.spine[2], 0, (0.05 * Math.sin(p.t * 0.55 + p.seed * 20 - i * 0.5) + 0.07 * reach * Math.sin(p.t * 1.6 - i)) * (1 - curl), z);
  });
}
function croc(r: Rig, p: Pose) {
  const fr = p.speed / Math.sqrt(9.81 * r.hip * p.size), move = smooth(0.01, 0.08, fr), w = p.phase * TAU;
  const [pel, spi, che] = r.spine, wave = 0.16 * move, low = (1 - move) * Math.max(0, r.belly - r.h * 0.02);
  turn(pel, -1, 0, wave * Math.sin(w) + p.bend * 0.3, Math.atan(p.slopeX));
  P[pel * 3] = r.a[pel * 3]; P[pel * 3 + 1] = r.a[pel * 3 + 1] - low + p.slopeX * r.a[pel * 3]; P[pel * 3 + 2] = r.a[pel * 3 + 2];
  attach(r, spi); turn(spi, pel, 0, -wave * Math.sin(w) + p.bend * 0.3, 0);
  attach(r, che); turn(che, spi, 0, -wave * Math.sin(w) + p.bend * 0.3, 0);
  const [n1, n2] = r.neck, tongue = Math.sin(p.t * 0.6 + p.seed * 10) * 0.05;
  attach(r, n1); turn(n1, che, 0, wave * 0.6 * Math.sin(w) + p.look * 0.4, 0.05 * move);
  attach(r, n2); turn(n2, n1, 0, wave * 0.4 * Math.sin(w) + p.look * 0.3, 0);
  attach(r, r.head); turn(r.head, n2, 0, p.look * 0.3 + tongue, 0);
  const S = strideLength(r, p.speed, p.size) / p.size * 0.68;
  for (let i = 0; i < r.legs.length; i++) {
    const l = r.legs[i];
    let f = p.phase - TROT[i] + 0.06 * (l.front ? 1 : 0); f -= Math.floor(f);
    const s = f < 0.68 ? f / 0.68 : (f - 0.68) / 0.32;
    const x = (f < 0.68 ? S * (0.5 - s) : S * (smooth(0, 1, s) - 0.5)) * move, up = f < 0.68 ? 0 : Math.sin(Math.PI * s) * r.h * 0.2 * move;
    leg(r, l, l.nx + x, l.ny + up + p.slopeX * (l.nx + x) + p.slopeZ * l.nz, l.nz, 0, f < 0.68 ? 0 : -0.4 * Math.sin(Math.PI * s) * move);
  }
  r.tail.forEach((b, i) => { attach(r, b); turn(b, r.parent[b], 0, 0.2 * move * Math.sin(w - 0.9 * (i + 1)) - p.bend * 0.3 + 0.03 * Math.sin(p.t * 0.5 - i), 0); });
  ears(r, p);
}

function bird(r: Rig, p: Pose) {
  const fr = p.speed / Math.sqrt(9.81 * r.hip * p.size), move = smooth(0.02, 0.12, fr), w = p.phase * TAU;
  // the head is held still while the body passes under it, then thrown forward: the walk of all fowl
  const thrust = Math.sin(2 * w) * 0.16 * move, peck = p.graze * (0.86 + 0.14 * Math.sin(p.t * 5 + p.seed * 8) * Math.max(0, Math.sin(p.t * 0.9 + p.seed * 5)));
  body(r, p, move * 0.02 * r.h * Math.cos(2 * w), -TIP * peck, move * 0.05 * Math.sin(w), 0, 0);
  const [n1, n2] = r.neck, look = Math.sin(p.t * 0.9 + p.seed * 30) > 0.3 ? 0.5 : -0.4;
  attach(r, n1); turn(n1, r.spine[2], 0, p.look * 0.4, -peck * r.down.neck * LOWER - thrust);
  attach(r, n2); turn(n2, n1, 0, p.look * 0.3, -peck * r.down.neck * (1 - LOWER) + thrust * 1.6);
  attach(r, r.head); turn(r.head, n2, 0, p.look * 0.3 + look * (1 - p.graze) * (1 - move) * 0.8, peck * r.down.head - thrust * 0.6);
  const stride = strideLength(r, p.speed, p.size) / p.size, duty = Math.min(0.62, (r.hip * 1.1) / stride), S = stride * duty;
  for (const l of r.legs) {
    let f = p.phase - (l.side > 0 ? 0 : 0.5); f -= Math.floor(f);
    const s = f < duty ? f / duty : (f - duty) / (1 - duty);
    const x = f < duty ? S * (0.5 - s) : S * (smooth(0, 1, s) - 0.5), up = f < duty ? 0 : Math.sin(Math.PI * s) * r.hip * 0.28;
    const ca = f < duty ? (0.5 - s) * (S / r.hip) * 0.7 : mix(-0.35, 0.35, s) * (S / r.hip) - Math.sin(Math.PI * s) * 0.7;
    leg(r, l, l.nx + x * move, l.ny + up * move + p.slopeX * (l.nx + x * move) + p.slopeZ * l.nz, l.nz * 0.8, ca * move, f < duty ? 0 : -Math.sin(Math.PI * s) * 1.1 * move);
  }
  r.tail.forEach((b, i) => { attach(r, b); turn(b, r.parent[b], 0, 0.04 * Math.sin(p.t * 0.8 - i) - p.bend * 0.3, p.slopeX * 0.3 + move * 0.02 * Math.sin(2 * w - i)); });
}

function wings(r: Rig, p: Pose) {
  const glide = r.gait === 'soar', w = p.phase * TAU;
  const beat = glide ? 0 : 0.55 + 0.45 * Math.sin(p.t * 0.6 + p.seed * 20) > 0.32 ? 1 : 0;
  const [pel, spi, che] = r.spine;
  turn(pel, -1, p.bank, 0, p.slopeX);
  P[pel * 3] = r.a[pel * 3]; P[pel * 3 + 1] = r.a[pel * 3 + 1] - beat * 0.10 * r.h * Math.sin(w); P[pel * 3 + 2] = r.a[pel * 3 + 2];
  attach(r, spi); turn(spi, pel, 0, 0, 0);
  attach(r, che); turn(che, spi, 0, 0, 0);
  const [n1, n2] = r.neck;
  attach(r, n1); turn(n1, che, 0, p.look * 0.3, 0);
  attach(r, n2); turn(n2, n1, 0, p.look * 0.3, 0);
  attach(r, r.head); turn(r.head, n2, 0, p.look * 0.4, glide ? -0.18 : 0);
  // hornbill wings were modelled raised: glide with them level
  const rest = glide ? 0 : -0.42;
  const lift = [rest + beat * 0.72 * Math.sin(w) + (glide ? 0.015 * Math.sin(p.t * 0.9 + p.seed * 9) : 0), (glide ? 0.02 * Math.sin(p.t * 1.1) : -0.1) + beat * 0.38 * Math.sin(w - 0.9), (glide ? 0.05 + 0.03 * Math.sin(p.t * 1.7 + p.seed) : -0.05) + beat * 0.3 * Math.sin(w - 1.5)];
  for (const [chain, s] of [[r.wingL, 1], [r.wingR, -1]] as const) {
    chain.forEach((b, i) => { attach(r, b); const sg = Math.sign(r.a[r.wingL[0] * 3 + 2]) * s; turn(b, r.parent[b], -sg * lift[i], 0, 0); });
  }
  r.tail.forEach((b, i) => { attach(r, b); turn(b, r.parent[b], -p.bank * 0.35, 0, 0.03 * Math.sin(p.t * 0.7 + i)); });
}

function snake(r: Rig, p: Pose) {
  // every part of the body passes over the same track
  const L = r.len[0], N = r.n, A = 0.055 * N * L * mix(1.25, 1, Math.min(1, p.speed * 2)), k = TAU / (0.42 * N * L);
  let x = 0, z = A * Math.sin(p.phase * TAU);
  for (let i = 0; i < N; i++) {
    const ease = Math.min(1, 0.25 + i * 0.12), at = (q: number) => A * ease * Math.sin(p.phase * TAU + k * q);
    const nx = x - L * 0.9, nz = at(nx) , d = Math.hypot(nx - x, nz - z) || 1;
    const dx = (nx - x) / d, dz = (nz - z) / d;
    P[i * 3] = x; P[i * 3 + 1] = r.a[i * 3 + 1] + p.slopeX * x + p.slopeZ * z; P[i * 3 + 2] = z;
    setQ(MAX_BONES - 1, 0, 0, 0, 1);
    aim(r, i, MAX_BONES - 1, dx, p.slopeX * dx + p.slopeZ * dz, dz);
    x += dx * L; z += dz * L;
  }
  // head raised a little when watching
  if (p.alert > 0) { P[1] += p.alert * r.h * 1.2; aim(r, 0, 1, P[0] - P[3] === 0 ? -1 : (P[3] - P[0]), P[4] - P[1], P[5] - P[2]); }
}

function sitting(r: Rig, p: Pose) {
  const [pel, spi, che] = r.spine, breath = 0.015 * Math.sin(p.t * 1.9 + p.seed * 9);
  setQ(pel, 0, 0, 0, 1);
  P[pel * 3] = r.a[pel * 3]; P[pel * 3 + 1] = r.a[pel * 3 + 1]; P[pel * 3 + 2] = r.a[pel * 3 + 2];
  attach(r, spi); turn(spi, pel, 0, 0, breath);
  attach(r, che); turn(che, spi, 0, p.look * 0.12, breath);
  const [n1, n2] = r.neck, sw = Math.sin(p.t * 0.45 + p.seed * 30) * 0.35 * (1 - Math.abs(p.look));
  attach(r, n1); turn(n1, che, 0, (p.look + sw) * 0.3, 0);
  attach(r, n2); turn(n2, n1, 0, (p.look + sw) * 0.3, 0);
  attach(r, r.head); turn(r.head, n2, 0, (p.look + sw) * 0.4, 0.06 * Math.sin(p.t * 0.7 + p.seed * 11));
  for (let i = 0; i < r.n; i++) {
    if (i === pel || i === spi || i === che || i === n1 || i === n2 || i === r.head) continue;
    attach(r, i);
    const q = r.parent[i], hand = r.legs.some((l) => l.front && l.up === i);
    if (hand) { setQ(i, 0, 0, 0, 1); continue; }
    turn(i, q, 0, r.tail.includes(i) ? 0.05 * Math.sin(p.t * 0.8 + p.seed * 5) : 0, 0);
  }
}

/** Solves the pose and writes 3 x 4 matrices (12 numbers per bone, row by row) into out at the given offset. */
export function solve(r: Rig, p: Pose, out: Float32Array, offset: number) {
  switch (r.gait) {
    case 'sit': sitting(r, p); break;
    case 'croc': croc(r, p); break;
    case 'bird': bird(r, p); break;
    case 'flap': case 'soar': wings(r, p); break;
    case 'snake': snake(r, p); break;
    default: quad(r, p);
  }
  const c = Math.cos(p.yaw), s = Math.sin(p.yaw), k = p.size, a = r.a;
  for (let i = 0; i < r.n; i++) {
    const q = i * 4, x = Q[q], y = Q[q + 1], z = Q[q + 2], w = Q[q + 3];
    const r00 = 1 - 2 * (y * y + z * z), r01 = 2 * (x * y - z * w), r02 = 2 * (x * z + y * w);
    const r10 = 2 * (x * y + z * w), r11 = 1 - 2 * (x * x + z * z), r12 = 2 * (y * z - x * w);
    const r20 = 2 * (x * z - y * w), r21 = 2 * (y * z + x * w), r22 = 1 - 2 * (x * x + y * y);
    const ax = a[i * 3], ay = a[i * 3 + 1], az = a[i * 3 + 2];
    const tx = P[i * 3] - (r00 * ax + r01 * ay + r02 * az), ty = P[i * 3 + 1] - (r10 * ax + r11 * ay + r12 * az), tz = P[i * 3 + 2] - (r20 * ax + r21 * ay + r22 * az);
    const o = offset + i * 12;
    out[o] = k * (c * r00 - s * r20); out[o + 1] = k * (c * r01 - s * r21); out[o + 2] = k * (c * r02 - s * r22); out[o + 3] = p.x + k * (c * tx - s * tz);
    out[o + 4] = k * r10; out[o + 5] = k * r11; out[o + 6] = k * r12; out[o + 7] = p.y + k * ty;
    out[o + 8] = k * (s * r00 + c * r20); out[o + 9] = k * (s * r01 + c * r21); out[o + 10] = k * (s * r02 + c * r22); out[o + 11] = p.z + k * (s * tx + c * tz);
  }
}
