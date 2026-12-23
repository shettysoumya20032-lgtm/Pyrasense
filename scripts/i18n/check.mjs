// Checks the site's languages. From frontend/:  npm run lang:check          (all languages, then what Hindi cannot say yet)
//                                               npm run lang:check -- ta    (…what Tamil cannot say yet)
// 1. Every language file has the same entries, none empty, and each keeps its {0}, {1}… places.
// 2. Every piece of interface text in the source code is run through the app's own translator; what still has English words
//    in it is listed by file. Names of data sources, files and licences stay in English on purpose and show up here too.
import { readFileSync, readdirSync, writeFileSync, rmSync, mkdtempSync } from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP = fileURLToPath(new URL('../../frontend/', import.meta.url)), DIR = join(APP, 'src/i18n/lang');
const read = (code) => JSON.parse(readFileSync(join(DIR, code + '.json'), 'utf8'));
const codes = readdirSync(DIR).map((f) => f.replace('.json', '')), show = process.argv[2] ?? 'hi';
if (!codes.includes(show)) { console.error(`No language "${show}". There are: ${codes.join(', ')}`); process.exit(2); }

const dicts = Object.fromEntries(codes.map((c) => [c, read(c)])), all = new Set(codes.flatMap((c) => Object.keys(dicts[c])));
const places = (s) => [...new Set(s.match(/\{\d+\}/g) ?? [])].sort().join();
let bad = 0;
for (const c of codes) {
  const wrong = [...all].flatMap((k) => { const v = dicts[c][k]; return v === undefined ? [`missing: ${k}`] : !v.trim() ? [`empty: ${k}`] : places(k) !== places(v) ? [`places differ: ${k} -> ${v}`] : []; });
  bad += wrong.length;
  console.log(`${wrong.length ? 'FAIL' : 'ok  '} ${c}  ${Object.keys(dicts[c]).length} entries${wrong.length ? '\n     ' + wrong.slice(0, 12).join('\n     ') : ''}`);
}

// The translator itself, without the browser parts: types removed, the dictionary put in by hand
const tmp = mkdtempSync(join(tmpdir(), 'pyrasense-lang-')), file = join(tmp, 'translator.mjs');
const code = readFileSync(join(APP, 'src/i18n/index.ts'), 'utf8').replace(/import\.meta\.glob<[^>]*>+\([^)]*\)/, '({})');
process.removeAllListeners('warning');
writeFileSync(file, stripTypeScriptTypes(code) + '\nexport const use = (d, c) => { dict = d; code = c; known.clear(); };');
const { tr, use } = await import(pathToFileURL(file).href); rmSync(tmp, { recursive: true });
use(dicts[show], show);

const { parseSync } = createRequire(join(APP, 'package.json'))('vite');
const files = readdirSync(join(APP, 'src'), { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => !/^(i18n|data)\/|vendor|test\.ts$/.test(f) && (/\.tsx$/.test(f) || /(theme|format|sun|source|scenarios?)\.ts$/.test(f)));
const NAMES = /\b(?:PYRASENSE|IST|UTC|NASA|MODIS|FIRMS|ESA|WorldCover|Copernicus|Sentinel|ERA\d*|DEM|GLO|Terra|Aqua|GPS|Isolation Forest|Python|TypeScript|rasterio|ha|km|OK)\b/g;
const seen = new Set(), left = {};
const say = (text, f) => { const s = text.replace(/\s+/g, ' ').trim(); if (!/[A-Za-z]{3,}/.test(s) || seen.has(s)) return; seen.add(s); if (/[A-Za-z]{3,}/.test(tr(s).replace(NAMES, ''))) (left[f] ??= []).push(s); };
const CSS = /[{};=<>#]|px|rem\b|rgba|var\(|--|translate|\bflex\b|\bgrid\b|text-|rounded|absolute|relative|^\d|^[a-z-]+ [a-z-]+-/;
for (const f of files) (function walk(n) {
  if (!n || typeof n !== 'object') return;
  if (Array.isArray(n)) return n.forEach(walk);
  if (n.type === 'ImportDeclaration' || (n.type === 'JSXOpeningElement' && /^(path|svg|style|code)$/.test(n.name?.name))) return;
  if (n.type === 'JSXElement' && n.openingElement.attributes.some((a) => a.name?.name === 'translate' && a.value?.value === 'no')) return;
  if (n.type === 'JSXText') say(n.value, f);
  if (n.type === 'JSXAttribute') {
    const name = n.name.name ?? '';
    if (n.value?.type === 'Literal') { if (/^(title|aria-label|placeholder|alt|label|note|hint|caption|text|sub)$/.test(name)) say(String(n.value.value), f); return; }
    if (/^(className|style|d|viewBox|key|id|href|src)$/.test(name)) return;
  }
  if (n.type === 'Literal' && typeof n.value === 'string' && / /.test(n.value) && /^[A-Z“‘]|[a-z] [a-z]/.test(n.value) && !CSS.test(n.value)) say(n.value, f);
  if (n.type === 'TemplateLiteral') { const t = n.quasis.map((q, i) => q.value.cooked + (i < n.quasis.length - 1 ? '7' : '')).join(''); if (/[A-Za-z]{3,} [A-Za-z]{2,}/.test(t) && !CSS.test(t)) say(t, f); }
  for (const k in n) if (k !== 'type' && k !== 'loc' && k !== 'range') walk(n[k]);
})(parseSync(f, readFileSync(join(APP, 'src', f), 'utf8')).program);
const n = Object.values(left).flat().length;
console.log(`\n${show}: ${seen.size - n} of ${seen.size} texts found in the source code are fully translated. Still with English in them:`);
for (const f in left) console.log(`\n${f}\n` + left[f].map((s) => '  ' + s.slice(0, 160)).join('\n'));
process.exit(bad ? 1 : 0);
