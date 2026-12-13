/**
 * Repeatable smoke test of the opening economy in a real classic battle.
 * Uses a fixed, intentionally limited policy. Does not measure human win rates.
 * Usage: npm run balance -- 1,9,18,27,36,45 5 2
 */
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';

const [requested = 'all', repetitions = '3', difficulty = '2', strategy = 'fusion'] = process.argv.slice(2);
const strategies = { basic: '基础防空', fusion: '融合防空', cannon: '融合防空和加农炮', gold: '融合防空和金咖啡豆' };
const numbers = requested === 'all' ? Array.from({ length: 45 }, (_, i) => i + 1) : requested.split(',').map(Number);
if (!numbers.every(n => Number.isInteger(n) && n >= 1 && n <= 45) ||
    !Number.isSafeInteger(+repetitions) || +repetitions <= 0 || !/^[1-5]$/.test(difficulty) ||
    !Object.hasOwn(strategies, strategy)) {
  throw new Error('用法 npm run balance -- 关卡列表或all 每关局数 难度1至5 策略basic、fusion、cannon或gold');
}

// Standalone process with in-memory saves. Keep data loading and card validation intact.
const records = new Map();
Object.defineProperty(globalThis, 'localStorage', { value: {
  get length() { return records.size; },
  key: i => [...records.keys()][i] ?? null,
  getItem: k => records.get(k) ?? null,
  setItem: (k, v) => records.set(k, v),
  removeItem: k => records.delete(k),
}, configurable: true });
globalThis.navigator ??= { userAgent: 'node' };
globalThis.fetch = async path => new Response(await readFile(new URL('../public/' + path, import.meta.url)));
const vite = await createServer({
  configFile: false, appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null },
});
const { saveManager } = await vite.ssrLoadModule('/src/save/SaveManager.ts');
const { assets } = await vite.ssrLoadModule('/src/assets/AssetLoader.ts');
const { BoardEngine, BOARD_X } = await vite.ssrLoadModule('/src/engine/BoardEngine.ts');
const { getClassicAdventureLevels, buildRecommendedDeck, roofDecks } = await vite.ssrLoadModule('/src/ui/levelsCatalog.ts');
await assets.init();
for (const name of ['loadPlantRig', 'loadZombieRig', 'loadCommonRig']) assets[name] = async () => null;
// Grave ambushes are driven by the active grave sprites, even without a renderer.
const { Texture } = await import('pixi.js');
assets.getCachedTexture = url => url.includes('/grave_') ? Texture.WHITE : undefined;
const cleanProfile = structuredClone(saveManager.current);
const levels = getClassicAdventureLevels(+difficulty);

async function playMove(board, deck, plan) {
  const ready = new Set(board.getSnapshot().cards.filter(c => c.affordable).map(c => c.plantId));
  const tile = (r, c) => board.tileGrid[r][c];
  const water = r => board.config.scene.waterRows.includes(r);
  const use = async (id, r, c) => {
    if (!ready.has(id) || !board.previewTileAction(id, r, c)) return false;
    board.setSelectedCard(deck.indexOf(id));
    await board.handleTileClick(r, c);
    return true;
  };
  const plant = (id, r, c) => {
    if (!tile(r, c).base) {
      if (board.config.scene.roof) return use(27, r, c);
      if (water(r)) return use(12, r, c);
    }
    return use(id, r, c);
  };
  const lanes = board.tileGrid.map((_, r) => {
    const enemies = board.zombies.filter(z => z.row === r && board.isHostileTargetable(z));
    const fire = board.plants.filter(p => p.row === r && p.plantId !== 6 && p.beh.kind.startsWith('shooter')).length;
    const producer = board.plants.some(p => p.row === r && p.plantId !== 31 && p.beh.kind.includes('producer'));
    const closest = Math.min(...enemies.map(z => z.x), 1401);
    const power = enemies.reduce((sum, z) => sum + z.hp + z.a1Hp + z.a2Hp, 0);
    const priority = power / (fire + 0.2) + (1401 - closest) * 3 - fire * 250;
    return { r, fire, producer, closest, power, priority };
  }).sort((a, b) => b.priority - a.priority);
  const top = lanes[0];
  const coffee = strategy === 'gold' && deck.includes(31) && deck.includes(26);
  if (coffee) {
    const hostiles = board.zombies.filter(z => board.isHostileTargetable(z) && !z.beh.flying && z.x < 1100);
    const target = board.plants.find(p => (p.plantId === 1135 || p.plantId === 1134) &&
      !p.frozenTimer && !p.gold.cooldown);
    // Time the free first volley just like a repeat cast. Ignore enemies
    // already being targeted by a previous volley of gold cabbages.
    if (target && board.money >= 1000 && !board.bullets.some(b => b.goldShot) &&
        (hostiles.length >= 5 || hostiles.some(z => z.x < 550) || (board.money >= 3000 && hostiles.length >= 3))) {
      board.toggleGold();
      await board.useGold(target.uid);
      plan.powers++;
      return;
    }
  }
  if (strategy !== 'basic' && ready.has(30)) {
    const threat = board.zombies.find(z => z.zombieId === 31 && board.isHostileTargetable(z) &&
      !board.plants.some(p => p.plantId === 30 && p.col < 2 && Math.abs(p.row - z.row) <= 1));
    if (threat) {
      const rows = [1, 3, threat.row, 2].filter(r => Math.abs(r - threat.row) <= 1);
      const r = rows.find(r => !tile(r, 1).mains.length);
      if (r !== undefined && await plant(30, r, 1)) return;
    }
  }
  const buildCannon = strategy === 'cannon' && deck.includes(28) && (deck.includes(1120) || board.unlockedTools.fertilizer);
  if (buildCannon) {
    const cannon = board.plants.find(p => p.plantId === 1120);
    if (cannon && !cannon.armTimer) {
      const enemies = board.zombies.filter(z => board.isHostileTargetable(z) && z.x < 1080);
      let best = 0;
      let aim;
      for (let r = 0; r < board.rows; r++) {
        for (let c = 0; c < board.cols; c++) {
          let score = 0;
          for (const z of enemies) {
            const dx = (z.x - board.colCenterX(c)) / board.cellW;
            if (dx * dx + (r - z.row) ** 2 <= 2.25) score += Math.min(1800, z.hp + z.a1Hp);
          }
          if (score > best) { aim = [r, c]; best = score; }
        }
      }
      if (aim && (best >= 1800 || (best > 800 && enemies.some(z => z.x < 600)))) {
        await board.handleTileClick(cannon.row, cannon.col);
        if (board.aiming) {
          await board.handleTileClick(...aim);
          plan.shots++;
          return;
        }
      }
    }
    if (cannon) plan.row = undefined;
    else if (plan.row === undefined && lanes.every(l => l.producer && l.fire >= 1)) {
      plan.row = [...lanes].reverse().find(({ r }) => [2, 3].every(c => !tile(r, c).mains.length))?.r;
    }
    if (plan.row !== undefined) {
      const r = plan.row;
      if (board.cornPair(r, 2)) {
        if (board.fertilizerCharges) {
          board.toggleFertilizer();
          await board.handleTileClick(r, 2);
          return;
        }
        if (await use(1120, r, 2)) return;
      } else if (top.closest > 580 && board.sun >= 100) {
        const col = [2, 3].find(c => !tile(r, c).mains.length);
        if (col !== undefined && await plant(28, r, col)) return;
      }
    }
  }
  // A flat pea cannot pop a balloon. Use a cactus in a threatened lane
  // or spend a blover when multiple lanes need cover.
  if (ready.has(21) || ready.has(22) || ready.has(23)) {
    const flying = board.zombies.filter(z => z.beh.flying && board.isHostileTargetable(z));
    if (strategy !== 'basic' && flying.length && ready.has(23) &&
        board.plants.filter(p => p.plantId === 1085).length < 2) {
      const cactus = board.plants.find(p => p.plantId === 21);
      if (cactus && await use(23, cactus.row, cactus.col)) return;
    }
    const balloon = flying.filter(z => z.def.baseChain.includes('BalloonZombie'));
    if (ready.has(22) && (balloon.length >= 2 || balloon.some(z => z.x < 620))) {
      const space = lanes.find(l => !water(l.r) && !tile(l.r, 6).mains.length);
      if (space && await plant(22, space.r, 6)) return;
    }
    if (ready.has(21)) {
      for (const z of flying) {
        const r = z.row;
        if (board.plants.some(p => p.row === r && p.plantId === 21 && p.x < z.x)) continue;
        const col = [1, 2, 3, 4, 5].find(c => !tile(r, c).mains.length && board.colCenterX(c) < z.x &&
          (r !== plan.row || (c !== 2 && c !== 3)));
        if (col !== undefined && await plant(21, r, col)) return;
      }
    }
  }
  const farm = lanes.filter(l => !l.producer).sort((a, b) => Number(water(a.r)) - Number(water(b.r)))[0];
  const danger = lanes.find(l => l.power && l.closest < 580);
  if (danger && ready.has(2)) {
    const col = Math.min(8, Math.max(0, Math.floor((danger.closest - BOARD_X) / board.cellW)));
    if (await plant(2, danger.r, col)) return;
  }
  // Free mushrooms at the front and sun-producing hybrids at the back.
  if (ready.has(6) && !water(top.r) && top.power) {
    const col = [5, 4, 6].find(c => {
      const { mains, hasGrave } = tile(top.r, c);
      return mains.length < 2 && mains.every(p => p.plantId === 6) && !hasGrave;
    });
    if (col !== undefined && await use(6, top.r, col)) return;
  }
  if (ready.has(19)) {
    const aqua = lanes.find(l => water(l.r) && !tile(l.r, 0).mains.length);
    if (aqua && await use(19, aqua.r, 0)) return;
  }
  const sea = board.plants.find(p => p.plantId === 19 && p.col === 0);
  if (sea && await use(1, sea.row, 0)) return;
  const sprout = board.plants.find(p => p.beh.sproutResult && board.readySprout(tile(p.row, p.col)));
  if (sprout) return board.handleTileClick(sprout.row, sprout.col);

  const shoot = async ({ r, fire }) => {
    if (!fire && tile(r, 0).mains[0]?.plantId === 1 && await use(0, r, 0)) return true;
    const col = [1, 2, 3, 4].find(c => !tile(r, c).mains.length && (r !== plan.row || (c !== 2 && c !== 3)));
    const id = [0, 26, 9, 7].find(i => ready.has(i));
    return col !== undefined && id !== undefined && plant(id, r, col);
  };
  const open = lanes.find(l => l.power && !l.fire);
  if (coffee && !board.plants.some(p => p.plantId === 1134 || p.plantId === 1135)) {
    const cabbage = board.plants.find(p => p.plantId === 26);
    if (cabbage && await use(31, cabbage.row, cabbage.col)) return;
    const r = (open ?? top).r;
    if (!cabbage && ready.has(26) && !tile(r, 2).mains.length && await plant(26, r, 2)) return;
  }
  if (open && open.closest < 945 && await shoot(open)) return;
  if (farm && ready.has(1) && await plant(1, farm.r, 0)) return;
  if (open && await shoot(open)) return;
  if (top.closest < 780 && top.power && top.fire < 4 && await shoot(top)) return;
  if (top.closest < 940 && !tile(top.r, 5).mains.length && await plant(3, top.r, 5)) return;
  if (coffee && ready.has(31) && !farm && top.closest > 690 && board.sun >= 50 &&
      board.plants.filter(p => p.plantId === 31).length < 4) {
    const safe = [...lanes].reverse().find(l => !tile(l.r, 3).mains.length);
    if (safe && await plant(31, safe.r, 3)) return;
  }
  if (top.closest < 740 && top.power >= 800 && ready.has(10)) {
    const spare = lanes.find(l => !water(l.r) && !tile(l.r, 7).mains.length && !tile(l.r, 7).hasGrave);
    if (spare && await plant(10, spare.r, 7)) return;
  }
  const thin = lanes.find(l => l.fire < 3);
  if (thin && await shoot(thin)) return;
  const pea = lanes.find(l => tile(l.r, 1).mains.some(p => p.plantId === 0));
  if (pea && (board.sun > 200 || pea.power > 1000) && await use(0, pea.r, 1)) return;
  if (top.power && top.fire < 5) await shoot(top);
}

async function run(number, seed) {
  let state = seed;
  Math.random = () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
  saveManager.update({ ...structuredClone(cleanProfile), advLevel: number });
  const config = levels[number - 1];
  const deck = (strategy === 'gold' ? roofDecks(config)?.gold : undefined) ?? buildRecommendedDeck(config);
  const board = new BoardEngine({}, config, { onHudUpdate() {}, onGameEnd() {} });
  try {
    board.app = { destroy() {} };
    await board.buildMowers();
    if (board.shouldSpawnGraves()) board.buildGraves();
    await board.spawnPrePlants();
    board.phase = 'playing';
    board.waveTimer = config.firstWaveDelay;
    board.setDeck(deck);
    board.autoCollect = true;
    let peak = 0;
    const plan = { shots: 0, powers: 0, row: undefined };
    // Simulate at 20 Hz and allow one decision every half second.
    for (let tick = 0; tick < 15000 && board.phase === 'playing'; tick++) {
      board.tick(0.05);
      await Promise.resolve();
      peak = Math.max(peak, board.zombies.length);
      if (tick % 10 === 0 && board.phase === 'playing') await playMove(board, deck, plan);
    }
    if (board.phase === 'playing') throw new Error(`第 ${number} 关种子 ${seed} 在 750 秒后仍未结束`);
    return { won: board.phase === 'won', seconds: board.elapsedSec, mowers: board.mowers.filter(m => m.triggered).length,
      fusions: board.fusions, sun: board.sun, shots: plan.shots, powers: plan.powers, peak };
  } finally {
    board.destroy();
  }
}

const originalRandom = Math.random;
try {
  let passed = 0;
  console.log('关卡  通关/总局   平均秒数  平均用车  平均融合  平均剩余阳光  平均开炮  金咖啡豆  峰值僵尸');
  for (const number of numbers) {
    const games = [];
    for (let i = 0; i < +repetitions; i++) games.push(await run(number, 739 + i));
    const wins = games.filter(g => g.won).length;
    const mean = key => (games.reduce((sum, g) => sum + g[key], 0) / games.length).toFixed(1);
    passed += wins;
    console.log([number, `${wins}/${repetitions}`, ...['seconds', 'mowers', 'fusions', 'sun', 'shots', 'powers'].map(mean),
      Math.max(...games.map(g => g.peak))].join('\t'));
  }
  console.log(`难度 ${difficulty}，${strategies[strategy]}，固定策略通关 ${passed}/${numbers.length * +repetitions} 局`);
} finally {
  Math.random = originalRandom;
  await vite.close();
}
