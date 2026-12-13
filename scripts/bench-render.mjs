/**
 * Browser-only rendering check. From the main menu on the Vite dev server,
 * run await (await import('/scripts/bench-render.mjs')).run() in the console.
 * Keep combat and AI stopped so each batch draws the exact same formation.
 */
import { BoardEngine } from '../src/engine/BoardEngine.ts';
import { assets } from '../src/assets/AssetLoader.ts';
import { buildSandboxBoardConfig } from '../src/ui/levelsCatalog.ts';

const plants = [1000, 0, 1030, 14, 1032, 1, 3];
const zombies = [0, 2, 4, 5];

async function sample(b, units, effects) {
  const intervals = [];
  const durations = [];
  const warmup = 30;
  const frames = 135;
  let previous;
  for (let i = 0; i < warmup + frames; i++) {
    const now = await new Promise(requestAnimationFrame);
    if (document.hidden) throw new Error('测试时请保持浏览器标签页在前台');
    const started = performance.now();
    for (const unit of units) unit.animator.update(1 / 60);
    if (effects) {
      if (i % 8 === 0) b.particleSys.emitExplosion(800, (i % 5) * 85 + 130, 90, 'cherry');
      b.particleSys.emitSplat(700, (i % 5) * 90 + 140, 0xffffff, 6);
    }
    b.particleSys.update(1 / 60);
    b.app.render();
    if (i >= warmup) {
      durations.push(performance.now() - started);
      intervals.push(now - previous);
    }
    previous = now;
  }
  const fps = frames * 1000 / intervals.reduce((a, b) => a + b);
  const percentile = (times, q) => +times[Math.floor(times.length * q)].toFixed(2);
  intervals.sort((a, b) => a - b);
  durations.sort((a, b) => a - b);
  return {
    effects, frames, resolution: b.app.renderer.resolution, fps: +fps.toFixed(1),
    frameP50ms: percentile(intervals, 0.5), frameP90ms: percentile(intervals, 0.9),
    cpuP50ms: percentile(durations, 0.5), cpuP90ms: percentile(durations, 0.9),
  };
}

export async function run() {
  if (!document.querySelector('#mm-btn-adv') || document.querySelector('#render-benchmark')) {
    throw new Error('请从主菜单运行测试，一次只能运行一组');
  }
  const host = document.createElement('div');
  host.id = 'render-benchmark';
  host.style.cssText = 'position:fixed;inset:0;z-index:10000;width:1066px;height:600px;background:#172212';
  document.body.append(host);
  let b;
  try {
    b = new BoardEngine(host, buildSandboxBoardConfig(0), { onHudUpdate() {}, onGameEnd() {}, onFusionToast() {} });
    await b.init(plants, true);
    b.app.ticker.stop();
    await Promise.all(plants.map(id => assets.loadPlantRig(id)));
    for (let row = 0; row < 5; row++) {
      for (const [col, id] of plants.entries()) await b.placePlant(id, row, col);
      for (let j = 0; j < 8; j++) await b.spawnZombieAt(zombies[j % zombies.length], row, 915 + j * 32);
    }
    const units = [...b.plants, ...b.zombies];
    if (units.length !== 75 || !units.every(unit => unit.animator)) throw new Error('测试阵容或动画资源不完整');
    const metrics = [await sample(b, units, false), await sample(b, units, true)];
    console.table(metrics);
    return metrics;
  } finally {
    b?.destroy();
    host.remove();
  }
}
