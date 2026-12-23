// The picture under the 2D map: our own 3D landscape of the Nilgiris, photographed from straight above, tree by tree
// (how it was made: nilgiris_making_of). It is not a satellite photograph: trees, tea and houses stand where the land
// cover data has them, and the relief comes from the elevation model.
import type { Map as MLMap, RasterLayerSpecification } from 'maplibre-gl';
import { GRID } from '../../config';
import { cellCorner } from '../../utils/geo';

export const aerialUrl = (name: string) => `${import.meta.env.BASE_URL}nilgiris/aerial/${name}.webp`;

export type Corners = [[number, number], [number, number], [number, number], [number, number]];
/** Corners of the study area, widened by a number of cells on every side: north-west, north-east, south-east, south-west. */
export const corners = (out = 0): Corners => [cellCorner(-out, -out), cellCorner(-out, GRID.cols + out), cellCorner(GRID.rows + out, GRID.cols + out), cellCorner(GRID.rows + out, -out)];

/** Cells of 100 m that the wider pictures show beyond the study area on every side. */
const AROUND = 96, FAR = 208;
/** The map stops at the edge of the widest picture (south-west and north-east corner). */
export const PICTURE_BOUNDS: [[number, number], [number, number]] = [cellCorner(GRID.rows + FAR, -FAR), cellCorner(-FAR, GRID.cols + FAR)];
/** Metres per pixel of the sharpest picture allow this much magnification. */
export const PICTURE_ZOOM = 17.2;

/** Zoom at which one screen pixel covers a number of metres at this latitude. */
const zoomAt = (metres: number) => Math.log2((40_075_016.686 * Math.cos((GRID.center[1] * Math.PI) / 180)) / (512 * metres));

/** Adds the pictures below the layer `before`: the widest and coarsest first, each sharper one over it as the map comes closer. */
export function addAerial(map: MLMap, before: string) {
  const dense = Math.log2(Math.min(3, window.devicePixelRatio || 1));
  const gl = map.getCanvas().getContext('webgl2'), room = gl ? (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) : 2048;
  // phones and small machines keep to the lighter pictures
  const light = Math.min(window.innerWidth, window.innerHeight) < 600 || ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) < 4 || room < 4096;
  const add = (id: string, file: string, out: number, paint: RasterLayerSpecification['paint'], below: string) => {
    map.addSource(id, { type: 'image', url: aerialUrl(file), coordinates: corners(out) });
    map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear', ...paint } }, below);
  };
  // the land around is dimmed a little, so that the study area stands out without a hard edge
  const outside = { 'raster-saturation': -0.22, 'raster-brightness-max': 0.66 } as const;
  add('far', 'far_2560', FAR, outside, before);
  add('around', light ? 'around_1536' : 'around_3072', AROUND, outside, before);
  add('study-s', 'study_1024', 0, { 'raster-brightness-max': 0.92 }, before);
  const come = (metres: number, bright = 0.92): RasterLayerSpecification['paint'] => { const z = zoomAt(metres) - dense; return { 'raster-brightness-max': bright, 'raster-opacity': ['interpolate', ['linear'], ['zoom'], z - 0.35, 0, z + 0.1, 1] }; };
  add('study-m', 'study_2048', 0, come(5.4), before);
  if (light) return;
  // 4096 pixels: single trees. Fetched when someone comes close enough to see them.
  const near = zoomAt(2.6) - dense;
  const sharpen = () => {
    if (map.getZoom() < near - 0.6) return;
    map.off('zoom', sharpen);
    if (!map.getSource('study-l')) add('study-l', 'study_4096', 0, come(2.6), before);
  };
  map.on('zoom', sharpen);
  sharpen();
}

/** A picture as an image element, once it has loaded; null when the file is missing. */
export function loadAerial(name: string): Promise<HTMLImageElement | null> {
  return new Promise((done) => { const i = new Image(); i.decoding = 'async'; i.onload = () => done(i); i.onerror = () => done(null); i.src = aerialUrl(name); });
}
