// Heavy things below the fold (maps, 3D) are built ahead of time, in small steps, while the page stands still. Building
// them while it moves is what makes scrolling stutter. Only when one is about to be seen and is still missing do its steps
// go on during the scroll, one to a frame.

/**
 * Work that can be done in steps: every `yield` is a place where the page may breathe.
 * `yield 'wait'`: nothing to do yet (a file, a shader), somebody else may go first. `yield 'calm'`: what is needed to be
 * seen is there; the rest are finishing touches that wait until nobody scrolls.
 */
export type Steps = Generator<void | 'wait' | 'calm', void>;
export type Build = () => void | Steps;
/** soon: about to be seen, so it goes on while somebody scrolls. now: its empty place can be seen, so it hurries. */
interface Job { start: Build; steps: Steps | null; done: boolean; soon: boolean; now?: boolean }

let scrolledAt = -1e9;
if (typeof window !== 'undefined') window.addEventListener('scroll', () => { scrolledAt = performance.now(); }, { passive: true, capture: true });
/** Nobody has scrolled for a moment. */
export const atRest = () => performance.now() - scrolledAt > 200;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** After the next picture has been drawn. */
const afterFrame = () => new Promise<void>((r) => { requestAnimationFrame(() => setTimeout(r, 0)); });
/** When the browser has nothing to do. Gives the milliseconds that are free (a few, where the browser cannot tell). */
const whenIdle = () => new Promise<number>((r) => {
  if ('requestIdleCallback' in window) window.requestIdleCallback((d) => r(Math.max(4, d.timeRemaining() - 4)), { timeout: 120 });
  else setTimeout(() => r(4), 40);
});

/** Wait for a moment without scrolling, but no longer than `most` milliseconds. */
export async function calmMoment(most: number) {
  const until = performance.now() + most;
  while (!atRest() && performance.now() < until) await sleep(80);
  await whenIdle();
}

const queue: Job[] = [];
let running = false;
const urgent = () => queue.find((j) => j.soon && j.now) ?? queue.find((j) => j.soon);

async function work() {
  if (running) return;
  running = true;
  while (queue.length) {
    let free = 3;
    if (urgent()) await afterFrame();
    else if (!atRest()) { await sleep(100); continue; }
    else { free = await whenIdle(); if (!atRest() && !urgent()) continue; }
    const job = urgent() ?? queue[0];
    if (!job) break;
    if (job.soon && job.now) free = 12;
    // several short steps may share a turn
    for (const until = performance.now() + free; !job.done && performance.now() < until;) {
      try {
        if (!job.steps) { job.steps = job.start() ?? null; job.done = !job.steps; continue; }
        const { done, value } = job.steps.next();
        if (done) job.done = true;
        else if (value === 'calm') job.soon = false;
        else if (value === 'wait') { queue.splice(queue.indexOf(job), 1); queue.push(job); }
        if (value) break;
      } catch (e) { job.done = true; console.error('[story] something below the fold could not be built', e); } // the others go on
    }
    if (job.done) { const i = queue.indexOf(job); if (i >= 0) queue.splice(i, 1); }
  }
  running = false;
}

/** Do this at the next quiet moment. Returns a function that calls it off. */
export function later(build: Build): () => void {
  const job: Job = { start: build, steps: null, done: false, soon: false };
  queue.push(job);
  void work();
  return () => { job.done = true; };
}

/** Do the steps one after the other, a few milliseconds of them to a frame, whether somebody scrolls or not. */
export async function byFrames(steps: Steps, stop: () => boolean = () => false) {
  for (;;) {
    await afterFrame();
    if (stop()) return;
    for (const until = performance.now() + 3; performance.now() < until;) {
      const { done, value } = steps.next();
      if (done) return;
      if (value) break;
    }
  }
}

/** Do all of it now. */
export function atOnce<T>(steps: Generator<unknown, T>): T {
  let r = steps.next();
  while (!r.done) r = steps.next();
  return r.value;
}

/** Call `build` once: at the latest when `el` comes within two screens, sooner if the page stands still. */
export function whenNeeded(el: Element, build: Build): () => void {
  const job: Job = { start: build, steps: null, done: false, soon: false };
  const io = new IntersectionObserver((es) => {
    if (!es.some((e) => e.isIntersecting)) return;
    io.disconnect();
    job.soon = true;
    if (!job.done && !queue.includes(job)) queue.push(job);
    void work();
  }, { rootMargin: '200% 0px' });
  io.observe(el);
  const seen = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { seen.disconnect(); job.now = true; } });
  seen.observe(el);
  // phones have less memory: there, only build what is close
  let timer = 0;
  if (Math.min(window.innerWidth, window.innerHeight) >= 700) timer = window.setTimeout(() => { if (!job.done && !queue.includes(job)) queue.push(job); void work(); }, 1500);
  return () => { job.done = true; io.disconnect(); seen.disconnect(); clearTimeout(timer); };
}
