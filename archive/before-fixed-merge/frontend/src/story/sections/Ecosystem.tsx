import { useRef } from 'react';
import { Activity, BrainCircuit, Camera, FlaskConical, Layers, Mountain, Truck } from 'lucide-react';
import { Eyebrow, ScrollWords, useProgress, useReveal } from '../kit';

const NODES = [
  { id: 'wild', x: 110, y: 100, label: 'Wildlife intelligence', icon: Activity, color: '#e4a84a',
    title: 'Wildlife intelligence notices change.', body: 'It compares current movement with each group’s usual range and activity. When movement breaks the pattern, it raises an anomaly and asks nearby devices for a closer look.' },
  { id: 'env', x: 110, y: 290, label: 'Environmental monitoring', icon: Mountain, color: '#6a8a62',
    title: 'Environmental monitoring keeps the baseline.', body: 'Vegetation, moisture, terrain and hourly weather for every 100 m cell. This is the slow-moving context that every other signal is read against.' },
  { id: 'sens', x: 110, y: 480, label: 'Cameras', icon: Camera, color: '#62c6d3',
    title: 'Cameras look closer.', body: 'Camera traps and thermal cameras near an anomaly are asked to capture more often. What they send back becomes evidence for or against a fire.' },
  { id: 'geo', x: 330, y: 290, label: 'Geospatial analysis', icon: Layers, color: '#ece8df',
    title: 'Geospatial analysis puts it all on one grid.', body: 'Every signal is placed on the same 64 × 64 grid in the same coordinate system, so a camera frame, a slope and an animal track can be compared cell by cell.' },
  { id: 'pred', x: 535, y: 175, label: 'AI prediction', icon: BrainCircuit, color: '#e27840',
    title: 'Prediction scores ignition risk.', body: 'Each cell gets a risk class and, separately, a confidence. In this build that comes from a transparent rule-based index. A trained model is planned to replace it.' },
  { id: 'res', x: 640, y: 365, label: 'Resource optimisation', icon: Truck, color: '#ece8df',
    title: 'Resource optimisation matches units to need.', body: 'It assigns available units to the zones that need cover first, explains every choice, and shows plainly which zones are left uncovered.' },
  { id: 'sim', x: 460, y: 490, label: 'Fire simulation', icon: FlaskConical, color: '#e27840',
    title: 'Simulation tests the plan before the fire does.', body: 'Spread is modelled from an ignition point under the same weather and budget, so a baseline response and an optimised one can be compared fairly.' },
];
const EDGES: [string, string, string][] = [
  ['wild', 'sens', 'requests monitoring'], ['wild', 'geo', ''], ['env', 'geo', ''], ['sens', 'geo', 'evidence'],
  ['geo', 'pred', 'fused layers'], ['pred', 'res', 'risk + confidence'], ['pred', 'sim', ''], ['sim', 'res', 'tests plans'],
];

export function Ecosystem() {
  const root = useRef<HTMLElement>(null);
  const steps = useRef<HTMLDivElement>(null);
  useReveal(root);
  const step = useProgress(steps, NODES.length, () => {});
  const idx = (id: string) => NODES.findIndex((n) => n.id === id);
  const at = (id: string) => NODES[idx(id)];

  return (
    <section ref={root} id="system" className="relative py-24 md:py-36 border-t border-line" aria-labelledby="system-t">
      <div className="absolute inset-0 dotgrid opacity-60 pointer-events-none [mask-image:linear-gradient(transparent,black_20%,black_80%,transparent)]" />
      <div className="wrap relative">
        <div className="max-w-[1080px]">
          <Eyebrow n="02">The PYRASENSE ecosystem</Eyebrow>
          <ScrollWords as="h2" text="One forest. Multiple signals. One intelligence system." className="display h-section mt-6" />
          <p className="lede mt-7 max-w-[620px]" data-reveal>Seven modules, each with one job, passing structured results to the next. Scroll to watch the system assemble.</p>
        </div>

        <div className="grid lg:grid-cols-12 gap-x-14 mt-16 md:mt-24">
          <div className="lg:col-span-7 sticky top-14 lg:top-[14vh] z-20 lg:z-10 h-[44vh] lg:h-[72vh] bg-bg lg:bg-transparent">
            <svg viewBox="-10 20 770 590" className="w-full h-full" role="img" aria-label="Diagram of the seven PYRASENSE modules and how they pass data">
              <defs>
                <marker id="arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="#ece8df" /></marker>
              </defs>
              {EDGES.map(([a, b, l]) => {
                const A = at(a), B = at(b);
                const on = idx(a) <= step && idx(b) <= step;
                const hot = on && (idx(a) === step || idx(b) === step);
                const mx = (A.x + B.x) / 2 + (a === 'wild' && b === 'sens' ? -70 : 0), my = (A.y + B.y) / 2 - (a === 'sim' ? 30 : 0);
                const path = `M${A.x} ${A.y} Q ${mx} ${my} ${B.x} ${B.y}`;
                return (
                  <g key={a + b} style={{ transition: 'opacity .8s' }} opacity={on ? 1 : 0.12}>
                    <path d={path} fill="none" stroke={hot ? '#ece8df' : '#4a5149'} strokeWidth={hot ? 1.5 : 1} markerEnd={on ? 'url(#arr)' : undefined} />
                    {hot && <path d={path} fill="none" stroke={A.color} strokeWidth="2.5" strokeDasharray="3 18" strokeLinecap="round"><animate attributeName="stroke-dashoffset" from="42" to="0" dur="1.4s" repeatCount="indefinite" /></path>}
                    {l && on && <text x={a === 'wild' && b === 'sens' ? mx + 4 : mx} y={my - 8} textAnchor={a === 'wild' && b === 'sens' ? 'start' : 'middle'} className="hud" fill="#a4a297" fontSize="11">{l}</text>}
                  </g>
                );
              })}
              {NODES.map((n, i) => {
                const on = i <= step, cur = i === step;
                const Icon = n.icon;
                return (
                  <g key={n.id} transform={`translate(${n.x} ${n.y})`} style={{ transition: 'opacity .8s' }} opacity={on ? 1 : 0.22}>
                    {cur && <circle r="46" fill="none" stroke={n.color} strokeOpacity=".35"><animate attributeName="r" values="34;52" dur="2.4s" repeatCount="indefinite" /><animate attributeName="stroke-opacity" values=".5;0" dur="2.4s" repeatCount="indefinite" /></circle>}
                    <circle r="32" fill="#0d0f0d" stroke={on ? n.color : '#343a33'} strokeWidth={cur ? 1.8 : 1} />
                    <foreignObject x="-11" y="-11" width="22" height="22"><Icon size={22} color={on ? n.color : '#6f6f66'} strokeWidth={1.5} /></foreignObject>
                    <text y="54" textAnchor="middle" fontSize="13" fill={on ? '#ece8df' : '#6f6f66'} style={{ fontWeight: 520 }}>{n.label}</text>
                  </g>
                );
              })}
            </svg>
          </div>
          <div ref={steps} className="lg:col-span-5 relative z-10 lg:z-20">
            {NODES.map((n, i) => (
              <div key={n.id} className="step min-h-[56vh] lg:min-h-[64vh] flex items-center" data-active={i === step}>
                <div className="py-8">
                  <div className="flex items-center gap-3 mb-4"><span className="step-bar" /><span className="num" style={{ color: n.color }}>{String(i + 1).padStart(2, '0')} · {n.label.toUpperCase()}</span></div>
                  <h3 className="text-[26px] md:text-[32px] leading-[1.12] tracking-[-0.02em] font-[520]">{n.title}</h3>
                  <p className="text-[16px] md:text-[17px] leading-[1.6] text-mute mt-4 max-w-[460px]">{n.body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
