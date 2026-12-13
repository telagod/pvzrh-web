import { assets } from '../assets/AssetLoader';
import { audio } from '../audio/AudioManager';
import type {
  AbyssRunState,
  BattleToolId,
  BoardConfig,
  DeckSlot,
  GardenSaveState,
  SaveProfile,
  SaveStore,
  TravelRunState,
  UnlockedToolsState,
} from '../types/game';
import { clampDifficulty, DEFAULT_DIFFICULTY } from './difficulty';
import { exportProfile, readProfileBackup, restoreDeckSlots } from './profileBackup';
import { SaveJournal, type SaveAction, type SaveChange } from './saveJournal';
import {
  evaluatePlantUnlocked,
  REWARD_TRACKED_PLANT_IDS,
  SUPER_CHALLENGE_UNLOCKS,
  TOOL_UNLOCK_RULES,
  TRACKED_UNLOCK_TOOLS,
  usesPresetCardsOnly,
} from './plantUnlocks';

const STORAGE_VERSION = 5;

/** Base starter plant IDs unlocked from day 1 (PeaShooter + SunFlower). */
export const STARTER_PLANT_IDS: number[] = [0, 1];

export function makeDefaultGarden(now = Date.now()): GardenSaveState {
  return {
    scene: 'day',
    goldWateringCan: false,
    fertilizerCount: 5,
    bugSprayCount: 5,
    phonographOwned: false,
    nextUid: 4,
    plants: [
      { uid: 1, slot: 0, plantId: 0, stage: 1, need: 'water', happyUntil: 0, lastCoinAt: now },
      { uid: 2, slot: 2, plantId: 1, stage: 2, need: 'fertilizer', happyUntil: 0, lastCoinAt: now },
      { uid: 3, slot: 5, plantId: 1000, stage: 1, need: 'water', happyUntil: 0, lastCoinAt: now, goldPot: true },
    ],
  };
}

export function makeDefaultTravel(): TravelRunState {
  return {
    active: false,
    mode: 'classic',
    round: 1,
    points: 500,
    plantBuffs: [],
    zombieBuffs: [],
    purchasedUltimates: [],
    pendingStage: 'battle',
    bestRound: 0,
    clearedTravelLevels: [],
  };
}

export function makeDefaultAbyss(): AbyssRunState {
  return {
    stage: 1,
    coins: 300,
    warehouse: [0, 1, 2, 3, 6, 13],
    zombieBuffs: [],
    bestStage: 0,
  };
}

function makeDefaultProfile(name = '戴夫的邻居', now = Date.now()): SaveProfile {
  return {
    name,
    advLevel: 1,
    classicAdventureCleared: false,
    classicGoals: {},
    starMainCleared: [],
    starSubCleared: [],
    clearedChallenges: [],
    clearedIz: [],
    unlockAll: false,
    unlockedPlants: [...STARTER_PLANT_IDS],
    discoveredFusions: [],
    clearedExplore: [],
    bestSurvivalFlags: {},
    bestSurvivalRounds: {},
    lastDeck: [],
    difficulty: DEFAULT_DIFFICULTY,
    musicVolume: 0.55,
    soundVolume: 0.85,
    muted: false,
    autoCollect: false,
    coins: 1500,
    garden: makeDefaultGarden(now),
    travel: makeDefaultTravel(),
    abyss: makeDefaultAbyss(),
  };
}

function normalizeStore(parsed: Partial<SaveStore> | null, now: number): SaveStore {
  if (parsed && parsed.profiles && typeof parsed.activeName === 'string') {
    const isLegacyV1 = !parsed.version || parsed.version < 2;
    const active = Object.hasOwn(parsed.profiles, parsed.activeName)
      ? parsed.activeName
      : Object.keys(parsed.profiles)[0] || '戴夫的邻居';
    const normalized: Record<string, SaveProfile> = Object.create(null);
    for (const [k, v] of Object.entries(parsed.profiles)) {
      const def = makeDefaultProfile(v?.name || k, now);
      const disc = Array.isArray(v?.discoveredFusions) ? v.discoveredFusions : [];
      const unlocked = isLegacyV1
        ? Array.from(new Set([...STARTER_PLANT_IDS, ...disc]))
        : Array.isArray(v?.unlockedPlants)
          ? v.unlockedPlants
          : [...STARTER_PLANT_IDS];
      const defGarden = makeDefaultGarden(now);
      const rawGarden = v?.garden as Partial<GardenSaveState> | undefined;
      const garden: GardenSaveState = {
        ...defGarden,
        ...(rawGarden ?? {}),
        plants: Array.isArray(rawGarden?.plants) ? rawGarden.plants : defGarden.plants,
      };
      const defTravel = makeDefaultTravel();
      const rawTravel = v?.travel as Partial<TravelRunState> | undefined;
      const travel: TravelRunState = {
        ...defTravel,
        ...(rawTravel ?? {}),
        plantBuffs: Array.isArray(rawTravel?.plantBuffs) ? rawTravel.plantBuffs : [],
        zombieBuffs: Array.isArray(rawTravel?.zombieBuffs) ? rawTravel.zombieBuffs : [],
        purchasedUltimates: Array.isArray(rawTravel?.purchasedUltimates)
          ? rawTravel.purchasedUltimates
          : [],
        clearedTravelLevels: Array.isArray(rawTravel?.clearedTravelLevels)
          ? rawTravel.clearedTravelLevels
          : [],
      };
      const defAbyss = makeDefaultAbyss();
      const rawAbyss = v?.abyss as Partial<AbyssRunState> | undefined;
      const abyss: AbyssRunState = {
        ...defAbyss,
        ...(rawAbyss ?? {}),
        warehouse: Array.isArray(rawAbyss?.warehouse) ? rawAbyss.warehouse : defAbyss.warehouse,
        zombieBuffs: Array.isArray(rawAbyss?.zombieBuffs) ? rawAbyss.zombieBuffs : [],
      };
      normalized[k] = {
        ...def,
        ...v,
        name: v?.name || k,
        classicAdventureCleared: v?.classicAdventureCleared === true,
        classicGoals: v?.classicGoals && typeof v.classicGoals === 'object' ? v.classicGoals : {},
        advLevel: v?.classicAdventureCleared === true ? 45 : Math.max(1, Math.min(45, Math.floor(Number(v?.advLevel) || 1))),
        unlockedPlants: unlocked,
        discoveredFusions: disc,
        clearedExplore: Array.isArray(v?.clearedExplore) ? v.clearedExplore : [],
        starMainCleared: Array.isArray(v?.starMainCleared) ? v.starMainCleared : [],
        starSubCleared: Array.isArray(v?.starSubCleared) ? v.starSubCleared : [],
        clearedChallenges: Array.isArray(v?.clearedChallenges) ? v.clearedChallenges : [],
        clearedIz: Array.isArray(v?.clearedIz) ? v.clearedIz : [],
        bestSurvivalFlags: v?.bestSurvivalFlags && typeof v.bestSurvivalFlags === 'object' ? v.bestSurvivalFlags : {},
        bestSurvivalRounds:
          v?.bestSurvivalRounds && typeof v.bestSurvivalRounds === 'object'
            ? v.bestSurvivalRounds
            : {},
        lastDeck: Array.isArray(v?.lastDeck) ? restoreDeckSlots(v.lastDeck) : [],
        difficulty: clampDifficulty(v?.difficulty),
        coins: typeof v?.coins === 'number' && Number.isFinite(v.coins) ? Math.max(0, v.coins) : def.coins,
        garden,
        travel,
        abyss,
      };
    }
    if (!normalized[active]) {
      normalized[active] = makeDefaultProfile(active, now);
    }
    return { version: STORAGE_VERSION, activeName: active, profiles: normalized };
  }
  const def = makeDefaultProfile('戴夫的邻居', now);
  return { version: STORAGE_VERSION, activeName: def.name, profiles: { [def.name]: def } };
}

function addOnce<T>(list: T[], value: T): void {
  if (!list.includes(value)) list.push(value);
}

function changedFields<T extends object>(previous: T, next: T): Partial<T> {
  if (previous === next) return { ...next };
  const patch: Partial<T> = {};
  for (const key of Object.keys(next) as (keyof T)[]) {
    if (previous[key] !== next[key] && JSON.stringify(previous[key]) !== JSON.stringify(next[key])) {
      patch[key] = next[key];
    }
  }
  return patch;
}

/** Replay an edit against its originating profile, even if another tab selected a different one. */
function applyChange(store: SaveStore, { name, at, action }: SaveChange): void {
  if (action.kind === 'select' || action.kind === 'import') {
    if (!Object.hasOwn(store.profiles, name)) {
      store.profiles = { ...store.profiles, [name]: makeDefaultProfile(name, at) };
    }
    store.activeName = name;
  }
  if (!Object.hasOwn(store.profiles, name)) return;
  const profile = store.profiles[name];
  switch (action.kind) {
    case 'select':
      break;
    case 'delete':
      if (Object.keys(store.profiles).length > 1) {
        delete store.profiles[name];
        if (store.activeName === name) store.activeName = Object.keys(store.profiles)[0];
      }
      break;
    case 'import':
    case 'update':
      Object.assign(profile, structuredClone(action.patch));
      break;
    case 'reset': {
      const { difficulty, musicVolume, soundVolume, muted, autoCollect } = profile;
      store.profiles[name] = { ...makeDefaultProfile(name, at), difficulty, musicVolume, soundVolume, muted, autoCollect };
      break;
    }
    case 'garden':
      profile.garden = { ...profile.garden, ...action.patch };
      break;
    case 'travel':
      profile.travel = { ...profile.travel, ...action.patch };
      break;
    case 'abyss':
      profile.abyss = { ...profile.abyss, ...action.patch };
      break;
    case 'coins':
      profile.coins = Math.max(0, Math.round(profile.coins + action.delta));
      break;
    case 'fusion':
      addOnce(profile.discoveredFusions, action.id);
      addOnce(profile.unlockedPlants, action.id);
      break;
    case 'adventure':
      profile.advLevel = Math.max(profile.advLevel, Math.min(45, action.id + 1));
      if (action.goals) profile.classicGoals[action.id] = (profile.classicGoals[action.id] ?? 0) | action.goals;
      if (action.id === 45) profile.classicAdventureCleared = true;
      break;
    case 'explore':
      addOnce(profile.clearedExplore, action.id);
      break;
    case 'win':
      addOnce(profile[action.list], action.id);
      if (action.list === 'clearedChallenges') {
        const reward = SUPER_CHALLENGE_UNLOCKS[action.id];
        if (reward !== undefined) addOnce(profile.unlockedPlants, reward);
      }
      break;
    case 'travelWin':
      addOnce(profile.travel.clearedTravelLevels, action.id);
      break;
    case 'survivalFlags':
      if (action.count > (profile.bestSurvivalFlags[action.scene] ?? 0)) {
        profile.bestSurvivalFlags[action.scene] = action.count;
      }
      break;
    case 'survivalRound':
      if (action.count > (profile.bestSurvivalRounds[action.level] ?? 0)) {
        profile.bestSurvivalRounds[action.level] = action.count;
      }
      break;
  }
}

class SaveManager {
  private readonly journal = new SaveJournal(normalizeStore, applyChange);
  private store: SaveStore;
  private activeName: string;
  private stale = false;
  private unsaved: SaveChange[] = [];

  constructor() {
    try {
      const state = this.journal.read();
      this.store = state.store;
      if (state.migrate || state.keys.length) this.journal.compact();
    } catch {
      this.store = normalizeStore(null, Date.now());
    }
    this.activeName = this.store.activeName;
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (this.journal.ownsKey(e.key)) this.stale = true;
      });
    }
    this.syncAudio();
  }

  private refresh(): void {
    if (!this.stale) return;
    try {
      const previous = this.store.profiles[this.activeName];
      const { store } = this.journal.read();
      for (const change of this.unsaved) applyChange(store, change);
      this.store = store;
      if (!Object.hasOwn(store.profiles, this.activeName)) this.activeName = store.activeName;
      this.stale = false;
      const current = store.profiles[this.activeName];
      if (current.muted !== previous.muted || current.musicVolume !== previous.musicVolume || current.soundVolume !== previous.soundVolume) {
        this.syncAudio();
      }
    } catch { /* Keep the current session usable if browser storage is unavailable. */ }
  }

  private commit(action: SaveAction, name = this.activeName): boolean {
    const change = { name, at: Date.now(), action: structuredClone(action) };
    const batch = [...this.unsaved, change];
    let persisted = false;
    try {
      const { store, revision } = this.journal.read(change.at);
      for (const edit of batch) applyChange(store, edit);
      this.journal.append(revision, batch);
      this.store = store;
      this.unsaved = [];
      this.stale = false;
      persisted = true;
    } catch {
      // Imported data is acknowledged only after it is durable.
      if (action.kind === 'import') return false;
      this.unsaved.push(change);
      applyChange(this.store, change);
    }
    const previous = this.activeName;
    if (action.kind === 'select' || action.kind === 'import' || !Object.hasOwn(this.store.profiles, previous)) {
      this.activeName = this.store.activeName;
    }
    const audioChanged = action.kind === 'update' && (
      action.patch.muted !== undefined || action.patch.musicVolume !== undefined || action.patch.soundVolume !== undefined
    );
    if (previous !== this.activeName || action.kind === 'import' || audioChanged) this.syncAudio();
    if (persisted) this.journal.compact();
    return persisted;
  }

  private syncAudio(): void {
    const p = this.store.profiles[this.activeName];
    audio.applySettings(p.musicVolume, p.soundVolume, p.muted);
  }

  get current(): SaveProfile {
    this.refresh();
    return this.store.profiles[this.activeName];
  }

  listProfiles(): SaveProfile[] {
    this.refresh();
    return Object.values(this.store.profiles);
  }

  switchProfile(name: string): void {
    const clean = name.trim();
    if (clean) this.commit({ kind: 'select' }, clean);
  }

  deleteProfile(name: string): void {
    this.commit({ kind: 'delete' }, name);
  }

  update(patch: Partial<SaveProfile>): void {
    if (patch.difficulty !== undefined) patch = { ...patch, difficulty: clampDifficulty(patch.difficulty) };
    this.commit({ kind: 'update', patch });
  }

  recordFusion(id: number): void {
    // The same fusion can happen dozens of times in one fight. Don't
    // reread and serialize the whole journal for a discovery we have saved.
    const profile = this.current;
    if (!this.unsaved.length && profile.discoveredFusions.includes(id) && profile.unlockedPlants.includes(id)) return;
    this.commit({ kind: 'fusion', id });
  }

  recordAdventureWin(id: number, goals = 0): void {
    this.commit({ kind: 'adventure', id, goals });
  }

  recordStarMainWin(id: string): void {
    this.commit({ kind: 'win', list: 'starMainCleared', id });
  }

  recordStarSubWin(id: string): void {
    this.commit({ kind: 'win', list: 'starSubCleared', id });
  }

  recordChallengeWin(id: string): void {
    this.commit({ kind: 'win', list: 'clearedChallenges', id });
  }

  recordIzWin(id: string): void {
    this.commit({ kind: 'win', list: 'clearedIz', id });
  }

  recordExploreWin(id: number): void {
    this.commit({ kind: 'explore', id });
  }

  recordSurvivalFlags(scene: number, count: number): void {
    this.commit({ kind: 'survivalFlags', scene, count });
  }

  recordSurvivalRound(level: string, count: number): void {
    this.commit({ kind: 'survivalRound', level, count });
  }

  setLastDeck(deck: (number | DeckSlot)[]): void {
    this.update({ lastDeck: restoreDeckSlots(deck) });
  }

  addCoins(delta: number): void {
    this.commit({ kind: 'coins', delta });
  }

  updateGarden(patch: Partial<GardenSaveState>): void {
    this.commit({ kind: 'garden', patch });
  }

  setGarden(garden: GardenSaveState): void {
    this.updateGarden(changedFields(this.store.profiles[this.activeName].garden, garden));
  }

  setTravel(travel: TravelRunState): void {
    this.commit({ kind: 'travel', patch: changedFields(this.store.profiles[this.activeName].travel, travel) });
  }

  recordTravelLevelWin(id: string): void {
    this.commit({ kind: 'travelWin', id });
  }

  setAbyss(abyss: AbyssRunState): void {
    this.commit({ kind: 'abyss', patch: changedFields(this.store.profiles[this.activeName].abyss, abyss) });
  }

  unlockAllLevels(): void {
    this.update({ advLevel: 45, classicAdventureCleared: true, unlockAll: true, unlockedPlants: this.getAllCatalogPlantIds() });
  }

  resetProgress(): void {
    this.commit({ kind: 'reset' });
  }

  isPlantUnlocked(plantId: number, board?: BoardConfig): boolean {
    if (board && usesPresetCardsOnly(board)) {
      return board.presetCards?.includes(plantId) ?? false;
    }
    if (board?.mode === 'sandbox') {
      return true;
    }
    if (board?.presetCards?.includes(plantId)) {
      return true;
    }
    if (board?.mode === 'travel' && this.current.travel.purchasedUltimates.includes(plantId)) {
      return true;
    }
    return evaluatePlantUnlocked(plantId, this.current);
  }

  getUnlockedPlantSet(): Set<number> {
    const out = new Set<number>();
    const prof = this.current;
    for (const id of REWARD_TRACKED_PLANT_IDS) {
      if (evaluatePlantUnlocked(id, prof)) {
        out.add(id);
      }
    }
    for (const id of prof.discoveredFusions) {
      out.add(id);
    }
    return out;
  }

  getUnlockedToolIds(): Set<BattleToolId> {
    const out = new Set<BattleToolId>();
    const prof = this.current;
    for (const id of TRACKED_UNLOCK_TOOLS) {
      if (TOOL_UNLOCK_RULES[id].check(prof)) {
        out.add(id);
      }
    }
    return out;
  }

  getUnlockedTools(board?: BoardConfig): UnlockedToolsState {
    if (board?.mode === 'iz') {
      return { shovel: false, glove: false, hammer: false, wheelbarrow: false, fertilizer: false };
    }
    if (board?.mode === 'sandbox') {
      return { shovel: true, glove: true, hammer: true, wheelbarrow: true, fertilizer: true };
    }
    const prof = this.current;
    const out: UnlockedToolsState = {
      shovel: TOOL_UNLOCK_RULES.shovel.check(prof),
      glove: TOOL_UNLOCK_RULES.glove.check(prof),
      hammer: TOOL_UNLOCK_RULES.hammer.check(prof),
      wheelbarrow: TOOL_UNLOCK_RULES.wheelbarrow.check(prof),
      fertilizer: TOOL_UNLOCK_RULES.fertilizer.check(prof),
    };
    if (board?.mode === 'explore') {
      out.glove = true;
      const tips = board.tips ?? '';
      if (tips.includes('手推车')) out.wheelbarrow = true;
      if (tips.includes('锤子') || tips.includes('重锤') || tips.includes('大锤')) out.hammer = true;
      if (tips.includes('肥料')) out.fertilizer = true;
    }
    if (board?.forceUnlockTools) {
      Object.assign(out, board.forceUnlockTools);
    }
    return out;
  }

  getAllCatalogPlantIds(): number[] {
    try {
      return Object.keys(assets.catalog.plants).map((k) => Number(k));
    } catch {
      return [...STARTER_PLANT_IDS];
    }
  }

  /**
   * Imports either a web-exported profile JSON or a PC `playerData.json` save file.
   */
  importProfileJson(text: string): { ok: boolean; message: string } {
    try {
      const patch = readProfileBackup(JSON.parse(text));
      const name = patch.name ?? this.current.name;
      if (patch.unlockedPlants) {
        patch.unlockedPlants = Array.from(new Set([...STARTER_PLANT_IDS, ...patch.unlockedPlants]));
      }
      if (!this.commit({ kind: 'import', patch }, name)) {
        return { ok: false, message: '无法写入浏览器存储，请检查可用空间后重试。' };
      }
      return { ok: true, message: `已成功导入存档「${name}」（冒险第 ${this.current.advLevel} 关）。` };
    } catch (err) {
      return { ok: false, message: `导入失败：${(err as Error).message}` };
    }
  }

  exportProfileJson(): string {
    return exportProfile(this.current);
  }
}

export const saveManager = new SaveManager();
