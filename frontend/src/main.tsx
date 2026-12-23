import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Fonts. The launch page's Inter and Space Grotesk are declared in its own sheet (story/base.css), as Latin variable fonts.
// The command centre is set in IBM Plex Sans; Plex Mono is for coordinates, clocks and code. A face is only downloaded
// when something on screen uses it.
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-sans/latin-700.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import { firstLanguage, setLanguage } from './i18n';
import { loadSource } from './services/source';

// Load the data first (database, or demo data if it cannot be reached), then import the
// app, so the study-area size and time window from the database reach every module.
async function boot() {
  await Promise.all([loadSource(), setLanguage(firstLanguage(), false).catch(() => { /* English then */ })]);
  const { default: App, open } = await import('./App');
  await open();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void boot();
