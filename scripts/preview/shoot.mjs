// Photographs the seven command centre pages for the first page of the website (frontend/public/command).
//
//   1. start the website:  cd frontend && npm run dev
//   2. in another window:  node scripts/preview/shoot.mjs
//      (or only some:      node scripts/preview/shoot.mjs http://localhost:5173/ phone,simulation,scenario)
//
// Needs Node 22 or newer and Chrome. It opens its own invisible Chrome with an empty profile and closes it again. The
// simulation it runs for the picture is not saved to your database.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = process.argv[2] ?? 'http://localhost:5173/', PORT = 9377, OUT = join(dirname(fileURLToPath(import.meta.url)), '../../frontend/public/command');
const CHROME = process.env.CHROME ?? ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find(existsSync);
if (!CHROME) throw new Error('Chrome was not found. Set CHROME to its path.');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), 'pyrasense-shoot-'));
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--enable-gpu', '--ignore-gpu-blocklist', 'about:blank'], { stdio: 'ignore' });

let tab;
for (let i = 0; i < 40 && !tab; i++) { await wait(250); tab = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json()).then((l) => l.find((t) => t.type === 'page')).catch(() => null); }
if (!tab) { chrome.kill(); throw new Error('Chrome did not start.'); }
const ws = new WebSocket(tab.webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let n = 0; const open = new Map();
const send = (method, params = {}) => new Promise((r) => { open.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id) { open.get(d.id)?.(d.result ?? {}); open.delete(d.id); return; }
  if (d.method !== 'Fetch.requestPaused') return;
  const id = d.params.requestId; // a finished run gets a made-up answer instead of reaching the database
  if (d.params.request.method === 'POST') void send('Fetch.fulfillRequest', { requestId: id, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'application/json' }], body: btoa('{"run_id":"preview","config_id":"preview"}') });
  else void send('Fetch.continueRequest', { requestId: id });
};
await send('Page.enable'); await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/sim-*' }] });
const run = async (code) => (await send('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true })).result?.value;
const press = (label, tag = 'button') => run(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(tag)})].find(e=>(e.innerText||e.getAttribute('aria-label')||'').includes(${JSON.stringify(label)}));e?.click();return !!e})()`);
const go = async (mode, ms) => { await run(`location.hash='#/command/${mode}'`); await wait(ms); };
/** Moves a slider to a share of its length. */
const slide = (label, k) => run(`(()=>{const i=document.querySelector('input[type=range][aria-label=${JSON.stringify(label)}]');if(!i)return 0;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,Math.round(+i.min+(i.max-i.min)*${k}));i.dispatchEvent(new Event('input',{bubbles:true}));return 1})()`);
/** The map's own Fire button (the menu has a page of that name): flies to the fire. */
const toFire = () => run(`document.querySelectorAll('[role=toolbar] button')[2]?.click()`);
/** The 3D landscape is there, and has had a moment to load its trees. */
const settled = async (ms) => { for (let i = 0; i < 120 && await run(`!window.__pyra3d || !!document.querySelector('[aria-label="Loading 3D view"]')`); i++) await wait(250); await wait(ms); };

// on computers the pages open on the 3D landscape, on phones on the lighter 2D map
const only = (process.argv[3] ?? '').split(',').filter(Boolean), sizes = only.filter((x) => x === 'phone' || x === 'computer'), pages = only.filter((x) => !sizes.includes(x));
for (const [dir, w, h, scale, mobile, out] of [['', 1600, 880, 1.05, false, 1680], ['m', 390, 844, 1.4, true, 546]]) {
  if (sizes.length && !sizes.includes(mobile ? 'phone' : 'computer')) continue;
  const wanted = (name) => !pages.length || pages.includes(name);
  mkdirSync(join(OUT, dir), { recursive: true });
  const shot = async (name) => { const { data } = await send('Page.captureScreenshot', { format: 'webp', quality: 80 }); writeFileSync(join(OUT, dir, `${name}.webp`), Buffer.from(data, 'base64')); console.log(`${dir || 'desktop'} ${name}, ${out} pixels wide`); };
  const rest = mobile ? wait : settled, panel = (label) => (mobile ? press(label) : null);
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile });
  await send('Page.navigate', { url: `${SITE}?lang=en#/command/control` }); await wait(500);
  await run(`localStorage.setItem('ts-guide-seen','1');localStorage.setItem('pyrasense.view','${mobile ? '2d' : '3d'}')`);
  await send('Page.reload'); await wait(2500); await rest(mobile ? 5000 : 9000); if (wanted('control')) await shot('control');
  if (wanted('wildlife')) {
  await go('wildlife', 2500); await rest(5000); await shot('wildlife');
  }
  if (wanted('fire')) {
  await go('fire', 1500); await slide('Replay time', 58 / 71); await rest(4000); await shot('fire'); await press('Back to now');
  }
  if (wanted('resources')) {
  await go('resources', 1500); await rest(4000); await shot('resources');
  }
  if (wanted('scenario')) {
  await go('scenario', 1500); await panel('Scenario lab'); await wait(400); await press('Driest hour preset'); await wait(300); await press('Run simulation'); await wait(1500);
  if (mobile) await run(`document.querySelector('[aria-label="Hide panel"]')?.click()`);
  await press('Pause'); await slide('Simulation time', 1); await rest(3000); await toFire(); await wait(5500); await shot('scenario');
  }
  if (wanted('simulation')) {
  await go('simulation', 1500); await panel('Live simulation'); await wait(400); await run(`[...document.querySelectorAll('[role=radio]')].find((e)=>/Ridge fire/.test(e.textContent))?.click()`); await wait(300);
  await press('Run simulation'); await wait(1500); if (mobile) await run(`document.querySelector('[aria-label="Hide panel"]')?.click()`);
  await press('To the end'); await wait(3500); await slide('Simulation step', 0.55); await rest(2500); await toFire(); await wait(7000); await shot('simulation');
  }
  if (wanted('data')) {
  await go('data', 2500); await shot('data');
  }
}
ws.close(); chrome.kill(); await wait(800);
rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
process.exit(0);
