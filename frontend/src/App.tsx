import { lazy, Suspense, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { fetchDress, wear, type Dress } from './dress';
import { sourceInfo } from './services/source';
import StoryApp from './story/StoryApp';
import { loadStudyPhoto } from './viz/photo';

// The command centre (MapLibre, charts) loads only when someone opens it.
const CommandApp = lazy(() => import('./command/CommandApp'));
// So does the Nilgiris in 3D (three.js, about 40 MB of landscape and animals, fetched as they are needed).
const Nilgiris = lazy(() => import('./nilgiris/Nilgiris'));

type View = 'story' | 'command' | 'nilgiris';
const LEGACY = ['control', 'wildlife', 'fire', 'resources', 'scenario', 'data'];
function route(): View {
  const h = window.location.hash;
  if (LEGACY.includes(h.slice(1))) { window.history.replaceState(null, '', `#/command/${h.slice(1)}`); return 'command'; }
  return h.startsWith('#/command') ? 'command' : h.startsWith('#/nilgiris') ? 'nilgiris' : 'story';
}

const TITLES: Record<View, string> = { story: 'PYRASENSE: wildfire early warning for the Nilgiris', command: 'Command centre – PYRASENSE', nilgiris: 'Animals of the Nilgiris – PYRASENSE' };
const DRESS: Record<View, Dress> = { story: 'story', command: 'command', nilgiris: 'command' };

/** Put on the clothes of a page (fetched before), and for the launch page send for its photo, which its maps pick up when it arrives. */
function dressFor(view: View) {
  wear(DRESS[view]);
  if (view === 'story') void loadStudyPhoto(sourceInfo().terrainReal);
}

/** Get ready for the page in the address bar. Called once, before React starts. */
export async function open(): Promise<void> {
  const view = route();
  await fetchDress(DRESS[view]);
  dressFor(view);
}

export default function App() {
  const [view, setView] = useState(route);
  useEffect(() => {
    let asked = 0, shown = view;
    const onHash = async () => {
      const next = route(), mine = ++asked;
      if (next === shown) return;
      await fetchDress(DRESS[next]);
      if (mine !== asked) return; // somebody has gone on already
      shown = next;
      // first the clothes, then the page, and both before the browser paints: the new page measures itself as it appears
      dressFor(next);
      flushSync(() => setView(next));
      window.scrollTo(0, 0);
    };
    const listen = () => { void onHash(); };
    window.addEventListener('hashchange', listen);
    return () => { asked = -1; window.removeEventListener('hashchange', listen); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { document.title = TITLES[view]; }, [view]);

  if (view === 'story') return <StoryApp />;
  if (view === 'nilgiris') return <Suspense fallback={<div className="h-[100dvh] grid place-items-center"><span className="radar" aria-label="Loading the Nilgiris" /></div>}><Nilgiris /></Suspense>;
  return (
    <div className="h-[100dvh] overflow-hidden">
      <Suspense fallback={<div className="h-full flex items-center justify-center"><span className="radar" aria-label="Loading command centre" /></div>}>
        <CommandApp />
      </Suspense>
    </div>
  );
}
