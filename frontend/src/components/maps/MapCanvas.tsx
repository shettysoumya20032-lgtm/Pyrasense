import { useEffect, useMemo, useRef, useState } from 'react';
import { Map as MLMap, Marker, setWorkerUrl, type GeoJSONSource, type ImageSource, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { useStore } from '../../state/store';
import { freeInsets, solidBoxes } from '../../command/freeArea';
import { justAsked, lookAt } from '../../command/goTo';
import { BOUNDS, cellCenter, cellCorner, cellPolygon, lngLatToCell } from '../../utils/geo';
import { C, DEVICE_STATUS, STATE, UNIT_STATUS } from '../../theme';
import { composeBase, contourLines, gridCorners, hatchLines, themeImage } from './baseImage';
import { addAerial, corners, PICTURE_BOUNDS, PICTURE_ZOOM } from './aerial';
import { FireLayer } from './fireLayer';
import { facePin, iconPin } from './pinHtml';
import { steer } from './look';
import { burningSpots } from './spots';
import { GRID } from '../../config';
import type { Device, UnitKind } from '../../types';
import type { Icon } from '../../nilgiris/render/pins';
import { along, builtAt, FRONT_MIN, type BuiltLine } from '../../three/built';
import { mapped } from '../../three/open';
import { useSim } from '../../sim/SimProvider';
import { ALERT_STATE, HERD_STATE, PHASE } from '../../modes/Simulation';
import type { CameraView } from '../../sim/types';
import { shortSpecies } from '../../sim/world';
import { useCellClick } from './useCellClick';

setWorkerUrl(workerUrl);

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

const STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0a0d12' } }],
};

/** Faint latitude/longitude grid around the study area, so the space outside the data reads as a globe, not a void. */
function graticule(): FeatureCollection {
  const [[w, s], [e, n]] = BOUNDS;
  const step = 0.005, pad = 0.12;
  const x0 = Math.floor((w - pad) / step) * step, x1 = e + pad, y0 = Math.floor((s - pad) / step) * step, y1 = n + pad;
  const f: Feature[] = [];
  for (let x = x0; x <= x1; x += step) f.push(feat({ type: 'LineString', coordinates: [[x, y0], [x, y1]] }, { major: Math.abs(Math.round(x / 0.02) * 0.02 - x) < 1e-6 }));
  for (let y = y0; y <= y1; y += step) f.push(feat({ type: 'LineString', coordinates: [[x0, y], [x1, y]] }, { major: Math.abs(Math.round(y / 0.02) * 0.02 - y) < 1e-6 }));
  return { type: 'FeatureCollection', features: f };
}

function studyFrame(): FeatureCollection {
  const [[w, s], [e, n]] = BOUNDS;
  return { type: 'FeatureCollection', features: [feat({ type: 'Polygon', coordinates: [[[w, n], [e, n], [e, s], [w, s], [w, n]]] })] };
}

const fc = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });
const feat = (geometry: Geometry, properties: Record<string, unknown> = {}, id?: number): Feature => ({ type: 'Feature', id, geometry, properties });

function circle(center: [number, number], radiusCells: number, steps = 40): [number, number][] {
  const [lon, lat] = cellCenter(center[0], center[1]);
  const [lon2] = cellCorner(0, 1);
  const [lon1] = cellCorner(0, 0);
  const dLon = (lon2 - lon1) * radiusCells;
  const dLat = (GRID.cellMeters / 110_574) * radiusCells;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = (i / steps) * Math.PI * 2;
    return [lon + Math.cos(a) * dLon, lat + Math.sin(a) * dLat] as [number, number];
  });
}

function rectFromCells(cells: [number, number][]): [number, number][] {
  const rs = cells.map((c) => c[0]), cs = cells.map((c) => c[1]);
  const r0 = Math.min(...rs), r1 = Math.max(...rs) + 1, c0 = Math.min(...cs), c1 = Math.max(...cs) + 1;
  const a = cellCorner(r0, c0), b = cellCorner(r1, c1);
  return [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]], [a[0], a[1]]];
}

/** Built lines as strokes over the map. */
const lineFeatures = (list: BuiltLine[], color: string): Feature[] => list.map((l) => {
  const [e, s] = along(l.axis_deg), h = Math.max(l.half, 0.4), [r, c] = l.target;
  return feat({ type: 'LineString', coordinates: [cellCenter(r - s * h, c - e * h), cellCenter(r + s * h, c + e * h)] }, { color });
});

/** The study area's cells as lines, for close views. */
function cellGrid(): FeatureCollection {
  const f: Feature[] = [];
  for (let r = 0; r <= GRID.rows; r++) f.push(feat({ type: 'LineString', coordinates: [cellCorner(r, 0), cellCorner(r, GRID.cols)] }));
  for (let c = 0; c <= GRID.cols; c++) f.push(feat({ type: 'LineString', coordinates: [cellCorner(0, c), cellCorner(GRID.rows, c)] }));
  return fc(f);
}

const UNIT_ICON: Record<UnitKind, Icon> = { engine: 'engine', water_tender: 'tanker', dozer: 'dozer', hand_crew: 'crew' };
const unused = (status: Device['status']) => status === 'offline' || status === 'no_response';
const cameraPin = (d: Pick<Device, 'kind' | 'status' | 'sampling'>, flash?: string) =>
  iconPin(d.kind === 'thermal_camera' ? 'thermal' : 'camera', DEVICE_STATUS[d.status].color, { small: true, dead: unused(d.status), ring: d.sampling === 'requested' ? 'dashed' : d.sampling === 'elevated' ? 'solid' : undefined, flash });

const SAW_LABEL: Record<NonNullable<CameraView['saw']>, { text: string; color: string }> = {
  species: { text: 'animals', color: C.amber },
  fire_sign: { text: 'possible smoke', color: C.orange },
  hot_spot: { text: 'hot spot', color: C.orange },
  object: { text: 'people or vehicle', color: C.lichen },
  clear: { text: 'nothing', color: C.dim },
};

interface MarkerSpec { id: string; lngLat: [number, number]; html: string; className?: string; onClick?: () => void; /** far corner of the area a name without an icon belongs to */ to?: [number, number] }

function useMarkers(map: MLMap | null, specs: MarkerSpec[], labels: boolean) {
  const store = useRef(new Map<string, Marker>());
  const handlers = useRef(new Map<string, (() => void) | undefined>());
  const ends = useRef(new Map<string, [number, number] | undefined>());
  useEffect(() => {
    if (!map) return;
    const seen = new Set<string>();
    for (const s of specs) {
      seen.add(s.id);
      ends.current.set(s.id, s.to);
      handlers.current.set(s.id, s.onClick);
      let m = store.current.get(s.id);
      if (!m) {
        const el = document.createElement('div');
        el.addEventListener('click', (e) => { e.stopPropagation(); handlers.current.get(s.id)?.(); });
        m = new Marker({ element: el, anchor: 'left', offset: [-6, 0] }).setLngLat(s.lngLat).addTo(map);
        store.current.set(s.id, m);
      }
      const el = m.getElement();
      if (el.dataset.html !== s.html) { el.innerHTML = s.html; el.dataset.html = s.html; }
      // Swap only our own classes: MapLibre's marker classes position the element.
      const next = `mk ${s.className ?? ''}`.trim();
      if (el.dataset.cls !== next) {
        for (const c of (el.dataset.cls ?? '').split(/\s+/)) if (c) el.classList.remove(c);
        for (const c of next.split(/\s+/)) if (c) el.classList.add(c);
        el.dataset.cls = next;
      }
      m.setLngLat(s.lngLat);
    }
    for (const [id, m] of store.current) if (!seen.has(id)) { m.remove(); store.current.delete(id); }
  }, [map, specs]);

  // Declutter. Every marker stays visible, some as a dot. Each label sits right of its icon, or left of it, or under or above
  // its badge, wherever no other label, badge, button or legend is; without such a place it is hidden (hovering the icon
  // shows it). A zone's name stands at one of its corners or beside it. Fires, alerts, zones without cover and the selection
  // always keep their label: over less important badges, which shrink to a dot, or else where it covers least, on top.
  useEffect(() => {
    if (!map) return;
    let raf = 0;
    const run = () => {
      raf = 0;
      // labels keep to the part of the map that no panel covers
      const all = map.getContainer().getBoundingClientRect(), in4 = freeInsets(), frame = { left: all.left + in4.left - 6, right: all.right - in4.right + 6, top: all.top + in4.top - 6, bottom: all.bottom - in4.bottom + 6 };
      const icons: { el: HTMLElement; b: Box; pri: number; pin: boolean }[] = [];
      const items: { el: HTMLElement; pri: number; icon: Box; w: number; h: number; /** the badge's tip */ foot?: [number, number]; /** a name without an icon: its places, and how far each is from the first */ own?: Box[]; moves?: [number, number][] }[] = [];
      // buttons, chips and legend over the map (command/CommandApp.tsx, MapTools.tsx)
      const solid: Box[] = solidBoxes();
      // read everything first, then write classes, so the layout is computed once
      for (const [id, m] of store.current) {
        const el = m.getElement();
        const lab = el.querySelector<HTMLElement>('.mk-label');
        const iconEl = (Array.from(el.children).find((c) => c !== lab) as HTMLElement | undefined) ?? el;
        const pin = iconEl.classList.contains('pin');
        const r = (pin ? el : iconEl).getBoundingClientRect();
        const pri = labelPriority(id, el, lab);
        el.style.zIndex = String(pri);
        if (r.width === 0) continue;
        const named = labels && lab && !el.classList.contains('mk-hide-label');
        if (iconEl === el) {
          if (!named) continue;
          const q = lab.getBoundingClientRect(), now = (v: string) => parseFloat(el.style.getPropertyValue(v)) || 0, x = q.left - now('--dx'), y = q.top - now('--dy');
          const to = ends.current.get(id), a = to && map.project(m.getLngLat()), z = to && map.project(to), wide = a && z ? z.x - a.x : 0, deep = a && z ? z.y - a.y : 0;
          const moves: [number, number][] = to ? [[0, 0], [0, deep + 24], [wide - q.width + 8, 0], [wide - q.width + 8, deep + 24], [wide + 8, deep / 2 + 12], [-q.width - 4, deep / 2 + 12], ...NUDGE] : [[0, 0], ...NUDGE];
          const own = moves.map(([dx, dy]) => ({ l: x + dx, r: x + dx + q.width, t: y + dy, b: y + dy + q.height }));
          items.push({ el, pri, icon: own[0], w: 0, h: 0, own, moves });
          continue;
        }
        // a pin's full box, also while it is shrunk to a dot (its place in the marker: see .pin in index.css)
        const s = iconEl.offsetWidth, cy = (r.top + r.bottom) / 2 - 7 - s / 2;
        const icon = pin ? { l: r.left + 6 - s / 2, r: r.left + 6 + s / 2, t: cy - s / 2, b: cy + s / 2 } : { l: r.left, r: r.right, t: r.top, b: r.bottom };
        icons.push({ el, b: icon, pri, pin });
        if (named) items.push({ el, pri, icon, w: lab.offsetWidth, h: lab.offsetHeight, foot: pin ? [r.left + 6, (r.top + r.bottom) / 2] : undefined });
      }
      // pins that would cover a more important one shrink to a dot
      const kept: Box[] = [], dots = new Set<HTMLElement>();
      for (const i of icons.sort((x, y) => y.pri - x.pri)) {
        if (!i.pin) continue;
        const dot = i.pri < 100 && kept.some((k) => overlaps(i.b, k, -4, -4));
        i.el.classList.toggle('mk-dot', dot);
        if (dot) dots.add(i.el); else kept.push(i.b);
      }
      items.sort((x, y) => y.pri - x.pri);
      const placed: Box[] = [];
      const inside = (b: Box) => b.l >= frame.left + 2 && b.r <= frame.right - 2 && b.t >= frame.top && b.b <= frame.bottom;
      const open = (b: Box) => inside(b) && !placed.some((p) => overlaps(b, p, 4, 2)) && !solid.some((q) => overlaps(b, q, 3, 2));
      const under = (b: Box, self: HTMLElement) => icons.filter((i) => i.el !== self && !dots.has(i.el) && overlaps(b, i.b, 2, 1));
      for (const it of items) {
        if (dots.has(it.el)) { it.el.classList.add('mk-crowded'); continue; }
        const cy = (it.icon.t + it.icon.b) / 2, t = cy - it.h / 2, b = cy + it.h / 2;
        const right = { l: it.icon.r + 5, r: it.icon.r + 5 + it.w, t, b };
        const left = { l: it.icon.l - 5 - it.w, r: it.icon.l - 5, t, b };
        const below = it.foot && { l: it.foot[0] - it.w / 2, r: it.foot[0] + it.w / 2, t: it.foot[1] + 4, b: it.foot[1] + 4 + it.h };
        const above = it.foot && { l: it.foot[0] - it.w / 2, r: it.foot[0] + it.w / 2, t: it.icon.t - 4 - it.h, b: it.icon.t - 4 };
        const places = it.own ?? (below && above ? [right, left, below, above] : [right, left]);
        let side: Box | null = places.find((q) => open(q) && !under(q, it.el).length) ?? null;
        if (!side && it.pri >= 70) {
          // a badge that shrinks costs little, that of an open event more; most is what would hide the text or another name
          const minor = (i: { pin: boolean; pri: number }) => i.pin && i.pri < it.pri;
          const cost = (q: Box) => under(q, it.el).reduce((s, i) => s + (minor(i) ? (i.pri < 80 ? 1 : 50) : 20 + area(q, i.b)), inside(q) ? 0 : 1e5)
            + placed.reduce((s, p) => s + (overlaps(q, p, 4, 2) ? 20 + area(q, p) : 0), 0) + solid.reduce((s, p) => s + (overlaps(q, p, 3, 2) ? 20 + area(q, p) * 3 : 0), 0);
          side = places.map((q) => ({ q, c: cost(q) })).sort((u, v) => u.c - v.c)[0].q;
          for (const i of under(side, it.el)) if (minor(i)) { i.el.classList.add('mk-dot'); dots.add(i.el); }
          it.el.style.zIndex = String(Math.max(it.pri, 95));
        }
        if (it.own && it.moves && side) { const [dx, dy] = it.moves[it.own.indexOf(side)]; it.el.style.setProperty('--dx', `${dx.toFixed(1)}px`); it.el.style.setProperty('--dy', `${dy.toFixed(1)}px`); }
        it.el.classList.toggle('mk-flip', side === left);
        it.el.classList.toggle('mk-below', side === below && !!below);
        it.el.classList.toggle('mk-above', side === above && !!above);
        it.el.classList.toggle('mk-crowded', !side);
        if (side) placed.push(side);
      }
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(run); };
    // a click may have folded or opened a card on the map
    let later = 0;
    const click = () => { clearTimeout(later); later = window.setTimeout(schedule, 80); };
    map.on('move', schedule);
    map.on('resize', schedule);
    window.addEventListener('click', click);
    schedule();
    return () => { map.off('move', schedule); map.off('resize', schedule); window.removeEventListener('click', click); clearTimeout(later); cancelAnimationFrame(raf); };
  }, [map, specs, labels]);
}

/** How far a name without an icon may move from its place, in pixels: a line lower or higher. */
const NUDGE: [number, number][] = [[0, 24], [0, -24]];
type Box = { l: number; r: number; t: number; b: number };
const overlaps = (a: Box, b: Box, mx: number, my: number) => a.l < b.r + mx && a.r + mx > b.l && a.t < b.b + my && a.b + my > b.t;
/** Size of the part two boxes share. */
const area = (a: Box, b: Box) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));

/** Which label wins when two overlap: the selection, then fires and alerts, then crews, then the rest. What was dismissed gives way to all of them. */
function labelPriority(id: string, el: HTMLElement, lab: HTMLElement | null) {
  if (el.classList.contains('mk-selected')) return 100;
  if (id === 'ignition') return 90;
  if (id.startsWith('wl-') || id.startsWith('salert-') || id.startsWith('sano-')) return el.querySelector('.pin-dead') ? 45 : 80;
  if (id.startsWith('zone-') && /no unit/.test(lab?.textContent ?? '')) return 70;
  if (id.startsWith('unit-') || id.startsWith('sunit') || id.startsWith('disp-')) return 60;
  if (id.startsWith('det-')) return 50;
  if (id.startsWith('zone-') || id.startsWith('asset-')) return 40;
  return 30;
}

/** covered: the 3D view lies over the map; labels: names beside the markers. */
export default function MapCanvas({ onHover, covered, labels }: { onHover: (cell: [number, number] | null) => void; covered: boolean; labels: boolean }) {
  const s = useStore();
  const { data, risks, base, overlays, mode, sim, plans, planId, anomalies, devices, selectedAnomalyId, selectedCell, selectedUnitId, mapRef } = s;
  const live = useSim();
  const simMode = mode === 'simulation';
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MLMap | null>(null);
  const clickRef = useRef<(cell: [number, number]) => void>(() => {});
  const hoverRef = useRef(onHover);
  hoverRef.current = onHover;
  // in the mapped Nilgiris the ground is the aerial picture; elsewhere it is drawn from the cells
  const [real] = useState(mapped);
  const fireRef = useRef<FireLayer | null>(null);
  // numbers of the animals' portraits; the list of species comes with the 3D code, so it is fetched apart
  const [faceOf, setFaceOf] = useState<((species: string | null) => number) | null>(null);
  useEffect(() => {
    let on = true;
    Promise.all([import('../../three/place'), import('../../nilgiris/species')]).then(([p, s]) => { if (on) setFaceOf(() => (name: string | null) => (name ? s.SPECIES.indexOf(p.speciesOf(name)) : -1)); }, () => {});
    return () => { on = false; };
  }, []);

  // ---------- create map once ----------
  useEffect(() => {
    if (!box.current) return;
    const m = new MLMap({
      container: box.current,
      style: STYLE,
      bounds: BOUNDS,
      fitBoundsOptions: { padding: 28 },
      attributionControl: false,
      maxPitch: 60,
      dragRotate: true,
      ...(real ? { maxBounds: PICTURE_BOUNDS, maxZoom: PICTURE_ZOOM } : {}),
    });
    m.on('load', () => {
      for (const id of ['det', 'tracks', 'ranges', 'zones', 'assets', 'lines', 'assign', 'coverage', 'sel', 'hover', 'hatch', 'simsat', 'simtracks', 'simroutes'])
        m.addSource(id, { type: 'geojson', data: EMPTY });
      m.addSource('frame', { type: 'geojson', data: studyFrame() });
      if (real) {
        // The aerial picture, and the chosen theme as a see-through layer over it.
        m.setPaintProperty('bg', 'background-color', '#131a10');
        m.addSource('theme', { type: 'image', coordinates: corners() });
        m.addLayer({ id: 'theme', type: 'raster', source: 'theme', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } });
        addAerial(m, 'theme');
      } else {
        // Surround: graticule and a soft shadow round the study area; one drawn image (theme colours shaded by the relief).
        m.addSource('graticule', { type: 'geojson', data: graticule() });
        m.addLayer({ id: 'graticule', type: 'line', source: 'graticule', paint: { 'line-color': '#8fc1ff', 'line-opacity': ['case', ['get', 'major'], 0.13, 0.05], 'line-width': ['case', ['get', 'major'], 0.8, 0.5] } });
        m.addLayer({ id: 'frame-shadow', type: 'line', source: 'frame', paint: { 'line-color': '#000000', 'line-opacity': 0.55, 'line-width': 26, 'line-blur': 22 } });
        m.addSource('base-img', { type: 'image', coordinates: gridCorners() });
        m.addLayer({ id: 'base-img', type: 'raster', source: 'base-img', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } });
      }
      m.addSource('contours', { type: 'geojson', data: EMPTY });
      m.addLayer({ id: 'contours', type: 'line', source: 'contours', layout: { 'line-join': 'round' }, paint: {
        'line-color': '#ece9e1', 'line-opacity': ['case', ['get', 'major'], real ? 0.38 : 0.24, real ? 0.18 : 0.1], 'line-width': ['case', ['get', 'major'], 0.9, 0.55],
      } });
      m.addLayer({ id: 'conf', type: 'line', source: 'hatch', paint: { 'line-color': '#0b1016', 'line-opacity': 0.5, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.7, 16, 1.6] } });
      m.addSource('cells', { type: 'geojson', data: cellGrid() });
      m.addLayer({ id: 'gridlines', type: 'line', source: 'cells', minzoom: 14.6, paint: { 'line-color': '#ffffff', 'line-opacity': 0.07, 'line-width': 0.6 } });
      // Fire: burnt ground, front and smoke, drawn by the graphics card (fireLayer.ts).
      fireRef.current = new FireLayer();
      m.addLayer(fireRef.current);
      m.addLayer({ id: 'coverage', type: 'fill', source: 'coverage', paint: { 'fill-color': C.mist, 'fill-opacity': 0.05 } });
      m.addLayer({ id: 'coverage-line', type: 'line', source: 'coverage', paint: { 'line-color': C.mist, 'line-opacity': 0.35, 'line-dasharray': [2, 3], 'line-width': 1 } });
      m.addLayer({ id: 'assets', type: 'line', source: 'assets', paint: { 'line-color': C.asset, 'line-width': 1.5, 'line-dasharray': [1, 2] } });
      m.addLayer({ id: 'zones', type: 'line', source: 'zones', paint: { 'line-color': ['case', ['get', 'uncovered'], C.red, '#c3cad0'], 'line-width': ['case', ['get', 'uncovered'], 2, 1.2], 'line-dasharray': [4, 3], 'line-opacity': 0.9 } });
      m.addLayer({ id: 'ranges', type: 'fill', source: 'ranges', paint: { 'fill-color': C.amber, 'fill-opacity': 0.08 } });
      m.addLayer({ id: 'ranges-line', type: 'line', source: 'ranges', paint: { 'line-color': C.amber, 'line-opacity': 0.6, 'line-dasharray': [2, 3], 'line-width': 1 } });
      m.addLayer({ id: 'tracks', type: 'line', source: 'tracks', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'sel'], 3.5, 2], 'line-opacity': ['case', ['get', 'dim'], 0.35, 0.95] } });
      m.addLayer({ id: 'assign', type: 'line', source: 'assign', paint: { 'line-color': C.mist, 'line-width': 1.2, 'line-dasharray': [2, 2], 'line-opacity': 0.7 } });
      m.addLayer({ id: 'det', type: 'line', source: 'det', paint: { 'line-color': '#f1f3f4', 'line-width': 1.3, 'line-dasharray': [3, 2], 'line-opacity': 0.85 } });
      m.addLayer({ id: 'simsat', type: 'line', source: 'simsat', paint: { 'line-color': '#f1f3f4', 'line-width': 1.3, 'line-dasharray': [3, 2], 'line-opacity': ['get', 'op'] } });
      m.addLayer({ id: 'simtracks', type: 'line', source: 'simtracks', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 2.5, 'line-opacity': 0.95 } });
      m.addLayer({ id: 'simroutes', type: 'line', source: 'simroutes', paint: { 'line-color': C.mist, 'line-width': 1.2, 'line-dasharray': [2, 2], 'line-opacity': 0.75 } });
      m.addLayer({ id: 'lines-edge', type: 'line', source: 'lines', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#0b1016', 'line-width': 6.5, 'line-opacity': 0.6 } });
      m.addLayer({ id: 'lines', type: 'line', source: 'lines', layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3, 'line-opacity': 1 } });
      m.addLayer({ id: 'hover', type: 'line', source: 'hover', paint: { 'line-color': '#ffffff', 'line-width': 1, 'line-opacity': 0.7 } });
      m.addLayer({ id: 'sel', type: 'line', source: 'sel', paint: { 'line-color': C.amber, 'line-width': 2 } });
      m.addLayer({ id: 'frame-edge', type: 'line', source: 'frame', paint: { 'line-color': '#eef2f6', 'line-opacity': 0.55, 'line-width': 1.2 } });
      m.resize();
      m.setPadding(freeInsets());
      m.fitBounds(BOUNDS, { padding: 28, duration: 0 });
      setMap(m);
    });
    let raf = 0;
    m.on('mousemove', (e) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const c = lngLatToCell(e.lngLat.lng, e.lngLat.lat);
        hoverRef.current(c ? [c.row, c.col] : null);
        const src = m.getSource('hover') as GeoJSONSource | undefined;
        src?.setData(c ? fc([feat({ type: 'Polygon', coordinates: [cellPolygon(c.row, c.col)] })]) : EMPTY);
      });
    });
    m.on('mouseout', () => { hoverRef.current(null); (m.getSource('hover') as GeoJSONSource | undefined)?.setData(EMPTY); });
    m.on('click', (e) => {
      const c = lngLatToCell(e.lngLat.lng, e.lngLat.lat);
      if (c) clickRef.current([c.row, c.col]);
    });
    mapRef.current = m;
    if (import.meta.env.DEV) Object.assign(window, { __pyra2d: m });
    return () => { mapRef.current = null; fireRef.current = null; m.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The camera: pages, panels and buttons name a place, the map goes there (look.ts).
  const under = useRef(covered);
  under.current = covered;
  useEffect(() => (map && box.current ? steer(map, box.current, () => under.current) : undefined), [map]);

  clickRef.current = useCellClick();

  const out = sim.output;
  // ---------- ground: the theme over the aerial picture, or the drawn image, and the hatching ----------
  const quiet = (mode === 'scenario' && !!out) || (simMode && !!live.engine); // fire on top: keep the theme faint
  useEffect(() => {
    if (!map) return;
    if (!real) {
      const img = composeBase(base, data.terrain, risks, base !== 'none' && quiet ? 0.3 : undefined);
      (map.getSource('base-img') as ImageSource | undefined)?.updateImage({ image: img, coordinates: gridCorners() });
      return;
    }
    map.setLayoutProperty('theme', 'visibility', base === 'none' ? 'none' : 'visible');
    if (base !== 'none') (map.getSource('theme') as ImageSource | undefined)?.updateImage({ image: themeImage(base, data.terrain, risks, quiet ? 0.5 : 1), coordinates: corners() });
  }, [map, real, base, data.terrain, risks, quiet]);
  useEffect(() => { if (map) (map.getSource('hatch') as GeoJSONSource).setData(hatchLines((i) => risks[i]?.confidence === 'low')); }, [map, risks]);
  useEffect(() => {
    if (!map) return;
    (map.getSource('contours') as GeoJSONSource | undefined)?.setData(contourLines(data.terrain));
  }, [map, data.terrain]);

  // ---------- overlay visibility ----------
  useEffect(() => {
    if (!map) return;
    const vis = (id: string, on: boolean) => map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    const mock = !simMode; // the simulation draws its own world; mock overlays would contradict it
    vis('conf', mock && overlays.has('confidence') && base === 'risk');
    vis('det', mock && overlays.has('detections'));
    vis('tracks', mock && overlays.has('wildlife'));
    vis('ranges', mock && overlays.has('wildlife'));
    vis('ranges-line', mock && overlays.has('wildlife'));
    vis('zones', mock && overlays.has('zones'));
    vis('assets', overlays.has('assets'));
    vis('assign', overlays.has('units') && mode === 'resources');
    vis('coverage', overlays.has('devices') && mode === 'wildlife');
    vis('coverage-line', overlays.has('devices') && mode === 'wildlife');
    // over the picture, height lines only where height is the subject
    vis('contours', !real || base === 'elevation' || base === 'slope');
    for (const id of ['lines', 'lines-edge']) vis(id, simMode || (mode === 'scenario' && !!out));
    for (const id of ['simsat', 'simtracks', 'simroutes']) vis(id, simMode);
  }, [map, real, base, overlays, mode, out, simMode, live.engine, data.terrain]);

  // ---------- live simulation layers ----------
  useEffect(() => {
    if (!map) return;
    const src = (id: string) => map.getSource(id) as GeoJSONSource;
    const f = live.frame, e = live.engine;
    if (!simMode || !f || !e) {
      for (const id of ['simsat', 'simtracks', 'simroutes']) src(id).setData(EMPTY);
      if (simMode) { src('lines').setData(EMPTY); fireRef.current?.set(null); }
      return;
    }
    fireRef.current?.set({ arrival: e.w.fire.arrival, stay: e.w.fire.burnMin, minute: f.t_min, from: f.weather.wind_from_deg, speed: f.weather.wind_speed_m_s, every: 0 });
    src('lines').setData(fc(lineFeatures(builtAt(e.w.dispatches, e.w.fire.lines, f.t_min), C.mist)));
    src('simsat').setData(fc(e.w.sat.filter((d) => d.tick <= f.tick).map((d) => feat(
      { type: 'Polygon', coordinates: [rectFromCells([[d.footprint[0], d.footprint[1]], [d.footprint[2], d.footprint[3]]])] },
      { op: f.tick - d.tick <= 6 ? 0.9 : 0.35 },
    ))));
    src('simtracks').setData(fc(f.anomalies.filter((a) => a.track.length > 1).map((a) => feat(
      { type: 'LineString', coordinates: a.track.map(([r, c]) => cellCenter(r, c)) },
      { color: a.state === 'dismissed' ? C.dim : STATE[a.state].color },
    ))));
    src('simroutes').setData(fc(f.units.filter((u) => u.phase === 'en_route' && u.target).map((u) => feat(
      { type: 'LineString', coordinates: [cellCenter(u.row, u.col), cellCenter(u.target![0], u.target![1])] },
    ))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, simMode, live.frame, live.engine, live.version]);

  // ---------- scenario: the predicted fire at the playback minute ----------
  useEffect(() => {
    if (!map || simMode) return;
    if (mode !== 'scenario' || !out) { fireRef.current?.set(null); return; }
    const m = sim.minute, both = sim.view === 'difference', first = both || sim.view === 'baseline' ? out.baseline : out.optimised;
    fireRef.current?.set({
      arrival: first.arrival, stay: new Float32Array(data.terrain.length).fill(FRONT_MIN), other: both ? out.optimised.arrival : null, minute: m,
      from: sim.params.wind_from_deg, speed: sim.params.wind_speed_m_s, every: 60,
    });
    (map.getSource('lines') as GeoJSONSource).setData(fc((both ? [out.baseline, out.optimised] : [first]).flatMap((st) => lineFeatures(builtAt(st.dispatch, null, m), st.strategy === 'optimised' ? C.mist : '#e8eaec'))));
  }, [map, simMode, mode, out, sim.minute, sim.view, sim.params, data.terrain.length]);
  useEffect(() => { fireRef.current?.cover(covered); }, [map, covered]);

  // ---------- vector overlays ----------
  const plan = plans.find((p) => p.id === planId)!;
  useEffect(() => {
    if (!map) return;
    (map.getSource('det') as GeoJSONSource).setData(fc(data.detections.map((d) => {
      // ~1 km footprint: draw the satellite pixel footprint, not a point
      const half = Math.round((d.scan_km * 1000) / GRID.cellMeters / 2);
      return feat({ type: 'Polygon', coordinates: [rectFromCells([[d.row - half, d.col - half], [d.row + half - 1, d.col + half - 1]])] });
    })));
    (map.getSource('tracks') as GeoJSONSource).setData(fc(anomalies.map((a) => feat(
      { type: 'LineString', coordinates: a.track.map(([r, c]) => cellCenter(r, c)) },
      { color: a.state === 'dismissed' ? C.dim : STATE[a.state].color, sel: a.id === selectedAnomalyId, dim: a.state === 'dismissed' },
    ))));
    const selA = anomalies.find((a) => a.id === selectedAnomalyId);
    (map.getSource('ranges') as GeoJSONSource).setData(selA
      ? fc([feat({ type: 'Polygon', coordinates: [[...selA.baseline_range, selA.baseline_range[0]].map(([r, c]) => cellCenter(r, c))] })])
      : EMPTY);
    (map.getSource('zones') as GeoJSONSource).setData(fc(data.zones.map((z) =>
      feat({ type: 'Polygon', coordinates: [rectFromCells(z.cells)] }, { uncovered: plan.uncovered_zone_ids.includes(z.id) }))));
    (map.getSource('assets') as GeoJSONSource).setData(fc(data.assets.map((a) => {
      const r = a.cells.reduce((s, c) => s + c[0], 0) / a.cells.length;
      const c = a.cells.reduce((s, x) => s + x[1], 0) / a.cells.length;
      const rad = Math.max(...a.cells.map((x) => Math.hypot(x[0] - r, x[1] - c))) + 0.8;
      return feat({ type: 'Polygon', coordinates: [circle([r, c], rad)] });
    })));
    (map.getSource('coverage') as GeoJSONSource).setData(fc(devices
      .filter((d) => d.kind === 'camera_trap' || d.kind === 'thermal_camera')
      .map((d) => feat({ type: 'Polygon', coordinates: [circle([d.row, d.col], d.kind === 'thermal_camera' ? 4 : 2.5)] }))));
    (map.getSource('assign') as GeoJSONSource).setData(fc(plan.assignments.map((a) => {
      const u = data.units.find((x) => x.id === a.unit_id)!;
      const z = data.zones.find((x) => x.id === a.zone_id)!;
      return feat({ type: 'LineString', coordinates: [cellCenter(u.row, u.col), cellCenter(z.center[0], z.center[1])] });
    })));
  }, [map, data, anomalies, selectedAnomalyId, plan, devices]);

  // ---------- selection ----------
  useEffect(() => {
    if (!map) return;
    const cell = mode === 'scenario' || simMode ? null : selectedCell;
    (map.getSource('sel') as GeoJSONSource).setData(cell ? fc([feat({ type: 'Polygon', coordinates: [cellPolygon(cell[0], cell[1])] })]) : EMPTY);
  }, [map, selectedCell, mode, simMode]);

  // ---------- HTML markers ----------
  const specs = useMemo<MarkerSpec[]>(() => {
    const list: MarkerSpec[] = [];
    const showLabels = mode !== 'control';
    if (simMode) {
      const f = live.frame;
      const t = f?.t_min ?? -1;
      const cams: CameraView[] = f?.cameras ?? live.inputs.devices.map((d) => ({ id: d.id, kind: d.kind, row: d.row, col: d.col, status: d.status, sampling: 'normal', saw: null }));
      for (const c of cams) {
        const saw = c.saw && c.saw !== 'clear' ? SAW_LABEL[c.saw] : null;
        list.push({
          id: `scam-${c.id}`, lngLat: cellCenter(c.row, c.col),
          html: `${cameraPin(c, saw?.color)}<span class="mk-label"${saw ? ` style="color:${saw.color}"` : ''}>${c.id}${saw ? `, ${saw.text}` : c.sampling !== 'normal' ? ', closer look' : c.status === 'offline' || c.status === 'no_response' ? `, ${DEVICE_STATUS[c.status].label.toLowerCase()}` : ''}</span>`,
          className: `mk-up mk-up-small ${saw || c.sampling !== 'normal' ? '' : 'mk-hide-label'}`,
        });
      }
      if (live.showTruth) {
        for (const g of live.config.ignitions) {
          if (f && g.at_min > t) continue;
          list.push({
            id: `sign-${g.row}-${g.col}`, lngLat: cellCenter(g.row, g.col),
            html: `${iconPin('fire', C.red, { ring: f ? undefined : 'dashed' })}<span class="mk-label">${f ? 'Fire start (truth)' : `Fire start planned at T+${g.at_min} min`}</span>`,
            className: 'mk-up',
          });
        }
        for (const [i, d] of live.config.disturbances.entries()) {
          if (f && (t < d.at_min || t >= d.at_min + d.duration_min)) continue;
          list.push({
            id: `sdist-${i}`, lngLat: cellCenter(d.row, d.col),
            html: `${d.kind === 'human' ? iconPin('people', C.lichen) : d.kind === 'predator' ? iconPin('paw', C.lichen) : `<span style="width:12px;height:12px;border-radius:50%;border:2px dashed ${C.lichen}"></span>`}<span class="mk-label">${d.kind === 'human' ? 'People' : d.kind === 'predator' ? 'Predator' : 'Storm'} (truth)${f ? '' : ` at T+${d.at_min} min`}</span>`,
            className: d.kind === 'human' || d.kind === 'predator' ? 'mk-up' : '',
          });
        }
        for (const h of f?.herds ?? []) {
          const col = HERD_STATE[h.state].color;
          list.push({
            id: `sherd-${h.id}`, lngLat: cellCenter(h.row, h.col),
            html: `${facePin(faceOf?.(h.species) ?? -1, col)}<span class="mk-label">${shortSpecies(h.species)} ×${h.group_size}, ${HERD_STATE[h.state].label.toLowerCase()}</span>`,
            className: 'mk-up',
          });
        }
      }
      for (const u of f?.units ?? []) {
        const col = u.failed ? C.red : PHASE[u.phase].color;
        const front = u.front && !u.failed ? f?.fronts.find((x) => x.id === u.front)?.label : undefined;
        list.push({
          id: `sunit-${u.id}`, lngLat: cellCenter(u.row, u.col),
          html: `${iconPin(UNIT_ICON[u.kind], col, { dead: u.failed || u.phase === 'unavailable' })}<span class="mk-label"${u.failed ? ` style="color:${col}"` : ''}>${u.name}, ${u.failed ? 'failed' : PHASE[u.phase].label.toLowerCase()}${front ? `, ${front}` : ''}</span>`,
          className: `mk-up ${!u.failed && (u.phase === 'standby' || u.phase === 'unavailable') ? 'mk-hide-label' : ''}`,
        });
      }
      // Separate reported fires the planner works on (only worth labelling once there are two).
      for (const fr of (f?.fronts.length ?? 0) > 1 ? f!.fronts : []) {
        list.push({
          id: `sfront-${fr.id}`, lngLat: cellCenter(fr.centroid[0], fr.centroid[1]),
          html: `<svg width="12" height="12" viewBox="0 0 12 12"><path d="M6 1 L11 6 L6 11 L1 6 Z" fill="none" stroke="${C.orange}" stroke-width="1.5"/></svg><span class="mk-label" style="color:${C.orange}">${fr.label}, ${fr.units.length ? `${fr.units.length} unit${fr.units.length > 1 ? 's' : ''}` : 'no units'}</span>`,
        });
      }
      for (const a of f?.anomalies ?? []) {
        const head = a.track[a.track.length - 1] ?? [a.location.row, a.location.col];
        const col = a.state === 'dismissed' ? C.dim : STATE[a.state].color;
        list.push({
          id: `sano-${a.id}`, lngLat: cellCenter(head[0], head[1]),
          html: `${facePin(faceOf?.(a.species) ?? -1, col, { dead: a.state === 'dismissed' })}<span class="mk-label">${a.id}, ${STATE[a.state].label}</span>`,
          className: 'mk-up',
        });
      }
      for (const a of f?.alerts ?? []) {
        const st = ALERT_STATE[a.state];
        list.push({
          id: `salert-${a.id}`, lngLat: cellCenter(a.row, a.col),
          html: `${iconPin('fire', st.color, { dead: a.state === 'dismissed' })}<span class="mk-label">${a.id}, ${st.label}</span>`,
          className: 'mk-up',
          onClick: () => s.flyToCell(a.row, a.col, 13.6),
        });
      }
    }
    if (overlays.has('devices') && !simMode) {
      for (const d of devices) list.push({
        id: `dev-${d.id}`, lngLat: cellCenter(d.row, d.col),
        html: `${cameraPin(d)}<span class="mk-label">${d.id}${d.sampling === 'requested' ? ', closer look requested (simulated)' : d.sampling === 'elevated' ? ', sampling more often' : ''}</span>`,
        className: `mk-up mk-up-small ${showLabels ? '' : 'mk-hide-label'}`,
      });
    }
    if (overlays.has('units') && !simMode) {
      for (const u of data.units) {
        const asg = plan.assignments.find((a) => a.unit_id === u.id);
        const col = UNIT_STATUS[u.status].color;
        list.push({
          id: `unit-${u.id}`, lngLat: cellCenter(u.row, u.col),
          html: `${iconPin(UNIT_ICON[u.kind], col, { dead: u.status === 'unavailable' })}<span class="mk-label">${u.name}${asg && mode === 'resources' ? ` to ${asg.zone_id} in ${asg.eta_min} min` : `, ${UNIT_STATUS[u.status].label.toLowerCase()}`}</span>`,
          className: `mk-up ${u.id === selectedUnitId ? 'mk-selected' : ''} ${showLabels ? '' : 'mk-hide-label'}`,
          onClick: () => { s.setSelectedUnitId(u.id); if (mode !== 'resources') s.setMode('resources'); },
        });
      }
    }
    if (overlays.has('detections') && !simMode) {
      for (const d of data.detections) list.push({
        id: `det-${d.id}`, lngLat: cellCenter(d.row, d.col),
        html: `${iconPin('satellite', C.orange)}<span class="mk-label">Detection ${d.confidence_pct}%, ~1 km footprint</span>`,
        className: `mk-up ${showLabels || d.confidence_pct > 50 ? '' : 'mk-hide-label'}`,
        onClick: () => s.setSelectedCell([d.row, d.col]),
      });
    }
    if (overlays.has('wildlife') && !simMode) {
      for (const a of anomalies) {
        const head = a.track[a.track.length - 1];
        const col = a.state === 'dismissed' ? C.dim : STATE[a.state].color;
        list.push({
          id: `wl-${a.id}`, lngLat: cellCenter(head[0], head[1]),
          html: `${facePin(faceOf?.(a.species) ?? -1, col, { dead: a.state === 'dismissed' })}<span class="mk-label">${a.id}, ${STATE[a.state].label}</span>`,
          className: `mk-up ${a.id === selectedAnomalyId ? 'mk-selected' : ''}`,
          onClick: () => { s.setSelectedAnomalyId(a.id); if (mode !== 'wildlife') s.setMode('wildlife'); },
        });
      }
    }
    if (overlays.has('zones') && !simMode) {
      for (const z of data.zones) {
        const unc = plan.uncovered_zone_ids.includes(z.id);
        if (!showLabels && !unc) continue;
        const rs = z.cells.map((c) => c[0]), cs = z.cells.map((c) => c[1]);
        list.push({
          id: `zone-${z.id}`, lngLat: cellCorner(Math.min(...rs), Math.min(...cs)), to: cellCorner(Math.max(...rs) + 1, Math.max(...cs) + 1),
          html: `<span class="mk-label" style="transform:translate(2px,-12px);${unc ? `color:#ff8a80;border-color:${C.red}` : ''}">${z.name}${unc ? ': no unit within 30 min' : ''}</span>`,
        });
      }
    }
    if (overlays.has('assets')) {
      for (const a of data.assets) {
        const r = Math.min(...a.cells.map((c) => c[0]));
        const c = a.cells.reduce((sum, x) => sum + x[1], 0) / a.cells.length;
        list.push({ id: `asset-${a.id}`, lngLat: cellCenter(r - 1.5, c - 2), html: `<span class="mk-label" style="color:${C.asset}">${a.name}</span>` });
      }
    }
    if (mode === 'scenario') {
      const [r, c] = sim.params.ignition;
      list.push({
        id: 'ignition', lngLat: cellCenter(r, c),
        html: `${iconPin('fire', C.red)}<span class="mk-label">Ignition at ${r}, ${c}</span>`,
        className: 'mk-up',
      });
      if (sim.output) {
        const strategies = sim.view === 'difference' ? [] : [sim.view === 'baseline' ? sim.output!.baseline : sim.output!.optimised];
        for (const st of strategies) for (const d of st.dispatch) list.push({
          id: `disp-${st.strategy}-${d.unit_id}`, lngLat: cellCenter(d.target[0], d.target[1]),
          html: `<span class="mk-label" style="transform:translateY(14px);color:${st.strategy === 'optimised' ? C.mist : C.ink}">${d.unit_id} builds a line from ${Math.round(d.arrival_min)} min</span>`,
        });
      }
    }
    return list;
  }, [mode, overlays, devices, data, plan, anomalies, selectedAnomalyId, selectedUnitId, sim.params.ignition, sim.output, sim.view, s, simMode, live.frame, live.showTruth, live.config, live.inputs, live.version, faceOf]);

  useMarkers(map, specs, labels);

  // Where a page opens, in 2D and in 3D: with the whole study area, the Wildlife page at the selected animals, the Scenario lab at
  // the ground its fire burns once it has run. A place that a panel has just named stays.
  const page = useRef<string | null>(null), chosen = mode === 'wildlife' ? selectedAnomalyId : null, run = mode === 'scenario' ? out : null;
  useEffect(() => {
    if (mode === 'data') return;
    const opens = page.current !== null && page.current !== mode, a = chosen ? anomalies.find((x) => x.id === chosen) : undefined;
    page.current = mode;
    if (a) { lookAt({ row: a.location.row, col: a.location.col, reach: 14 }); return; }
    if (run) {
      const burnt = (k: number) => run.baseline.arrival[k] <= sim.params.horizon_min || run.optimised.arrival[k] <= sim.params.horizon_min, fire = burningSpots(burnt, burnt, GRID.rows, GRID.cols)[0];
      if (fire) { lookAt(fire); return; }
    }
    if (opens && !justAsked()) lookAt(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, chosen, run]);

  return (
    <div
      ref={box}
      data-labels={labels ? 'on' : 'off'}
      // Inline position: maplibre-gl.css sets .maplibregl-map { position: relative }, which would beat a class.
      // isolation keeps the markers' z-index (set by the declutter) inside the map, under the panels and the 3D view.
      style={{ position: 'absolute', inset: 0, isolation: 'isolate', cursor: (mode === 'scenario' && sim.pickingIgnition) || (simMode && (live.pickingIgnition || live.pickingFire)) ? 'crosshair' : undefined }}
      aria-label="Study area map"
      role="region"
    />
  );
}

