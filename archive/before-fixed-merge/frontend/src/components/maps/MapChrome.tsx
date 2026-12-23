import { useMemo, useState } from 'react';
import { GRID } from '../../config';
import { Layers, Minus, Plus, Rotate3d, Search, Scan, X, Wind, ChevronDown, ChevronUp } from 'lucide-react';
import { useStore, type BaseLayer, type Overlay } from '../../state/store';
import { BOUNDS, cellIndex, compass } from '../../utils/geo';
import { C, ELEVATION_STOPS, elevationRange, LANDCOVER_COLOR, LANDCOVER_LABEL, RISK_COLOR, RISK_LABEL, DEVICE_STATUS, UNIT_STATUS } from '../../theme';
import { Switch, ConfidenceChip, RiskChip, ProvenanceBadge } from '../ui';
import type { LandCover, RiskClass } from '../../types';
import { useSim } from '../../sim/SimProvider';
import { SimLegend } from '../../modes/Simulation';
import { sourceInfo } from '../../services/source';

/** Base layers. Source lines name the real datasets when the database provides them. */
function baseLayers(): { id: BaseLayer; label: string; source: string }[] {
  const s = sourceInfo();
  const real = s.kind === 'database' && s.terrainReal;
  const dem = real ? (s.elevationSource ?? 'DEM') : 'Synthetic DEM';
  return [
    { id: 'risk', label: 'Ignition risk', source: real ? 'Rules model · real terrain and weather' : 'Rules model · simulated inputs' },
    { id: 'landcover', label: 'Vegetation / land cover', source: real && s.landCoverSource ? `${s.landCoverSource}, shares per 100 m cell` : 'Class shares per 100 m cell' },
    { id: 'elevation', label: 'Elevation', source: `${dem}, metres` },
    { id: 'slope', label: 'Terrain slope', source: `Degrees, from ${real ? dem : 'DEM'}` },
    { id: 'moisture', label: 'Soil moisture (modelled)', source: s.soilMoistureAreaWide ? '0–7 cm ERA5, one value for the whole area' : '0–7 cm, not fuel moisture' },
    { id: 'none', label: 'Relief only', source: `Hillshade from ${real ? dem : 'DEM'}` },
  ];
}

const OVERLAYS: { id: Overlay; label: string; hint: string }[] = [
  { id: 'confidence', label: 'Low-confidence hatching', hint: 'Only with ignition risk' },
  { id: 'detections', label: 'Satellite detections', hint: '~1 km footprints' },
  { id: 'wildlife', label: 'Wildlife tracks', hint: 'Anomaly paths and usual range' },
  { id: 'devices', label: 'Cameras', hint: 'Status and sampling' },
  { id: 'units', label: 'Firefighting units', hint: 'Position and status' },
  { id: 'zones', label: 'Response zones', hint: 'Red when uncovered' },
  { id: 'assets', label: 'Assets and habitat', hint: 'Consequence, not risk' },
];

export function LayerManager() {
  const { base, setBase, overlays, toggleOverlay, mode } = useStore();
  const [open, setOpen] = useState(false);
  const shown = mode === 'simulation' ? OVERLAYS.filter((o) => o.id === 'assets') : OVERLAYS;
  return (
    <div className="relative">
      <button className="btn !bg-s1/95 backdrop-blur" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Layers size={15} /> Layers
        <span className="ml-1 px-1.5 rounded-[2px] bg-s3 text-[11px]">{overlays.size + (base === 'none' ? 0 : 1)}</span>
      </button>
      {open && (
        <div className="absolute left-0 top-10 w-[300px] max-h-[min(calc(100vh_-_240px),560px)] overflow-auto scroll-thin bg-s1 border border-line2 rounded-[6px] shadow-2xl animate-fade-in z-20">
          <div className="flex items-center justify-between px-3 h-10 border-b border-line">
            <span className="panel-title">Map layers</span>
            <button className="btn btn-ghost !px-2 !min-h-7" aria-label="Close layers" onClick={() => setOpen(false)}><X size={14} /></button>
          </div>
          <fieldset className="px-3 py-2 border-b border-line">
            <legend className="label py-1">Base theme (one at a time)</legend>
            {baseLayers().map((b) => (
              <label key={b.id} className="flex items-start gap-2 py-1.5 cursor-pointer">
                <input type="radio" name="base" className="mt-[3px] accent-[#e4a84a]" checked={base === b.id} onChange={() => setBase(b.id)} />
                <span>
                  <span className="block text-[13px]">{b.label}</span>
                  <span className="block text-[11px] text-dim">{b.source}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="px-3 py-2">
            <div className="label py-1">Overlays</div>
            {mode === 'simulation' && <p className="text-[11px] text-dim py-1">The simulation draws its own fire, animals, cameras and units. Toggle simulation truth in the legend.</p>}
            {shown.map((o) => (
              <label key={o.id} htmlFor={`ov-${o.id}`} className="flex items-center gap-3 py-1.5 cursor-pointer">
                <Switch id={`ov-${o.id}`} label={o.label} checked={overlays.has(o.id)} onChange={() => toggleOverlay(o.id)} />
                <span>
                  <span className="block text-[13px]">{o.label}</span>
                  <span className="block text-[11px] text-dim">{o.hint}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="px-3 pb-3 text-[11px] text-amber">All layers are simulated demo data.</p>
        </div>
      )}
    </div>
  );
}

export function MapSearch() {
  const { data, flyToCell, setSelectedCell, setSelectedAnomalyId, anomalies, setMode, setSelectedUnitId, devices } = useStore();
  const [q, setQ] = useState('');
  const [focus, setFocus] = useState(false);
  const items = useMemo(() => [
    ...data.zones.map((z) => ({ id: z.id, label: z.name, kind: 'Zone', cell: z.center, go: () => {} })),
    ...data.assets.map((a) => ({ id: a.id, label: a.name, kind: 'Asset', cell: a.cells[Math.floor(a.cells.length / 2)], go: () => {} })),
    ...anomalies.map((a) => ({ id: a.id, label: a.title, kind: 'Wildlife', cell: [a.location.row, a.location.col] as [number, number], go: () => { setMode('wildlife'); setSelectedAnomalyId(a.id); } })),
    ...data.units.map((u) => ({ id: u.id, label: u.name, kind: 'Unit', cell: [u.row, u.col] as [number, number], go: () => { setMode('resources'); setSelectedUnitId(u.id); } })),
    ...devices.map((d) => ({ id: d.id, label: d.kind.replace('_', ' '), kind: 'Device', cell: [d.row, d.col] as [number, number], go: () => {} })),
  ], [data, anomalies, devices, setMode, setSelectedAnomalyId, setSelectedUnitId]);
  const cellMatch = q.match(/^\s*(\d{1,2})\s*[, ]\s*(\d{1,2})\s*$/);
  const results = q.length < 1 ? [] : items.filter((i) => `${i.id} ${i.label} ${i.kind}`.toLowerCase().includes(q.toLowerCase())).slice(0, 7);
  const pick = (cell: [number, number], go?: () => void) => {
    go?.();
    setSelectedCell(cell);
    flyToCell(cell[0], cell[1]);
    setQ('');
  };
  return (
    <div className="relative w-[min(260px,calc(100vw-180px))]">
      <label className="flex items-center gap-2 h-[34px] px-2 rounded-[4px] bg-s1/95 backdrop-blur border border-line2 focus-within:border-cyan">
        <Search size={14} className="text-dim flex-none" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => setFocus(true)}
          onBlur={() => setTimeout(() => setFocus(false), 150)}
          placeholder="Search zone, unit, device or row,col"
          aria-label="Search the map"
          className="bg-transparent outline-none w-full text-[13px] placeholder:text-dim"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              if (cellMatch) pick([Math.min(GRID.rows - 1, +cellMatch[1]), Math.min(GRID.cols - 1, +cellMatch[2])]);
              else if (results[0]) pick(results[0].cell, results[0].go);
            }
          }}
        />
      </label>
      {focus && (results.length > 0 || cellMatch) && (
        <ul className="absolute top-10 left-0 right-0 bg-s1 border border-line2 rounded-[4px] shadow-2xl z-20 overflow-hidden">
          {cellMatch && (
            <li><button className="w-full text-left px-3 py-2 hover:bg-s2 text-[13px]" onMouseDown={() => pick([+cellMatch[1], +cellMatch[2]])}>Go to cell {cellMatch[1]}, {cellMatch[2]}</button></li>
          )}
          {results.map((r) => (
            <li key={r.kind + r.id}>
              <button className="w-full text-left px-3 py-2 hover:bg-s2 flex justify-between gap-2" onMouseDown={() => pick(r.cell, r.go)}>
                <span className="text-[13px] truncate">{r.label}</span>
                <span className="text-[11px] text-dim flex-none">{r.kind} · {r.id}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MapControls() {
  const { mapRef } = useStore();
  const [tilted, setTilted] = useState(false);
  return (
    <div className="flex flex-col rounded-[4px] border border-line2 bg-s1/95 backdrop-blur overflow-hidden">
      <button className="w-[34px] h-[34px] flex items-center justify-center text-mute hover:text-ink hover:bg-s2" aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()}><Plus size={15} /></button>
      <button className="w-[34px] h-[34px] flex items-center justify-center text-mute hover:text-ink hover:bg-s2 border-t border-line" aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()}><Minus size={15} /></button>
      <button className="w-[34px] h-[34px] flex items-center justify-center text-mute hover:text-ink hover:bg-s2 border-t border-line" aria-label="Fit study area" onClick={() => mapRef.current?.fitBounds(BOUNDS, { padding: 40, bearing: 0, pitch: tilted ? 50 : 0, duration: 700 })}><Scan size={15} /></button>
      <button
        className="w-[34px] h-[34px] flex items-center justify-center hover:bg-s2 border-t border-line"
        style={{ color: tilted ? C.amber : undefined }}
        aria-label={tilted ? 'Flat view' : 'Tilted view'}
        aria-pressed={tilted}
        onClick={() => { const t = !tilted; setTilted(t); mapRef.current?.easeTo({ pitch: t ? 50 : 0, bearing: t ? -15 : 0, duration: 600 }); }}
      ><Rotate3d size={15} /></button>
    </div>
  );
}

export function WindIndicator() {
  const { data, hour, mode, sim } = useStore();
  const live = useSim().frame;
  const w = data.weather[hour];
  const simW = mode === 'simulation' && live ? live.weather : null;
  const speed = simW ? simW.wind_speed_m_s : mode === 'scenario' ? sim.params.wind_speed_m_s : w.wind_speed_m_s;
  const from = simW ? simW.wind_from_deg : mode === 'scenario' ? sim.params.wind_from_deg : w.wind_from_deg;
  return (
    <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-[4px] border border-line2 bg-s1/95 backdrop-blur" title="Area-wide wind: one value for the whole study area">
      <svg width="26" height="26" viewBox="-13 -13 26 26" aria-hidden>
        <circle r="12" fill="none" stroke="#3a424a" />
        <g transform={`rotate(${(from + 180) % 360})`}>
          <line x1="0" y1="8" x2="0" y2="-8" stroke={C.ink} strokeWidth="1.8" />
          <path d="M0 -10 L4 -4 L-4 -4 Z" fill={C.ink} />
        </g>
      </svg>
      <div className="leading-tight">
        <div className="text-[13px] font-semibold flex items-center gap-1"><Wind size={12} className="text-mute" /> {speed.toFixed(1)} m/s</div>
        <div className="text-[11px] text-mute">from {Math.round(from)}° {compass(from)} · area-wide</div>
      </div>
    </div>
  );
}

export function Legend() {
  const { base, overlays, mode, sim, data } = useStore();
  const [open, setOpen] = useState(() => window.innerWidth >= 1024);
  const elev = useMemo(() => elevationRange(data.terrain), [data.terrain]);
  return (
    <div className="w-[248px] rounded-[4px] border border-line2 bg-s1/95 backdrop-blur text-[12px]">
      <button className="w-full flex items-center justify-between px-3 h-8" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="panel-title !text-[12px]">Legend</span>
        <span className="flex items-center gap-2"><ProvenanceBadge p="simulated" compact />{open ? <ChevronDown size={14} /> : <ChevronUp size={14} />}</span>
      </button>
      {open && (
        <div className="px-3 pb-3 flex flex-col gap-2">
          {mode === 'simulation' ? <SimLegend /> : mode === 'scenario' && sim.output ? (
            sim.view === 'difference' ? (
              <div className="flex flex-col gap-1">
                <Sw color="#6fbf73" label="Burned in baseline only (saved)" />
                <Sw color="#9a4a2c" label="Burned in both" />
                <Sw color="#ff6b5e" label="Burned in optimised only" />
              </div>
            ) : (
              <div>
                <div className="label mb-1">Fire arrival time (simulated)</div>
                <div className="h-2 rounded-[1px]" style={{ background: `linear-gradient(90deg,#8f1d16,${C.red},${C.orange},#e8c27a)` }} />
                <div className="flex justify-between text-[11px] text-dim mt-1"><span>T+0</span><span>T+{sim.params.horizon_min / 60} h</span></div>
                <div className="mt-2 flex items-center gap-2"><span className="w-5 h-[3px]" style={{ background: sim.view === 'optimised' ? C.cyan : C.ink }} /> Fire line being built</div>
              </div>
            )
          ) : base === 'risk' ? (
            <div>
              <div className="label mb-1">Ignition risk class (modelled)</div>
              <div className="grid grid-cols-4 gap-1">
                {(['low', 'moderate', 'high', 'critical'] as RiskClass[]).map((r) => (
                  <div key={r}><div className="h-2 rounded-[1px]" style={{ background: RISK_COLOR[r] }} /><div className="text-[11px] text-mute mt-1">{RISK_LABEL[r].replace(' risk', '')}</div></div>
                ))}
              </div>
              {overlays.has('confidence') && (
                <div className="flex items-center gap-2 mt-2">
                  <span className="w-4 h-3 rounded-[1px]" style={{ background: `repeating-linear-gradient(45deg,#0a0c0e 0 2px,${RISK_COLOR.high} 2px 6px)` }} />
                  <span className="text-mute">Hatched = low confidence</span>
                </div>
              )}
            </div>
          ) : base === 'landcover' ? (
            <div className="grid grid-cols-2 gap-x-2 gap-y-1">
              {(Object.keys(LANDCOVER_COLOR) as LandCover[]).filter((k) => k !== 'bare').map((k) => <Sw key={k} color={LANDCOVER_COLOR[k]} label={LANDCOVER_LABEL[k]} />)}
            </div>
          ) : base === 'elevation' ? (
            <Ramp label="Elevation (m)" stops={ELEVATION_STOPS.join(',')} lo={Math.round(elev[0]).toLocaleString('en-IN')} hi={Math.round(elev[1]).toLocaleString('en-IN')} />
          ) : base === 'slope' ? (
            <Ramp label="Slope (degrees)" stops="#16222c,#3b5568,#8aa3b5,#e8eef2" lo="0°" hi="30°" />
          ) : base === 'moisture' ? (
            <Ramp label="Soil moisture, modelled (m³/m³)" stops="#5a4630,#5a6a64,#3f7fb5,#8cc4f0" lo="0.07 dry" hi="0.34 wet" />
          ) : (
            <div className="text-mute">Relief shading from the DEM</div>
          )}
          <div className="flex flex-wrap gap-x-3 gap-y-1 pt-2 border-t border-line text-mute">
            {overlays.has('detections') && <span className="flex items-center gap-1"><span className="w-3 h-3 border border-dashed border-white" /> Detection ~1 km</span>}
            {overlays.has('wildlife') && <span className="flex items-center gap-1"><span className="w-4 h-[2px] bg-amber" /> Wildlife track</span>}
            {overlays.has('devices') && (
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 border-2 rounded-[2px]" style={{ borderColor: DEVICE_STATUS.online.color }} /> Camera trap
                <span className="relative w-2.5 h-2.5 border-2 rounded-[2px] ml-1" style={{ borderColor: DEVICE_STATUS.online.color }}><span className="absolute inset-[1px]" style={{ background: DEVICE_STATUS.online.color }} /></span> Thermal
              </span>
            )}
            {overlays.has('units') && <span className="flex items-center gap-1"><svg width="10" height="10" viewBox="0 0 14 14"><path d="M7 1 L13 12 L1 12 Z" fill={UNIT_STATUS.available.color} /></svg> Unit</span>}
            {overlays.has('zones') && <span className="flex items-center gap-1"><span className="w-4 h-0 border-t border-dashed border-red" /> Uncovered zone</span>}
            {overlays.has('assets') && <span className="flex items-center gap-1"><span className="w-4 h-0 border-t border-dotted" style={{ borderColor: C.asset }} /> Asset</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function Sw({ color, label }: { color: string; label: string }) {
  return <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-[1px] flex-none" style={{ background: color }} /><span className="text-mute">{label}</span></span>;
}

function Ramp({ label, stops, lo, hi }: { label: string; stops: string; lo: string; hi: string }) {
  return (
    <div>
      <div className="label mb-1">{label}</div>
      <div className="h-2 rounded-[1px]" style={{ background: `linear-gradient(90deg,${stops})` }} />
      <div className="flex justify-between text-[11px] text-dim mt-1"><span>{lo}</span><span>{hi}</span></div>
    </div>
  );
}

export function HoverReadout({ cell }: { cell: [number, number] | null }) {
  const { data, risks } = useStore();
  if (!cell) return null;
  const i = cellIndex(cell[0], cell[1]);
  const t = data.terrain[i];
  const r = risks[i];
  return (
    <div className="pointer-events-none px-3 py-2 rounded-[4px] border border-line2 bg-s1/95 backdrop-blur text-[12px] w-[248px]">
      <div className="flex items-center justify-between">
        <span className="font-mono text-mute">cell {cell[0]}, {cell[1]}</span>
        <RiskChip risk={r.risk} />
      </div>
      <div className="grid grid-cols-2 gap-x-3 mt-1.5 text-mute">
        <span>{LANDCOVER_LABEL[t.land_cover]}</span>
        <span>{t.elevation_m} m · {t.slope_deg}°</span>
        <span>Soil moist. {t.soil_moisture}</span>
        <span><ConfidenceChip c={r.confidence} /></span>
      </div>
    </div>
  );
}
