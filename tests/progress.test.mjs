import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, beforeEach, test } from 'node:test';
import { createServer } from 'vite';

const key = 'pvz_web_save_v1';
const records = new Map();
Object.defineProperty(globalThis, 'localStorage', { value: {
  get length() { return records.size; },
  key: (index) => [...records.keys()][index] ?? null,
  getItem: (name) => records.get(name) ?? null,
  setItem: (name, value) => records.set(name, value),
  removeItem: (name) => records.delete(name),
}, configurable: true });
// Pixi reads the user agent at module initialization, including on Node 20.
globalThis.navigator ??= { userAgent: 'node' };
const vite = await createServer({
  configFile: false,
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
});
after(() => vite.close());
const { saveManager } = await vite.ssrLoadModule('/src/save/SaveManager.ts');
const SaveManager = saveManager.constructor;
beforeEach(() => records.clear());

test('classic stars accumulate over replays and tabs, survive backups and reset with the profile', () => {
  const a = new SaveManager();
  const b = new SaveManager();
  a.recordAdventureWin(9, 1);
  b.recordAdventureWin(9, 2);
  a.recordAdventureWin(9);
  b.recordAdventureWin(45, 1);
  const expected = { 9: 3, 45: 1 };
  const merged = new SaveManager();
  assert.deepEqual(merged.current.classicGoals, expected);
  const backup = merged.exportProfileJson();
  records.clear();
  const restored = new SaveManager();
  assert.deepEqual(restored.current.classicGoals, {});
  assert.equal(restored.importProfileJson(backup).ok, true);
  assert.equal(restored.importProfileJson('{"advLevel":45}').ok, true);
  assert.deepEqual(new SaveManager().current.classicGoals, expected);
  for (const classicGoals of [{ 46: 3 }, { 0: 2 }, { 1: 4 }, { 9: -1 }, { 12: 0.5 }]) {
    assert.equal(restored.importProfileJson(JSON.stringify({ advLevel: 7, classicGoals })).ok, false);
  }
  assert.deepEqual(new SaveManager().current.classicGoals, expected);
  restored.resetProgress();
  assert.deepEqual(new SaveManager().current.classicGoals, {});
});

test('repeated discoveries skip storage writes but still retry after a failed save', (t) => {
  const save = new SaveManager();
  const write = t.mock.method(localStorage, 'setItem');
  write.mock.mockImplementationOnce(() => { throw new Error('full'); });
  save.recordFusion(1000);
  assert.deepEqual(save.current.discoveredFusions, [1000]);
  save.recordFusion(1000);
  assert.deepEqual(new SaveManager().current.discoveredFusions, [1000]);
  write.mock.resetCalls();
  save.recordFusion(1000);
  assert.equal(write.mock.callCount(), 0);
});

async function loadAssets(t) {
  const { assets } = await vite.ssrLoadModule('/src/assets/AssetLoader.ts');
  t.mock.method(globalThis, 'fetch', async (path) => {
    const file = new URL('../public/' + path, import.meta.url);
    return new Response(await readFile(file));
  });
  await assets.init();
  return assets;
}

test('full seed portraits and the combat texture index point to bundled WebP files', async t => {
  const assets = await loadAssets(t);
  const { FULL_PORTRAIT_IDS } = await vite.ssrLoadModule('/src/assets/AssetLoader.ts');
  assert.equal(new Set(FULL_PORTRAIT_IDS).size, FULL_PORTRAIT_IDS.length);
  const urls = new Set([assets.getPlantPortraitUrl(1120)]);
  for (const id of FULL_PORTRAIT_IDS) {
    assert.ok(assets.getPlant(id)?.hasRig, String(id));
    const url = assets.getPlantPortraitUrl(id);
    assert.equal(url, `assets/portraits/full/p_${id}.webp`);
    urls.add(url);
  }
  for (const key of Object.keys(assets.catalog.bullets)) urls.add(assets.getBulletTextureUrl(key));
  for (const url of urls) {
    const bytes = await readFile(new URL('../public/' + url, import.meta.url));
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', url);
    assert.equal(bytes.readUInt32LE(4) + 8, bytes.length, url);
  }
});

test('rig eviction counts decoded pixels, respects paused and loading assets, and disposes each atlas once', async (t) => {
  const { assets } = await vite.ssrLoadModule('/src/assets/AssetLoader.ts');
  const loader = new assets.constructor();
  function addRig(key, side) {
    const atlas = key + '.webp';
    const tex = { width: side, height: side, destroy: t.mock.fn() };
    const frames = [{ destroy: t.mock.fn() }, { destroy: t.mock.fn() }];
    const data = { atlas, atlasW: side, atlasH: side };
    const rig = { key, data, atlasTexture: tex, spriteTextures: frames };
    loader._rigCache.set(key, rig);
    loader._texCache.set(atlas, tex);
    return rig;
  }
  const common = addRig('common:sun', 512);
  const live = addRig('plant:1000', 512);
  loader._rigPromises.set('plant:2', Promise.resolve(null));
  const retained = loader.retainedRigKeys();
  const pending = addRig('plant:2', 512);
  const large = addRig('plant:44', 1024);
  const recent = addRig('plant:0', 512);
  loader.trimRigCache(retained, 80, 3 * 1024 * 1024);
  assert.equal(loader.getCachedRig(large.key), undefined);
  assert.equal(loader.getCachedTexture(large.data.atlas), undefined);
  for (const frame of large.spriteTextures) assert.deepEqual(frame.destroy.mock.calls[0].arguments, [false]);
  assert.deepEqual(large.atlasTexture.destroy.mock.calls[0].arguments, [true]);
  for (const rig of [common, live, pending, recent]) {
    assert.equal(loader.getCachedRig(rig.key), rig);
    assert.equal(rig.atlasTexture.destroy.mock.callCount(), 0);
  }
  loader.trimCaches(1, 0);
  assert.equal(large.atlasTexture.destroy.mock.callCount(), 1);
  assert.equal(loader.getCachedTexture(recent.data.atlas), recent.atlasTexture);
  assert.equal(loader.getCachedRig(common.key), common);
  assert.equal(loader.getCachedRig(live.key), undefined);
});

test('between screens old large lawns are released even below the count limit, leaving UI and bullets intact', async (t) => {
  const { assets } = await vite.ssrLoadModule('/src/assets/AssetLoader.ts');
  const loader = new assets.constructor();
  const textures = ['assets/ui/menu', 'assets/bullets/pea', 'first', 'second', 'recent'];
  for (const key of textures) loader._texCache.set(key, { width: 2048, height: 2048, destroy: t.mock.fn() });
  const oldest = loader.getCachedTexture('first');
  loader.trimCaches();
  assert.equal(oldest.destroy.mock.callCount(), 1);
  for (const key of ['assets/ui/menu', 'assets/bullets/pea', 'recent']) {
    assert.equal(loader.getCachedTexture(key).destroy.mock.callCount(), 0);
  }
});

test('web backup restores the entire profile, including explicit sub-cards, after a restart', () => {
  const save = new SaveManager();
  save.switchProfile('存档往返');
  save.recordAdventureWin(9);
  save.recordFusion(1000);
  save.update({ coins: 2734, muted: true, difficulty: 4 });
  save.updateGarden({
    scene: 'night', fertilizerCount: 13, goldWateringCan: true,
    plants: [{ ...save.current.garden.plants[0], slot: 6, stage: 3, need: 'music', goldPot: true }],
  });
  save.setTravel({ ...save.current.travel, active: true, mode: 'cursed', round: 8, points: 0,
    purchasedUltimates: [904], plantBuffs: ['pb_glv'], pendingStage: 'pick_zombie_buff' });
  save.setAbyss({ stage: 5, bestStage: 4, coins: 0, warehouse: [13, 17], zombieBuffs: ['test'] });
  save.setLastDeck([{ plantId: 0 }, { plantId: 1, isSubCard: true }, { plantId: 0, isSubCard: true }]);
  const expected = structuredClone(save.current);
  const json = save.exportProfileJson();
  assert.deepEqual(JSON.parse(json).lastDeck, [0, 1, 0]);
  records.clear();
  assert.equal(new SaveManager().importProfileJson(json).ok, true);
  assert.deepEqual(new SaveManager().current, expected);
});

test('partial PC and older web backups update the named profile without replacing omitted progress', () => {
  const save = new SaveManager();
  save.switchProfile('旧档');
  save.update({ coins: 2500 });
  save.updateGarden({ fertilizerCount: 17 });
  save.setTravel({ ...save.current.travel, round: 5 });
  save.setAbyss({ ...save.current.abyss, stage: 3 });
  save.switchProfile('另一档');
  for (const legacy of [
    { userName: '旧档', currentAdvLevel: '12', clearedLevels: [1001] },
    { name: '旧档', format: 'pvzrh-web-4.1', advLevel: 12, lastDeck: [0, 1, 0] },
  ]) {
    assert.equal(save.importProfileJson(JSON.stringify(legacy)).ok, true);
    const profile = new SaveManager().current;
    assert.equal(profile.name, '旧档');
    assert.equal(profile.advLevel, 12);
    assert.deepEqual(profile.clearedExplore, [1001]);
    assert.deepEqual([profile.coins, profile.garden.fertilizerCount, profile.travel.round, profile.abyss.stage],
      [2500, 17, 5, 3]);
  }
  assert.deepEqual(save.current.lastDeck, [{ plantId: 0 }, { plantId: 1 }, { plantId: 0, isSubCard: true }]);
  save.switchProfile('另一档');
  assert.equal(save.current.advLevel, 1);
});

test('unrecognized and damaged imports leave every profile and the active name intact', (t) => {
  const save = new SaveManager();
  save.switchProfile('保留进度');
  save.recordAdventureWin(9);
  const before = records.get(key);
  for (const text of ['{', '{}', '[]', 'null', '{"name":"路人","coins":5}', '{"advLevel":"坏数据"}',
    '{"userName":"其他档","advLevel":2,"garden":{"plants":[{}]}}']) {
    assert.equal(save.importProfileJson(text).ok, false, text);
    assert.equal(records.get(key), before);
  }
  t.mock.method(localStorage, 'setItem', () => { throw new Error('quota'); });
  assert.equal(save.importProfileJson('{"userName":"其他档","advLevel":2}').ok, false);
  assert.equal(save.current.name, '保留进度');
  assert.equal(save.current.advLevel, 10);
  assert.equal(records.get(key), before);
});

test('legacy local decks migrate duplicate normal cards and survive subsequent reloads', () => {
  records.set(key, JSON.stringify({ version: 3, activeName: '旧档', profiles: {
    '旧档': { name: '旧档', lastDeck: [1, 0, 1, 11, 11] },
  } }));
  const expected = [{ plantId: 1 }, { plantId: 0 }, { plantId: 1, isSubCard: true }, { plantId: 11 }];
  assert.deepEqual(new SaveManager().current.lastDeck, expected);
  assert.deepEqual(JSON.parse(records.get(key)).profiles['旧档'].lastDeck, expected);
  assert.deepEqual(new SaveManager().current.lastDeck, expected);
});

test('a stale tab saves to its own profile and keeps another tab’s new or deleted profile intact', () => {
  const a = new SaveManager();
  const b = new SaveManager();
  const original = a.current.name;
  a.recordAdventureWin(1);
  a.switchProfile('新玩家');
  a.addCoins(75);
  b.update({ muted: true });
  const fresh = new SaveManager();
  assert.equal(fresh.current.name, '新玩家');
  assert.equal(fresh.current.coins, 1575);
  assert.equal(fresh.current.muted, false);
  const older = fresh.listProfiles().find((p) => p.name === original);
  assert.equal(older.advLevel, 2);
  assert.equal(older.muted, true);
  b.deleteProfile('新玩家');
  a.recordFusion(1000);
  const remaining = new SaveManager().listProfiles();
  assert.deepEqual(remaining.map((p) => p.name), [original]);
  assert.deepEqual(remaining[0].discoveredFusions, []);
});

test('simultaneous edits and an interrupted checkpoint survive reload exactly once', async (t) => {
  const { SaveJournal } = await vite.ssrLoadModule('/src/save/saveJournal.ts');
  const deferred = t.mock.method(SaveJournal.prototype, 'compact', () => {});
  const a = new SaveManager();
  const b = new SaveManager();
  let overlap = true;
  t.mock.method(localStorage, 'setItem', (name, value) => {
    if (overlap) {
      overlap = false;
      b.recordFusion(1001);
      b.addCoins(75);
    }
    records.set(name, value);
  });
  a.recordFusion(1000);
  a.addCoins(25);
  const verify = () => {
    const profile = new SaveManager().current;
    assert.deepEqual([...profile.discoveredFusions].sort(), [1000, 1001]);
    assert.equal(profile.coins, 1600);
  };
  verify(); // Both pages could close before a checkpoint runs.
  deferred.mock.restore();
  const retained = t.mock.method(localStorage, 'removeItem', () => {});
  verify(); // Snapshot written, records still on disk.
  verify();
  retained.mock.restore();
  verify();
  assert.deepEqual([...records.keys()], [key]);
});

test('classic level 45 records a distinct completion, including backup, migration and reset', () => {
  records.set(key, JSON.stringify({ version: 4, activeName: '老玩家', profiles: {
    '老玩家': { name: '老玩家', advLevel: 45 },
  } }));
  const save = new SaveManager();
  assert.equal(save.current.classicAdventureCleared, false);
  save.recordAdventureWin(44);
  assert.equal(save.current.classicAdventureCleared, false);
  save.recordAdventureWin(45);
  const fresh = new SaveManager();
  assert.equal(fresh.current.advLevel, 45);
  assert.equal(fresh.current.classicAdventureCleared, true);
  const backup = fresh.exportProfileJson();
  records.clear();
  assert.equal(new SaveManager().importProfileJson(backup).ok, true);
  assert.equal(new SaveManager().current.classicAdventureCleared, true);
  const legacy = new SaveManager();
  legacy.importProfileJson('{"userName":"老玩家","advLevel":45}');
  assert.equal(legacy.current.classicAdventureCleared, true);
  legacy.resetProgress();
  assert.equal(new SaveManager().current.classicAdventureCleared, false);
});

test('resetting all progress removes fusion unlocks and keeps player preferences', () => {
  const save = new SaveManager();
  save.update({ difficulty: 4, muted: true });
  save.recordFusion(1000);
  save.resetProgress();
  const fresh = new SaveManager();
  assert.deepEqual(fresh.current.discoveredFusions, []);
  assert.equal(fresh.isPlantUnlocked(1000), false);
  assert.equal(fresh.isPlantUnlocked(0), true);
  assert.equal(fresh.current.difficulty, 4);
  assert.equal(fresh.current.muted, true);
});

test('level setup respects authored glove cooldowns and the Abyss warehouse', async (t) => {
  const assets = await loadAssets(t);
  const { buildExploreBoardConfig, buildRecommendedDeck, getClassicAdventureLevels } =
    await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { buildAbyssStageBoardConfig } = await vite.ssrLoadModule('/src/ui/AbyssMode.ts');
  for (const level of assets.catalog.exploreLevels) {
    assert.equal(buildExploreBoardConfig(level, 2).gloveCooldown, level.gloveCD, level.name);
  }
  saveManager.update({ advLevel: 10, unlockAll: true });
  const warehouse = [0, 1, 2, 3, 6, 13];
  const abyss = buildAbyssStageBoardConfig(1, warehouse, 2);
  assert.deepEqual(buildRecommendedDeck(abyss), warehouse);
  assert.equal(saveManager.isPlantUnlocked(4, abyss), false);
  assert.deepEqual(buildRecommendedDeck(buildAbyssStageBoardConfig(1, [], 2)), []);
  assert.ok(buildRecommendedDeck(getClassicAdventureLevels(2)[0]).includes(4));
});

test('every restricted exploration uses its own cards in recommendations, chooser and battle', async (t) => {
  const assets = await loadAssets(t);
  t.mock.method(assets, 'loadPlantRig', async () => null);
  const { buildExploreBoardConfig, buildRecommendedDeck } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { BoardEngine } = await vite.ssrLoadModule('/src/engine/BoardEngine.ts');
  const { SeedChooser } = await vite.ssrLoadModule('/src/ui/SeedChooser.ts');
  for (const unlockAll of [false, true]) {
    saveManager.update({ unlockAll });
    for (const level of assets.catalog.exploreLevels) {
      const config = buildExploreBoardConfig(level, 2);
      if (!config.restrictToPresetCards) continue;
      const deck = buildRecommendedDeck(config);
      assert.ok(deck.length && deck.every((id) => config.presetCards.includes(id)), level.name);
    }
  }
  const config = buildExploreBoardConfig(assets.catalog.exploreLevels.find((level) => level.name === '魅惑坚果'), 2);
  const slots = [{ plantId: 0 }, { plantId: 1147 }, { plantId: 1, isSubCard: true }];
  const chooser = new SeedChooser({}, { config, initialDeck: slots });
  assert.equal(chooser.tab, 'preset');
  assert.deepEqual(chooser.selected, [{ plantId: 1147 }]);
  const board = new BoardEngine({}, config, { onHudUpdate() {} });
  t.after(() => board.destroy());
  board.setDeckSlots(slots);
  assert.deepEqual(board.getSnapshot().cards.map((c) => c.plantId), [1147]);
});

test('I, Zombie 1-2 grants sun when a sunflower is eaten and grants none for waiting', async (t) => {
  const assets = await loadAssets(t);
  for (const method of ['loadPlantRig', 'loadZombieRig', 'loadCommonRig']) {
    t.mock.method(assets, method, async () => null);
  }
  const { BoardEngine } = await vite.ssrLoadModule('/src/engine/BoardEngine.ts');
  const { buildIzBoardConfig } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const level = (await assets.loadIzLevels()).find((entry) => entry.name === '103CustomIZ1-2');
  const board = new BoardEngine({}, buildIzBoardConfig(level, 2), { onHudUpdate() {} });
  t.after(() => board.destroy());
  await board.spawnPrePlants();
  board.phase = 'playing';
  board.autoCollect = true;
  for (let tick = 0; tick < 360; tick++) {
    board.updatePlants(0.05);
    board.updateSuns(0.05);
    await Promise.resolve();
  }
  assert.equal(board.getSnapshot().sun, level.data.theSun);
  const plant = board.plants.find((p) => {
    const tile = board.tileGrid[p.row][p.col];
    return p.plantId === 1 && tile.mains.at(-1) === p && !tile.pumpkin;
  });
  assert.ok(plant);
  await board.spawnZombieAt(2, plant.row, plant.x);
  for (let tick = 0; tick < 200; tick++) {
    if (!plant.dead) board.updateZombies(0.05);
    board.updateSuns(0.05);
    await Promise.resolve();
  }
  assert.ok(plant.dead);
  assert.equal(board.getSnapshot().sun, level.data.theSun + 200);
});

test('I, Zombie 3-5-1 opens its preplaced boxes and eats all six brains without player input', async (t) => {
  const assets = await loadAssets(t);
  for (const name of ['loadPlantRig', 'loadZombieRig', 'loadCommonRig']) t.mock.method(assets, name, async () => null);
  const { buildIzBoardConfig } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { BoardEngine } = await vite.ssrLoadModule('/src/engine/BoardEngine.ts');
  const levels = await assets.loadIzLevels();
  const level = levels.find((entry) => entry.name === '308CustomIZ3-5-1');
  const board = new BoardEngine({}, buildIzBoardConfig(level, 2), { onHudUpdate() {}, onGameEnd() {} });
  t.after(() => board.destroy());
  board.buildIzBoardOverlay();
  await board.spawnPrePlants();
  assert.equal(board.plants.some((p) => p.plantId === 250), false);
  assert.deepEqual(board.zombies.map((z) => [z.zombieId, z.row, z.x]),
    level.data.plants.filter((p) => p.thePlantType === 250).map((p) => [110, p.thePlantRow, board.colCenterX(p.thePlantColumn)]));
  const snap = board.getSnapshot();
  assert.equal(snap.sun, 0);
  assert.deepEqual(snap.izZombieCards, [{ zombieId: 213, cost: 0, affordable: true }]);
  board.phase = 'playing';
  board.app = { destroy() {} };
  for (let tick = 0; tick < 4800 && board.phase === 'playing'; tick++) {
    board.tick(0.05);
    await Promise.resolve();
  }
  assert.equal(board.phase, 'won');
  assert.equal(board.getSnapshot().izBrainsLeft, 0);

  const pool = new BoardEngine({}, buildIzBoardConfig(levels.find((e) => e.name === '309CustomIZ3-5-2'), 2), {
    onHudUpdate() {},
  });
  t.after(() => pool.destroy());
  await pool.spawnPrePlants();
  const swimmers = pool.zombies.filter((z) => pool.config.scene.waterRows.includes(z.row));
  assert.ok(swimmers.length > 0);
  assert.ok(swimmers.every((z) => [11, 12, 13].includes(z.zombieId)));
  pool.phase = 'playing';
  pool.setSelectedCard(0);
  const count = pool.zombies.length;
  await pool.handleTileClick(0, 0);
  assert.equal(pool.zombies.length, count + 1);
  assert.equal(pool.getSnapshot().sun, 0);
});

async function cherryBattle(t) {
  const assets = await loadAssets(t);
  for (const method of ['loadPlantRig', 'loadZombieRig']) t.mock.method(assets, method, async () => null);
  const { BoardEngine } = await vite.ssrLoadModule('/src/engine/BoardEngine.ts');
  const { getClassicAdventureLevels } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const board = new BoardEngine({}, { ...getClassicAdventureLevels(2)[0], initialSun: 500 }, {
    onHudUpdate() {}, onFusionToast() {},
  });
  t.after(() => board.destroy());
  board.phase = 'playing';
  board.setDeck([0, 2]);
  return board;
}

test('a fused Sun Jalapeno immediately burns its row, consumes itself and records the fusion', async (t) => {
  const board = await cherryBattle(t);
  board.setDeck([1, 16]);
  const row = 2, col = 2;
  await board.spawnZombieAt(0, row, board.colCenterX(col + 4));
  await board.spawnZombieAt(0, row - 1, board.colCenterX(col + 4));
  const [target, adjacent] = board.zombies;
  board.setSelectedCard(0);
  await board.handleTileClick(row, col);
  board.setSelectedCard(1);
  await board.handleTileClick(row, col);
  assert.equal(target.maxHp - target.hp, 1800);
  assert.equal(adjacent.hp, adjacent.maxHp);
  assert.deepEqual(board.tileGrid[row][col].mains, []);
  assert.equal(board.fusions, 1);
  assert.ok(saveManager.current.discoveredFusions.includes(1308));
});

test('Cattail homing shots hit the only target above or below their starting row', async (t) => {
  const assets = await loadAssets(t);
  t.mock.method(assets, 'loadPlantRig', async () => null);
  t.mock.method(assets, 'loadZombieRig', async () => null);
  const { BoardEngine } = await vite.ssrLoadModule('/src/engine/BoardEngine.ts');
  const { buildSandboxBoardConfig } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  for (const targetRow of [0, 5]) {
    const board = new BoardEngine({}, buildSandboxBoardConfig(2), { onHudUpdate() {} });
    t.after(() => board.destroy());
    board.phase = 'playing';
    board.setDeck([12, 1067]);
    for (const card of [0, 1]) {
      board.setSelectedCard(card);
      await board.handleTileClick(2, 1);
    }
    await board.spawnZombieAt(0, targetRow, board.colCenterX(6));
    const target = board.zombies[0];
    for (let i = 0; i < 240; i++) {
      board.updatePlants(1 / 60);
      board.updateBullets(1 / 60);
    }
    assert.ok(target.hp < target.maxHp, 'target row ' + targetRow);
  }
});

test('battle shortcuts stay disabled behind the almanac and resume after it closes', async (t) => {
  const { BattleHud } = await vite.ssrLoadModule('/src/ui/BattleHud.ts');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { body: { dataset: {} } } });
  t.after(() => {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  });
  const host = { inert: true };
  let phase = 'paused';
  const hud = new BattleHud(host, { board: {
    getSnapshot: () => ({ phase }), setPaused: (paused) => { phase = paused ? 'paused' : 'playing'; },
  } });
  hud.modalHost = { innerHTML: 'unchanged' };
  for (const [key, code] of [['Escape', 'Escape'], [' ', 'Space'], ['1', 'Digit1']]) {
    hud.handleKeyDown({ key, code, preventDefault() {} });
    assert.equal(phase, 'paused');
    assert.equal(hud.modalHost.innerHTML, 'unchanged');
  }
  host.inert = false;
  hud.handleKeyDown({ key: 'Escape', preventDefault() {} });
  assert.equal(phase, 'playing');
});

for (const bombFirst of [false, true]) {
  test(`cherry fusion (${bombFirst ? 'bomb first' : 'pea first'}) explodes once and keeps the shooter`, async (t) => {
    const board = await cherryBattle(t);
    const row = 2, col = 3, x = board.colCenterX(col);
    await board.spawnZombieAt(2, row - 1, board.colCenterX(col + 1));
    await board.spawnZombieAt(35, row, x + 25);
    await board.spawnZombieAt(0, row, board.colCenterX(col + 2));
    const [diagonal, giant, far] = board.zombies;
    const giantHp = giant.hp;
    board.setSelectedCard(bombFirst ? 1 : 0);
    await board.handleTileClick(row, col);
    board.updateCherryBlasts(0.4);
    board.setSelectedCard(bombFirst ? 0 : 1);
    await board.handleTileClick(row, col);
    assert.equal(board.getSnapshot().sun, 250);
    assert.equal(board.getSnapshot().fusions, 1);
    assert.equal(board.tileGrid[row][col].mains[0].plantId, 1001);
    board.updateCherryBlasts(bombFirst ? 0.59 : 0.99);
    assert.equal(giant.hp, giantHp);
    board.updateCherryBlasts(0.02);
    assert.ok(diagonal.dying);
    assert.equal(giant.hp, giantHp - 1800);
    assert.equal(far.hp, far.maxHp);
    board.updateCherryBlasts(2);
    assert.equal(giant.hp, giantHp - 1800);
    assert.deepEqual(board.plants.map((p) => p.plantId), [1001]);
    board.updatePlants(0.4);
    assert.equal(board.bullets[0].kind, 'cherrypea');
    assert.equal(board.bullets[0].damage, 40);
  });
}

test('a standalone cherry uses the gameplay clock and consumes only itself', async (t) => {
  const board = await cherryBattle(t);
  const x = board.colCenterX(3);
  await board.spawnZombieAt(0, 2, x);
  const victim = board.zombies[0];
  board.setSelectedCard(1);
  await board.handleTileClick(2, 3);
  // The renderer can be absent or late. Gameplay must still honor the one-second fuse.
  board.app = { destroy() {} };
  board.setPaused(true);
  board.tick(2);
  assert.equal(board.plants[0].plantId, 2);
  assert.equal(victim.dying, false);
  board.setPaused(false);
  for (let i = 0; i < 19; i++) board.tick(0.05);
  assert.equal(victim.dying, false);
  board.tick(0.05);
  assert.ok(victim.dying);
  assert.equal(board.tileGrid[2][3].mains.length, 0);
});

test('cherry peas hit and splash at body height without repeating the planting explosion', async (t) => {
  const board = await cherryBattle(t);
  board.setDeck([1001]);
  board.setSelectedCard(0);
  await board.handleTileClick(2, 1);
  const x = board.colCenterX(4);
  for (const offset of [0, 70, 100]) await board.spawnZombieAt(0, 2, x + offset);
  board.spawnBullet({
    p: board.plants[0], sx: x, sy: board.rowGroundY(2) - 45,
    vx: 0, vy: 0, row: 2, lobbed: false,
  });
  const impact = t.mock.method(board.particleSys, 'emitCherryImpact');
  board.updateBullets(0.01);
  assert.deepEqual(board.zombies.map((z) => z.maxHp - z.hp), [40, 20, 0]);
  assert.equal(impact.mock.callCount(), 1);
  assert.equal(board.bullets.length, 0);
});

test('late cherry art cannot recreate an expired fuse', async (t) => {
  const board = await cherryBattle(t);
  const { assets } = await vite.ssrLoadModule('/src/assets/AssetLoader.ts');
  let finishLoad;
  const pending = new Promise((resolve) => { finishLoad = resolve; });
  t.mock.method(assets, 'loadPlantRig', () => pending);
  board.setSelectedCard(1);
  await board.handleTileClick(2, 3);
  assert.equal(board.cherryBlasts.length, 1);
  board.updateCherryBlasts(1.1);
  const data = JSON.parse(await readFile(new URL('../public/assets/rigs/plants/p_2.json', import.meta.url)));
  const { Texture } = await import('pixi.js');
  finishLoad({ data, spriteTextures: data.sprites.map(() => Texture.WHITE), animatedSpNodes: new Set() });
  await pending;
  assert.equal(board.cherryBlasts.length, 0);
  assert.equal(board.fxOverlayLayer.children.length, 0);
});

test('breaking armor keeps the body and other instances of the same rig visible', async () => {
  const { UnityRigInstance } = await vite.ssrLoadModule('/src/render/UnityRigInstance.ts');
  const { UnityAnimator } = await vite.ssrLoadModule('/src/render/UnityAnimator.ts');
  const { Texture } = await import('pixi.js');
  const cases = [
    [2, 'armor1', 'Cone', 'Zombie_body'],
    [4, 'armor1', 'Bucket', 'Zombie_body'],
    [5, 'armor2', 'Zombie_paper_paper1', 'Zombie_paper_body'],
    [8, 'armor2', 'Zombie_screendoor1', 'Zombie_innerarm_screendoor'],
  ];
  for (const [id, group, armor, body] of cases) {
    const data = JSON.parse(await readFile(new URL(`../public/assets/rigs/zombies/z_${id}.json`, import.meta.url)));
    const loaded = { data, spriteTextures: data.sprites.map(() => Texture.WHITE), animatedSpNodes: new Set() };
    const stripped = new UnityRigInstance(loaded);
    const intact = new UnityRigInstance(loaded);
    const node = (name) => data.nodes.findIndex((n) => n.name === name);
    try {
      stripped.setPartGroupVisible(group, false);
      new UnityAnimator(stripped, 'walk').seek(0.2);
      assert.ok(stripped.nodeContainers[0].visible, data.nodes[0].name);
      assert.ok(stripped.nodeContainers[node(body)].visible, body);
      assert.equal(stripped.nodeContainers[node(armor)].visible, false, armor);
      stripped.destroy();
      assert.ok(intact.nodeContainers[node(armor)].visible);
      assert.equal(intact.nodeSprites[node(body)].texture.destroyed, false);
    } finally {
      stripped.destroy();
      intact.destroy();
    }
  }
});

test('a sprite frame selected at zero alpha is used when the part becomes visible again', async () => {
  const { UnityRigInstance } = await vite.ssrLoadModule('/src/render/UnityRigInstance.ts');
  const { Texture } = await import('pixi.js');
  const data = JSON.parse(await readFile(new URL('../public/assets/rigs/zombies/z_0.json', import.meta.url)));
  const id = data.nodes.findIndex((n) => n.name === 'Zombie_body');
  const n = data.nodes[id];
  const next = n.sp + 1;
  const frames = data.sprites.map((_, i) => i === next ? Texture.EMPTY : Texture.WHITE);
  const rig = new UnityRigInstance({ data, spriteTextures: frames, animatedSpNodes: new Set() });
  try {
    for (const alpha of [0, 1]) {
      rig.applyNodeState(id, n.x, n.y, n.rot, n.sx, n.sy, 1, next, alpha, 1);
      assert.equal(rig.nodeSprites[id].visible, Boolean(alpha));
    }
    assert.equal(rig.nodeSprites[id].texture, frames[next]);
  } finally {
    rig.destroy();
  }
});

test('rig sampling preserves independent channel lengths, stepped frames and additive poses', async () => {
  const { UnityAnimator } = await vite.ssrLoadModule('/src/render/UnityAnimator.ts');
  const rest = { x: 1, y: 2, rot: 0, sx: 1, sy: 1, a: 1, sp: 0, al: 1 };
  const clips = {
    base: { name: 'base', dur: 2, frames: 5, events: [], tracks: {
      0: { x: [90, 100] },
      1: { x: [0, 10, 20, 30, 40], y: [8, 12, 20], rot: [Math.PI - 0.2, -Math.PI + 0.2],
        sx: [2], a: [1, 0, 1], sp: [2, 5, 6, 8], al: [0, 0.6, 1] },
    } },
    overlay: { name: 'overlay', dur: 1, frames: 2, events: [], additive: true,
      tracks: { 1: { x: [1, 5], sx: [1, 3] } } },
    empty: { name: 'empty', dur: 1, frames: 1, events: [], tracks: {} },
  };
  const pose = [];
  const anim = new UnityAnimator({
    rig: { data: { nodes: [rest, rest], clips } },
    applyNodeState: (id, ...values) => { pose[id] = values; },
  }, 'base');
  anim.addAdditiveLoop('overlay', 0.5);
  anim.seek(0.5);
  assert.equal(pose[0][0], rest.x);
  const [x, y, rot, sx, sy, active, sprite, alpha] = pose[1];
  assert.deepEqual([x, y, sx, sy, active, sprite, alpha], [12, 10, 4, 1, 0, 5, 0.3]);
  assert.ok(Math.abs(rot - (Math.PI - 0.1)) < 1e-12);
  anim.clearOverlay(true);
  anim.playBase('empty');
  anim.seek(0);
  assert.deepEqual(pose[1], [1, 2, 0, 1, 1, 1, 0, 1, 1]);
});

test('only a live, resumed battle restarts its render ticker', async (t) => {
  const board = await cherryBattle(t);
  let lost = false;
  const ticker = {
    started: true,
    start() { this.started = true; },
    stop() { this.started = false; },
  };
  board.app = { ticker, renderer: { gl: { isContextLost: () => lost } }, destroy() {} };
  board.callbacks.onGameEnd = () => {};
  board.setPaused(true);
  assert.equal(ticker.started, false);
  board.setPaused(false);
  assert.equal(ticker.started, true);
  board.setPaused(true);
  lost = true;
  board.setPaused(false);
  assert.equal(ticker.started, false);
  lost = false;
  board.setPaused(true);
  board.setPaused(false);
  board.finishBattle(true);
  board.setPaused(false);
  assert.equal(ticker.started, false);
  assert.equal(board.getSnapshot().phase, 'won');
});

async function createPlayableBoard(t, config, deck) {
  const assets = await loadAssets(t);
  for (const method of ['loadPlantRig', 'loadZombieRig', 'loadCommonRig']) {
    t.mock.method(assets, method, async () => null);
  }
  const { BoardEngine } = await vite.ssrLoadModule('/src/engine/BoardEngine.ts');
  const board = new BoardEngine({}, config, {
    onHudUpdate() {},
    onFusionToast() {},
    onGameEnd() {},
  });
  t.after(() => board.destroy());
  board.app = { destroy() {} };
  await board.buildMowers();
  board.phase = 'playing';
  board.waveTimer = config.firstWaveDelay;
  if (deck) board.setDeck(deck);
  return { board, assets };
}

test('a single Peashooter defeats a Conehead Zombie at Difficulty 2 before col 1', async (t) => {
  const { getClassicAdventureLevels } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { board } = await createPlayableBoard(t, { ...getClassicAdventureLevels(2)[1], initialSun: 500 }, [0]);
  board.setSelectedCard(0);
  await board.handleTileClick(2, 0);
  const pea = board.plants[0];
  await board.spawnZombieAt(2, 2, 1130);
  const cone = board.zombies[0];
  for (let tick = 0; tick < 1600 && !cone.dying && !cone.removed; tick++) {
    board.updatePlants(0.05);
    board.updateZombies(0.05);
    board.updateBullets(0.05);
  }
  assert.ok(cone.dying || cone.removed);
  assert.ok(cone.x > board.colCenterX(1), `cone reached x=${cone.x}`);
  assert.equal(pea.hp, pea.maxHp);
});

test('critical HP bleed-out stops biting and targeting for normal zombies but not Gargantuars', async (t) => {
  const { getClassicAdventureLevels } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { board } = await createPlayableBoard(t, { ...getClassicAdventureLevels(2)[1], initialSun: 500 }, [0, 3]);
  board.setSelectedCard(0);
  await board.handleTileClick(2, 0);
  board.setSelectedCard(1);
  await board.handleTileClick(2, 3);
  const [pea, nut] = board.plants;

  await board.spawnZombieAt(0, 2, board.colCenterX(3) + 10);
  await board.spawnZombieAt(35, 1, board.colCenterX(5));
  const [normal, garg] = board.zombies;

  board.damageZombie(normal, normal.maxHp - 85);
  assert.equal(normal.headDropped, true);
  assert.equal(board.hasShooterTarget(pea), false);

  board.damageZombie(garg, garg.maxHp - 900);
  assert.equal(garg.headDropped, false);

  const nutHpBefore = nut.hp;
  for (let tick = 0; tick < 50; tick++) {
    board.updateZombies(0.05);
    assert.equal(nut.hp, nutHpBefore);
  }
  assert.ok(normal.dying || normal.removed);
  assert.equal(garg.headDropped, false);
  assert.equal(garg.dying, false);
  assert.equal(garg.hp, 900);
});

test('Polevaulter slows down after vaulting a plant', async (t) => {
  await loadAssets(t);
  const { getClassicAdventureLevels } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { board } = await createPlayableBoard(t, { ...getClassicAdventureLevels(2)[2], initialSun: 500 }, [0]);
  board.setSelectedCard(0);
  await board.handleTileClick(2, 4);
  await board.spawnZombieAt(3, 2, board.colCenterX(4) + 20);
  const pole = board.zombies[0];
  board.updateZombies(0.05);
  assert.equal(pole.hasVaulted, true);
  const poleAtTakeoff = pole.x;
  for (let tick = 0; tick < 14; tick++) board.updateZombies(0.05);
  assert.equal(pole.x, poleAtTakeoff, 'the pole is planted before liftoff');
  for (let tick = 0; tick < 57; tick++) board.updateZombies(0.05);
  assert.equal(pole.jump, undefined);
  assert.ok(pole.x < board.colCenterX(4) - 50);

  const xBefore = pole.x;
  for (let tick = 0; tick < 20; tick++) {
    board.updateZombies(0.05);
  }
  const dist = xBefore - pole.x;
  assert.ok(dist > 0 && dist < 12, `post-vault speed was ${dist} px/s`);
});

test('Wave 10 Huge Wave never spawns uninvited SuperGargantuar (43)', async (t) => {
  const { getClassicAdventureLevels } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { board } = await createPlayableBoard(t, getClassicAdventureLevels(2)[3], [0]);
  const spawnedIds = [];
  for (let w = 0; w < 10; w++) {
    board.waveTimer = 0.01;
    board.updateWaves(0.05);
    await Promise.resolve();
    while (board.waveBudgetRemaining > 0) {
      board.waveSpawnCooldown = 0;
      board.updateWaves(0.05);
      await Promise.resolve();
    }
    for (const z of board.zombies) {
      spawnedIds.push(z.zombieId);
    }
    board.zombies.length = 0;
  }
  assert.equal(board.currentWave, 10);
  assert.equal(spawnedIds.includes(43), false);
});

for (const [label, getConfig] of [
  ['classic-adv-2', (cat) => cat.getClassicAdventureLevels(2)[1]],
  ['star-main-1-2', (cat) => cat.getStarryAdventureChapters(2)[0].mainLevels[1]],
]) {
  test(`Level 2 (${label}) at Difficulty 2 clears cleanly with Pea + Sun + Cherry`, async (t) => {
    const catalog = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
    const config = getConfig(catalog);
    assert.equal(config.allowedZombies.includes(1), false);
    const { board } = await createPlayableBoard(t, config, [0, 1, 2]);
    board.autoCollect = true;

    const spawnedByWave = [];
    const seenUids = new Set();
    const recordNewSpawns = () => {
      for (const z of board.zombies) {
        if (!seenUids.has(z.uid)) {
          seenUids.add(z.uid);
          spawnedByWave.push({ wave: board.currentWave, id: z.zombieId });
        }
      }
    };

    for (let tick = 0; tick < 8500 && board.phase === 'playing'; tick++) {
      board.tick(0.05);
      await Promise.resolve();
      recordNewSpawns();

      const snap = board.getSnapshot();
      const [peaCard, sunCard, cherryCard] = snap.cards;
      const rows = board.rows;

      const rowThreats = Array.from({ length: rows }, (_, r) => {
        const hostiles = board.zombies.filter((z) => !z.removed && !z.dying && !z.hypnotized && z.row === r);
        const peas = board.plants.filter((p) => !p.dead && p.row === r && p.plantId === 0).length;
        const hasCone = hostiles.some((z) => z.a1Hp > 0);
        const need = hostiles.length === 0 ? 0 : board.currentWave >= config.maxWaves ? 3 : hasCone ? 2 : 1;
        const minX = hostiles.reduce((m, z) => Math.min(m, z.x), Infinity);
        return { row: r, hostiles, peas, need, minX };
      });

      const urgent = rowThreats
        .filter((tRow) => tRow.peas < tRow.need)
        .sort((a, b) => a.minX - b.minX)[0];

      const sunCount = board.plants.filter((p) => !p.dead && p.plantId === 1).length;
      const urgentClose = urgent && urgent.minX < board.colCenterX(6);

      if (urgentClose && peaCard.cooldownLeft <= 0 && peaCard.affordable) {
        for (const col of [1, 2, 3, 4]) {
          if (!board.tileGrid[urgent.row][col].mains.length) {
            board.setSelectedCard(0);
            await board.handleTileClick(urgent.row, col);
            break;
          }
        }
      } else if (sunCount < 5 && sunCard.cooldownLeft <= 0 && sunCard.affordable) {
        for (let r = 0; r < rows; r++) {
          if (!board.tileGrid[r][0].mains.length) {
            board.setSelectedCard(1);
            await board.handleTileClick(r, 0);
            break;
          }
        }
      } else if (urgent && peaCard.cooldownLeft <= 0 && peaCard.affordable) {
        for (const col of [1, 2, 3, 4]) {
          if (!board.tileGrid[urgent.row][col].mains.length) {
            board.setSelectedCard(0);
            await board.handleTileClick(urgent.row, col);
            break;
          }
        }
      } else if (cherryCard.cooldownLeft <= 0 && cherryCard.affordable) {
        const danger = rowThreats.find((tRow) => tRow.minX < board.colCenterX(4) && tRow.peas < 2);
        if (danger) {
          const targetCol = Math.max(1, Math.min(7, Math.floor((danger.minX - 255) / 82)));
          if (!board.tileGrid[danger.row][targetCol].mains.length) {
            board.setSelectedCard(2);
            await board.handleTileClick(danger.row, targetCol);
          }
        }
      } else if (peaCard.cooldownLeft <= 0 && peaCard.affordable) {
        const reinforce = [...rowThreats].sort((a, b) => a.peas - b.peas)[0];
        if (reinforce && reinforce.peas < 2) {
          for (const col of [1, 2, 3, 4]) {
            if (!board.tileGrid[reinforce.row][col].mains.length) {
              board.setSelectedCard(0);
              await board.handleTileClick(reinforce.row, col);
              break;
            }
          }
        }
      }
    }

    assert.equal(board.phase, 'won');
    assert.ok(board.mowers.every((m) => !m.triggered), 'mowers should remain untriggered');
    const nonHugeFlags = spawnedByWave.filter((s) => s.wave < config.maxWaves && s.id === 1);
    assert.deepEqual(nonHugeFlags, []);
  });
}

test('Difficulty 1-5 scaling and early fusion perks (PeaSunFlower & SunBomb)', async (t) => {
  const { getClassicAdventureLevels } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { BoardEngine } = await vite.ssrLoadModule('/src/engine/BoardEngine.ts');
  const assets = await loadAssets(t);
  for (const method of ['loadPlantRig', 'loadZombieRig', 'loadCommonRig']) {
    t.mock.method(assets, method, async () => null);
  }

  // Verify Difficulty 4 (30% DR, +10% speed) & Difficulty 5 (60% DR, +20% speed)
  const speeds = {};
  const dmgTaken = {};
  for (const diff of [2, 4, 5]) {
    const b = new BoardEngine({}, getClassicAdventureLevels(diff)[3], { onHudUpdate() {}, onGameEnd() {} });
    t.after(() => b.destroy());
    b.phase = 'playing';
    await b.spawnZombieAt(0, 2, 900);
    const z = b.zombies[0];
    z.speedJitter = 1;
    const beforeHp = z.hp;
    b.damageZombie(z, 100);
    dmgTaken[diff] = beforeHp - z.hp;
    const beforeX = z.x;
    b.updateZombies(1.0);
    speeds[diff] = beforeX - z.x;
  }
  assert.equal(dmgTaken[2], 100);
  assert.equal(dmgTaken[4], 70);
  assert.equal(dmgTaken[5], 40);
  assert.ok(Math.abs(speeds[4] / speeds[2] - 1.1) < 1e-6);
  assert.ok(Math.abs(speeds[5] / speeds[2] - 1.2) < 1e-6);

  // Verify total wave budget strictly increases from Difficulty 1 to 5
  const totalBudgets = [];
  for (const diff of [1, 2, 3, 4, 5]) {
    const b = new BoardEngine({}, getClassicAdventureLevels(diff)[3], { onHudUpdate() {}, onGameEnd() {} });
    t.after(() => b.destroy());
    b.phase = 'playing';
    let sum = 0;
    for (let w = 0; w < 10; w++) {
      b.waveTimer = 0.01;
      b.updateWaves(0.05);
      sum += b.waveBudgetRemaining;
      b.waveBudgetRemaining = 0;
      b.zombies.length = 0;
    }
    totalBudgets.push(sum);
  }
  for (let i = 1; i < totalBudgets.length; i++) {
    assert.ok(totalBudgets[i] > totalBudgets[i - 1], `budgets=${totalBudgets}`);
  }

  // Verify PeaSunFlower (1000) spawns +5 sun on 3rd shot impact
  const { board: peaSunBoard } = await createPlayableBoard(
    t,
    { ...getClassicAdventureLevels(2)[1], initialSun: 500 },
    [1000],
  );
  peaSunBoard.setSelectedCard(0);
  await peaSunBoard.handleTileClick(2, 1);
  await peaSunBoard.spawnZombieAt(4, 2, peaSunBoard.colCenterX(6));
  for (let tick = 0; tick < 200; tick++) {
    peaSunBoard.updatePlants(0.05);
    peaSunBoard.updateBullets(0.05);
    await Promise.resolve();
  }
  assert.ok(peaSunBoard.suns.some((s) => s.value === 5), 'PeaSunFlower should drop 5 sun on 3rd hit');

  // Verify SunBomb (1002) spawns +25 sun per targetable zombie damaged
  const { board: sunBombBoard } = await createPlayableBoard(
    t,
    { ...getClassicAdventureLevels(2)[1], initialSun: 500 },
    [1, 2],
  );
  await sunBombBoard.spawnZombieAt(2, 2, sunBombBoard.colCenterX(3));
  await sunBombBoard.spawnZombieAt(2, 2, sunBombBoard.colCenterX(3) + 25);
  sunBombBoard.setSelectedCard(0);
  await sunBombBoard.handleTileClick(2, 3);
  sunBombBoard.setSelectedCard(1);
  await sunBombBoard.handleTileClick(2, 3);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(sunBombBoard.suns.filter((s) => s.value === 25).length, 2);
});

test('fusion catalogue preserves every ordered result without mirrored duplicates', async (t) => {
  const { catalog } = await loadAssets(t);
  const { fusionSystem } = await vite.ssrLoadModule('/src/engine/FusionSystem.ts');
  const seen = new Set();
  for (const [a, b, id] of catalog.recipeList) {
    assert.equal(fusionSystem.getFusionResult(a, b), id);
    assert.equal(fusionSystem.getFusionResult(b, a), catalog.recipes[`${b}|${a}`] ?? null);
    const pair = fusionSystem.getRecipesProducing(id).filter(r =>
      (r.a === a && r.b === b) || (r.a === b && r.b === a));
    assert.equal(pair.length, 1, `${a} + ${b}`);
    assert.equal(pair[0].ordered, catalog.recipes[`${b}|${a}`] !== id);
    seen.add(pair[0]);
  }
  assert.equal(seen.size, 648);
  assert.equal(fusionSystem.getFusionResult(4, 15), 1232);
  assert.equal(fusionSystem.getFusionResult(15, 4), 1233);
});

test('the guide suggests reproducible paths, with cooldown reuse, discounts, refunds and no off-deck parents', async (t) => {
  await loadAssets(t);
  const { getClassicAdventureLevels } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { buildFusionPlans } = await vite.ssrLoadModule('/src/engine/FusionPlans.ts');
  const { fusionSystem } = await vite.ssrLoadModule('/src/engine/FusionSystem.ts');
  const config = getClassicAdventureLevels(2)[0];
  const opening = buildFusionPlans([{ plantId: 0 }, { plantId: 1 }], config);
  const { result, seeds, cost } = opening[0];
  assert.deepEqual({ result, seeds, cost }, { result: 1000, seeds: [1, 0], cost: 150 });
  assert.deepEqual(opening.find(p => p.result === 1032).seeds, [0, 0, 0, 0]);
  const ids = [4, 0, 1, 6, 2, 3, 24];
  const plans = buildFusionPlans(ids.map(plantId => ({ plantId })), {
    ...config, modifiers: { cardCostDiscount: 5 },
  });
  assert.deepEqual(plans.find(p => p.result === 1007), { result: 1007, seeds: [4, 0], cost: 115, refund: 50 });
  assert.deepEqual(plans.find(p => p.result === 1018).seeds, [6, 0]);
  for (const plan of plans) {
    assert.ok(plan.seeds.every(id => ids.includes(id)));
    assert.equal(plan.seeds.reduce((a, b) => fusionSystem.getFusionResult(a, b)), plan.result);
  }
});

test('a pumpkin planted last protects the shooter, and planted first becomes a fusion base', async (t) => {
  const board = await cherryBattle(t);
  board.setDeck([0, 24]);
  board.config.zeroCooldown = true;
  for (const index of [0, 1]) {
    board.setSelectedCard(index);
    await board.handleTileClick(0, 0);
  }
  assert.equal(board.tileGrid[0][0].mains[0].plantId, 0);
  assert.equal(board.tileGrid[0][0].pumpkin.plantId, 24);
  for (const index of [1, 0]) {
    board.setSelectedCard(index);
    await board.handleTileClick(1, 0);
  }
  assert.equal(board.tileGrid[1][0].pumpkin.plantId, 1318);
  assert.equal(board.fusions, 1);
});

async function useRealClips(t, assets) {
  const { Texture } = await import('pixi.js');
  const data = new Map();
  for (const id of [0, 14, 1030, 1090, 1032, 1168]) {
    const rig = JSON.parse(await readFile(new URL(`../public/assets/rigs/plants/p_${id}.json`, import.meta.url)));
    data.set(id, { data: rig, spriteTextures: rig.sprites.map(() => Texture.WHITE), animatedSpNodes: new Set() });
  }
  t.mock.method(assets, 'loadPlantRig', async id => data.get(id) ?? null);
}

test('animated volleys release the intended shot count at 1× and 3×, including edge lanes', async (t) => {
  const board = await cherryBattle(t);
  const assets = await loadAssets(t);
  await useRealClips(t, assets);
  const expected = [[0, 1], [1030, 2], [1090, 3], [1032, 4], [1168, 6], [14, 3]];
  await board.spawnZombieAt(4, 0, 900);
  for (const step of [1 / 60, 0.15]) {
    for (const [id, count] of expected) {
      const p = await board.placePlant(id, 0, 2);
      assert.ok(p.animator, id);
      const start = board.bullets.length;
      for (let i = 0; i < Math.round(1.8 / step); i++) board.updatePlants(step);
      const shots = board.bullets.slice(start);
      assert.equal(shots.length, count, `plant ${id}, dt ${step}`);
      if (id === 14) assert.deepEqual(shots.map(b => b.row), [0, 0, 1]);
      if (id === 1090) assert.deepEqual(shots.map(b => b.vx < 0), [false, true, true]);
      board.destroyPlantInstance(p);
    }
  }
});

test('swept hits prioritize the leading zombie, rollers pierce a crowd once, lobs do not stack splash', async (t) => {
  const board = await cherryBattle(t);
  const x = board.colCenterX(5);
  for (const offset of [15, 0, 8]) await board.spawnZombieAt(0, 2, x + offset);
  const damage = () => board.zombies.map(z => z.maxHp - z.hp);
  const shot = { sx: x - 32, sy: board.rowGroundY(2) - 40, vx: 440, vy: 0, row: 2, lobbed: false };
  const pea = await board.placePlant(0, 2, 2);
  board.spawnBullet({ ...shot, p: pea });
  board.updateBullets(0.15);
  assert.deepEqual(damage(), [0, 20, 0]);
  const nut = await board.placePlant(1004, 2, 1);
  board.spawnBullet({ ...shot, p: nut, pierce: Infinity });
  board.updateBullets(0.09);
  board.updateBullets(0.05);
  assert.deepEqual(damage(), [20, 40, 20]);
  const melon = await board.placePlant(32, 2, 0);
  board.spawnBullet({ ...shot, p: melon, lobbed: true, vy: 300, tx: x, ty: shot.sy + 5 });
  board.updateBullets(0.15);
  assert.deepEqual(damage(), [47, 120, 47]);
});

test('sun nut pays once per breakpoint after repairs, then once on death', async (t) => {
  const { getClassicAdventureLevels } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { board } = await createPlayableBoard(t, getClassicAdventureLevels(2)[0], [1, 3]);
  const nut = await board.placePlant(1006, 0, 2);
  await board.spawnZombieAt(0, 0, nut.x + 10);
  const bite = async seconds => {
    for (let i = 0; i < seconds * 20; i++) board.updateZombies(0.05);
    await Promise.resolve();
  };
  await bite(15);
  assert.equal(board.suns.length, 0);
  await bite(5);
  assert.deepEqual(board.suns.map(s => s.value), [25]);
  nut.hp = nut.maxHp;
  await bite(55);
  assert.deepEqual(board.suns.map(s => s.value), [25, 25, 50]);
  assert.equal(nut.dead, true);
});

test('a sprout spends no sun, preserves damage and needs a new growth period at each stage', async (t) => {
  const board = await cherryBattle(t);
  board.setDeck([0]);
  const double = await board.placePlant(1030, 0, 2);
  double.hp = 170;
  const click = () => board.handleTileClick(0, 2);
  const tile = board.tileGrid[0][2];
  board.updatePlants(14);
  await click();
  assert.equal(tile.mains[0], double);
  board.updatePlants(1.01);
  assert.ok(double.sprout);
  await click();
  await click();
  assert.equal(tile.mains[0].plantId, 1090);
  assert.equal(tile.mains[0].hp, 170);
  board.updatePlants(15);
  await click();
  assert.equal(tile.mains[0].plantId, 1032);
  assert.equal(board.sun, 500);
  assert.equal(board.fusions, 2);
});

test('sun bomb cannot release a second delayed blast and the mine recipe refunds only on fusion', async (t) => {
  const { getClassicAdventureLevels } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { board } = await createPlayableBoard(t, { ...getClassicAdventureLevels(2)[0], initialSun: 500 }, [1, 2, 4, 0]);
  await board.spawnZombieAt(35, 2, board.colCenterX(3));
  const z = board.zombies[0];
  for (const index of [0, 1, 2, 3]) {
    board.setSelectedCard(index);
    await board.handleTileClick(2, index < 2 ? 3 : 1);
  }
  board.updateCherryBlasts(2);
  assert.equal(z.maxHp - z.hp, 1800);
  assert.deepEqual(board.suns.map(s => s.value), [25, 50]);
  const mine = board.tileGrid[2][1].mains[0];
  assert.equal(mine.plantId, 1007);
  board.updatePlants(1);
  assert.equal(mine.armed, false);
  assert.equal(board.bullets[0].kind, 'potatobullet');
});

test('every classic recommended deck can open with a producer, a shooter and the required support', async (t) => {
  await loadAssets(t);
  const { getClassicAdventureLevels, buildRecommendedDeck } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const original = structuredClone(saveManager.current);
  t.after(() => saveManager.update(original));
  const levels = getClassicAdventureLevels(2);
  assert.equal(levels.length, 45);
  for (const level of levels) {
    saveManager.update({ advLevel: level.adventureIndex, unlockAll: false, discoveredFusions: [] });
    const deck = buildRecommendedDeck(level);
    assert.equal(new Set(deck).size, deck.length);
    assert.ok(deck.length <= 10);
    assert.ok(deck.includes(1) && deck.includes(0), level.levelKey);
    if (level.scene.pool) assert.ok(deck.includes(12), level.levelKey);
    if (level.scene.fog) assert.ok(deck.includes(19), level.levelKey);
    if (level.allowedZombies.some(id => [25, 26, 29].includes(id))) {
      assert.ok(deck.includes(21), level.levelKey);
      if (level.allowedZombies.includes(26)) assert.ok(deck.includes(23), level.levelKey);
      else if (saveManager.isPlantUnlocked(22, level)) assert.ok(deck.includes(22), level.levelKey);
    }
    if (level.adventureIndex >= 44) assert.ok(deck.includes(28) && deck.includes(1120), level.levelKey);
    if (level.scene.roof) {
      assert.ok(deck.includes(27) && deck.includes(26));
      assert.equal(level.prePlants.length, level.scene.rows);
    }
    assert.ok(deck.every(id => saveManager.isPlantUnlocked(id, level)));
  }
  assert.equal(buildRecommendedDeck(levels[0], 0).length, 0);
});

test('late roof presets use unlocked cards, show the correct lesson and quote the two upgrade routes', async t => {
  await loadAssets(t);
  const { getClassicAdventureLevels, buildRecommendedDeck, roofDecks } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { buildFusionPlans } = await vite.ssrLoadModule('/src/engine/FusionPlans.ts');
  const { goldDeckTip } = await vite.ssrLoadModule('/src/ui/campaignTips.ts');
  const original = structuredClone(saveManager.current);
  t.after(() => saveManager.update(original));
  const levels = getClassicAdventureLevels(2);
  assert.equal(roofDecks(levels[41]), undefined);
  for (const config of levels.slice(42)) {
    const level = config.adventureIndex;
    saveManager.update({ ...original, advLevel: level, unlockAll: false, discoveredFusions: [] });
    assert.equal(roofDecks({ ...config, restrictToPresetCards: true }), undefined);
    const { cannon, gold } = roofDecks(config);
    assert.deepEqual(cannon, buildRecommendedDeck(config));
    assert.equal(cannon.includes(1120), level >= 44);
    assert.ok(gold.includes(31) && !gold.includes(1120));
    for (const ids of [cannon, gold]) {
      assert.equal(new Set(ids).size, ids.length);
      assert.ok(ids.length <= 12 && [1, 26, 27, 28].every(id => ids.includes(id)));
      assert.ok(ids.every(id => saveManager.isPlantUnlocked(id, config)));
      const slots = ids.map(plantId => ({ plantId }));
      assert.equal(Boolean(goldDeckTip(level, slots)), ids === gold);
      const plans = buildFusionPlans(slots, config, saveManager.getUnlockedTools(config).fertilizer);
      const cob = plans.find(plan => plan.result === 1120);
      assert.equal(cob.cost, ids.includes(1120) ? 500 : 200);
      assert.equal(cob.fertilizerStep, ids.includes(1120) ? undefined : 2);
      if (ids === gold) assert.equal(plans.find(plan => plan.result === 1134).cost, 125);
    }
  }
});

test('a roof supports ordinary planting and targeted pot upgrades without sacrificing the top plant', async (t) => {
  await loadAssets(t);
  const { getClassicAdventureLevels } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { board } = await createPlayableBoard(t, getClassicAdventureLevels(2)[36], [0, 1, 26]);
  await board.spawnPrePlants();
  board.setSelectedCard(1);
  assert.equal(board.getSnapshot().potFusion, false);
  await board.handleTileClick(0, 0);
  const tile = board.tileGrid[0][0];
  assert.equal(tile.base.plantId, 27);
  assert.equal(tile.mains[0].plantId, 1);
  board.setSelectedCard(2);
  board.togglePotFusion();
  assert.equal(board.getSnapshot().potFusion, true);
  await board.handleTileClick(0, 1);
  assert.equal(board.sun, 150);
  assert.equal(board.getSnapshot().selectedCardIndex, 2);
  await board.handleTileClick(0, 0);
  assert.equal(tile.base.plantId, 1112);
  assert.equal(tile.mains[0].plantId, 1);
  assert.equal(board.sun, 50);
  assert.deepEqual(board.suns.map(s => s.value), [25]);
  assert.equal(board.getSnapshot().potFusion, null);
  board.sun = 100;
  board.setSelectedCard(0);
  assert.equal(board.getSnapshot().potFusion, false);
  await board.handleTileClick(0, 0);
  assert.equal(tile.mains[0].plantId, 1000);
  assert.equal(tile.base.plantId, 1112);
});

test('advance wave pays once, waits for pending spawns and does not discard the previous budget', async (t) => {
  const board = await cherryBattle(t);
  board.waveTimer = 2;
  board.rushNextWave();
  assert.equal(board.waveTimer, 2);
  board.currentWave = 1;
  board.waveTimer = 15;
  board.pendingZombieSpawns = 1;
  assert.equal(board.getSnapshot().rushReward, null);
  board.pendingZombieSpawns = 0;
  assert.equal(board.getSnapshot().rushReward, 15);
  board.rushNextWave();
  board.rushNextWave();
  assert.equal(board.sun, 515);
  assert.equal(board.getSnapshot().rushes, 1);
  board.updateWaves(0.05);
  assert.equal(board.currentWave, 2);
  board.waveBudgetRemaining = 3;
  board.waveTimer = 0.01;
  board.waveSpawnCooldown = 0;
  board.updateWaves(0.05);
  assert.equal(board.currentWave, 2);
  assert.equal(board.waveBudgetRemaining, 2);
  assert.equal(board.getSnapshot().rushReward, null);
  await Promise.resolve();
  board.currentWave = board.config.maxWaves;
  assert.equal(board.getSnapshot().nextWaveSec, null);
});

test('classic goals use the actual number of triggered mowers and successful rushes at the end of battle', async (t) => {
  const { goalsForWin, rushTarget } = await vite.ssrLoadModule('/src/engine/AdventureGoals.ts');
  const board = await cherryBattle(t);
  const finished = t.mock.fn();
  board.callbacks.onGameEnd = finished;
  board.mowers.push({ triggered: false }, { triggered: true, removed: true });
  board.rushes = 1;
  board.finishBattle(true);
  board.finishBattle(true);
  assert.equal(finished.mock.callCount(), 1);
  const [won, stats] = finished.mock.calls[0].arguments;
  assert.equal(won, true);
  assert.equal(stats.mowerCount, 2);
  assert.equal(stats.mowersUsed, 1);
  assert.equal(stats.rushes, 1);
  assert.deepEqual([4, 6, 8, 18].map(rushTarget), [1, 2, 2, 5]);
  assert.equal(goalsForWin(stats, 4), 2);
  assert.equal(goalsForWin(stats, 6), 0);
  assert.equal(goalsForWin({ ...stats, mowersUsed: 0 }, 6), 1);
  assert.equal(goalsForWin({ ...stats, mowersUsed: 0, rushes: 2 }, 6), 3);
  assert.equal(goalsForWin({ ...stats, mowersUsed: 0, mowerCount: 0 }, 6), 0);
});

test('single-tile upgrades use their actual parent, preserve other layers and support fertilizer', async (t) => {
  const board = await cherryBattle(t);
  const { PLANT_UPGRADES, fusionSystem } = await vite.ssrLoadModule('/src/engine/FusionSystem.ts');
  for (const [base, upgrade] of PLANT_UPGRADES) {
    assert.equal(fusionSystem.getFusionResult(base, upgrade), upgrade);
    assert.equal(fusionSystem.getFusionResult(upgrade, base), null);
    assert.equal(board.previewTileAction(upgrade, 2, 0), null);
  }
  board.fertilizerCharges = 1;
  board.fertilizerActive = true;
  await board.placePlant(7, 1, 3);
  await board.handleTileClick(1, 3);
  assert.equal(board.tileGrid[1][3].mains[0].plantId, 1070);
  assert.equal(board.fertilizerCharges, 0);
  assert.equal(board.sun, 500);
  await board.placePlant(3, 2, 3);
  board.setDeck([1027]);
  board.setSelectedCard(0);
  await board.handleTileClick(2, 3);
  assert.equal(board.tileGrid[2][3].mains[0].plantId, 1027);
  assert.equal(board.sun, 375);
});

test('stacked puffs transform together or spread 3+2+1 without eating occupied cells', async (t) => {
  const board = await cherryBattle(t);
  board.setDeck([6, 1, 7]);
  board.config.zeroCooldown = true;
  for (const row of [0, 1, 2]) {
    for (let i = 0; i < 3; i++) {
      board.setSelectedCard(0);
      await board.handleTileClick(row, 1);
    }
    assert.equal(board.previewTileAction(6, row, 1), null);
  }
  board.setSelectedCard(1);
  await board.handleTileClick(0, 1);
  assert.deepEqual(board.tileGrid[0][1].mains.map(p => p.plantId), [1031, 1031, 1031]);
  assert.equal(board.sun, 450);
  board.setSelectedCard(2);
  await board.handleTileClick(1, 1);
  assert.deepEqual(board.tileGrid[1].slice(1, 5).map(s => s.mains.map(p => p.plantId)), [[7], [6, 6, 6], [6, 6], [6]]);
  await board.placePlant(0, 2, 2);
  board.setSelectedCard(2);
  await board.handleTileClick(2, 1);
  assert.deepEqual(board.tileGrid[2][2].mains.map(p => p.plantId), [0]);
  assert.equal(board.fusions, 3);
});

test('gloom hits four times in a local circle and scared mushrooms cannot shoot through a nearby threat', async (t) => {
  const board = await cherryBattle(t);
  const gloom = await board.placePlant(1070, 2, 2);
  for (const [row, col] of [[1, 1], [2, 3], [3, 2], [2, 4]]) await board.spawnZombieAt(0, row, board.colCenterX(col));
  for (let i = 0; i < 40; i++) board.updatePlants(0.05);
  assert.deepEqual(board.zombies.map(z => z.maxHp - z.hp), [80, 80, 80, 0]);
  assert.equal(board.bullets.length, 0);
  board.destroyPlantInstance(gloom);
  const scared = await board.placePlant(9, 2, 0);
  for (let i = 0; i < 12; i++) board.updatePlants(0.05);
  assert.equal(scared.scared, true);
  assert.equal(board.bullets.length, 0);
  board.zombies[0].x += 300;
  for (let i = 0; i < 12; i++) board.updatePlants(0.05);
  assert.equal(scared.scared, false);
  assert.equal(board.bullets.length, 1);
});

test('doom craters block planting on land, expire on game time and never block water', async (t) => {
  await loadAssets(t);
  const { getClassicAdventureLevels } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { board } = await createPlayableBoard(t, getClassicAdventureLevels(2)[18], [11]);
  await board.placePlant(11, 0, 3);
  await board.placePlant(11, 2, 3);
  const slot = board.tileGrid[0][3];
  assert.equal(slot.craterTimer, 180);
  assert.equal(board.tileGrid[2][3].craterTimer, 0);
  assert.equal(board.previewTileAction(0, 0, 3), null);
  slot.craterTimer = 0.05;
  board.tick(0.05);
  assert.equal(board.craters.size, 0);
  assert.equal(board.previewTileAction(0, 0, 3).mode, 'place');
});

test('fog uses eight cloud frames and recomputes light per tile only when the field changes', async () => {
  const { Container, Texture, TextureSource } = await import('pixi.js');
  const { FogField, lightsTile } = await vite.ssrLoadModule('/src/render/FogField.ts');
  const sheet = new Texture({ source: new TextureSource({ width: 1680, height: 190 }) });
  const layer = new Container();
  const fog = new FogField(layer, sheet, 6, 9, 255, 108, 82, 78);
  assert.equal(new Set(layer.children.map(sp => sp.texture)).size, 8);
  assert.ok(layer.children.every(sp => sp.texture.width === 210 && sp.texture.height === 190));
  const lamp = { row: 2, col: 4, beh: { light: 'lantern' } };
  assert.equal(lightsTile(lamp, 0, 7), false);
  assert.equal(lightsTile(lamp, 1, 7), true);
  fog.update(0.5, [lamp], false);
  assert.equal(fog.dirty, false);
  assert.equal(fog.clouds.filter(c => c.lit).length, 8);
  fog.update(0.5, [], true);
  assert.ok(layer.children.every(sp => !sp.visible));
  fog.destroy();
  assert.equal(sheet.source.destroyed, false);
  sheet.destroy(true);
  layer.destroy();
});

test('almanac previews have short, distinct labels for the visible actions of every rig', async () => {
  const { clipLabel } = await vite.ssrLoadModule('/src/ui/clipLabel.ts');
  for (const kind of ['plants', 'zombies']) {
    const root = new URL(`../public/assets/rigs/${kind}/`, import.meta.url);
    for (const file of await readdir(root)) {
      if (!file.endsWith('.json')) continue;
      const { clips } = JSON.parse(await readFile(new URL(file, root)));
      const labels = Object.keys(clips).slice(0, 5).map(clipLabel);
      assert.equal(new Set(labels).size, labels.length, file);
      assert.ok(labels.every(label => label.length <= 3 && !label.startsWith('动作')), file);
    }
  }
  assert.equal(clipLabel('unknown_animation_from_new_pack', 4), '动作5');
});

test('canvas density follows the displayed size, including fractional desktop and high-DPI phone scales', async () => {
  const { backingScale } = await vite.ssrLoadModule('/src/render/StageCanvas.ts');
  assert.equal(backingScale(1066, 1066, 1), 1);
  assert.equal(backingScale(1279.2, 1066, 1), 1279 / 1066);
  assert.equal(backingScale(1918.8, 1066, 1), 1919 / 1066);
  assert.equal(backingScale(692.9, 1066, 2), 1386 / 1066);
  assert.equal(backingScale(213.24, 196, 1.5), 320 / 196);
  assert.equal(backingScale(692.9, 1066, 1), 1);
  assert.equal(backingScale(3840, 1066, 2), 2);
});

test('resizing a battle preserves load reductions but tracks the viewport when running at full quality', async () => {
  const { BattleResolution } = await vite.ssrLoadModule('/src/render/BattleResolution.ts');
  const quality = new BattleResolution(1);
  quality.setMaximum(1.8);
  assert.equal(quality.current, 1.8);
  for (let i = 0; i < 60; i++) quality.sample(50);
  assert.equal(quality.current, 1.3);
  quality.setMaximum(2);
  assert.equal(quality.current, 1.3);
  quality.setMaximum(1.25);
  assert.equal(quality.current, 1.25);
  quality.setMaximum(1);
  assert.equal(quality.current, 1);
});

test('adaptive backing resolution ignores stalls, recovers gradually and avoids rapid oscillation', async () => {
  const { BattleResolution } = await vite.ssrLoadModule('/src/render/BattleResolution.ts');
  const quality = new BattleResolution(2);
  const run = (n, ms) => {
    for (let i = 0; i < n; i++) quality.sample(ms);
    return quality.current;
  };
  assert.equal(run(30, 400), 2);
  assert.equal(run(30, 50), 2);
  assert.equal(run(30, 50), 1.5);
  assert.equal(run(60, 50), 1);
  assert.equal(run(600, 15), 1.5);
  assert.equal(run(60, 50), 1);
  assert.equal(run(1200, 15), 1);
});

function firePointBlank(board, p, z, extra = {}) {
  board.spawnBullet({ p, sx: z.x - 30, sy: z.y - 40, vx: 440, vy: 0, row: z.row, lobbed: false, ...extra });
  board.updateBullets(0.05);
}

test('hypno peas need a lethal hit and their summoned allies cannot recursively summon', async (t) => {
  const board = await cherryBattle(t);
  const pea = await board.placePlant(1267, 2, 0);
  await board.spawnZombieAt(0, 2, 600);
  const enemy = board.zombies[0];
  firePointBlank(board, pea, enemy);
  assert.equal(enemy.hypnotized, false);
  assert.equal(enemy.hp, enemy.maxHp - 30);
  assert.equal(board.zombies.length, 1);
  enemy.hp = 99;
  firePointBlank(board, pea, enemy);
  assert.equal(enemy.headDropped, true);
  await Promise.resolve();
  const ally = board.zombies[1];
  assert.deepEqual([ally.zombieId, ally.hypnotized, ally.hp], [100, true, 270]);
  await board.spawnZombieAt(0, 2, ally.x + 120);
  const second = board.zombies[2];
  second.hp = 15;
  for (let i = 0; i < 30; i++) board.updateZombies(0.05);
  assert.equal(board.bullets.length, 1);
  assert.equal(board.bullets[0].damage, 20);
  assert.equal(board.bullets[0].kind, 'hypnopea');
  for (let i = 0; i < 6; i++) board.updateBullets(0.05);
  await Promise.resolve();
  assert.ok(second.dying);
  assert.equal(board.zombies.length, 3);
  board.killZombie(ally);
  assert.equal(board.kills, 2);
});

test('rainbow spores count distinct colors, charms respect immunities and a bitten hybrid reverts', async (t) => {
  const board = await cherryBattle(t);
  const rainbow = await board.placePlant(1024, 0, 0);
  const pea = await board.placePlant(0, 1, 0);
  await board.spawnZombieAt(4, 0, 740);
  const target = board.zombies[0];
  const rng = t.mock.method(Math, 'random', () => 0);
  for (const i of [0, 0, 1, 2, 3, 4, 5]) {
    rng.mock.mockImplementation(() => (i + 0.5) / 7);
    firePointBlank(board, rainbow, target);
  }
  assert.equal(target.hypnotized, false);
  assert.equal(target.sporeMask, 0x3f);
  rng.mock.mockImplementation(() => 0.95);
  firePointBlank(board, rainbow, target);
  assert.equal(target.hypnotized, true);
  board.spawnShotVolley(pea, true);
  assert.equal(board.bullets[0].sprite.tint, 0xffffff);
  const fume = await board.placePlant(1023, 3, 1);
  await board.spawnZombieAt(35, 3, fume.x);
  await board.spawnZombieAt(0, 3, fume.x);
  board.updateZombies(0.05);
  assert.equal(board.zombies[1].hypnotized, false);
  assert.equal(board.zombies[2].hypnotized, true);
  assert.equal(board.tileGrid[3][1].mains[0].plantId, 7);
});

test('snow peas build cold, reward a frozen hit and fire immediately thaws the target', async (t) => {
  const board = await cherryBattle(t);
  const snow = await board.placePlant(1034, 2, 0);
  await board.spawnZombieAt(35, 2, 800);
  const giant = board.zombies[0];
  for (let i = 0; i < 9; i++) firePointBlank(board, snow, giant);
  assert.deepEqual([giant.freezePoints, giant.freezeTimer], [90, 0]);
  firePointBlank(board, snow, giant);
  assert.deepEqual([giant.freezePoints, giant.freezeTimer], [0, 2]);
  const hp = giant.hp;
  firePointBlank(board, snow, giant);
  assert.equal(hp - giant.hp, 80);
  await board.placePlant(18, 2, 2);
  const pea = await board.placePlant(0, 2, 1);
  board.spawnShotVolley(pea, true);
  for (let i = 0; i < 30; i++) board.updateBullets(0.05);
  assert.deepEqual([giant.chillTimer, giant.freezeTimer, giant.freezePoints], [0, 0, 0]);
  await board.spawnZombieAt(18, 3, 900);
  firePointBlank(board, snow, board.zombies[1]);
  assert.equal(board.zombies[1].chillTimer, 0);
});

test('cattail homing prioritizes a balloon even behind a closer ground enemy', async (t) => {
  const board = await cherryBattle(t);
  const cat = await board.placePlant(1067, 2, 0);
  await board.spawnZombieAt(0, 2, cat.x + 100);
  await board.spawnZombieAt(25, 2, cat.x + 240);
  const [front, back] = board.zombies;
  board.spawnShotVolley(cat, true);
  for (let i = 0; i < 15; i++) board.updateBullets(0.05);
  assert.equal(front.hp, front.maxHp);
  assert.equal(back.a1Hp, 0);
  assert.equal(board.bullets.length, 0);
});

test('spikerock hits twice, wears once per passing vehicle and a second spike can finish it', async (t) => {
  const board = await cherryBattle(t);
  const rock = await board.placePlant(1060, 2, 4);
  await board.spawnZombieAt(0, 2, rock.x);
  for (let i = 0; i < 20; i++) board.updatePlants(0.05);
  assert.equal(board.zombies[0].maxHp - board.zombies[0].hp, 40);
  await board.spawnZombieAt(18, 2, rock.x);
  const driver = board.zombies[1];
  for (let i = 0; i < 10; i++) board.updateZombies(0.05);
  assert.equal(rock.hp, rock.maxHp - 50);
  assert.equal(driver.hp, driver.maxHp / 2);
  const next = await board.placePlant(17, 2, 3);
  driver.x = next.x;
  board.updateZombies(0.05);
  assert.equal(next.dead, true);
  assert.equal(driver.dying, true);
});

test('a tracked route follows surviving intermediate plants and the supplied roof pots', async t => {
  const board = await cherryBattle(t);
  const { buildFusionPlans } = await vite.ssrLoadModule('/src/engine/FusionPlans.ts');
  const plans = buildFusionPlans([{ plantId: 0 }, { plantId: 1 }], board.config);
  const gatling = plans.find(plan => plan.result === 1032);
  assert.equal(board.nextFusionStep(gatling), 0);
  const pea = await board.placePlant(0, 2, 1);
  assert.equal(board.nextFusionStep(gatling), 1);
  const split = await board.placePlant(1090, 3, 1);
  assert.equal(board.nextFusionStep(gatling), 3);
  board.destroyPlantInstance(split);
  assert.equal(board.nextFusionStep(gatling), 1);
  board.destroyPlantInstance(pea);
  assert.equal(board.nextFusionStep(gatling), 0);
  const { getClassicAdventureLevels } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const roof = getClassicAdventureLevels(2)[36];
  const pot = buildFusionPlans([{ plantId: 27 }, { plantId: 26 }], roof).find(plan => plan.result === 1112);
  await board.placePlant(27, 2, 1);
  await board.placePlant(1, 2, 1);
  assert.equal(board.nextFusionStep(pot), 1);
});

test('Endo Flame intercepts the first six shots on its path, then grants only one fertilizer', async t => {
  const board = await cherryBattle(t);
  const pea = await board.placePlant(0, 2, 0);
  const lotus = await board.placePlant(254, 2, 2);
  const charges = board.fertilizerCharges;
  await board.spawnZombieAt(0, 2, lotus.x + 120);
  for (let i = 0; i < 7; i++) {
    board.spawnBullet({ p: pea, sx: lotus.x - 30, sy: lotus.y - 32, vx: 440, vy: 0, row: 2, lobbed: false });
  }
  for (let i = 0; i < 3; i++) board.updateBullets(0.15);
  await Promise.resolve();
  assert.equal(lotus.dead, true);
  assert.equal(board.suns.length, 6);
  assert.equal(board.suns.reduce((sum, s) => sum + s.value, 0), 150);
  assert.equal(board.zombies[0].maxHp - board.zombies[0].hp, 20);
  assert.equal(board.fertilizerCharges, charges + 1);
  const removed = await board.placePlant(254, 1, 1);
  board.removeTopPlantAt(board.tileGrid[1][1]);
  assert.equal(removed.dead, true);
  assert.equal(board.endoFlames.size, 0);
  assert.equal(board.fertilizerCharges, charges + 1);
});

test('Wheat changes on game time and its new form keeps transforming until fused', async t => {
  const board = await cherryBattle(t);
  const wheat = await board.placePlant(253, 2, 1);
  board.updatePlants(29.9);
  assert.equal(wheat.dead, false);
  board.updatePlants(0.15);
  await Promise.resolve();
  const first = board.tileGrid[2][1].mains[0];
  assert.equal(wheat.dead, true);
  assert.equal(first.wheatTimer, 30);
  assert.equal(first.def.tags.includes('UltimatePlants'), false);
  assert.equal(first.def.tags.includes('DoubleBoxPlants'), false);
  board.updatePlants(30);
  await Promise.resolve();
  const second = board.tileGrid[2][1].mains[0];
  assert.notEqual(second.plantId, first.plantId);
  assert.equal(board.plants.length, 1);
  assert.equal(board.fusions, 0);
});

test('imitater refunds a lost target and grants exactly one copy without changing the saved deck', async t => {
  const board = await cherryBattle(t);
  board.app = { destroy() {} };
  board.waveTimer = 100;
  board.setDeck([245]);
  const saved = structuredClone(saveManager.current.lastDeck);
  const first = await board.placePlant(0, 0, 1);
  board.setSelectedCard(0);
  await board.handleTileClick(0, 1);
  assert.equal(board.sun, 400);
  board.destroyPlantInstance(first);
  board.tick(0.05);
  assert.equal(board.sun, 500);
  assert.equal(board.getSnapshot().cards[0].affordable, true);
  await board.placePlant(3, 0, 2);
  board.setSelectedCard(0);
  await board.handleTileClick(0, 2);
  for (let i = 0; i < 29; i++) board.tick(0.05);
  assert.equal(board.getSnapshot().cards[0].plantId, 245);
  board.tick(0.05);
  const copy = board.getSnapshot().cards[0];
  assert.deepEqual([copy.plantId, copy.cost, copy.singleUse], [3, 0, true]);
  board.setSelectedCard(0);
  await board.handleTileClick(1, 2);
  assert.equal(board.sun, 400);
  assert.equal(board.tileGrid[0][2].mains[0].plantId, 3);
  assert.equal(board.tileGrid[1][2].mains[0].plantId, 3);
  assert.deepEqual([board.deckSlots[0].plantId, board.cardCooldowns[0]], [245, 300]);
  assert.deepEqual(saveManager.current.lastDeck, saved);
});

test('all nine Mix Potato recipes consume only the neighboring ingredients and produce a free packet', async t => {
  const board = await cherryBattle(t);
  const { GIANT_RECIPES } = await vite.ssrLoadModule('/src/engine/FusionSystem.ts');
  assert.equal(GIANT_RECIPES.length, 9);
  board.sun = 1000;
  for (const { left, center, right, result } of GIANT_RECIPES) {
    board.setDeck([244]);
    const before = board.sun;
    const pot = await board.placePlant(27, 1, 3);
    await board.placePlant(left, 1, 2);
    await board.placePlant(center, 1, 3);
    board.setSelectedCard(0);
    await board.handleTileClick(1, 3);
    assert.equal(board.sun, before);
    assert.equal(board.plants.length, 3);
    await board.placePlant(right, 1, 4);
    await board.handleTileClick(1, 3);
    assert.equal(board.plants.length, 1);
    assert.equal(board.plants[0], pot);
    assert.equal(board.sun, before - 50);
    const card = board.getSnapshot().cards[0];
    assert.deepEqual([card.plantId, card.cost, card.singleUse], [result, 0, true]);
    board.destroyPlantInstance(pot);
  }
  assert.equal(board.fusions, 9);
});

test('rapid summons and simultaneous vase reveals leave all twelve conveyor cards selectable', async t => {
  const board = await cherryBattle(t);
  for (const maliangMode of [true, false]) {
    board.config.maliangMode = maliangMode;
    board.config.vasebreakerConfig = maliangMode ? undefined : { vases: [] };
    board.conveyorCards = Array.from({ length: 12 }, (_, i) => ({ plantId: 0, uid: i, progress: 0.96 }));
    for (const dt of [0, 0.05, 5]) {
      board.advanceConveyor(dt);
      const xs = board.conveyorCards.map(c => Math.round(c.progress * 1000) / 1000 * (524 - 40));
      assert.ok(xs[0] >= 0 && xs.at(-1) + 40 <= 524);
      assert.ok(xs.slice(1).every((x, i) => x - xs[i] >= 40));
    }
  }
});

test('conveyor copies follow their own uid when the preceding card is used', async t => {
  const board = await cherryBattle(t);
  board.app = { destroy() {} };
  board.waveTimer = 100;
  board.config.conveyorMode = true;
  board.conveyorTimer = 10;
  board.conveyorCards.push({ plantId: 1, uid: 999, progress: 0 }, { plantId: 245, uid: 998, progress: 0.1 });
  await board.placePlant(3, 2, 3);
  board.setSelectedCard(1);
  await board.handleTileClick(2, 3);
  board.setSelectedCard(0);
  await board.handleTileClick(3, 2);
  for (let i = 0; i < 31; i++) board.tick(0.05);
  assert.deepEqual(board.conveyorCards.map(c => c.plantId), [3]);
  assert.equal(board.sun, 500);
  board.setSelectedCard(0);
  await board.handleTileClick(1, 2);
  assert.equal(board.conveyorCards.length, 0);
});

test('the cannon guide counts both bases and updates when the pair is split or upgraded', async t => {
  const board = await cherryBattle(t);
  const { buildFusionPlans } = await vite.ssrLoadModule('/src/engine/FusionPlans.ts');
  const plans = (...ids) => buildFusionPlans(ids.map(plantId => ({plantId})), board.config);
  assert.equal(plans(1120, 10).some(p => p.result === 1123), false);
  const ice = plans(28, 1120, 10).find(p => p.result === 1123);
  assert.deepEqual(ice.seeds, [28, 28, 1120, 10]);
  assert.equal(ice.cost, 575);
  board.setDeck([1120, 10]);
  const row = board.tileGrid[2];
  assert.equal(board.nextFusionStep(ice), 0);
  await board.placePlant(28, 2, 2);
  await board.placePlant(28, 1, 3);
  assert.equal(board.nextFusionStep(ice), 1);
  board.setSelectedCard(0);
  await board.handleTileClick(2, 2);
  assert.equal(board.sun, 500);
  assert.equal(board.cardCooldowns[0], 0);
  await board.placePlant(28, 2, 3);
  assert.equal(board.nextFusionStep(ice), 2);
  board.removeTopPlantAt(row[2]);
  assert.equal(board.nextFusionStep(ice), 1);
  await board.placePlant(28, 2, 2);
  await board.handleTileClick(2, 3);
  assert.equal(board.sun, 200);
  assert.ok(board.cardCooldowns[0] > 0);
  assert.equal(row[2].mains[0], row[3].mains[0]);
  assert.equal(row[3].mains[0].col, 2);
  assert.equal(board.nextFusionStep(ice), 3);
  board.setSelectedCard(1);
  await board.handleTileClick(2, 3);
  assert.equal(row[2].mains[0].plantId, 1123);
  assert.equal(row[2].mains[0], row[3].mains[0]);
  assert.equal(board.sun, 125);
  board.removeTopPlantAt(row[3]);
  assert.equal(row[2].mains.length + row[3].mains.length, 0);
});

test('a manual launch can be cancelled and resolves once after wind-up and flight, even when moved', async t => {
  const board = await cherryBattle(t);
  await board.placePlant(28, 2, 1);
  await board.placePlant(28, 2, 2);
  board.fertilizerCharges = 1;
  board.toggleFertilizer();
  await board.handleTileClick(2, 1);
  const [cannon] = board.plants;
  assert.equal(cannon.plantId, 1120);
  assert.equal(board.fertilizerCharges, 0);
  for (const [r, c] of [[2, 6], [3, 7], [2, 8]]) await board.spawnZombieAt(35, r, board.colCenterX(c));
  const damage = () => board.zombies.map(z => z.maxHp - z.hp);
  const step = n => {
    for (let i = 0; i < n; i++) {
      board.updatePlants(0.05);
      board.updateBullets(0.05);
    }
  };
  step(80);
  assert.deepEqual(damage(), [0, 0, 0]);
  await board.handleTileClick(2, 2);
  assert.ok(board.getSnapshot().aimingName);
  board.cancelSelection();
  assert.equal(board.getSnapshot().aimingName, null);
  assert.equal(cannon.armTimer, 0);
  await board.handleTileClick(2, 1);
  await board.handleTileClick(2, 6);
  assert.equal(cannon.armTimer, 36);
  step(34);
  assert.equal(board.bullets.length, 0);
  step(1);
  assert.equal(board.bullets.length, 1);
  const cooldown = cannon.armTimer;
  board.gloveActive = true;
  await board.handleTileClick(2, 2);
  assert.deepEqual(board.tileGrid[2].slice(1, 3).map(tile => tile.mains.length), [0, 0]);
  await board.handleTileClick(0, 8);
  assert.equal(board.plants.length, 0);
  await board.handleTileClick(0, 7);
  const moved = board.tileGrid[0][7].mains[0];
  assert.equal(moved, board.tileGrid[0][8].mains[0]);
  assert.equal(moved.armTimer, cooldown);
  await board.handleTileClick(0, 7);
  assert.equal(board.getSnapshot().aimingName, null);
  step(22);
  assert.deepEqual(damage(), [0, 0, 0]);
  step(4);
  assert.deepEqual(damage(), [1800, 1800, 0]);
  assert.equal(board.bullets.length, 0);
  step(660);
  assert.equal(moved.armTimer, 0);
  assert.deepEqual(damage(), [1800, 1800, 0]);
});

test('ice impact fuses nearby main plants without spending a held card or changing pot targeting', async t => {
  const board = await cherryBattle(t);
  await board.placePlant(1123, 1, 0);
  await board.placePlant(0, 2, 5);
  await board.placePlant(0, 4, 5);
  await board.spawnZombieAt(36, 2, board.colCenterX(6));
  await board.handleTileClick(1, 1);
  await board.handleTileClick(2, 6);
  board.setDeck([10]);
  board.setSelectedCard(0);
  board.potFusionActive = true;
  for (let i = 0; i < 63; i++) {
    board.updatePlants(0.05);
    board.updateBullets(0.05);
  }
  await Promise.resolve();
  assert.equal(board.tileGrid[2][5].mains[0].plantId, 1034);
  assert.equal(board.tileGrid[4][5].mains[0].plantId, 0);
  assert.equal(board.sun, 500);
  assert.equal(board.selectedCardIndex, 0);
  assert.equal(board.potFusionActive, true);
  assert.equal(board.zombies[0].freezeTimer, 5);
});

test('giant plants need two legal tiles, with an armored shell attached to both halves', async t => {
  const b = await cherryBattle(t);
  b.config.scene = { ...b.config.scene, roof: true };
  for (const c of [2, 4, 7, 8]) await b.placePlant(27, 2, c);
  assert.equal(b.previewTileAction(1266, 2, 2), null);
  assert.equal(b.previewTileAction(1266, 2, 8), null);
  assert.equal(b.previewTileAction(1169, 2, 2), null);
  await b.placePlant(27, 2, 3);
  assert.equal(await b.tryPlantOrFuse(1266, 2, 2), true);
  assert.equal(await b.tryPlantOrFuse(1169, 2, 3), true);
  const row = b.tileGrid[2];
  assert.equal(row[2].pumpkin, row[3].pumpkin);
  assert.equal(row[3].pumpkin.col, 2);
  row[2].pumpkin.hp = 400;
  await b.spawnZombieAt(24, 2, b.colCenterX(3));
  b.zombies[0].jackTimer = 0.04;
  b.updateZombies(0.05);
  assert.equal(row[2].pumpkin.hp, 12000);
  assert.equal(row[2].mains[0].hp, 32000);
  assert.equal(row[2].base.plantId, 27);
  assert.equal(row[3].base.plantId, 27);
  row[2].pumpkin.hp = 735;
  b.gloveActive = true;
  await b.handleTileClick(2, 3);
  assert.ok(row.slice(2, 4).every(t => !t.pumpkin && !t.mains.length));
  await b.handleTileClick(2, 7);
  assert.equal(row[8].pumpkin.hp, 735);
  assert.equal(row[8].mains[0], row[7].mains[0]);
  assert.equal(row[8].mains[0].plantId, 1266);
  b.removeTopPlantAt(row[8]);
  assert.ok(!row[7].pumpkin && !row[8].pumpkin);
  b.config.scene = { ...b.config.scene, roof: false, waterRows: [2] };
  assert.equal(b.previewTileAction(1175, 1, 0), null);
  assert.ok(b.previewTileAction(1175, 2, 0));
  assert.equal(b.previewTileAction(1342, 2, 0), null);
  await b.placePlant(12, 2, 0);
  assert.equal(b.previewTileAction(1342, 2, 0), null);
  await b.placePlant(12, 2, 1);
  assert.ok(b.previewTileAction(1342, 2, 0));
});

test('giant gloom emits eight spores per pulse, and the mortar covers every forward target in three rows', async t => {
  const b = await cherryBattle(t);
  const gloom = await b.placePlant(1300, 2, 1);
  const mortar = await b.placePlant(1342, 2, 3);
  for (const [r, c] of [[1, 6], [2, 6], [2, 7], [3, 7], [4, 6], [2, 0]]) await b.spawnZombieAt(35, r, b.colCenterX(c));
  assert.ok(b.hasShooterTarget(gloom));
  b.startVolley(gloom, gloom.beh.attackInterval);
  for (let i = 0; i < 10; i++) {
    gloom.burstTimer -= 0.05;
    b.releaseBurst(gloom);
  }
  assert.equal(b.bullets.length, 32);
  assert.ok(b.bullets.every(bullet => bullet.kind === 'puff' && bullet.row === -1));
  assert.equal(b.zombies[5].maxHp - b.zombies[5].hp, 80);
  b.startVolley(mortar, mortar.beh.attackInterval);
  const cabbages = b.bullets.filter(bullet => bullet.kind === 'cabbage');
  assert.deepEqual(cabbages.map(bullet => bullet.row), [1, 2, 2, 3]);
  assert.ok(cabbages.every(bullet => bullet.targetY === b.rowGroundY(bullet.row) - 34));
});

test('the giant repeater accelerates in volleys of three and loses its streak when the lane clears', async t => {
  const b = await cherryBattle(t);
  const tower = await b.placePlant(1161, 2, 1);
  const vx = [];
  for (const n of [0, 99, 100, 299, 300]) {
    tower.volleyStreak = n;
    b.spawnShotVolley(tower, true);
    vx.push(b.bullets.at(-1).vx);
  }
  assert.equal(b.bullets.length, 15);
  assert.deepEqual(vx, [440, 440, 660, 660, 990]);
  assert.ok(b.bullets.every(bullet => bullet.row === 2));
  b.updatePlants(0.5);
  assert.equal(tower.volleyStreak, 0);
});

test('giant chomper digests a whole group at once and roots cannot be recharged by moving', async t => {
  const b = await cherryBattle(t);
  const flower = await b.placePlant(1174, 1, 1);
  for (const [id, c] of [[0, 2], [36, 3], [35, 4]]) await b.spawnZombieAt(id, 1, b.colCenterX(c));
  flower.atkTimer = 0;
  b.updatePlants(0.05);
  assert.deepEqual(b.zombies.map(z => z.dying), [true, true, false]);
  assert.equal(flower.chewTimer, 8 + 3 * Math.log(b.zombies[0].maxHp + b.zombies[1].maxHp));
  const spike = await b.placePlant(1487, 3, 1);
  await b.spawnZombieAt(16, 3, b.colCenterX(3));
  spike.atkTimer = 0;
  b.updatePlants(0.05);
  assert.ok(b.zombies.at(-1).dying);
  assert.deepEqual(spike.rootTimers, [30, 0, 0]);
  b.gloveActive = true;
  await b.handleTileClick(3, 2);
  await b.handleTileClick(4, 0);
  const moved = b.tileGrid[4][1].mains[0];
  b.updatePlants(0.5);
  assert.deepEqual(moved.rootTimers, [29.5, 0, 0]);
});

test('manual salvos use authored release counts and split damage only once', async t => {
  const b = await cherryBattle(t);
  b.config.modifiers = { plantDmgMult: 1.5 };
  for (const [id, count] of [[1132, 44], [964, 40], [953, 1]]) {
    const data = JSON.parse(await readFile(new URL('../public/assets/rigs/plants/p_' + id + '.json', import.meta.url)));
    const p = await b.placePlant(id, 2, 1);
    p.animator = { clips: data.clips, playBaseOneShot() {}, hasClip() { return false; } };
    b.beginManualShot(p, 2, 5);
    for (let i = 0; i < 60; i++) b.updateManualPlant(p, 0.05);
    assert.equal(b.bullets.length, count);
    assert.equal(b.bullets.filter(x => !x.fragment).length, id === 953 ? 1 : 4);
    assert.equal(p.manualShot, undefined);
    b.destroyPlantInstance(p);
    if (id !== 953) while (b.bullets.length) b.removeBulletAt(0);
  }
  for (let i = 0; i < 26; i++) b.updateBullets(0.05);
  assert.equal(b.bullets.length, 6);
  assert.ok(b.bullets.every(x => x.damage === 2700 && x.fragment && !x.splitSource));
  while (b.bullets.length > 1) b.removeBulletAt(0);
  const blast = b.bullets[0];
  await b.spawnZombieAt(36, 2, blast.targetX);
  b.zombies[0].y = blast.targetY + 34;
  for (let i = 0; i < 28; i++) b.updateBullets(0.05);
  assert.equal(b.bullets.length, 0);
  assert.equal(b.zombies[0].maxHp - b.zombies[0].hp, 2700);
});

test('the doom fume sweep fires on click and cannot hit other rows, its rear or flying units', async t => {
  const b = await cherryBattle(t);
  const mushroom = await b.placePlant(1043, 2, 3);
  for (const [id, r, c] of [[35, 2, 2], [35, 2, 6], [35, 3, 5], [25, 2, 5]]) {
    await b.spawnZombieAt(id, r, b.colCenterX(c));
  }
  await b.handleTileClick(2, 3);
  assert.equal(mushroom.armTimer, 30);
  b.updatePlants(0.34);
  assert.equal(b.zombies[1].hp, 3000);
  b.updatePlants(0.02);
  assert.deepEqual(b.zombies.map(z => z.maxHp - z.hp), [0, 1800, 0, 0]);
  assert.ok(!b.zombies[3].dying);
});

test('every exploration layout fits its own board, including giant markers, extra columns and courtyard lanes', async t => {
  const assets = await loadAssets(t);
  for (const method of ['loadPlantRig', 'loadZombieRig']) t.mock.method(assets, method, async () => null);
  const { BoardEngine } = await vite.ssrLoadModule('/src/engine/BoardEngine.ts');
  const { buildExploreBoardConfig } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const original = structuredClone(assets.catalog.exploreLevels);
  const discovered = saveManager.current.discoveredFusions.slice();
  const wideLevels = [];
  for (const level of assets.catalog.exploreLevels) {
    const config = buildExploreBoardConfig(level, 2);
    const b = new BoardEngine({}, config, { onHudUpdate() {} });
    const name = level.name;
    try {
      await b.spawnPrePlants();
      if (b.cols === 10) wideLevels.push(level.id);
      assert.equal(b.sun, config.initialSun, name);
      assert.equal(b.fusions, 0, name);
      for (const pp of config.prePlants) {
        assert.ok(pp.theColumn >= 0 && pp.theColumn < b.cols && pp.theRow >= 0 && pp.theRow < b.rows, name);
      }
      for (const p of b.plants) {
        assert.ok(p.plantId !== 244 && p.plantId !== 256, name);
        const footprint = p.def.tags.includes('DoubleBoxPlants') ? 2 : 1;
        for (let i = 0; i < footprint; i++) {
          const tile = b.tileGrid[p.row][p.col + i];
          assert.ok(tile && (p.slotType === 'main' ? tile.mains.includes(p) : tile[p.slotType] === p), name);
        }
      }
      if (level.id === 1077) assert.equal(b.tileGrid[2][9].mains[0].plantId, 1175);
      if (level.id === 1282) assert.equal(b.tileGrid[0][0].mains[0].plantId, 1161);
      if (level.id === 1288) {
        assert.equal(b.rows, 6);
        assert.ok([1122, 1123].includes(b.tileGrid[2][1].mains[0].plantId));
        assert.equal(b.tileGrid[2][1].mains[0], b.tileGrid[2][2].mains[0]);
      }
      if (level.id === 1303) {
        assert.equal(b.tileGrid[1][5].mains[0].plantId, 1175);
        assert.equal(b.tileGrid[5][5].mains[0].plantId, 1266);
      }
      if (level.id === 1307) assert.ok(b.tileGrid[0][6].pumpkin && b.tileGrid[5][6].pumpkin);
    } finally {
      b.destroy();
    }
  }
  assert.ok(wideLevels.includes(1116));
  assert.deepEqual(assets.catalog.exploreLevels, original);
  assert.deepEqual(saveManager.current.discoveredFusions, discovered);
});

test('a swimmer dives under peas, surfaces to eat and dives again after losing the target', async t => {
  const board = await cherryBattle(t);
  board.config.scene = { ...board.config.scene, waterRows: [2] };
  await board.placePlant(12, 2, 0);
  const pea = await board.placePlant(0, 2, 0);
  await board.spawnZombieAt(17, 2, board.colCenterX(5));
  const diver = board.zombies[0];
  const shoot = () => {
    board.spawnShotVolley(pea, true);
    for (let i = 0; i < 24; i++) board.updateBullets(0.05);
  };
  assert.ok(diver.submerged);
  assert.equal(board.hasShooterTarget(pea), false);
  shoot();
  assert.equal(diver.hp, diver.maxHp);
  await board.placePlant(12, 2, 4);
  const nut = await board.placePlant(3, 2, 4);
  board.updateZombies(0.05);
  assert.equal(diver.submerged, false);
  assert.equal(board.hasShooterTarget(pea), true);
  shoot();
  assert.equal(diver.hp, diver.maxHp - 20);
  board.destroyPlantInstance(nut);
  for (let i = 0; i < 20; i++) board.updateZombies(0.05);
  assert.equal(diver.submerged, true);
});

test('dolphins clear a normal nut in one jump but a tall nut protects the lane', async t => {
  const board = await cherryBattle(t);
  board.config.scene = { ...board.config.scene, waterRows: [2, 3] };
  for (const [row, plantId] of [[2, 3], [3, 1027]]) {
    await board.placePlant(12, row, 4);
    await board.placePlant(plantId, row, 4);
    await board.spawnZombieAt(19, row, board.colCenterX(4) + 22);
  }
  const [rider, blocked] = board.zombies;
  const nut = board.tileGrid[2][4].mains[0], tall = board.tileGrid[3][4].mains[0];
  board.updateZombies(0.05);
  assert.ok(rider.jump);
  assert.equal(blocked.jump, undefined);
  for (let i = 0; i < 40; i++) board.updateZombies(0.05);
  assert.equal(rider.jump, undefined);
  assert.ok(rider.x < nut.x - board.cellW / 2);
  assert.equal(nut.hp, nut.maxHp);
  assert.ok(blocked.x > tall.x && tall.hp < tall.maxHp);
});

test('a cactus raises over the front row and popping a balloon grounds only that zombie', async t => {
  const board = await cherryBattle(t);
  const pea = await board.placePlant(0, 2, 0);
  await board.spawnZombieAt(25, 2, pea.x + 300);
  await board.spawnZombieAt(25, 3, pea.x + 300);
  const [balloon, second] = board.zombies;
  assert.equal(board.hasShooterTarget(pea), false);
  board.spawnShotVolley(pea, true);
  for (let i = 0; i < 16; i++) board.updateBullets(0.05);
  assert.equal(balloon.a1Hp, balloon.a1Max);
  board.destroyPlantInstance(pea);
  const cactus = await board.placePlant(21, 2, 0);
  await board.spawnZombieAt(0, 2, pea.x + 120);
  for (let i = 0; i < 10; i++) board.updatePlants(0.05);
  assert.ok(cactus.raised);
  assert.equal(board.bullets.filter(b => b.airOnly).length, 0, 'let the cactus rise before firing');
  for (let i = 0; i < 10; i++) board.updatePlants(0.05);
  for (let i = 0; i < 15; i++) board.updateBullets(0.05);
  assert.equal(board.zombies[2].hp, board.zombies[2].maxHp);
  assert.equal(balloon.a1Hp, 0);
  assert.equal(balloon.beh.flying, false);
  assert.ok(balloon.landing > 0);
  assert.equal(second.beh.flying, true);
  const x = balloon.x;
  board.updateZombies(0.05);
  assert.equal(balloon.x, x);
  board.updatePlants(0.05);
  assert.equal(cactus.raised, false);
});

test('cactus stars fire five guided aerial shots and never redirect into grounded enemies', async t => {
  const board = await cherryBattle(t);
  const star = await board.placePlant(1085, 0, 0);
  await board.spawnZombieAt(0, 0, star.x + 70);
  assert.equal(board.hasShooterTarget(star), false);
  await board.spawnZombieAt(25, 4, star.x + 300);
  assert.equal(board.hasShooterTarget(star), true);
  board.spawnShotVolley(star, true);
  assert.equal(board.bullets.length, 5);
  assert.ok(board.bullets.every(b => b.homing && b.airOnly));
  for (let i = 0; i < 45; i++) board.updateBullets(0.05);
  assert.equal(board.zombies[1].beh.flying, false);
  assert.ok(board.zombies.every(z => z.hp === z.maxHp));
  assert.equal(board.hasShooterTarget(star), false);
});

test('Blover clears fog and balloons, while the airship needs ten magnetic hits', async t => {
  const board = await cherryBattle(t);
  const magnet = await board.placePlant(1103, 2, 0);
  await board.spawnZombieAt(26, 2, magnet.x + 140);
  await board.spawnZombieAt(25, 3, magnet.x + 140);
  const [ship, balloon] = board.zombies;
  const x = ship.x;
  await board.placePlant(22, 2, 1);
  assert.equal(board.fogClearTimer, 30);
  assert.equal(balloon.dying, true);
  assert.equal(ship.x, x + board.cellW / 2);
  assert.equal(ship.dying, false);
  magnet.raised = true;
  for (let hit = 1; hit <= 10; hit++) {
    board.spawnShotVolley(magnet, true);
    for (let i = 0; i < 10; i++) board.updateBullets(0.05);
    assert.equal(ship.interference, hit);
    assert.equal(ship.dying, hit === 10);
  }
});

test('each classic chapter saves its featured enemy for the last flag on normal difficulty', async t => {
  const board = await cherryBattle(t);
  await board.spawnZombieAt(0, 1, 900); // Keep the battle live while recording the spawns.
  const { getClassicAdventureLevels } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const levels = getClassicAdventureLevels(2);
  for (const [index, finale] of [[9, 23], [18, 35], [27, 35], [36, 36], [45, 39]]) {
    const level = levels[index - 1];
    assert.ok(level.allowedZombies.includes(finale));
    board.config = level;
    const spawns = [];
    board.spawnZombieAt = async id => { spawns.push(id); };
    board.currentWave = level.maxWaves - 1;
    board.waveTimer = board.waveBudgetRemaining = 0;
    board.updateWaves(0.05);
    while (board.waveBudgetRemaining > 0) {
      board.waveSpawnCooldown = 0;
      board.updateWaves(0.05);
    }
    assert.equal(spawns.filter(id => id === finale).length, 1, level.levelKey);
    assert.ok(spawns.every(id => id === 1 || level.allowedZombies.includes(id)));
  }
});

test('a giant strikes on the authored contact frame, pauses while frozen and cannot hit a moved nut', async t => {
  const b = await cherryBattle(t);
  const nut = await b.placePlant(3, 1, 4);
  const rock = await b.placePlant(1060, 2, 4);
  const dodge = await b.placePlant(0, 3, 4);
  for (const p of [nut, rock, dodge]) await b.spawnZombieAt(35, p.row, p.x + 16);
  b.updateZombies(0.05);
  b.zombies[1].freezeTimer = 1;
  b.destroyPlantInstance(dodge);
  const moved = await b.placePlant(0, 3, 2);
  for (let i = 0; i < 36; i++) b.updateZombies(0.05);
  assert.equal(nut.hp, nut.maxHp);
  b.updateZombies(0.05);
  assert.ok(nut.dead);
  assert.equal(rock.hp, rock.maxHp);
  for (let i = 0; i < 30; i++) b.updateZombies(0.05);
  assert.equal(rock.hp, rock.maxHp - 50);
  assert.equal(moved.hp, moved.maxHp);
});

test('a giant releases one imp, whose arc finishes in the same lane and can be blocked by an umbrella', async t => {
  const b = await cherryBattle(t);
  await b.placePlant(30, 4, 2);
  for (const row of [1, 3]) {
    await b.spawnZombieAt(36, row, b.colCenterX(6));
    const giant = b.zombies.at(-1);
    b.damageZombie(giant, giant.maxHp / 2);
  }
  for (let i = 0; i < 45; i++) b.updateZombies(0.05);
  assert.equal(b.pendingZombieSpawns, 0);
  for (let i = 0; i < 2; i++) b.updateZombies(0.05);
  await Promise.resolve();
  const imps = b.zombies.filter(z => z.zombieId === 37);
  assert.equal(imps.length, 2);
  assert.ok(imps.every(z => z.toss && !b.isHostileTargetable(z)));
  for (let i = 0; i < 26; i++) b.updateZombies(0.05);
  const survivor = imps.find(z => z.row === 1);
  assert.equal(survivor.toss, undefined);
  assert.ok(b.isHostileTargetable(survivor));
  assert.ok(survivor.x < b.colCenterX(2) && survivor.x >= b.colCenterX(1));
  assert.ok(imps.find(z => z.row === 3).dying);
  for (let i = 0; i < 80; i++) b.updateZombies(0.05);
  await Promise.resolve();
  assert.equal(b.totalSpawnedZombies, 4);
});

test('doll armor opens into the next doll in place, without extra kill credit or re-rolling its route', async t => {
  const b = await cherryBattle(t);
  await b.spawnZombieAt(21, 2, b.colCenterX(6));
  b.zombies[0].wpIdx = 3;
  for (const id of [22, 23, 2]) {
    const z = b.zombies.at(-1);
    b.damageZombie(z, z.a1Hp);
    assert.equal(b.pendingZombieSpawns, 1);
    await Promise.resolve();
    assert.equal(z.removed, true);
    const next = b.zombies.at(-1);
    assert.deepEqual([next.zombieId, next.x, next.row, next.wpIdx], [id, z.x, 2, 3]);
    assert.equal(b.kills, 0);
  }
  b.damageZombie(b.zombies.at(-1), 99999);
  assert.equal(b.kills, 1);
});

test('basketballs hit the back line after a delay, respect a moved target and bounce off the adjacent umbrella', async t => {
  const b = await cherryBattle(t);
  const rear = [], front = [];
  for (const row of [0, 1, 3]) {
    rear.push(await b.placePlant(1, row, 0));
    front.push(await b.placePlant(0, row, 2));
    await b.spawnZombieAt(31, row, b.colCenterX(8));
  }
  await b.placePlant(30, 4, 1);
  const tick = n => {
    for (let i = 0; i < n; i++) {
      b.enemyProjectiles.update(0.05);
      b.updateZombies(0.05);
    }
  };
  tick(24);
  assert.equal(b.zombies[0].ballsLeft, 24);
  assert.equal(rear[0].hp, rear[0].maxHp);
  b.destroyPlantInstance(rear[1]);
  const moved = await b.placePlant(1, 1, 1);
  tick(32);
  assert.equal(rear[0].hp, rear[0].maxHp - 60);
  assert.equal(moved.hp, moved.maxHp);
  assert.equal(rear[2].hp, rear[2].maxHp);
  assert.ok(front.every(p => p.hp === p.maxHp));
  tick(30);
  assert.equal(b.zombies[0].ballsLeft, 23);
});

test('an airship drops only over a defended tile and the next drop waits three seconds', async t => {
  const b = await cherryBattle(t);
  const p = await b.placePlant(3, 2, 4);
  await b.spawnZombieAt(26, 2, p.x + 20);
  const tick = n => {
    for (let i = 0; i < n; i++) {
      b.enemyProjectiles.update(0.05);
      b.updateZombies(0.05);
    }
  };
  tick(9);
  assert.equal(p.hp, p.maxHp);
  tick(49);
  assert.equal(p.hp, p.maxHp - 500);
  tick(17);
  assert.equal(p.hp, p.maxHp - 1000);
  await b.placePlant(30, 1, 4);
  tick(60);
  assert.equal(p.hp, p.maxHp - 1000);
});

test('a ladder stays on the nut until removed by a magnet, fusion, death or blast', async t => {
  const b = await cherryBattle(t);
  const nuts = [];
  for (const row of [0, 1, 2, 4]) {
    const nut = await b.placePlant(3, row, 4);
    nuts.push(nut);
    await b.spawnZombieAt(33, row, nut.x + 28);
  }
  for (let i = 0; i < 14; i++) b.updateZombies(0.05);
  assert.ok(nuts.every(p => p.ladder && p.hp === p.maxHp));
  assert.ok(b.zombies.every(z => z.a2Hp === 0 && !b.findBiteTargetPlant(z)));
  assert.ok(b.ladderBlocksMove(b.tileGrid[0][4]));
  const magnet = await b.placePlant(25, 0, 2);
  magnet.specialTimer = 0;
  b.updatePlants(0.05);
  assert.equal(nuts[0].ladder, undefined);
  assert.equal(b.findBiteTargetPlant(b.zombies[0]), nuts[0]);
  await b.tryPlantOrFuse(0, 1, 4);
  b.destroyPlantInstance(nuts[2]);
  b.explodeBombAt(2, nuts[3].x, nuts[3].y, 'cherry');
  assert.ok(nuts.every(p => !p.ladder));
  assert.equal(nuts[3].dead, false);
});

test('pogo vaults repeat until a magnet takes the pole, and tall nuts stop the regular jump', async t => {
  const b = await cherryBattle(t);
  const nut = await b.placePlant(3, 1, 5);
  await b.placePlant(3, 1, 4);
  const tall = await b.placePlant(1027, 3, 5);
  for (const row of [1, 3]) await b.spawnZombieAt(32, row, nut.x + 10);
  const [rider, blocked] = b.zombies;
  b.damageZombie(rider, 5, { freezeDur: 3, butterDur: 2 });
  assert.deepEqual([rider.freezeTimer, rider.butterTimer], [0, 0]);
  for (let i = 0; i < 24; i++) b.updateZombies(0.05);
  assert.ok(rider.jump && rider.jump.target < b.colCenterX(4));
  assert.ok(!blocked.jump && tall.hp < tall.maxHp);
  const magnet = await b.placePlant(25, 1, 2);
  magnet.specialTimer = 0;
  b.updatePlants(0.05);
  assert.equal(rider.jump, undefined);
  b.damageZombie(rider, 5, { freezeDur: 3, butterDur: 2 });
  assert.deepEqual([rider.freezeTimer, rider.butterTimer], [3, 2]);
});

test('the guide uses only available fertilizer, distinguishes its cost and tracks a two-tile setup', async t => {
  const b = await cherryBattle(t);
  const { buildFusionPlans } = await vite.ssrLoadModule('/src/engine/FusionPlans.ts');
  const slots = [3, 28, 10].map(plantId => ({ plantId }));
  const plans = buildFusionPlans(slots, b.config, true);
  const ice = plans.find(p => p.result === 1123);
  assert.equal(ice.fertilizerStep, 2);
  assert.equal(ice.cost, 275);
  assert.equal(plans.find(p => p.result === 1027).fertilizerStep, 1);
  assert.equal(buildFusionPlans(slots, b.config, false).some(p => p.fertilizerStep !== undefined), false);
  const locked = { ...b.config, restrictToPresetCards: true };
  assert.equal(buildFusionPlans(slots, locked, true).some(p => p.fertilizerStep !== undefined), false);
  await b.placePlant(28, 2, 2);
  await b.placePlant(28, 2, 3);
  assert.equal(b.nextFusionStep(ice), 2);
  b.fertilizerCharges = 1;
  b.toggleFertilizer();
  await b.handleTileClick(2, 2);
  assert.equal(b.fertilizerCharges, 0);
  assert.equal(b.nextFusionStep(ice), 3);
});

test('all guide routes in non-conveyor classic and exploration starters can be played for the quoted sun', async t => {
  const assets = await loadAssets(t);
  for (const name of ['loadPlantRig', 'loadZombieRig', 'loadCommonRig']) t.mock.method(assets, name, async () => null);
  const { BoardEngine } = await vite.ssrLoadModule('/src/engine/BoardEngine.ts');
  const { getPlantBehavior } = await vite.ssrLoadModule('/src/engine/BehaviorRegistry.ts');
  const { buildFusionPlans } = await vite.ssrLoadModule('/src/engine/FusionPlans.ts');
  const { getClassicAdventureLevels, buildRecommendedDeck, buildExploreBoardConfig, roofDecks } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const original = structuredClone(saveManager.current);
  t.after(() => saveManager.update(original));
  const levels = [...getClassicAdventureLevels(2), ...assets.catalog.exploreLevels.map(l => buildExploreBoardConfig(l, 2))];
  const results = new Set();
  let count = 0;
  const starters = levels.map(config => ({ config, gold: false }));
  for (const config of levels.filter(l => l.adventureIndex >= 43)) starters.push({ config, gold: true });
  for (const { config, gold } of starters) {
    if (config.conveyorMode) continue;
    saveManager.update({ ...original, advLevel: config.adventureIndex ?? 1, unlockAll: false, discoveredFusions: [] });
    const deck = gold ? roofDecks(config).gold : buildRecommendedDeck(config);
    const plans = buildFusionPlans(deck.map(plantId => ({plantId})), config, saveManager.getUnlockedTools(config).fertilizer);
    for (const plan of plans) {
      const label = `${config.levelKey} · ${plan.seeds.join(' + ')} → ${plan.result}`;
      let last;
      // Isolate placement rules. Bypass waiting and provide two empty pots
      // on a clear roof, without changing actual seed costs or layer checks.
      const b = new BoardEngine({}, { ...config, initialSun: plan.cost, zeroCooldown: true }, {
        onHudUpdate() {}, onFusionToast(_a, _b, result) { last = result.id; },
      });
      try {
        b.phase = 'playing';
        b.setDeck(deck);
        const base = plan.seeds[0];
        const row = getPlantBehavior(base).aquaticOnly ? config.scene.waterRows[0]
          : b.tileGrid.findIndex((_, i) => !config.scene.waterRows.includes(i));
        if (config.scene.roof && assets.getPlant(base).layer !== 'Pot') {
          await b.placePlant(27, row, 0);
          await b.placePlant(27, row, 1);
        }
        for (const [step, id] of plan.seeds.entries()) {
          if (plan.fertilizerStep === step) b.toggleFertilizer();
          else {
            assert.ok(deck.includes(id), label);
            b.setSelectedCard(deck.indexOf(id));
            if (base === 27 && step === 1) b.togglePotFusion();
          }
          await b.handleTileClick(row, plan.cornPair && step === 1 ? 1 : 0);
        }
        assert.equal(last, plan.result, label);
        assert.equal(b.sun, 0, label);
        results.add(last);
        count++;
      } finally {
        b.destroy();
      }
    }
  }
  t.diagnostic(`${count} playable routes · ${results.size} different results`);
  assert.ok(count >= 2500 && results.size >= 290);
});

test('marigolds produce battle money at the listed rates, without touching profile coins or dropping sun', async t => {
  const b = await cherryBattle(t);
  const { marigoldCoin } = await vite.ssrLoadModule('/src/engine/Marigold.ts');
  assert.deepEqual([0, 0.74999, 0.75, 0.94999, 0.95, 0.9999].map(marigoldCoin), [100, 100, 300, 300, 1000, 1000]);
  const coins = saveManager.current.coins;
  assert.equal(b.goldSnapshot(), null);
  b.setDeck([31]);
  assert.equal(b.goldSnapshot().balance, 3000);
  const flower = await b.placePlant(31, 1, 1);
  const twin = await b.placePlant(1140, 1, 2);
  const pot = await b.placePlant(1136, 1, 3);
  const small = await b.placePlant(1446, 1, 4);
  const saver = await b.placePlant(1447, 1, 5);
  assert.deepEqual([flower, twin, pot, small, saver].map(p => p.prodTimer), [25, 20, 25, 25, 50]);
  t.mock.method(Math, 'random', () => 0.8);
  for (let i = 0; i < 79; i++) b.updatePlants(0.25);
  assert.equal(b.money, 3000);
  b.updatePlants(0.25);
  assert.equal(b.money, 3600);
  for (let i = 0; i < 20; i++) b.updatePlants(0.25);
  assert.equal(b.money, 4025);
  small.age = 120;
  b.produceSun(small);
  assert.equal(b.money, 4325);
  assert.equal(b.suns.length, 0);
  assert.equal(b.sun, 500);
  assert.equal(saveManager.current.coins, coins);
  b.config.mode = 'iz';
  assert.equal(b.goldSnapshot(), null);
});

test('silver cabbage plays from the deck and upgrades once per selection even under a double tap', async t => {
  const b = await cherryBattle(t);
  const coins = saveManager.current.coins;
  b.setDeck([26, 31]);
  for (const idx of [0, 1]) {
    b.setSelectedCard(idx);
    await b.handleTileClick(0, 2);
  }
  const silver = b.tileGrid[0][2].mains[0];
  assert.deepEqual([silver.plantId, b.sun, b.fusions], [1134, 375, 1]);
  await b.spawnZombieAt(0, 4, 850);
  await b.spawnZombieAt(4, 1, 750);
  await b.spawnZombieAt(25, 2, 750);
  const [normal, armored, balloon] = b.zombies;
  const armor = armored.a1Hp;
  b.toggleGold();
  assert.equal(b.goldSnapshot().targets[0].cost, 1000);
  await Promise.all([b.useGold(silver.uid), b.useGold(silver.uid)]);
  const gold = b.tileGrid[0][2].mains[0];
  assert.deepEqual([gold.plantId, b.money, b.sun, b.fusions], [1135, 2000, 425, 2]);
  assert.ok(saveManager.current.discoveredFusions.includes(1135));
  assert.equal(saveManager.current.coins, coins);
  assert.equal(b.goldActive, false);
  assert.equal(b.bullets.length, 2);
  assert.ok(b.bullets.every(bullet => bullet.kind === 'cabbage' && bullet.lobbed && bullet.damage === 160));
  for (let i = 0; i < 20; i++) b.updateBullets(0.05);
  assert.ok(normal.dying);
  assert.equal(armored.a1Hp, armor - 160);
  assert.equal(balloon.hp, balloon.maxHp);
  assert.equal(b.bullets.length, 0);
  b.toggleGold();
  await b.useGold(gold.uid);
  assert.equal(b.money, 2000);
  b.updateMoneyPlant(gold, 2);
  await b.useGold(gold.uid);
  assert.deepEqual([b.money, b.sun, b.bullets.length], [1000, 475, 1]);
});

test('gold attacks decline a payment when no valid target, while frozen or when short of funds', async t => {
  const b = await cherryBattle(t);
  const hints = [];
  b.callbacks.onHint = hint => hints.push(hint);
  const corn = await b.placePlant(1139, 2, 0);
  await b.spawnZombieAt(25, 2, 830);
  await b.spawnZombieAt(0, 1, 730, { hypnotized: true });
  b.toggleGold();
  await b.useGold(corn.uid);
  assert.match(hints.at(-1), /地面/);
  await b.spawnZombieAt(4, 2, 720);
  corn.frozenTimer = 2;
  await b.useGold(corn.uid);
  assert.match(hints.at(-1), /等待/);
  corn.frozenTimer = 0;
  b.money = 2000;
  await b.useGold(corn.uid);
  assert.match(hints.at(-1), /还差 1000/);
  assert.deepEqual([b.goldActive, b.bullets.length, b.sun, corn.gold.cooldown], [true, 0, 500, 0]);
  b.money = 3000;
  await b.handleTileClick(2, 0);
  assert.deepEqual([b.money, b.sun, b.bullets.length], [0, 650, 4]);
  assert.ok(b.bullets.every(shot => shot.kind === 'cob' && shot.damage === 450));
  for (let i = 0; i < 40; i++) b.updateBullets(0.05);
  assert.ok(b.zombies[2].headDropped);
  assert.equal(b.zombies[2].hp, 20);
  for (let i = 0; i < 9; i++) b.updateZombies(0.05);
  assert.ok(b.zombies[2].dying);
  assert.ok(b.zombies[1].hypnotized && !b.zombies[1].dying);
});

test('gold pots charge for living copies and chain only eligible powers on top of other gold pots', async t => {
  const b = await cherryBattle(t);
  const [silver, next] = await Promise.all([b.placePlant(1136, 1, 0), b.placePlant(1136, 2, 0)]);
  const nut = await b.placePlant(1285, 1, 0);
  b.toggleGold();
  assert.equal(b.goldSnapshot().targets.length, 3);
  await b.useGold(silver.uid);
  assert.equal(b.tileGrid[1][0].mains[0], nut);
  assert.equal(b.tileGrid[1][0].base.plantId, 1137);
  b.toggleGold();
  assert.equal(b.goldSnapshot().targets.find(t => t.uid === next.uid).cost, 4000);
  await b.useGold(next.uid);
  assert.equal(b.money, 1000);
  b.money = 5000;
  await b.useGold(next.uid);
  const other = await b.placePlant(1285, 2, 0);
  const outside = await b.placePlant(1285, 3, 0);
  await b.placePlant(1137, 4, 0);
  const costly = await b.placePlant(1144, 4, 0);
  b.toggleGold();
  await b.useGold(nut.uid);
  assert.deepEqual([b.money, b.sun, nut.maxHp, other.maxHp, outside.maxHp, costly.gold.cooldown], [0, 850, 9000, 9000, 8000, 0]);
  assert.equal(b.moneyPlants.size, b.plants.length);
});

test('gold sunflowers share a single withdrawal, redirect overflow and keep their reserve when moved', async t => {
  const b = await cherryBattle(t);
  const old = await b.placePlant(1188, 1, 1);
  const middle = await b.placePlant(1188, 1, 2);
  const latest = await b.placePlant(1188, 1, 3);
  b.toggleGold();
  await b.useGold(old.uid);
  assert.equal(b.money, 3000);
  b.toggleGold();
  old.gold.stored = 10000;
  b.produceSun(old);
  assert.deepEqual([old.gold.stored, middle.gold.stored, latest.gold.stored], [10000, 0, 50]);
  b.gloveActive = true;
  await b.handleTileClick(1, 3);
  assert.equal(b.storedSun(), 10000);
  await b.handleTileClick(1, 4);
  const moved = b.tileGrid[1][4].mains[0];
  assert.equal(moved.gold.stored, 50);
  b.toggleGold();
  await b.useGold(moved.uid);
  assert.deepEqual([b.sun, b.money, b.storedSun()], [10600, 2000, 0]);
});

test('gold savings mushrooms pay out full thousands until the requested remainder is reached', async t => {
  const b = await cherryBattle(t);
  const { withdrawDeposit } = await vite.ssrLoadModule('/src/engine/Marigold.ts');
  assert.deepEqual([0, 500, 1250, 2000, 3750, 5000, 10000].map(withdrawDeposit), [0, 0, 1000, 2000, 2000, 3000, 6000]);
  const saver = await b.placePlant(1447, 1, 0);
  for (let i = 0; i < 3; i++) {
    b.toggleGold();
    await b.useGold(saver.uid);
  }
  assert.equal(saver.gold.stored, 3750);
  b.produceSun(saver);
  assert.deepEqual([b.money, b.sun, saver.gold.stored], [2900, 650, 1750]);
});

test('all twelve gold upgrades use a living result, record discovery and are free in the sandbox', async t => {
  const b = await cherryBattle(t);
  b.config.mode = 'sandbox';
  const { SILVER_UPGRADES, GOLD_POWERS, moneyTextures, moneyTexture } = await vite.ssrLoadModule('/src/engine/Marigold.ts');
  assert.equal(SILVER_UPGRADES.size, 12);
  for (const [id, rule] of SILVER_UPGRADES) {
    const before = await b.placePlant(id, 1, 2);
    b.toggleGold();
    assert.equal(b.goldSnapshot().targets.find(p => p.uid === before.uid).cost, 0);
    await b.useGold(before.uid);
    const after = [...b.moneyPlants].find(p => p.plantId === rule.result);
    assert.ok(before.dead && after && !after.dead, String(id));
    assert.ok(saveManager.current.discoveredFusions.includes(after.plantId));
    if (id === 1284) assert.equal(after.maxHp, 9000);
    if (id === 1251) assert.equal(after.gold.cooldown, 30);
    if (id === 1367) assert.equal(after.gold.pulses, 4);
    if (id === 1187) assert.equal(after.prodTimer, 10);
    for (const plant of [before, after]) {
      const frames = moneyTextures(plant.plantId);
      if (frames.length && plant.plantId !== 1503) assert.equal(frames[0], moneyTexture(plant.plantId, plant.beh.bulletKind));
      for (const path of frames) assert.ok((await readFile(new URL('../public/' + path, import.meta.url))).length);
    }
    b.destroyPlantInstance(after);
  }
  assert.ok([...SILVER_UPGRADES.values()].every(u => u.result === 1137 || GOLD_POWERS.has(u.result)));
  assert.deepEqual([b.fusions, b.money, b.sun, b.moneyPlants.size], [12, 3000, 500, 0]);
});

test('gold magnet collects only adjacent straight shots with a cap and rest period', async t => {
  const b = await cherryBattle(t);
  const magnet = await b.placePlant(1150, 2, 0);
  const pea = await b.placePlant(0, 3, 1);
  const shot = () => b.spawnBullet({ p: pea, sx: pea.x, sy: pea.y - 44, vx: 400, vy: 0, row: 3, lobbed: false });
  assert.equal(b.hasShooterTarget(pea), true);
  for (let i = 0; i < 21; i++) shot();
  assert.equal(b.money, 3500);
  b.updateBullets(0.4);
  assert.ok(b.bullets.every(s => s.row === 2 && s.vy === 0 && s.y === b.rowGroundY(2) - 44));
  magnet.age = 3;
  shot();
  assert.equal(b.bullets.at(-1).row, 3);
  assert.equal(b.hasShooterTarget(pea), false);
  magnet.age = 5;
  b.updateMoneyPlant(magnet, 0.1);
  shot();
  assert.equal(b.money, 3525);
});

test('fusion umbrellas repel on tile entry with group wear, cooldown and variant effects', async t => {
  const b = await cherryBattle(t);
  const butter = await b.placePlant(1115, 0, 2);
  const garlic = await b.placePlant(1127, 4, 2);
  const cactus = await b.placePlant(1186, 2, 2);
  const x = b.colCenterX(2);
  for (const [id, row, dx] of [[0, 0, 0], [0, 0, 1.2], [0, 0, 2], [0, 4, 0], [25, 2, 0], [0, 2, 0]]) {
    await b.spawnZombieAt(id, row, x + dx * b.cellW);
  }
  const [first, nearby, far, shifted, balloon, walking] = b.zombies;
  b.updatePlants(0.05);
  assert.equal(butter.hp, butter.maxHp - 150);
  for (const z of [first, nearby]) {
    assert.equal(z.butterTimer, 2);
    assert.equal(z.hp, z.maxHp - 40);
  }
  assert.equal(far.x, x + 2 * b.cellW);
  assert.equal(first.x, x + 1.5 * b.cellW);
  assert.equal(shifted.row, 3);
  assert.equal(garlic.hp, garlic.maxHp - 100);
  assert.equal(balloon.beh.flying, false);
  assert.ok(balloon.landing);
  assert.equal(walking.x, x);
  assert.equal(cactus.hp, cactus.maxHp - 100);
  first.x = x;
  b.updatePlants(0.5);
  assert.equal(first.x, x);
  b.updatePlants(0.5);
  assert.equal(first.x, x + 1.5 * b.cellW);
});

test('gold umbrella blocks incoming objects for money and repels heavy enemies half as far', async t => {
  const b = await cherryBattle(t);
  const umbrella = await b.placePlant(1144, 2, 3);
  const x = umbrella.x;
  umbrella.hp = 100;
  assert.equal(b.umbrellaBlock(1, 2), true);
  assert.equal(b.umbrellaBlock(2, 1), false);
  for (const id of [0, 35]) await b.spawnZombieAt(id, 2, x);
  b.toggleGold();
  await b.useGold(umbrella.uid);
  assert.deepEqual([b.money, b.sun, umbrella.hp, umbrella.gold.cooldown], [1100, 600, 1000, 7.5]);
  assert.equal(b.goldSnapshot().sunRefunded, 100);
  assert.equal(b.zombies[0].x, x + b.cellW * 1.5);
  assert.equal(b.zombies[1].x, x + b.cellW * 0.75);
});

test('gold garlic respects pool lanes, allies and empty rows', async t => {
  const b = await cherryBattle(t);
  b.config.scene = { ...b.config.scene, waterRows: [2, 3] };
  const garlic = await b.placePlant(1146, 1, 1);
  await b.spawnZombieAt(0, 0, 675);
  await b.spawnZombieAt(0, 1, 700, { hypnotized: true });
  b.toggleGold();
  await b.useGold(garlic.uid);
  assert.deepEqual([b.money, garlic.gold.cooldown, b.goldActive], [3000, 0, true]);
  await b.spawnZombieAt(0, 1, 750);
  await b.useGold(garlic.uid);
  assert.deepEqual(b.zombies.map(z => z.row), [0, 1, 0]);
  assert.equal(b.zombies[2].y, b.rowGroundY(0));
  assert.equal(b.money, 2000);
});

test('moving a gold ice mushroom preserves its cooldown without repeating the entry freeze', async t => {
  const b = await cherryBattle(t);
  await b.spawnZombieAt(4, 1, b.colCenterX(6));
  const z = b.zombies[0];
  const ice = await b.placePlant(1368, 1, 5);
  assert.ok(z.freezeTimer > 0);
  b.toggleGold();
  await b.useGold(ice.uid);
  const total = z.hp + z.a1Hp;
  for (let i = 0; i < 16; i++) b.updatePlants(0.05);
  assert.equal(ice.gold.pulses, 0);
  assert.equal(total - z.hp - z.a1Hp, 4 * 280);
  b.thaw(z);
  b.gloveActive = true;
  await b.handleTileClick(1, 5);
  await b.handleTileClick(1, 3);
  assert.equal(z.freezeTimer, 0);
  assert.ok(b.tileGrid[1][3].mains[0].gold.cooldown > 1);
});

test('the super umbrella can convert an already defeated enemy once without a second kill reward', async t => {
  const b = await cherryBattle(t);
  const umbrella = await b.placePlant(1148, 2, 2);
  await b.spawnZombieAt(0, 2, umbrella.x + 20);
  const z = b.zombies[0];
  b.damageZombie(z, 250);
  assert.ok(z.headDropped && !z.dying);
  b.toggleGold();
  await b.useGold(umbrella.uid);
  assert.ok(z.dying);
  assert.equal(b.money, 3000);
  assert.equal(b.goldSnapshot().sunRefunded, 150);
  const kills = b.kills;
  b.castGold(umbrella);
  assert.equal(b.money, 3000);
  assert.equal(b.kills, kills);
});

test('royal mushrooms charm five biters, preserve charges when moved and trigger nearby partners once', async t => {
  const b = await cherryBattle(t);
  const emperor = await b.placePlant(900, 2, 3);
  await b.placePlant(917, 2, 4);
  await b.placePlant(917, 0, 4);
  for (let i = 0; i < 4; i++) {
    await b.spawnZombieAt(0, 2, emperor.x);
    b.updateZombies(0.05);
    assert.equal(b.zombies.at(-1).hypnotized, true);
  }
  assert.equal(emperor.hp, emperor.maxHp);
  b.gloveActive = true;
  await b.handleTileClick(2, 3);
  await b.handleTileClick(3, 3);
  const moved = b.tileGrid[3][3].mains[0];
  assert.equal(moved.shotsFired, 4);
  await b.spawnZombieAt(0, 3, moved.x);
  b.updateZombies(0.05);
  await new Promise(setImmediate);
  assert.equal(moved.dead, true);
  assert.equal(b.zombies.length, 6);
  const ally = b.zombies.at(-1);
  assert.deepEqual([ally.row, ally.zombieId, ally.a2Hp, ally.hypnotized, ally.enraged], [2, 104, 0, true, true]);
  for (let i = 0; i < 16; i++) b.updateZombies(0.05);
  assert.equal(b.bullets.filter(shot => shot.fromHypnoZombie && shot.damage === 1000).length, 1);
});

test('water summons use the pool ally and respect frozen and paused time', async t => {
  const b = await cherryBattle(t);
  b.config.scene = { ...b.config.scene, waterRows: [2, 3] };
  await b.placePlant(12, 2, 2);
  const plant = await b.placePlant(900, 2, 2);
  for (let i = 0; i < 119; i++) b.updatePlants(0.25);
  plant.frozenTimer = 0.5;
  b.updatePlants(0.25);
  assert.equal(plant.specialTimer, 0.25);
  b.setPaused(true);
  b.tick(1);
  assert.equal(plant.specialTimer, 0.25);
  b.setPaused(false);
  b.updatePlants(0.25);
  await new Promise(setImmediate);
  assert.equal(plant.specialTimer, 30);
  assert.equal(b.zombies.length, 1);
  const [ally] = b.zombies;
  assert.deepEqual([ally.zombieId, ally.row, ally.hypnotized], [14, 2, true]);
});

test('ice and light spike volleys have independent elements and an upgraded fourth shot', async t => {
  const b = await cherryBattle(t);
  const drops = [];
  t.mock.method(b, 'spawnSun', async (x, y, ty, value) => drops.push(value));
  for (const [id, row] of [[987, 1], [988, 3]]) {
    const p = await b.placePlant(id, row, 0);
    for (let i = 0; i < 4; i++) b.spawnShotVolley(p, true);
  }
  assert.deepEqual(b.bullets.map(s => s.kind), ['frostspike','frostspike','frostspike','quickice',
    'lightspike','lightspike','lightspike','quicklight']);
  assert.deepEqual(b.bullets.map(s => s.pierceLeft), [3, 3, 3, Infinity, 3, 3, 3, Infinity]);
  const [ice, , , swift, light] = b.bullets;
  assert.ok(swift.vx > ice.vx);
  await b.spawnZombieAt(35, 1, 800);
  const z = b.zombies[0];
  b.applyBulletImpact(ice, z, []);
  assert.equal(z.freezePoints, 5);
  b.applyBulletImpact(swift, z, []);
  assert.equal(z.freezeTimer, 4);
  b.applyBulletImpact(swift, z, []);
  assert.deepEqual([z.freezeTimer, z.chillTimer, z.maxHp - z.hp], [0, 0, 40 + 480 + 1920]);
  b.sun = 16000;
  for (let i = 0; i < 3; i++) {
    await b.spawnZombieAt(0, 3, 600 + i * b.cellW);
    const target = b.zombies.at(-1);
    light.hitIds.add(target.uid);
    b.applyBulletImpact(light, target, []);
    assert.equal(target.chillTimer, 0);
    assert.equal(target.maxHp - target.hp, i < 2 ? 40 : 160);
  }
  assert.deepEqual(drops, [5, 5]);
  assert.equal(b.sun, 15995);
});

test('light reserve stacks expire independently, preserve fractional sun and cannot drain an overfull bank', async () => {
  const { LightReserve } = await vite.ssrLoadModule('/src/engine/AdvancedPlants.ts');
  const bank = new LightReserve();
  assert.equal(bank.collect(0, 11000, 5), 11000);
  assert.equal(bank.collect(0, 9980, 50), 9990);
  bank.track(929, 1);
  assert.equal(bank.collect(0, 14999, 5), 15004);
  bank.addHit(0);
  bank.addHit(1);
  assert.equal(bank.collect(1, 20000, 50), 20051);
  assert.equal(bank.collect(2, 20199, 50), 20200);
  assert.equal(bank.collect(3, 20099, 50), 20100);
  assert.equal(bank.collect(3.5, 100, 50), 151);
  assert.equal(bank.collect(4, 20000, 50), 20000);
  bank.track(929, -1);
  assert.equal(bank.collect(5, 17200, 25), 17200);
});

test('sun emperor converts a bite once, pays per tap and delays a single larger ball', async t => {
  const b = await cherryBattle(t);
  const drops = [];
  t.mock.method(b, 'spawnSun', async (x, y, ty, value) => drops.push(value));
  const p = await b.placePlant(905, 2, 1);
  await b.spawnZombieAt(0, 2, p.x);
  for (let i = 0; i < 8; i++) b.updateZombies(0.05);
  assert.deepEqual(drops, [15]);
  assert.equal(p.hp, p.maxHp - 50);
  b.sun = 1050;
  const roll = dt => b.nutRolls.update(dt, b.zombies, 80, 550, 1400);
  await b.handleTileClick(2, 1);
  assert.equal(p.hp, p.maxHp);
  roll(0.75);
  await b.handleTileClick(2, 1);
  await b.handleTileClick(2, 1);
  assert.equal(b.sun, 50);
  assert.equal(b.nutRolls.count, 1);
  const ball = b.nutRolls.balls[0];
  assert.equal(ball.power, 2);
  const start = ball.x;
  roll(0.99);
  assert.equal(ball.x, start);
  roll(0.05);
  assert.ok(ball.x > start);
  roll(4);
  assert.equal(b.nutRolls.count, 0);
  assert.equal(ball.sprite.destroyed, true);
});

test('giant nut contacts have identical damage at 60, 20 and accelerated frame intervals', async t => {
  const b = await cherryBattle(t);
  const hit = async (dt, frames) => {
    await b.placePlant(251, 2, 1);
    assert.equal(b.tileGrid[2][1].mains.length, 0);
    await b.spawnZombieAt(43, 2, b.colCenterX(5));
    const target = b.zombies.at(-1);
    const total = target.hp + target.a1Hp;
    for (let i = 0; i < frames; i++) b.nutRolls.update(dt, [target], 84, 560, 1400);
    assert.equal(b.nutRolls.count, 0);
    return total - target.hp - target.a1Hp;
  };
  const damages = [await hit(1 / 60, 270), await hit(0.05, 90), await hit(0.15, 30)];
  assert.ok(damages[0] >= 6000);
  assert.equal(new Set(damages).size, 1);
});

test('fire emperor pays with health, converts sun to overheal, and attacks hot targets twice as hard', async t => {
  const b = await cherryBattle(t);
  const nut = await b.placePlant(968, 3, 0);
  b.damagePlant(nut, 500);
  assert.deepEqual([b.sun, nut.hp], [485, 4050]);
  await b.placePlant(16, 3, 5);
  assert.equal(nut.hp, 7050);
  await b.handleTileClick(3, 0);
  assert.deepEqual([nut.hp, b.sun], [6550, 485]);
  const ball = b.nutRolls.balls[0];
  for (let i = 0; i < 2; i++) await b.spawnZombieAt(35, 3, ball.x + 15);
  const [cold, hot] = b.zombies;
  b.overheat(hot);
  b.nutRolls.update(1.02, b.zombies, 70, 560, 1400);
  assert.equal(cold.maxHp - cold.hp, 600);
  assert.equal(hot.maxHp - hot.hp, 1200);
  b.applyCold(hot, 2);
  assert.equal(hot.hot, 0);
  nut.age = 2.98;
  b.updatePlants(0.05);
  assert.equal(nut.hp, 5895);
  nut.hp = 500;
  await b.handleTileClick(3, 0);
  assert.equal(nut.hp, 500);
});

test('ultimate emperor adds diagonal rolls, gain charges and a single energy release', async t => {
  const b = await cherryBattle(t);
  const nut = await b.placePlant(963, 1, 0);
  await b.handleTileClick(1, 0);
  assert.deepEqual(b.nutRolls.balls.map(ball => ball.vy), [-310, 310, 0]);
  assert.equal(nut.shotsFired, 10);
  b.nutRolls.update(1.25, [], 80, 540, 1400);
  assert.ok(b.nutRolls.balls.every(ball => ball.y >= 80 && ball.y <= 540));
  b.powerEmperor(nut, 91);
  assert.deepEqual([nut.shotsFired, b.nutRolls.count, b.nutRolls.balls.at(-1).power], [1, 4, 6]);
  b.destroyPlantInstance(nut);
  assert.equal(b.sunEmperors.size, 0);
});

test('phoenix entry and defeat each fire six complete volleys with no callbacks on a dead rig', async t => {
  const b = await cherryBattle(t);
  await b.spawnZombieAt(43, 4, 890);
  await b.spawnZombieAt(0, 0, 790, { hypnotized: true });
  const [giant, ally] = b.zombies;
  const total = giant.hp + giant.a1Hp;
  const phoenix = await b.placePlant(999, 0, 1);
  assert.equal(b.bullets.length, b.rows);
  assert.ok(b.hasShooterTarget(phoenix));
  for (let i = 0; i < 7; i++) b.updatePhoenix(0.15);
  assert.equal(total - giant.hp - giant.a1Hp, 6 * 1800);
  assert.equal(ally.hp, ally.maxHp);
  assert.equal(b.bullets.length, 6 * b.rows);
  assert.ok(b.bullets.every(shot => shot.kind === 'blazepea' && shot.pierceLeft === 3));
  b.removePlantKilledByZombie(phoenix);
  b.updatePhoenix(1.01);
  assert.equal(b.bullets.length, 12 * b.rows);
  assert.equal(b.phoenixWaves.length, 0);
});
