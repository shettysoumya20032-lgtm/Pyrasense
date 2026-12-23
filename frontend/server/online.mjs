// The online version of the website: `npm run build:online`, which `firebase deploy` runs by itself.
// A web host only sends files, so the /api/* routes of pyrasenseDb.mjs do not exist there. This plugin
//   1. puts the contents of the shipped database (database/pyrasense_demo.db) into the build, so the site shows the same
//      real landscape and weather. The working copy with your own runs (pyrasense_local.db) is never read here;
//   2. writes the site's address and its preview picture into index.html, for chat apps and search engines.
// Types are in online.d.mts.
import fs from 'node:fs';
import path from 'node:path';
import { openDb, PRISTINE_DB, readBootstrap } from './pyrasenseDb.mjs';

const ID = 'virtual:pyrasense-snapshot';

/** The public address: SITE_URL if it is set, else that of the Firebase project named in .firebaserc, else null. */
export function siteUrl(repo, env = process.env) {
  if (env.SITE_URL) return env.SITE_URL.replace(/\/+$/, '');
  try {
    const id = JSON.parse(fs.readFileSync(path.join(repo, '.firebaserc'), 'utf8')).projects?.default;
    return id ? `https://${id}.web.app` : null;
  } catch { return null; }
}

/** Everything the website loads at start, read from the shipped database. */
export function snapshot(dbDir) {
  const db = openDb(path.join(dbDir, PRISTINE_DB), { readOnly: true });
  try {
    const body = readBootstrap(db, { file: PRISTINE_DB });
    body.services = body.services.map((s) => (s.kind === 'api' && s.name === 'Database'
      ? { ...s, detail: `Copy of ${PRISTINE_DB}, made when this site was published` } : s));
    return body;
  } finally { db.close(); }
}

export function online() {
  let on = false, repo = '', logger = console;
  return {
    name: 'pyrasense-online',
    configResolved(config) { on = config.mode === 'online'; repo = path.resolve(config.root, '..'); logger = config.logger ?? console; },
    resolveId(id) { return id === ID ? `\0${ID}` : null; },
    load(id) {
      if (id !== `\0${ID}`) return null;
      if (!on) return 'export default null;';
      const json = JSON.stringify(snapshot(path.join(repo, 'database')));
      logger.info(`[online] the build carries a copy of ${PRISTINE_DB} (${Math.round(json.length / 1024)} kB)`);
      return `export default JSON.parse(${JSON.stringify(json)});`;
    },
    transformIndexHtml(html) {
      if (!on) return html;
      const url = siteUrl(repo);
      if (!url) { logger.warn('[online] no Firebase project in .firebaserc and no SITE_URL: index.html gets no address and no preview picture'); return html; }
      const meta = (key, name, content) => ({ tag: 'meta', attrs: { [key]: name, content }, injectTo: 'head' });
      return {
        html: html.replace('<meta name="twitter:card" content="summary" />', '<meta name="twitter:card" content="summary_large_image" />').replace(/\s*<!-- og:image and a canonical link[^>]*-->/, ''),
        tags: [
          { tag: 'link', attrs: { rel: 'canonical', href: `${url}/` }, injectTo: 'head' },
          meta('property', 'og:url', `${url}/`), meta('property', 'og:image', `${url}/share.jpg`), meta('property', 'og:image:width', '1200'), meta('property', 'og:image:height', '630'),
          meta('property', 'og:image:alt', 'The first page of PYRASENSE: the Earth from space, and the words “See the signals before the flames.”'), meta('name', 'twitter:image', `${url}/share.jpg`),
        ],
      };
    },
  };
}
