import { SERIES_START_UTC } from '../config';

export const hourToMs = (h: number) => SERIES_START_UTC + h * 3_600_000;

export function fmtUtc(iso: string | number, withDate = true): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  const t = `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  return withDate ? `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${t}` : t;
}

export function fmtHour(h: number, withDate = true): string {
  return fmtUtc(hourToMs(h), withDate);
}

export const isoAtHour = (h: number, minute = 0) => new Date(hourToMs(h) + minute * 60_000).toISOString();

/** A moment on the clock of the study area (India Standard Time) with the light there, as in the 3D view: "06:20 IST, day". */
export function istClock(ms: number): string {
  const t = new Date(ms + 330 * 60_000), h = t.getUTCHours(), m = t.getUTCMinutes(), sun = Math.sin(Math.PI * ((h + m / 60 - 6.2) / 12.4));
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} IST, ${sun > 0.05 ? 'day' : sun > -0.074 ? 'twilight' : 'night'}`;
}

export function fmtDuration(min: number): string {
  if (!isFinite(min)) return '—';
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

export const pct = (v: number, digits = 0) => `${(v * 100).toFixed(digits)}%`;

/** A count as a whole-number share that never rounds a real count down to 0% or a partial one up to 100%. */
export function share(n: number, total: number): string {
  if (!total || n <= 0) return '0%';
  if (n >= total) return '100%';
  const p = (n / total) * 100;
  if (p < 1) return '<1%';
  if (p > 99) return '>99%';
  return `${Math.round(p)}%`;
}

export function ago(fromIso: string, nowMs: number): string {
  const min = Math.round((nowMs - new Date(fromIso).getTime()) / 60_000);
  if (min < 0) return 'scheduled';
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} d ago`;
}
