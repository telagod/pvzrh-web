// The preview has room for five short labels. Keep the original clip key on
// the button for playback and its tooltip, including prefixes and variants.
const actions: Record<string, string> = {
  idle: '待机', walk: '行走', run: '奔跑', move: '移动', fly: '飞行', flying: '飞行',
  jump: '跳跃', jumpattack: '跳击', jumppop: '弹起', fall: '落下', land: '着陆',
  attack: '攻击', shoot: '发射', fire: '开火', attack_fire: '火攻', attack_ice: '冰攻',
  attack_snow: '雪球', attack_lose: '破损', 'attack-neutral': '常态', attackw: '水攻',
  startshoot: '起手', preshoot: '预备', shooting: '连发', endshoot: '收招', shoot_loop: '连射',
  shoot1_loop: '连射1', shoot_g: '发射G', supershoot: '强击', blackshoot: '暗射', bigshoot: '重击',
  die: '倒下', death: '倒下', fakedie: '装倒', landdie: '倒地', hit: '受击', knockback: '击退',
  eat: '啃食', eat_black: '啃食', bite: '咬', chew: '咀嚼', chomp: '大咬', swallow: '吞咽',
  swallow_ulti: '吞噬', uptoeat: '进食', lookleft: '左看', lookright: '右看', blink: '眨眼',
  scared: '受惊', scaredidle: '躲藏', scaredgrow: '探头', shake: '摇晃', head: '头部',
  grow: '成长', bloom: '开花', bloomed: '盛开', bud: '发芽', buded: '幼芽', rise: '升起',
  enter: '登场', in: '入场', explode: '爆炸', bomb: '引爆', burst: '爆发', bust: '破裂',
  prebust: '蓄力', throw: '投掷', throwhead: '抛出', block: '格挡', shield: '护盾', armed: '就绪',
  blow: '吹风', blowloop: '阵风', electric: '放电', eletric: '放电', flash: '闪光', flame: '火焰',
  grab: '抓取', charge: '蓄力', chargeforward: '冲锋', rush: '冲刺', dashready: '准备', super: '强化',
  crash: '撞击', mashed: '压扁', smallsquash: '轻压', pop: '弹出', recover: '恢复', summon: '召唤',
  moonwalk: '滑步', skating: '滑行', point: '指向', armraise: '抬手', losepaper: '丢报',
  losewalk: '疾走', flagup: '举旗', swimming: '游泳', swim: '游泳', water: '水中',
  walk2w: '游动2', walk_black: '暗行', landwalk: '陆行', move_land: '陆移', dolphinjump: '跃起',
  dig: '挖掘', unearthed: '出土', qifei: '起飞', tiaochu: '跳出', ride: '骑行', tohorse: '上马',
  back: '返回', quickmove: '快移', rolling: '滚动', roll: '滚动', round: '旋转', levitation: '悬浮',
  rest: '休息', nothing: '静止', wait: '等待', idlew: '水中', bigidle: '大型', idle_big: '大型',
  idlealmanac: '展示', idlefootball: '橄榄球', idlesquash: '窝瓜', iceidle: '冰态', idle_fire: '火态',
  idle_dark: '暗态', idle_land: '陆地', idle_purple: '紫态', idle_zombie: '僵尸', idle_g: '待机G',
  idle_gather: '合体', 'idle car': '车上', face_rest: '休息', pen_idle: '持笔', flyingthreepeater_sp_idle: '悬停',
  active: '激活', jihuo: '激活', kaiji: '启动', use: '使用', skill: '技能', supply: '补给',
  '1to2': '切换2', '2to1': '切换1', idle1to2: '切换2', idle2to3: '切换3', color: '变色',
  light: '亮起', lightout: '熄灭', shining: '闪耀', starup: '升星', cloud: '云雾', freezed: '冰冻',
  magnet: '磁吸', attrack: '吸引', attract: '吸引', connect: '连接', crank: '摇动', portal: '传送',
  gather: '聚集', disgather: '散开', fangzhi: '放下', spawn: '生成', searchzombie: '寻找', setzombie: '放置',
  raise: '抬起', raised: '抬高', elevating: '升高', lower: '降低', down: '落下', rise_hypno: '魅惑',
  unrise: '回落', unrised: '低位', suohui: '收回', suohuiqu: '缩回', sub: '下潜', subshoot: '潜射',
  loop: '循环', tail: '尾部', 'f(x)=sinx': '波动', get: '回收', xuing: '蓄力',
  zombie_polevaulter_idle: '预备',
};

export function clipLabel(clip: string, index: number): string {
  if (actions[clip]) return actions[clip];
  const key = clip.toLowerCase().replace(/^(zombie_polevaulter_|mid_)/, '');
  if (actions[key]) return actions[key];
  const variant = /^(.+?)[_ ]?(\d+)$/.exec(key);
  if (variant && actions[variant[1]]) return actions[variant[1]] + variant[2];
  return `动作${index + 1}`;
}
