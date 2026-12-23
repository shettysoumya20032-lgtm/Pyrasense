import { useId } from 'react';
import { APP_NAME } from '../config';

/** Two ridges with a flame on the summit. public/favicon.svg and brand/ hold the same shapes. */
const NEAR = 'M3 29c4.500-1.500 7-9 13-9s8.500 7.500 13 9';
const FAR = 'M6.500 21.500C9.500 19.800 11.500 14 16 14s6.500 5.800 9.500 7.500';
const FLAME = 'M16.770.55c.34 2.800 3.810 3.810 3.810 6.950a4.430 4.430 0 0 1-8.850 0c0-1.680.9-2.580 1.570-3.700.45.790.9 1.230 1.570 1.460 0-1.790.56-3.480 1.900-4.710z';

/** The mark alone: the ridges take the colour of the text around it, the flame keeps its own. */
export function Mark({ size = 26 }: { size?: number }) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="flex-none">
      <defs><linearGradient id={id} x1="12" y1="12" x2="18.500" y2="1" gradientUnits="userSpaceOnUse"><stop stopColor="#ff3d2e" /><stop offset=".5" stopColor="#ff6b1a" /><stop offset="1" stopColor="#ffb020" /></linearGradient></defs>
      <g fill="none" stroke="currentColor" strokeWidth="2.700" strokeLinecap="round"><path d={NEAR} /><path d={FAR} opacity=".62" /></g>
      <path d={FLAME} fill={`url(#${id})`} />
    </svg>
  );
}

/** The mark and the name. */
export function Brand({ size = 30, text = 18 }: { size?: number; text?: number }) {
  return <span className="brand" style={{ fontSize: text }}><Mark size={size} /><span className="brand-name">{APP_NAME}</span></span>;
}
