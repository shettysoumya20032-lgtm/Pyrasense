import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { GRID } from '../../config';
import { Check, Layers, Minus, Plus, Rotate3d, Search, X, ChevronDown, ChevronUp } from 'lucide-react';
import type { Map as MLMap } from 'maplibre-gl';
import { loadAerial } from './aerial';
import { composeBase, themeImage } from './baseImage';
import { BY_HAND } from './look';
import { iconPin } from './pinHtml';
import { useStore, type BaseLayer, type Overlay } from '../../state/store';
import { cellCenter, cellIndex } from '../../utils/geo';
import { C, ELEVATION_STOPS, elevationRange, LANDCOVER_COLOR, LANDCOVER_LABEL, RISK_COLOR, RISK_LABEL, DEVICE_STATUS, UNIT_STATUS } from '../../theme';
import { Switch, ConfidenceChip, RiskChip, ProvenanceBadge } from '../ui';
import type { LandCover, RiskClass } from '../../types';
import { SimLegend } from '../../modes/Simulation';
import { sourceInfo } from '../../services/source';
import { LANDSCAPE_SOURCES } from '../../three/hud';
import { mapped } from '../../three/open';

/** Base layers. Source lines name the real datasets when the database provides them. */
function baseLayers(): { id: BaseLayer; label: string; source: string }[] {
  const s = sourceInfo();
  const real = s.kind === 'database' && s.terrainReal;
  const dem = real ? (s.elevationSource ?? 'DEM') : 'Synthetic DEM';
  return [
    { id: 'risk', label: 'Ignition risk', source: real ? 'Rules model on real terrain and weather' : 'Rules model on simulated inputs' },
    { id: 'landcover', label: 'Vegetation / land cover', source: real && s.landCoverSource ? `${s.landCoverSource}, shares per 100 m cell` : 'Class shares per 100 m cell' },
    { id: 'elevation', label: 'Elevation', source: `${dem}, metres` },
    { id: 'slope', label: 'Terrain slope', source: `Degrees, from ${real ? dem : 'DEM'}` },
    { id: 'moisture', label: 'Soil moisture (modelled)', source: s.soilMoistureAreaWide ? '0–7 cm ERA5, one value for the whole area' : '0–7 cm, not fuel moisture' },
    mapped() ? { id: 'none', label: 'Landscape only', source: `Natural colours. ${LANDSCAPE_SOURCES}` } : { id: 'none', label: 'Relief only', source: `Hillshade from ${real ? dem : 'DEM'}` },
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
  const { base, setBase, overlays, toggleOverlay, mode, data, risks } = useStore();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', close); window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', esc); };
  }, [open]);
  const shown = mode === 'simulation' ? OVERLAYS.filter((o) => o.id === 'assets') : OVERLAYS;
  // Small previews of each base theme, made once when the panel first opens.
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!open || Object.keys(thumbs).length) return;
    let on = true;
    const id = setTimeout(async () => {
      const photo = mapped() ? await loadAerial('study_1024') : null, out: Record<string, string> = {};
      if (!on) return;
      for (const b of baseLayers()) {
        const cv = document.createElement('canvas');
        cv.width = 120; cv.height = 120;
        const ctx = cv.getContext('2d')!;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(photo ?? composeBase(b.id, data.terrain, risks), 0, 0, 120, 120);
        if (photo && b.id !== 'none') ctx.drawImage(themeImage(b.id, data.terrain, risks, 1, 4), 0, 0, 120, 120);
        out[b.id] = cv.toDataURL('image/jpeg', 0.82);
      }
      setThumbs(out);
    }, 30);
    return () => { on = false; clearTimeout(id); };
  }, [open, thumbs, data.terrain, risks]);
  return (
    <div className="relative flex-none" ref={boxRef}>
      <button className="float-card !rounded-full !overflow-visible flex items-center gap-2 h-12 px-4 text-[13px] font-medium hover:!bg-s2" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Layers size={16} /> <span className="hidden sm:inline">Layers</span>
        <span className="min-w-5 h-5 px-1.5 rounded-full bg-accent text-accent-ink text-[11px] font-semibold grid place-items-center">{overlays.size + (base === 'none' ? 0 : 1)}</span>
      </button>
      {open && (
        <div className="absolute left-0 top-14 w-[340px] max-h-[min(calc(100vh_-_160px),640px)] overflow-auto scroll-thin float-card animate-fade-in z-20">
          <div className="flex items-center justify-between px-4 h-12 border-b border-white/[.07]">
            <span className="text-[14px] font-semibold">Map style</span>
            <button className="icon-btn !w-8 !h-8" aria-label="Close layers" onClick={() => setOpen(false)}><X size={14} /></button>
          </div>
          <fieldset className="px-3 pt-3 pb-2 border-b border-white/[.07]">
            <legend className="sr-only">Base theme (one at a time)</legend>
            <div className="grid grid-cols-3 gap-2">
              {baseLayers().map((b) => {
                const on = base === b.id;
                return (
                  <label key={b.id} title={b.source} className="cursor-pointer group">
                    <input type="radio" name="base" aria-label={b.label} className="sr-only peer" checked={on} onChange={() => setBase(b.id)} />
                    <span className={`relative block aspect-square rounded-[14px] overflow-hidden border-2 transition-colors peer-focus-visible:outline-2 ${on ? 'border-accent' : 'border-transparent group-hover:border-white/20'}`}>
                      {thumbs[b.id] ? <img src={thumbs[b.id]} alt="" className="w-full h-full object-cover" /> : <span className="block w-full h-full bg-s2 animate-pulse" />}
                      {on && <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-accent text-accent-ink grid place-items-center"><Check size={12} strokeWidth={3} /></span>}
                    </span>
                    <span className={`block text-[11.5px] leading-tight mt-1.5 text-center ${on ? 'text-accent font-medium' : 'text-mute'}`}>{b.label}</span>
                  </label>
                );
              })}
            </div>
            <p className="text-[11px] text-dim mt-2 leading-snug">{baseLayers().find((b) => b.id === base)?.source}</p>
          </fieldset>
          <div className="px-4 py-2">
            <div className="text-[12px] font-semibold text-mute py-1">Overlays</div>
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
          <p className="px-4 pb-3 text-[11px] text-amber">Events on every layer are simulated; the landscape layers come from the sources named above.</p>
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
    <div className="relative w-[300px] max-w-full">
      <label className="flex items-center gap-2 h-9 px-3 rounded-full bg-white/[.05] border border-transparent focus-within:border-accent/60 focus-within:bg-white/[.08] transition-colors">
        <Search size={15} className="text-mute flex-none" />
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
        <ul className="absolute top-12 left-0 right-0 float-card !rounded-[14px] z-20 py-1">
          {cellMatch && (
            <li><button className="w-full text-left px-3 py-2 hover:bg-s2 text-[13px]" onMouseDown={() => pick([+cellMatch[1], +cellMatch[2]])}>Go to cell {cellMatch[1]}, {cellMatch[2]}</button></li>
          )}
          {results.map((r) => (
            <li key={r.kind + r.id}>
              <button className="w-full text-left px-3 py-2 hover:bg-s2 flex justify-between gap-2" onMouseDown={() => pick(r.cell, r.go)}>
                <span className="text-[13px] truncate">{r.label}</span>
                <span className="text-[11px] text-dim flex-none">{r.kind} {r.id}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Live map camera (bearing, pitch, zoom, centre), for the compass and the status line. */
export function useMapCamera() {
  const { mapRef } = useStore();
  const [cam, setCam] = useState({ bearing: 0, pitch: 0, zoom: 14, lat: 11.5 });
  useEffect(() => {
    let m: MLMap | null = null, t = 0;
    const read = () => { if (!m) return; const c = m.getCenter(); setCam({ bearing: m.getBearing(), pitch: m.getPitch(), zoom: m.getZoom(), lat: c.lat }); };
    const attach = () => {
      m = mapRef.current;
      if (!m) { t = window.setTimeout(attach, 200); return; }
      m.on('move', read); read();
    };
    attach();
    return () => { clearTimeout(t); m?.off('move', read); };
  }, [mapRef]);
  return cam;
}

/** Round glass buttons at the bottom right of the 2D map: tilt and zoom. Compass, overview and the rest are in MapTools. */
export function EarthControls() {
  const { mapRef } = useStore();
  const cam = useMapCamera();
  const tilted = cam.pitch > 5;
  return (
    <div className="flex flex-col items-center gap-2.5">
      <button className="earth-btn" aria-pressed={tilted} title={tilted ? 'Look straight down' : 'Tilt the map'} aria-label="Tilt the map"
        onClick={() => mapRef.current?.easeTo({ pitch: tilted ? 0 : 55, bearing: tilted ? cam.bearing : (cam.bearing || -18), duration: 700 }, BY_HAND)}>
        <Rotate3d size={17} />
      </button>
      <div className="earth-stack">
        <button aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn({}, BY_HAND)}><Plus size={17} /></button>
        <button aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut({}, BY_HAND)}><Minus size={17} /></button>
      </div>
    </div>
  );
}

/** Bottom status line: cursor position and height, map scale, view angle and data credits. */
export function StatusBar({ cell, is3d }: { cell: [number, number] | null; is3d?: boolean }) {
  const { data } = useStore();
  const cam = useMapCamera();
  const src = sourceInfo();
  // MapLibre uses 512 px tiles: metres per pixel at this zoom and latitude.
  const mpp = (40075016.686 * Math.cos((cam.lat * Math.PI) / 180)) / (512 * 2 ** cam.zoom);
  const nice = [50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000];
  const len = nice.find((n) => n / mpp >= 70) ?? 10000;
  const t = cell ? data.terrain[cellIndex(cell[0], cell[1])] : null;
  const ll = cell ? cellCenter(cell[0], cell[1]) : null;
  const credits = src.kind === 'database' && src.terrainReal
    ? [src.elevationSource ?? 'DEM', src.landCoverSource, 'ERA5 weather'].filter(Boolean).join(', ')
    : 'Synthetic demo landscape';
  return (
    <div className="earth-status flex items-center gap-4 h-6 px-1 whitespace-nowrap overflow-hidden">
      <span className="truncate text-white/75">{mapped() ? `Landscape drawn from ${LANDSCAPE_SOURCES}` : `Imagery: illustrative texture over ${credits}`}</span>
      <span className="flex-1" />
      {is3d ? null : ll && t ? (
        <span className="tnum">{ll[1].toFixed(4)}°N {ll[0].toFixed(4)}°E, {Math.round(t.elevation_m).toLocaleString('en-IN')} m, cell {cell![0]},{cell![1]}</span>
      ) : <span className="text-white/70 hidden lg:inline">Point at the map for coordinates</span>}
      {is3d ? <span className="text-white/75">{mapped() ? '3D view, drag to move, right-drag to turn, scroll to zoom' : '3D view, drag to rotate, right-drag to pan, scroll to zoom'}</span> : (
        <>
          <span className="tnum hidden lg:inline">heading {Math.round(((cam.bearing % 360) + 360) % 360)}°, tilt {Math.round(cam.pitch)}°</span>
          <span className="flex items-center gap-2">
            <span className="scale-bar" style={{ width: Math.round(len / mpp) }} />
            <span className="tnum">{len >= 1000 ? `${len / 1000} km` : `${len} m`}</span>
          </span>
        </>
      )}
    </div>
  );
}

const legendOpenByDefault = () => window.innerWidth >= 1024;

export function Legend() {
  const { base, overlays, mode, sim, data } = useStore();
  const [open, setOpen] = useState(legendOpenByDefault);
  const elev = useMemo(() => elevationRange(data.terrain), [data.terrain]);
  // Each page opens the legend again, unless it would take more than half the map's height or lie over more than a tenth of
  // the study area (a square in the middle, 28px from the edges): then it starts folded, so it never hides what it explains.
  const ref = useRef<HTMLDivElement>(null);
  const pending = useRef(true);
  useLayoutEffect(() => { pending.current = true; setOpen(legendOpenByDefault()); }, [mode, sim.output]);
  useLayoutEffect(() => {
    if (!pending.current || !open) return;
    pending.current = false;
    const el = ref.current, area = el?.closest<HTMLElement>('[data-map-area]');
    if (!el || !area) return;
    const side = Math.min(area.clientWidth, area.clientHeight) - 56, over = el.offsetWidth - (area.clientWidth - side) / 2;
    if (el.offsetHeight > area.clientHeight * 0.5 || over > side * 0.1) setOpen(false);
  });
  return (
    <div ref={ref} className="w-[264px] max-w-full float-card !rounded-[16px] text-[12px]">
      <button className="w-full flex items-center justify-between px-3.5 h-10" aria-expanded={open} onClick={() => { pending.current = false; setOpen((o) => !o); }}>
        <span className="panel-title !text-[12px]">Legend</span>
        <span className="flex items-center gap-2"><ProvenanceBadge p="simulated" compact />{open ? <ChevronDown size={14} /> : <ChevronUp size={14} />}</span>
      </button>
      {open && (
        <div className="px-3 pb-3 flex flex-col gap-2">
          {mode === 'simulation' ? <SimLegend /> : mode === 'scenario' && sim.output ? (
            sim.view === 'difference' ? (
              <div className="flex flex-col gap-1">
                <Sw color="#5cb86b" label="Burned in baseline only (saved)" />
                <Sw color="#542b1c" label="Burned in both" />
                <Sw color="#f5544a" label="Burned in optimised only" />
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <div className="label">Predicted fire (simulated)</div>
                <Sw color="#ff7a2a" label="Fire front" />
                <Sw color="#231d1a" label="Burnt ground" />
                <Sw color="#e8c79a" label="Where the front stood, every hour (2D)" line />
                <Sw color={sim.view === 'optimised' ? C.mist : C.ink} label="Fire line being built" line />
              </div>
            )
          ) : base === 'risk' ? (
            <div>
              <div className="label mb-1">Ignition risk class (modelled)</div>
              <div className="grid grid-cols-4 gap-1">
                {(['low', 'moderate', 'high', 'critical'] as RiskClass[]).map((r) => (
                  <div key={r}><div className={`h-2 rounded-[1px] ${r === 'low' && mapped() ? 'border border-line2' : ''}`} style={{ background: r === 'low' && mapped() ? 'transparent' : RISK_COLOR[r] }} /><div className="text-[11px] text-mute mt-1">{RISK_LABEL[r].replace(' risk', '')}</div></div>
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
            <div className="text-mute">{mapped() ? 'Forest, tea, grass and houses stand where the land cover data has them' : 'Relief shading from the DEM'}</div>
          )}
          <div className="flex flex-wrap gap-x-3 gap-y-1 pt-2 border-t border-line text-mute">
            {overlays.has('detections') && <Key html={iconPin('satellite', C.orange)} label="Satellite detection, ~1 km" />}
            {overlays.has('wildlife') && <Key html={iconPin('paw', C.amber)} label="Animals and their track" />}
            {overlays.has('devices') && (
              <>
                <Key html={iconPin('camera', DEVICE_STATUS.online.color)} label="Camera trap" />
                <Key html={iconPin('thermal', DEVICE_STATUS.online.color)} label="Thermal camera" />
              </>
            )}
            {overlays.has('units') && <Key html={iconPin('engine', UNIT_STATUS.available.color)} label="Unit" />}
            {overlays.has('zones') && <span className="flex items-center gap-1"><span className="w-4 h-0 border-t border-dashed border-red" /> Uncovered zone</span>}
            {overlays.has('assets') && <span className="flex items-center gap-1"><span className="w-4 h-0 border-t border-dotted" style={{ borderColor: C.asset }} /> Asset</span>}
          </div>
        </div>
      )}
    </div>
  );
}

function Sw({ color, label, line }: { color: string; label: string; line?: boolean }) {
  return <span className="flex items-center gap-2"><span className={`w-3 ${line ? 'h-[3px]' : 'h-3'} rounded-[1px] flex-none shadow-[inset_0_0_0_1px_rgba(238,242,246,.2)]`} style={{ background: color }} /><span className="text-mute">{label}</span></span>;
}

/** A marker of the map with its meaning. */
function Key({ html, label }: { html: string; label: string }) {
  return <span className="flex items-center gap-1.5"><span className="pin-key flex-none" dangerouslySetInnerHTML={{ __html: html }} />{label}</span>;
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
    <div className="pointer-events-none px-3.5 py-2.5 float-card !rounded-[16px] text-[12px] w-[264px]">
      <div className="flex items-center justify-between">
        <span className="font-mono text-mute">cell {cell[0]}, {cell[1]}</span>
        <RiskChip risk={r.risk} />
      </div>
      <div className="grid grid-cols-2 gap-x-3 mt-1.5 text-mute">
        <span>{LANDCOVER_LABEL[t.land_cover]}</span>
        <span>{Math.round(t.elevation_m)} m, {Math.round(t.slope_deg)}° slope</span>
        <span>Soil moist. {Number(t.soil_moisture.toFixed(2))}</span>
        <span><ConfidenceChip c={r.confidence} /></span>
      </div>
    </div>
  );
}
