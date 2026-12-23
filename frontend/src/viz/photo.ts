// The satellite photo of the study area: Copernicus Sentinel-2, 7 March 2021, cut on the app's own grid
// (EPSG:32643, 656000-662400 E, 1268500-1274900 N, 24 pixels per 100 m cell).
// It loads after the first paint. Until then, and for any other study area, the ground is painted from the
// data instead (viz/ground.ts), so nothing waits for it and nothing breaks without it.
import { GRID } from '../config';

export const PHOTO_CREDIT = 'Copernicus Sentinel-2, 7 March 2021';
const CENTRE: [number, number] = [76.45966, 11.50027];

let photo: ImageBitmap | null = null;
let heights: Int16Array | null = null;
let loading = false;
const waiting = new Set<() => void>();

/** The photo, or null while it loads or when it does not fit this study area. */
export const studyPhoto = () => photo;

/**
 * Heights that go with the photo: Copernicus DEM every 25 m, 257 x 257 points from edge to edge, north to south,
 * in decimetres. Null when they are not here; the 100 m heights of the data are used then.
 */
export const studyHeights = () => heights;

/** True while it is on its way. Painting the ground from data takes most of a second, so nobody should start on that meanwhile. */
export const studyPhotoPending = () => loading;

/** Resolves once it is known whether there is a photo. */
export function photoSettled(): Promise<void> {
  return loading ? new Promise((done) => { waiting.add(done); }) : Promise.resolve();
}

/** Satellite pictures of the country around the study area, widest first: lon/lat boxes that share its centre. */
export function surroundings() {
  const dir = `${import.meta.env.BASE_URL}earth/${Math.min(window.innerWidth, window.innerHeight) < 700 ? 'm/' : ''}`;
  return ([['wide', 0.9], ['mid', 0.178], ['near', 0.09]] as const).map(([id, h]) => {
    const [x, y] = CENTRE, w = x - h, e = x + h, n = y + h, s = y - h;
    return { id, url: `${dir}${id}.webp`, corners: [[w, n], [e, n], [e, s], [w, s]] as [[number, number], [number, number], [number, number], [number, number]] };
  });
}

/** Run `cb` once, when the photo has arrived or has failed to. Returns a function that cancels. */
export function onStudyPhoto(cb: () => void): () => void {
  if (photo) return () => {};
  waiting.add(cb);
  return () => { waiting.delete(cb); };
}

/** Load it if the area on screen is the one in the picture. `real` is false for the generated demo landscape. */
export async function loadStudyPhoto(real: boolean) {
  const fits = real && GRID.rows === 64 && GRID.cols === 64 && GRID.cellMeters === 100
    && Math.abs(GRID.center[0] - CENTRE[0]) < 0.001 && Math.abs(GRID.center[1] - CENTRE[1]) < 0.001;
  if (!fits || photo) return;
  const small = Math.min(window.innerWidth, window.innerHeight) < 700;
  loading = true;
  try {
    const get = async (f: string) => { const r = await fetch(`${import.meta.env.BASE_URL}earth/${f}`); if (!r.ok) throw new Error(`${f} ${r.status}`); return r; };
    const fine = get('study-heights.bin').then((r) => r.arrayBuffer()).then((b) => { if (b.byteLength === 257 * 257 * 2) heights = new Int16Array(b); }).catch(() => {});
    const pic = await createImageBitmap(await (await get(`${small ? 'm/' : ''}study.webp`)).blob());
    await fine;
    photo = pic;
  } catch (e) {
    console.warn('[map] the satellite photo did not load; using the painted ground', e);
  }
  loading = false;
  const list = [...waiting];
  waiting.clear();
  list.forEach((f) => f());
}
