import { assets } from '../assets/AssetLoader';
import { audio } from '../audio/AudioManager';
import { buildFusionPlans, type FusionPlan } from '../engine/FusionPlans';
import { TOOL_UNLOCK_RULES, usesPresetCardsOnly } from '../save/plantUnlocks';
import type { BattleToolId, BoardConfig, HudSnapshot } from '../types/game';
import { mountFusionGuide } from './FusionGuide';
import { goalPreview } from './AdventureResults';
import { escHtml } from './levelsCatalog';
import './BattleBook.css';

function controls(config: BoardConfig, snap: HudSnapshot, hasPlans: boolean): string {
  const entry = (icon: string, title: string, key: string, text: string, lock = '') => `
    <div class="bb-entry">
      ${icon ? `<img src="${icon}" alt="" />` : '<span class="bb-pause" aria-hidden="true"></span>'}
      <div><strong>${title}</strong>${key ? `<kbd>${key}</kbd>` : ''}${lock ? `<small>${escHtml(lock)}</small>` : ''}
        <p>${text}</p>
      </div>
    </div>`;
  const tool = (id: BattleToolId, key: string, desc: string) => {
    const meta = TOOL_UNLOCK_RULES[id];
    const lock = snap.unlockedTools[id] ? '' : snap.izMode ? '本关不可用' : meta.hint;
    return entry(meta.icon, meta.name, key, desc, lock);
  };
  const plant = (id: number) => assets.getPlantPortraitUrl(id)!;
  const basics = [
    entry(plant(0), '快速选卡', '1–9　0　-　=', snap.izMode
      ? '按顺序选卡。在红线右侧投放僵尸，吃掉每一行的大脑。'
      : '对应卡槽从左到右的 12 张卡。右键或点「取消」放回卡片。'),
    entry('', '暂停 / 继续', '空格　Esc', '暂停时可调整设置。按 T 开启时停，战斗速度降至当前的五分之一。'),
  ];
  if (!snap.izMode) {
    if (snap.gold) basics.push(entry(plant(31), '金咖啡豆', 'G', '点左上角金咖啡豆，再点标价升级银植物或释放金植物的技能。本局有 3000 初始金钱，每花 500 返 25 阳光。'));
    else basics.push(entry(plant(1000), '同格融合', '', '先种第一株，选第二张卡后点金框。看到绿色箭头，空手点击即可免费升级。'));
    if (config.scene.roof) basics.push(entry(plant(27), '融合花盆', 'R', '默认种在盆上。选卡后按 R 或点「融合花盆」，就能单独升级花盆。'));
    else if (config.scene.fog) basics.push(entry(plant(1085), '防空与驱雾', '', '仙人掌优先对空。叠上杨桃后可全场追踪空中目标。三叶草吹散雾气 30 秒。'));
    else if (config.scene.pool) basics.push(entry(plant(12), '水面种植', '', '水生植物可以直接种在水面。陆地植物要先铺睡莲，让潜水僵尸靠近前排时浮出水面。'));
    else if (hasPlans) basics.push(entry(plant(1032), '追踪配方', '', '点「本局配方」选择目标并追踪。回到草坪后点左下角的卡片，就能选取下一步的材料。'));
    else basics.push(entry(plant(3), '保护后排', '', '把坚果种在射手前面。坚果破损时，留意防线是否需要补强。'));
    if (config.adventureIndex) basics.push(entry('assets/bullets/sun.webp', '提前迎战', 'N', '本波出怪结束后，可提前叫来下一波。倒计时越长，奖励越高，最多 25 阳光。'));
    else basics.push(entry(plant(244), '巨型植物', '', '先按图鉴摆好左右相邻的三株，对中间一株使用融合洋芋。获得的卡只免费使用一次。'));
  }
  return `<div class="bb-controls">
    <section><h3>草坪操作</h3>${basics.join('')}</section>
    <section><h3>战斗工具</h3>
      ${tool('shovel', 'Q', '铲掉最上层植物。底下的花盆或睡莲会保留。')}
      ${tool('glove', 'E　V', '按 E 拿起或放下手套，按 V 在植物和僵尸间切换。首领不能移动。')}
      ${tool('fertilizer', 'F', usesPresetCardsOnly(config) ? '回血、解冻并结束蓄力。每 70 秒补 1 袋，最多 5 袋。'
        : '回血、解冻或升级坚果、地刺、空睡莲和大喷菇。每 70 秒补 1 袋，最多 5 袋。')}
      ${tool('hammer', 'H', '对小范围敌人造成重击，对首领造成 5000 伤害。冷却 60 秒。')}
      ${tool('wheelbarrow', 'B', `暂存一株植物并保留血量。放回后冷却 ${config.wheelbarrowCooldown ?? 30} 秒。不能收纳机械坚果。`)}
    </section>
    <footer>${goalPreview(config, snap) || '点击「图鉴」可以查看植物的详细配方、攻击方式和僵尸弱点。'}</footer>
  </div>`;
}

/** Pause-safe guide. It selects a route, never spends a card or touches the saved deck. */
export function mountBattleBook(host: HTMLElement, config: BoardConfig, snap: HudSnapshot,
  tracked: FusionPlan | undefined, track: (plan?: FusionPlan) => void, resume: () => void): void {
  const slots = snap.izMode || snap.conveyorMode || snap.maliangMode ? [] : snap.cards.filter(c => !c.singleUse);
  const plans = slots.length ? buildFusionPlans(slots, config, snap.unlockedTools.fertilizer) : [];
  host.innerHTML = `<div class="pvz-modal-backdrop">
    <section class="battle-book" role="dialog" aria-modal="true" aria-label="战斗手册">
      <header>
        <img src="assets/ui/peifang.webp" alt="" /><strong>战斗手册</strong>
        <button id="bb-basics" aria-pressed="true">操作与工具</button>
        ${plans.length ? `<button id="bb-recipes" aria-pressed="false">本局配方 · ${plans.length}</button>` : ''}
        <button id="thm-resume">返回游戏</button>
      </header>
      ${controls(config, snap, plans.length > 0)}
      <div class="bb-recipes" hidden></div>
    </section>
  </div>`;
  const basics = host.querySelector('div.bb-controls') as HTMLElement;
  const recipes = host.querySelector('div.bb-recipes') as HTMLElement;
  const tab = host.querySelector<HTMLButtonElement>('#bb-recipes');
  const controlsTab = host.querySelector<HTMLButtonElement>('#bb-basics')!;
  const select = (open: boolean) => {
    basics.hidden = open;
    recipes.hidden = !open;
    tab?.setAttribute('aria-pressed', String(open));
    controlsTab.setAttribute('aria-pressed', String(!open));
    audio.playSfx('Tap', 0.55, 45);
  };
  controlsTab.onclick = () => select(false);
  host.querySelector<HTMLButtonElement>('#thm-resume')!.onclick = resume;
  if (!tab) return;
  tab.onclick = () => {
    select(true);
    if (recipes.childElementCount) return;
    recipes.innerHTML = `<div class="bb-index">
      <h3>选择目标，点右侧「追踪」带回草坪</h3>
      <div class="bb-grid${plans.length <= 6 ? ' compact' : ''}">${plans.map(plan => {
        const p = assets.getPlant(plan.result)!;
        return `<button data-recipe="${plan.result}" title="${escHtml(p.name)}">
          <img src="${assets.getPlantPortraitUrl(plan.result)}" alt="" />
          <strong>${escHtml(p.name)}</strong>
          <small><img src="assets/bullets/sun.webp" alt="阳光" />${plan.cost}${plan.fertilizerStep !== undefined ? ' + 1 袋' : ''}</small>
        </button>`;
      }).join('')}</div></div>
      <div class="fusion-guide"></div>`;
    const grid = recipes.querySelector<HTMLElement>('.bb-grid')!;
    const buttons = new Map([...grid.querySelectorAll('button')].map(btn => [Number(btn.dataset.recipe), btn]));
    const highlight = (id: number) => {
      const active = buttons.get(id);
      if (!active) return;
      grid.querySelector('.active')?.classList.remove('active');
      active.classList.add('active');
      if (active.offsetTop < grid.scrollTop) grid.scrollTop = active.offsetTop;
      else if (active.offsetTop + active.offsetHeight > grid.scrollTop + grid.clientHeight) {
        grid.scrollTop = active.offsetTop + active.offsetHeight - grid.clientHeight;
      }
    };
    const initial = plans.find(p => p.result === tracked?.result) ?? plans[0];
    const show = mountFusionGuide(recipes.querySelector('.fusion-guide')!, config, slots, initial.result, highlight,
      tracked, plan => {
        grid.querySelector('.tracked')?.classList.remove('tracked');
        if (plan) buttons.get(plan.result)?.classList.add('tracked');
        track(plan);
      }, plans);
    highlight(initial.result);
    grid.onclick = event => {
      const btn = (event.target as Element).closest('button');
      if (!btn) return;
      show?.(Number(btn.dataset.recipe));
      audio.playSfx('Tap', 0.55, 45);
    };
  };
}
