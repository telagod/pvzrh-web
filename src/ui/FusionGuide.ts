import { assets } from '../assets/AssetLoader';
import { audio } from '../audio/AudioManager';
import { getPlantBehavior } from '../engine/BehaviorRegistry';
import { buildFusionPlans, type FusionPlan } from '../engine/FusionPlans';
import { SILVER_UPGRADES } from '../engine/Marigold';
import { saveManager } from '../save/SaveManager';
import type { BoardConfig, DeckSlot } from '../types/game';
import { escHtml, formatUnityRichText, getGroundThumbUrl } from './levelsCatalog';

const notes: Record<number, string> = {
  900: '每 30 秒召唤友军，水上召唤机械海豚。魅惑 5 次后消失，让附近魅后菇额外召唤一次。',
  905: '每次受击只扣 50 血，掉落 15 阳光。点它花 500 阳光回满血并发射巨型坚果。1 秒内再点可加力。',
  908: '小冰锥可命中 3 个目标，每次增加 5 点冻结值。对已经冻结或免疫寒冷的敌人造成 4 倍伤害。',
  917: '每 30 秒召唤失去报纸的樱桃读报僵尸，水上改为机械海豚。能魅惑 5 个啃咬者。',
  918: '这株灰烬无法攻击。再叠一张火爆辣椒，浴火三线射手就能重生，点燃全场。',
  919: '登场或死亡时点燃全场。每枚浴火豌豆可以命中 3 个敌人，让它们进入红温状态。',
  929: '每枚光锥前两次命中各掉 5 阳光。阳光上限提高到 2 万，超过 1.5 万时后续命中可花 5 阳光增伤。',
  962: '飞在其他植物上方，发射穿透并施加红温的浴火豌豆。死亡时点燃本行和相邻行。',
  963: '点它花 500 阳光回满血，发射一大两小的坚果。大球能蓄力，小球沿斜线弹跳。收集阳光也能充能。',
  968: '每次受击花 15 阳光回 50 血，火爆辣椒再回 3000。点它消耗 500 血发射巨型坚果，对红温目标伤害翻倍。',
  969: '每次受击花 15 阳光回 50 血。点它消耗 500 血发射能击退的巨型坚果，能量满 100 时自动追加一颗。',
  987: '每第 4 发穿透整行。寒冷目标受 12 倍伤害并冻结 4 秒，已冻结则碎冰，造成 48 倍伤害。',
  988: '光锥前两次命中各掉 5 阳光。每第四发穿透整行，每命中一次，3 秒内阳光收益增加 1%，上限增加 100。',
  999: '每轮向全场每行发射一颗穿透弹。出场和死亡时，连续 6 次点燃全场并追加齐射。',
  1000: '每 25 秒产 25 阳光。每第 3 发命中再掉落 5 阳光。',
  1001: '融合时引爆樱桃，之后持续发射有溅射伤害的樱桃弹。',
  1002: '一次性范围爆炸，每炸到一只僵尸掉落 25 阳光。',
  1003: '融合时爆炸，受到樱桃爆炸能回血，被吃掉后再次引爆。',
  1004: '坚果子弹沿整行滚动，可以连续击中多个目标。',
  1005: '爆炸半径 1 格，溅射伤害不衰减。完成融合后，樱桃炸弹的冷却缩短 85%。',
  1006: '每 15 秒产 25 阳光。两次破损各掉落 25，死亡掉落 50。',
  1007: '出土前就能射击。敌人越近，射速越快。',
  1009: '等待出土时也会产阳光。被吃或引爆时再掉落 50 阳光。',
  1010: '两次破损各触发 500 伤害的爆炸，死亡时引爆地雷。',
  1023: '烟雾穿透前方 4.5 格，可能魅惑半血以下的僵尸。被咬时魅惑对方，变回大喷菇。',
  1024: '每发孢子随机一种颜色。集齐七色即可魅惑，每多一种颜色，魅惑大喷菇成功率增加 5%。',
  1026: '爆炸覆盖周围 1 格，有机会魅惑剩余血量低于 60% 的僵尸。',
  1030: '同格再种一次豌豆。长出芽后，空手点击即可升级。',
  1033: '每 20 秒产 50 阳光。一张向日葵卡冷却后可以再用。',
  1031: '一张向日葵能把同格的小喷菇一起变成阳光菇。120 秒后产量从 15 升到 25。',
  1034: '每发减速并累积 10 点冻结值。满 100 点冻结 2 秒，命中冻结目标造成 4 倍伤害。',
  1035: '冰锥最多穿过 3 个目标，每次命中累积 5 点冻结值。对冻结目标造成 4 倍伤害。',
  1043: '空手点击，向本行前方喷射毁灭烟雾。不能击中空中目标。',
  1060: '每秒攻击 2 次。能多次扎破车胎，每次消耗 50 韧性。',
  1067: '全场追踪，优先攻击空中目标。可用肥料升级空睡莲。',
  1070: '环形喷射 4 次，穿透铁门。用肥料也能把大喷菇升级为忧郁菇。',
  1077: '每 15 秒产阳光。生长 20 秒后产量提升至 25，满 60 秒后提升至 50。',
  1079: '优先对空，攻击空中目标时每轮连发两次。光刺可以穿过前两个目标。',
  1082: '悬在空中，只攻击本行的飞行目标。融合时会吹走气球，驱雾 30 秒。',
  1085: '只攻击空中目标。每轮发射五枚追踪星星，一株就能支援所有行。',
  1103: '磁力尖刺优先对空，对金属防具伤害翻倍。命中普通飞艇十次就能让它坠落。',
  1427: '攻击空中目标时可穿透两次，并造成 4 倍伤害。每次命中累积 10 点冻结值。',
  1112: '花盆本身不攻击。再种一株卷心菜投手，攻击间隔缩短三分之一。可直接利用开局的空盆。',
  1120: '点击炮身，再选落点，攻击周围 1.5 格。初次装填已完成，也可以用肥料升级两株玉米投手。',
  1122: '点击炮身再选落点。半径 1.5 格内的主位植物会尝试与火爆辣椒融合。',
  1123: '点击炮身再选落点。范围内冻结 5 秒，主位植物会尝试与寒冰菇融合。',
  1140: '每 20 秒产两次钱。点左上角的金咖啡豆，花金钱升级银植物或释放金植物的技能。',
  1446: '每 25 秒产 100 金钱，长大后产 300。先叠三株小喷菇，再加一张金盏花，可以一起升级。',
  1447: '每 50 秒产 900 金钱。点金咖啡豆可花 1000 存入 1250，每轮生产时按千提取。',
  1267: '击杀敌人后，在原地召唤一只友方豌豆射手僵尸。它会向右前进，每 1.5 秒射击一次。',
  1286: '直击和溅射都有 25% 概率魅惑半血以下的敌人。被咬时魅惑对方，变回西瓜投手。',
  1246: '安全时每轮产光间隔减半，最低 10 秒。蹲伏时生产会恢复为 25 秒。',
  1396: '原地留下大喷菇，向前扩散。先叠 3 株小喷菇，前方最多长出 6 株。',
  1090: '向前射 1 发，向后射 2 发。后方豌豆碰到左边界会反弹。',
  1032: '每轮连射 4 发，适合在前排有坚果保护时集中火力。',
};

function portrait(id: number): string {
  const plant = assets.getPlant(id)!;
  return `<img src="${assets.getPlantPortraitUrl(plant.id)}" alt="${escHtml(plant.name)}" />`;
}

function describe(plan: FusionPlan): string {
  const plant = assets.getPlant(plan.result)!;
  const b = getPlantBehavior(plant.id);
  const lines = [];
  if (b.kind === 'manual') {
    lines.push(`${b.damage}${b.shotCount > 1 ? ' × ' + b.shotCount : ''} 伤害 · ${b.attackInterval} 秒装填`);
  } else if (b.kind === 'shooter' || b.kind === 'shooter_producer' || b.kind === 'spike') {
    const shots = b.shotCount * (b.lanes === 'three' ? 3 : b.lanes === 'five' ? 5 : 1);
    const count = plant.id === 999 ? ' × 每行' : shots > 1 ? ' × ' + shots : '';
    lines.push(`${b.damage}${count} 伤害 / ${b.attackInterval} 秒`);
  }
  if (b.kind.startsWith('instant_')) lines.push(`${b.explodeDamage} 伤害`);
  else lines.push(`${b.maxHp} 韧性`);
  return lines.join('　');
}

/** A page in the seed chooser shows a reproducible route with the current deck. */
export function mountFusionGuide(host: HTMLElement, config: BoardConfig, slots: DeckSlot[], selected: number | undefined,
  onChange: (id: number) => void, tracked: FusionPlan | undefined, onTrack: (plan?: FusionPlan) => void,
  plans = buildFusionPlans(slots, config, saveManager.getUnlockedTools(config).fertilizer)): ((result: number) => void) | undefined {
  // A deck edit can change the route to a result, or make it unavailable.
  if (tracked) {
    tracked = plans.find(plan => plan.result === tracked?.result);
    onTrack(tracked);
  }
  if (!plans.length) {
    host.innerHTML = `<div class="fg-empty"><img src="assets/ui/peifang.webp" alt="" />
      <strong>融合手册</strong>选入可搭配的卡片，在这里查看同格种植顺序。</div>`;
    return;
  }
  let index = Math.max(0, plans.findIndex(p => p.result === selected));
  const known = new Set(saveManager.current.discoveredFusions);
  host.innerHTML = `
    <div class="fg-header"><img src="assets/ui/peifang.webp" alt="" />融合手册
      <small>本组 ${plans.length} 种</small>
    </div>
    <div class="fg-page" aria-live="polite"></div>
    <div class="fg-tabs">
      <button data-turn="-1" aria-label="上个配方">‹</button>
      <div class="fg-strip">${plans.map((p, i) =>
        `<button data-plan="${i}" title="${escHtml(assets.getPlant(p.result)!.name)}">${portrait(p.result)}</button>`).join('')}</div>
      <button data-turn="1" aria-label="下个配方">›</button>
    </div>`;
  const strip = host.querySelector<HTMLElement>('.fg-strip')!;
  const page = host.querySelector<HTMLElement>('.fg-page')!;
  const show = () => {
    const plan = plans[index];
    const plant = assets.getPlant(plan.result)!;
    const gold = SILVER_UPGRADES.get(plant.id);
    const summary = gold
      ? `点金咖啡豆（G）花 ${gold.price} 金钱升级为${assets.getPlant(gold.result)?.name}。${gold.doubles ? '每多一株，升级价翻倍。' : '每花 500 返 25 阳光。'}`
      : notes[plant.id] ?? formatUnityRichText(plant.info).split('\n')[0];
    const repeated = new Set(plan.seeds).size < plan.seeds.length;
    const count = plan.seeds.length;
    const twoRows = count > 4 || (count === 4 && plan.seeds.some(id => assets.getPlant(id)!.name.length > 4));
    page.classList.toggle('fg-long', twoRows);
    if (twoRows) page.style.setProperty('--step-cols', String(Math.min(4, Math.ceil(count / 2))));
    const steps = plan.seeds.map((id, i) => {
      const position = twoRows ? `<i>${i + 1}</i>` : '';
      if (plan.fertilizerStep === i) {
        return `<span title="使用一袋肥料">${position}<img src="assets/ui/modes/fertilizer_lv2.webp" alt="肥料" /><small>施肥</small></span>`;
      }
      const name = assets.getPlant(id)!.name;
      return `<span title="${escHtml(name)}">${position}${portrait(id)}<small>${escHtml(name)}</small></span>`;
    }).join(twoRows ? '' : '<b>›</b>');
    page.innerHTML = `
      <div class="fg-result" style="background-image:url('${getGroundThumbUrl(config.scene.id)}')">
        <span class="fg-status">${known.has(plant.id) ? '已发现' : '待发现'}</span>
        <button class="fg-track" type="button" title="开战后提示下一张卡，点击提示即可选卡"></button>
        ${portrait(plan.result)}
      </div>
      <div class="fg-copy">
        <strong>${escHtml(plant.name)}</strong>
        <div class="fg-stats">${describe(plan)}</div>
        <div class="fg-note">${escHtml(summary)}</div>
        <div class="fg-caption">${plan.cornPair ? '相邻两格升级' : '同格种植顺序'}
          <span><img src="assets/bullets/sun.webp" alt="阳光" />${config.infiniteSun ? '免费' : plan.cost}${plan.refund ? '　返 ' + plan.refund : ''}${plan.fertilizerStep !== undefined ? ' + 1 袋' : ''}</span>
        </div>
        <div class="fg-steps">${steps}</div>
        <div class="fg-tip">${plan.cornPair ? '两株玉米投手左右相邻，再' + (plan.fertilizerStep === 2 ? '施肥' : '叠升级卡')
          : plan.fertilizerStep !== undefined ? '按顺序操作，点肥料后再点植物'
          : plan.seeds[0] === 27 ? '费用含新盆，选卡后点「融合花盆」'
          : config.scene.roof ? '先放花盆，上方费用不含花盆'
          : repeated ? '重复的卡片等冷却后再种' : '从左到右，依次种在同一格'}</div>
      </div>`;
    updateTracking();
    const active = strip.children[index] as HTMLElement;
    strip.scrollLeft = active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2;
  };
  const updateTracking = () => {
    const button = page.querySelector<HTMLButtonElement>('.fg-track')!;
    const active = tracked === plans[index];
    button.setAttribute('aria-pressed', String(active));
    button.textContent = active ? '✓ 已追踪' : '+ 追踪';
    for (const btn of strip.querySelectorAll<HTMLElement>('[data-plan]')) {
      const i = Number(btn.dataset.plan);
      btn.setAttribute('aria-pressed', String(i === index));
      btn.classList.toggle('tracked', plans[i] === tracked);
    }
  };
  page.addEventListener('click', e => {
    if (!(e.target as Element).closest('.fg-track')) return;
    tracked = tracked === plans[index] ? undefined : plans[index];
    onTrack(tracked);
    audio.playSfx('Tap', 0.55, 45);
    updateTracking();
  });
  host.querySelector('.fg-tabs')!.addEventListener('click', e => {
    const btn = (e.target as Element).closest('button');
    if (!btn) return;
    index = btn.dataset.plan !== undefined ? Number(btn.dataset.plan)
      : (index + Number(btn.dataset.turn) + plans.length) % plans.length;
    onChange(plans[index].result);
    audio.playSfx('Tap', 0.55, 45);
    show();
  });
  show();
  return result => {
    const next = plans.findIndex(p => p.result === result);
    if (next < 0 || next === index) return;
    index = next;
    onChange(result);
    show();
  };
}
