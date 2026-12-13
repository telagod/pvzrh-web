import type { AbyssRunState, DeckSlot, GardenPlantSlot, GardenSaveState, SaveProfile, TravelRunState } from '../types/game';
import { clampDifficulty } from './difficulty';
import { canUseSubCard } from './plantUnlocks';

const WEB_FORMAT = 'pvzrh-web-4.1';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(field: string): never {
  throw new Error(`存档字段「${field}」无效。`);
}

function numeric(value: unknown): number {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
}

function isCount(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isIds(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((id) => isCount(id));
}

function isGardenPlant(value: unknown): value is GardenPlantSlot {
  return isRecord(value) && isCount(value.uid) && isCount(value.slot, 7) && isCount(value.plantId) &&
    isCount(value.stage, 3) && typeof value.need === 'string' &&
    ['water', 'fertilizer', 'bugspray', 'music', 'happy'].includes(value.need) &&
    isCount(value.happyUntil) && isCount(value.lastCoinAt) &&
    (value.goldPot === undefined || typeof value.goldPot === 'boolean');
}

function isGarden(value: unknown): value is GardenSaveState {
  if (!isRecord(value) || !Array.isArray(value.plants) || value.plants.length > 8 || !value.plants.every(isGardenPlant)) {
    return false;
  }
  const plants = value.plants;
  return typeof value.scene === 'string' && ['day', 'morning', 'night', 'mushroom'].includes(value.scene) &&
    typeof value.goldWateringCan === 'boolean' && typeof value.phonographOwned === 'boolean' &&
    isCount(value.fertilizerCount) && isCount(value.bugSprayCount) &&
    isCount(value.nextUid) && value.nextUid > Math.max(0, ...plants.map((p) => p.uid)) &&
    new Set(plants.map((p) => p.slot)).size === plants.length &&
    new Set(plants.map((p) => p.uid)).size === plants.length;
}

function isTravel(value: unknown): value is TravelRunState {
  return isRecord(value) && typeof value.active === 'boolean' &&
    (value.mode === 'classic' || value.mode === 'inferno' || value.mode === 'cursed') &&
    isCount(value.round, 21) && value.round >= 1 && isCount(value.bestRound, 21) && isCount(value.points) &&
    typeof value.pendingStage === 'string' && ['battle', 'pick_buff', 'pick_zombie_buff', 'store'].includes(value.pendingStage) &&
    isStrings(value.plantBuffs) && isStrings(value.zombieBuffs) &&
    isIds(value.purchasedUltimates) && isStrings(value.clearedTravelLevels);
}

function isAbyss(value: unknown): value is AbyssRunState {
  return isRecord(value) && isCount(value.stage, 15) && value.stage >= 1 &&
    isCount(value.coins) && isCount(value.bestStage, 15) && isIds(value.warehouse) && isStrings(value.zombieBuffs);
}

/** Numeric decks from older saves encoded a sub-card as the second copy of the same plant. */
export function restoreDeckSlots(entries: unknown[], strict = false): DeckSlot[] {
  const slots: DeckSlot[] = [];
  for (const entry of entries) {
    const object = isRecord(entry);
    const plantId = numeric(object ? entry.plantId : entry);
    if (!isCount(plantId) || (object && entry.isSubCard !== undefined && typeof entry.isSubCard !== 'boolean')) {
      if (strict) invalid('lastDeck');
      continue;
    }
    const isSub = object ? entry.isSubCard === true : slots.some((s) => s.plantId === plantId);
    if (isSub && !canUseSubCard(plantId)) continue;
    if (slots.some((s) => s.plantId === plantId && Boolean(s.isSubCard) === isSub)) continue;
    slots.push(isSub ? { plantId, isSubCard: true } : { plantId });
    if (slots.length === 12) break;
  }
  return slots;
}

export function exportProfile(profile: SaveProfile): string {
  const { name, lastDeck, ...fields } = profile;
  return JSON.stringify({
    format: WEB_FORMAT,
    userName: name,
    ...fields,
    lastDeck: lastDeck.map((slot) => slot.plantId),
    lastDeckSlots: lastDeck,
    exportedAt: new Date().toISOString(),
  }, null, 2);
}

/** Returns only fields actually present, so a partial PC or legacy web backup can be merged safely. */
export function readProfileBackup(raw: unknown): Partial<SaveProfile> {
  if (!isRecord(raw)) throw new Error('存档必须是 JSON 对象。');
  const patch: Partial<SaveProfile> = {};
  const adv = raw.advLevel ?? raw.adventureLevel ?? raw.currentAdvLevel;
  if (adv !== undefined) {
    const level = numeric(adv);
    if (!Number.isFinite(level) || level < 1) invalid('advLevel');
    patch.advLevel = Math.min(45, Math.floor(level));
  }
  if (raw.classicAdventureCleared !== undefined) {
    if (typeof raw.classicAdventureCleared !== 'boolean') invalid('classicAdventureCleared');
    if (raw.classicAdventureCleared && patch.advLevel !== undefined && patch.advLevel < 45) invalid('advLevel');
    patch.classicAdventureCleared = raw.classicAdventureCleared;
    if (raw.classicAdventureCleared) patch.advLevel = 45;
  } else if (patch.advLevel !== undefined && patch.advLevel < 45) {
    patch.classicAdventureCleared = false;
  }
  for (const key of ['unlockedPlants', 'discoveredFusions', 'clearedExplore'] as const) {
    const value = key === 'clearedExplore' ? raw.clearedExplore ?? raw.clearedLevels : raw[key];
    if (value === undefined) continue;
    if (!Array.isArray(value)) invalid(key);
    const ids = value.map(numeric);
    if (!isIds(ids)) invalid(key);
    patch[key] = ids;
  }
  for (const key of ['starMainCleared', 'starSubCleared', 'clearedChallenges', 'clearedIz'] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    if (!Array.isArray(value) || !value.every((v) => typeof v === 'string' || isCount(v))) invalid(key);
    patch[key] = value.map(String);
  }
  for (const key of ['bestSurvivalFlags', 'bestSurvivalRounds', 'classicGoals'] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    if (!isRecord(value)) invalid(key);
    patch[key] = Object.fromEntries(Object.entries(value).map(([id, count]) => {
      const n = numeric(count);
      if (key === 'classicGoals' && (!/^(?:[1-9]|[1-3][0-9]|4[0-5])$/.test(id) || n > 3)) invalid(key);
      if (!isCount(n) || (key === 'bestSurvivalFlags' && !isCount(numeric(id)))) invalid(key);
      return [id, n];
    }));
  }
  const deck = raw.lastDeckSlots ?? raw.lastDeck;
  if (deck !== undefined) {
    if (!Array.isArray(deck)) invalid('lastDeck');
    patch.lastDeck = restoreDeckSlots(deck, true);
  }
  if (raw.garden !== undefined) {
    if (!isGarden(raw.garden)) invalid('garden');
    patch.garden = raw.garden;
  }
  if (raw.travel !== undefined) {
    if (!isTravel(raw.travel)) invalid('travel');
    patch.travel = raw.travel;
  }
  if (raw.abyss !== undefined) {
    if (!isAbyss(raw.abyss)) invalid('abyss');
    patch.abyss = raw.abyss;
  }

  // A name, coin balance or volume setting alone can also appear in unrelated JSON files.
  if (!Object.keys(patch).length && raw.format !== WEB_FORMAT && raw.theDifficulty === undefined) {
    throw new Error('未找到可识别的游戏进度，请选择 playerData.json 或网页版备份。');
  }
  if (raw.coins !== undefined) {
    if (!isCount(raw.coins)) invalid('coins');
    patch.coins = raw.coins;
  }
  const difficulty = raw.difficulty ?? raw.theDifficulty;
  if (difficulty !== undefined) {
    const n = numeric(difficulty);
    if (!Number.isFinite(n)) invalid('difficulty');
    patch.difficulty = clampDifficulty(n);
  }
  for (const key of ['musicVolume', 'soundVolume'] as const) {
    if (raw[key] === undefined) continue;
    const n = numeric(raw[key]);
    if (!Number.isFinite(n)) invalid(key);
    patch[key] = Math.max(0, Math.min(1, n));
  }
  for (const key of ['unlockAll', 'muted', 'autoCollect'] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') invalid(key);
    patch[key] = value;
  }
  if (!Object.keys(patch).length) throw new Error('存档没有可导入的数据。');
  const name = raw.userName ?? raw.name;
  if (name !== undefined) {
    if (typeof name !== 'string' || !name.trim()) invalid('userName');
    patch.name = name.trim();
  }
  return patch;
}
