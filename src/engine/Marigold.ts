/** The golden coffee bean spends a battle-local currency, separate from profile coins. */
interface Upgrade { result: number; price: number; doubles?: boolean }
export const SILVER_UPGRADES = new Map<number, Upgrade>([
  [1134, { result: 1135, price: 1000 }],
  [1136, { result: 1137, price: 2000, doubles: true }],
  [1138, { result: 1139, price: 2000 }],
  [1141, { result: 1142, price: 3000 }],
  [1143, { result: 1144, price: 1000 }],
  [1145, { result: 1146, price: 1000 }],
  [1187, { result: 1188, price: 3000, doubles: true }],
  [1251, { result: 1252, price: 6000 }],
  [1284, { result: 1285, price: 1000 }],
  [1367, { result: 1368, price: 3000 }],
  [1449, { result: 1450, price: 1000 }],
  [1502, { result: 1503, price: 3000 }],
]);

interface Power {
  price: number;
  cooldown: number;
  label: string;
  freeOnUpgrade?: boolean;
  groundTarget?: boolean;
}
export const GOLD_POWERS = new Map<number, Power>([
  [916, { price: 1000, cooldown: 7.5, label: '弹飞' }],
  [923, { price: 1000, cooldown: 7.5, label: '弹飞' }],
  [1135, { price: 1000, cooldown: 2, label: '全场投掷', freeOnUpgrade: true, groundTarget: true }],
  [1139, { price: 3000, cooldown: 2, label: '四连发', freeOnUpgrade: true, groundTarget: true }],
  [1142, { price: 3000, cooldown: 2, label: '西瓜雨', freeOnUpgrade: true, groundTarget: true }],
  [1144, { price: 2000, cooldown: 7.5, label: '弹飞', freeOnUpgrade: true }],
  [1146, { price: 1000, cooldown: 2, label: '换行', freeOnUpgrade: true }],
  [1148, { price: 3000, cooldown: 7.5, label: '弹飞' }],
  [1188, { price: 1000, cooldown: 0, label: '取出阳光' }],
  [1252, { price: 3000, cooldown: 30, label: '引爆', freeOnUpgrade: true }],
  [1285, { price: 1000, cooldown: 5, label: '加固', freeOnUpgrade: true }],
  [1368, { price: 3000, cooldown: 2, label: '冰风暴', freeOnUpgrade: true }],
  [1447, { price: 1000, cooldown: 0, label: '存入' }],
  [1450, { price: 1000, cooldown: 2, label: '雇佣', freeOnUpgrade: true }],
  [1503, { price: 3000, cooldown: 15, label: '三连压', freeOnUpgrade: true, groundTarget: true }],
]);

export function usesMoney(id: number): boolean {
  return id === 31 || id === 1140 || id === 1137 || id === 1150 || id === 1446 || id === 1296 ||
    SILVER_UPGRADES.has(id) || GOLD_POWERS.has(id);
}

export function goldPrice(id: number, lawn: readonly { plantId: number; dead: boolean }[]): number {
  const upgrade = SILVER_UPGRADES.get(id);
  if (!upgrade) return GOLD_POWERS.get(id)?.price ?? 0;
  if (!upgrade.doubles) return upgrade.price;
  const existing = lawn.reduce((sum, p) => sum + Number(!p.dead && p.plantId === upgrade.result), 0);
  return upgrade.price * 2 ** existing;
}

export function marigoldCoin(roll = Math.random()): number {
  return roll < 0.75 ? 100 : roll < 0.95 ? 300 : 1000;
}

/** A savings mushroom withdraws whole thousands until less than half of the original deposit remains. */
export function withdrawDeposit(stored: number): number {
  return Math.min(Math.floor(stored / 1000), Math.floor(stored / 2000) + 1) * 1000;
}

/** Full-color frames from the supplied projectile atlas. Gameplay uses the usual lob types. */
const FRAMES: Record<number, Record<string, number>> = {
  1134: { cabbage: 74 }, 1135: { cabbage: 75 },
  1138: { kernel: 76, butter: 78 }, 1139: { kernel: 77, butter: 79, cob: 80 },
  1141: { melon: 81 }, 1142: { melon: 82 },
};

export function moneyTextures(id: number): string[] {
  if (id === 1503) return ['assets/portraits/plants/p_1503.webp'];
  return Object.values(FRAMES[id] ?? {}).map(frame => `assets/bullets/b_${frame}.webp`);
}

export function moneyTexture(id: number, kind: string): string | undefined {
  if (id === 1503 && kind === 'debris') return 'assets/portraits/plants/p_1503.webp';
  const frame = FRAMES[id]?.[kind];
  return frame === undefined ? undefined : `assets/bullets/b_${frame}.webp`;
}
