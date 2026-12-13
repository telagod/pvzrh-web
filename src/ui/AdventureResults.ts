import { assets } from '../assets/AssetLoader';
import { DEFENSE_GOAL, RUSH_GOAL, goalsForWin, rushTarget } from '../engine/AdventureGoals';
import { TOOL_UNLOCK_RULES } from '../save/plantUnlocks';
import { saveManager } from '../save/SaveManager';
import type { BattleStats, BattleToolId, BoardConfig, HudSnapshot } from '../types/game';
import type { BattleHudDeps } from './BattleHud';
import { CAMPAIGN_TIPS, goldDeckTip } from './campaignTips';
import { escHtml, getGroundThumbUrl } from './levelsCatalog';
import './AdventureResults.css';

function star(active: boolean): string {
  return `<img class="adv-goal-star${active ? ' earned' : ''}" src="assets/ui/star_icon.webp" alt="${active ? '已达成' : '未达成'}" />`;
}

export function classicStars(bits: number): string {
  return `<span class="adv-stars">${star(Boolean(bits & DEFENSE_GOAL))}${star(Boolean(bits & RUSH_GOAL))}</span>`;
}

export function classicProgress(goals: Record<number, number>, count: number): string {
  const stars = Object.values(goals).reduce((sum, bits) =>
    sum + Number(Boolean(bits & DEFENSE_GOAL)) + Number(Boolean(bits & RUSH_GOAL)), 0);
  return `<span class="adv-progress" title="每关两颗星，保住小推车和提前迎战可分次完成">
    <img src="assets/ui/star_icon.webp" alt="已收集星星" />${stars} / ${2 * count}
  </span>`;
}

export function goalPreview(config: BoardConfig, snap?: HudSnapshot): string {
  if (!config.adventureIndex) return '';
  const bits = saveManager.current.classicGoals[config.adventureIndex] ?? 0;
  const defense = snap ? `已用 ${snap.mowersUsed} 辆小推车` : '保住全部小推车';
  const rush = snap ? `${snap.rushes} / ${rushTarget(config.maxWaves)}` : rushTarget(config.maxWaves);
  const rows = `<span>${star(Boolean(bits & DEFENSE_GOAL))}${defense}</span>
    <span>${star(Boolean(bits & RUSH_GOAL))}提前迎战 ${rush} 次</span>`;
  if (snap) return `<div class="adv-book-goals"><strong>通关挑战</strong>${rows}</div>`;
  return `<aside class="adv-preview" title="通关时达成目标即可点亮星星，可分多次完成">
    <strong>可选挑战</strong>${rows}</aside>`;
}

function prize(icon: string, label: string): string {
  return `<span class="ar-prize"><img src="${icon}" alt="" />${escHtml(label)}</span>`;
}

function plantPrize(id: number): string {
  const p = assets.getPlant(id);
  const url = assets.getPlantPortraitUrl(id);
  return p && url ? prize(url, p.name) : '';
}

/** Results are a view of the completed run. Restarting never awards the rewards again. */
export function showAdventureResults(host: HTMLElement, deps: BattleHudDeps, won: boolean,
  stats: BattleStats, plants: number[], tools: BattleToolId[], discoveries: number[], previous: number): void {
  const { config, onNextLevel, hasNextLevel, fromMainMenu } = deps;
  const stage = config.adventureIndex!;
  const stageName = `${Math.ceil(stage / 9)}-${(stage - 1) % 9 + 1}`;
  const next = won && hasNextLevel && onNextLevel;
  const end = won && stage === 45;
  const badge = won ? goalsForWin(stats, config.maxWaves) : 0;
  const goal = (bit: number, label: string, extra: string) => {
    const complete = !!(badge & bit);
    const status = complete ? previous & bit ? '已达成' : '新达成' : previous & bit ? '已收集' : '未达成';
    return `<div class="ar-goal${complete ? ' met' : ''}">
        ${star(!!((previous | badge) & bit))}
        <div><b>${label}</b><small>${extra}</small></div>
        <span>${status}</span>
      </div>`;
  };
  const unlocked = [...plants.map(plantPrize), ...tools.map(id => {
    const meta = TOOL_UNLOCK_RULES[id];
    return prize(meta.icon, meta.name);
  })].join('');
  const hints = (!won && stage >= 43 ? goldDeckTip(stage, deps.board.getSnapshot().cards) : undefined)?.[1]
    ?? CAMPAIGN_TIPS[stage - 1]?.[1] ?? '打开战斗手册，追踪一条本局配方。';
  const villain = assets.getZombiePortraitUrl(config.finaleZombieId ?? config.allowedZombies.at(-1) ?? 0);
  const exitButton = `<button id="em-levels">${fromMainMenu ? '返回主菜单' : '返回选关'}</button>`;
  const time = `${Math.floor(stats.elapsedSec / 60)} 分 ${stats.elapsedSec % 60} 秒`;
  const earned = unlocked ? `<div class="ar-awards"><b>新解锁</b>${unlocked}</div>` : '';
  const found = discoveries.length ? `<div class="ar-awards"><b>新发现 · ${discoveries.length}</b>
    ${discoveries.map(plantPrize).join('')}</div>` : '';
  host.innerHTML = `<div class="pvz-modal-backdrop">
    <section class="ar-result ${won ? 'won' : 'lost'}" role="dialog" aria-modal="true" aria-labelledby="ar-title">
      <header style="background-image:url('${getGroundThumbUrl(config.scene.id)}')">
        <img class="ar-hero" src="${won ? 'assets/ui/trophy.webp' : (villain ?? 'assets/portraits/zombies/z_0.webp')}" alt="" />
        <div><small>经典冒险　${stageName} · ${escHtml(config.scene.label)}</small>
          <h2 id="ar-title">${end ? '经典冒险通关！' : won ? '关卡胜利！' : '草坪失守'}</h2></div>
        ${won ? '<span class="ar-coins"><img src="assets/ui/modes/coin_gold.webp" alt="金币" />+120</span>' : ''}
      </header>
      <div class="ar-body">
        <div class="ar-stats">
          <div>波次<b>${stats.wavesCleared} / ${config.maxWaves}</b></div>
          <div>击败僵尸<b>${stats.kills}</b></div>
          <div>完成融合<b>${stats.fusions}</b></div>
          <div>用时<b>${time}</b></div>
        </div>
        <div class="ar-title"><strong>通关挑战</strong><small>两颗星可以分开收集</small></div>
        <div class="ar-goals">
          ${goal(DEFENSE_GOAL, '保住全部小推车', `剩余 ${Math.max(0, stats.mowerCount - stats.mowersUsed)} / ${stats.mowerCount} 辆`)}
          ${goal(RUSH_GOAL, '提前迎战', `本局 ${stats.rushes} / ${rushTarget(config.maxWaves)} 次`)}
        </div>
        ${won ? earned : `<p class="ar-tip"><b>再试一次</b>${hints}</p>`}
        ${found}
      </div>
      <footer>
        ${end ? '' : exitButton}
        <button id="em-retry">${won ? '再玩一次' : '重新挑战'}</button>
        ${end ? exitButton : next ? '<button id="em-next">下一关</button>' : ''}
      </footer>
    </section>
  </div>`;
  host.querySelector<HTMLButtonElement>('#em-retry')!.onclick = deps.onRestart;
  host.querySelector<HTMLButtonElement>('#em-levels')!.onclick = fromMainMenu ? deps.onExitToMenu : deps.onExitToLevels;
  if (next && !end) host.querySelector<HTMLButtonElement>('#em-next')!.onclick = next;
}
