import { assets } from '../assets/AssetLoader';
import { fusionSystem } from './FusionSystem';
import { CANNONS } from './Cannon';
import { isPhoenix, isRoyalMushroom } from './AdvancedPlants';
import type { BulletKind, PlantBehavior, PlantDef, ZombieBehavior, ZombieDef } from '../types/game';

const plantBehaviorCache = new Map<number, PlantBehavior>();
const zombieBehaviorCache = new Map<number, ZombieBehavior>();

function hasChain(p: PlantDef | ZombieDef, ...names: string[]): boolean {
  for (const n of names) {
    if (p.scriptClass === n || p.baseChain.includes(n)) {
      return true;
    }
  }
  return false;
}

function hasTag(p: PlantDef | ZombieDef, ...tags: string[]): boolean {
  for (const t of tags) {
    if (p.tags.includes(t)) {
      return true;
    }
  }
  return false;
}

function collectAncestorIds(plantId: number, depth = 0, out = new Set<number>()): Set<number> {
  if (depth > 4 || out.has(plantId)) {
    return out;
  }
  out.add(plantId);
  const parents = fusionSystem.getPrimaryParents(plantId);
  if (parents) {
    collectAncestorIds(parents[0], depth + 1, out);
    collectAncestorIds(parents[1], depth + 1, out);
  }
  return out;
}

function ancestorInfo(plantId: number): {
  ids: Set<number>;
  classes: Set<string>;
  tags: Set<string>;
  enNames: Set<string>;
} {
  const ids = collectAncestorIds(plantId);
  const classes = new Set<string>();
  const tags = new Set<string>();
  const enNames = new Set<string>();
  for (const id of ids) {
    const p = assets.getPlant(id);
    if (!p) continue;
    if (p.scriptClass) classes.add(p.scriptClass);
    for (const c of p.baseChain) classes.add(c);
    for (const t of p.tags) tags.add(t);
    if (p.en) enNames.add(p.en.toLowerCase());
  }
  return { ids, classes, tags, enNames };
}

function inferBulletKind(p: PlantDef, anc: ReturnType<typeof ancestorInfo>): BulletKind {
  if (p.id === 908 || p.id === 987) return 'frostspike';
  if (p.id === 929 || p.id === 988) return 'lightspike';
  if (isPhoenix(p.id)) return 'blazepea';
  if (p.id === 1004 || p.id === 255) return 'rollingnut';
  if (p.id === 1011) return 'debris';
  if (p.id === 1007 || p.id === 1240 || p.id === 1432) return 'potatobullet';
  if (p.id === 1035 || p.id === 1046) return 'frostspike';
  if (p.id === 1067 || p.id === 1082 || p.id === 1076) return 'cactus';
  if (p.id === 1342) return 'cabbage';
  if (p.id === 1300 || p.id === 1175) return 'puff';
  const en = p.en.toLowerCase();
  const cls = p.scriptClass.toLowerCase();
  const hasFire = anc.tags.has('FirePlants') || anc.tags.has('TorchPlants') || anc.classes.has('Jalapeno') || anc.classes.has('TorchWood') || cls.includes('fire') || en.includes('fire');
  const hasIce = anc.tags.has('IcePlants') || anc.classes.has('IceShroom') || anc.classes.has('WinterMelon') || cls.includes('snow') || cls.includes('ice') || en.includes('snow') || en.includes('ice');
  const hasCherry = anc.ids.has(2) || anc.classes.has('CherryBomb') || cls.includes('cherry') || en.includes('cherry');
  const hasDoom = anc.ids.has(11) || anc.classes.has('DoomShroom') || cls.includes('doom') || en.includes('doom');
  const hasHypno = anc.ids.has(8) || cls.includes('hypno') || en.includes('hypno');
  const hasSun = anc.ids.has(1) || anc.classes.has('SunFlower') || cls.includes('sun') || en.includes('sun');
  const hasIron = anc.ids.has(4) || anc.ids.has(224) || cls.includes('iron') || cls.includes('bucket');

  if (hasChain(p, 'Melonpult') || cls.includes('melon')) {
    return hasIce ? 'wintermelon' : 'melon';
  }
  if (hasChain(p, 'Cornpult')) {
    return 'kernel';
  }
  if (hasChain(p, 'Cabbage')) {
    return 'cabbage';
  }
  if (hasChain(p, 'StarFruit')) {
    if (anc.ids.has(915) || p.cost >= 350) return 'ultimatestar';
    if (hasFire || hasCherry) return 'redstar';
    return 'star';
  }
  if (hasChain(p, 'Cactus')) {
    return 'cactus';
  }
  if (hasChain(p, 'FumeShroom', 'GloomShroom') || p.id === 1298) return 'fume';
  if (hasChain(p, 'SmallPuff') || p.id === 9) {
    return 'puff';
  }
  if (hasDoom) return 'doompea';
  if (hasCherry) return 'cherrypea';
  if (hasIce) return 'snowpea';
  if (hasFire) return hasDoom ? 'superfireball' : 'firepea';
  if (hasHypno) return 'hypnopea';
  if (hasIron) return 'ironpea';
  if (hasSun) return 'sunpea';
  return 'pea';
}

/**
 * Maps a plant's real Unity `scriptClass`, `baseChain`, `tags`, `layer`, ScriptableObject
 * numeric stats, and `MixData` parent ancestry into structured gameplay behavior.
 */
export function getPlantBehavior(plantId: number): PlantBehavior {
  const cached = plantBehaviorCache.get(plantId);
  if (cached) {
    return cached;
  }
  const p = assets.getPlant(plantId);
  if (!p) {
    return makeDefaultBehavior();
  }

  const anc = ancestorInfo(plantId);
  const cls = p.scriptClass;
  const enL = p.en.toLowerCase();
  const infoL = (p.info || '').toLowerCase();

  const b: PlantBehavior = {
    kind: 'passive',
    bulletKind: inferBulletKind(p, anc),
    shotCount: 1,
    lanes: 'single',
    damage: p.dmg > 0 ? p.dmg : 20,
    attackInterval: p.atkIv > 0 ? p.atkIv : 1.5,
    rangeCols: 10,
    sunAmount: 25,
    produceInterval: p.prodIv > 0 ? p.prodIv : 25,
    maxHp: p.hp > 0 ? p.hp : 300,
    thornsDamage: 0,
    regenPerSec: 0,
    chillDur: anc.tags.has('IcePlants') ? 4 : 0,
    freezeDur: 0,
    butterDur: 0,
    splashRadius: 0,
    splashRatio: 0,
    knockbackPx: 0,
    sunOnHit: false,
    stackable3: hasTag(p, 'PuffPlants'),
    tallBlock: hasTag(p, 'TallNutPlants') || hasChain(p, 'TallNut', 'TallNutFootball', 'HolographicPlant'),
    nocturnalSleep: false,
    aquaticOnly: p.layer === 'Lily' || hasTag(p, 'WaterPlants', 'KelpPlants') || p.id === 19,
    explodeRadius: 155,
    explodeDamage: p.dmg >= 600 ? p.dmg : 1800,
    triggerRangePx: 42,
    isHeatSource:
      p.id === 35 ||
      p.id === 18 ||
      p.id === 16 ||
      p.id === 254 ||
      p.id === 902 ||
      p.id === 304 ||
      hasTag(p, 'TorchPlants', 'FirePlants') ||
      hasChain(p, 'TorchWood', 'AdvancedFurnuce'),
    isUltimateSpecial:
      p.id === 909 || p.id === 300 || p.id === 311
        ? 'star_rain'
        : p.id === 911 || p.id === 946
          ? 'laser'
          : p.id === 904
            ? 'frost_fume'
            : p.id === 903
              ? 'cherry_god'
              : p.id === 913 || p.id === 308
                ? 'obsidian_wall'
                : p.id === 304 || p.id === 954
                  ? 'solar_beam'
                  : p.id === 924
                    ? 'hypno_pulse'
                    : p.id === 901 || p.id === 301
                      ? 'cherry_gatling'
                      : undefined,
  };

  // Multi-shot overrides from real class & ancestry (not Chinese guesses)
  if (hasChain(p, 'SplitPea')) {
    b.splitShot = true;
    b.shotCount = 3;
  } else if (hasChain(p, 'SuperSnowGatling') || enL.includes('supergatling')) {
    b.shotCount = 6;
  } else if (enL.includes('gatling') || cls.toLowerCase().includes('gatling')) {
    b.shotCount = 4;
  } else if (enL.includes('repeater') || enL.includes('double') || cls.includes('Repeater') || p.id === 1067 || p.id === 1347) {
    b.shotCount = 2;
  }
  if (infoL.includes('增生豆荚')) {
    b.sproutResult = fusionSystem.getFusionResult(p.id, 0) ?? undefined;
  }
  if (anc.ids.has(20)) b.light = p.id === 20 ? 'lantern' : 'cross';
  if (anc.ids.has(14) || hasChain(p, 'ThreePeater')) {
    b.lanes = 'three';
  } else if (hasChain(p, 'StarFruit', 'SwordStarfruit')) {
    b.lanes = 'five';
  } else if (hasChain(p, 'CattailGirl') || enL.includes('cattail') || cls.toLowerCase().includes('cattail')) {
    b.lanes = 'homing';
  } else if (hasChain(p, 'Thrower', 'Cabbage', 'Cornpult', 'Melonpult', 'WaterAloes')) {
    b.lanes = 'lob';
    if (p.atkIv <= 0) b.attackInterval = 2.9;
  } else if (p.id === 1070 || p.id === 1072 || p.id === 1300) {
    b.lanes = 'radial';
    b.shotCount = 4;
    b.rangeCols = p.id === 1300 ? 2.2 : 1.5;
  } else if (p.id === 1046) {
    b.shotCount = 4;
    b.splashRadius = 83;
    b.splashRatio = 0.5;
  } else if (hasChain(p, 'FumeShroom', 'GloomShroom') || cls.toLowerCase().includes('fume')) {
    b.lanes = 'pierce_all';
    b.rangeCols = p.id === 1298 ? 10 : 4.5;
  } else if (hasChain(p, 'SmallPuff')) {
    b.lanes = 'pierce_short';
    b.rangeCols = 2.5;
  }

  // Splash & secondary bullet effects
  if (b.bulletKind === 'melon' || b.bulletKind === 'wintermelon') {
    b.splashRadius = 90;
    b.splashRatio = 1 / 3;
  } else if (b.bulletKind === 'cherrypea' || b.bulletKind === 'firepea' || b.bulletKind === 'superfireball') {
    b.splashRadius = 75;
    b.splashRatio = 0.5;
  } else if (b.bulletKind === 'doompea') {
    b.splashRadius = 110;
    b.splashRatio = 0.65;
  }
  if (p.id === 1005) {
    b.splashRadius = 85;
    b.splashRatio = 1.0;
  }
  if (b.bulletKind === 'snowpea' || b.bulletKind === 'wintermelon' || b.bulletKind === 'frostspike') {
    b.chillDur = 4.5;
  }
  // Mixing a Hypno-shroom into a shooter does not confer guaranteed mind control.
  if ((p.id >= 1267 && p.id <= 1270) || p.id === 1292) b.charmShot = 'summon';
  if (p.id === 1023) b.charmShot = 'fume';
  if (p.id === 1024) b.charmShot = 'rainbow';
  if (p.id === 1286) b.charmShot = 'melon';
  if (p.id === 1026 || p.id === 924) {
    b.charmShot = 'burst';
    b.splashRadius = 83;
    b.splashRatio = 1;
  }
  if ([908, 987, 1035, 1037, 1046, 1072, 1074].includes(p.id)) b.freezePoints = 5;
  if (b.bulletKind === 'lightspike') b.chillDur = 0;
  if ([1034, 1038, 1039, 1180, 1189, 1375, 1376, 1485].includes(p.id)) b.freezePoints = 10;
  if (p.id === 1116) b.freezePoints = 50;
  if (p.id === 1427) b.freezePoints = 10;
  if (b.freezePoints && !b.chillDur) b.chillDur = 4.5;
  if (b.bulletKind === 'ironpea') {
    b.knockbackPx = 10;
  }

  // Sun-nut & Thorn-nut fusion traits
  if (hasTag(p, 'WallNutPlants') || hasChain(p, 'WallNut', 'BigWallNut', 'Bamboo')) {
    if (p.id !== 1006 && p.id !== 1324 && (anc.ids.has(1) || anc.classes.has('SunFlower'))) {
      b.sunOnHit = true;
    }
    if (anc.ids.has(17) || anc.classes.has('Caltrop') || anc.classes.has('Thorns')) {
      b.thornsDamage = 40;
    }
    if (p.id !== 1003 && (anc.ids.has(2) || anc.ids.has(16))) {
      b.thornsDamage = Math.max(b.thornsDamage, 35);
    }
    if (p.hp >= 8000 || cls.toLowerCase().includes('obsidian') || cls.toLowerCase().includes('diamond')) {
      b.regenPerSec = 25;
    }
  }

  // Determine primary archetype `kind` from concrete Unity scriptClass / baseChain
  const isShooter = hasChain(p, 'Shooter', 'Attacker', 'Thrower', 'CobCannon') || p.atkIv > 0;
  const isProducer =
    hasChain(p, 'Producer', 'SunFlower', 'TwinFlower', 'Marigold', 'FireSunshroom') || p.prodIv > 0;

  if (p.id === 1367 || p.id === 1368) {
    // Silver and gold ice mushrooms survive their initial freeze.
    b.kind = 'passive';
    b.freezeDur = p.id === 1367 ? 5 : 4;
    b.chillDur = 10;
    b.explodeDamage = 20;
  } else if (p.id === 1188) {
    b.kind = 'producer';
    b.produceInterval = 10;
    b.sunAmount = 50;
  } else if (p.id === 1449 || p.id === 1450 || isRoyalMushroom(p.id)) {
    b.kind = 'hypno';
  } else if (hasChain(p, 'PresentZombie')) {
    b.kind = 'zombie_present';
  } else if (CANNONS.has(p.id) || p.id === 1043) {
    const cannon = CANNONS.get(p.id);
    b.kind = 'manual';
    b.attackInterval = cannon?.reload ?? 30;
    b.shotCount = cannon ? cannon.times.length * cannon.count : 1;
    if (cannon) b.bulletKind = cannon.kind;
  } else if (p.layer === 'Lily' || hasChain(p, 'LilyPad')) {
    b.kind = isProducer ? 'producer' : isShooter ? 'shooter' : 'lilypad';
    b.aquaticOnly = true;
  } else if (p.layer === 'Pot' || hasChain(p, 'Pot', 'XXSPot')) {
    b.kind = isProducer ? 'producer' : isShooter ? 'shooter' : 'flowerpot';
  } else if (p.layer === 'Pumpkin' || hasChain(p, 'Pumpkin')) {
    b.kind = isShooter ? 'shooter' : 'pumpkin';
    b.thornsDamage = anc.ids.has(17) || anc.classes.has('Caltrop') ? 35 : 0;
  } else if (hasChain(p, 'CherryBomb', 'CherryJalapeno', 'SunBomb') && !isShooter) {
    b.kind = cls === 'CherryJalapeno' ? 'instant_row' : 'instant_bomb';
    b.explodeRadius = 175;
    b.explodeDamage = p.dmg >= 300 ? p.dmg : 1800;
  } else if (hasChain(p, 'Jalapeno') && !isShooter) {
    b.kind = 'instant_row';
    b.explodeDamage = 1800;
  } else if (hasChain(p, 'DoomShroom') && !isShooter) {
    b.kind = 'instant_doom';
    b.explodeRadius = 290;
    b.explodeDamage = 1800;
    if (hasTag(p, 'IcePlants')) {
      b.freezeDur = 4.5;
      b.chillDur = 12;
    }
  } else if (hasChain(p, 'IceShroom') && !isShooter) {
    b.kind = 'instant_ice';
    b.freezeDur = 4;
    b.chillDur = 10;
    b.explodeDamage = Math.max(20, p.dmg);
  } else if (hasChain(p, 'PotatoMine', 'ContactMine')) {
    b.kind = 'mine';
    b.explodeRadius = 61;
    b.explodeDamage = p.dmg >= 600 ? p.dmg : 1800;
  } else if (hasChain(p, 'Squash')) {
    b.kind = 'squash';
    b.explodeRadius = cls === 'DoomSquash' ? 290 : 110;
    b.explodeDamage = p.dmg >= 600 ? p.dmg : 1800;
  } else if (hasChain(p, 'Chomper')) {
    b.kind = 'chomper';
    b.explodeDamage = Math.max(1800, p.dmg);
  } else if (hasChain(p, 'Caltrop', 'Thorns')) {
    b.kind = 'spike';
    if (p.id === 1060 || p.id === 1074) b.shotCount = 2;
    b.damage = p.dmg > 0 ? p.dmg : 20;
    b.attackInterval = p.atkIv > 0 ? p.atkIv : 1.0;
  } else if (hasChain(p, 'TorchWood', 'AdvancedFurnuce')) {
    b.kind = isShooter ? 'shooter' : 'torch';
  } else if (hasChain(p, 'Garlic')) {
    b.kind = 'garlic';
  } else if (hasChain(p, 'Plantern')) {
    b.kind = isShooter ? 'shooter' : 'plantern';
  } else if (hasChain(p, 'Blover')) {
    b.kind = 'blover';
  } else if (hasChain(p, 'Magnetshroom', 'MagnetBox')) {
    b.kind = 'magnet';
  } else if (hasChain(p, 'Tanglekelp')) {
    b.kind = 'kelp';
    b.aquaticOnly = true;
  } else if (hasChain(p, 'Umbrellaleaf')) {
    b.kind = isShooter ? 'shooter' : 'umbrella';
  } else if (hasChain(p, 'Gravebuster')) {
    b.kind = 'gravebuster';
  } else if (p.id === 8 || p.id === 1022 || p.id === 1305 || enL === 'hypnoshroom') {
    b.kind = 'hypno';
  } else if (isShooter && isProducer) {
    b.kind = 'shooter_producer';
  } else if (isShooter) {
    b.kind = 'shooter';
  } else if (isProducer) {
    b.kind = 'producer';
    b.sunAmount = cls.includes('Twin') || cls.includes('Painting') ? 50 : 25;
  } else if (hasTag(p, 'WallNutPlants', 'BigNutPlants') || hasChain(p, 'WallNut', 'BigWallNut', 'Bamboo', 'BucketPlant', 'HolographicPlant', 'FrozenPear')) {
    b.kind = 'wall';
  } else {
    b.kind = 'passive';
  }

  // Fallback for plants like SunShroom hybrids whose prodIv is stored in atkIv slot (e.g. BigSunShroom atkIv=20)
  if ((cls.includes('SunShroom') || enL.includes('sunshroom')) && p.prodIv <= 0 && p.atkIv >= 15) {
    b.kind = 'producer';
    b.produceInterval = p.atkIv;
    b.sunAmount = p.id === 351 ? 50 : 25;
  }

  // Note sunflower doubles
  if (infoL.includes('一次产生两颗') || infoL.includes('双倍阳光') || hasChain(p, 'TwinFlower')) {
    b.sunAmount = 50;
  }
  if (p.id === 1031 || p.id === 1077 || p.id === 1184) b.sunAmount = 15;
  if (p.id === 1048) b.thornsDamage = 50;
  if (p.id === 1175 || p.id === 1082) b.shotCount = 2;
  if (p.id === 1256) {
    b.thornsDamage = 50;
    b.tallBlock = true;
  }
  if (p.id === 1161) {
    // Three simultaneous barrels per volley, not a four-round Gatling clip.
    b.shotCount = 1;
    b.attackInterval = 0.5 / 2.25;
  }

  plantBehaviorCache.set(plantId, b);
  return b;
}

function makeDefaultBehavior(): PlantBehavior {
  return {
    kind: 'passive',
    bulletKind: 'pea',
    shotCount: 1,
    lanes: 'single',
    damage: 20,
    attackInterval: 1.5,
    rangeCols: 10,
    sunAmount: 25,
    produceInterval: 25,
    maxHp: 300,
    thornsDamage: 0,
    regenPerSec: 0,
    chillDur: 0,
    freezeDur: 0,
    butterDur: 0,
    splashRadius: 0,
    splashRatio: 0,
    knockbackPx: 0,
    sunOnHit: false,
    stackable3: false,
    tallBlock: false,
    nocturnalSleep: false,
    aquaticOnly: false,
    explodeRadius: 150,
    explodeDamage: 1800,
    triggerRangePx: 42,
  };
}

/**
 * Maps a zombie's real Unity `scriptClass`, `baseChain`, `a1`/`a2` armor, and `tags`
 * into clean movement, armor, and special-mechanic properties.
 */
export function getZombieBehavior(zombieId: number): ZombieBehavior {
  const cached = zombieBehaviorCache.get(zombieId);
  if (cached) {
    return cached;
  }
  const z = assets.getZombie(zombieId);
  if (!z) {
    return {
      speedPxPerSec: 14,
      biteDps: 75,
      armor1Type: 'none',
      armor2Type: 'none',
      canVault: false,
      canPogo: false,
      flying: false,
      aquatic: false,
      gargantuar: false,
      vehicle: false,
      hasCriticalHp: true,
      explodeTimer: 0,
      enrageOnArmor2Break: false,
      isBoss: false,
      isLeader: false,
    };
  }

  const cls = z.scriptClass;
  const enL = z.en.toLowerCase();

  let speed = 14;
  if (hasChain(z, 'ZombieFootball') || cls.includes('Football')) {
    speed = 34;
  } else if (hasChain(z, 'PolevaulterZombie', 'DrownZombie') || cls.includes('Polevaulter')) {
    speed = 30;
  } else if (hasChain(z, 'JackboxZombie', 'SuperJackboxZombie')) {
    speed = 28;
  } else if (hasChain(z, 'PogoZombie', 'SuperPogoZombie')) {
    speed = 21;
  } else if (hasChain(z, 'BalloonZombie', 'IronBalloonZombie') || cls.includes('Balloon')) {
    speed = 20;
  } else if (hasChain(z, 'DriverZombie', 'SuperDriverZombie', 'CatapultZombie')) {
    speed = 19;
  } else if (hasChain(z, 'FlagZombie')) {
    speed = 18;
  } else if (hasChain(z, 'DolphinriderZ', 'SnowDolphinrider')) {
    speed = z.id === 27 ? 36 : 27;
  } else if (hasChain(z, 'SnorkleZombie') || enL.includes('duck')) {
    speed = 15;
  } else if (hasTag(z, 'IsAirShipZombie')) {
    speed = 9;
  } else if (hasChain(z, 'IronGargantuar')) {
    speed = 9;
  } else if (hasChain(z, 'Gargantuar', 'SuperGargantuar') || hasTag(z, 'IsGargantuar')) {
    speed = 13.5;
  } else if (hasChain(z, 'PaperZombie', 'ElitePaperZombie', 'PaperCherryZ') || cls.includes('Paper')) {
    speed = 13;
  }

  let armor1Type: ZombieBehavior['armor1Type'] = 'none';
  if (z.a1 > 0) {
    if (cls.includes('Cone') || enL.includes('cone') || cls === 'DollZombie') {
      armor1Type = 'cone';
    } else if (cls.includes('Ice') || enL.includes('ice')) {
      armor1Type = 'ice';
    } else if (cls.includes('Bucket') || cls.includes('Football') || enL.includes('iron') || enL.includes('bucket') || z.a1 >= 700) {
      armor1Type = 'bucket';
    } else {
      armor1Type = 'cone';
    }
  }

  let armor2Type: ZombieBehavior['armor2Type'] = 'none';
  if (z.a2 > 0) {
    if (cls.includes('Paper') || enL.includes('paper')) {
      armor2Type = 'paper';
    } else if (cls.includes('Trash') || enL.includes('trash')) {
      armor2Type = 'trash';
    } else {
      armor2Type = 'door';
    }
  }

  const rider = hasChain(z, 'DolphinriderZ');
  const canVault = rider || hasChain(z, 'PolevaulterZombie') || cls.includes('Polevaulter');
  const gargantuar = hasTag(z, 'IsGargantuar') || hasChain(z, 'Gargantuar', 'IronGargantuar', 'SuperGargantuar');
  const vehicle = hasTag(z, 'IsDriverZombie') || hasChain(z, 'DriverZombie', 'SuperDriverZombie', 'CatapultZombie', 'SubmarineZombie');
  const isBoss = hasTag(z, 'BossZombies') || z.hp >= 15000;
  const isLeader = hasTag(z, 'UltimateZombie', 'EliteZombie') || isBoss;
  const rawAtk = z.atk || 50;
  const biteDps = gargantuar
    ? Math.min(600, Math.max(250, rawAtk * 0.35))
    : rawAtk >= 200
      ? Math.min(450, rawAtk * 0.9)
      : Math.max(50, rawAtk) * 1.5;

  const beh: ZombieBehavior = {
    speedPxPerSec: speed,
    vaultedSpeedPxPerSec: rider ? 13 : canVault ? 8.5 : undefined,
    biteDps,
    armor1Type,
    armor2Type,
    canVault,
    canPogo: hasChain(z, 'PogoZombie', 'SuperPogoZombie'),
    flying: hasTag(z, 'IsAirZombie', 'IsAirShipZombie') || cls.includes('Balloon') || cls.includes('Kirov'),
    aquatic: hasTag(z, 'WaterZombie') || cls.includes('Snorkle') || cls.includes('Dolphin') || cls.includes('Submarine'),
    gargantuar,
    vehicle,
    hasCriticalHp: !gargantuar && !vehicle && !isBoss && !hasTag(z, 'IsStatue') && !enL.includes('statue'),
    explodeTimer: hasChain(z, 'JackboxZombie', 'SuperJackboxZombie') ? 10 : 0,
    enrageOnArmor2Break: armor2Type === 'paper',
    isBoss,
    isLeader,
  };

  zombieBehaviorCache.set(zombieId, beh);
  return beh;
}
