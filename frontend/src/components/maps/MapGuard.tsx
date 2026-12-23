import { Component, type ReactNode } from 'react';
import { MonitorX } from 'lucide-react';
import { mapped } from '../../three/open';

let ok: boolean | null = null;
/** The 2D map and the 3D views draw with WebGL 2. Old browsers and some locked-down computers do not have it. */
export function mapAvailable(): boolean {
  if (ok !== null) return ok;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    ok = !!gl;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    ok = false;
  }
  return ok;
}

/** Keeps the rest of the command centre working when the map cannot be drawn. */
export class MapGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: !mapAvailable() };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.warn('[map] could not be drawn', e); }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="absolute inset-0 bg-s1">
        {mapped() && <img src={`${import.meta.env.BASE_URL}nilgiris/aerial/study_1024.webp`} alt="" className="w-full h-full object-cover opacity-45" />}
        <div className="absolute grid place-items-center p-4" style={{ inset: 'var(--free-inset, 0px)' }}>
          <div role="alert" className="float-card max-w-[380px] p-5 flex gap-4">
            <MonitorX size={26} className="text-amber flex-none mt-0.5" aria-hidden />
            <div>
              <div className="font-semibold text-[15px]">This browser can’t draw the map</div>
              <p className="text-[13px] leading-[1.5] text-mute mt-1.5">It needs WebGL 2. Turn on hardware acceleration in the browser’s settings, or open the page in a current Chrome, Edge or Firefox. The panels, the charts and the simulation work without it.</p>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
