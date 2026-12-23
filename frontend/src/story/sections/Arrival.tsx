import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowDown, Pause, Play } from 'lucide-react';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';
import { reducedMotion } from '../kit';
import { glideTo } from '../scroll';
import { releaseEarth, takeEarth, type EarthStage, type FrameInfo, type Place } from '../earth';
import { BEATS } from '../earth/flight';
import { FIRE, LAT0, LON0, RELIEF, STUDY } from '../earth/geo';
import { cellIndex } from '../../config';
import { LANDCOVER_LABEL, RISK_COLOR, RISK_LABEL } from '../theme';
import { cellCenter } from '../../utils/geo';
import { storyData, type StoryData } from '../data';
import { FIRE07 } from '../evidence';

/** Real places only, at their real coordinates. */
const PLACES: Place[] = [
  { text: 'Nilgiri Hills', lat: LAT0, lon: LON0, near: 700, far: 14000, kind: 'pin' },
  { text: 'Mysuru', lat: 12.3, lon: 76.65, near: 70, far: 1500 },
  { text: 'Coimbatore', lat: 11.017, lon: 76.957, near: 70, far: 1500 },
  { text: 'Kozhikode', lat: 11.259, lon: 75.78, near: 70, far: 1500 },
  { text: 'Ooty', lat: 11.41, lon: 76.70, near: 26, far: 420 },
  { text: 'Gudalur', lat: 11.503, lon: 76.4925, near: 6, far: 60 },
  { text: 'Study area, 6.4 km across', lat: STUDY[0][1], lon: STUDY[0][0], near: 0, far: 0, kind: 'area', beat: [0.445, 0.6] },
  { text: 'Smoke trail, 2 km long', lat: 11.4949, lon: 76.4494, near: 0, far: 0, kind: 'note', beat: [0.865, 0.95], lift: 0.42 },
  { text: 'Flame front, 29 hot pixels', lat: FIRE.lat + 0.0006, lon: FIRE.lon + 0.0004, near: 0, far: 0, kind: 'note', beat: [0.975, 1.05], lift: 0.125 },
];
/** The simulated part, placed where the simulation has it. */
function simulated(d: StoryData): Place[] {
  const herd = d.lead.track.at(-1) ?? [d.lead.location.row, d.lead.location.col], [hx, hy] = cellCenter(herd[0], herd[1]);
  const near = (x: { row: number; col: number }) => Math.hypot(x.row - herd[0], x.col - herd[1]);
  // a camera far enough from the herd that the two labels keep apart
  const cam = d.devices.filter((x) => x.status === 'online' && near(x) > 14).sort((a, b) => near(a) - near(b))[0] ?? d.devices[0], [cx, cy] = cellCenter(cam.row, cam.col);
  return [
    { text: 'Deer leaving their usual ground', lat: hy, lon: hx, near: 0, far: 0, kind: 'note', beat: [0.645, 0.79] },
    { text: cam.kind === 'thermal_camera' ? 'Thermal camera' : 'Camera trap', lat: cy, lon: cx, near: 0, far: 0, kind: 'note', beat: [0.61, 0.79] },
  ];
}


const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Opacity and lift of the words of one beat at progress p. */
const beat = (p: number, [a, b]: readonly [number, number]) => {
  const i = smooth(a, a + 0.035, p), o = smooth(b - 0.03, b, p);
  return { a: Math.min(i, 1 - o), y: (1 - i) * 18 - o * 12 };
};
const nice = (v: number) => { const e = 10 ** Math.floor(Math.log10(v)); const m = v / e; return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * e; };
const coord = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(2)}° ${v >= 0 ? pos : neg}`;

/** What is known about one 100 m square. */
function Square({ d, at, lead }: { d: StoryData; at: { row: number; col: number }; lead: boolean }) {
  const i = cellIndex(at.row, at.col), t = d.terrain[i], r = d.risks[i];
  return (
    <div className="survey-square">
      <p>{lead ? 'One of the riskiest squares' : `Square ${at.row}, ${at.col}`}</p>
      <strong>{LANDCOVER_LABEL[t.land_cover]}</strong>
      <dl>
        <div><dt>Height</dt><dd>{Math.round(t.elevation_m).toLocaleString('en-IN')} m</dd></div>
        <div><dt>Slope</dt><dd>{Math.round(t.slope_deg)}°</dd></div>
        <div><dt>Fire risk</dt><dd>{RISK_LABEL[r.risk].replace(' risk', '')}</dd></div>
      </dl>
      <div className="survey-bar" aria-hidden><span style={{ width: `${Math.max(4, r.score * 100)}%`, background: r.risk === 'low' ? '#b9c3bd' : RISK_COLOR[r.risk] }} /></div>
    </div>
  );
}

/* The flight moves a dozen words and numbers on every frame. Most of them are as they were in the frame before; writing
   them again would still make the browser look at the whole page. */
const written = new WeakMap<Element, Record<string, string>>();
const changed = (el: Element, key: string, v: string) => {
  const w = written.get(el) ?? {};
  if (w[key] === v) return false;
  w[key] = v;
  written.set(el, w);
  return true;
};
const css = (el: HTMLElement, key: 'opacity' | 'transform' | 'pointerEvents' | 'visibility' | 'width', v: string) => { if (changed(el, key, v)) el.style[key] = v; };
const say = (el: HTMLElement | null, v: string) => { if (el && changed(el, 'text', v)) el.textContent = v; };

export function Arrival() {
  const root = useRef<HTMLElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const earth = useRef<EarthStage | null>(null);
  const words = useRef<Record<string, HTMLDivElement | null>>({});
  const alt = useRef<HTMLSpanElement>(null);
  const pos = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  const barText = useRef<HTMLSpanElement>(null);
  const count = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const d = useMemo(storyData, []);
  // The square being read: the riskiest one until someone points at another.
  const top = useMemo(() => ({ row: d.top.row, col: d.top.col }), [d]);
  // Six of the highest scores, kept apart so that they are not all on one slope.
  const tour = useMemo(() => {
    const best = [...d.risks].sort((a, b) => b.score - a.score), out = [best[0]];
    for (const c of best) { if (out.length > 5) break; if (out.every((t) => Math.hypot(t.row - c.row, t.col - c.col) > 9)) out.push(c); }
    return out;
  }, [d]);
  const [square, setSquare] = useState(top);
  const [touring, setTouring] = useState(true);
  const [paused, setPaused] = useState(false);
  const [ready, setReady] = useState(false);
  const [flat, setFlat] = useState(false);
  const [calm] = useState(reducedMotion);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const seen = useRef(0);
  const again = useRef(() => {});

  // Words, readout and scale follow the picture, not the scroll bar, so they never run ahead of it.
  const follow = (f: FrameInfo) => {
    const set = (k: string, a: number, y: number) => {
      const el = words.current[k];
      if (!el) return;
      css(el, 'opacity', a.toFixed(3));
      css(el, 'transform', `translate3d(0, ${y.toFixed(1)}px, 0)`);
      css(el, 'pointerEvents', a > 0.6 ? 'auto' : 'none');
    };
    const t = smooth(0.03, 0.11, f.p);
    set('title', 1 - t, -t * 40);
    for (const k of ['india', 'hills', 'survey', 'smoke', 'heat'] as const) { const b = beat(f.p, BEATS[k]); set(k, b.a, b.y); }
    const s = beat(f.p, BEATS.survey);
    if (panel.current) {
      css(panel.current, 'opacity', s.a.toFixed(3));
      css(panel.current, 'transform', `translate3d(0, ${s.y.toFixed(1)}px, 0)`);
      css(panel.current, 'visibility', s.a > 0.01 ? 'visible' : 'hidden');
    }
    if (s.a > 0) say(count.current, Math.min(4096, Math.round(Math.min(1, f.scan) * 64) * 64).toLocaleString('en-IN'));
    if (foot.current) { const near = String(f.p > 0.82); if (foot.current.dataset.near !== near) foot.current.dataset.near = near; }
    say(alt.current, f.altKm >= 100 ? `${Math.round(f.altKm).toLocaleString('en-IN')} km` : `${f.altKm.toFixed(1)} km`);
    say(pos.current, `${coord(f.lat, 'N', 'S')}  ${coord(f.lon, 'E', 'W')}`);
    const m = nice(f.mPerPx * 130);
    if (bar.current) css(bar.current, 'width', `${(m / f.mPerPx).toFixed(1)}px`);
    say(barText.current, m >= 1000 ? `${(m / 1000).toLocaleString('en-IN')} km` : `${m} m`);
    if (host.current) {
      const grab = String(f.p < 0.06);
      if (host.current.dataset.grab !== grab) host.current.dataset.grab = grab;
      const read = s.a > 0.5;
      if (host.current.dataset.read !== String(read)) { host.current.dataset.read = String(read); earth.current?.mark(read ? at.current : null); }
      // the ground slides under a resting pointer while the camera moves: keep naming what is under it
      if (read && rest.current && Math.abs(f.p - seen.current) > 1e-5) again.current();
      seen.current = f.p;
    }
  };

  useEffect(() => {
    const e = takeEarth();
    if (!e) { setFlat(true); return; }
    earth.current = e;
    e.setPlaces([...PLACES, ...simulated(d)]);
    e.setSurvey(d);
    e.onFrame = follow;
    e.settle(host.current!);
    let off = false;
    e.load().then(() => { if (!off) setReady(true); }, (err) => { console.warn('[earth] pictures did not load', err); if (!off) setFlat(true); });
    return () => { off = true; e.onFrame = null; earth.current = null; releaseEarth(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useGSAP(() => {
    if (calm) return;
    const st = ScrollTrigger.create({
      trigger: root.current, start: 'top top', end: () => `+=${root.current!.offsetHeight - window.innerHeight * 2}`,
      onUpdate: (s) => earth.current?.setProgress(s.progress),
      onRefresh: (s) => earth.current?.setProgress(s.progress, true),
    });
    return () => st.kill();
  }, { dependencies: [calm] });

  const fly = () => {
    if (calm || flat) { document.getElementById('found')?.scrollIntoView(); return; }
    glideTo(root.current!.offsetTop + root.current!.offsetHeight - window.innerHeight * 2, 16);
  };

  const down = (e: ReactPointerEvent) => {
    if (e.button === 0) look(e);
    if (host.current?.dataset.grab !== 'true' || e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY };
    host.current.setPointerCapture(e.pointerId);
    earth.current?.hold(true);
  };
  // Point at the square (or tap it) to read it. One look per frame is enough.
  const at = useRef(top);
  const looking = useRef(0);
  const rest = useRef<{ x: number; y: number } | null>(null);
  const back = useRef(0);
  const read = () => {
    const c = rest.current && earth.current?.squareAt(rest.current.x, rest.current.y);
    if (!c) return;
    clearTimeout(back.current);
    setTouring(false);
    if (c.row === at.current.row && c.col === at.current.col) return;
    at.current = c;
    setSquare(c);
    earth.current?.mark(c);
  };
  const look = (e: ReactPointerEvent) => {
    if (!host.current) return;
    const r = host.current.getBoundingClientRect();
    rest.current = { x: e.clientX - r.left, y: e.clientY - r.top };
    if (host.current.dataset.read !== 'true') return;
    if (e.pointerType !== 'mouse') { read(); leave(9000); return; } // a tap reads one square and stays on it for a while
    if (!looking.current) looking.current = requestAnimationFrame(() => { looking.current = 0; read(); });
  };
  // Nobody pointing any more: after a moment the tour goes on.
  const leave = (wait = 2500) => { rest.current = null; clearTimeout(back.current); back.current = window.setTimeout(() => setTouring(true), wait); };
  useEffect(() => () => { clearTimeout(back.current); cancelAnimationFrame(looking.current); }, []);
  const move = (e: ReactPointerEvent) => {
    if (!drag.current) { if (e.pointerType === 'mouse') look(e); return; }
    earth.current?.turn(-(e.clientX - drag.current.x) * 0.075, e.pointerType === 'mouse' ? (e.clientY - drag.current.y) * 0.075 : 0);
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const up = () => { drag.current = null; earth.current?.hold(false); };
  again.current = read;

  // Left alone, it steps through the squares with the highest risk, one every few seconds.
  useEffect(() => {
    if (calm || flat || paused || !touring) return;
    let i = 0;
    const id = setInterval(() => {
      if (host.current?.dataset.read !== 'true' || document.hidden) return;
      const c = tour[++i % tour.length];
      at.current = { row: c.row, col: c.col };
      setSquare(at.current);
      earth.current?.mark(at.current);
    }, 3200);
    return () => clearInterval(id);
  }, [calm, flat, paused, touring, tour]);

  const hold = () => { const v = !paused; setPaused(v); earth.current?.pause(v); };
  const ref = (k: string) => (el: HTMLDivElement | null) => { words.current[k] = el; };

  return (
    <section ref={root} id="top" className="arrival" data-tone="space" data-calm={calm || flat} aria-labelledby="hero-t">
      <div className="arrival-pin">
        <div
          ref={host} className="arrival-earth" data-ready={ready} data-grab="true" role="img"
          aria-label="Earth from space on 7 March 2021, with that day's clouds. As the page scrolls, the camera flies down to the Nilgiri Hills in South India and stops above a hillside where smoke is rising."
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={(e) => { if (e.pointerType === 'mouse') leave(); }}
        />
        {flat && <img className="arrival-still" src={`${import.meta.env.BASE_URL}earth/still-orbit.webp`} alt="" />}

        <div ref={ref('title')} className="arrival-title">
          <h1 id="hero-t">See the signals <br />before the flames.</h1>
          <p>PYRASENSE watches one stretch of the Nilgiri hills for dry air, wind and animals on the move, and shows the duty operator where to look first.</p>
          <div className="arrival-actions">
            <a href="#/command/control" className="pill pill-solid">Open the command centre</a>
            <button type="button" className="pill pill-glass" onClick={fly}>Fly to the Nilgiris <ArrowDown size={17} aria-hidden /></button>
          </div>
        </div>

        {/* with reduced motion, or without 3D, there is no flight: its frames follow as still pictures below */}
        {!(calm || flat) && <>
        <div ref={ref('india')} className="arrival-words at-foot"><p><span>7 March 2021.</span> A clear morning over South India.</p></div>
        <div ref={ref('hills')} className="arrival-words at-sky"><p><span>The Nilgiri Hills.</span> PYRASENSE watches one square of them.</p></div>
        <div ref={ref('survey')} className="arrival-words at-foot"><p><span>4,096 squares,</span> read one by one.</p></div>
        <div ref={panel} className="survey" style={{ opacity: 0, visibility: 'hidden' }}>
          <Square d={d} at={square} lead={tour.some((t) => t.row === square.row && t.col === square.col)} />
          <ul className="survey-key">
            <li><i style={{ background: '#5eead4' }} />Camera, simulated</li>
            <li><i style={{ background: '#ffd98a' }} />Herd on the move, simulated</li>
            <li><i style={{ background: '#ffb020' }} />Higher fire risk, modelled</li>
            <li><i className="is-wind" />Wind {FIRE07.windMs} m/s from the {FIRE07.windFrom}</li>
          </ul>
          <div className="survey-foot">
            <span><span ref={count} className="tnum">0</span> of 4,096 read</span>
            <button type="button" onClick={hold}>{paused ? <Play size={13} aria-hidden /> : <Pause size={13} aria-hidden />}{paused ? 'Play' : 'Pause'}</button>
          </div>
        </div>
        <div ref={ref('smoke')} className="arrival-words at-foot"><p><span>Look closer.</span> That is smoke.</p></div>
        <div ref={ref('heat')} className="arrival-words at-foot"><p><span>In infrared,</span> the flames show.</p></div>
        </>}

        <div ref={foot} className="arrival-bar">
          <span className="truth-line"><b>Real landscape,</b> simulated events</span>
          <span className="arrival-credit">Imagery: NASA, Copernicus Sentinel-2, 7 March 2021, haze cleared. Hills ×{RELIEF}. Drawn: low sun, mist, cloud shadows, stars.</span>
          <span className="arrival-credit is-near">Copernicus Sentinel-2, 7 March 2021. Drawn where it measured them: smoke, flames, trees. Smoke sped up 12 times.</span>
          {!(calm || flat) && <button type="button" className="arrival-pause" onClick={hold}>{paused ? <Play size={13} aria-hidden /> : <Pause size={13} aria-hidden />}{paused ? 'Play' : 'Pause'}</button>}
          <span className="arrival-readout" hidden={flat}>
            <span className="arrival-scale" aria-hidden><span ref={barText}>1,000 km</span><i ref={bar} /></span>
            <span>Camera <span ref={alt} className="tnum">6,900 km</span></span>
            <span ref={pos} className="tnum arrival-pos">11.50° N  76.46° E</span>
          </span>
        </div>
      </div>
      {(calm || flat) && <>
        <figure className="arrival-figure">
          <img src={`${import.meta.env.BASE_URL}earth/still-hills.webp`} alt="The Nilgiri hills from the north-west on a hazy morning, with the study area outlined on the ground: a square 6.4 km across beside the town of Gudalur" loading="lazy" decoding="async" />
          <figcaption className="arrival-words at-sky"><p><span>The Nilgiri Hills.</span> PYRASENSE watches one square of them.</p></figcaption>
        </figure>
        <figure className="arrival-figure">
          <img src={`${import.meta.env.BASE_URL}earth/still-survey.webp`} alt="The study area from closer by. Simulated cameras stand on it as beams of light, a trail shows deer leaving their usual ground, and squares with a higher modelled fire risk are orange." loading="lazy" decoding="async" />
          <figcaption className="arrival-words at-foot"><p><span>4,096 squares,</span> read one by one.</p></figcaption>
        </figure>
        <figure className="arrival-figure">
          <img src={`${import.meta.env.BASE_URL}earth/still-smoke.webp`} alt="Closer still: smoke rises from a small burnt patch on a forested hillside and drifts away to the south-west for two kilometres. Smoke and trees are drawn where the satellite measured them." loading="lazy" decoding="async" />
          <figcaption className="arrival-words at-foot"><p><span>Look closer.</span> That is smoke.</p></figcaption>
        </figure>
        <figure className="arrival-figure">
          <img src={`${import.meta.env.BASE_URL}earth/still-heat.webp`} alt="The same hillside in infrared: the smoke is gone, the forest is blue-grey, and a line of flames burns along the edge of the patch, drawn on the 29 pixels the satellite measured as hot." loading="lazy" decoding="async" />
          <figcaption className="arrival-words at-foot"><p><span>In infrared,</span> the flames show.</p></figcaption>
        </figure>
      </>}
    </section>
  );
}
