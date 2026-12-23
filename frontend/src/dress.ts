// Two designs live in this app: the launch page, and the command centre with the animals page. They use the same class
// names (.btn, .chip, .label) for different looks. So each has a complete style sheet of its own, and only the sheet of
// what is on screen is in the page.
export type Dress = 'story' | 'command';

const SHEETS: Record<Dress, () => Promise<{ default: string }>> = {
  story: () => import('./story/sheet.css?inline'),
  command: () => import('./command/sheet.css?inline'),
};
const kept: Partial<Record<Dress, string>> = {};
let worn: Dress | null = null;
let el: HTMLStyleElement | null = null;

/** Have a style sheet ready, so that wear() can put it on at once. */
export async function fetchDress(d: Dress): Promise<void> { kept[d] ??= (await SHEETS[d]()).default; }

/** Swap the style sheet. Do it in the same breath as the page change, or one of the two shows in the wrong clothes. */
export function wear(d: Dress): void {
  const css = kept[d];
  if (d === worn || css === undefined) return;
  // one element that stays where it is: what the command centre adds later (the map library's styles) stays behind it
  if (!el) { el = document.createElement('style'); el.id = 'dress'; document.head.append(el); }
  el.textContent = css;
  worn = d;
}

if (import.meta.hot) {
  const fresh = (d: Dress) => (m: { default: string } | undefined) => { if (!m) return; kept[d] = m.default; if (worn === d) { worn = null; wear(d); } };
  import.meta.hot.accept('./story/sheet.css?inline', fresh('story') as never);
  import.meta.hot.accept('./command/sheet.css?inline', fresh('command') as never);
}
