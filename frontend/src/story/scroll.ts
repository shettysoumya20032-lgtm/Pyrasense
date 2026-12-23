// Smooth scrolling for the story page, shared so a button can fly the page to a point.
import type Lenis from 'lenis';

let current: Lenis | null = null;
export const setLenis = (l: Lenis | null) => { current = l; };
/** How far the page is scrolled. Asking the browser for it can make it lay out the page first; the glide knows it anyway. */
export const scrollPos = () => (current ? current.scroll : window.scrollY);

/** Gathers speed over the first sixth of the way, cruises, and slows down over the last: a press on the button moves the page at once. */
const cruise = (t: number, a = 1 / 6) => { const v = 1 / (1 - a); return t < a ? (v * t * t) / (2 * a) : t > 1 - a ? 1 - (v * (1 - t) ** 2) / (2 * a) : v * (t - a / 2); };

/** Glide to a document position or element. Falls back to an instant jump when smooth scrolling is off (reduced motion). */
export function glideTo(to: number | HTMLElement, seconds = 1.1, offset = 0) {
  if (current) {
    current.scrollTo(to, { duration: seconds, offset, easing: (t) => cruise(t) });
    return;
  }
  const y = typeof to === 'number' ? to : to.getBoundingClientRect().top + window.scrollY;
  window.scrollTo({ top: y + offset, behavior: 'auto' });
}
