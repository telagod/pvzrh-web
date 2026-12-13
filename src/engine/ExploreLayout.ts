import { assets } from '../assets/AssetLoader';
import type { ExplorePrePlant, SceneDef } from '../types/game';
import { fusionSystem, GIANT_RECIPES } from './FusionSystem';

/**
 * Some puzzle layouts are saved as seed placements. Reconstruct the completed
 * formation before spawning any sprites. This must not trigger on-plant effects,
 * charge sun, award discoveries or edit the shared catalog.
 */
export function exploreLayout(source: ExplorePrePlant[], scene: SceneDef) {
  const plants: ExplorePrePlant[] = [];
  const markers: ExplorePrePlant[] = [];
  // The courtyard export numbers its six lanes from 1 to 6.
  const shift = scene.en === 'MidMap' && source.some(p => p.theRow === scene.rows)
    && source.every(p => p.theRow > 0) ? 1 : 0;
  let rows = scene.rows;
  const at = (p: ExplorePrePlant, dx = 0) =>
    plants.filter(q => q.theRow === p.theRow && q.theColumn === p.theColumn + dx);
  const remove = (p: ExplorePrePlant) => plants.splice(plants.indexOf(p), 1);
  for (const original of source) {
    const seed = { ...original, theRow: original.theRow - shift };
    const id = seed.thePlantType;
    const plant = assets.getPlant(id);
    if (!plant) continue;
    rows = Math.max(rows, Math.min(6, seed.theRow + 1));
    if (id === 244 || id === 256 || id === 1120) {
      markers.push(seed);
      continue;
    }
    const sameLayer = at(seed).filter(q => assets.getPlant(q.thePlantType)?.layer === plant.layer);
    const parent = sameLayer[0];
    if (parent) {
      if (plant.layer !== 'Default') {
        parent.thePlantType = id;
        continue;
      }
      const result = fusionSystem.getFusionResult(parent.thePlantType, id);
      if (result !== null && result !== 255 && assets.getPlant(result)) {
        const group = parent.thePlantType === 6 ? sameLayer.filter(p => p.thePlantType === 6) : [parent];
        for (const p of group) p.thePlantType = result;
        continue;
      }
      // A third copy after a completed twin upgrade is redundant.
      if ((id === 1 && parent.thePlantType === 1033) || (id === 31 && parent.thePlantType === 1140)) continue;
    }
    plants.push(seed);
  }
  // A marker may occur before one of the ingredients in the source array.
  for (const marker of markers) {
    const find = (dx: number, id: number) => at(marker, dx).find(q => q.thePlantType === id);
    if (marker.thePlantType === 244) {
      for (const r of GIANT_RECIPES) {
        const left = find(-1, r.left), center = find(0, r.center), right = find(1, r.right);
        if (!left || !center || !right) continue;
        remove(left);
        remove(right);
        center.theColumn = left.theColumn;
        center.thePlantType = r.result;
        break;
      }
    } else if (marker.thePlantType === 1120) {
      const left = find(0, 28), right = find(1, 28);
      if (left && right) {
        remove(right);
        left.thePlantType = 1120;
      } else plants.push(marker);
    } else {
      // Resolve a seeded present at battle start, once per run.
      plants.push(marker);
    }
  }
  // Build supports before the plants they elevate. Sort is stable for stacks.
  const priority = (p: ExplorePrePlant) => {
    const layer = assets.getPlant(p.thePlantType)?.layer;
    return layer === 'Lily' || layer === 'Pot' ? 0 : p.thePlantType === 256 ? 2 : 1;
  };
  return {
    scene: rows === scene.rows ? scene : { ...scene, rows },
    prePlants: plants.sort((a, b) => priority(a) - priority(b)),
  };
}
