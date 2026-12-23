// Camera of the 2D map. It follows the places named in command/goTo.ts and keeps them in the part of the map that no panel
// covers, also while panels open and close, until somebody moves the map by hand.
import type { Map as MLMap } from 'maplibre-gl';
import { freeInsets, onFreeInsets } from '../../command/freeArea';
import { followPlace, type Place } from '../../command/goTo';
import { GRID } from '../../config';
import { BOUNDS, cellCenter } from '../../utils/geo';

/** Zoom at which `reach` cells take half of `px` pixels. MapLibre: 512 pixels round the earth at zoom 0. */
export function zoomFor(reach: number, px: number): number {
  const widest = (40_075_017 * Math.cos((GRID.center[1] * Math.PI) / 180)) / 512;
  return Math.min(15.2, Math.log2((widest * px * 0.5) / (Math.max(1, reach) * GRID.cellMeters)));
}

/** Marks a movement as made by hand (zoom and tilt buttons): MapLibre passes it on with its events. */
export const BY_HAND = { hand: true };

/** hidden: the 3D view lies over the map, so it need not glide. */
export function steer(map: MLMap, box: HTMLElement, hidden: () => boolean): () => void {
  let aim: Place | null = null, moved = false;
  const go = (duration: number, turned?: number) => {
    if (!aim) { map.fitBounds(BOUNDS, { padding: 28, bearing: turned ?? map.getBearing(), ...(turned === undefined ? {} : { pitch: 0 }), duration }); return; }
    const i = freeInsets(), px = Math.max(80, Math.min(box.clientWidth - i.left - i.right, box.clientHeight - i.top - i.bottom));
    map.flyTo({ center: cellCenter(aim.row, aim.col), zoom: aim.zoom ?? zoomFor(aim.reach, px), duration });
  };
  const hand = (e: { originalEvent?: unknown; hand?: boolean }) => { if (e.originalEvent || e.hand) moved = true; };
  map.on('movestart', hand);
  const off = [
    followPlace(map, (p) => { aim = p; moved = false; go(hidden() ? 0 : 900, 0); }),
    onFreeInsets(() => { map.setPadding(freeInsets()); if (!moved) go(hidden() ? 0 : 350); }),
  ];
  const size = new ResizeObserver(() => { map.resize(); map.setPadding(freeInsets()); if (!moved) go(0); });
  size.observe(box);
  return () => { for (const f of off) f(); size.disconnect(); map.off('movestart', hand); };
}
