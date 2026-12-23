import { useEffect, useMemo, useRef, useState } from 'react';
import { Map as MLMap, Marker, ScaleControl, setWorkerUrl, type GeoJSONSource, type StyleSpecification, type ExpressionSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { useStore } from '../../state/store';
import { BOUNDS, cellCenter, cellCorner, cellPolygon, lngLatToCell } from '../../utils/geo';
import { C, DEVICE_STATUS, ELEVATION_STOPS, elevationRange, LANDCOVER_COLOR, RISK_COLOR, STATE, UNIT_STATUS } from '../../theme';
import { GRID } from '../../config';
import type { Device } from '../../types';
import { useSim } from '../../sim/SimProvider';
import { ALERT_STATE, HERD_STATE, PHASE } from '../../modes/Simulation';
import type { CameraView } from '../../sim/types';
import { shortSpecies } from '../../sim/world';

setWorkerUrl(workerUrl);

const NEVER = 1e9;
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] };

const STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0b0e0c' } }],
};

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

const THEME_PAINT: Record<string, { color: ExpressionSpecification | string; opacity: number }> = {
  risk: { color: ['match', ['get', 'risk'], 'low', RISK_COLOR.low, 'moderate', RISK_COLOR.moderate, 'high', RISK_COLOR.high, RISK_COLOR.critical], opacity: 0.5 },
  landcover: { color: ['match', ['get', 'lc'], ...Object.entries(LANDCOVER_COLOR).flat(), '#555'] as unknown as ExpressionSpecification, opacity: 0.62 },
  slope: { color: ['interpolate', ['linear'], ['get', 'slope'], 0, '#16222c', 10, '#3b5568', 20, '#8aa3b5', 30, '#e8eef2'], opacity: 0.6 },
  moisture: { color: ['interpolate', ['linear'], ['get', 'moist'], 0.07, '#5a4630', 0.14, '#5a6a64', 0.22, '#3f7fb5', 0.34, '#8cc4f0'], opacity: 0.6 },
};

/** Elevation colours stretched over the study area's own elevation range. */
function elevationPaint(terrain: { elevation_m: number }[]): { color: ExpressionSpecification; opacity: number } {
  const [lo, hi] = elevationRange(terrain);
  const stops = ELEVATION_STOPS.flatMap((c, i) => [lo + ((hi - lo) * i) / (ELEVATION_STOPS.length - 1), c]);
  return { color: ['interpolate', ['linear'], ['get', 'elev'], ...stops] as unknown as ExpressionSpecification, opacity: 0.62 };
}

function deviceShape(d: Device) {
  const col = DEVICE_STATUS[d.status].color;
  const hollow = d.status === 'offline';
  const ring = d.sampling === 'requested'
    ? `<span style="position:absolute;inset:-5px;border:1px dashed ${C.cyan};border-radius:${d.kind.includes('camera') ? '3px' : '50%'}"></span>`
    : d.sampling === 'elevated' ? `<span style="position:absolute;inset:-5px;border:1px solid ${C.cyan};border-radius:${d.kind.includes('camera') ? '3px' : '50%'}"></span>` : '';
  const base = `position:relative;display:inline-block;width:12px;height:12px;border:2px solid ${col};background:${hollow ? 'transparent' : 'rgba(15,17,19,.85)'};`;
  switch (d.kind) {
    case 'camera_trap': return `<span style="${base}border-radius:2px">${ring}</span>`;
    case 'thermal_camera': return `<span style="${base}border-radius:2px">${ring}<span style="position:absolute;inset:2px;background:${col}"></span></span>`;
  }
}

const SAW_LABEL: Record<NonNullable<CameraView['saw']>, { text: string; color: string }> = {
  species: { text: 'animals', color: C.amber },
  fire_sign: { text: 'possible smoke', color: C.orange },
  hot_spot: { text: 'hot spot', color: C.orange },
  object: { text: 'people or vehicle', color: C.model },
  clear: { text: 'nothing', color: C.dim },
};

function simCameraShape(c: CameraView) {
  const col = DEVICE_STATUS[c.status].color;
  const hollow = c.status === 'offline';
  const ring = c.sampling === 'elevated' || c.sampling === 'requested'
    ? `<span style="position:absolute;inset:-5px;border:1px ${c.sampling === 'requested' ? 'dashed' : 'solid'} ${C.cyan};border-radius:3px"></span>` : '';
  const flash = c.saw && c.saw !== 'clear'
    ? `<span style="position:absolute;inset:-9px;border:2px solid ${SAW_LABEL[c.saw].color};border-radius:4px;opacity:.9"></span>` : '';
  const fill = c.kind === 'thermal_camera' ? `<span style="position:absolute;inset:2px;background:${col}"></span>` : '';
  return `<span style="position:relative;display:inline-block;width:12px;height:12px;border:2px solid ${col};border-radius:2px;background:${hollow ? 'transparent' : 'rgba(15,17,19,.85)'}">${ring}${flash}${fill}</span>`;
}

interface MarkerSpec { id: string; lngLat: [number, number]; html: string; className?: string; onClick?: () => void; }

function useMarkers(map: MLMap | null, specs: MarkerSpec[]) {
  const store = useRef(new Map<string, Marker>());
  const handlers = useRef(new Map<string, (() => void) | undefined>());
  useEffect(() => {
    if (!map) return;
    const seen = new Set<string>();
    for (const s of specs) {
      seen.add(s.id);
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
}

export default function MapCanvas({ onHover }: { onHover: (cell: [number, number] | null) => void }) {
  const s = useStore();
  const { data, risks, base, overlays, mode, sim, plans, planId, anomalies, devices, selectedAnomalyId, selectedCell, selectedUnitId, mapRef } = s;
  const live = useSim();
  const simMode = mode === 'simulation';
  const box = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MLMap | null>(null);
  const clickRef = useRef<(cell: [number, number]) => void>(() => {});
  const hoverRef = useRef(onHover);
  hoverRef.current = onHover;

  const gridGeoms = useMemo(() => data.terrain.map((c) => ({ type: 'Polygon' as const, coordinates: [cellPolygon(c.row, c.col)] })), [data]);

  // ---------- create map once ----------
  useEffect(() => {
    if (!box.current) return;
    const m = new MLMap({
      container: box.current,
      style: STYLE,
      bounds: BOUNDS,
      fitBoundsOptions: { padding: 60 },
      attributionControl: false,
      maxPitch: 60,
      dragRotate: true,
    });
    m.addControl(new ScaleControl({ unit: 'metric', maxWidth: 110 }), 'bottom-right');
    m.on('load', () => {
      const hatch = new Uint8Array(8 * 8 * 4);
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const on = (x + y) % 8 < 2;
        const i = (y * 8 + x) * 4;
        hatch[i] = 10; hatch[i + 1] = 12; hatch[i + 2] = 14; hatch[i + 3] = on ? 200 : 0;
      }
      m.addImage('hatch', { width: 8, height: 8, data: hatch });
      for (const id of ['grid', 'det', 'tracks', 'ranges', 'zones', 'assets', 'lines', 'assign', 'coverage', 'sel', 'hover', 'simfire', 'simsat', 'simtracks', 'simroutes'])
        m.addSource(id, { type: 'geojson', data: EMPTY });
      m.addLayer({ id: 'shade', type: 'fill', source: 'grid', paint: { 'fill-color': ['interpolate', ['linear'], ['get', 'shade'], 0, '#0b0e0c', 0.55, '#1f2620', 1, '#3b463c'], 'fill-antialias': false } });
      m.addLayer({ id: 'theme', type: 'fill', source: 'grid', paint: { 'fill-color': '#000', 'fill-opacity': 0.5, 'fill-antialias': false } });
      m.addLayer({ id: 'spread', type: 'fill', source: 'grid', filter: ['<=', ['get', 'arrO'], -1], paint: { 'fill-color': C.orange, 'fill-opacity': 0.78, 'fill-antialias': false } });
      m.addLayer({ id: 'simfire', type: 'fill', source: 'simfire', paint: {
        'fill-color': ['match', ['get', 'st'], 1, '#ff5a2a', 2, '#4a2a1e', C.cyan],
        'fill-opacity': ['match', ['get', 'st'], 1, 0.88, 2, 0.82, 0.95], 'fill-antialias': false,
      } });
      m.addLayer({ id: 'conf', type: 'fill', source: 'grid', filter: ['==', ['get', 'conf'], 'low'], paint: { 'fill-pattern': 'hatch', 'fill-opacity': 0.85 } });
      m.addLayer({ id: 'gridlines', type: 'line', source: 'grid', minzoom: 14.6, paint: { 'line-color': '#ffffff', 'line-opacity': 0.05, 'line-width': 0.5 } });
      m.addLayer({ id: 'coverage', type: 'fill', source: 'coverage', paint: { 'fill-color': C.cyan, 'fill-opacity': 0.05 } });
      m.addLayer({ id: 'coverage-line', type: 'line', source: 'coverage', paint: { 'line-color': C.cyan, 'line-opacity': 0.35, 'line-dasharray': [2, 3], 'line-width': 1 } });
      m.addLayer({ id: 'assets', type: 'line', source: 'assets', paint: { 'line-color': C.asset, 'line-width': 1.5, 'line-dasharray': [1, 2] } });
      m.addLayer({ id: 'zones', type: 'line', source: 'zones', paint: { 'line-color': ['case', ['get', 'uncovered'], C.red, '#c3cad0'], 'line-width': ['case', ['get', 'uncovered'], 2, 1.2], 'line-dasharray': [4, 3], 'line-opacity': 0.9 } });
      m.addLayer({ id: 'ranges', type: 'fill', source: 'ranges', paint: { 'fill-color': C.amber, 'fill-opacity': 0.08 } });
      m.addLayer({ id: 'ranges-line', type: 'line', source: 'ranges', paint: { 'line-color': C.amber, 'line-opacity': 0.6, 'line-dasharray': [2, 3], 'line-width': 1 } });
      m.addLayer({ id: 'tracks', type: 'line', source: 'tracks', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'sel'], 3.5, 2], 'line-opacity': ['case', ['get', 'dim'], 0.35, 0.95] } });
      m.addLayer({ id: 'assign', type: 'line', source: 'assign', paint: { 'line-color': C.cyan, 'line-width': 1.2, 'line-dasharray': [2, 2], 'line-opacity': 0.7 } });
      m.addLayer({ id: 'det', type: 'line', source: 'det', paint: { 'line-color': '#f1f3f4', 'line-width': 1.3, 'line-dasharray': [3, 2], 'line-opacity': 0.85 } });
      m.addLayer({ id: 'simsat', type: 'line', source: 'simsat', paint: { 'line-color': '#f1f3f4', 'line-width': 1.3, 'line-dasharray': [3, 2], 'line-opacity': ['get', 'op'] } });
      m.addLayer({ id: 'simtracks', type: 'line', source: 'simtracks', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 2.5, 'line-opacity': 0.95 } });
      m.addLayer({ id: 'simroutes', type: 'line', source: 'simroutes', paint: { 'line-color': C.cyan, 'line-width': 1.2, 'line-dasharray': [2, 2], 'line-opacity': 0.75 } });
      m.addLayer({ id: 'lines', type: 'line', source: 'lines', layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 4, 'line-opacity': 0.95 } });
      m.addLayer({ id: 'hover', type: 'line', source: 'hover', paint: { 'line-color': '#ffffff', 'line-width': 1, 'line-opacity': 0.7 } });
      m.addLayer({ id: 'sel', type: 'line', source: 'sel', paint: { 'line-color': C.amber, 'line-width': 2 } });
      m.resize();
      m.fitBounds(BOUNDS, { padding: { top: 64, bottom: 40, left: 40, right: 40 }, duration: 0 });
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
    return () => { mapRef.current = null; m.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Resize when the surrounding layout changes.
  useEffect(() => {
    if (!map || !box.current) return;
    // Keep the study area framed while the layout settles, until the user moves the map.
    let userMoved = false;
    const mark = (e: { originalEvent?: unknown }) => { if (e.originalEvent) userMoved = true; };
    map.on('movestart', mark);
    const ro = new ResizeObserver(() => {
      map.resize();
      if (!userMoved) map.fitBounds(BOUNDS, { padding: { top: 64, bottom: 40, left: 40, right: 40 }, duration: 0 });
    });
    ro.observe(box.current);
    return () => { ro.disconnect(); map.off('movestart', mark); };
  }, [map]);

  clickRef.current = (cell) => {
    if (simMode && live.pickingFire) {
      const lc = data.terrain[cell[0] * GRID.cols + cell[1]].land_cover;
      if (lc === 'water' || lc === 'built' || lc === 'bare') { s.toast(`Cell ${cell[0]}, ${cell[1]} is ${lc} and cannot burn. Pick vegetation.`, 'warn'); return; }
      live.setPickingFire(false);
      live.disrupt({ ignitions: [{ row: cell[0], col: cell[1] }], note: `New fire started by you at ${cell[0]}, ${cell[1]}` });
      return;
    }
    if (simMode && live.pickingIgnition) {
      const lc = data.terrain[cell[0] * GRID.cols + cell[1]].land_cover;
      if (lc === 'water' || lc === 'built' || lc === 'bare') { s.toast(`Cell ${cell[0]}, ${cell[1]} is ${lc} and cannot burn. Pick vegetation.`, 'warn'); return; }
      live.setSettings({ ignition: cell });
      live.setPickingIgnition(false);
      s.toast(`Fire start moved to cell ${cell[0]}, ${cell[1]}`, 'ok');
      return;
    }
    if (mode === 'scenario' && sim.pickingIgnition) {
      sim.setParams({ ignition: cell });
      sim.setPickingIgnition(false);
      s.toast(`Ignition set at cell ${cell[0]}, ${cell[1]}`, 'ok');
      return;
    }
    s.setSelectedCell(cell);
  };

  // ---------- grid properties ----------
  const out = sim.output;
  useEffect(() => {
    if (!map) return;
    const features = data.terrain.map((c, i) => feat(gridGeoms[i], {
      risk: risks[i].risk,
      conf: risks[i].confidence,
      lc: c.land_cover,
      elev: c.elevation_m,
      slope: c.slope_deg,
      moist: c.soil_moisture,
      shade: data.shade[i],
      arrB: out && isFinite(out.baseline.arrival[i]) ? out.baseline.arrival[i] : NEVER,
      arrO: out && isFinite(out.optimised.arrival[i]) ? out.optimised.arrival[i] : NEVER,
    }, i));
    (map.getSource('grid') as GeoJSONSource).setData(fc(features));
  }, [map, data, risks, gridGeoms, out]);

  // ---------- thematic layer + visibility ----------
  useEffect(() => {
    if (!map) return;
    if (base === 'none') map.setLayoutProperty('theme', 'visibility', 'none');
    else {
      map.setLayoutProperty('theme', 'visibility', 'visible');
      const paint = base === 'elevation' ? elevationPaint(data.terrain) : THEME_PAINT[base];
      map.setPaintProperty('theme', 'fill-color', paint.color);
      map.setPaintProperty('theme', 'fill-opacity', (mode === 'scenario' && out) || (simMode && live.engine) ? 0.3 : paint.opacity);
    }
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
    vis('spread', mode === 'scenario' && !!out);
    vis('lines', mode === 'scenario' && !!out);
    for (const id of ['simfire', 'simsat', 'simtracks', 'simroutes']) vis(id, simMode);
  }, [map, base, overlays, mode, out, simMode, live.engine, data.terrain]);

  // ---------- live simulation layers ----------
  useEffect(() => {
    if (!map) return;
    const src = (id: string) => map.getSource(id) as GeoJSONSource;
    const f = live.frame, e = live.engine;
    if (!simMode || !f || !e) {
      for (const id of ['simfire', 'simsat', 'simtracks', 'simroutes']) src(id).setData(EMPTY);
      return;
    }
    const st = e.fireStateAt(f.t_min);
    const cells: Feature[] = [];
    for (let k = 0; k < st.length; k++) if (st[k]) cells.push(feat(gridGeoms[k], { st: st[k] }));
    src('simfire').setData(fc(cells));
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
  }, [map, simMode, live.frame, live.engine, live.version, gridGeoms]);

  // ---------- scenario playback styling ----------
  useEffect(() => {
    if (!map || !out) return;
    const m = sim.minute;
    const horizon = sim.params.horizon_min;
    const ramp = (key: string): ExpressionSpecification => ['interpolate', ['linear'], ['get', key], 0, '#8f1d16', horizon * 0.25, C.red, horizon * 0.55, C.orange, horizon, '#e8c27a'];
    if (sim.view === 'difference') {
      map.setFilter('spread', ['any', ['<=', ['get', 'arrB'], m], ['<=', ['get', 'arrO'], m]]);
      map.setPaintProperty('spread', 'fill-color', ['case',
        ['all', ['<=', ['get', 'arrB'], m], ['>', ['get', 'arrO'], m]], '#6fbf73',
        ['all', ['<=', ['get', 'arrO'], m], ['>', ['get', 'arrB'], m]], '#ff6b5e',
        '#9a4a2c']);
    } else {
      const key = sim.view === 'baseline' ? 'arrB' : 'arrO';
      map.setFilter('spread', ['<=', ['get', key], m]);
      map.setPaintProperty('spread', 'fill-color', ramp(key));
    }
    const lineFeatures: Feature[] = [];
    const strategies = sim.view === 'difference' ? [out.baseline, out.optimised] : [sim.view === 'baseline' ? out.baseline : out.optimised];
    for (const st of strategies) {
      for (const d of st.dispatch) {
        const built = Math.min(d.half_len, Math.max(0, (m - d.arrival_min) / d.build_min_per_cell));
        if (m < d.arrival_min) continue;
        const a = (d.axis_deg * Math.PI) / 180;
        const ur = -Math.cos(a), uc = Math.sin(a);
        const p1 = cellCenter(d.target[0] - ur * Math.max(built, 0.4), d.target[1] - uc * Math.max(built, 0.4));
        const p2 = cellCenter(d.target[0] + ur * Math.max(built, 0.4), d.target[1] + uc * Math.max(built, 0.4));
        lineFeatures.push(feat({ type: 'LineString', coordinates: [p1, p2] }, { color: st.strategy === 'optimised' ? C.cyan : '#e8eaec' }));
      }
    }
    (map.getSource('lines') as GeoJSONSource).setData(fc(lineFeatures));
  }, [map, out, sim.minute, sim.view, sim.params.horizon_min]);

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
          html: `${simCameraShape(c)}<span class="mk-label"${saw ? ` style="color:${saw.color}"` : ''}>${c.id}${saw ? ` · ${saw.text}` : c.sampling !== 'normal' ? ' · closer look' : c.status === 'offline' || c.status === 'no_response' ? ` · ${DEVICE_STATUS[c.status].label.toLowerCase()}` : ''}</span>`,
          className: saw || c.sampling !== 'normal' ? '' : 'mk-hide-label',
        });
      }
      if (live.showTruth) {
        for (const g of live.config.ignitions) {
          if (f && g.at_min > t) continue;
          list.push({
            id: `sign-${g.row}-${g.col}`, lngLat: cellCenter(g.row, g.col),
            html: `<svg width="18" height="18" viewBox="0 0 18 18"><circle cx="9" cy="9" r="7" fill="rgba(15,17,19,.9)" stroke="${C.red}" stroke-width="2" ${f ? '' : 'stroke-dasharray="3 2"'}/><circle cx="9" cy="9" r="2.5" fill="${C.red}"/></svg><span class="mk-label" style="color:${C.red}">${f ? 'Ignition · truth' : `Fire start · planned T+${g.at_min} min`}</span>`,
          });
        }
        for (const [i, d] of live.config.disturbances.entries()) {
          if (f && (t < d.at_min || t >= d.at_min + d.duration_min)) continue;
          list.push({
            id: `sdist-${i}`, lngLat: cellCenter(d.row, d.col),
            html: `<span style="width:12px;height:12px;border-radius:50%;border:2px dashed ${C.model}"></span><span class="mk-label" style="color:${C.model}">${d.kind === 'human' ? 'People' : d.kind === 'predator' ? 'Predator' : 'Storm'} · truth${f ? '' : ` · T+${d.at_min} min`}</span>`,
          });
        }
        for (const h of f?.herds ?? []) {
          const col = HERD_STATE[h.state].color;
          list.push({
            id: `sherd-${h.id}`, lngLat: cellCenter(h.row, h.col),
            html: `<svg width="16" height="16" viewBox="-8 -8 16 16" style="transform:rotate(${h.heading_deg}deg)"><path d="M0 -7 L5 5 L0 2 L-5 5 Z" fill="${col}" stroke="#0b0e0c" stroke-width="1"/></svg><span class="mk-label" style="color:${col}">${h.id} ${shortSpecies(h.species)} ×${h.group_size} · ${HERD_STATE[h.state].label.toLowerCase()}</span>`,
            className: h.state === 'normal' ? 'mk-hide-label' : '',
          });
        }
      }
      for (const u of f?.units ?? []) {
        const col = u.failed ? C.red : PHASE[u.phase].color;
        const front = u.front && !u.failed ? f?.fronts.find((x) => x.id === u.front)?.label : undefined;
        list.push({
          id: `sunit-${u.id}`, lngLat: cellCenter(u.row, u.col),
          html: `<svg width="14" height="14" viewBox="0 0 14 14"><path d="M7 1 L13 12 L1 12 Z" fill="${u.phase === 'unavailable' ? 'none' : col}" stroke="${col}" stroke-width="1.5"/>${u.failed ? '<path d="M3 4 L11 11 M11 4 L3 11" stroke="' + col + '" stroke-width="1.5"/>' : ''}</svg><span class="mk-label"${u.failed ? ` style="color:${col}"` : ''}>${u.name} · ${u.failed ? 'failed' : PHASE[u.phase].label.toLowerCase()}${front ? ` · ${front}` : ''}</span>`,
          className: !u.failed && (u.phase === 'standby' || u.phase === 'unavailable') ? 'mk-hide-label' : '',
        });
      }
      // Separate reported fires the planner works on (only worth labelling once there are two).
      for (const fr of (f?.fronts.length ?? 0) > 1 ? f!.fronts : []) {
        list.push({
          id: `sfront-${fr.id}`, lngLat: cellCenter(fr.centroid[0], fr.centroid[1]),
          html: `<svg width="12" height="12" viewBox="0 0 12 12"><path d="M6 1 L11 6 L6 11 L1 6 Z" fill="none" stroke="${C.orange}" stroke-width="1.5"/></svg><span class="mk-label" style="color:${C.orange}">${fr.label} · ${fr.units.length ? `${fr.units.length} unit${fr.units.length > 1 ? 's' : ''}` : 'no units'}</span>`,
        });
      }
      for (const a of f?.anomalies ?? []) {
        const head = a.track[a.track.length - 1] ?? [a.location.row, a.location.col];
        const col = a.state === 'dismissed' ? C.dim : STATE[a.state].color;
        list.push({
          id: `sano-${a.id}`, lngLat: cellCenter(head[0], head[1]),
          html: `<span style="width:12px;height:12px;border-radius:50%;background:${col};box-shadow:0 0 0 3px rgba(15,17,19,.85)"></span><span class="mk-label">${a.id} · ${STATE[a.state].label}</span>`,
        });
      }
      for (const a of f?.alerts ?? []) {
        const st = ALERT_STATE[a.state];
        list.push({
          id: `salert-${a.id}`, lngLat: cellCenter(a.row, a.col),
          html: `<svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 1 L15 8 L8 15 L1 8 Z" fill="${a.state === 'dismissed' ? 'none' : st.color}" stroke="${st.color}" stroke-width="1.5"/></svg><span class="mk-label" style="color:${st.color}">${a.id} · ${st.label}</span>`,
          onClick: () => s.flyToCell(a.row, a.col, 13.6),
        });
      }
    }
    if (overlays.has('devices') && !simMode) {
      for (const d of devices) list.push({
        id: `dev-${d.id}`, lngLat: cellCenter(d.row, d.col),
        html: `${deviceShape(d)}<span class="mk-label">${d.id}${d.sampling === 'requested' ? ' · requested (sim)' : d.sampling === 'elevated' ? ' · elevated' : ''}</span>`,
        className: showLabels ? '' : 'mk-hide-label',
      });
    }
    if (overlays.has('units') && !simMode) {
      for (const u of data.units) {
        const asg = plan.assignments.find((a) => a.unit_id === u.id);
        const col = UNIT_STATUS[u.status].color;
        list.push({
          id: `unit-${u.id}`, lngLat: cellCenter(u.row, u.col),
          html: `<svg width="14" height="14" viewBox="0 0 14 14"><path d="M7 1 L13 12 L1 12 Z" fill="${u.status === 'unavailable' ? 'none' : col}" stroke="${col}" stroke-width="1.5"/></svg><span class="mk-label">${u.id}${asg && mode === 'resources' ? ` → ${asg.zone_id} · ${asg.eta_min} min` : ` · ${UNIT_STATUS[u.status].label}`}</span>`,
          className: `${u.id === selectedUnitId ? 'mk-selected' : ''} ${showLabels ? '' : 'mk-hide-label'}`,
          onClick: () => { s.setSelectedUnitId(u.id); if (mode !== 'resources') s.setMode('resources'); },
        });
      }
    }
    if (overlays.has('detections') && !simMode) {
      for (const d of data.detections) list.push({
        id: `det-${d.id}`, lngLat: cellCenter(d.row, d.col),
        html: `<span style="width:9px;height:9px;border-radius:50%;background:${C.orange};border:1.5px solid #fff"></span><span class="mk-label">Detection ${d.confidence_pct}% · ~1 km</span>`,
        className: showLabels || d.confidence_pct > 50 ? '' : 'mk-hide-label',
        onClick: () => s.setSelectedCell([d.row, d.col]),
      });
    }
    if (overlays.has('wildlife') && !simMode) {
      for (const a of anomalies) {
        const head = a.track[a.track.length - 1];
        const col = a.state === 'dismissed' ? C.dim : STATE[a.state].color;
        list.push({
          id: `wl-${a.id}`, lngLat: cellCenter(head[0], head[1]),
          html: `<span style="width:12px;height:12px;border-radius:50%;background:${col};box-shadow:0 0 0 3px rgba(15,17,19,.85)"></span><span class="mk-label">${a.id} · ${STATE[a.state].label}</span>`,
          className: a.id === selectedAnomalyId ? 'mk-selected' : '',
          onClick: () => { s.setSelectedAnomalyId(a.id); if (mode !== 'wildlife') s.setMode('wildlife'); },
        });
      }
    }
    if (overlays.has('zones') && !simMode) {
      for (const z of data.zones) {
        const unc = plan.uncovered_zone_ids.includes(z.id);
        if (!showLabels && !unc) continue;
        const [r0, c0] = [Math.min(...z.cells.map((c) => c[0])), Math.min(...z.cells.map((c) => c[1]))];
        list.push({
          id: `zone-${z.id}`, lngLat: cellCorner(r0, c0),
          html: `<span class="mk-label" style="transform:translate(2px,-12px);${unc ? `color:#ff8a80;border-color:${C.red}` : ''}">${z.name}${unc ? ' · no unit within 30 min' : ''}</span>`,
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
        html: `<svg width="18" height="18" viewBox="0 0 18 18"><circle cx="9" cy="9" r="7" fill="rgba(15,17,19,.9)" stroke="${C.red}" stroke-width="2"/><circle cx="9" cy="9" r="2.5" fill="${C.red}"/></svg><span class="mk-label">Ignition · ${r}, ${c}</span>`,
      });
      if (sim.output) {
        const strategies = sim.view === 'difference' ? [] : [sim.view === 'baseline' ? sim.output!.baseline : sim.output!.optimised];
        for (const st of strategies) for (const d of st.dispatch) list.push({
          id: `disp-${st.strategy}-${d.unit_id}`, lngLat: cellCenter(d.target[0], d.target[1]),
          html: `<span class="mk-label" style="transform:translateY(14px);color:${st.strategy === 'optimised' ? C.cyan : C.ink}">${d.unit_id} · line from ${Math.round(d.arrival_min)} min</span>`,
        });
      }
    }
    return list;
  }, [mode, overlays, devices, data, plan, anomalies, selectedAnomalyId, selectedUnitId, sim.params.ignition, sim.output, sim.view, s, simMode, live.frame, live.showTruth, live.config, live.inputs, live.version]);

  useMarkers(map, specs);

  // Fly to the selected anomaly when it changes in wildlife mode.
  useEffect(() => {
    if (!map || mode !== 'wildlife' || !selectedAnomalyId) return;
    const a = anomalies.find((x) => x.id === selectedAnomalyId);
    if (a) map.easeTo({ center: cellCenter(a.location.row, a.location.col), zoom: Math.max(map.getZoom(), 13.4), duration: 700 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, selectedAnomalyId, mode]);

  return (
    <div
      ref={box}
      // Inline position: maplibre-gl.css sets .maplibregl-map { position: relative }, which would beat a class.
      style={{ position: 'absolute', inset: 0, cursor: (mode === 'scenario' && sim.pickingIgnition) || (simMode && (live.pickingIgnition || live.pickingFire)) ? 'crosshair' : undefined }}
      aria-label="Study area map"
      role="region"
    />
  );
}

