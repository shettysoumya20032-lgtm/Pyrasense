// Node test: the district-wide wildlife simulation on the real map of the Nilgiris, without a browser.
// From frontend/:  npm run wildlife:test
//
// Checks the species list (names, 3D models), the homes (district, height, habitat), a full day of movement (no jumps, no
// swimming, no cliffs), habits (day and night animals, water), repeatability, and how groups react to a test fire.
import { decodeHeights, fromLatLon, Kind, Region, toLatLon, type MapFile } from './region';
import { SPECIES } from './species';
import { busy, DAY, fright, front, newBody, Wildlife } from './wildlife';

declare const process: { env: Record<string, string | undefined>; exitCode?: number };
const nodeImport = (m: string) => import(/* @vite-ignore */ m);

let failed = 0, n = 0;
const check = (name: string, ok: boolean, note = '') => { n++; if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`); };
const hash = (w: Wildlife, t: number) => { const b = newBody(); let h = 0; for (const g of w.groups) for (let i = 0; i < g.animals.length; i += 3) { w.body(g, i, t, b); h = (Math.imul(h, 31) + Math.round(b.x * 100) + Math.round(b.z * 100) * 7 + Math.round(b.speed * 100)) | 0; } return h; };

async function main() {
  const { existsSync, readFileSync } = await nodeImport('node:fs'), { gunzipSync } = await nodeImport('node:zlib');
  const dir = process.env.NILGIRIS_DATA ?? 'public/nilgiris/';
  const raw = (f: string) => { const b = readFileSync(`${dir}region/${f}`) as Uint8Array; return new Uint8Array(b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b); };
  const region = new Region(decodeHeights(raw('height.bin')), raw('kinds.bin'), raw('water.bin'), JSON.parse(readFileSync(`${dir}region/map.json`, 'utf8')) as MapFile);
  // ---- the map
  const ooty = fromLatLon(11.4102, 76.695), back = toLatLon(ooty.x, ooty.z);
  check('coordinates convert both ways', Math.abs(back.lat - 11.4102) < 1e-7 && Math.abs(back.lon - 76.695) < 1e-7);
  const top = region.map.places.find((p) => p.name === 'Doddabetta')!;
  let summit = 0; for (let v = -300; v <= 300; v += 15) for (let u = -300; u <= 300; u += 15) summit = Math.max(summit, region.base(top.x + u, top.z + v).y);
  check('Doddabetta is the right height', Math.abs(summit - 2637) < 25, `${summit.toFixed(0)} m, official 2,637 m`);

  // ---- the roster
  check('fifty species, ids unique', SPECIES.length === 50 && new Set(SPECIES.map((s) => s.id)).size === 50);
  check('every species has English, Tamil and scientific names', SPECIES.every((s) => s.en && /[\u0B80-\u0BFF]/.test(s.ta) && /^[A-Z][a-z]+ [a-z]+/.test(s.sci)));
  const files = SPECIES.flatMap((s) => s.looks.flatMap((l) => [l.id, ...(l.sit ? [l.sit] : [])]));
  check('every animal has its 3D model', files.every((f) => ['.bin', '.webp', '_n.webp'].every((e) => existsSync(`${dir}animals/${f}${e}`))), `${files.length} models`);

  // ---- homes
  const t0 = performance.now(), w = new Wildlife(region, 2026), made = performance.now() - t0;
  const want = SPECIES.reduce((a, s) => a + s.herds + (s.lone ?? 0), 0);
  check('every group found a home', w.groups.length === want, `${w.groups.length} of ${want} groups, ${w.count} animals, ${made.toFixed(0)} ms`);
  check('all homes lie in the district', w.groups.every((g) => region.inDistrict(g.x, g.z)));
  check('homes are at heights the species uses', w.groups.every((g) => { const y = region.base(g.x, g.z).y; return y >= g.sp.alt[0] && y <= g.sp.alt[1]; }));
  const of = (id: string) => w.groups.filter((g) => g.sp.id === id);
  check('Nilgiri tahr live on the high grassland only', of('tahr').every((g) => region.base(g.x, g.z).y > 1850));
  check('spotted deer do not live on the plateau', of('chital').every((g) => region.base(g.x, g.z).y < 1200));
  check('groups are spread out', (() => { const e = of('leopard'), xs = e.map((g) => g.x), zs = e.map((g) => g.z); return Math.max(...xs) - Math.min(...xs) > 40000 && Math.max(...zs) - Math.min(...zs) > 20000; })());

  // ---- plans
  const p0 = performance.now();
  while (!w.prepare(9 * 3600, 1e9)) { /* all at once */ }
  check('all plans of a day are ready quickly', performance.now() - p0 < 6000, `${(performance.now() - p0).toFixed(0)} ms for ${w.groups.length} groups`);
  const again = new Wildlife(region, 2026), other = new Wildlife(region, 7);
  check('same seed and time: same animals', hash(w, 34567.8) === hash(again, 34567.8));
  check('another seed: other animals', hash(w, 34567.8) !== hash(other, 34567.8));
  const h1 = hash(w, 50000); hash(w, 3 * DAY + 100); hash(w, 20000);
  check('the clock can jump back and forth', hash(w, 50000) === h1);

  // ---- movement: a full day for a sample of groups, no jumps, no swimming, no climbing walls
  const b = newBody(), a = newBody();
  let jumps = 0, wet = 0, steep = 0, seen = 0, worst = 0, off = 0, high = 0;
  const sample = w.groups.filter((_, i) => i % 6 === 0);
  for (const g of sample) {
    const i = g.animals.length > 1 ? 1 + (g.id % (g.animals.length - 1)) : 0, lim = Math.max(g.sp.walk * 1.75, 2.6) + (g.sp.air ? g.sp.run : 0);
    // all through the day in steps of half a minute, looking half a second ahead each time
    for (let t = 200; t < DAY + 5000; t += 30.37) {
      w.body(g, i, t, a); const ax = a.x, az = a.z; w.body(g, i, t + 0.5, b);
      const v = Math.hypot(b.x - ax, b.z - az) / 0.5;
      seen++; if (v > lim) jumps++; if (!g.sp.air) worst = Math.max(worst, v);
      if (g.sp.air) continue;
      if (region.shoreAt(b.x, b.z) > 0) wet++;
      const s = region.base(b.x, b.z); if (Math.hypot(s.dx, s.dz) > 1.2) steep++;
      if (s.y < g.sp.alt[0] - 60 || s.y > g.sp.alt[1] + 60) high++;
      if (!(g.sp.likes[region.kind(b.x, b.z)] ?? 0)) off++;
    }
  }
  check('no animal ever jumps', jumps === 0, `${jumps} of ${seen} steps, fastest on foot ${worst.toFixed(1)} m/s`);
  check('nobody walks on water', wet / seen < 0.001, `${wet} of ${seen}`);
  check('nobody walks up cliffs', steep / seen < 0.002, `${steep} of ${seen}`);
  check('they stay at their heights', high / seen < 0.01, `${high} of ${seen}`);
  check('they are mostly on ground they like', off / seen < 0.15, `${((off / seen) * 100).toFixed(1)}% elsewhere, on the way`);
  // the change of day is the hard place: look at it for every group
  let seam = 0;
  for (const g of w.groups) { const t = DAY + g.shift, i = g.animals.length - 1; for (const e of [-0.25, 0, g.animals[i].lag > 60 ? 60 : g.animals[i].lag]) { w.body(g, i, t + e - 0.05, a); const ax = a.x, az = a.z; w.body(g, i, t + e + 0.05, b); if (!g.sp.air && Math.hypot(b.x - ax, b.z - az) > 0.6) seam++; } }
  check('one day joins the next without a jump', seam === 0, `${seam}`);
  let close = 0, pairs = 0;
  for (const g of w.groups) { if (g.sp.air || g.animals.length < 2) continue; w.body(g, 0, 41000, a); const ax = a.x, az = a.z; w.body(g, 1, 41000, b); pairs++; if (Math.hypot(b.x - ax, b.z - az) < g.sp.spread * 0.12) close++; }
  check('animals do not stand inside each other', close / pairs < 0.03, `${close} of ${pairs} pairs`);

  // ---- habits
  const moving = (id: string, h0: number, h1b: number) => { let m = 0, k = 0; const c = { x: 0, z: 0, doing: 'resting' as const, speed: 0 }; for (const g of of(id)) for (let t = h0 * 3600; t < h1b * 3600; t += 300) { w.centre(g, DAY + t, c); k++; if ((c.doing as string) !== 'resting' && (c.doing as string) !== 'roosting') m++; } return m / k; };
  check('sloth bears are out at night and sleep by day', moving('sloth', 20, 24) > 0.6 && moving('sloth', 9, 16) < 0.25, `${moving('sloth', 20, 24).toFixed(2)} / ${moving('sloth', 9, 16).toFixed(2)}`);
  check('wild dogs are out by day and sleep at night', moving('dhole', 7, 11) > 0.6 && moving('dhole', 21, 24) < 0.25, `${moving('dhole', 7, 11).toFixed(2)} / ${moving('dhole', 21, 24).toFixed(2)}`);
  check('activity stays between 0 and 1', (['day', 'night', 'dusk', 'any'] as const).every((k) => { for (let h = 0; h < 24; h += 0.1) { const v = busy(k, h); if (v < 0 || v > 1) return false; } return true; }));
  check('vultures fly only when the air is warm', of('vulture_rumped').every((g) => w.body(g, 0, DAY + 6 * 3600, b).hidden && !w.body(g, 0, DAY + 12 * 3600, b).hidden));
  check('crocodiles stay at the water', of('crocodile').every((g) => { for (let h = 0; h < 24; h += 1) { w.body(g, 0, DAY + h * 3600, b); if (region.shoreAt(b.x, b.z) < -14) return false; } return true; }));
  check('groups drink', w.groups.some((g) => { const c = { x: 0, z: 0, doing: 'resting' as string, speed: 0 }; for (let t = 9 * 3600; t < 19 * 3600; t += 400) { w.centre(g, t, c as never); if (c.doing === 'drinking') return true; } return false; }));

  // ---- a test fire
  const g0 = of('chital')[3], tf = DAY + 10.5 * 3600, c = { x: 0, z: 0, doing: 'resting' as string, speed: 0 };
  w.centre(g0, tf, c as never);
  const before = hash(w, tf - 60), fire = w.ignite(c.x + 420, c.z, tf);
  check('a fire changes nothing that happened before it', hash(w, tf - 60) === before);
  let inFront = 0, inside = 0, fled = 0; const near = w.groups.filter((g) => { w.centre(g, tf, c as never); return Math.hypot(c.x - fire.x, c.z - fire.z) < fright(fire, tf + 200); });
  for (const g of w.groups) { w.centre(g, tf + 2700, c as never); const d = Math.hypot(c.x - fire.x, c.z - fire.z); if (d < front(fire, tf + 2700)) inFront++; if (d < fright(fire, tf + 2700) * 0.9) inside++; if (near.includes(g) && w.displaced(g, tf + 700)) fled++; }
  check('groups near the fire notice it', near.length > 0 && fled >= near.length * 0.8, `${fled} of ${near.length}`);
  check('three quarters of an hour later nobody is left beside it', inFront === 0 && inside <= Math.max(1, near.length * 0.2), `${inFront} in the flames, ${inside} close`);
  let leap = 0; for (const g of near) for (let t = tf - 20; t < tf + 900; t += 0.5) { const i = g.animals.length - 1; w.body(g, i, t, a); const ax = a.x, az = a.z; w.body(g, i, t + 0.1, b); if (Math.hypot(b.x - ax, b.z - az) > (g.sp.air ? 6 : 1.4)) leap++; }
  check('they run, they do not jump', leap === 0, `${leap}`);
  // the fire burns through the night: nobody sleeps beside it, and one day still joins the next
  let slept = 0, torn = 0;
  for (const g of near) {
    const e = Math.floor((tf - g.shift) / DAY) * DAY + g.shift + DAY, i = g.animals.length - 1, lag = Math.min(60, g.animals[i].lag);
    w.centre(g, e, c as never); if (Math.hypot(c.x - fire.x, c.z - fire.z) < front(fire, e) + 300) slept++;
    for (const at of [e, e + lag, e + DAY, e + DAY + lag]) { w.body(g, i, at - 0.05, a); const ax = a.x, az = a.z; w.body(g, i, at + 0.05, b); if (!g.sp.air && Math.hypot(b.x - ax, b.z - az) > 0.6) torn++; }
  }
  check('nobody sleeps beside a fire', slept === 0, `${slept} of ${near.length}`);
  check('days join without a jump while it burns', torn === 0, `${torn}`);
  const during = hash(w, tf + 7100), out2 = tf + 7200;
  w.quench(fire, out2);
  check('putting it out changes nothing that happened before', hash(w, tf + 7100) === during);
  w.clearFires();
  check('without the fire everything is as before', hash(w, tf + 4000) === hash(again, tf + 4000));
  check('animals never stand in town centres', (() => { let k = 0; for (const g of w.groups) { if (g.sp.air || g.sp.id === 'bonnet') continue; w.centre(g, 2 * DAY + 43000, c as never); if (region.kind(c.x, c.z) === Kind.Town) k++; } return k < w.groups.length * 0.02; })());

  console.log(`${failed ? 'FAILED' : 'OK'}: ${n - failed} of ${n} checks passed`);
  if (failed) process.exitCode = 1;
}
void main();
