/**
 * Bake complete idle poses for cropped seed packets from the bundled game rigs.
 * Run from the Vite main menu. Returns { [plantId]: 'data:image/webp;base64,…' }
 * for export to public/assets/portraits/full/p_<plantId>.webp. Never runs in battle.
 */
import { Application } from 'pixi.js';
import { assets, FULL_PORTRAIT_IDS } from '../src/assets/AssetLoader.ts';
import { UnityAnimator } from '../src/render/UnityAnimator.ts';
import { UnityRigInstance } from '../src/render/UnityRigInstance.ts';

export async function renderPlantPortraits(ids = FULL_PORTRAIT_IDS) {
  if (!document.querySelector('#mm-btn-adv')) throw new Error('请在主菜单运行');
  await assets.init();
  const size = 192;
  const app = new Application();
  await app.init({
    width: size, height: size, resolution: 1, autoStart: false,
    backgroundAlpha: 0, antialias: true, preference: 'webgl', preserveDrawingBuffer: true,
  });
  const result = {};
  const retain = assets.retainedRigKeys();
  try {
    for (const id of ids) {
      const data = await assets.loadPlantRig(id);
      if (!data) throw new Error(`缺少植物模型 #${id}`);
      const rig = new UnityRigInstance(data);
      const anim = new UnityAnimator(rig, data.data.clips.idle ? 'idle' : Object.keys(data.data.clips)[0]);
      for (const head of ['head1', 'head2', 'head3']) {
        if (anim.clips[head]?.additive) anim.addAdditiveLoop(head, 0);
      }
      anim.evaluateAndApply();
      rig.setShadowVisible(false);
      const bounds = rig.computeLocalBounds();
      const scale = (size - 8) / Math.max(bounds.width, bounds.height);
      rig.container.scale.set(scale);
      rig.container.position.set(
        (size - scale * (bounds.minX + bounds.maxX)) / 2,
        (size - scale * (bounds.minY + bounds.maxY)) / 2,
      );
      app.stage.addChild(rig.container);
      app.render();
      result[id] = app.canvas.toDataURL('image/webp', 0.93);
      rig.destroy();
      assets.trimRigCache(retain);
    }
  } finally {
    app.destroy(true, { children: true });
  }
  return result;
}
