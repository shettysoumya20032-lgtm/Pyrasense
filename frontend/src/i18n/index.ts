// Languages. The app is written in plain English; this file swaps the text for the chosen language as React puts it on
// the page, and swaps it back when the language changes. So a language can change at any moment without losing what the
// operator is doing, components need no special code, and text without a translation simply stays in English.
//
//   lang/<code>.json   English text -> translation. Whatever varies is lifted out first: numbers with their units, dates,
//                      compass points, crews, places, animals. So "W-118, seen 9 min ago" and "W-121, seen 40 min ago"
//                      are both "{0}, seen {1} ago". A text that is not known as a whole is read in smaller pieces.
//   tr(text)           for the few places that draw text on a canvas or compare it (map labels, search).
//   npm run lang:check checks the files and lists what is not translated yet (scripts/i18n/check.mjs).

export interface Lang { code: string; /** in English */ name: string; /** in itself */ own: string; rtl?: boolean }
/** English, then the languages with more than 30 million first-language speakers in the 2011 census, largest first. */
export const LANGS: Lang[] = [
  { code: 'en', name: 'English', own: 'English' }, { code: 'hi', name: 'Hindi', own: 'हिन्दी' }, { code: 'bn', name: 'Bengali', own: 'বাংলা' }, { code: 'mr', name: 'Marathi', own: 'मराठी' },
  { code: 'te', name: 'Telugu', own: 'తెలుగు' }, { code: 'ta', name: 'Tamil', own: 'தமிழ்' }, { code: 'gu', name: 'Gujarati', own: 'ગુજરાતી' }, { code: 'ur', name: 'Urdu', own: 'اردو', rtl: true },
  { code: 'kn', name: 'Kannada', own: 'ಕನ್ನಡ' }, { code: 'or', name: 'Odia', own: 'ଓଡ଼ିଆ' }, { code: 'ml', name: 'Malayalam', own: 'മലയാളം' }, { code: 'pa', name: 'Punjabi', own: 'ਪੰਜਾਬੀ' },
];
type Dict = Record<string, string>;
const FILES = import.meta.glob<{ default: Dict }>('./lang/*.json');
const KEEP = 'pyrasense-language';

let dict: Dict | null = null;
let code = 'en';
const listeners = new Set<() => void>();
export const language = () => code;
/** Called after every change of language: for canvases, which have to paint again. */
export function onLanguage(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }

// ───────────── from text to key and back ─────────────
const PLACES = ['NE ridge grassland', 'Central grass slope', 'Settlement edge', 'West valley scrub', 'Shola forest patch', 'Forest rest house', 'Settlement'];
const ANIMALS = ['Chital (spotted deer)', 'Gaur (Indian bison)', 'Asian elephants?', 'Wild boar', 'Unknown animal', 'Chital', 'Gaur'];
const DAY = '(?:Mon|Tues?|Wed(?:nes)?|Thu(?:rs)?|Fri|Sat(?:ur)?|Sun)(?:day)?', MONTH = '(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
const NUM = '\\d+(?:[.,:]\\d+)*', UNIT = '(?:km/h|m/h|m/s|m³/m³|km²|km|cm|mm|min|ha|°C|m|h|L|s)';
const esc = (s: string) => s.replace(/[.*+^${}()|[\]\\]/g, '\\$&');
/** Any letter case for the first letter: names stand at the start of a label and in the middle of a sentence. */
const either = (s: string) => `(?:${s[0].toUpperCase()}|${s[0].toLowerCase()})${esc(s.slice(1))}`;
const TOKEN = new RegExp([
  `(?:Engine|Dozer|Water tender) \\d+|Hand crew [A-Z]\\b`,
  `(?<!-)\\b[A-Z]{1,4}-(?:\\d+(?:-[A-Z])?|[A-Z]{1,2})\\b|T\\+\\d+(?::\\d+)?`,
  `\\b(?:${[...PLACES, ...ANIMALS].map(either).join('|')})(?![a-z])`,
  `(?:${DAY},? )?\\d{1,2} ${MONTH}(?: \\d{4})?\\b|${MONTH} \\d{4}\\b`,
  `\\d{1,2}(?::\\d\\d)? (?:am|pm)\\b`,
  `${NUM} ${UNIT}(?![\\w³²/])`,
  `(?<![\\w/])(?:km/h|m/h|m/s)(?![\\w²³/])`,
  `\\b(?:low|moderate|high|critical) risk(?= zone)|\\b(?:wet|damp|dry)(?=\\) on an? )`,
  `(?<![-\\w])(?:NE|SE|SW|NW)\\b|(?<=\\b(?:from|the|heading|faces|an?|facing) |° )[NESW]\\b`,
  NUM,
].join('|'), 'g');
/** The text with everything that varies lifted out. */
export function keyOf(text: string): { key: string; parts: string[] } {
  const parts: string[] = [];
  return { key: text.replace(TOKEN, (m) => `{${parts.push(m) - 1}}`).toLowerCase(), parts };
}
/** What stands before and after the words: ", never as proof." is the same sentence as "Never as proof". */
export function edge(text: string): [before: string, body: string, after: string] {
  const m = /^([\s,.;:·→<~+–-]*)([\s\S]*?)([\s.,;:·…→]*)$/.exec(text)!, inner = /^\(([^()]*)\)$/.exec(m[2]);
  return inner ? [`${m[1]}(`, inner[1], `)${m[3]}`] : [m[1], m[2], m[3]];
}
/** Cuts at the spaces that follow one of these signs, but never inside brackets. */
export function cut(text: string, after: string): string[] {
  const out: string[] = [];
  let deep = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') deep++; else if (text[i] === ')') deep--;
    else if (text[i] === ' ' && deep <= 0 && i > from && after.includes(text[i - 1])) { out.push(text.slice(from, i)); from = i + 1; }
  }
  return [...out, text.slice(from)];
}
/** Names that are the same in every language. */
const NAMES = /\b(?:pyrasense|ist|utc|nasa|modis|firms|esa|ms|worldcover|copernicus|sentinel|era|dem|glo|epsg|roc-auc|pr-auc)\b/g;
/** True when a key still says something once the numbers and names are gone. */
export const speaks = (key: string) => /[a-z]{2,}/.test(key.replace(/\{\d+\}/g, '').replace(NAMES, ''));
const DATE = new RegExp(`^(?:(${DAY}),? )?(?:(\\d{1,2}) )?(${MONTH})(?: (\\d{4}))?$`), MEASURE = new RegExp(`^(${NUM}) (${UNIT})$`), TIME = /^(\d{1,2})(?::(\d\d))? (am|pm)$/;
const STOP: Record<string, string> = { hi: '।', bn: '।', or: '।', pa: '।', ur: '۔' };
/** Chrome has no Odia calendar of its own. */
const ODIA = { months: 'ଜାନୁଆରୀ ଫେବୃଆରୀ ମାର୍ଚ୍ଚ ଅପ୍ରେଲ ମଇ ଜୁନ ଜୁଲାଇ ଅଗଷ୍ଟ ସେପ୍ଟେମ୍ବର ଅକ୍ଟୋବର ନଭେମ୍ବର ଡିସେମ୍ବର'.split(' '), days: 'ରବି ସୋମ ମଙ୍ଗଳ ବୁଧ ଗୁରୁ ଶୁକ୍ର ଶନି'.split(' ') };
function inTheirs(o: Intl.DateTimeFormatOptions, y: number, mo: number, d: number, h = 0, mi = 0): string {
  const at = new Date(Date.UTC(y, mo, d, h, mi));
  if (code !== 'or') return new Intl.DateTimeFormat(`${code}-IN-u-nu-latn`, { timeZone: 'UTC', ...o }).format(at);
  if (o.hour) return `${h < 12 ? 'ପୂର୍ବାହ୍ନ' : 'ଅପରାହ୍ନ'} ${h % 12 || 12}${o.minute ? `:${String(mi).padStart(2, '0')}` : ''}`;
  return [o.weekday && `${ODIA.days[at.getUTCDay()]}${o.weekday === 'long' ? 'ବାର' : ''},`, o.day && d, ODIA.months[mo], o.year && y].filter(Boolean).join(' ');
}
function part(p: string): string {
  if (!dict || /^[\d.,:]+$/.test(p)) return p;
  const word = dict[p === 'S' ? 'south' : p.toLowerCase()]; // (a lone s is the unit of time)
  if (word !== undefined) return word;
  const unit = /^(Engine|Dozer|Water tender|Hand crew) (\w+)$/.exec(p);
  if (unit) return `${dict[unit[1].toLowerCase()] ?? unit[1]} ${unit[2]}`;
  const m = MEASURE.exec(p);
  if (m) return `${m[1]} ${dict[m[2].toLowerCase()] ?? m[2]}`;
  const t = TIME.exec(p);
  if (t) return inTheirs({ hour: 'numeric', minute: t[2] ? '2-digit' : undefined, hour12: true }, 2021, 2, 13, (+t[1] % 12) + (t[3] === 'pm' ? 12 : 0), +(t[2] ?? 0));
  const d = DATE.exec(p);
  if (!d) return p;
  const long = d[3].length > 3 && d[3] !== 'May';
  return inTheirs({ weekday: d[1] ? (d[1].length > 3 ? 'long' : 'short') : undefined, day: d[2] ? 'numeric' : undefined, month: long ? 'long' : 'short', year: d[4] ? 'numeric' : undefined }, +(d[4] ?? 2021), 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(d[3].slice(0, 3)) / 3, +(d[2] ?? 1));
}
const fill = (s: string, parts: string[]) => s.replace(/\{(\d+)\}/g, (_, i) => part(parts[+i] ?? ''));
const own = (z: string) => (code === 'ur' ? z.replace(',', '،') : z).replace('.', STOP[code] ?? '.');
/** One piece, or null when there is nothing to say it with. */
function look(text: string): string | null {
  if (!dict) return null;
  if (/^[NESW]$/.test(text)) return dict[`compass ${text.toLowerCase()}`] ?? null; // a letter on a dial
  const whole = keyOf(text);
  if (dict[whole.key] !== undefined) return fill(dict[whole.key], whole.parts);
  const [a, body, z] = edge(text), { key, parts } = keyOf(body);
  if (dict[key] !== undefined) return own(a) + fill(dict[key], parts) + own(z);
  if (speaks(key)) return null;
  let n = 0;
  return a + fill(body.replace(TOKEN, () => `{${n++}}`), parts) + z;
}
/** A sentence: as a whole, or without what it adds in brackets, or the pieces between its commas when every one is known. */
function sentence(text: string): string | null {
  const got = look(text);
  if (got !== null) return got;
  const b = /^([\s\S]*\S) \(([\s\S]*)\)([.,:;]*)$/.exec(text);
  if (b) {
    const main = sentence(b[1]), extra = translate(b[2]);
    return main !== null && extra !== null ? `${main} (${extra})${own(b[3])}` : null;
  }
  const bits = cut(text, ',');
  if (bits.length < 2) return null;
  const out = bits.map(sentence); // (each piece is shorter than the whole, so this ends)
  return out.every((o) => o !== null) ? out.join(' ') : null;
}
/** Long texts are often put together from sentences, so what is not known as a whole is read sentence by sentence. */
function translate(text: string): string | null {
  const got = sentence(text);
  if (got !== null) return got;
  const bits = cut(text, '.!?:;');
  if (bits.length < 2) return null;
  const out = bits.map(sentence);
  return out.some((o) => o !== null) ? out.map((o, i) => o ?? bits[i]).join(' ') : null;
}
/** The same few texts come back many times a second (clocks, counters), so answers are kept. */
const known = new Map<string, string | null>();
const wrap = (raw: string): string | null => {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw)!, body = m[2].replace(/\s+/g, ' ');
  if (!body || !/[A-Za-z]/.test(body)) return null;
  let got = known.get(body);
  if (got === undefined) { if (known.size > 4000) known.clear(); known.set(body, got = translate(body)); }
  return got === null ? null : m[1] + got + m[3];
};
/** A text in the chosen language, or as it is. */
export const tr = (text: string) => (dict ? wrap(text) ?? text : text);

// ───────────── on the page ─────────────
const ATTRS = ['aria-label', 'title', 'placeholder', 'alt', 'aria-valuetext'];
/** What React wrote, and what we put there instead. */
const theirs = new WeakMap<Node, string>(), ours = new WeakMap<Node, string>(), attrs = new WeakMap<Element, Record<string, [string, string]>>();
const skip = (e: Element | null) => !e || /^(SCRIPT|STYLE|TEXTAREA|CODE)$/.test(e.tagName) || !!e.closest('[translate="no"]');

/** Neighbouring text nodes make one sentence ("4", " of ", "5", " sources"), so they are read and written as one. */
export function runs(parent: Node): Text[][] {
  const out: Text[][] = [];
  let cur: Text[] = [];
  for (let n = parent.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 3) cur.push(n as Text);
    else if (n.nodeType !== 8 && cur.length) { out.push(cur); cur = []; }
  }
  if (cur.length) out.push(cur);
  return out;
}
const original = (n: Node) => { const v = n.nodeValue ?? ''; if (v !== ours.get(n)) { theirs.set(n, v); ours.delete(n); } return theirs.get(n) ?? v; };
function put(n: Node, v: string) { if (n.nodeValue !== v) n.nodeValue = v; if (v === theirs.get(n)) ours.delete(n); else ours.set(n, v); }
function texts(parent: Node) {
  if (skip(parent as Element)) return;
  for (const run of runs(parent)) {
    const raw = run.map(original), got = dict ? wrap(raw.join('')) : null;
    run.forEach((n, i) => put(n, got === null ? raw[i] : i ? '' : got));
  }
}
function attributes(e: Element) {
  for (const a of ATTRS) {
    const now = e.getAttribute(a);
    if (now === null || skip(e)) continue;
    const known = attrs.get(e)?.[a], raw = known && known[1] === now ? known[0] : now, next = (dict && wrap(raw)) ?? raw;
    if (next !== now) e.setAttribute(a, next);
    if (next !== raw) attrs.set(e, { ...attrs.get(e), [a]: [raw, next] }); else if (known) delete attrs.get(e)![a];
  }
}
function page(root: Node) {
  if (root.nodeType !== 1) return;
  const all = [root as Element, ...(root as Element).querySelectorAll('*')];
  for (const e of all) { if (e.firstChild) texts(e); attributes(e); }
}
let watch: MutationObserver | null = null;
function changed(list: MutationRecord[]) {
  const parents = new Set<Node>();
  for (const r of list) {
    if (r.type === 'characterData') { if (r.target.parentNode && r.target.nodeValue !== ours.get(r.target)) parents.add(r.target.parentNode); }
    else if (r.type === 'attributes') attributes(r.target as Element);
    else { parents.add(r.target); r.addedNodes.forEach((n) => { if (n.isConnected) page(n); }); }
  }
  parents.forEach((p) => { if (p.isConnected) texts(p); });
  watch?.takeRecords(); // our own writes are no news
}

/** The language to open with: from the address (?lang=ta), the last choice, or the browser when it asks for one we have. */
export function firstLanguage(): string {
  const ok = (c: string | null | undefined) => LANGS.find((l) => l.code === c?.toLowerCase().split('-')[0])?.code;
  let kept: string | null = null;
  try { kept = localStorage.getItem(KEEP); } catch { /* storage switched off */ }
  return ok(new URLSearchParams(location.search).get('lang')) ?? ok(kept) ?? ok(navigator.language) ?? 'en';
}

export async function setLanguage(next: string, remember = true): Promise<void> {
  const l = LANGS.find((x) => x.code === next) ?? LANGS[0], file = FILES[`./lang/${l.code}.json`];
  if (l.code !== 'en' && !file) return;
  dict = l.code === 'en' ? null : (await file()).default;
  code = l.code;
  known.clear();
  if (remember) { try { localStorage.setItem(KEEP, code); } catch { /* not kept, still used */ } }
  const html = document.documentElement;
  html.lang = code;
  html.classList.toggle('indic', code !== 'en' && !l.rtl);
  html.classList.toggle('rtl-text', !!l.rtl);
  watch?.disconnect();
  page(html);
  watch = dict ? new MutationObserver(changed) : null;
  watch?.observe(html, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  listeners.forEach((f) => f());
}
