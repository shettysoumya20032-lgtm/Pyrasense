import { useEffect, useRef, useState, type ReactNode } from 'react';
import { TopoStage, webglAvailable, type TopoLook, type TopoView } from './topo';
import { EMPTY, type Scene } from './stage';
import type { FxContext, StageFx } from './fireFx';
import { storyData } from './data';

/**
 * A full-bleed 3D relief of the study area behind a section (hero, finale).
 * Shows `fallback` when WebGL is not available.
 */
export function TopoBackdrop({ look, scene, view, className = '', fallback, stageRef, fx }: {
  look: TopoLook;
  scene: Partial<Scene>;
  view?: Partial<TopoView>;
  className?: string;
  fallback?: ReactNode;
  stageRef?: { current: TopoStage | null };
  /** Optional effect layer drawn in the 3D scene (the hero's fire). */
  fx?: (ctx: FxContext) => StageFx;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(() => !webglAvailable());
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (failed) return;
    let st: TopoStage;
    try {
      st = new TopoStage(host.current!, storyData(), look);
    } catch (e) {
      console.warn('[story] 3D backdrop unavailable', e);
      setFailed(true);
      return;
    }
    st.set({ ...EMPTY, ...scene });
    if (view) st.setView(view);
    if (fx) {
      try { st.addFx(fx); } catch (e) { console.warn('[story] fire effects unavailable', e); }
    }
    if (stageRef) stageRef.current = st;
    const id = requestAnimationFrame(() => setReady(true));
    return () => {
      cancelAnimationFrame(id);
      st.destroy();
      if (stageRef) stageRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed]);
  if (failed) return <>{fallback}</>;
  return <div ref={host} aria-hidden className={`topo-backdrop ${className}`} data-ready={ready} />;
}
