import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { MoveHorizontal } from 'lucide-react';
import { reducedMotion, useReveal } from '../kit';
import { FIRE07 as F, HUMIDITY07 } from '../evidence';

const IMG = `${import.meta.env.BASE_URL}earth/`;

const REST = 58;

/** Drag across: the same minute, as the eye sees it and in infrared. */
function Compare() {
  // The pictures carry painted detail; the satellite's own pixels are one click away.
  const [raw, setRaw] = useState(false);
  const pic = (n: string) => (raw ? { src: `${IMG}${n}-10m.webp` } : { src: `${IMG}${n}.webp`, srcSet: `${IMG}m/${n}.webp 1200w, ${IMG}${n}.webp 2400w`, sizes: '(max-width: 767px) 170vw, 1320px' });
  // Rests just left of the flames: smoke in the photo on one side, fire in infrared on the other.
  const [x, setX] = useState(REST);
  const box = useRef<HTMLDivElement>(null);
  // One slow sweep when it first comes into view shows that it moves. Touching it stops the sweep.
  const raf = useRef(0);
  useEffect(() => {
    if (reducedMotion()) return;
    setX(88);
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const t0 = performance.now() + 350;
      const step = (t: number) => {
        const k = Math.max(0, Math.min(1, (t - t0) / 1700)), q = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
        setX(88 + (REST - 88) * q);
        if (k < 1) raf.current = requestAnimationFrame(step);
      };
      raf.current = requestAnimationFrame(step);
    }, { threshold: 0.55 });
    io.observe(box.current!);
    return () => { io.disconnect(); cancelAnimationFrame(raf.current); };
  }, []);
  return (<>
    <div ref={box} className="compare" style={{ ['--x' as string]: `${x}%` } as CSSProperties}>
      <img {...pic('fire-photo')} alt={`Satellite photo of the hillside on ${F.dateLabel}: pale smoke rises from a small burnt patch right of the middle and drifts to the lower left for more than a kilometre`} loading="lazy" decoding="async" />
      <img className="over" {...pic('fire-ir')} alt="The same place in infrared: grey ground, a black burnt patch, and a bright orange line of flame along its upper edge" loading="lazy" decoding="async" />
      <input type="range" min={0} max={100} step={0.5} value={x} onPointerDown={() => cancelAnimationFrame(raf.current)} onChange={(e) => { cancelAnimationFrame(raf.current); setX(+e.target.value); }} aria-label="Compare the photo with infrared" aria-valuetext={`${Math.round(x)}% photo, ${100 - Math.round(x)}% infrared`} />
      <span className="tab is-left" style={{ opacity: x > 24 ? 1 : 0 }}><span className="max-md:hidden">What the eye sees</span><span className="md:hidden">Photo</span></span>
      <span className="tab is-right" style={{ opacity: x < 76 ? 1 : 0 }}><span className="max-md:hidden">What infrared sees</span><span className="md:hidden">Infrared</span></span>
      <div className="bar"><span className="knob"><MoveHorizontal size={20} aria-hidden /></span></div>
    </div>
    <div className="compare-foot">
      <p>{raw
        ? 'The satellite’s own pixels: 10 m wide in the photo, 20 m for the flames. Haze is cleared and the smoke is brightened.'
        : 'Colours, places and flames are measured. Single trees, roofs and wisps of smoke are finer than its 10 m pixels, so they are painted in.'}</p>
      <div className="twoway" role="radiogroup" aria-label="How the pictures are shown">
        {[['Sharp', false], ['Satellite pixels', true]].map(([t, v]) => <button key={String(t)} type="button" role="radio" aria-checked={raw === v} onClick={() => setRaw(v as boolean)}>{t}</button>)}
      </div>
    </div>
  </>);
}

/** The fire the flight ends on: what it was, how it is known, and what missed it. */
export function Found() {
  const root = useRef<HTMLElement>(null);
  useReveal(root);
  return (
    <section ref={root} id="found" data-tint="ember" data-hue="ember" className="day sheet pt-24 md:pt-36 pb-24 md:pb-32" data-tone="day" aria-labelledby="found-t">
      <div className="wrap">
        <div>
          <h2 id="found-t" data-reveal className="display h-section say"><span>A real fire.</span> NASA’s list missed it.</h2>
          <p data-reveal="0.08" className="lede mt-7 max-w-[34em]">
            A European satellite photographed this hillside at {F.timeLabel} on {F.dateLabel}, in the middle of the area PYRASENSE covers. NASA’s Aqua satellite passed over at {F.modis.passLabel}. It logged a fire {F.modis.nearestKm} km away, and nothing here.
          </p>
        </div>
        <div className="mt-14 md:mt-16"><Compare /></div>
        <dl className="facts mt-14 md:mt-20">
          <div><dt>{F.burntHa}<small>ha</small></dt><dd>or so already burnt when the photo was taken, with flames along one edge.</dd></div>
          <div><dt>{F.modis.nearestKm}<small>km</small></dt><dd>to the nearest fire on NASA’s MODIS list, out of {F.modis.detections.toLocaleString('en-IN')} detections across India that day.</dd></div>
          <div><dt>{HUMIDITY07[10]}<small>%</small></dt><dd>humidity at 10:30 that morning. At dawn it had been {HUMIDITY07[6]}%.</dd></div>
        </dl>
        <p className="fine mt-14 max-w-[62em]">
          In the flight above, the smoke, the flames and the trees are drawn where this satellite pass measured them. In infrared the 29 squares mark its hot pixels, 20 m each. Measured from the Sentinel-2 scene of {F.dateLabel}, 05:35 UTC: in the 2.2 µm band the flames read up to {F.b12Flame}, the ground around them about {F.b12Ground}. The list is MODIS Collection 6.03. The fire may have been out by the time NASA’s satellite came over, and the picture can’t say who lit it or why: hill grass is also burnt on purpose.
        </p>
      </div>
    </section>
  );
}
