import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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

async function loadAssets(t) {
  const { assets } = await vite.ssrLoadModule('/src/assets/AssetLoader.ts');
  t.mock.method(globalThis, 'fetch', async (path) => {
    const file = new URL('../public/' + path, import.meta.url);
    return new Response(await readFile(file));
  });
  await assets.init();
  return assets;
}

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
  const { getClassicAdventureLevels } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
  const { board } = await createPlayableBoard(t, { ...getClassicAdventureLevels(2)[2], initialSun: 500 }, [0]);
  board.setSelectedCard(0);
  await board.handleTileClick(2, 4);
  await board.spawnZombieAt(3, 2, board.colCenterX(4) + 20);
  const pole = board.zombies[0];
  board.updateZombies(0.05);
  assert.equal(pole.hasVaulted, true);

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
