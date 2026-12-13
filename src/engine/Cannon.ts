import type { BulletKind } from '../types/game';

export interface CannonSpec {
  kind: BulletKind;
  reload: number;
  /** Rig events per launch, with authoritative release times for unloaded rigs. */
  times: readonly number[];
  /** Projectiles per event, including the one aimed at the selected tile. */
  count: number;
  radius: number;
  /** Try the second ingredient only where the first one has no recipe. */
  ingredients?: readonly number[];
}

const cob = { kind: 'cob', reload: 36, times: [1.7333], radius: 1.5, count: 1 } as const;
const melon = { kind: 'melon', reload: 35, times: [1.5667, 2.0333, 2.3, 2.5667], radius: 1, count: 11 } as const;
export const CANNONS: ReadonlyMap<number, CannonSpec> = new Map<number, CannonSpec>([
  [1120, cob],
  [1122, { ...cob, kind: 'firecob', ingredients: [16] }],
  [1123, { ...cob, kind: 'icecob', ingredients: [10] }],
  [1132, melon],
  [915, { ...cob, kind: 'icecob', ingredients: [10, 11] }],
  [953, { ...cob, kind: 'firecob', ingredients: [2, 16] }],
  [964, { ...melon, kind: 'icecob', count: 10, radius: 1.5 }],
]);

/** Explicit flight time keeps all impacts independent of frame time and game speed. */
export function arc(sx: number, sy: number, tx: number, ty: number, time: number, gravity: number) {
  return { sx, sy, tx, ty, gravity, vx: (tx - sx) / time, vy: (ty - sy) / time - gravity * time / 2, lobbed: true };
}
