import type { BattleStats } from '../types/game';

// Independent bits let playthroughs, save imports and tabs share one tally.
export const DEFENSE_GOAL = 1;
export const RUSH_GOAL = 2;
export const rushTarget = (maxWaves: number) => Math.ceil(maxWaves / 4);

export function goalsForWin(stats: BattleStats, maxWaves: number): number {
  const defended = stats.mowerCount > 0 && stats.mowersUsed === 0;
  return (defended ? DEFENSE_GOAL : 0) | (stats.rushes >= rushTarget(maxWaves) ? RUSH_GOAL : 0);
}
