import { assets } from '../assets/AssetLoader';
import { usesPresetCardsOnly } from '../save/plantUnlocks';
import type { BoardConfig, DeckSlot } from '../types/game';
import { getPlantBehavior } from './BehaviorRegistry';
import { fusionSystem, UPGRADE_BASES } from './FusionSystem';

export interface FusionPlan {
  result: number;
  /** Cards to play in order. A card may be reused after cooldown. */
  seeds: number[];
  /** In adventure the cannon upgrade starts on two adjacent kernel-pults. */
  cornPair?: boolean;
  /** At this step the upgrade is supplied by one bag instead of a seed packet. */
  fertilizerStep?: number;
  cost: number;
  refund: number;
}

export function seedCost(slot: DeckSlot, config: BoardConfig): number {
  if (config.infiniteSun) return 0;
  const cost = (assets.getPlant(slot.plantId)?.cost ?? 100) * (slot.isSubCard ? 2 : 1);
  return Math.max(0, cost - (config.modifiers?.cardCostDiscount ?? 0));
}

/** Refunds belong to a specific combination, never to a purchased or moved result. */
export function fusionRefund(base: number, incoming: number, result: number): number {
  if (base === 27) return 25;
  if (base === 19 && incoming !== 6) return 50;
  switch (result) {
    case 1007: return 50;
    case 1009: return 25;
    case 1015: return 75;
    default: return 0;
  }
}

function canBeBase(id: number, water: boolean): boolean {
  const b = getPlantBehavior(id);
  if (b.aquaticOnly && !water) return false;
  // Instant effects leave no opportunity to play a second card. For the
  // short cherry fuse prefer the durable parent, too.
  return !b.kind.startsWith('instant_') && b.kind !== 'blover' && b.kind !== 'zombie_present'
    && b.kind !== 'gravebuster' && id !== 255 && id !== 256;
}

/**
 * Search in play order. Only the plant already in the tile can be a previous
 * result. The other parent must be in the deck, even in a restricted level.
 */
export function buildFusionPlans(slots: DeckSlot[], config: BoardConfig, fertilizerUnlocked = false): FusionPlan[] {
  const costs = new Map<number, number>();
  for (const slot of slots) {
    const id = slot.plantId;
    costs.set(id, Math.min(costs.get(id) ?? Infinity, seedCost(slot, config)));
  }
  const water = config.scene.waterRows.length > 0;
  const queue: FusionPlan[] = [];
  const plans = new Map<number, FusionPlan>();
  const expanded = new Set<number>();
  const fertilizer = fertilizerUnlocked && !usesPresetCardsOnly(config);
  const corn = costs.get(28);
  if (fertilizer && config.adventureIndex && corn !== undefined && !costs.has(1120)) {
    const pair = { result: 1120, seeds: [28, 28, 1120], cost: 2 * corn, refund: 0, cornPair: true, fertilizerStep: 2 };
    plans.set(1120, pair);
    queue.push(pair);
  }
  for (const [result, cost] of costs) {
    if (!canBeBase(result, water)) continue;
    if (config.adventureIndex && UPGRADE_BASES.has(result)) continue;
    if (config.scene.roof && assets.getPlant(result)?.layer === 'Default' &&
        ![...costs.keys()].some(id => assets.getPlant(id)?.layer === 'Pot') && !config.prePlants.length) continue;
    if (result === 1120 && config.adventureIndex) {
      const cornCost = costs.get(28);
      if (cornCost === undefined) continue;
      const pair = { result, seeds: [28, 28, 1120], cost: 2 * cornCost + cost, refund: 0, cornPair: true };
      plans.set(result, pair);
      queue.push(pair);
    } else {
      queue.push({ result, seeds: [result], cost, refund: 0 });
    }
  }
  // Start with a sun producer when there is a choice of equivalent orders.
  queue.sort((a, b) => a.seeds.length - b.seeds.length || Number(b.result === 1) - Number(a.result === 1));
  const ingredients = new Map(costs);
  if (fertilizer) {
    for (const id of UPGRADE_BASES.keys()) if (!costs.has(id)) ingredients.set(id, 0);
  }
  for (const path of queue) {
    if (expanded.has(path.result)) continue;
    expanded.add(path.result);
    for (const [id, cost] of ingredients) {
      const tool = !costs.has(id);
      if (tool && (UPGRADE_BASES.get(id) !== path.result || path.fertilizerStep !== undefined)) continue;
      const result = fusionSystem.getFusionResult(path.result, id);
      if (result === null || plans.has(result) || !assets.getPlant(result)?.portrait) continue;
      const plan = {
        result, cost: path.cost + cost, seeds: [...path.seeds, id],
        ...(path.cornPair ? { cornPair: true } : {}),
        ...(tool ? { fertilizerStep: path.seeds.length }
          : path.fertilizerStep !== undefined ? { fertilizerStep: path.fertilizerStep } : {}),
        refund: path.refund + (config.infiniteSun ? 0 : fusionRefund(path.result, id, result)),
      };
      plans.set(result, plan);
      if (canBeBase(result, water)) queue.push(plan);
    }
  }
  return [...plans.values()].sort((a, b) => {
    const featured = config.exploreId ?? ((config.adventureIndex === 43 || config.adventureIndex === 44) && plans.has(1120) ? 1120
      : config.adventureIndex === 42 && plans.has(1134) ? 1134
      : config.adventureIndex === 35 && plans.has(1103) ? 1103
      : config.adventureIndex === 36 && plans.has(1067) ? 1067
      : config.allowedZombies.includes(26) && plans.has(1085) ? 1085
      : config.allowedZombies.includes(25) && plans.has(1079) ? 1079 : config.scene.fog ? 1077
      : config.scene.night ? 1031 : config.scene.roof ? 1112 : 1000);
    return Number(b.result === featured) - Number(a.result === featured)
      || a.seeds.length - b.seeds.length || a.result - b.result;
  });
}
