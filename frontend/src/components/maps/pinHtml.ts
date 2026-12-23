// Markers of the 2D map: the same round badges as in the 3D view (nilgiris/render/pins.ts), as HTML for MapLibre's markers.
// The tip of a badge stands on the place; .pin in index.css draws it.
import { ICONS, type Icon } from '../../nilgiris/render/pins';

/** The sheet of animal portraits: columns of equal squares. */
const FACE_COLUMNS = 10, FACE_ROWS = 5;

export interface PinLook {
  /** smaller, for cameras */
  small?: boolean;
  /** out of use: hollow and pale */
  dead?: boolean;
  /** ring round the badge: asked for a closer look (dashed), or looking more often */
  ring?: 'dashed' | 'solid';
  /** it has just seen something: colour of the ring */
  flash?: string;
}

const badge = (inner: string, colour: string, o: PinLook) =>
  `<span class="pin${o.small ? ' pin-small' : ''}${o.dead ? ' pin-dead' : ''}${o.ring ? ` pin-ring-${o.ring}` : ''}${o.flash ? ' pin-flash' : ''}" style="--pin:${colour}${o.flash ? `;--flash:${o.flash}` : ''}">${inner}</span>`;

export const iconPin = (icon: Icon, colour: string, o: PinLook = {}) =>
  badge(`<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon].map((d) => `<path d="${d}"/>`).join('')}</svg>`, colour, o);

/** face: number of the animal on the sheet; below 0 when it is not known (yet): a paw print. */
export function facePin(face: number, colour: string, o: PinLook = {}) {
  if (face < 0) return iconPin('paw', colour, o);
  const x = ((face % FACE_COLUMNS) / (FACE_COLUMNS - 1)) * 100, y = (Math.floor(face / FACE_COLUMNS) / (FACE_ROWS - 1)) * 100;
  return badge(`<i style="background-image:url(${import.meta.env.BASE_URL}nilgiris/faces.webp);background-size:${FACE_COLUMNS * 100}% ${FACE_ROWS * 100}%;background-position:${x.toFixed(3)}% ${y.toFixed(3)}%"></i>`, colour, o);
}
