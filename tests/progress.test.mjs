import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, beforeEach, test } from 'node:test';
import { createServer } from 'vite';

const key = 'pvz_web_save_v1';
const records = new Map();
Object.defineProperty(globalThis, 'localStorage', { value: {
  getItem: (name) => records.get(name) ?? null,
  setItem: (name, value) => records.set(name, value),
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
