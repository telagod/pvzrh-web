import { assets } from '../assets/AssetLoader';

/** The four single-tile upgrade cards are described on their packets, outside MixData. */
export const PLANT_UPGRADES = new Map([[3, 1027], [7, 1070], [12, 1067], [17, 1060]]);
export const UPGRADE_BASES = new Map([...PLANT_UPGRADES].map(([base, upgraded]) => [upgraded, base]));

/** Mix Potato reads three adjacent tiles in the same lane, from left to right. */
export const GIANT_RECIPES = [
  { left: 3, center: 1027, right: 3, result: 1266 },
  { left: 5, center: 5, right: 5, result: 1174 },
  { left: 6, center: 1070, right: 6, result: 1300 },
  { left: 1030, center: 14, right: 1030, result: 1161 },
  { left: 1060, center: 17, right: 1060, result: 1487 },
  { left: 15, center: 19, right: 15, result: 1175 },
  { left: 1098, center: 25, right: 1164, result: 1169 },
  { left: 26, center: 26, right: 26, result: 1342 },
  { left: 32, center: 28, right: 32, result: 1132 },
] as const;

export interface FusionRecipeEntry {
  a: number;
  b: number;
  result: number;
  tier: number;
  upgrade?: boolean;
  /** When set, a must already be on the lawn. */
  ordered: boolean;
}

/**
 * Queries official PvZ Fusion `MixData` recipes compiled into `catalog.json`.
 * Supports bidirectional lookups (parents of a fusion, fusions possible with a plant,
 * and transitive primary-parent extraction for trait inheritance).
 */
class FusionSystem {
  private indexed = false;
  private readonly pairMap = new Map<string, number>();
  private readonly byResult = new Map<number, FusionRecipeEntry[]>();
  private readonly byIngredient = new Map<number, FusionRecipeEntry[]>();
  private readonly partnersMap = new Map<number, Set<number>>();

  private ensureIndexed(): void {
    if (this.indexed) {
      return;
    }
    const cat = assets.catalog;
    for (const [k, res] of Object.entries(cat.recipes)) {
      this.pairMap.set(k, res);
    }
    const entries = cat.recipeList.slice();
    for (const [base, result] of PLANT_UPGRADES) {
      if (!cat.plants[base] || !cat.plants[result]) continue;
      this.pairMap.set(`${base}|${result}`, result);
      entries.push([base, result, result, 1]);
    }
    const seen = new Set<string>();
    for (const [a, b, result, tier] of entries) {
      // The compiler has already expanded symmetric entries in recipes. Some
      // records explicitly list both orders, sometimes with different results.
      const ordered = this.pairMap.get(`${b}|${a}`) !== result;
      const key = `${Math.min(a, b)}|${Math.max(a, b)}|${result}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const entry: FusionRecipeEntry = { a, b, result, tier, ordered, upgrade: PLANT_UPGRADES.get(a) === result && b === result };

      const rList = this.byResult.get(result) ?? [];
      rList.push(entry);
      this.byResult.set(result, rList);

      const iA = this.byIngredient.get(a) ?? [];
      iA.push(entry);
      this.byIngredient.set(a, iA);

      if (b !== a) {
        const iB = this.byIngredient.get(b) ?? [];
        iB.push(entry);
        this.byIngredient.set(b, iB);
      }

      const pA = this.partnersMap.get(a) ?? new Set<number>();
      pA.add(b);
      this.partnersMap.set(a, pA);

      const pB = this.partnersMap.get(b) ?? new Set<number>();
      pB.add(a);
      this.partnersMap.set(b, pB);
    }
    this.indexed = true;
  }

  getFusionResult(existingPlantId: number, incomingPlantId: number): number | null {
    this.ensureIndexed();
    return this.pairMap.get(`${existingPlantId}|${incomingPlantId}`) ?? null;
  }

  canFuse(existingPlantId: number, incomingPlantId: number): boolean {
    return this.getFusionResult(existingPlantId, incomingPlantId) !== null;
  }

  getRecipesProducing(resultId: number): FusionRecipeEntry[] {
    this.ensureIndexed();
    return this.byResult.get(resultId) ?? [];
  }

  getRecipesUsing(plantId: number): FusionRecipeEntry[] {
    this.ensureIndexed();
    return this.byIngredient.get(plantId) ?? [];
  }

  getCompatiblePartners(plantId: number): Set<number> {
    this.ensureIndexed();
    return this.partnersMap.get(plantId) ?? new Set<number>();
  }

  /** Returns the two parent plant IDs from the lowest-tier recipe producing `resultId`. */
  getPrimaryParents(resultId: number): [number, number] | null {
    const list = this.getRecipesProducing(resultId);
    if (list.length === 0 || list[0].upgrade) {
      return null;
    }
    let best = list[0];
    for (const r of list) {
      if (r.tier < best.tier) {
        best = r;
      }
    }
    return [best.a, best.b];
  }
}

export const fusionSystem = new FusionSystem();
