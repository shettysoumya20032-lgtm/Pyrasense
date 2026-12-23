// WebGL contexts are scarce. A browser lets one page hold about 16 at once and silently drops the oldest beyond
// that ("Too many active WebGL contexts. Oldest context will be lost."), which turns a 3D view blank.
// three.js's renderer.dispose() frees GPU memory but leaves the context alive until the canvas happens to be
// garbage-collected, so every 3D view that closes must release its context itself. These helpers do that for the
// story's relief (story/topo.ts) and the command centre's 3D view (three/scene3d.ts), which React mounts and
// unmounts (twice per mount in development, under StrictMode).
import type { WebGLRenderer } from 'three';

let available: boolean | null = null;

/** True when this browser can draw WebGL. Probed once per page; the probe's own context is released at once. */
export function webglAvailable(): boolean {
  if (available !== null) return available;
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | null;
    available = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    available = false;
  }
  return available;
}

/** Frees a renderer and its WebGL context now (not whenever the canvas is garbage-collected) and removes its canvas. */
export function releaseRenderer(renderer: WebGLRenderer): void {
  renderer.dispose(); // also removes three.js's own context-loss listeners, so the next line logs nothing
  if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
  renderer.domElement.remove();
}

/**
 * Calls `onLost` if the browser takes this canvas's WebGL context away (graphics driver reset, or too many contexts
 * in the page). Returns a function that stops listening: call it before releasing the context on purpose.
 */
export function watchContextLoss(canvas: HTMLCanvasElement, onLost: () => void): () => void {
  const handler = (e: Event) => { e.preventDefault(); onLost(); };
  canvas.addEventListener('webglcontextlost', handler);
  return () => canvas.removeEventListener('webglcontextlost', handler);
}
