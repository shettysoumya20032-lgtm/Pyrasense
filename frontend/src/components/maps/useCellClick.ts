// What a click on a cell of the map does. Shared by the 2D map and the 3D landscape.
import { GRID } from '../../config';
import { useSim } from '../../sim/SimProvider';
import { useStore } from '../../state/store';

/** While a fire is being placed the click starts or moves it; otherwise it selects the cell. */
export function useCellClick(): (cell: [number, number]) => void {
  const s = useStore(), live = useSim(), { data, mode, sim } = s, simMode = mode === 'simulation';
  return (cell) => {
    const burns = () => {
      const lc = data.terrain[cell[0] * GRID.cols + cell[1]].land_cover;
      if (lc !== 'water' && lc !== 'built' && lc !== 'bare') return true;
      s.toast(`Cell ${cell[0]}, ${cell[1]} is ${lc} and cannot burn. Pick vegetation.`, 'warn');
      return false;
    };
    if (simMode && live.pickingFire) {
      if (!burns()) return;
      live.setPickingFire(false);
      live.disrupt({ ignitions: [{ row: cell[0], col: cell[1] }], note: `New fire started by you at ${cell[0]}, ${cell[1]}` });
      return;
    }
    if (simMode && live.pickingIgnition) {
      if (!burns()) return;
      live.setSettings({ ignition: cell });
      live.setPickingIgnition(false);
      s.toast(`Fire start moved to cell ${cell[0]}, ${cell[1]}`, 'ok');
      return;
    }
    if (mode === 'scenario' && sim.pickingIgnition) {
      sim.setParams({ ignition: cell });
      sim.setPickingIgnition(false);
      s.toast(`Ignition set at cell ${cell[0]}, ${cell[1]}`, 'ok');
      return;
    }
    s.setSelectedCell(cell);
  };
}
