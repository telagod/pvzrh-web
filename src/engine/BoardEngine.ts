import { Application, Container, Graphics, Sprite, Text, TextStyle } from 'pixi.js';
import { assets, type AssetProgressCb } from '../assets/AssetLoader';
import { audio } from '../audio/AudioManager';
import { ParticleSystem } from '../render/ParticleSystem';
import { BattleResolution } from '../render/BattleResolution';
import { FogField } from '../render/FogField';
import { attachPixiRecovery, isContextLost } from '../render/pixiRecovery';
import { UnityAnimator } from '../render/UnityAnimator';
import { UnityRigInstance } from '../render/UnityRigInstance';
import { clampDifficulty, getDifficultyInfo } from '../save/difficulty';
import { NORMAL_CARD_IDS, usesPresetCardsOnly } from '../save/plantUnlocks';
import { saveManager } from '../save/SaveManager';
import type {
  ActiveBossHudInfo,
  BoardCallbacks,
  BoardConfig,
  BulletKind,
  ConveyorCardState,
  DeckSlot,
  HudCardState,
  HudSnapshot,
  IzZombieCardState,
  LoadedRig,
  PlantBehavior,
  PlantDef,
  UnlockedToolsState,
  ZombieBehavior,
  ZombieDef,
} from '../types/game';
import { getPlantBehavior, getZombieBehavior } from './BehaviorRegistry';
import { GOLD_POWERS, SILVER_UPGRADES, goldPrice, marigoldCoin, moneyTexture, moneyTextures, usesMoney, withdrawDeposit } from './Marigold';
import { isEmperorNut, isPhoenix, isRoyalMushroom, LightReserve, royalAlly } from './AdvancedPlants';
import { EmperorRolls } from './EmperorRolls';
import { fusionSystem, GIANT_RECIPES, PLANT_UPGRADES, UPGRADE_BASES } from './FusionSystem';
import { fusionRefund, seedCost, type FusionPlan } from './FusionPlans';
import { contactFraction, projectileSize, releaseTimes } from './Projectile';
import { arc, CANNONS } from './Cannon';
import { advanceZombieAction, beginZombieAction, DOLL_INNER, type ZombieAction } from './ZombieActions';
import { EnemyProjectiles, equipmentSprite } from './EnemyProjectiles';
import { mapClientToCanvas, VIEW_H, VIEW_W } from '../utils/viewport';

export { VIEW_H, VIEW_W };
export const WORLD_W = 1400;
export const BOARD_X = 255;
export const CELL_W = 82.7;
export const COLS = 10;
export const UNITY_ENTITY_SCALE = 0.62;

const CAM_X_CHOOSER = 334;
const CAM_X_BATTLE = 135;
const CHERRY_BOMB_ID = 2;
const SPROUT_SECONDS = 15;
const SPORE_COLORS = [0xff7070, 0xffb34b, 0xffec6a, 0x8bff73, 0x61efff, 0x849aff, 0xe384ff];
const CHARM_REVERSION = new Map([[1023, 7], [1024, 9], [1026, 1025], [1157, 25], [1286, 32], [1335, 5], [1394, 18]]);
type StoredPlant = Pick<PlantInstance,
  'plantId' | 'hp' | 'maxHp' | 'wearStage' | 'age' | 'shotsFired' | 'wheatTimer' | 'armTimer' | 'rootTimers' | 'gold'
> & { shellHp?: number };

function storePlant({ plantId, hp, maxHp, wearStage, age, shotsFired, wheatTimer, armTimer, rootTimers, gold }: PlantInstance): StoredPlant {
  return { plantId, hp, maxHp, wearStage, age, shotsFired, wheatTimer, armTimer, rootTimers, gold };
}
const GOLD_BOX_ZOMBIE_ID = 110;
const DUCK_ZOMBIE_IDS = [11, 12, 13];

function izZombieCost(zombieId: number): number {
  return Math.max(0, assets.getZombie(zombieId)?.val ?? 50);
}

export interface TileSlotState {
  row: number;
  col: number;
  base: PlantInstance | null; // LilyPad or FlowerPot
  mains: PlantInstance[]; // one normal plant, or up to three plants with the PuffPlants tag
  pumpkin: PlantInstance | null;
  fly: PlantInstance | null;
  craterTimer: number;
  crater?: Sprite;
  hasGrave: boolean;
}

interface PlantInstance {
  uid: number;
  plantId: number;
  def: PlantDef;
  beh: PlantBehavior;
  row: number;
  col: number;
  slotType: 'base' | 'main' | 'pumpkin' | 'fly';
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  atkTimer: number;
  prodTimer: number;
  prodInterval: number;
  scared: boolean;
  armTimer: number;
  armed: boolean;
  chewTimer: number;
  flashTimer: number;
  burstLeft: number;
  burstSize: number;
  burstTimer: number;
  burstInterval: number;
  age: number;
  wearStage: number;
  sprout?: Graphics;
  shotsFired: number;
  volleyStreak?: number;
  raised?: boolean;
  rootTimers?: number[];
  gold?: { stored: number; cooldown: number; pulses?: number; nextPulse?: number };
  wheatTimer?: number;
  manualShot?: { row: number; col: number; elapsed: number; times: readonly number[]; next: number };
  reloadBar?: Graphics;
  ladder?: { sprite?: Sprite };
  reloadStage?: number;
  frost: number;
  frozenTimer: number;
  specialTimer: number;
  umbrellaTimer?: number;
  rig: UnityRigInstance | null;
  animator: UnityAnimator | null;
  container: Container;
  dead: boolean;
}

interface CherryBlast {
  x: number;
  y: number;
  plant: PlantInstance | null;
  elapsed: number;
  detonateAt: number;
  animator: UnityAnimator | null;
}

interface ZombieInstance {
  hot?: number;
  uid: number;
  zombieId: number;
  def: ZombieDef;
  beh: ZombieBehavior;
  row: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  a1Hp: number;
  a1Max: number;
  a2Hp: number;
  a2Max: number;
  chillTimer: number;
  freezeTimer: number;
  freezePoints: number;
  sporeMask: number;
  allyShotTimer: number;
  lastSpikeUid?: number;
  frostStacks?: number;
  interference?: number;
  submerged?: boolean;
  landing?: number;
  jump?: { start: number; target: number; age: number; duration: number; windup: number; long?: boolean };
  action?: ZombieAction;
  specialCooldown?: number;
  ballsLeft?: number;
  hasThrown?: boolean;
  toss?: { start: number; target: number; age: number; shadow?: Sprite };
  retreating?: boolean;
  butterTimer: number;
  flashTimer: number;
  hypnotized: boolean;
  enraged: boolean;
  hasVaulted: boolean;
  headDropped: boolean;
  dying: boolean;
  dieTimer: number;
  biteTimer: number;
  jackTimer: number;
  speedJitter: number;
  wpIdx?: number;
  rig: UnityRigInstance | null;
  animator: UnityAnimator | null;
  container: Container;
  hpBar: Graphics;
  lastHpBarKey: number;
  removed: boolean;
}

interface BulletInstance {
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  targetX: number;
  targetY: number;
  row: number;
  kind: BulletKind;
  damage: number;
  pierceLeft: number;
  homing: boolean;
  airOnly?: boolean;
  plantId?: number;
  lobbed: boolean;
  ignited: boolean;
  splashRadius: number;
  splashRatio: number;
  chillDur: number;
  freezeDur: number;
  butterDur: number;
  knockbackPx: number;
  charmShot?: PlantBehavior['charmShot'];
  freezePoints: number;
  sporeColor?: number;
  sunDropAmount?: number;
  fromHypnoZombie: boolean;
  goldShot?: ZombieInstance | true;
  manualId?: number;
  fragment?: boolean;
  splitSource?: PlantInstance;
  hitIds?: Set<number>;
  bounce: boolean;
  sprite: Sprite;
  shadow?: Sprite;
  life: number;
}

interface MowerInstance {
  row: number;
  x: number;
  y: number;
  kind: 'lawn' | 'pool' | 'roof';
  isWater: boolean;
  inWater: boolean;
  active: boolean;
  triggered: boolean;
  removed: boolean;
  rig: UnityRigInstance | null;
  animator: UnityAnimator | null;
  container: Container;
}

interface SunInstance {
  uid: number;
  x: number;
  y: number;
  vy: number;
  vx: number;
  targetY: number;
  value: number;
  life: number;
  collecting: boolean;
  collectT: number;
  startX: number;
  startY: number;
  container: Container;
  rig: UnityRigInstance | null;
  animator: UnityAnimator | null;
}

interface VaseInstance {
  uid: number;
  row: number;
  col: number;
  kind: 'plant' | 'mystery' | 'zombie';
  plantId?: number;
  zombieId?: number;
  sunBonus?: number;
  broken: boolean;
  sprite: Sprite;
  container: Container;
}

export class BoardEngine {
  readonly config: BoardConfig;
  private readonly callbacks: BoardCallbacks;
  private readonly hostEl: HTMLElement;

  private app: Application | null = null;
  private cleanupRecovery: (() => void) | null = null;
  private worldContainer = new Container();
  private bgLayer = new Container();
  private tileDecalLayer = new Container();
  private groundLayer = new Container();
  // Changing projectiles and particle geometry should not rebuild every skeletal draw instruction.
  private entityLayer = new Container({ sortableChildren: true, isRenderGroup: true });
  private projectileLayer = new Container();
  private readonly sunEmperors = new Set<PlantInstance>();
  private readonly phoenixWaves: { source: PlantInstance; left: number; delay: number }[] = [];
  private readonly nutRolls = new EmperorRolls<ZombieInstance>(
    this.projectileLayer, z => this.isHostileTargetable(z) && !z.beh.flying && !z.submerged,
    (z, damage, knockbackPx, sun) => {
      this.damageZombie(z, damage, { ignoreShield: true, knockbackPx });
      if (sun) void this.spawnSun(z.x, z.y - 28, z.y + 6, sun);
    });
  private enemyProjectiles = new EnemyProjectiles(this.projectileLayer, (kind, row, col) => {
    if (this.umbrellaBlock(row, col)) return true;
    const tile = this.tileGrid[row][col];
    const target = tile.pumpkin ?? tile.mains.at(-1);
    const x = this.colCenterX(col), y = this.rowGroundY(row) - 30;
    if (kind === 'basketball') {
      if (target) this.damagePlant(target, 60);
      this.particleSys.emitSplat(x, y, 0xe28b2c, 5);
      audio.playSfx('Basketball', 0.52, 100);
    } else {
      if (target?.plantId === 1169) target.hp = target.maxHp;
      else if (target) this.damagePlant(target, 500);
      this.particleSys.emitExplosion(x, y, 46, 'fire');
      audio.playSfx('Explosion', 0.55, 150);
    }
    return false;
  });
  private particleSys = new ParticleSystem();
  private fogLayer = new Container();
  private collectibleLayer = new Container();
  private screenOverlay = new Container();

  private tileGrid: TileSlotState[][] = [];
  private plants: PlantInstance[] = [];
  private zombies: ZombieInstance[] = [];
  private previewZombies: Pick<ZombieInstance, 'rig' | 'animator' | 'container'>[] = [];
  private bullets: BulletInstance[] = [];
  private readonly bulletSprites: Sprite[] = [];
  private readonly rowTargets: ZombieInstance[][] = [];
  private readonly allTargets: ZombieInstance[] = [];
  private readonly plantSnapshot: PlantInstance[] = [];
  private mowers: MowerInstance[] = [];
  private suns: SunInstance[] = [];
  private vases: VaseInstance[] = [];

  private fog?: FogField;
  private fogClearTimer = 0;

  private hoverGraphics = new Graphics();
  private fusionTargets = new Graphics();
  private placementGhost = new Sprite();
  private highlightedId: number | null = null;
  private targetsDirty = false;
  private fortressDefense = 0;
  private highlightedPot = false;
  private readonly craters = new Set<TileSlotState>();
  private readonly endoFlames = new Set<PlantInstance>();
  private wheatPool?: PlantDef[];
  private fusionPreviewLabel: Text;

  private nextUid = 1;
  private camX = CAM_X_CHOOSER;
  private targetCamX = CAM_X_CHOOSER;
  private phase: HudSnapshot['phase'] = 'choosing';

  private sun = 150;
  private deckSlots: (DeckSlot & { original?: DeckSlot })[] = [];
  private readonly pendingCopies = new Map<DeckSlot, { target: PlantInstance; left: number; cost: number }>();
  private cardCooldowns: number[] = [];
  private cardCdScale: number[] = [];
  private selectedCardIndex = -1;
  private potFusionActive = false;
  private aiming: PlantInstance | null = null;
  private timeStopActive = false;
  private shovelActive = false;
  private gloveActive = false;
  private gloveMode: 'plant' | 'zombie' = 'plant';
  private gloveCooldownLeft = 0;
  private gloveHeldPlant: StoredPlant | null = null;
  private gloveHeldZombie: ZombieInstance | null = null;
  private hammerActive = false;
  private hammerCooldownLeft = 0;
  private wheelbarrowActive = false;
  private wheelbarrowCooldownLeft = 0;
  private wheelbarrowStored: StoredPlant | null = null;
  private fertilizerActive = false;
  private goldActive = false;
  private money = 3000;
  private readonly lightReserve = new LightReserve();
  private goldSunRefunded = 0;
  private readonly moneyPlants = new Set<PlantInstance>();
  private fertilizerCharges = 1;
  private fertilizerTimer = 70;

  private towerPathOverlay = new Graphics();
  private warmthOverlay = new Graphics();
  private warmthOverlayDirty = false;
  private fxOverlayLayer = new Container();
  private fadingEffects: { view: Graphics | Sprite; life: number; maxLife: number }[] = [];
  private cherryBlasts: CherryBlast[] = [];
  private graveSprites = new Map<string, Sprite>();
  private towerRoadCells = new Set<string>();
  private towerLivesLeft = 10;
  private towerLivesMax = 10;
  private maliangInk = 100;

  private speed: 1 | 2 | 3 = 1;
  private autoCollect = false;

  private conveyorCards: ConveyorCardState[] = [];
  private conveyorTimer = 1.2;
  private conveyorPool: number[] = [];

  private endlessRound = 1;
  private endlessTotalWavesCleared = 0;

  private izBrains: { row: number; hp: number; eaten: boolean; sprite: Sprite }[] = [];
  private izOverlay = new Graphics();
  private izZombieIds: number[] = [];
  private izStallTimer = 0;

  private currentWave = 0;
  private waveTimer = 0;
  private waveBudgetRemaining = 0;
  private waveSpawnCooldown = 0;
  private currentWaveIsHuge = false;
  private readonly openingPressure: number[] = [];
  private pendingZombieSpawns = 0;
  private skySunTimer = 5.5;
  private totalSpawnedZombies = 0;
  private kills = 0;
  private fusions = 0;
  private rushes = 0;
  private elapsedSec = 0;

  private bannerText: string | null = null;
  private introTimer = 0;
  private bannerOverlaySprite: Sprite | null = null;
  private hugeWaveTimer = 0;
  private finalWaveTimer = 0;
  private hudEmitAcc = 0;

  private hoverTile: { row: number; col: number } | null = null;
  private destroyed = false;

  private readonly rows: number;
  private readonly cols: number;
  private readonly cellW: number;
  private readonly rowY0: number;
  private readonly cellH: number;
  private readonly unlockedTools: UnlockedToolsState;

  constructor(hostEl: HTMLElement, config: BoardConfig, callbacks: BoardCallbacks) {
    this.hostEl = hostEl;
    this.config = config;
    this.callbacks = callbacks;
    this.sun = config.initialSun;
    this.autoCollect = saveManager.current.autoCollect;
    this.unlockedTools = saveManager.getUnlockedTools(config);
    this.fertilizerCharges = this.unlockedTools.fertilizer ? (config.mode === 'sandbox' ? 9 : 1) : 0;
    if (config.towerConfig) {
      this.towerLivesLeft = config.towerConfig.maxLives;
      this.towerLivesMax = config.towerConfig.maxLives;
    }

    this.rows = config.scene.rows || 5;
    const wide = config.mode === 'explore' && config.prePlants.some(p =>
      p.theColumn + (this.isDoublePlant(p.thePlantType) ? 2 : 1) > 9);
    this.cols = config.mode === 'iz' || wide ? 10 : 9;
    this.cellW = this.cols === 10 ? 74 : 82;
    // Leave room for both the seed tray and the wave controls. Pointer
    // picking, hover feedback, fog and entities all use this same grid.
    this.rowY0 = this.rows >= 6 ? 90 : 88;
    this.cellH = this.rows >= 6 ? 78 : 94;

    if (config.conveyorMode) {
      const pool = (config.presetCards?.length ? config.presetCards : [0, 1, 2, 3, 13, 18]).filter((id) =>
        Boolean(assets.getPlant(id)),
      );
      this.conveyorPool = pool.length > 0 ? pool : [0, 2, 3, 13];
    }
    if (config.mode === 'iz' && config.izConfig) {
      const avail = Array.from(
        new Set(config.izConfig.availableZombies.filter((id) => Boolean(assets.getZombie(id)))),
      );
      this.izZombieIds = avail.length > 0 ? avail : [0, 2, 4];
    }

    for (let r = 0; r < this.rows; r++) {
      this.rowTargets.push([]);
      this.openingPressure.push(0);
      const rowArr: TileSlotState[] = [];
      for (let c = 0; c < this.cols; c++) {
        rowArr.push({
          row: r,
          col: c,
          base: null,
          mains: [],
          pumpkin: null,
          fly: null,
          craterTimer: 0,
          hasGrave: false,
        });
      }
      this.tileGrid.push(rowArr);
    }

    this.fusionPreviewLabel = new Text({
      text: '',
      style: new TextStyle({
        fontSize: 15,
        fontWeight: 'bold',
        fill: 0xfef08a,
        stroke: { color: 0x3c2109, width: 4 },
      }),
    });
    this.fusionPreviewLabel.anchor.set(0.5, 1);
    this.fusionPreviewLabel.visible = false;
    this.placementGhost.anchor.set(0.5, 1);
    this.placementGhost.visible = false;
    this.placementGhost.alpha = 0.62;
  }

  async init(
    initialDeck: (number | DeckSlot)[],
    skipSeedChooser = false,
    onProgress?: AssetProgressCb,
  ): Promise<void> {
    if (this.destroyed) return;
    onProgress?.(0.04, '正在初始化战斗画布...');

    const app = new Application();
    const quality = new BattleResolution(Math.min(2, Math.max(1, window.devicePixelRatio || 1)));
    await app.init({
      width: VIEW_W,
      height: VIEW_H,
      backgroundColor: 0x0b1220,
      antialias: false,
      preference: 'webgl',
      autoStart: false,
      autoDensity: true,
      gcActive: false,
      resolution: quality.current,
    });

    if (this.destroyed) {
      app.destroy({ removeView: true }, { children: true, texture: false, textureSource: false });
      return;
    }

    this.app = app;
    let ready = false;
    const shouldTick = () => ready && this.phase !== 'paused' && this.phase !== 'won' && this.phase !== 'lost';
    this.cleanupRecovery = attachPixiRecovery(app, shouldTick);
    app.canvas.style.width = '100%';
    app.canvas.style.height = '100%';
    app.canvas.style.display = 'block';
    app.canvas.style.touchAction = 'none';
    this.hostEl.appendChild(app.canvas);

    this.worldContainer.addChild(
      this.bgLayer,
      this.tileDecalLayer,
      this.groundLayer,
      this.entityLayer,
      this.projectileLayer,
      this.particleSys.view,
      this.fxOverlayLayer,
      this.fogLayer,
      this.collectibleLayer,
    );
    app.stage.addChild(this.worldContainer, this.screenOverlay);

    this.tileDecalLayer.addChild(
      this.towerPathOverlay,
      this.warmthOverlay,
      this.izOverlay,
      this.fusionTargets,
      this.hoverGraphics,
      this.placementGhost,
    );
    this.worldContainer.addChild(this.fusionPreviewLabel);

    const deckIds = initialDeck.map((d) => (typeof d === 'number' ? d : d.plantId));
    const preloadPlants = new Set<number>([
      ...deckIds,
      ...this.conveyorPool,
      ...this.config.prePlants.map((p) => p.thePlantType),
      ...(this.config.izConfig?.plants.map((p) => p.thePlantType) ?? []),
      ...(this.config.vasebreakerConfig?.vases
        .map((v) => v.plantId)
        .filter((id): id is number => id !== undefined) ?? []),
    ]);
    if (this.config.mode === 'iz') {
      preloadPlants.add(12);
    }
    const needGraves = this.shouldSpawnGraves();
    const preloadZombies = new Set<number>([
      ...this.config.allowedZombies,
      ...this.izZombieIds,
      ...(this.config.vasebreakerConfig?.vases
        .map((v) => v.zombieId)
        .filter((id): id is number => id !== undefined) ?? []),
    ]);
    if (preloadZombies.has(35) || preloadZombies.has(36)) preloadZombies.add(37);
    for (const [outer, inner] of DOLL_INNER) if (preloadZombies.has(outer)) preloadZombies.add(inner);
    if (
      this.config.mode !== 'iz' &&
      this.config.mode !== 'vasebreaker' &&
      this.config.mode !== 'tower' &&
      assets.getZombie(1)
    ) {
      preloadZombies.add(1);
    }
    const visiblePortraitPlantIds = !skipSeedChooser
      ? Array.from(
          new Set<number>([
            ...deckIds,
            ...(this.config.presetCards ?? []),
            ...NORMAL_CARD_IDS.filter((id) => saveManager.isPlantUnlocked(id, this.config)).slice(0, 16),
          ]),
        )
      : [];

    await assets.preloadLevelEntryAssets({
      config: this.config,
      initialPlantIds: [...preloadPlants],
      zombieIds: [...preloadZombies],
      skipSeedChooser,
      needGraves,
      visiblePortraitPlantIds,
      unlockedTools: this.unlockedTools,
      onProgress: (r, detail, countText) => onProgress?.(0.08 + r * 0.82, detail, countText),
    });
    if (this.destroyed) return;

    onProgress?.(0.92, '正在布置草坪与场景道具...');
    this.buildBackgroundAndFog();
    if (this.config.towerConfig) {
      this.buildTowerPathOverlay();
    }
    if (this.config.mode === 'iz') {
      this.buildIzBoardOverlay();
    } else if (this.config.mode !== 'vasebreaker' && this.config.mode !== 'tower') {
      await this.buildMowers();
    }
    await this.spawnPrePlants();
    if (needGraves) {
      this.buildGraves();
    }
    if (this.config.vasebreakerConfig) {
      this.buildVases();
    }
    this.setDeckSlots(initialDeck.map((d) => (typeof d === 'number' ? { plantId: d } : d)));

    this.bindInput(app.canvas);

    if (skipSeedChooser) {
      this.phase = 'playing';
      this.camX = CAM_X_BATTLE;
      this.targetCamX = CAM_X_BATTLE;
      this.waveTimer = Math.min(this.config.firstWaveDelay, 12);
      if (this.config.conveyorMode && !this.config.vasebreakerConfig && this.conveyorPool.length > 0) {
        this.pushConveyorCard(0.0);
        this.pushConveyorCard(0.14);
        this.conveyorTimer = Math.max(2.0, this.config.conveyorInterval || 5.0);
      }
      void audio.playBgm(this.config.scene.bgm || 'Day');
    } else {
      onProgress?.(0.96, '正在布置预览僵尸...');
      this.phase = 'choosing';
      this.camX = CAM_X_CHOOSER;
      this.targetCamX = CAM_X_CHOOSER;
      await this.spawnPreviewZombies();
      void audio.playBgm(this.config.scene.bgm || 'Day');
    }
    if (this.destroyed) return;
    this.worldContainer.position.set(-this.camX, 0);
    app.render();

    app.ticker.add((ticker) => {
      if (this.phase === 'playing' && quality.sample(ticker.elapsedMS)) {
        app.renderer.resize(VIEW_W, VIEW_H, quality.current);
        // autoDensity updates the inline dimensions when the store changes.
        app.canvas.style.width = '100%';
        app.canvas.style.height = '100%';
      }
      const dt = Math.min(0.05, ticker.deltaMS / 1000);
      this.tick(dt);
    });
    ready = true;
    if (shouldTick() && !isContextLost(app)) app.ticker.start();

    this.emitHud();
    onProgress?.(1, '关卡加载完成');
  }

  private buildBackgroundAndFog(): void {
    const bgTex = assets.getCachedTexture(`assets/bg/${this.config.scene.bg}`);
    if (bgTex) {
      const sp = new Sprite(bgTex);
      sp.width = WORLD_W;
      sp.height = VIEW_H;
      if (this.rows === 6 && this.config.scene.waterRows.length) {
        // Keep the painted waterline on the two lane boundaries. Reuse the
        // bank texture below the last lane without creating a second atlas.
        sp.height = Math.round(VIEW_H * this.cellH / 82);
        sp.y = Math.round(this.rowY0 - 108 * this.cellH / 82);
        const bank = new Sprite(bgTex);
        bank.scale.set(sp.scale.x, -sp.scale.y);
        bank.y = sp.y + 2 * sp.height;
        this.bgLayer.addChild(bank);
      }
      this.bgLayer.addChild(sp);
    }

    if (this.config.scene.fog) {
      const fogTex =
        assets.getCachedTexture('assets/bg/fog_1680x190.webp') ||
        assets.getCachedTexture('assets/ui/cloud.webp');
      if (fogTex) {
        this.fog = new FogField(this.fogLayer, fogTex, this.rows, this.cols, BOARD_X, this.rowY0, this.cellW, this.cellH);
      }
    }
  }

  private async buildMowers(): Promise<void> {
    if (this.config.mode === 'explore' && this.config.prePlants.length > 0 && this.config.conveyorMode) {
      return;
    }
    const waterRows = new Set(this.config.scene.waterRows);
    const isRoof = Boolean(this.config.scene.roof);
    const rowKinds: ('lawn' | 'pool' | 'roof')[] = [];
    for (let r = 0; r < this.rows; r++) {
      rowKinds.push(waterRows.has(r) ? 'pool' : isRoof ? 'roof' : 'lawn');
    }

    const needLawn = rowKinds.includes('lawn');
    const needPool = rowKinds.includes('pool');
    const needRoof = rowKinds.includes('roof');
    const [lawnRig, poolRig, roofRig] = await Promise.all([
      needLawn ? assets.loadCommonRig('mower_lawn') : Promise.resolve(null),
      needPool ? assets.loadCommonRig('mower_pool') : Promise.resolve(null),
      needRoof ? assets.loadCommonRig('mower_roof') : Promise.resolve(null),
    ]);

    for (let r = 0; r < this.rows; r++) {
      const kind = rowKinds[r];
      const isW = kind === 'pool';
      const rigData = kind === 'pool' ? (poolRig ?? lawnRig) : kind === 'roof' ? (roofRig ?? lawnRig) : lawnRig;
      const container = new Container();
      const x = BOARD_X - 32;
      const y = this.rowGroundY(r);
      container.position.set(x, y);
      container.scale.set(kind === 'pool' ? 0.66 : 0.56);
      this.groundLayer.addChild(container);

      let rig: UnityRigInstance | null = null;
      let animator: UnityAnimator | null = null;
      if (rigData) {
        rig = new UnityRigInstance(rigData);
        container.addChild(rig.container);
        if (kind !== 'lawn') {
          animator = new UnityAnimator(rig, 'idle_land');
        }
      }

      this.mowers.push({
        row: r,
        x,
        y,
        kind,
        isWater: isW,
        inWater: false,
        active: true,
        triggered: false,
        removed: false,
        rig,
        animator,
        container,
      });
    }
  }

  private buildIzBoardOverlay(): void {
    const iz = this.config.izConfig;
    if (!iz) return;
    const redX = BOARD_X + iz.redlineColumn * this.cellW;
    const topY = this.rowY0;
    const botY = this.rowY0 + this.rows * this.cellH;

    this.izOverlay.clear();
    this.izOverlay
      .rect(redX - 2, topY, 4, botY - topY)
      .fill({ color: 0xef4444, alpha: 0.78 });
    for (let y = topY; y < botY; y += 16) {
      this.izOverlay
        .rect(redX - 1, y, 2, 10)
        .fill({ color: 0xfecaca, alpha: 0.92 });
    }

    const brainTex = assets.getCachedTexture('assets/ui/brain.webp');
    this.izBrains = [];
    for (let r = 0; r < this.rows; r++) {
      const sp = new Sprite(brainTex);
      sp.anchor.set(0.5);
      sp.position.set(BOARD_X - 26, this.rowGroundY(r) - 26);
      sp.width = 40;
      sp.height = 40;
      this.groundLayer.addChild(sp);
      this.izBrains.push({ row: r, hp: 160, eaten: false, sprite: sp });
    }
  }

  private pushConveyorCard(initialProgress = 0.96): void {
    if (this.conveyorCards.length >= 10 || this.conveyorPool.length === 0) return;
    const pid = this.conveyorPool[Math.floor(Math.random() * this.conveyorPool.length)];
    this.conveyorCards.push({
      uid: this.nextUid++,
      plantId: pid,
      progress: initialProgress,
    });
  }

  private async spawnPrePlants(): Promise<void> {
    if (this.config.mode === 'iz' && this.config.izConfig) {
      const layerPriority = (pid: number): number => {
        const layer = assets.getPlant(pid)?.layer;
        if (layer === 'Pot' || layer === 'Lily') return 0;
        if (layer === 'Pumpkin') return 2;
        return 1;
      };
      const sorted = [...this.config.izConfig.plants].sort(
        (a, b) => layerPriority(a.thePlantType) - layerPriority(b.thePlantType),
      );
      const waterRows = this.config.scene.waterRows;
      for (const pp of sorted) {
        const width = this.isDoublePlant(pp.thePlantType) ? 2 : 1;
        const col = Math.max(0, Math.min(this.cols - width, pp.thePlantColumn));
        const row = Math.max(0, Math.min(this.rows - 1, pp.thePlantRow));
        const slot = this.tileGrid[row]?.[col];
        if (slot && waterRows.includes(row) && !slot.base && pp.theLilyType >= 0) {
          const lilyId = assets.getPlant(pp.theLilyType)?.layer === 'Lily' ? pp.theLilyType : 12;
          await this.placePlant(lilyId, row, col, { skipEntryEffect: true, slotType: 'base' });
        }
        await this.placePlant(pp.thePlantType, row, col, { skipEntryEffect: true, hp: pp.thePlantHealth });
      }
      return;
    }

    for (const pp of this.config.prePlants) {
      const width = this.isDoublePlant(pp.thePlantType) ? 2 : 1;
      const col = Math.max(0, Math.min(this.cols - width, pp.theColumn));
      const row = Math.max(0, Math.min(this.rows - 1, pp.theRow));
      if (pp.thePlantType === 256 && this.config.mode === 'explore') {
        const pool = this.presentPool(row, col);
        if (!pool.length) continue;
        const id = pool[Math.floor(Math.random() * pool.length)];
        const action = this.previewTileAction(id, row, col);
        if (action?.mode === 'fuse') {
          this.destroyPlantInstance(action.existing);
          await this.placePlant(action.resultId, row, action.existing.col, { skipEntryEffect: true });
        } else if (action?.mode === 'place') await this.placePlant(id, row, col, { skipEntryEffect: true });
        continue;
      }
      await this.placePlant(pp.thePlantType, row, col, { skipEntryEffect: true });
    }
  }

  private async spawnPreviewZombies(): Promise<void> {
    this.clearPreviewZombies();
    const pool = this.config.allowedZombies.length ? [...new Set(this.config.allowedZombies)] : [0, 2, 4];
    const count = Math.min(10, Math.max(5, pool.length));
    for (let i = 0; i < count; i++) {
      const zid = pool[i % pool.length];
      const rigData = await assets.loadZombieRig(zid);
      const url = !rigData && assets.getZombiePortraitUrl(zid);
      const portrait = url && await assets.loadTexture(url);
      if (this.destroyed || this.phase !== 'choosing') return;
      if (!rigData && !portrait) continue;
      const container = new Container();
      const rig = rigData ? new UnityRigInstance(rigData) : null;
      const animator = rig ? new UnityAnimator(rig, rigData?.data.clips.idle ? 'idle' : 'walk') : null;
      if (rig) container.addChild(rig.container);
      else if (portrait) container.addChild(new Sprite(portrait));
      this.previewZombies.push({ container, rig, animator });
    }

    // Use actual animated silhouettes, including off-center carts and tall
    // balloons. Keep the chooser, difficulty controls and goal strip clear.
    for (let side = 0; side < 2; side++) {
      const group = this.previewZombies.filter((_, i) => i % 2 === side).map(({ container }) => {
        const box = container.getLocalBounds();
        const scale = Math.min(UNITY_ENTITY_SCALE, 138 / Math.max(1, box.width));
        return { container, box, scale };
      });
      if (!group.length) continue;
      const height = group.reduce((total, item) => total + item.box.height * item.scale, 0);
      const fit = Math.min(1, (438 - 4 * (group.length - 1)) / Math.max(1, height));
      const gap = (438 - height * fit) / group.length;
      let top = 81 + gap / 2;
      for (const [index, { container, box, scale }] of group.entries()) {
        const size = scale * fit;
        const variation = Math.min(19, (138 - size * box.width) * 0.35) * (index % 2 ? 1 : -1);
        const x = CAM_X_CHOOSER + 825 + side * 146 + variation;
        container.scale.set(size);
        container.position.set(x - size * (box.x + box.width / 2), top - size * box.y);
        top += box.height * size + gap;
        container.zIndex = top;
        this.entityLayer.addChild(container);
      }
    }
  }

  private clearPreviewZombies(): void {
    for (const pz of this.previewZombies) {
      pz.rig?.destroy();
      pz.container.destroy({ children: true });
    }
    this.previewZombies.length = 0;
  }

  private shouldSpawnGraves(): boolean {
    if (
      this.config.mode === 'iz' ||
      this.config.mode === 'vasebreaker' ||
      this.config.mode === 'tower' ||
      this.config.mode === 'sandbox'
    ) {
      return false;
    }
    if (this.config.enableGraves !== undefined) return this.config.enableGraves;
    return Boolean((this.config.scene.night || this.config.scene.fog) && !this.config.scene.snow);
  }

  private buildGraves(): void {
    const candidates: { row: number; col: number }[] = [];
    for (let r = 0; r < this.rows; r++) {
      if (this.config.scene.waterRows.includes(r)) continue;
      for (let c = 5; c < this.cols; c++) {
        const slot = this.tileGrid[r]?.[c];
        if (!slot || slot.base || slot.mains.length > 0 || slot.hasGrave) continue;
        candidates.push({ row: r, col: c });
      }
    }
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    // A pile of four armoured grave spawns in the same lane could decide
    // an otherwise solid night opening. Spread them across the land lanes.
    const chosen = this.config.adventureIndex && this.config.difficulty <= 3
      ? Array.from(new Map(candidates.map(pos => [pos.row, pos])).values()).slice(0, 4)
      : candidates.slice(0, 4);
    chosen.forEach((pos, idx) => {
      const slot = this.tileGrid[pos.row][pos.col];
      slot.hasGrave = true;
      const tex =
        assets.getCachedTexture(`assets/ui/modes/grave_${idx % 4}.webp`) ||
        assets.getCachedTexture('assets/ui/modes/grave_0.webp');
      if (!tex) return;
      const sp = new Sprite(tex);
      sp.anchor.set(0.5, 0.92);
      const x = this.colCenterX(pos.col);
      const y = this.rowGroundY(pos.row);
      sp.position.set(x, y);
      sp.width = 72;
      sp.height = 76;
      sp.zIndex = y;
      this.entityLayer.addChild(sp);
      this.graveSprites.set(`${pos.row}|${pos.col}`, sp);
    });
  }

  private clearGraveAt(row: number, col: number): void {
    const key = `${row}|${col}`;
    const slot = this.tileGrid[row]?.[col];
    if (slot) slot.hasGrave = false;
    const sp = this.graveSprites.get(key);
    if (sp) {
      sp.destroy();
      this.graveSprites.delete(key);
    }
  }

  private buildTowerPathOverlay(): void {
    const wps = this.config.towerConfig?.waypoints ?? [];
    if (wps.length < 2) return;
    this.towerRoadCells.clear();

    for (let i = 0; i < wps.length - 1; i++) {
      const a = wps[i];
      const b = wps[i + 1];
      let r = a.row;
      let c = a.col;
      this.towerRoadCells.add(`${r}|${c}`);
      while (r !== b.row || c !== b.col) {
        if (r !== b.row) r += Math.sign(b.row - r);
        else if (c !== b.col) c += Math.sign(b.col - c);
        this.towerRoadCells.add(`${r}|${c}`);
      }
    }

    const g = this.towerPathOverlay;
    g.clear();
    for (const key of this.towerRoadCells) {
      const [rs, cs] = key.split('|');
      const r = Number(rs);
      const c = Number(cs);
      const x0 = BOARD_X + c * this.cellW;
      const y0 = this.rowY0 + r * this.cellH;
      g.roundRect(x0 + 4, y0 + 4, this.cellW - 8, this.cellH - 8, 10)
        .fill({ color: 0x78553a, alpha: 0.72 })
        .stroke({ width: 2.5, color: 0xd6b08c, alpha: 0.85 });
      g.circle(x0 + this.cellW * 0.5, y0 + this.cellH * 0.5, 5).fill({ color: 0xfde68a, alpha: 0.35 });
    }

    // Spawn & Base markers
    const startWp = wps[0];
    const endWp = wps[wps.length - 1];
    g.circle(this.colCenterX(startWp.col), this.rowGroundY(startWp.row) - this.cellH * 0.4, 20)
      .fill({ color: 0xef4444, alpha: 0.45 })
      .stroke({ width: 3, color: 0xfca5a5, alpha: 0.9 });
    g.circle(this.colCenterX(endWp.col), this.rowGroundY(endWp.row) - this.cellH * 0.4, 22)
      .fill({ color: 0x3b82f6, alpha: 0.5 })
      .stroke({ width: 3, color: 0x93c5fd, alpha: 0.95 });

    // Subtle bush/tree props off road
    const bushTex = assets.getCachedTexture('assets/ui/modes/tower_bush.webp');
    if (bushTex) {
      const props = [
        { r: 0, c: 0 },
        { r: this.rows - 1, c: 8 },
      ];
      for (const pr of props) {
        if (this.towerRoadCells.has(`${pr.r}|${pr.c}`)) continue;
        const sp = new Sprite(bushTex);
        sp.anchor.set(0.5, 0.9);
        sp.position.set(this.colCenterX(pr.c) - 18, this.rowGroundY(pr.r) - 6);
        sp.width = 48;
        sp.height = 48;
        sp.alpha = 0.82;
        this.groundLayer.addChild(sp);
      }
    }
  }

  private getEffectiveSlotCost(slotIdx: number): number {
    const slot = this.deckSlots[slotIdx];
    if (slot?.original) return 0;
    return slot ? seedCost(slot, this.config) : 100;
  }

  private getEffectiveCardCd(plantId: number): number {
    if (this.config.zeroCooldown) return 0;
    const p = assets.getPlant(plantId);
    const baseCd = Math.max(1.5, p?.cd ?? 7.5);
    const cdMult = this.config.modifiers?.cardCdMult ?? 1;
    return Math.max(0.5, baseCd * cdMult);
  }

  private computePlantDamage(baseDamage: number, x?: number, y?: number): number {
    const dmgMult = this.config.modifiers?.plantDmgMult ?? 1;
    let out = Math.round(baseDamage * dmgMult);
    const critChance = this.config.modifiers?.critChance ?? 0;
    if (critChance > 0 && Math.random() < critChance) {
      out = Math.round(out * 1.75);
      if (x !== undefined && y !== undefined) {
        this.particleSys.emitSunSparkle(x, y - 24);
      }
    }
    return Math.max(1, out);
  }

  private applyLifesteal(dealt: number): void {
    const ratio = this.config.modifiers?.plantLifestealRatio ?? 0;
    if (ratio <= 0 || this.plants.length === 0) return;
    let lowest: PlantInstance | null = null;
    for (const p of this.plants) {
      if (!p.dead && p.hp < p.maxHp) {
        if (!lowest || p.hp / p.maxHp < lowest.hp / lowest.maxHp) lowest = p;
      }
    }
    if (lowest) {
      lowest.hp = Math.min(lowest.maxHp, lowest.hp + Math.min(120, Math.round(dealt * ratio * 0.25)));
    }
  }

  summonMaLiangPlant(plantId: number, inkCost = 35): boolean {
    if (!this.config.maliangMode || this.phase !== 'playing') return false;
    if (this.maliangInk < inkCost || this.conveyorCards.length >= 12) {
      audio.playSfx('Buzzer', 0.7, 100);
      return false;
    }
    this.maliangInk = Math.max(0, this.maliangInk - inkCost);
    this.conveyorCards.push({
      uid: this.nextUid++,
      plantId,
      progress: 0.96,
    });
    void assets.loadPlantRig(plantId);
    audio.playSfx(['Chime', 'Prize'], 0.85, 50);
    this.emitHud();
    return true;
  }

  private buildVases(): void {
    const specs = this.config.vasebreakerConfig?.vases ?? [];
    for (const v of specs) {
      if (v.row < 0 || v.row >= this.rows || v.col < 0 || v.col >= this.cols) continue;
      const texPath =
        v.kind === 'plant'
          ? 'assets/ui/modes/scary_pot_3.webp'
          : v.kind === 'zombie'
            ? 'assets/ui/modes/scary_pot_4.webp'
            : 'assets/ui/modes/scary_pot_0.webp';
      const tex =
        assets.getCachedTexture(texPath) || assets.getCachedTexture('assets/ui/modes/scary_pot_0.webp');
      const container = new Container();
      const x = this.colCenterX(v.col);
      const y = this.rowGroundY(v.row);
      container.position.set(x, y);
      container.zIndex = y + 1;

      const shadow = new Graphics();
      shadow.ellipse(0, -2, 24, 9).fill({ color: 0x000000, alpha: 0.34 });
      container.addChild(shadow);

      const sp = new Sprite(tex);
      sp.anchor.set(0.5, 0.92);
      sp.scale.set(0.76);
      container.addChild(sp);

      this.entityLayer.addChild(container);
      this.vases.push({
        uid: this.nextUid++,
        row: v.row,
        col: v.col,
        kind: v.kind,
        plantId: v.plantId,
        zombieId: v.zombieId,
        sunBonus: v.sunBonus,
        broken: false,
        sprite: sp,
        container,
      });
    }
  }

  private getUnbrokenVaseAt(row: number, col: number): VaseInstance | undefined {
    return this.vases.find((v) => !v.broken && v.row === row && v.col === col);
  }

  private smashVase(vase: VaseInstance, isChain = false): void {
    if (vase.broken || this.destroyed) return;
    vase.broken = true;
    vase.container.destroy({ children: true });

    const x = this.colCenterX(vase.col);
    const y = this.rowGroundY(vase.row);
    audio.playSfx(['VaseBreaking', 'Ceramic'], 0.9, 45);
    const tint = vase.kind === 'plant' ? 0x4ade80 : vase.kind === 'zombie' ? 0x991b1b : 0xb45309;
    this.particleSys.emitArmorDrop(x, y - 26, tint);

    if (vase.plantId !== undefined && this.conveyorCards.length < 12) {
      this.conveyorCards.push({
        uid: this.nextUid++,
        plantId: vase.plantId,
        progress: 0.96,
      });
      void assets.loadPlantRig(vase.plantId);
    }
    if (vase.zombieId !== undefined) {
      void this.spawnZombieAt(vase.zombieId, vase.row, x);
    }
    if (vase.sunBonus && vase.sunBonus > 0) {
      void this.spawnSun(x, y - 28, y + 6, vase.sunBonus);
    }

    if (!isChain && this.config.vasebreakerConfig?.chainReaction) {
      const dirs = [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ];
      for (const [dr, dc] of dirs) {
        const adj = this.getUnbrokenVaseAt(vase.row + dr, vase.col + dc);
        if (adj) {
          setTimeout(() => {
            if (!this.destroyed && this.phase === 'playing' && !adj.broken) {
              this.smashVase(adj, true);
            }
          }, 180);
          break;
        }
      }
    }

    this.emitHud();
  }

  setDeck(plantIds: number[]): void {
    this.setDeckSlots(plantIds.map((plantId) => ({ plantId })));
  }

  setDeckSlots(slots: DeckSlot[]): void {
    this.pendingCopies.clear();
    const allowed = usesPresetCardsOnly(this.config)
      ? slots.filter(({ plantId }) => saveManager.isPlantUnlocked(plantId, this.config))
      : slots;
    this.deckSlots = allowed.map((s) => ({ ...s }));
    this.cardCooldowns = this.deckSlots.map(() => 0);
    this.cardCdScale = this.deckSlots.map(() => 1);
    for (const s of this.deckSlots) {
      void assets.loadPlantRig(s.plantId);
    }
    this.emitHud();
  }

  startBattle(): void {
    if (this.phase !== 'choosing') return;
    audio.unlock();
    this.phase = 'intro';
    this.targetCamX = CAM_X_BATTLE;
    this.introTimer = 0;
    this.waveTimer = this.config.firstWaveDelay;
    this.cardCooldowns.fill(0);
    audio.playSfx('ReadySetPlant', 0.9, 100);
    this.emitHud();
  }

  setSelectedCard(idx: number): void {
    if (this.phase !== 'playing') return;
    if (this.gloveHeldPlant || this.gloveHeldZombie) {
      this.callbacks.onHint?.('先放下手套里的单位');
      return;
    }
    if (idx === this.selectedCardIndex) {
      this.clearToolSelections();
      this.emitHud();
      return;
    }

    if (this.config.mode === 'iz') {
      const zid = this.izZombieIds[idx];
      if (zid === undefined) return;
      const cost = izZombieCost(zid);
      if (this.sun < cost) {
        this.callbacks.onHint?.(`还差 ${Math.ceil(cost - this.sun)} 阳光`);
        audio.playSfx('Buzzer', 0.65, 200);
        return;
      }
      this.selectedCardIndex = idx;
      audio.playSfx('SeedLift', 0.75, 40);
      this.emitHud();
      return;
    }

    if (this.config.conveyorMode || this.config.maliangMode) {
      if (idx >= 0 && idx < this.conveyorCards.length) {
        if (this.pendingCopies.has(this.conveyorCards[idx])) {
          this.callbacks.onHint?.('模仿者正在变身');
          return;
        }
        this.clearToolSelections();
        this.selectedCardIndex = idx;
        audio.playSfx('SeedLift', 0.75, 40);
      }
      this.emitHud();
      return;
    }

    if (idx >= 0 && idx < this.deckSlots.length) {
      if (this.pendingCopies.has(this.deckSlots[idx])) {
        this.callbacks.onHint?.('模仿者正在变身');
        return;
      }
      const cd = this.cardCooldowns[idx] ?? 0;
      const cost = this.getEffectiveSlotCost(idx);
      if (cd > 0.05) {
        this.callbacks.onHint?.(`这张卡还需冷却 ${Math.ceil(cd)} 秒`);
        audio.playSfx('Buzzer', 0.65, 200);
        return;
      }
      if (!this.config.infiniteSun && this.sun < cost) {
        this.callbacks.onHint?.(`还差 ${Math.ceil(cost - this.sun)} 阳光`);
        audio.playSfx('Buzzer', 0.65, 200);
        return;
      }
      this.clearToolSelections();
      this.selectedCardIndex = idx;
      audio.playSfx('SeedLift', 0.75, 40);
    }
    this.emitHud();
  }

  private clearToolSelections(): void {
    this.goldActive = false;
    this.potFusionActive = false;
    this.aiming = null;
    this.selectedCardIndex = -1;
    this.shovelActive = false;
    this.hammerActive = false;
    this.wheelbarrowActive = false;
    this.fertilizerActive = false;
    if (!this.gloveHeldPlant && !this.gloveHeldZombie) {
      this.gloveActive = false;
    }
  }

  private activePlantId(): number | null {
    if (this.config.mode === 'iz') return null;
    if (this.wheelbarrowActive) return this.wheelbarrowStored?.plantId ?? null;
    if (this.gloveActive) return this.gloveHeldPlant?.plantId ?? null;
    if (this.selectedCardIndex < 0) return null;
    const cards = this.config.conveyorMode || this.config.maliangMode ? this.conveyorCards : this.deckSlots;
    return cards[this.selectedCardIndex]?.plantId ?? null;
  }

  private canTargetPot(): boolean {
    const id = this.activePlantId();
    return id !== null && fusionSystem.canFuse(27, id) &&
      (this.potFusionActive || Boolean(this.config.scene.roof) || this.plants.some(p => p.plantId === 27 && !p.dead));
  }

  /** Re-evaluate from the lawn, so shoveling or losing an ingredient rolls the guide back. */
  nextFusionStep(plan: FusionPlan): number {
    let base = plan.seeds[0];
    let next = 0;
    if (plan.cornPair) {
      base = 1120;
      for (const p of this.plants) {
        if (p.plantId !== 28 || p.dead) continue;
        if (this.cornPair(p.row, p.col) &&
            (plan.fertilizerStep !== 2 || this.fertilizerUpgrade(this.tileGrid[p.row][p.col]) === 1120)) {
          next = 2;
          break;
        }
        next = 1;
      }
    }
    for (let i = plan.cornPair ? 3 : 1; i < plan.seeds.length; i++) {
      const incoming = plan.seeds[i];
      const result = fusionSystem.getFusionResult(base, incoming);
      if (result === null) break;
      for (const p of this.plants) {
        if (p.plantId !== base || p.dead) continue;
        if (i === plan.fertilizerStep && this.fertilizerUpgrade(this.tileGrid[p.row][p.col]) !== incoming) continue;
        if (base !== 27) {
          const action = this.previewTileAction(incoming, p.row, p.col);
          if (action?.mode !== 'fuse' || action.resultId !== result) continue;
        }
        next = i;
        break;
      }
      base = result;
    }
    return next;
  }

  togglePotFusion(): void {
    if (this.phase !== 'playing' || !this.canTargetPot()) return;
    this.potFusionActive = !this.potFusionActive;
    audio.playSfx('Tap', 0.7, 50);
    this.emitHud();
  }

  toggleTimeStop(): void {
    if (this.phase !== 'playing') return;
    this.timeStopActive = !this.timeStopActive;
    audio.playSfx('Tap', 0.85, 50);
    this.emitHud();
  }

  toggleShovel(): void {
    if (this.phase !== 'playing' || !this.unlockedTools.shovel) return;
    const next = !this.shovelActive;
    this.clearToolSelections();
    this.shovelActive = next;
    if (next) {
      this.gloveActive = false;
      audio.playSfx('Shovel', 0.85, 60);
    }
    this.emitHud();
  }

  toggleGlove(): void {
    if (this.phase !== 'playing' || !this.unlockedTools.glove) return;
    if (this.gloveCooldownLeft > 0.05 && !this.gloveHeldPlant && !this.gloveHeldZombie) {
      audio.playSfx('Buzzer', 0.6, 200);
      return;
    }
    const next = !this.gloveActive;
    if (!next && (this.gloveHeldPlant || this.gloveHeldZombie)) {
      return;
    }
    this.clearToolSelections();
    this.gloveActive = next;
    if (next) {
      audio.playSfx('SeedLift', 0.8, 60);
    }
    this.emitHud();
  }

  toggleGloveMode(): void {
    if (this.phase !== 'playing' || !this.unlockedTools.glove) return;
    if (this.gloveHeldPlant || this.gloveHeldZombie) {
      audio.playSfx('Buzzer', 0.6, 120);
      return;
    }
    this.gloveMode = this.gloveMode === 'plant' ? 'zombie' : 'plant';
    audio.playSfx('Tap', 0.8, 50);
    this.emitHud();
  }

  toggleHammer(): void {
    if (this.phase !== 'playing' || !this.unlockedTools.hammer) return;
    if (this.hammerCooldownLeft > 0.05) {
      audio.playSfx('Buzzer', 0.6, 200);
      return;
    }
    const next = !this.hammerActive;
    this.clearToolSelections();
    this.hammerActive = next;
    if (next) audio.playSfx('SeedLift', 0.8, 60);
    this.emitHud();
  }

  toggleWheelbarrow(): void {
    if (this.phase !== 'playing' || !this.unlockedTools.wheelbarrow) return;
    if (this.wheelbarrowCooldownLeft > 0.05 && !this.wheelbarrowStored) {
      audio.playSfx('Buzzer', 0.6, 200);
      return;
    }
    const next = !this.wheelbarrowActive;
    this.clearToolSelections();
    this.wheelbarrowActive = next;
    if (next) audio.playSfx('SeedLift', 0.8, 60);
    this.emitHud();
  }

  private storedSun(): number {
    let total = 0;
    for (const p of this.moneyPlants) if (p.plantId === 1188) total += p.gold!.stored;
    return total;
  }

  private earnMoney(p: { x: number; y: number }, amount: number): void {
    if (this.config.mode === 'iz') return;
    this.money += amount;
    this.particleSys.emitSplat(p.x, p.y - 32, amount >= 1000 ? 0x95eaff : amount >= 300 ? 0xffcb34 : 0xffefb8, 6);
    audio.playSfx('Chime', 0.38, 180);
  }

  private goldSnapshot(): HudSnapshot['gold'] {
    if (this.config.mode === 'iz' || (!this.moneyPlants.size && !this.goldActive && !this.deckSlots.some(s => usesMoney(s.plantId)))) return null;
    const free = this.config.mode === 'sandbox';
    const storedSun = this.storedSun();
    const targets: NonNullable<HudSnapshot['gold']>['targets'] = [];
    if (this.goldActive) {
      for (const p of this.moneyPlants) {
        const upgrade = SILVER_UPGRADES.get(p.plantId);
        const power = GOLD_POWERS.get(p.plantId);
        if (!upgrade && !power) continue;
        targets.push({
          uid: p.uid,
          x: (p.x - CAM_X_BATTLE) * 100 / VIEW_W,
          y: Math.min(533, this.rowY0 + p.row * this.cellH + (p.slotType === 'base' ? this.cellH - 15 : 21)) * 100 / VIEW_H,
          cost: free ? 0 : goldPrice(p.plantId, this.plants),
          wait: Math.ceil(Math.max(p.gold!.cooldown, p.frozenTimer)),
          title: upgrade ? `升级为${assets.getPlant(upgrade.result)?.name}` : power!.label,
          upgrade: !!upgrade,
        });
      }
    }
    return { balance: this.money, sunRefunded: this.goldSunRefunded, free, active: this.goldActive, storedSun, targets };
  }

  toggleGold(): void {
    if (this.phase !== 'playing' || !this.goldSnapshot() || this.gloveHeldPlant || this.gloveHeldZombie) return;
    const next = !this.goldActive;
    this.clearToolSelections();
    this.goldActive = next;
    // Prepare only upgrades actually present on the lawn, ahead of the free first cast.
    if (next && typeof window !== 'undefined') {
      for (const plant of this.moneyPlants) {
        const rule = SILVER_UPGRADES.get(plant.plantId);
        if (rule && (rule.price <= this.money || this.config.mode === 'sandbox')) void assets.loadPlantRig(rule.result);
      }
    }
    audio.playSfx('SeedLift', 0.75, 40);
    this.emitHud();
  }

  async useGold(uid: number): Promise<void> {
    if (this.phase !== 'playing' || !this.goldActive) return;
    const p = this.plants.find(plant => plant.uid === uid);
    if (!p?.gold || p.dead) return;
    const id = p.plantId;
    const upgrade = SILVER_UPGRADES.get(id);
    const power = GOLD_POWERS.get(id);
    if (!upgrade && !power) return;
    const price = this.config.mode === 'sandbox' ? 0 : goldPrice(id, this.plants);
    const wait = Math.max(p.gold.cooldown, p.frozenTimer);
    let reason: string | undefined;
    if (wait > 0) reason = `还需等待 ${Math.ceil(wait)} 秒`;
    else if (price > this.money) reason = `还差 ${price - this.money} 金钱`;
    else if (id === 1188 && !this.storedSun()) reason = '金向日葵还没有存下阳光';
    else if (power?.groundTarget && !this.zombies.some(z => this.isHostileTargetable(z) && !z.beh.flying)) {
      reason = '场上还没有可以攻击的地面目标';
    } else if (id === 1146 && !this.zombies.some(z => z.row === p.row && this.isHostileTargetable(z) && this.garlicRows(z).length)) {
      reason = '本行还没有可以换行的僵尸';
    }
    if (reason) {
      this.callbacks.onHint?.(reason);
      audio.playSfx('Buzzer', 0.55, 120);
      return;
    }

    // Close selection before any asynchronous work so a double tap can never pay twice.
    this.clearToolSelections();
    this.money -= price;
    const refund = Math.floor(price / 500) * 25;
    this.sun += refund;
    this.goldSunRefunded += refund;
    this.particleSys.emitFusionBurst(p.x, p.y);
    audio.playSfx('PlantGrow', 0.9, 75);
    if (upgrade) {
      this.destroyPlantInstance(p);
      const result = await this.placePlant(upgrade.result, p.row, p.col, { slotType: p.slotType });
      if (!result || this.destroyed) return;
      result.wheatTimer = p.wheatTimer;
      if (GOLD_POWERS.get(result.plantId)?.freeOnUpgrade) this.castGold(result);
      if (result.plantId === 1137) {
        for (const top of this.tileGrid[p.row][p.col].mains) {
          if ([1135, 1139, 1142].includes(top.plantId)) this.castGold(top);
        }
      }
      this.fusions++;
      saveManager.recordFusion(result.plantId);
      this.callbacks.onFusionToast?.(p.def, result.def, result.def);
    } else if (power) {
      this.castGold(p);
      if (this.tileGrid[p.row][p.col].base?.plantId === 1137) {
        for (const other of this.moneyPlants) {
          if (other === p || other.frozenTimer > 0 || this.tileGrid[other.row][other.col].base?.plantId !== 1137) continue;
          const bonus = GOLD_POWERS.get(other.plantId);
          if (bonus && bonus.price <= power.price && !other.gold!.cooldown) this.castGold(other);
        }
      }
      this.callbacks.onHint?.(`${p.def.name} · ${power.label}${refund ? '　+' + refund + ' 阳光' : ''}`);
    }
    this.emitHud();
  }

  private garlicRows(z: ZombieInstance): number[] {
    if (z.wpIdx !== undefined || z.jump || z.toss || (z.beh.canPogo && !z.hasVaulted) ||
        z.def.baseChain.includes('IronGargantuar')) return [];
    const water = this.config.scene.waterRows;
    return [z.row - 1, z.row + 1].filter(row => row >= 0 && row < this.rows &&
      (z.beh.flying || water.includes(z.row) === water.includes(row)));
  }

  private garlicShift(z: ZombieInstance): boolean {
    const rows = this.garlicRows(z);
    if (!rows.length) return false;
    z.row = rows[Math.floor(Math.random() * rows.length)];
    z.y = this.rowGroundY(z.row);
    z.container.position.set(z.x, z.y);
    z.container.zIndex = z.y + 2;
    return true;
  }

  private castGold(p: PlantInstance): void {
    const power = GOLD_POWERS.get(p.plantId);
    if (!power || !p.gold || p.dead) return;
    p.gold.cooldown = this.config.zeroCooldown ? 0 : power.cooldown;
    const id = p.plantId;
    const clip = id === 1135 ? 'supershoot' : id === 1139 ? 'shoot3' : id === 1142 ? 'shoot2' :
      id === 1252 ? 'explode' : p.beh.kind === 'umbrella' ? 'block2' : 'super';
    if (p.animator?.hasClip(clip)) p.animator.playOverlay(clip);
    this.particleSys.emitSunSparkle(p.x, p.y - 30);
    if (id === 1285) {
      p.maxHp += 1000;
      p.hp = p.maxHp;
    } else if (id === 1188) {
      this.sun += this.storedSun();
      for (const flower of this.moneyPlants) if (flower.plantId === 1188) flower.gold!.stored = 0;
    } else if (id === 1447) {
      p.gold.stored += 1250;
    } else if (id === 1252) {
      this.explodeBombAt(11, p.x, p.y, 'doom', 1800);
    } else if (id === 1368) {
      p.gold.pulses = 4;
      p.gold.nextPulse = 0;
    } else if (id === 1146) {
      for (const z of this.zombies) if (this.isHostileTargetable(z) && z.row === p.row) this.garlicShift(z);
    } else if (id === 1144 || id === 1148 || id === 916 || id === 923) {
      p.hp = p.maxHp;
      const statueThreshold = id === 1144 ? 0 : id === 1148 ? 0.25 : 0.5;
      for (const z of this.zombies) {
        if (Math.abs(z.row - p.row) > 1 || Math.abs(z.x - p.x) > 2.2 * this.cellW) continue;
        if (z.toss && !z.removed && !z.dying && !z.hypnotized) {
          this.killZombie(z);
          this.earnMoney(p, 3000);
        } else if (!z.removed && !z.dying && !z.hypnotized && !z.jump && z.wpIdx === undefined &&
            (!z.headDropped || statueThreshold)) {
          const fraction = (z.hp + z.a1Hp) / (z.maxHp + z.a1Max);
          if (fraction <= statueThreshold) {
            this.earnMoney(p, fraction <= statueThreshold * 0.4 ? 3000 : 1000);
            this.killZombie(z);
          } else if (!z.headDropped) {
            this.pushFromUmbrella(p, z);
            this.earnMoney(p, 25);
          }
        }
      }
    } else if (id === 1450) {
      const pool = this.config.allowedZombies.filter(i => {
        const beh = getZombieBehavior(i);
        return !beh.flying && !beh.isLeader && !beh.isBoss && (!beh.aquatic || this.config.scene.waterRows.includes(p.row));
      });
      void this.spawnZombieAt(pool[Math.floor(Math.random() * pool.length)] ?? 4, p.row, p.x, { hypnotized: true });
    } else {
      const targets = this.zombies.filter(z => this.isHostileTargetable(z) && !z.beh.flying);
      if (!targets.length) return;
      if (id === 1139) targets.sort((a, b) => Number(b.row === p.row) - Number(a.row === p.row) || a.x - b.x);
      const count = id === 1135 ? targets.length : id === 1139 ? 4 : id === 1142 ? 60 : 3;
      const kind = id === 1135 ? 'cabbage' : id === 1139 ? 'cob' : id === 1142 ? 'melon' : 'debris';
      const damage = id === 1135 ? 160 : id === 1139 ? 450 : id === 1142 ? 120 : 1800;
      for (let i = 0; i < count; i++) {
        const target = targets[id === 1503 ? Math.floor(Math.random() * targets.length) : i % targets.length];
        const row = id === 1142 ? Math.floor(Math.random() * this.rows) : target.row;
        const x = id === 1142 ? BOARD_X + Math.random() * this.cols * this.cellW : target.x;
        const travel = id === 1135 ? 0.82 : 0.8 + i / count * 0.75;
        this.spawnBullet({ p, row, kind, goldShot: id === 1135 || id === 1503 ? target : true,
          ...arc(p.x, p.y - 42, x, this.rowGroundY(row) - 34, travel, 1450),
          resolvedDamage: this.computePlantDamage(damage, p.x, p.y) });
      }
    }
  }

  private goldImpact(b: BulletInstance): void {
    const target = b.goldShot;
    if (target && target !== true) {
      if (!this.isHostileTargetable(target)) return;
      const finish = b.plantId === 1135 && target.hp + target.a1Hp <= 300;
      this.damageZombie(target, finish ? 1_000_000 : b.damage, { ignoreShield: true });
      this.particleSys.emitSplat(target.x, target.y - 32, 0xffd350, 6);
      return;
    }
    const corn = b.plantId === 1139;
    for (const z of this.zombies) {
      if (!this.isHostileTargetable(z) || z.beh.flying) continue;
      const dx = (z.x - b.targetX) / this.cellW;
      const dy = z.row - b.row;
      if (corn ? Math.abs(dx) <= 1.5 && Math.abs(dy) <= 1 : dx * dx + dy * dy <= 1) {
        this.damageZombie(z, b.damage, { ignoreShield: true });
      }
    }
    if (corn) this.particleSys.emitExplosion(b.x, b.y, 100, 'cherry');
    else this.particleSys.emitSplat(b.x, b.y, 0xffcf38, 5);
  }

  toggleFertilizer(): void {
    if (this.phase !== 'playing' || (!this.unlockedTools.fertilizer && !this.fertilizerCharges)) return;
    if (this.fertilizerCharges <= 0) {
      audio.playSfx('Buzzer', 0.6, 200);
      return;
    }
    const next = !this.fertilizerActive;
    this.clearToolSelections();
    this.fertilizerActive = next;
    if (next) audio.playSfx('SeedLift', 0.8, 60);
    this.emitHud();
  }

  /** Cancels the active HUD card/tool selection (for touchscreens & HUD cancel button). */
  cancelSelection(): void {
    this.cancelActiveTool();
  }

  toggleSpeed(): void {
    this.speed = this.speed === 1 ? 2 : this.speed === 2 ? 3 : 1;
    audio.playSfx('Tap', 0.7, 40);
    this.emitHud();
  }

  toggleAutoCollect(): void {
    this.autoCollect = !this.autoCollect;
    saveManager.update({ autoCollect: this.autoCollect });
    audio.playSfx('ButtonClick', 0.7, 50);
    this.emitHud();
  }

  setPaused(paused: boolean): void {
    if (paused && this.phase === 'playing') {
      this.phase = 'paused';
      this.app?.ticker?.stop();
      audio.playSfx('Pause', 0.8, 100);
    } else if (!paused && this.phase === 'paused') {
      this.phase = 'playing';
      if (this.app && !isContextLost(this.app)) this.app.ticker?.start();
    }
    this.emitHud();
  }

  /** Updates battle difficulty live (e.g. from SeedChooser or PauseMenu). */
  setDifficulty(level: number): void {
    this.config.difficulty = clampDifficulty(level);
    this.emitHud();
  }

  /** Spawns a zombie immediately (used by Sandbox / E2E tests as well as waves). */
  async spawnZombieAt(
    zombieId: number, row?: number, startX?: number,
    predecessor?: Pick<ZombieInstance, 'hypnotized' | 'wpIdx'> & { royal?: boolean },
    tossTarget?: number,
  ): Promise<void> {
    if (this.destroyed) return;
    const zDef = assets.getZombie(zombieId) ?? assets.getZombie(0);
    if (!zDef) return;
    const beh = getZombieBehavior(zombieId);

    const waterRows = this.config.scene.waterRows;
    const wps = this.config.mode === 'tower' ? this.config.towerConfig?.waypoints : undefined;
    const isTowerSpawn = Boolean(wps && wps.length >= 2 && row === undefined && startX === undefined);
    let targetRow = isTowerSpawn && wps ? wps[0].row : (row ?? Math.floor(Math.random() * this.rows));
    if (!isTowerSpawn) {
      if (beh.aquatic && waterRows.length > 0 && row === undefined) {
        targetRow = waterRows[Math.floor(Math.random() * waterRows.length)];
      } else if (!beh.aquatic && waterRows.includes(targetRow) && row === undefined) {
        const landRows = Array.from({ length: this.rows }, (_, i) => i).filter(
          (r) => !waterRows.includes(r),
        );
        if (landRows.length > 0) {
          targetRow = landRows[Math.floor(Math.random() * landRows.length)];
        }
      }
    }
    targetRow = Math.max(0, Math.min(this.rows - 1, targetRow));

    this.pendingZombieSpawns++;
    let rigData: LoadedRig | null = null;
    try {
      rigData = await assets.loadZombieRig(zombieId);
    } finally {
      this.pendingZombieSpawns = Math.max(0, this.pendingZombieSpawns - 1);
    }
    if (this.destroyed) return;

    const x =
      startX ??
      (isTowerSpawn && wps ? this.colCenterX(wps[0].col) + 28 : 1110 + Math.random() * 55);
    const y = this.rowGroundY(targetRow);
    const container = new Container();
    container.position.set(x, y);
    container.scale.set(UNITY_ENTITY_SCALE);
    container.zIndex = y + 2;
    if (predecessor?.hypnotized) container.scale.x *= -1;
    this.entityLayer.addChild(container);

    let rig: UnityRigInstance | null = null;
    let animator: UnityAnimator | null = null;
    const hpScale =
      this.config.mode === 'iz' || (predecessor?.hypnotized && zombieId === 100)
        ? 1
        : this.config.zombieHpMult *
          (this.config.modifiers?.zombieHpBonusMult ?? 1) *
          getDifficultyInfo(this.config.difficulty).hpScale;
    const armorScale = hpScale * (this.config.modifiers?.zombieArmorMult ?? 1);
    const maxHp = Math.round(zDef.hp * hpScale);
    const leaderExtra =
      this.config.mode !== 'iz' && beh.isLeader && this.config.modifiers?.extraLeaderShield ? 500 : 0;
    const a1Max = Math.round(zDef.a1 * armorScale) + leaderExtra;
    const a2Max = Math.round(zDef.a2 * armorScale);

    const zInst: ZombieInstance = {
      uid: this.nextUid++,
      zombieId,
      def: zDef,
      beh,
      row: targetRow,
      submerged: zombieId === 17 && waterRows.includes(targetRow),
      x,
      y,
      hp: maxHp,
      maxHp,
      a1Hp: a1Max,
      a1Max,
      a2Hp: a2Max,
      a2Max,
      chillTimer: 0,
      freezeTimer: 0,
      freezePoints: 0,
      sporeMask: 0,
      allyShotTimer: 1.5,
      butterTimer: 0,
      flashTimer: 0,
      hypnotized: predecessor?.hypnotized ?? false,
      enraged: false,
      hasVaulted: false,
      headDropped: false,
      dying: false,
      dieTimer: 0,
      biteTimer: 0,
      jackTimer: beh.explodeTimer ? beh.explodeTimer + Math.random() * 8 : 0,
      speedJitter: this.config.mode === 'iz' ? 1 : 0.92 + Math.random() * 0.16,
      wpIdx: predecessor?.wpIdx ?? (wps && wps.length >= 2 ? 1 : undefined),
      rig,
      animator,
      container,
      hpBar: new Graphics(),
      lastHpBarKey: -1,
      removed: false,
    };

    if (rigData) {
      rig = new UnityRigInstance(rigData);
      zInst.rig = rig;
      container.addChild(rig.container);
      const isWater = waterRows.includes(targetRow);
      const initClip = isWater && rigData.data.clips.ride ? 'ride'
        : beh.flying && rigData.data.clips.fly
        ? 'fly'
        : isWater && rigData.data.clips.swim
          ? 'swim'
          : 'walk';
      animator = new UnityAnimator(rig, initClip);
      zInst.animator = animator;
      animator.onEvent = (fn) => {
        if (fn === 'PlayEatSound') {
          audio.playSfx(['Chomp', 'Chomp2', 'ChompSoft'], 0.72, 260);
        } else if (fn === 'PlayFallSound') {
          audio.playSfx(['ZombieFalling1', 'ZombieFalling2'], 0.68, 220);
        } else if (fn === 'AnimCrash') {
          audio.playSfx('GargantuarThump', 0.9, 200);
        } else if (fn === 'DestoryZombie') {
          zInst.dieTimer = Math.min(zInst.dieTimer, 0.25);
        }
      };
    }

    if (predecessor?.royal) {
      if (zombieId === 104) {
        zInst.enraged = true;
        zInst.a2Hp = 0;
        zInst.rig?.setPartGroupVisible('armor2', false);
        zInst.animator?.playBase('walk2');
        zInst.allyShotTimer = 0.75;
      } else if (zombieId === 118) zInst.allyShotTimer = 0.1;
    }
    if (!rigData) this.showPortrait(zInst, assets.getZombiePortraitUrl(zombieId), 92);
    if (tossTarget !== undefined && zombieId === 37) {
      zInst.toss = { start: x, target: tossTarget, age: 0 };
      zInst.rig?.setShadowVisible(false);
      zInst.animator?.playBase('thrown', false);
      const tex = assets.getCachedTexture('assets/bullets/shadow.webp');
      if (tex) {
        const shadow = new Sprite(tex);
        shadow.anchor.set(0.5);
        shadow.width = 58;
        shadow.height = 18;
        shadow.alpha = 0.48;
        container.addChildAt(shadow, 0);
        zInst.toss.shadow = shadow;
      }
      this.updateToss(zInst, 0);
    }
    zInst.hpBar.position.set(0, -148);
    container.addChild(zInst.hpBar);
    this.zombies.push(zInst);
    this.totalSpawnedZombies++;
  }

  colCenterX(col: number): number {
    return BOARD_X + (col + 0.5) * this.cellW;
  }

  rowGroundY(row: number): number {
    return this.rowY0 + (row + 0.84) * this.cellH;
  }

  private screenToTile(screenX: number, screenY: number): { row: number; col: number } | null {
    const worldX = screenX + this.camX;
    const worldY = screenY;
    const col = Math.floor((worldX - BOARD_X) / this.cellW);
    const row = Math.floor((worldY - this.rowY0) / this.cellH);
    if (col < 0 || col >= this.cols || row < 0 || row >= this.rows) {
      return null;
    }
    return { row, col };
  }

  private bindInput(canvas: HTMLCanvasElement): void {
    const mapPoint = (e: PointerEvent): { sx: number; sy: number } => {
      const pt = mapClientToCanvas(canvas, e.clientX, e.clientY, VIEW_W, VIEW_H);
      return { sx: pt.x, sy: pt.y };
    };

    const onMove = (e: PointerEvent) => {
      if (this.phase !== 'playing') {
        this.hoverTile = null;
        return;
      }
      const { sx, sy } = mapPoint(e);
      this.hoverTile = this.screenToTile(sx, sy);

      // Hover collection for dropped suns
      const wx = sx + this.camX;
      for (const s of this.suns) {
        if (!s.collecting && Math.hypot(s.x - wx, s.y - sy) < 42) {
          this.collectSun(s);
        }
      }
    };

    const onDown = (e: PointerEvent) => {
      audio.unlock();
      if (e.button === 2) {
        this.cancelActiveTool();
        return;
      }
      if (this.phase !== 'playing') return;

      const { sx, sy } = mapPoint(e);
      const wx = sx + this.camX;

      // Priority 1: Click sun before interacting with tiles
      for (const s of this.suns) {
        if (!s.collecting && Math.hypot(s.x - wx, s.y - sy) < 48) {
          this.collectSun(s);
          return;
        }
      }

      if (this.hammerActive) {
        this.useHammerAt(wx, sy);
        return;
      }

      if (this.gloveActive && this.gloveMode === 'zombie' && !this.gloveHeldZombie) {
        this.pickZombieWithGlove(wx, sy);
        return;
      }

      const tile = this.screenToTile(sx, sy);
      this.hoverTile = tile;
      if (!tile) {
        this.cancelActiveTool();
        return;
      }
      void this.handleTileClick(tile.row, tile.col);
    };

    const onContext = (e: MouseEvent) => {
      e.preventDefault();
      this.cancelActiveTool();
    };

    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', () => { this.hoverTile = null; });
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('contextmenu', onContext);
  }

  private cancelActiveTool(): void {
    this.clearToolSelections();
    this.emitHud();
  }

  private useHammerAt(wx: number, sy: number): void {
    const r = 108;
    audio.playSfx(['Bonk', 'GargantuarThump'], 0.95, 50);
    this.particleSys.emitExplosion(wx, sy, r, 'cherry');
    for (const z of this.zombies) {
      if (z.removed || z.dying || z.hypnotized) continue;
      if (Math.hypot(z.x - wx, (z.y - 36) - sy) <= r) {
        const isHeavy = z.beh.isBoss || z.beh.isLeader;
        const dmg = isHeavy ? 5000 : 1000000;
        this.damageZombie(z, dmg, { ignoreShield: true, trueDamage: !isHeavy });
      }
    }
    this.hammerActive = false;
    const hmMult = this.config.modifiers?.hammerCdMult ?? 1;
    this.hammerCooldownLeft = this.config.zeroCooldown ? 0 : 60 * hmMult;
    this.emitHud();
  }

  private pickZombieWithGlove(wx: number, sy: number): void {
    let best: ZombieInstance | null = null;
    let bestD = 68;
    for (const z of this.zombies) {
      if (z.removed || z.dying || z.toss || z.jump) continue;
      const d = Math.hypot(z.x - wx, (z.y - 36) - sy);
      if (d < bestD) {
        bestD = d;
        best = z;
      }
    }
    if (!best || best.beh.isBoss || best.beh.isLeader) {
      audio.playSfx('Buzzer', 0.7, 150);
      return;
    }
    this.gloveHeldZombie = best;
    best.container.alpha = 0.65;
    audio.playSfx('SeedLift', 0.85, 40);
    this.emitHud();
  }

  private async handleTileClick(row: number, col: number): Promise<void> {
    const slot = this.tileGrid[row]?.[col];
    if (!slot) return;
    if (this.goldActive) {
      const target = slot.mains.find(p => goldPrice(p.plantId, this.plants)) ?? slot.base;
      if (target && goldPrice(target.plantId, this.plants)) await this.useGold(target.uid);
      else this.callbacks.onHint?.('点有标价的植物升级或释放技能');
      return;
    }
    if (this.aiming) {
      const plant = this.aiming;
      this.aiming = null;
      if (!plant.dead) this.beginManualShot(plant, row, col);
      this.emitHud();
      return;
    }

    if (this.shovelActive) {
      const removed = this.removeTopPlantAt(slot);
      if (removed) {
        audio.playSfx('Plant2', 0.85, 40);
      }
      this.shovelActive = false;
      this.emitHud();
      return;
    }

    if (this.fertilizerActive && this.fertilizerCharges > 0) {
      const allHere: PlantInstance[] = [
        ...(slot.base ? [slot.base] : []),
        ...slot.mains,
        ...(slot.pumpkin ? [slot.pumpkin] : []),
        ...(slot.fly ? [slot.fly] : []),
      ];
      if (allHere.length === 0) {
        audio.playSfx('Buzzer', 0.6, 150);
        return;
      }
      const upgraded = this.fertilizerUpgrade(slot);
      if (upgraded !== undefined) {
        if (await this.tryPlantOrFuse(upgraded, row, col, { free: true })) {
          this.fertilizerCharges--;
          this.fertilizerActive = false;
          this.emitHud();
        }
        return;
      }
      for (const pl of allHere) {
        pl.hp = pl.maxHp;
        pl.frost = 0;
        pl.frozenTimer = 0;
        if (pl.chewTimer > 0) this.finishChewing(pl);
        pl.specialTimer = 0;
        if (pl.beh.kind === 'mine') {
          pl.armTimer = 0;
          pl.armed = true;
          pl.animator?.playBase('armed');
        }
        if (pl.beh.kind === 'manual' && !pl.manualShot) {
          pl.armTimer = 0;
          pl.animator?.playBase(pl.plantId === 1043 ? 'idle' : 'idle2');
        }
        if (pl.beh.kind === 'producer' || pl.beh.kind === 'shooter_producer') {
          this.produceSun(pl);
        }
      }
      this.fertilizerCharges -= 1;
      this.fertilizerActive = false;
      this.particleSys.emitSunSparkle(this.colCenterX(col), this.rowGroundY(row) - 24);
      audio.playSfx(['Fertilizer', 'PlantGrow'], 0.9, 50);
      this.emitHud();
      return;
    }

    if (this.wheelbarrowActive) {
      if (!this.wheelbarrowStored) {
        if (this.ladderBlocksMove(slot)) return;
        const cand = this.getTopPlantCandidate(slot);
        if (!cand || cand.plantId === 1151 || cand.plantId === 310) {
          audio.playSfx('Buzzer', 0.65, 180);
          return;
        }
        this.wheelbarrowStored = storePlant(cand);
        this.destroyPlantInstance(cand, slot);
        this.wheelbarrowActive = false;
        audio.playSfx('SeedLift', 0.85, 40);
        this.emitHud();
        return;
      }
      const res = await this.tryPlantOrFuse(this.wheelbarrowStored.plantId, row, col, {
        free: true,
        stored: this.wheelbarrowStored,
        suppressSpawnEffect: true,
      });
      if (res) {
        this.wheelbarrowStored = null;
        this.wheelbarrowActive = false;
        const wbCd = this.config.wheelbarrowCooldown ?? 30;
        this.wheelbarrowCooldownLeft = this.config.zeroCooldown ? 0 : wbCd;
        this.emitHud();
      } else {
        audio.playSfx('Buzzer', 0.65, 180);
      }
      return;
    }

    if (this.gloveActive) {
      if (this.gloveMode === 'zombie' && this.gloveHeldZombie) {
        const z = this.gloveHeldZombie;
        z.row = row;
        z.x = this.colCenterX(col);
        z.y = this.rowGroundY(row);
        z.container.position.set(z.x, z.y);
        z.container.zIndex = z.y + 2;
        z.container.alpha = 1;
        this.gloveHeldZombie = null;
        this.gloveActive = false;
        this.gloveCooldownLeft = this.config.zeroCooldown ? 0 : z.hypnotized ? 15 : 30;
        audio.playSfx('Plant', 0.85, 40);
        this.emitHud();
        return;
      }
      if (!this.gloveHeldPlant) {
        if (this.ladderBlocksMove(slot)) return;
        const shell = slot.pumpkin;
        if (shell?.plantId === 1169 && slot.mains.length) {
          const giant = slot.mains[0];
          this.gloveHeldPlant = { ...storePlant(giant), shellHp: shell.hp };
          this.destroyPlantInstance(shell);
          this.destroyPlantInstance(giant);
          audio.playSfx('SeedLift', 0.85, 40);
          this.emitHud();
          return;
        }
        const picked = this.pickTopPlantAt(slot);
        if (picked) {
          this.gloveHeldPlant = storePlant(picked);
          audio.playSfx('SeedLift', 0.8, 40);
          this.emitHud();
        } else {
          audio.playSfx('Buzzer', 0.5, 200);
        }
        return;
      }
      const movedId = this.gloveHeldPlant.plantId;
      const res = await this.tryPlantOrFuse(movedId, row, col, {
        free: true,
        stored: this.gloveHeldPlant,
        suppressSpawnEffect: movedId === 1367 || movedId === 1368 || isPhoenix(movedId),
      });
      if (res) {
        const movedDef = assets.getPlant(movedId);
        const movedBeh = getPlantBehavior(movedId);
        const isFastGlove =
          movedDef?.layer === 'Lily' ||
          movedDef?.layer === 'Pot' ||
          movedDef?.layer === 'Fly' ||
          movedBeh.stackable3;
        const baseCd = this.config.gloveCooldown;
        this.gloveCooldownLeft = this.config.zeroCooldown
          ? 0
          : isFastGlove
            ? Math.round((baseCd / 3) * 10) / 10
            : baseCd;
        this.gloveHeldPlant = null;
        this.gloveActive = false;
        this.emitHud();
      } else {
        audio.playSfx('Buzzer', 0.6, 200);
      }
      return;
    }

    if (this.config.mode === 'iz' && this.config.izConfig) {
      if (this.selectedCardIndex >= 0) {
        const zid = this.izZombieIds[this.selectedCardIndex];
        if (zid === undefined) return;
        const cost = izZombieCost(zid);
        if (col < this.config.izConfig.redlineColumn || this.sun < cost) {
          audio.playSfx('Buzzer', 0.65, 180);
          return;
        }
        this.sun = Math.max(0, this.sun - cost);
        this.selectedCardIndex = -1;
        this.izStallTimer = 0;
        void this.spawnZombieAt(zid, row, this.colCenterX(col));
        audio.playSfx(['Plant', 'Groan'], 0.85, 60);
        this.emitHud();
      }
      return;
    }

    if (this.selectedCardIndex >= 0) {
      const cardIdx = this.selectedCardIndex;
      const selectedId = this.activePlantId();
      if (selectedId === 244 || selectedId === 245) {
        this.makePacket(selectedId, row, col, cardIdx);
        return;
      }
      if (this.config.conveyorMode || this.config.maliangMode) {
        const card = this.conveyorCards[cardIdx];
        if (!card) return;
        const ok = await this.tryPlantOrFuse(card.plantId, row, col, { free: true });
        if (ok) {
          this.conveyorCards.splice(cardIdx, 1);
          this.selectedCardIndex = -1;
          this.emitHud();
        } else {
          this.callbacks.onHint?.(this.placementHint(card.plantId, row, col));
          audio.playSfx('Buzzer', 0.65, 200);
        }
        return;
      }

      const slotDeck = this.deckSlots[cardIdx];
      if (!slotDeck) return;
      const plantId = slotDeck.plantId;
      const def = assets.getPlant(plantId);
      if (!def) return;

      const cost = this.getEffectiveSlotCost(cardIdx);
      if (!this.config.infiniteSun && this.sun < cost) {
        audio.playSfx('Buzzer', 0.7, 200);
        return;
      }

      const cherryUpgrade = plantId === CHERRY_BOMB_ID && slot.mains.some(p => p.plantId === 1001);
      const ok = await this.tryPlantOrFuse(plantId, row, col, { free: this.config.infiniteSun });
      if (ok) {
        if (!this.config.infiniteSun) {
          this.sun = Math.max(0, this.sun - cost);
        }
        if (slotDeck.original) this.deckSlots[cardIdx] = slotDeck.original;
        if (cherryUpgrade && !slotDeck.original) this.cardCdScale[cardIdx] = 0.15;
        else this.cardCdScale[cardIdx] = 1;
        this.cardCooldowns[cardIdx] = this.getEffectiveCardCd(this.deckSlots[cardIdx].plantId) * this.cardCdScale[cardIdx];
        this.clearToolSelections();
        this.emitHud();
      } else {
        this.callbacks.onHint?.(this.placementHint(plantId, row, col));
        audio.playSfx('Buzzer', 0.65, 200);
      }
      return;
    }

    const emperor = slot.mains.find(p => isEmperorNut(p.plantId));
    if (emperor) {
      this.chargeEmperorNut(emperor);
      return;
    }
    const manual = slot.mains.find(p => p.beh.kind === 'manual');
    if (manual && this.config.mode !== 'iz') {
      if (manual.frozenTimer > 0) {
        this.callbacks.onHint?.('植物还在冻结中');
      } else if (manual.manualShot || manual.armTimer > 0) {
        this.callbacks.onHint?.(`还需 ${Math.max(1, Math.ceil(manual.armTimer))} 秒装填`);
      } else if (manual.plantId === 1043) {
        this.beginManualShot(manual, row, col);
      } else {
        this.aiming = manual;
        audio.playSfx('SeedLift', 0.74, 50);
      }
      this.emitHud();
      return;
    }
    const sprout = this.readySprout(slot);
    if (sprout) {
      await this.tryPlantOrFuse(0, row, col, { free: true, sprout: true });
      this.emitHud();
      return;
    }
    if (this.config.vasebreakerConfig) {
      const vase = this.getUnbrokenVaseAt(row, col);
      if (vase) {
        this.smashVase(vase, false);
      }
    }
  }

  private readySprout(slot: TileSlotState): PlantInstance | null {
    if (this.config.mode === 'iz') return null;
    for (const p of slot.mains) {
      if (p.beh.sproutResult && p.age >= SPROUT_SECONDS) {
        const action = this.previewTileAction(0, p.row, p.col);
        if (action?.mode === 'fuse' && action.existing === p) return p;
      }
    }
    return null;
  }

  private showSprout(p: PlantInstance): void {
    // A rising seedling marks an available manual upgrade, without covering the face.
    const g = new Graphics();
    g.circle(0, 0, 15).fill(0xffdc55).stroke({ color: 0x573908, width: 2.5 });
    g.circle(0, 0, 12).fill(0x36731a);
    g.poly([-8, 1, 0, -8, 8, 1, 3, 1, 3, 8, -3, 8, -3, 1]).fill(0xfffebe);
    g.position.set(p.x + 28, p.y - 64);
    p.sprout = g;
    this.fxOverlayLayer.addChild(g);
    this.particleSys.emitSunSparkle(g.x, g.y);
  }

  private placementHint(id: number, row: number, col: number): string {
    const slot = this.tileGrid[row][col];
    if (slot.craterTimer > 0) return `弹坑还有 ${Math.ceil(slot.craterTimer)} 秒恢复`;
    if (slot.hasGrave) return '先用墓碑吞噬者清除墓碑';
    if (this.getUnbrokenVaseAt(row, col)) return '先打破这里的罐子';
    if (this.potFusionActive) return '请选择普通花盆，或切回正常种植';
    if (id === 1120 && this.config.adventureIndex && !this.gloveHeldPlant && !this.wheelbarrowStored) {
      return '先在同一行相邻两格种下玉米投手';
    }
    if (id === 1169) return '请把武装南瓜套在没有南瓜壳的巨型植物上';
    if (this.isDoublePlant(id)) return getPlantBehavior(id).aquaticOnly
      ? '需要同一行相邻两格水面' : '需要同一行相邻两格空位和对应的底座';
    if (id === 245) return '请选择一株主位植物，不能模仿神秘红卡';
    if (id === 244) {
      const recipe = GIANT_RECIPES.find(r => slot.mains.some(p => p.plantId === r.center));
      if (!recipe) return '先按图鉴种好相邻三格，再对中间一格使用融合洋芋';
      if (!col || col === this.cols - 1) return '配方需要左右各有一格，请选择中间的植物';
      return `左边需要${assets.getPlant(recipe.left)?.name}，右边需要${assets.getPlant(recipe.right)?.name}`;
    }
    const base = UPGRADE_BASES.get(id);
    if (base !== undefined && this.config.adventureIndex) return `请先种植${assets.getPlant(base)?.name}，再叠加升级卡`;
    const water = this.config.scene.waterRows.includes(row);
    const beh = getPlantBehavior(id);
    if (beh.kind === 'gravebuster') return '请种在墓碑上';
    if (beh.aquaticOnly && !water) return '水生植物需要水面';
    if (water && !slot.base && !beh.aquaticOnly) return '先在水面种一片睡莲';
    if (this.config.scene.roof && !slot.base) return '先在屋顶放一个花盆';
    if (this.towerRoadCells.has(`${row}|${col}`)) return '请种在道路旁';
    return '这里不能叠种，请换一格';
  }

  private fertilizerUpgrade(slot: TileSlotState): number | undefined {
    if (usesPresetCardsOnly(this.config)) return;
    const target = this.getTopPlantCandidate(slot);
    if (!target) return;
    if (target.plantId === 28 && this.cornPair(slot.row, slot.col)) return 1120;
    const upgraded = PLANT_UPGRADES.get(target.plantId);
    if (upgraded !== undefined && this.previewTileAction(upgraded, slot.row, slot.col)?.mode === 'fuse') return upgraded;
  }

  private isDoublePlant(id: number): boolean {
    return Boolean(assets.getPlant(id)?.tags.includes('DoubleBoxPlants'));
  }

  private cornPair(row: number, col: number): [PlantInstance, PlantInstance] | undefined {
    const line = this.tileGrid[row];
    const corn = (c: number) => line[c]?.mains.length === 1 && line[c].mains[0].plantId === 28 ? line[c].mains[0] : null;
    const center = corn(col);
    if (!center) return;
    const right = corn(col + 1);
    if (right) return [center, right];
    const left = corn(col - 1);
    if (left) return [left, center];
  }

  private packetRecipe(id: number, row: number, col: number): {
    mode: 'packet'; resultId: number; ingredients: PlantInstance[];
  } | null {
    const line = this.tileGrid[row];
    const main = line[col].mains.at(-1);
    if (!main) return null;
    if (id === 245) {
      if (main.def.tags.includes('RedPlant') || main.plantId === 244 || main.plantId === 245) return null;
      return { mode: 'packet', resultId: main.plantId, ingredients: [main] };
    }
    const recipe = GIANT_RECIPES.find(r => r.center === main.plantId);
    if (!recipe || !line[col - 1] || !line[col + 1]) return null;
    const side = (tile: TileSlotState, expected: number) => tile.pumpkin?.plantId === expected
      ? tile.pumpkin : tile.mains.find(p => p.plantId === expected);
    const left = side(line[col - 1], recipe.left);
    const right = side(line[col + 1], recipe.right);
    return left && right ? { mode: 'packet', resultId: recipe.result, ingredients: [left, main, right] } : null;
  }

  /** A granted packet replaces its source for a single free play in this battle only. */
  private issuePacket(source: DeckSlot, resultId: number): void {
    const idx = this.deckSlots.indexOf(source);
    if (idx >= 0) {
      this.deckSlots[idx] = { plantId: resultId, original: source };
      this.cardCooldowns[idx] = 0;
      this.cardCdScale[idx] = 1;
    } else {
      const card = this.conveyorCards.find(c => c === source);
      if (!card) return;
      card.plantId = resultId;
      card.uid = this.nextUid++;
    }
    void assets.loadPlantRig(resultId);
    this.callbacks.onHint?.(`获得一次性卡片 · ${assets.getPlant(resultId)?.name}`);
    audio.playSfx('Chime', 0.85, 75);
  }

  private makePacket(id: number, row: number, col: number, idx: number): void {
    const belt = this.config.conveyorMode || this.config.maliangMode;
    const source = (belt ? this.conveyorCards : this.deckSlots)[idx];
    if (!source || this.pendingCopies.has(source)) return;
    const cost = belt ? 0 : this.getEffectiveSlotCost(idx);
    const action = this.previewTileAction(id, row, col);
    if (cost > this.sun || action?.mode !== 'packet') {
      this.callbacks.onHint?.(this.placementHint(id, row, col));
      audio.playSfx('Buzzer', 0.7, 150);
      return;
    }
    this.sun -= cost;
    this.clearToolSelections();
    if (id === 245) {
      this.pendingCopies.set(source, { left: 1.5, target: action.ingredients[0], cost });
      if (!belt) this.cardCooldowns[idx] = 1.5;
      this.callbacks.onHint?.('模仿中 · 请保留目标植物 1.5 秒');
    } else {
      for (const ingredient of action.ingredients) this.destroyPlantInstance(ingredient);
      this.issuePacket(source, action.resultId);
      this.fusions++;
      saveManager.recordFusion(action.resultId);
    }
    this.particleSys.emitFusionBurst(this.colCenterX(col), this.rowGroundY(row));
    this.emitHud();
  }

  /** Evaluates whether planting `incomingId` on `(row, col)` fuses into a new plant or places normally. */
  private previewTileAction(
    incomingId: number,
    row: number,
    col: number,
    targetPot = this.potFusionActive && incomingId === this.activePlantId(),
  ):
    | { mode: 'fuse'; existing: PlantInstance; other?: PlantInstance; resultId: number }
    | { mode: 'packet'; resultId: number; ingredients: PlantInstance[] }
    | { mode: 'place'; slotType: PlantInstance['slotType']; anchor?: number }
    | null {
    const slot = this.tileGrid[row]?.[col];
    const def = assets.getPlant(incomingId);
    if (!slot || !def || slot.craterTimer > 0) return null;
    if (this.getUnbrokenVaseAt(row, col)) return null;

    const beh = getPlantBehavior(incomingId);
    if (slot.hasGrave) {
      return beh.kind === 'gravebuster' ? { mode: 'place', slotType: 'main' } : null;
    }
    if (beh.kind === 'gravebuster') {
      return null;
    }
    if (incomingId === 244 || incomingId === 245) return this.packetRecipe(incomingId, row, col);
    if (incomingId === 1169) {
      const giant = slot.mains.find(p => this.isDoublePlant(p.plantId));
      if (!giant || this.tileGrid[row][giant.col].pumpkin || this.tileGrid[row][giant.col + 1]?.pumpkin) return null;
      return { mode: 'place', slotType: 'pumpkin', anchor: giant.col };
    }
    if (incomingId === 1120 && !this.gloveHeldPlant && !this.wheelbarrowActive && !this.deckSlots[this.selectedCardIndex]?.original) {
      const pair = this.cornPair(row, col);
      if (pair) return { mode: 'fuse', existing: pair[0], other: pair[1], resultId: 1120 };
      if (this.config.adventureIndex) return null;
    }
    if (
      this.towerRoadCells.has(`${row}|${col}`) &&
      beh.kind !== 'spike' &&
      beh.kind !== 'mine' &&
      beh.kind !== 'instant_bomb' &&
      beh.kind !== 'instant_row' &&
      beh.kind !== 'instant_doom' &&
      beh.kind !== 'instant_ice'
    ) {
      return null;
    }

    // A pot is a foundation by default. Explicit targeting lets the player
    // upgrade the pot even when there is a compatible plant growing above it.
    if (targetPot) {
      if (slot.base?.plantId !== 27) return null;
      const resultId = fusionSystem.getFusionResult(27, incomingId);
      return resultId !== null ? { mode: 'fuse', existing: slot.base, resultId } : null;
    }

    // 1. Check fusion against existing plants in priority: main -> pumpkin -> fly -> base
    const candidates: PlantInstance[] = [
      ...slot.mains,
      ...(slot.pumpkin ? [slot.pumpkin] : []),
      ...(slot.fly ? [slot.fly] : []),
      ...(slot.base && slot.base.plantId !== 27 ? [slot.base] : []),
    ];
    for (const ex of candidates) {
      if (ex.plantId === 12 && incomingId === 1067 && slot.mains.length) continue;
      const resId = fusionSystem.getFusionResult(ex.plantId, incomingId);
      if (resId !== null && assets.getPlant(resId)) {
        return { mode: 'fuse', existing: ex, resultId: resId };
      }
    }

    // 2. Normal placement rules
    if (this.config.adventureIndex && UPGRADE_BASES.has(incomingId) && !this.deckSlots[this.selectedCardIndex]?.original &&
        !this.gloveHeldPlant && !(this.wheelbarrowActive && this.wheelbarrowStored)) return null;
    const isWater = this.config.scene.waterRows.includes(row);
    const isRoof = Boolean(this.config.scene.roof);

    if (def.layer === 'Lily') {
      return isWater && !slot.base ? { mode: 'place', slotType: 'base' } : null;
    }
    if (def.layer === 'Pot') {
      return !isWater && !slot.base ? { mode: 'place', slotType: 'base' } : null;
    }
    if (def.layer === 'Fly') {
      return !slot.fly ? { mode: 'place', slotType: 'fly' } : null;
    }
    if (def.layer === 'Pumpkin') {
      if (isWater && !slot.base) return null;
      return !slot.pumpkin ? { mode: 'place', slotType: 'pumpkin' } : null;
    }

    // Standard Default layer plant
    if (beh.aquaticOnly && !isWater) return null;
    if (isWater && !beh.aquaticOnly && slot.base?.def.layer !== 'Lily') {
      return null;
    }
    if (isRoof && (!slot.base || assets.getPlant(slot.base.plantId)?.layer !== 'Pot')) {
      return null;
    }
    if (this.isDoublePlant(incomingId)) {
      const next = this.tileGrid[row][col + 1];
      if (!next || slot.mains.length || next.mains.length || next.hasGrave || next.craterTimer > 0 ||
          this.towerRoadCells.has(`${row}|${col + 1}`) ||
          (this.gloveHeldPlant?.shellHp && (slot.pumpkin || next.pumpkin)) ||
          (isRoof && next.base?.def.layer !== 'Pot') || (isWater && !beh.aquaticOnly && next.base?.def.layer !== 'Lily') ||
          this.getUnbrokenVaseAt(row, col + 1)) return null;
      return { mode: 'place', slotType: 'main' };
    }
    if (slot.mains.some(p => this.isDoublePlant(p.plantId))) return null;
    if (beh.aquaticOnly && !beh.stackable3) return slot.mains.length ? null : { mode: 'place', slotType: 'main' };
    if (this.config.stackerMode) {
      return slot.mains.length < 6 ? { mode: 'place', slotType: 'main' } : null;
    }
    if (beh.stackable3) {
      const canStack =
        slot.mains.length === 0 ||
        (slot.mains.length < 3 && slot.mains.every((m) => m.beh.stackable3));
      return canStack ? { mode: 'place', slotType: 'main' } : null;
    }
    return slot.mains.length === 0 ? { mode: 'place', slotType: 'main' } : null;
  }

  private presentPool(row: number, col: number): number[] {
    const slot = this.tileGrid[row][col];
    const occupied = Boolean(slot.mains.length || slot.pumpkin || slot.fly);
    return NORMAL_CARD_IDS.filter(id => {
      if (id > 44 || !assets.getPlant(id)?.hasRig) return false;
      const action = this.previewTileAction(id, row, col);
      return action && (!occupied || action.mode === 'fuse');
    });
  }

  private async tryPlantOrFuse(
    plantId: number,
    row: number,
    col: number,
    opts?: {
      free?: boolean;
      stored?: StoredPlant;
      sprout?: boolean;
      ambient?: boolean;
      suppressSpawnEffect?: boolean;
    },
  ): Promise<boolean> {
    const slot = this.tileGrid[row]?.[col];
    if (!slot) return false;
    if (plantId === 256 && !opts?.stored) {
      // The present can only roll an actual placement or an actual fusion.
      const pool = this.presentPool(row, col);
      if (!pool.length) return false;
      return this.tryPlantOrFuse(pool[Math.floor(Math.random() * pool.length)], row, col, { free: true });
    }
    const action = this.previewTileAction(plantId, row, col, opts?.ambient ? false : undefined);
    if (!action || action.mode === 'packet') return false;
    if (!opts?.ambient) this.potFusionActive = false;

    const x = this.colCenterX(col);
    const y = this.rowGroundY(row);

    if (action.mode === 'fuse') {
      const ex = action.existing;
      const parentADef = ex.def;
      const parentBDef = assets.getPlant(plantId)!;
      const resultDef = assets.getPlant(action.resultId)!;
      const targetSlotType = this.resolveSlotType(resultDef, ex.slotType);

      if ((plantId === CHERRY_BOMB_ID || ex.plantId === CHERRY_BOMB_ID) &&
          !getPlantBehavior(action.resultId).kind.startsWith('instant_')) {
        const burning = this.cherryBlasts.find((blast) => blast.plant === ex);
        if (burning) {
          // Keep the lit fuse and its current animation time when the bomb becomes an ingredient.
          burning.plant = null;
        } else {
          this.startCherryBlast(x, y, null);
        }
      }
      if (!opts?.free && !this.config.infiniteSun) {
        const refund = fusionRefund(ex.plantId, plantId, action.resultId);
        if (refund) void this.spawnSun(x, y - 24, y, refund);
      }
      // An ingredient is paid once per square. Each basic puff on that
      // square transforms, or contributes a row of offspring to spread.
      const spread = action.resultId === 1396;
      const group = ex.plantId === 6 && (spread || resultDef.tags.includes('PuffPlants'))
        ? slot.mains.filter(p => p.plantId === 6) : [ex];
      if (action.other) group.push(action.other);
      for (const p of group) this.destroyPlantInstance(p);
      this.particleSys.emitFusionBurst(x, y);
      audio.playSfx(['PlantGrow', 'Chime'], 0.9, 60);
      const result = await this.placePlant(spread ? 7 : action.resultId, row, ex.col, { slotType: targetSlotType });
      if (spread) this.spreadPuffs(row, col, group.length);
      else if (!action.other) for (let i = 1; i < group.length; i++) void this.placePlant(action.resultId, row, col, { slotType: targetSlotType });
      if (result?.beh.kind === 'manual' && ex.beh.kind === 'manual') {
        const swap = result.plantId === 964 || ex.plantId === 964;
        this.restoreReload(result, swap && !this.config.zeroCooldown ? 35 : ex.armTimer);
      }
      if (result && opts?.sprout) {
        result.hp = Math.min(result.maxHp, ex.hp);
        result.atkTimer = Math.max(0, ex.atkTimer);
      }
      if (this.destroyed) return false;
      this.fusions++;
      saveManager.recordFusion(action.resultId);
      this.callbacks.onFusionToast?.(parentADef, parentBDef, resultDef);
      for (const s of this.deckSlots) {
        const nextId = fusionSystem.getFusionResult(action.resultId, s.plantId);
        if (nextId !== null) void assets.loadPlantRig(nextId);
      }
      return true;
    }

    const placed = await this.placePlant(plantId, row, action.anchor ?? col, {
      slotType: action.slotType, skipEntryEffect: opts?.suppressSpawnEffect,
    });
    if (placed && opts?.stored) {
      placed.hp = Math.max(1, Math.min(placed.maxHp, opts.stored.hp));
      placed.wearStage = opts.stored.wearStage;
      placed.age = opts.stored.age;
      placed.shotsFired = opts.stored.shotsFired;
      placed.wheatTimer = opts.stored.wheatTimer;
      placed.rootTimers = opts.stored.rootTimers;
      if (isEmperorNut(placed.plantId)) placed.hp = opts.stored.hp;
      if (opts.stored.gold) {
        placed.gold = opts.stored.gold;
        placed.maxHp = opts.stored.maxHp;
        placed.hp = opts.stored.hp;
      }
      if (placed.beh.kind === 'manual') this.restoreReload(placed, opts.stored.armTimer);
      if (opts.stored.shellHp) await this.placePlant(1169, row, col, { hp: opts.stored.shellHp });
    }
    if (this.config.scene.waterRows.includes(row) && !slot.base) {
      this.particleSys.emitWaterSplash(x, y);
      audio.playSfx('PlantWater', 0.85, 50);
    } else {
      this.particleSys.emitPlantDirt(x, y);
      audio.playSfx(['Plant', 'Plant2'], 0.85, 40);
    }
    return true;
  }

  private spreadPuffs(row: number, col: number, count: number): void {
    for (let step = 1; step <= count && col + step < this.cols; step++) {
      for (let i = 0; i <= count - step; i++) {
        if (this.previewTileAction(6, row, col + step)?.mode !== 'place') break;
        void this.placePlant(6, row, col + step);
      }
    }
  }

  private resolveSlotType(def: PlantDef, fallback: PlantInstance['slotType']): PlantInstance['slotType'] {
    if (def.layer === 'Lily' || def.layer === 'Pot') return 'base';
    if (def.layer === 'Pumpkin') return 'pumpkin';
    if (def.layer === 'Fly') return 'fly';
    return fallback === 'base' ? 'main' : fallback;
  }

  /** A slow or failed atlas must never leave an invisible living entity. */
  private async showPortrait(entity: PlantInstance | ZombieInstance, url: string | null, size: number): Promise<Sprite | undefined> {
    if (!url || typeof window === 'undefined') return;
    const texture = assets.getCachedTexture(url) ?? await assets.loadTexture(url);
    if (!texture || this.destroyed || entity.container.destroyed || entity.rig) return;
    const sprite = new Sprite(texture);
    sprite.anchor.set(0.5, 0.94);
    sprite.scale.set(size / (Math.max(texture.width, texture.height) * UNITY_ENTITY_SCALE));
    entity.container.addChildAt(sprite, 0);
    return sprite;
  }

  private async placePlant(
    plantId: number,
    row: number,
    col: number,
    options: { skipEntryEffect?: boolean; slotType?: PlantInstance['slotType']; hp?: number } = {},
  ): Promise<PlantInstance | null> {
    const slot = this.tileGrid[row]?.[col];
    const def = assets.getPlant(plantId);
    if (!slot || !def) return null;

    const beh = getPlantBehavior(plantId);
    if (beh.kind === 'zombie_present') {
      const water = this.config.scene.waterRows.includes(row);
      const zombieId = water ? DUCK_ZOMBIE_IDS[Math.floor(Math.random() * DUCK_ZOMBIE_IDS.length)] : GOLD_BOX_ZOMBIE_ID;
      await this.spawnZombieAt(zombieId, row, this.colCenterX(col));
      return null;
    }
    const slotType = options.slotType ?? this.resolveSlotType(def, 'main');
    const hpMult = this.config.modifiers?.plantHpMult ?? 1;
    const resolvedHp = options.hp && options.hp > 0 ? options.hp : Math.max(1, Math.round(beh.maxHp * hpMult));

    // Compute subtle offset when stacking up to 3 puffs or Stacker tower plants on one tile
    let offsetX = 0;
    let offsetY = 0;
    if (slotType === 'main' && this.config.stackerMode) {
      offsetY = -slot.mains.length * 16;
    } else if (slotType === 'main' && beh.stackable3) {
      const idx = slot.mains.length;
      if (idx === 1) {
        offsetX = -16;
        offsetY = -6;
      } else if (idx === 2) {
        offsetX = 16;
        offsetY = -3;
      }
    } else if (slotType === 'fly') {
      offsetY = -34;
    }

    const double = this.isDoublePlant(plantId);
    const x = this.colCenterX(col) + offsetX + (double ? this.cellW / 2 : 0);
    const y = this.rowGroundY(row) + offsetY;

    const container = new Container();
    const elevation = slotType === 'main' && slot.base?.def.layer === 'Pot' ? 15
      : slotType === 'main' && slot.base?.def.layer === 'Lily' ? 6 : 0;
    container.position.set(x, y - elevation);
    container.scale.set(UNITY_ENTITY_SCALE);
    const stackBias = slotType === 'main' && this.config.stackerMode ? slot.mains.length * 4 : 0;
    const zBias = slotType === 'base' ? -8 : slotType === 'pumpkin' ? 6 : slotType === 'fly' ? 12 : 1 + stackBias;
    container.zIndex = this.rowGroundY(row) + zBias;
    this.entityLayer.addChild(container);

    const inst: PlantInstance = {
      uid: this.nextUid++,
      plantId,
      def,
      beh,
      row,
      col,
      slotType,
      x,
      y,
      hp: resolvedHp,
      maxHp: resolvedHp,
      atkTimer: beh.kind === 'shooter' || beh.kind === 'shooter_producer' || plantId === 915 ? 0.35 : beh.attackInterval * 0.4,
      prodTimer: Math.min(beh.produceInterval * 0.35, 4.5 + Math.random() * 2.5),
      prodInterval: beh.produceInterval,
      scared: false,
      armTimer: beh.kind === 'mine' ? 15 + Math.random() * 2 : beh.kind === 'gravebuster' ? 5 : 0,
      armed: beh.kind !== 'mine' || def.baseChain.includes('ContactMine'),
      chewTimer: 0,
      flashTimer: 0,
      burstLeft: 0,
      burstSize: 0,
      burstTimer: 0,
      burstInterval: 0,
      age: 0,
      wearStage: 0,
      shotsFired: 0,
      frost: 0,
      frozenTimer: 0,
      specialTimer: beh.kind === 'magnet' ? 2.5 : 4.0,
      umbrellaTimer: def.baseChain.includes('CornUmbrella') || plantId === 1186 || plantId === 1495 ? 0 : undefined,
      rig: null,
      animator: null,
      container,
      dead: false,
    };

    if (slotType === 'base') {
      slot.base = inst;
    } else if (slotType === 'pumpkin') {
      slot.pumpkin = inst;
      if (double && this.tileGrid[row][col + 1]) this.tileGrid[row][col + 1].pumpkin = inst;
    } else if (slotType === 'fly') {
      slot.fly = inst;
    } else {
      slot.mains.push(inst);
      if (double) this.tileGrid[row][col + 1]?.mains.push(inst);
    }
    this.plants.push(inst);
    this.lightReserve.track(plantId, 1);
    if (plantId === 963) this.sunEmperors.add(inst);
    if (isRoyalMushroom(plantId)) inst.specialTimer = 30;
    this.fortressDefense = 0;
    if (plantId === 254) this.endoFlames.add(inst);
    if (plantId === 253) inst.wheatTimer = 30;
    if (usesMoney(plantId) && this.config.mode !== 'iz') {
      inst.gold = { stored: 0, cooldown: 0 };
      this.moneyPlants.add(inst);
      if (plantId !== 1187) inst.prodTimer = inst.prodInterval;
      if (plantId === 1296) inst.specialTimer = 30;
      if (typeof window !== 'undefined') {
        for (const url of moneyTextures(plantId)) void assets.loadTexture(url);
        const upgrade = SILVER_UPGRADES.get(plantId);
        if (upgrade) for (const url of moneyTextures(upgrade.result)) void assets.loadTexture(url);
      }
    }
    this.targetsDirty = true;
    if (this.fog) this.fog.dirty = true;

    if (!options.skipEntryEffect) {
      if (plantId === 919 || plantId === 999) this.phoenixWave(inst);
      if (plantId === 1367 || plantId === 1368) this.triggerIceShroom(inst, true);
      if (plantId === 1082) this.blowAwayBalloons();
      if (plantId === 251 || plantId === 255) {
        this.nutRolls.launch(inst, this.computePlantDamage(600, x, y));
        this.destroyPlantInstance(inst);
        return inst;
      }
      switch (beh.kind) {
        case 'instant_bomb':
          if (plantId === CHERRY_BOMB_ID) this.startCherryBlast(x, y, inst);
          else this.triggerBombPlant(inst, 'cherry');
          return inst;
        case 'instant_row':
          this.triggerRowJalapeno(inst);
          return inst;
        case 'instant_doom':
          this.triggerBombPlant(inst, 'doom');
          return inst;
        case 'instant_ice':
          this.triggerIceShroom(inst);
          return inst;
        case 'blover':
          this.triggerBlover(inst);
          return inst;
      }
    }
    // The card and its tile must resolve together, even if the network is slow.
    const portrait = !assets.getCachedRig(`plant:${plantId}`)
      ? this.showPortrait(inst, assets.getPlantPortraitUrl(plantId), slotType === 'base' ? 62 : 68) : null;
    void assets.loadPlantRig(plantId).then((rigData) => {
      if (this.destroyed || inst.dead || !rigData) return;
      const rig = new UnityRigInstance(rigData);
      inst.rig = rig;
      if (portrait) void portrait.then(sprite => { if (sprite && !sprite.destroyed) sprite.destroy(); });
      container.addChild(rig.container);
      const grown = inst.plantId === 1031 && inst.age >= 120 || inst.plantId === 1077 && inst.age >= 60;
      const idle = grown || (double && beh.kind === 'manual' && inst.armTimer <= 0) ? 'idle2'
        : inst.plantId === 1077 && inst.age >= 20 ? 'idle1' : 'idle';
      const animator = new UnityAnimator(rig, beh.kind === 'mine' && inst.armed && rigData.data.clips.armed ? 'armed' : idle);
      for (const hClip of ['head1', 'head2', 'head3']) {
        if (animator.hasClip(hClip) && animator.clips[hClip]?.additive) {
          animator.addAdditiveLoop(hClip, Math.random() * 0.5);
        }
      }
      inst.animator = animator;
      animator.onEvent = (fn) => {
        if (inst.dead) return;
        if (fn === 'AnimGive') {
          this.produceSun(inst);
        }
      };
    });

    return inst;
  }

  private removeTopPlantAt(slot: TileSlotState): boolean {
    const target = this.pickTopPlantAt(slot);
    return target !== null;
  }

  private getTopPlantCandidate(slot: TileSlotState): PlantInstance | null {
    if (slot.pumpkin) return slot.pumpkin;
    if (slot.fly) return slot.fly;
    if (slot.mains.length > 0) return slot.mains[slot.mains.length - 1];
    return slot.base;
  }

  private ladderBlocksMove(slot: TileSlotState): boolean {
    if (!slot.pumpkin?.ladder && !slot.mains.some(p => p.ladder)) return false;
    this.callbacks.onHint?.('扶梯挡住了移动。融合植物或用磁力菇移除扶梯。');
    return true;
  }

  private removeLadder(p: PlantInstance): void {
    if (!p.ladder) return;
    p.ladder.sprite?.destroy();
    p.ladder = undefined;
  }

  private pickTopPlantAt(slot: TileSlotState): PlantInstance | null {
    const target = this.getTopPlantCandidate(slot);
    if (!target) return null;
    this.destroyPlantInstance(target, slot);
    return target;
  }

  private destroyPlantInstance(inst: PlantInstance, slotOpt?: TileSlotState): void {
    if (inst.dead) return;
    inst.dead = true;
    this.lightReserve.track(inst.plantId, -1);
    if (inst.plantId === 963) this.sunEmperors.delete(inst);
    if (inst.gold) this.moneyPlants.delete(inst);
    if (this.aiming === inst) this.aiming = null;
    if (inst.plantId === 254) this.endoFlames.delete(inst);
    this.targetsDirty = true;
    if (this.fog) this.fog.dirty = true;
    const slot = this.tileGrid[inst.row]?.[inst.col] ?? slotOpt;
    if (this.isDoublePlant(inst.plantId)) {
      const next = this.tileGrid[inst.row]?.[inst.col + 1];
      if (next?.pumpkin === inst) next.pumpkin = null;
      const idx = next?.mains.indexOf(inst) ?? -1;
      if (idx >= 0) next.mains.splice(idx, 1);
    }
    if (slot) {
      if (slot.base === inst) slot.base = null;
      if (slot.pumpkin === inst) slot.pumpkin = null;
      if (slot.fly === inst) slot.fly = null;
      const idx = slot.mains.indexOf(inst);
      if (idx >= 0) slot.mains.splice(idx, 1);
    }
    const gIdx = this.plants.indexOf(inst);
    if (gIdx >= 0) this.plants.splice(gIdx, 1);
    this.fortressDefense = 0;
    inst.sprout?.destroy();
    inst.reloadBar?.destroy();
    this.removeLadder(inst);
    inst.rig?.destroy();
    inst.container.destroy({ children: true });
  }

  private damageStage(p: PlantInstance): number {
    return p.hp * 3 < p.maxHp ? 2 : p.hp * 3 < p.maxHp * 2 ? 1 : 0;
  }

  private checkBreakpoints(p: PlantInstance): void {
    const stage = this.damageStage(p);
    // Repairs can restore the art, never the one-time damage rewards.
    while (p.wearStage < stage) {
      p.wearStage++;
      if (p.plantId === 1006) void this.spawnSun(p.x, p.y - 32, p.y + 8, 25);
      if (p.plantId === 1010 || p.plantId === 1190) {
        this.explodeBombAt(4, p.x, p.y, 'cherry', 500);
      }
    }
  }

  private removePlantKilledByZombie(inst: PlantInstance): void {
    if (inst.dead) return;
    this.destroyPlantInstance(inst);
    const { plantId, x, y } = inst;
    if (isPhoenix(plantId)) this.phoenixWave(inst);
    if (isRoyalMushroom(plantId)) {
      for (const peer of this.plants) {
        if (peer.plantId === (plantId === 900 ? 917 : 900) && Math.abs(peer.row - inst.row) <= 1 &&
            Math.abs(peer.col - inst.col) <= 1) this.summonRoyalAlly(peer);
      }
    }
    if (plantId === 254 && this.config.mode !== 'iz' && this.fertilizerCharges < 5) {
      this.fertilizerCharges++;
      this.callbacks.onHint?.('火红莲留下了 1 袋肥料');
      this.particleSys.emitSunSparkle(x, y - 35);
      audio.playSfx('Chime', 0.75, 90);
    }
    if (plantId === 1006 || plantId === 1009) void this.spawnSun(x, y - 26, y + 8, 50);
    if (plantId === 1003) this.explodeBombAt(CHERRY_BOMB_ID, x, y, 'cherry');
    if (plantId === 1010 || plantId === 1015 || plantId === 1190) {
      this.explodeBombAt(4, x, y, 'cherry', plantId === 1190 ? 500 : 1800);
    }
    if (plantId === 1007) this.emitPotatoBurst(inst);
    if (plantId === 1296) this.explodeBombAt(4, x, y, 'cherry');
    if (this.config.mode === 'iz' && this.phase === 'playing' && this.config.izConfig) {
      const dropVal = this.config.izConfig.dropSunPerPlant;
      if (dropVal > 0) {
        if (dropVal >= 25) {
          void this.spawnSun(inst.x, inst.y - 24, inst.y + 8, dropVal, 'izReward');
        } else {
          for (let k = 0; k < dropVal; k++) {
            void this.spawnSun(inst.x + (k - 1) * 14, inst.y - 24, inst.y + 8, 50, 'izReward');
          }
        }
      } else if (inst.plantId === 1 || inst.plantId === 1033) {
        // Standard I, Zombie rewards come from Sunflower and Twin Sunflower.
        for (let k = 0; k < 4; k++) {
          void this.spawnSun(inst.x + (k - 1.5) * 12, inst.y - 26, inst.y + 8, 50, 'izReward');
        }
      }
    }
  }

  private tick(rawDt: number): void {
    if (this.destroyed || !this.app) return;

    // Camera smooth ease works both in chooser->intro and pause
    if (Math.abs(this.camX - this.targetCamX) > 0.5) {
      this.camX += (this.targetCamX - this.camX) * Math.min(1, rawDt * 4.5);
      this.worldContainer.position.set(-Math.round(this.camX), 0);
    }

    if (this.phase === 'choosing') {
      for (const pz of this.previewZombies) pz.animator?.update(rawDt);
      return;
    }

    if (this.phase === 'intro') {
      this.updateIntro(rawDt);
      for (const p of this.plants) p.animator?.update(rawDt);
      for (const m of this.mowers) m.animator?.update(rawDt);
      return;
    }

    if (this.phase !== 'playing') {
      return;
    }

    const dt = rawDt * (this.timeStopActive ? 0.2 : this.speed);
    this.elapsedSec += dt;

    // Cooldowns & tool timers
    if (this.pendingCopies.size) {
      for (const [source, copy] of this.pendingCopies) {
        copy.left -= dt;
        if (copy.left > 1e-6 && !copy.target.dead) continue;
        this.pendingCopies.delete(source);
        if (copy.target.dead) {
          this.sun += copy.cost;
          const index = this.deckSlots.indexOf(source);
          if (index >= 0) this.cardCooldowns[index] = 0;
          this.callbacks.onHint?.('模仿目标消失，已退回卡片和阳光');
        } else this.issuePacket(source, copy.target.plantId);
      }
    }
    for (let i = 0; i < this.cardCooldowns.length; i++) {
      if (this.cardCooldowns[i] > 0) {
        this.cardCooldowns[i] = Math.max(0, this.cardCooldowns[i] - dt);
      }
    }
    if (this.gloveCooldownLeft > 0) {
      this.gloveCooldownLeft = Math.max(0, this.gloveCooldownLeft - dt);
    }
    if (this.hammerCooldownLeft > 0) {
      this.hammerCooldownLeft = Math.max(0, this.hammerCooldownLeft - dt);
    }
    if (this.wheelbarrowCooldownLeft > 0) {
      this.wheelbarrowCooldownLeft = Math.max(0, this.wheelbarrowCooldownLeft - dt);
    }
    if (this.unlockedTools.fertilizer && this.fertilizerCharges < 5) {
      this.fertilizerTimer -= dt;
      if (this.fertilizerTimer <= 0) {
        this.fertilizerTimer = 70;
        this.fertilizerCharges = Math.min(5, this.fertilizerCharges + 1);
        audio.playSfx('Chime', 0.72, 120);
      }
    }
    if (this.config.maliangMode) {
      this.maliangInk = Math.min(100, this.maliangInk + 14 * dt);
    }

    for (const slot of this.craters) {
      slot.craterTimer = Math.max(0, slot.craterTimer - dt);
      if (slot.craterTimer === 0) {
        slot.crater?.destroy();
        slot.crater = undefined;
        this.craters.delete(slot);
        this.targetsDirty = true;
      } else if (slot.crater && slot.craterTimer < 15) {
        slot.crater.alpha = 0.25 + slot.craterTimer / 20;
      }
    }

    // Conveyor belt progression (plus revealed cards tray in Vasebreaker / MaLiang)
    if (this.config.conveyorMode) {
      const step = this.config.vasebreakerConfig ? 0.088 : 0.1;
      for (let i = 0; i < this.conveyorCards.length; i++) {
        const card = this.conveyorCards[i];
        const targetPos = i * step;
        if (card.progress > targetPos) {
          card.progress = Math.max(targetPos, card.progress - dt * 0.28);
        } else {
          card.progress = targetPos;
        }
      }
      if (!this.config.vasebreakerConfig && !this.config.maliangMode) {
        this.conveyorTimer -= dt;
        if (this.conveyorTimer <= 0) {
          this.conveyorTimer = Math.max(2.0, this.config.conveyorInterval || 5.0);
          if (this.conveyorCards.length < 10) {
            this.pushConveyorCard(0.96);
          }
        }
      }
    }

    // Sky sun (disabled in night, conveyor, tower, and IZ scenes)
    if (!this.config.scene.night && !this.config.conveyorMode && this.config.mode !== 'iz') {
      this.skySunTimer -= dt;
      if (this.skySunTimer <= 0) {
        this.skySunTimer = 7.0 + Math.random() * 1.5;
        const sx = BOARD_X + 45 + Math.random() * (this.cellW * (this.cols - 1));
        const ty = 175 + Math.random() * 340;
        void this.spawnSun(sx, -25, ty, 25, 'sky');
      }
    }

    for (let i = this.fadingEffects.length - 1; i >= 0; i--) {
      const effect = this.fadingEffects[i];
      effect.life -= rawDt;
      if (effect.life <= 0) {
        effect.view.destroy();
        this.fadingEffects.splice(i, 1);
      } else {
        effect.view.alpha = effect.life / effect.maxLife;
      }
    }

    this.updateFog(dt);
    this.updateSnowWarmth(dt);
    if (this.config.mode === 'iz') {
      this.updateIzStall(dt);
    } else {
      this.updateWaves(dt);
    }
    this.updatePlants(dt);
    this.updateCherryBlasts(dt);
    this.enemyProjectiles.update(dt);
    if (this.phoenixWaves.length) this.updatePhoenix(dt);
    if (this.nutRolls.count) this.nutRolls.update(dt, this.zombies, this.rowGroundY(0) - 32, this.rowGroundY(this.rows - 1) - 32, WORLD_W);
    this.updateZombies(dt);
    this.updateBullets(dt);
    this.updateMowers(dt);
    this.updateSuns(dt);
    this.updateHoverDecal();
    this.particleSys.update(dt);

    if (this.hugeWaveTimer > 0) {
      this.hugeWaveTimer = Math.max(0, this.hugeWaveTimer - rawDt);
    }
    if (this.finalWaveTimer > 0) {
      this.finalWaveTimer = Math.max(0, this.finalWaveTimer - rawDt);
    }

    this.hudEmitAcc += rawDt;
    if (this.hudEmitAcc >= 0.05) {
      this.hudEmitAcc = 0;
      this.emitHud();
    }
  }

  private updateIntro(rawDt: number): void {
    this.introTimer += rawDt;
    const stageIdx = this.introTimer < 0.7 ? 0 : this.introTimer < 1.35 ? 1 : 2;
    const keys = ['assets/ui/start_ready.webp', 'assets/ui/start_set.webp', 'assets/ui/start_plant.webp'];
    const labels = ['准备…', '安放…', '开始种植!'];
    this.bannerText = labels[stageIdx];

    const tex = assets.getCachedTexture(keys[stageIdx]);
    if (tex) {
      if (!this.bannerOverlaySprite) {
        this.bannerOverlaySprite = new Sprite(tex);
        this.bannerOverlaySprite.anchor.set(0.5);
        this.bannerOverlaySprite.position.set(VIEW_W * 0.5, VIEW_H * 0.48);
        this.screenOverlay.addChild(this.bannerOverlaySprite);
      } else if (this.bannerOverlaySprite.texture !== tex) {
        this.bannerOverlaySprite.texture = tex;
      }
    }

    if (this.introTimer >= 2.05) {
      this.clearPreviewZombies();
      this.bannerOverlaySprite?.destroy();
      this.bannerOverlaySprite = null;
      this.bannerText = null;
      this.phase = 'playing';
      this.emitHud();
    }
  }

  private updateFog(dt: number): void {
    if (!this.fog) return;
    if (this.fogClearTimer > 0) {
      this.fogClearTimer = Math.max(0, this.fogClearTimer - dt);
    }
    this.fog.update(dt, this.plants, this.fogClearTimer > 0);
  }

  private updateIzStall(dt: number): void {
    if (this.phase !== 'playing') return;
    if (this.izBrains.length > 0 && this.izBrains.every((b) => b.eaten)) {
      this.finishBattle(true);
      return;
    }
    const aliveZombies = this.zombies.filter((z) => !z.removed && !z.dying).length;
    const minCost =
      this.izZombieIds.length > 0
        ? Math.min(...this.izZombieIds.map(izZombieCost))
        : 50;
    if (aliveZombies === 0 && this.pendingZombieSpawns === 0 && this.suns.length === 0 && this.sun < minCost) {
      this.izStallTimer += dt;
      if (this.izStallTimer >= 1.8) {
        this.finishBattle(false);
      }
    } else {
      this.izStallTimer = 0;
    }
  }

  private isHostileTargetable(z: ZombieInstance): boolean {
    return !z.removed && !z.dying && !z.hypnotized && !z.headDropped && !z.toss;
  }

  private getZombieWavePoints(zombieId: number): number {
    return Math.max(1, assets.getZombie(zombieId)?.tier ?? 1);
  }

  private getZombieSpawnWeight(zombieId: number): number {
    const tier = this.getZombieWavePoints(zombieId);
    if (tier <= 1) return 4000;
    if (tier === 2) {
      if (zombieId === 2 || zombieId === 12 || zombieId === 55) return 3200;
      if (zombieId === 5) return 1200;
      return 2000;
    }
    if (tier === 3) return 2000;
    if (tier === 4) return 2600;
    if (tier <= 6) return 1800;
    return 1400;
  }

  private nextWaveSeconds(): number | null {
    if (this.phase !== 'playing' || this.currentWave >= this.config.maxWaves || this.config.mode === 'iz' ||
        this.config.mode === 'sandbox' || this.config.vasebreakerConfig) return null;
    return Math.max(0, Math.ceil(this.waveTimer));
  }

  private rushReward(): number | null {
    if (!this.config.adventureIndex || this.config.mode !== 'adventure' || this.config.conveyorMode ||
        this.currentWave === 0 || this.waveBudgetRemaining > 0 || this.pendingZombieSpawns > 0 ||
        this.nextWaveSeconds() === null || this.waveTimer < 3) return null;
    return Math.min(25, 5 * Math.ceil(this.waveTimer / 5));
  }

  rushNextWave(): void {
    const reward = this.rushReward();
    if (reward === null) return;
    this.waveTimer = 0;
    this.sun += reward;
    this.rushes++;
    this.callbacks.onHint?.(`提前迎战　+${reward} 阳光`);
    audio.playSfx('Chime', 0.7, 100);
    this.emitHud();
  }

  private openingRow(id: number): number | undefined {
    const { adventureIndex, starMainKey, scene } = this.config;
    if (!adventureIndex && !starMainKey) return;
    const tutorial = (adventureIndex ?? Infinity) <= 2 || starMainKey === 'star-main-1-1' || starMainKey === 'star-main-1-2';
    if (!tutorial && this.currentWave > 3) return;
    // Use point values, so two cones won't follow one another into the same
    // undefended lane while the player is learning to manage cooldowns.
    const aquatic = getZombieBehavior(id).aquatic && scene.waterRows.length > 0;
    const lanes = this.tileGrid.map((_, i) => i).filter(i => scene.waterRows.includes(i) === aquatic);
    if (!lanes.length) return;
    const least = Math.min(...lanes.map(i => this.openingPressure[i]));
    const candidates = lanes.filter(i => this.openingPressure[i] === least);
    const lane = adventureIndex === 1 && this.currentWave === 1
      ? Math.floor(this.rows / 2) : candidates[Math.floor(Math.random() * candidates.length)];
    this.openingPressure[lane] += this.getZombieWavePoints(id);
    return lane;
  }

  private updateWaves(dt: number): void {
    if (this.config.mode === 'sandbox' || this.config.mode === 'iz') {
      return;
    }
    if (this.config.mode === 'vasebreaker' && this.config.vasebreakerConfig) {
      const hasHostiles = this.zombies.some((z) => !z.dying && !z.hypnotized && !z.removed);
      if (this.vases.length > 0 && this.vases.every((v) => v.broken) && !hasHostiles && this.pendingZombieSpawns === 0) {
        this.finishBattle(true);
      }
      return;
    }
    const maxWaves = Math.max(1, this.config.maxWaves);

    // Staggered budget-based zombie spawning (must run even during Final Wave!)
    if (this.waveBudgetRemaining > 0) {
      this.waveSpawnCooldown -= dt;
      if (this.waveSpawnCooldown <= 0) {
        const zId = this.pickZombieForWave(this.waveBudgetRemaining);
        const costPts = this.getZombieWavePoints(zId);
        this.waveBudgetRemaining = Math.max(0, this.waveBudgetRemaining - costPts);
        void this.spawnZombieAt(zId, this.openingRow(zId));
        const cadence = this.currentWaveIsHuge
          ? 0.65 + Math.random() * 0.55
          : 1.3 + Math.random() * 0.9;
        // Even a wave of cheap units must fit its time window. Keep enough
        // spacing for the player to read each spawn on high difficulties.
        const secondsPerPoint = (this.waveTimer - 1) / Math.max(1, this.waveBudgetRemaining);
        this.waveSpawnCooldown = Math.min(cadence, Math.max(0.24, secondsPerPoint));
      }
    }

    const hasHostiles = this.zombies.some((z) => !z.dying && !z.hypnotized && !z.removed);

    if (this.currentWave >= maxWaves) {
      if (!hasHostiles && this.pendingZombieSpawns === 0 && this.waveBudgetRemaining <= 0) {
        if (this.config.endless) {
          this.endlessTotalWavesCleared += this.currentWave;
          saveManager.recordSurvivalRound(this.config.levelKey, this.endlessRound);
          this.endlessRound += 1;
          this.currentWave = 0;
          this.waveBudgetRemaining = 0;
          this.waveSpawnCooldown = 0;
          this.currentWaveIsHuge = false;
          this.phase = 'choosing';
          this.targetCamX = CAM_X_CHOOSER;
          this.selectedCardIndex = -1;
          this.shovelActive = false;
          this.gloveActive = false;
          this.gloveHeldPlant = null;
          void this.spawnPreviewZombies();
          audio.playSfx('Chime', 0.9, 100);
          this.emitHud();
          this.callbacks.onEndlessRoundComplete?.(this.endlessRound, {
            kills: this.kills,
            fusions: this.fusions,
            sun: Math.round(this.sun),
          });
          return;
        }
        this.finishBattle(true);
      }
      return;
    }

    // Early-clear breather when current wave zombies are all defeated
    if (
      this.currentWave > 0 &&
      !hasHostiles &&
      this.pendingZombieSpawns === 0 &&
      this.waveBudgetRemaining <= 0 &&
      this.waveTimer > 4
    ) {
      this.waveTimer = 4.0;
    }

    this.waveTimer -= dt;
    if (this.waveTimer <= 0 && this.waveBudgetRemaining <= 0) {
      this.currentWave++;
      const isHuge = this.currentWave === maxWaves || (maxWaves >= 10 && this.currentWave % 10 === 0);
      const isFinal = this.currentWave === maxWaves;

      if (this.currentWave === 1) {
        audio.playSfx('Awooga', 0.9, 500);
      }
      if (isFinal) {
        this.finalWaveTimer = 2.8;
        audio.playSfx('FinalWave', 0.95, 500);
      } else if (isHuge) {
        this.hugeWaveTimer = 2.6;
        audio.playSfx('HugeWave', 0.9, 500);
      }

      const diffMult = getDifficultyInfo(this.config.difficulty).countScale;
      // Keep the wave shape each round. Avoid multiplying an ever-growing
      // lifetime wave count by an ever-growing round multiplier.
      const extraWaves = this.config.endless ? Math.min(15, (this.endlessRound - 1) * 3) : 0;
      const totalWaveNum = this.currentWave + extraWaves;
      this.currentWaveIsHuge = isHuge;
      const isLv1 = this.config.adventureIndex === 1 || this.config.levelKey === 'star-main-1-1';

      if (isLv1) {
        if (totalWaveNum === 1 && !isHuge) {
          this.waveBudgetRemaining = 1;
        } else if (totalWaveNum === 2 && !isHuge) {
          this.waveBudgetRemaining = this.config.difficulty >= 4 ? 2 : 1;
        } else {
          const raw = Math.max(1, Math.round(totalWaveNum * 0.75 * diffMult));
          this.waveBudgetRemaining = Math.round(raw * (isHuge ? 1.8 : 1));
        }
      } else if (totalWaveNum === 1 && !isHuge) {
        this.waveBudgetRemaining = this.config.difficulty >= 4 ? 2 : 1;
      } else if (totalWaveNum === 2 && !isHuge) {
        this.waveBudgetRemaining = Math.max(1, Math.round(2 * diffMult));
      } else {
        const raw = Math.max(
          1,
          Math.round((totalWaveNum * 1.15 + Math.max(0, totalWaveNum - 10) * 0.35) * diffMult),
        );
        this.waveBudgetRemaining = Math.round(raw * (isHuge ? 1.9 : 1));
      }

      if (isFinal) {
        this.waveTimer = 32;
      } else if (this.config.nextWaveInterval) {
        this.waveTimer = Math.max(
          14,
          Math.min(35, this.config.nextWaveInterval - Math.max(0, this.config.difficulty - 2) * 1.5),
        );
      } else {
        this.waveTimer = Math.max(20, 29 - Math.max(0, this.config.difficulty - 2) * 2);
      }

      this.waveSpawnCooldown = 0;
      if (
        isHuge &&
        this.config.mode !== 'tower' &&
        assets.getZombie(1) &&
        (this.config.allowedZombies.length === 0 ||
          !this.config.allowedZombies.every((id) => getZombieBehavior(id).aquatic))
      ) {
        this.waveBudgetRemaining = Math.max(1, this.waveBudgetRemaining - 1);
        this.waveSpawnCooldown = 0.7;
        void this.spawnZombieAt(1);
      }

      // Remaining tombstones summon ambush zombies on huge waves
      if (isHuge && this.graveSprites.size > 0) {
        const ambushPool = this.config.adventureIndex && this.config.difficulty <= 3 && !isFinal ? [0, 2] : [0, 2, 4];
        for (const key of this.graveSprites.keys()) {
          const [rStr, cStr] = key.split('|');
          const gr = Number(rStr);
          const gc = Number(cStr);
          const gx = this.colCenterX(gc);
          const zid = ambushPool[Math.floor(Math.random() * ambushPool.length)];
          void this.spawnZombieAt(zid, gr, gx);
          this.particleSys.emitArmorDrop(gx, this.rowGroundY(gr), 0x64748b);
        }
      }

      // Wave >= 10 Huge Wave spawns a Leader / Boss zombie (non-tower)
      if (isHuge && this.currentWave >= 10 && this.config.mode !== 'tower') {
        const finale = this.config.finaleZombieId;
        const bossCandidates = this.config.allowedZombies.filter((id) => {
          if (finale !== undefined && isFinal) return id === finale;
          if (id === finale && this.config.difficulty <= 3) return false;
          const b = getZombieBehavior(id);
          return b.isLeader || b.isBoss;
        });
        if (bossCandidates.length > 0) {
          const bossId = bossCandidates[Math.floor(Math.random() * bossCandidates.length)];
          void this.spawnZombieAt(bossId);
          audio.playSfx('Siren', 0.85, 400);
        }
      }

      // Official Difficulty 5 (炼狱): >= 4-flag levels spawn final-wave elite reinforcements
      if (isFinal && this.config.difficulty >= 5 && maxWaves >= 40 && this.config.mode !== 'tower') {
        const adv45Cleared = saveManager.current.unlockAll || saveManager.current.classicAdventureCleared;
        const reinforceIds = adv45Cleared ? [201, 204, 203] : [43];
        for (const eid of reinforceIds) {
          if (assets.getZombie(eid)) {
            void this.spawnZombieAt(eid);
          }
        }
      }
      this.emitHud();
    }
  }

  private pickZombieForWave(budgetLeft?: number): number {
    const rawPool = this.config.allowedZombies.length > 0 ? this.config.allowedZombies : [0, 2, 4];
    const nonFlag = rawPool.filter((id) => id !== 1);
    const pool = nonFlag.length > 0 ? nonFlag : rawPool;
    const totalWaveNum = (this.endlessRound - 1) * Math.max(1, this.config.maxWaves) + this.currentWave;
    const progress = this.currentWave / Math.max(1, this.config.maxWaves);
    const maxTier =
      totalWaveNum <= 1
        ? 1
        : totalWaveNum === 2
          ? 2
          : totalWaveNum === 3
            ? this.config.difficulty >= 4
              ? 4
              : 3
            : Math.min(15, Math.max(2, Math.ceil(progress * 10) + (this.config.difficulty >= 4 ? 1 : 0)));

    let eligible = pool.filter((id) => this.getZombieWavePoints(id) <= maxTier);
    if (this.config.finaleZombieId !== undefined && this.config.difficulty <= 3 && eligible.length > 1) {
      eligible = eligible.filter(id => id !== this.config.finaleZombieId);
    }
    // Campaign airships are slow enough to overlap several waves. Space
    // ordinary reinforcements out while keeping a dedicated flag-wave threat.
    if (this.config.adventureIndex && this.config.difficulty <= 3 && eligible.includes(26) &&
        (progress < 0.5 || this.zombies.some(z => z.zombieId === 26 && this.isHostileTargetable(z)))) {
      const other = eligible.filter(id => id !== 26);
      if (other.length) eligible = other;
    }
    if (eligible.length === 0) {
      const minTier = Math.min(...pool.map((id) => this.getZombieWavePoints(id)));
      eligible = pool.filter((id) => this.getZombieWavePoints(id) === minTier);
    }

    if (budgetLeft !== undefined) {
      const affordable = eligible.filter((id) => this.getZombieWavePoints(id) <= budgetLeft);
      if (affordable.length > 0) {
        eligible = affordable;
      } else {
        let cheapestId = eligible[0];
        let cheapestCost = Infinity;
        for (const id of eligible) {
          const c = this.getZombieWavePoints(id);
          if (c < cheapestCost) {
            cheapestCost = c;
            cheapestId = id;
          }
        }
        return cheapestId;
      }
    }

    let totalWeight = 0;
    for (const id of eligible) {
      totalWeight += this.getZombieSpawnWeight(id);
    }
    let roll = Math.random() * totalWeight;
    for (const id of eligible) {
      roll -= this.getZombieSpawnWeight(id);
      if (roll <= 0) return id;
    }
    return eligible[eligible.length - 1];
  }

  private emitFadingBeam(x1: number, y1: number, x2: number, y2: number, color: number, width = 7): void {
    const g = new Graphics();
    g.moveTo(x1, y1).lineTo(x2, y2).stroke({ width, color, alpha: 0.92 });
    g.moveTo(x1, y1).lineTo(x2, y2).stroke({ width: width * 0.4, color: 0xffffff, alpha: 0.95 });
    this.addFadingEffect(g, 0.28);
  }

  private addFadingEffect(view: Graphics | Sprite, duration: number): void {
    this.fxOverlayLayer.addChild(view);
    this.fadingEffects.push({ view, life: duration, maxLife: duration });
  }

  private updateSnowWarmth(dt: number): void {
    const g = this.warmthOverlay;
    if (!this.config.scene.snow) {
      if (this.warmthOverlayDirty) {
        g.clear();
        this.warmthOverlayDirty = false;
      }
      return;
    }
    g.clear();
    this.warmthOverlayDirty = true;

    const heatSources = this.plants.filter((p) => !p.dead && p.beh.isHeatSource);
    for (const h of heatSources) {
      const cy = this.rowY0 + (h.row + 0.5) * this.cellH;
      const cx = this.colCenterX(h.col);
      g.circle(cx, cy, this.cellW * 1.45).fill({ color: 0xfb923c, alpha: 0.14 });
      g.circle(cx, cy, this.cellW * 0.95).stroke({ width: 1.5, color: 0xfdba74, alpha: 0.32 });
    }

    for (const p of this.plants) {
      if (p.dead) continue;
      if (p.beh.isHeatSource || p.beh.chillDur > 0 || p.beh.freezeDur > 0) {
        p.frost = 0;
        p.frozenTimer = 0;
        continue;
      }
      const warmed = heatSources.some((h) => Math.abs(h.row - p.row) <= 1 && Math.abs(h.col - p.col) <= 1);
      if (warmed) {
        p.frost = Math.max(0, p.frost - 28 * dt);
        if (p.frozenTimer > 0) p.frozenTimer = Math.max(0, p.frozenTimer - dt * 2);
      } else {
        p.frost = Math.min(100, p.frost + 5.5 * dt);
        if (p.frost >= 100 && p.frozenTimer <= 0) {
          p.frozenTimer = 6.0;
          p.frost = 35;
          audio.playSfx('Frozen', 0.45, 200);
        }
      }
      if (p.frozenTimer > 0) {
        g.roundRect(p.x - 24, p.y - 54, 48, 52, 8)
          .fill({ color: 0x38bdf8, alpha: 0.28 })
          .stroke({ width: 2, color: 0xe0f2fe, alpha: 0.78 });
      } else if (p.frost > 25) {
        g.roundRect(p.x - 18, p.y - 6, 36 * (p.frost / 100), 4, 2).fill({ color: 0x7dd3fc, alpha: 0.85 });
      }
    }
  }

  private finishChewing(p: PlantInstance): void {
    p.chewTimer = 0;
    p.animator?.playBaseOneShot('swallow', 'idle');
    p.atkTimer = 0;
    if (p.plantId === 1012) {
      p.hp = Math.min(p.maxHp, p.hp + 1000);
      this.particleSys.emitSunSparkle(p.x, p.y - 34);
    } else if (p.plantId === 1014) {
      for (const dx of [-16, 16]) void this.spawnSun(p.x + dx, p.y - 30, p.y + 6, 50);
    } else if (p.plantId === 1015) {
      this.sowMine(p.row, p.col + 1, 0);
    }
  }

  private biteGroup(p: PlantInstance): void {
    let total = 0;
    for (const z of this.zombies) {
      if (z.row !== p.row || !this.isHostileTargetable(z) || z.beh.flying || z.beh.isBoss ||
          z.x < p.x - 10 || z.x > p.x + 1.5 * this.cellW) continue;
      total += z.hp + z.a1Hp + z.a2Hp;
      this.damageZombie(z, z.hp + z.a1Hp + z.a2Hp, { trueDamage: true });
    }
    if (total <= 0) return;
    p.chewTimer = 8 + 3 * Math.log(Math.max(1, total));
    p.animator?.playOverlay('attack', 1, 'chew');
    audio.playSfx('BigChomp', 0.95, 100);
  }

  private puncture(z: ZombieInstance): void {
    const fraction = z.def.baseChain.includes('SuperDriverZombie') ? 0.5 :
      z.def.baseChain.includes('Driver_a') ? 1 / 3 : 1;
    if (z.hp > z.maxHp * fraction) z.hp -= z.maxHp * fraction;
    else this.killZombie(z);
  }

  private strikeRoots(p: PlantInstance): boolean {
    const timers = p.rootTimers ??= [0, 0, 0];
    let hit = false;
    for (let i = 0; i < timers.length; i++) {
      if (timers[i] > 0) continue;
      let target: ZombieInstance | null = null;
      let distance = Infinity;
      for (const z of this.zombies) {
        if (z.beh.flying || !this.isHostileTargetable(z)) continue;
        const d = (p.x - z.x) ** 2 + (p.y - z.y) ** 2;
        if (d < distance) { distance = d; target = z; }
      }
      if (!target) break;
      hit = true;
      const x = target.x + (i - 1) * 12;
      this.emitFadingBeam(x, target.y, x + 5, target.y - 28, 0xf5d49b, 6);
      if (target.beh.vehicle) {
        this.puncture(target);
        timers[i] = 30;
      } else {
        this.damageZombie(target, this.computePlantDamage(p.beh.damage, target.x, target.y), { ignoreShield: true });
      }
    }
    return hit;
  }

  private chargeEmperorNut(p: PlantInstance): void {
    const fire = p.plantId === 968 || p.plantId === 969;
    if (p.frozenTimer > 0 || (fire ? p.hp <= 500 : !this.config.infiniteSun && this.sun < 500)) {
      this.callbacks.onHint?.(p.frozenTimer > 0 ? '植物还在冻结中' : fire ? '血量需要高于 500' : `还差 ${500 - this.sun} 阳光`);
      audio.playSfx('Buzzer', 0.56, 100);
      return;
    }
    if (fire) p.hp -= 500;
    else {
      if (!this.config.infiniteSun) this.sun -= 500;
      p.hp = p.maxHp;
    }
    const power = this.nutRolls.launch(p, this.computePlantDamage(600, p.x, p.y));
    this.powerEmperor(p, 10);
    this.particleSys.emitSplat(p.x + 24, p.y - 30, fire ? 0xff7735 : 0xffdb46, 8);
    p.animator?.playOverlay('shoot');
    this.callbacks.onHint?.(`巨型坚果 ×${power} · 1 秒内再点可加力`);
    audio.playSfx('PlantGrow', 0.75, 64);
    this.emitHud();
  }

  private powerEmperor(p: PlantInstance, amount: number): void {
    if (p.plantId !== 963 && p.plantId !== 969) return;
    p.shotsFired += amount;
    if (p.shotsFired >= 100) {
      p.shotsFired -= 100;
      this.nutRolls.launch(p, this.computePlantDamage(600, p.x, p.y), true);
      this.particleSys.emitFusionBurst(p.x, p.y);
    }
  }

  private summonRoyalAlly(p: PlantInstance): void {
    const id = royalAlly(p.plantId, this.config.scene.waterRows.includes(p.row));
    p.animator?.playOverlay('summon');
    this.particleSys.emitSplat(p.x, p.y - 32, 0xee87ff, 12);
    audio.playSfx('MindControlled', 0.75, 100);
    void this.spawnZombieAt(id, p.row, p.x + 16, { hypnotized: true, royal: true });
  }

  private updateMoneyPlant(p: PlantInstance, dt: number): void {
    const state = p.gold!;
    if (state.cooldown > 0) state.cooldown = Math.max(0, state.cooldown - dt);
    if (state.pulses && state.nextPulse !== undefined) {
      state.nextPulse -= dt;
      while (state.pulses && state.nextPulse <= 0) {
        state.pulses--;
        state.nextPulse += 0.24;
        this.particleSys.emitExplosion(p.x, p.y - 32, 2.2 * this.cellW, 'ice');
        for (const z of this.zombies) {
          if (!this.isHostileTargetable(z) || Math.hypot((z.x - p.x) / this.cellW, z.row - p.row) > 2.2) continue;
          this.damageZombie(z, this.computePlantDamage(200, p.x, p.y), { chillDur: 5, freezePoints: 25 });
          this.emitFadingBeam(p.x, p.y - 32, z.x, z.y - 40, 0xb5f5ff, 5);
          this.damageZombie(z, z.freezeTimer ? 80 : z.chillTimer ? 40 : 20, { ignoreShield: true });
        }
      }
    }
    if (p.plantId === 1150) {
      p.animator?.playBase(p.age % 5 < 3 ? 'attrack' : 'idle', true);
      if (Math.floor(p.age / 5) > Math.floor((p.age - dt) / 5)) {
        state.stored = 0;
        this.particleSys.emitSunSparkle(p.x, p.y - 30);
      }
    }
    if (p.plantId === 1296) {
      p.specialTimer -= dt;
      if (p.specialTimer > 0) return;
      p.specialTimer += 30;
      p.animator?.playBaseOneShot('rise', 'idle');
      const roll = Math.random();
      const source = this.deckSlots.find((s, idx) => !s.original && !this.pendingCopies.has(s) &&
        idx !== this.selectedCardIndex && (s.plantId === 31 || s.plantId === 4));
      if (roll < 0.01) {
        void this.spawnZombieAt(0, p.row, p.x);
      } else if (roll < 0.11 && source && !usesPresetCardsOnly(this.config)) {
        const pool = NORMAL_CARD_IDS.filter(id => id < 33 && saveManager.isPlantUnlocked(id, this.config));
        this.issuePacket(source, pool[Math.floor(Math.random() * pool.length)] ?? 0);
        if (++state.stored === 3) this.removePlantKilledByZombie(p);
      } else {
        void this.spawnSun(p.x, p.y - 38, p.y + 6, 25);
        this.earnMoney(p, 100);
      }
    }
  }

  private activeGoldMagnet(row: number): PlantInstance | undefined {
    for (const p of this.moneyPlants) {
      if (p.plantId === 1150 && !p.frozenTimer && p.age % 5 < 3 && Math.abs(p.row - row) === 1) return p;
    }
  }

  private produceSun(p: PlantInstance): void {
    if (p.gold && p.plantId !== 1187) {
      if (p.plantId === 1188) {
        let recipient = p;
        if (p.gold.stored >= 10000) {
          // Insertion order is placement order. Overflow goes to the newest flower with room.
          for (const other of this.moneyPlants) if (other.plantId === 1188 && other.gold!.stored < 10000) recipient = other;
        }
        recipient.gold!.stored = Math.min(10000, recipient.gold!.stored + 50);
        this.particleSys.emitSunSparkle(p.x, p.y - 28);
      } else if (p.plantId === 1447) {
        const amount = withdrawDeposit(p.gold.stored);
        p.gold.stored -= amount;
        this.earnMoney(p, 900 + amount);
      } else if (p.plantId === 1446) this.earnMoney(p, p.age >= 120 ? 300 : 100);
      else if (p.plantId === 1136 || p.plantId === 1137) this.earnMoney(p, 25);
      else if (p.plantId === 31 || p.plantId === 1140) {
        this.earnMoney(p, marigoldCoin() + (p.plantId === 1140 ? marigoldCoin() : 0));
      }
      return;
    }
    let amount = p.beh.sunAmount;
    if (p.plantId === 1031 && p.age >= 120) amount = 25;
    if (p.plantId === 1077) amount = p.age >= 60 ? 50 : p.age >= 20 ? 25 : 15;
    void this.spawnSun(p.x + (Math.random() - 0.5) * 18, p.y - 34, p.y + 8, amount);
  }

  private changeWheat(p: PlantInstance): void {
    // Wheat occupies a single main slot throughout its transformations.
    this.wheatPool ??= Object.values(assets.catalog.plants).filter(def => {
      if (!def.hasRig || def.layer !== 'Default' || def.tags.includes('DoubleBoxPlants') ||
          def.tags.includes('UltimatePlants') || def.tags.includes('RedPlant')) return false;
      if (!def.tags.includes('PurplePlants') && !fusionSystem.getRecipesProducing(def.id).some(r => !r.ordered)) return false;
      const beh = getPlantBehavior(def.id);
      return !beh.aquaticOnly && !beh.kind.startsWith('instant_') && beh.kind !== 'blover' &&
        beh.kind !== 'gravebuster' && beh.kind !== 'zombie_present';
    });
    const pool = this.wheatPool.filter(def => def.id !== p.plantId);
    p.wheatTimer = 30;
    if (!pool.length) return;
    const next = pool[Math.floor(Math.random() * pool.length)];
    this.destroyPlantInstance(p);
    this.particleSys.emitFusionBurst(p.x, p.y);
    this.callbacks.onHint?.(`大麦变成了${next.name}`);
    void this.placePlant(next.id, p.row, p.col, { skipEntryEffect: true }).then(plant => {
      if (plant) plant.wheatTimer = 30;
    });
  }

  private restoreReload(p: PlantInstance, seconds: number): void {
    p.armTimer = seconds;
    if (seconds > 0) p.animator?.playBase(p.plantId === 1043 ? 'rest' : 'idle');
  }

  private beginManualShot(p: PlantInstance, row: number, col: number): void {
    if (p.armTimer > 0 || p.manualShot || p.frozenTimer > 0) return;
    const clip = p.animator?.clips.shoot;
    const authored = releaseTimes(clip);
    const preset = CANNONS.get(p.plantId)?.times ?? [0.35];
    const times = authored.length === preset.length ? authored : preset;
    p.manualShot = { row, col, elapsed: 0, times, next: 0 };
    p.armTimer = this.config.zeroCooldown ? clip?.dur ?? 3 : p.beh.attackInterval;
    p.animator?.playBaseOneShot('shoot', p.plantId === 1043 ? 'rest' : 'idle');
    audio.playSfx('Shoop', 0.8, 70);
  }

  private updateManualPlant(p: PlantInstance, dt: number): void {
    if (p.plantId === 915) {
      // The auxiliary barrel remains active while the main cannon reloads.
      p.atkTimer -= dt;
      if (p.atkTimer <= 0 && this.findFurthestOrNearestHostileInRow(p.row, p.x)) {
        p.atkTimer = 1.5 + Math.max(-dt, p.atkTimer);
        p.burstLeft = 2;
        p.burstTimer = 0.5;
        p.animator?.playOverlay('subshoot');
      }
      if (p.burstLeft > 0 && (p.burstTimer -= dt) <= 0) {
        p.burstLeft--;
        p.burstTimer += 1 / 3;
        this.spawnBullet({ p, sx: p.x + 48, sy: p.container.y - 44, row: p.row, vx: 500, vy: 0,
          lobbed: false, kind: 'snowpea', resolvedDamage: this.computePlantDamage(360, p.x, p.y) });
      }
    }
    const before = p.armTimer;
    p.armTimer = Math.max(0, p.armTimer - dt);
    const salvo = p.manualShot;
    if (salvo) {
      salvo.elapsed += dt;
      while (salvo.next < salvo.times.length && salvo.elapsed + 1e-6 >= salvo.times[salvo.next]) {
        salvo.next++;
        if (p.plantId === 1043) {
          this.emitFadingBeam(p.x, p.y - 38, WORLD_W - 20, p.y - 38, 0xb881fa, 38);
          audio.playSfx('DoomShroom', 0.82, 100);
          for (const z of this.zombies) {
            if (!this.isHostileTargetable(z) || z.beh.flying || z.row !== p.row || z.x < p.x) continue;
            this.damageZombie(z, this.computePlantDamage(p.beh.damage, z.x, z.y), { ignoreShield: true });
          }
        } else {
          this.launchCobs(p, salvo.row, salvo.col);
        }
      }
      if (salvo.next >= salvo.times.length) p.manualShot = undefined;
    }
    if (before > 1 && p.armTimer <= 1 && !this.config.zeroCooldown && p.animator?.hasClip('charge')) {
      p.animator.playBaseOneShot('charge', 'idle2', 2);
    }
    if (before > 0 && p.armTimer <= 0) {
      p.animator?.playBase(p.plantId === 1043 ? 'idle' : 'idle2');
      this.particleSys.emitSunSparkle(p.x, p.y - 42);
      audio.playSfx('Shoop', 0.48, 125);
    }
    // Small, quantized readiness bar stays legible even at 3× speed.
    const stage = Math.ceil(36 * p.armTimer / p.beh.attackInterval);
    if (p.reloadStage === stage) return;
    p.reloadStage = stage;
    if (!p.reloadBar) {
      p.reloadBar = new Graphics();
      p.reloadBar.position.set(p.x, p.y + 2);
      this.fxOverlayLayer.addChild(p.reloadBar);
    }
    const bar = p.reloadBar;
    bar.clear().roundRect(-20, -4, 40, 8, 4).fill({ color: 0x26140a, alpha: 0.95 });
    if (stage < 36) bar.roundRect(-18, -2, 36 - stage, 4, 2).fill(stage ? 0xffbf3c : 0x9bff72);
  }

  private launchCobs(p: PlantInstance, row: number, col: number): void {
    const spec = CANNONS.get(p.plantId)!;
    const sx = p.x;
    const sy = p.container.y - 58;
    const x = this.colCenterX(col);
    const y = this.rowGroundY(row);
    const targets = p.plantId === 964 ? this.zombies.filter(z => this.isHostileTargetable(z)) : [];
    const close = targets.filter(z => Math.abs(z.row - row) <= 1 && Math.abs(z.x - x) <= 1.5 * this.cellW);
    audio.playSfx(spec.count > 1 ? 'CannonShoot' : 'CobLaunch', 0.86, 90);
    for (let i = 0; i < spec.count; i++) {
      const pool = close.length && (!i || Math.random() < 0.6) ? close : targets;
      const z = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
      const tx = z?.x ?? x + (i ? (Math.random() - 0.5) * 5 * this.cellW : 0);
      const ty = (z?.y ?? y + (i ? (Math.random() - 0.5) * 3 * this.cellH : 0)) - 34;
      const flight = i ? 0.9 + Math.random() * 0.55 : 1.25;
      this.spawnBullet({ p, row, ...arc(sx, sy, tx, ty, flight, 1400), fragment: i > 0 });
    }
  }

  private manualImpact(b: BulletInstance): void {
    const spec = CANNONS.get(b.manualId!)!;
    const ice = spec.kind === 'icecob';
    const fire = spec.kind === 'firecob';
    const melon = spec.kind === 'melon';
    const radius = spec.radius;
    const y = b.targetY + 34;
    if (b.manualId === 953 && b.fragment) {
      this.explodeBombAt(CHERRY_BOMB_ID, b.targetX, y, 'cherry', { resolved: b.damage });
      return;
    }
    const inside = (x: number, targetY: number) =>
      ((b.targetX - x) / this.cellW) ** 2 + ((y - targetY) / this.cellH) ** 2 <= radius * radius;
    let hits = 0;
    for (const z of this.zombies) {
      if (!this.isHostileTargetable(z)) continue;
      const inRange = inside(z.x, z.y);
      if (b.manualId === 915) {
        this.damageZombie(z, b.damage + z.maxHp * 0.3, { ignoreShield: true, freezeDur: 5, chillDur: 10 });
      }
      if (!inRange && !(b.manualId === 964 && !b.fragment)) continue;
      hits++;
      if (b.manualId === 964 && b.fragment) z.frostStacks = Math.min(20, (z.frostStacks ?? 0) + 1);
      if (fire) this.thaw(z);
      this.damageZombie(z, b.damage, { ignoreShield: true, freezeDur: ice ? 5 : 0, chillDur: ice ? 10 : 0 });
    }
    if (b.splitSource) {
      for (let i = 0; i < Math.max(hits, 6); i++) {
        const tx = b.targetX + (Math.random() - 0.5) * 4 * this.cellW;
        const ty = b.targetY + (Math.random() - 0.5) * 3 * this.cellH;
        this.spawnBullet({ p: b.splitSource, row: b.row, ...arc(b.x, b.y, tx, ty, 0.75 + Math.random() * 0.45, 700),
          kind: 'cherrypea', resolvedDamage: b.damage / 2, fragment: true });
      }
    }
    if (spec.ingredients) {
      for (const p of this.plants.slice()) {
        if (p.slotType !== 'main' || p.dead || (b.manualId !== 915 && !inside(p.x, p.y))) continue;
        for (const seed of spec.ingredients) {
          if (!fusionSystem.canFuse(p.plantId, seed)) continue;
          const action = this.previewTileAction(seed, p.row, p.col, false);
          if (action?.mode !== 'fuse' || action.existing !== p) continue;
          void this.tryPlantOrFuse(seed, p.row, p.col, { free: true, ambient: true });
          break;
        }
      }
    }
    if (melon || b.fragment) this.particleSys.emitSplat(b.x, b.y, ice ? 0x98eaff : 0x99d55a, 7);
    else this.particleSys.emitExplosion(b.x, b.y, radius * this.cellW, ice ? 'ice' : fire ? 'fire' : 'cherry');
    audio.playSfx(melon ? 'MelonImpact' : ice ? 'Frozen' : 'Explosion', 0.8, 90);
  }

  private updatePlants(dt: number): void {
    // An I, Zombie Doom Squash can remove several plants in the same update.
    const plants = this.plantSnapshot;
    plants.length = this.plants.length;
    for (let i = 0; i < this.plants.length; i++) plants[i] = this.plants[i];
    for (let i = plants.length - 1; i >= 0; i--) {
      const p = plants[i];
      if (p.dead) continue;

      if (p.frozenTimer > 0) {
        p.frozenTimer = Math.max(0, p.frozenTimer - dt);
      }
      const plantDt = p.frozenTimer > 0 ? 0 : p.frost >= 50 ? dt * 0.55 : dt;

      p.age += plantDt;
      if ((p.plantId === 968 || p.plantId === 969) && p.hp > p.maxHp && Math.floor(p.age / 3) > Math.floor((p.age - plantDt) / 3)) {
        p.hp = Math.max(p.maxHp, Math.round(p.hp * 0.9));
      }
      if (isRoyalMushroom(p.plantId) && plantDt > 0) {
        p.specialTimer -= plantDt;
        if (p.specialTimer <= 0) {
          p.specialTimer += 30;
          this.summonRoyalAlly(p);
        }
      }
      if (p.gold && plantDt) {
        this.updateMoneyPlant(p, plantDt);
        if (p.dead) continue;
      }
      if (p.umbrellaTimer !== undefined && plantDt) {
        p.umbrellaTimer = Math.max(0, p.umbrellaTimer - plantDt);
        if (!p.umbrellaTimer && this.zombies.length) this.repelFromUmbrella(p);
        if (p.dead) continue;
      }
      if (p.wheatTimer !== undefined && (p.wheatTimer -= plantDt) <= 0) {
        this.changeWheat(p);
        continue;
      }
      if (p.beh.sproutResult && this.config.mode !== 'iz' && p.age >= SPROUT_SECONDS) {
        if (!p.sprout && this.readySprout(this.tileGrid[p.row][p.col]) === p) this.showSprout(p);
        if (p.sprout) p.sprout.y = p.y - 64 + Math.sin(p.age * 4) * 2;
      }
      p.animator?.update(plantDt);
      if (p.maxHp >= 1000) p.rig?.setDamageStage(this.damageStage(p));
      if (p.flashTimer > 0) {
        p.flashTimer = Math.max(0, p.flashTimer - dt);
      }
      if (p.beh.regenPerSec > 0 && p.hp < p.maxHp) {
        p.hp = Math.min(p.maxHp, p.hp + p.beh.regenPerSec * dt);
      }
      p.rig?.setVisualState({
        flash: p.flashTimer,
        frozen: p.frozenTimer > 0,
        chilled: p.frost >= 50,
        ghostAlpha: p.slotType === 'pumpkin' ? 0.85 : 1,
      });

      if (p.beh.kind === 'manual') {
        if (this.config.mode === 'iz' && !p.manualShot && !p.armTimer) {
          const target = this.findNearestHostileInRow(p.row, p.x, WORLD_W);
          if (target) this.beginManualShot(p, target.row, Math.min(this.cols - 1, Math.floor((target.x - BOARD_X) / this.cellW)));
        }
        this.updateManualPlant(p, plantDt);
        continue;
      }

      // Handle burst shots (Repeater / Gatling)
      if (p.burstLeft > 0) {
        p.burstTimer -= plantDt;
        this.releaseBurst(p);
      }

      // Producer logic
      if ((p.plantId === 1031 || p.plantId === 1446) && p.age >= 120 && p.age - plantDt < 120) {
        p.animator?.playBaseOneShot('grow', 'idle2');
        this.particleSys.emitSunSparkle(p.x, p.y - 30);
      }
      if (p.plantId === 1077) {
        if (p.age >= 20 && p.age - plantDt < 20) p.animator?.playBaseOneShot('grow1', 'idle1');
        if (p.age >= 60 && p.age - plantDt < 60) p.animator?.playBaseOneShot('grow2', 'idle2');
      }
      if (p.plantId === 9 || p.plantId === 1038 || p.plantId === 1246) {
        const scared = this.zombies.some(z => this.isHostileTargetable(z) && Math.abs(z.row - p.row) <= 1 &&
          Math.abs(z.x - p.x) <= 1.5 * this.cellW);
        if (scared !== p.scared) {
          p.scared = scared;
          p.animator?.playBaseOneShot(scared ? 'scared' : 'scaredgrow', scared ? 'scaredidle' : 'idle');
          if (scared && p.plantId === 1038) {
            for (const z of this.zombies) {
              if (this.isHostileTargetable(z) && Math.abs(z.row - p.row) <= 1 && Math.abs(z.x - p.x) <= 1.5 * this.cellW) {
                this.applyCold(z, 4, 1.5);
              }
            }
            this.particleSys.emitExplosion(p.x, p.y - 26, 108, 'ice');
          }
        }
        if (scared && p.plantId !== 1246) continue;
      }
      if (this.config.mode !== 'iz' && (p.beh.kind === 'producer' || p.beh.kind === 'shooter_producer' ||
          p.plantId === 1009 || p.plantId === 1324)) {
        p.prodTimer -= plantDt;
        if (p.prodTimer <= 0) {
          if (p.plantId === 1246) p.prodInterval = p.scared ? 25 : Math.max(10, p.prodInterval * 0.5);
          p.prodTimer += p.prodInterval;
          const usedAnim = p.animator?.hasClip('produce') && p.animator.clipHasEvent('produce', 'AnimGive');
          if (usedAnim && p.animator) {
            p.animator.playOverlay('produce', 1);
          } else {
            this.produceSun(p);
          }
        }
      }

      // Gravebuster devours tombstone then drops +50 sun
      if (p.beh.kind === 'gravebuster') {
        p.armTimer -= plantDt;
        if (p.armTimer <= 0) {
          this.clearGraveAt(p.row, p.col);
          void this.spawnSun(p.x, p.y - 24, p.y + 8, 50);
          this.particleSys.emitSunSparkle(p.x, p.y - 24);
          audio.playSfx('Chime', 0.8, 120);
          this.destroyPlantInstance(p);
          continue;
        }
      }

      // Magnet-shroom strips metal armor (bucket/helmet/door) within 3.5 cols
      if (p.beh.kind === 'magnet' || (p.plantId === 1169 && p.hp < p.maxHp)) {
        p.specialTimer -= plantDt;
        if (p.specialTimer <= 0) {
          const maxRange = 3.5 * this.cellW;
          const tgt = this.zombies.find(
            (z) =>
              this.isHostileTargetable(z) &&
              Math.hypot(z.x - p.x, z.y - p.y) <= maxRange &&
              ((z.beh.canPogo && !z.hasVaulted) ||
                (z.a2Hp > 0 && z.beh.armor2Type === 'door') ||
                (z.a1Hp > 0 && (z.beh.armor1Type === 'bucket' || z.beh.armor1Type === 'metal'))),
          );
          const ladder = !tgt && plants.find(other => other.ladder && Math.hypot(other.x - p.x, other.y - p.y) <= maxRange);
          if (tgt || ladder) {
            p.specialTimer = 6.5;
            if (p.plantId === 1169) {
              p.hp = Math.min(p.maxHp, p.hp + 500);
              p.animator?.playOverlay('electric');
            }
            if (ladder) {
              this.removeLadder(ladder);
              this.emitFadingBeam(p.x, p.y - 34, ladder.x, ladder.y - 38, 0x38bdf8, 4);
            } else if (tgt?.beh.canPogo && !tgt.hasVaulted) {
              tgt.hasVaulted = true;
              tgt.jump = undefined;
              tgt.container.y = tgt.y;
              tgt.rig?.setShadowVisible(true);
              tgt.rig?.setPartGroupVisible('pogo', false);
              tgt.beh = { ...tgt.beh, speedPxPerSec: 13 };
              tgt.animator?.playBase('walk', true);
            } else if (tgt && tgt.a2Hp > 0 && tgt.beh.armor2Type === 'door') {
              tgt.a2Hp = 0;
              tgt.rig?.setPartGroupVisible('armor2', false);
            } else if (tgt) {
              tgt.a1Hp = 0;
              tgt.rig?.setPartGroupVisible('armor1', false);
              this.groundBalloon(tgt);
            }
            if (tgt) {
              this.emitFadingBeam(p.x, p.y - 34, tgt.x, tgt.y - 38, 0x38bdf8, 4);
              this.particleSys.emitArmorDrop(tgt.x, tgt.y, 0x94a3b8);
            }
            audio.playSfx('MagnetShroom', 0.8, 120);
          } else {
            p.specialTimer = 1.0;
          }
        }
      }

      // Ultimate plant signature specials
      if (p.beh.isUltimateSpecial) {
        p.specialTimer -= plantDt;
        if (p.specialTimer <= 0) {
          const kind = p.beh.isUltimateSpecial;
          if (kind === 'star_rain') {
            p.specialTimer = 4.2;
            const hostiles = this.zombies.filter((z) => this.isHostileTargetable(z));
            for (let k = 0; k < Math.min(6, hostiles.length); k++) {
              const tgt = hostiles[k];
              const dx = tgt.x - p.x;
              const dy = tgt.y - 38 - (p.y - 44);
              const len = Math.max(1, Math.hypot(dx, dy));
              this.spawnBullet({
                p,
                sx: p.x + (k - 2.5) * 14,
                sy: p.y - 54,
                vx: (dx / len) * 440,
                vy: (dy / len) * 440,
                row: -1,
                lobbed: false,
                homing: true,
              });
            }
          } else if (kind === 'solar_beam') {
            p.specialTimer = 5.5;
            const hasRowEnemy = this.zombies.some((z) => this.isHostileTargetable(z) && z.row === p.row);
            if (hasRowEnemy) {
              this.emitFadingBeam(p.x + 20, p.y - 38, WORLD_W - 20, p.y - 38, 0xfde047, 12);
              for (const z of this.zombies) {
                if (this.isHostileTargetable(z) && z.row === p.row && z.x >= p.x - 10) {
                  this.damageZombie(z, this.computePlantDamage(180, z.x, z.y), { ignoreShield: true });
                }
              }
              void this.spawnSun(p.x, p.y - 34, p.y + 8, 50);
            } else {
              p.specialTimer = 1.5;
            }
          } else if (kind === 'hypno_pulse') {
            p.specialTimer = 6.0;
            const tgt = this.zombies.find(
              (z) =>
                this.isHostileTargetable(z) &&
                !z.beh.isBoss &&
                !z.beh.isLeader &&
                Math.hypot(z.x - p.x, z.y - p.y) <= this.cellW * 2.6,
            );
            if (tgt) {
              this.emitFadingBeam(p.x, p.y - 32, tgt.x, tgt.y - 36, 0xe879f9, 8);
              this.damageZombie(tgt, 20, { hypno: true });
            } else {
              p.specialTimer = 1.2;
            }
          } else if (kind === 'cherry_god') {
            p.specialTimer = 3.2;
            const near = this.zombies.some(
              (z) => this.isHostileTargetable(z) && Math.hypot(z.x - p.x, z.y - p.y) <= this.cellW * 1.9,
            );
            if (near) {
              this.particleSys.emitExplosion(p.x, p.y - 26, this.cellW * 1.9, 'fire');
              audio.playSfx('CherryBomb', 0.72, 180);
              for (const z of this.zombies) {
                if (this.isHostileTargetable(z) && Math.hypot(z.x - p.x, z.y - p.y) <= this.cellW * 1.9) {
                  this.damageZombie(z, this.computePlantDamage(260, z.x, z.y), { ignoreShield: true });
                }
              }
            } else {
              p.specialTimer = 1.0;
            }
          } else if (kind === 'frost_fume') {
            p.specialTimer = 4.5;
            const targets = this.zombies.filter(
              (z) => this.isHostileTargetable(z) && z.row === p.row && z.x >= p.x - 10,
            );
            if (targets.length > 0) {
              this.emitFadingBeam(p.x + 24, p.y - 32, Math.min(WORLD_W - 20, p.x + 5 * this.cellW), p.y - 32, 0x38bdf8, 18);
              for (const z of targets) {
                this.damageZombie(z, this.computePlantDamage(140, z.x, z.y), {
                  ignoreShield: true,
                  chillDur: 5.0,
                  freezeDur: 1.5,
                });
              }
            } else {
              p.specialTimer = 1.2;
            }
          } else if (kind === 'obsidian_wall') {
            p.specialTimer = 4.0;
            for (const ally of this.plants) {
              if (!ally.dead && Math.abs(ally.row - p.row) <= 1 && Math.abs(ally.col - p.col) <= 1) {
                ally.hp = Math.min(ally.maxHp, ally.hp + 120);
              }
            }
            for (const z of this.zombies) {
              if (this.isHostileTargetable(z) && Math.hypot(z.x - p.x, z.y - p.y) <= this.cellW * 1.3) {
                this.damageZombie(z, this.computePlantDamage(100, z.x, z.y), { ignoreShield: true });
              }
            }
          } else if (kind === 'laser') {
            p.specialTimer = 2.8;
            const targets = this.zombies.filter(
              (z) => this.isHostileTargetable(z) && z.row === p.row && z.x >= p.x - 10,
            );
            if (targets.length > 0) {
              this.emitFadingBeam(p.x + 26, p.y - 40, WORLD_W - 20, p.y - 40, 0x22d3ee, 9);
              for (const z of targets) {
                this.damageZombie(z, this.computePlantDamage(300, z.x, z.y), { ignoreShield: true });
              }
            } else {
              p.specialTimer = 0.8;
            }
          }
        }
      }

      if (p.plantId === 1036 || p.plantId === 1044) {
        const local = this.zombies.filter(z => this.isHostileTargetable(z) && !z.beh.flying && z.row === p.row &&
          Math.abs(z.x - p.x) <= 0.74 * this.cellW);
        if (local.some(z => Math.abs(z.x - p.x) <= 42)) {
          if (p.plantId === 1036) {
            for (const z of local) this.applyCold(z, 10, 4);
            this.particleSys.emitExplosion(p.x, p.y - 24, 65, 'ice');
            audio.playSfx('Frozen', 0.8, 90);
          } else {
            const damage = this.computePlantDamage(p.beh.explodeDamage * local.length, p.x, p.y);
            for (const z of local) this.damageZombie(z, damage, { ignoreShield: true });
            this.particleSys.emitExplosion(p.x, p.y - 24, 65, 'doom');
            audio.playSfx('DoomShroom', 0.8, 90);
          }
          this.destroyPlantInstance(p);
          continue;
        }
      }

      // Mine arming & trigger
      if (p.beh.kind === 'mine') {
        if (!p.armed) {
          p.armTimer -= plantDt;
          if (p.armTimer <= 0) {
            p.armed = true;
            p.animator?.playBaseOneShot('rise', 'armed');
            this.particleSys.emitSunSparkle(p.x, p.y - 24);
          }
        } else {
          const hit = this.findNearestHostileInRow(p.row, p.x, 42);
          if (hit && !hit.beh.flying) {
            this.triggerBombPlant(p, 'cherry');
            continue;
          }
        }
      }

      // Squash leap smash
      if (p.beh.kind === 'squash') {
        const doom = p.def.scriptClass === 'DoomSquash';
        const hit = doom
          ? this.findNearestHostileInRow(p.row, p.x, 3 * this.cellW, 2 * this.cellW)
          : this.findNearestHostileInRow(p.row, p.x, 78);
        if (hit) {
          audio.playSfx(['SquashHmm', 'SquashHmm2'], 0.9, 100);
          p.x = hit.x;
          p.y = hit.y;
          if (doom && this.config.mode === 'iz') {
            for (const other of plants) {
              if (other !== p && !other.dead && Math.hypot(other.x - p.x, other.y - p.y) <= p.beh.explodeRadius) {
                this.destroyPlantInstance(other);
              }
            }
          }
          this.triggerBombPlant(p, doom ? 'doom' : 'cherry');
          continue;
        }
      }

      // Chomper devour and digestion.
      if (p.beh.kind === 'chomper') {
        if (p.chewTimer <= 0 && p.atkTimer > 0) {
          p.atkTimer -= plantDt;
          continue;
        }
        if (p.chewTimer > 0) {
          p.chewTimer -= plantDt;
          if (p.chewTimer <= 0) this.finishChewing(p);
        } else if (p.plantId === 1174) {
          this.biteGroup(p);
        } else {
          const hit = this.zombies.find(
            (z) => this.isHostileTargetable(z) && !z.beh.flying && z.row === p.row && z.x >= p.x - 10 && z.x <= p.x + 88,
          );
          if (hit) {
            audio.playSfx('BigChomp', 0.95, 100);
            const heavy = hit.beh.isBoss || hit.beh.isLeader || hit.beh.gargantuar || hit.beh.vehicle;
            if (heavy) {
              // A failed bite does not trigger digestion rewards.
              this.damageZombie(hit, this.computePlantDamage(40, hit.x, hit.y), { ignoreShield: true });
              p.atkTimer = 1.5;
              p.animator?.playOverlay('attack');
            } else {
              this.damageZombie(hit, 99999, { ignoreShield: true, trueDamage: true });
              p.chewTimer = p.plantId === 1015 ? 20 : p.plantId === 5 || p.plantId === 1011 ? 30 : 40;
              p.atkTimer = 1.0;
              p.animator?.playOverlay('attack', 1, p.animator.hasClip('chew') ? 'chew' : 'idle');
              if (p.plantId === 1016) this.explodeBombAt(CHERRY_BOMB_ID, p.x + this.cellW, p.y, 'cherry');
            }
          }
        }
      }

      // Spike / Caltrop continuous ground damage
      if (p.beh.kind === 'spike') {
        if (p.rootTimers) {
          for (let i = 0; i < p.rootTimers.length; i++) p.rootTimers[i] = Math.max(0, p.rootTimers[i] - plantDt);
        }
        p.atkTimer -= plantDt;
        if (p.atkTimer <= 0) {
          const atkSpd = this.config.modifiers?.plantAtkSpeedMult ?? 1;
          p.atkTimer += p.beh.attackInterval / p.beh.shotCount / Math.max(0.2, atkSpd);
          let hit = p.plantId === 1487 && this.strikeRoots(p);
          for (const z of this.zombies) {
            const width = p.plantId === 1487 ? this.cellW : 42;
            if (this.isHostileTargetable(z) && !z.beh.flying && z.row === p.row && Math.abs(z.x - p.x) < width) {
              this.damageZombie(z, this.computePlantDamage(p.beh.damage, z.x, z.y), {
                ignoreShield: true, chillDur: p.beh.chillDur, freezePoints: p.beh.freezePoints,
              });
              hit = true;
            }
          }
          if (hit) {
            p.animator?.playOverlay(p.animator.hasClip('attack') ? 'attack' : 'shoot');
            if (p.plantId === 1419) void this.spawnSun(p.x, p.y - 20, p.y + 8, 5);
          }
        }
      }

      // Tangle Kelp aquatic pull (Boss / Leader immune -> capped at 600 dmg)
      if (p.beh.kind === 'kelp') {
        const hit = this.findNearestHostileInRow(p.row, p.x, 52);
        if (hit) {
          this.particleSys.emitWaterSplash(hit.x, hit.y);
          audio.playSfx('ZombieSplash', 0.9, 100);
          const isHeavy = hit.beh.isBoss || hit.beh.isLeader;
          const dmg = isHeavy ? this.computePlantDamage(600, hit.x, hit.y) : 99999;
          this.damageZombie(hit, dmg, { ignoreShield: true, trueDamage: !isHeavy });
          this.destroyPlantInstance(p);
          continue;
        }
      }

      if (p.beh.kind === 'shooter' || p.beh.kind === 'shooter_producer' || p.plantId === 1007 ||
          (p.plantId === 1011 && p.chewTimer > 0)) {
        if ((p.def.baseChain.includes('Cactus') || p.plantId === 1076) && p.burstLeft === 0) {
          const raised = this.zombies.some(z => z.beh.flying && z.row === p.row && z.x >= p.x - 10 && this.isHostileTargetable(z));
          if (raised !== Boolean(p.raised)) {
            p.raised = raised;
            if (p.plantId !== 1076) {
              p.animator?.playBaseOneShot(raised ? 'rise' : 'lower', raised ? 'idle2' : 'idle');
              p.atkTimer = Math.max(p.atkTimer, raised ? 0.67 : 0.69);
            }
          }
        }
        if (p.plantId === 1175) {
          p.specialTimer -= plantDt;
          if (p.specialTimer <= 0) {
            const near = this.findNearestHostileInRow(p.row, p.x, this.cellW * 2, this.cellW);
            p.specialTimer = near ? 4 : 0.2;
            if (near) {
              p.animator?.playOverlay('attack');
              this.particleSys.emitWaterSplash(near.x, near.y);
              this.damageZombie(near, this.computePlantDamage(100, p.x, p.y), {
                knockbackPx: near.beh.isBoss || near.beh.isLeader ? 0 : this.cellW * 0.65,
              });
            }
          }
        }
        p.atkTimer -= plantDt;
        if (p.atkTimer <= 0 && p.burstLeft === 0) {
          if (!this.hasShooterTarget(p)) {
            if (p.plantId === 1161) p.volleyStreak = 0;
            continue;
          }
          let interval = p.beh.attackInterval;
          if (p.plantId === 1161) interval /= this.gatlingSpeed(p);
          if (p.plantId === 1007) {
            const near = this.findNearestHostileInRow(p.row, p.x, 4 * this.cellW, 0);
            if (near) interval = Math.max(0.5, (near.x - p.x) / (this.cellW * 2.5));
          }
          const base = this.tileGrid[p.row][p.col].base;
          if (base?.plantId === 1112 && p.def.baseChain.includes('Cabbage')) {
            interval *= p.def.tags.includes('UltimatePlants') ? 0.75 : 2 / 3;
          }
          interval /= Math.max(0.2, this.config.modifiers?.plantAtkSpeedMult ?? 1);
          // Carry the sub-frame remainder only while firing continuously.
          p.atkTimer = interval + Math.max(-plantDt, p.atkTimer);
          this.startVolley(p, interval);
        }
      }
    }
  }

  private gatlingSpeed(p: PlantInstance): number {
    const shots = p.volleyStreak ?? 0;
    return shots >= 300 ? 2.25 : shots >= 100 ? 1.5 : 1;
  }

  private startVolley(p: PlantInstance, interval: number): void {
    const animator = p.animator;
    const three = p.beh.lanes === 'three' && animator?.hasClip('shoot2');
    const animation = p.plantId === 1076 ? (p.raised ? 'shoot2' : 'shoot') + (p.age >= 120 ? '_grown' : '')
      : p.def.baseChain.includes('Cactus') ? (p.raised ? 'shoot2' : 'shoot1')
      : p.plantId === 1161 ? 'shoot_loop'
      : p.beh.lanes === 'radial' && animator?.hasClip('attack') ? 'attack' : three ? 'shoot2' : 'shoot';
    const clip = animator?.clips[animation];
    const times = releaseTimes(clip);
    const speed = Math.max(1, (clip?.dur ?? 0) / interval, p.beh.attackInterval / interval);
    if (three && animator) {
      animator.playOverlay('shoot1', speed);
      animator.playOverlay('shoot2', speed);
      animator.playOverlay('shoot3', speed);
    } else if (clip && animator) {
      const raisedIdle = p.plantId === 1076 ? p.age >= 120 : p.raised;
      animator.playOverlay(animation, speed, raisedIdle ? 'idle2' : p.armed && p.beh.kind === 'mine' ? 'armed' : 'idle');
    }
    // Match the authored cadence but never multiply a four-event animation
    // by a second four-shot burst. Missing art uses the same shot count.
    const count = p.plantId === 1076 && p.age >= 120 ? 4 : p.plantId === 1079 && p.raised ? 2 : p.beh.shotCount;
    const gap = times.length > 1 ? (times[1] - times[0]) / speed : 0.15 / speed;
    p.burstLeft = p.burstSize = count;
    p.burstTimer = Math.min(interval * 0.65, (times[0] ?? 0) / speed);
    p.burstInterval = Math.min(gap, (interval - p.burstTimer) / count);
    this.releaseBurst(p);
  }

  private releaseBurst(p: PlantInstance): void {
    while (p.burstLeft > 0 && p.burstTimer <= 1e-6) {
      const first = p.burstLeft === p.burstSize;
      p.burstLeft--;
      p.burstTimer += p.burstInterval;
      this.spawnShotVolley(p, first);
    }
  }

  private hasShooterTarget(p: PlantInstance): boolean {
    const maxDist = p.beh.rangeCols * this.cellW;
    const isTower = this.config.mode === 'tower';
    if (this.moneyPlants.size && p.beh.lanes === 'single' && this.activeGoldMagnet(p.row)) return true;
    for (const z of this.zombies) {
      if (!this.isHostileTargetable(z)) continue;
      if (p.plantId === 1085) {
        if (z.beh.flying) return true;
        continue;
      }
      if (p.plantId === 1082 && !z.beh.flying) continue;
      if (z.submerged && p.beh.lanes === 'single') continue;
      if (z.beh.flying && p.beh.lanes === 'single' && p.beh.bulletKind !== 'cactus') continue;
      if (p.beh.lanes === 'radial') {
        if (this.inGloomRadius(p, z)) return true;
        if (p.plantId === 1300 && p.row === z.row && z.x > p.x) return true;
        continue;
      }
      if (isTower) {
        if (Math.hypot(z.x - p.x, z.y - p.y) <= Math.max(maxDist, this.cellW * 3.8)) return true;
        continue;
      }
      if (p.beh.lanes === 'homing' || p.beh.lanes === 'five') return true;
      if (p.plantId === 999 && z.x >= p.x - 10) return true;
      if (p.beh.splitShot && z.row === p.row) return true;
      if (p.beh.lanes === 'three' || p.plantId === 1342) {
        if (Math.abs(z.row - p.row) <= 1 && z.x >= p.x - 10 && z.x <= WORLD_W - 20) return true;
      } else if (z.row === p.row && z.x >= p.x - 10 && z.x <= Math.min(WORLD_W - 20, p.x + maxDist)) {
        return true;
      }
    }
    return false;
  }

  private inGloomRadius(p: PlantInstance, z: ZombieInstance): boolean {
    const dx = (z.x - p.x) / this.cellW;
    const dy = z.row - p.row;
    return dx * dx + dy * dy <= p.beh.rangeCols ** 2;
  }

  private spawnShotVolley(p: PlantInstance, playSound: boolean): void {
    // Phoenix death volleys outlive the rig. They only use the lawn coordinates.
    if (p.plantId === 999) {
      if (playSound) audio.playSfx('Throw2', 0.52, 70);
      for (let row = 0; row < this.rows; row++) {
        this.spawnBullet({ p, sx: p.x + 16, sy: this.rowGroundY(row) - 44, vx: 440, vy: 0, row, lobbed: false });
      }
      return;
    }
    if (p.beh.lanes === 'radial') {
      if (playSound) audio.playSfx('Fume', 0.68, 80);
      this.particleSys.emitGloomPulse(p.x, p.y - 30, p.beh.rangeCols * this.cellW);
      const damage = this.computePlantDamage(p.beh.damage, p.x, p.y);
      for (const z of this.zombies) {
        if (this.isHostileTargetable(z) && this.inGloomRadius(p, z)) {
          this.damageZombie(z, damage, { ignoreShield: true, chillDur: p.beh.chillDur, freezePoints: p.beh.freezePoints });
        }
      }
      if (p.plantId === 1300) {
        for (let i = 0; i < 8; i++) {
          const angle = i * Math.PI / 4;
          this.spawnBullet({ p, sx: p.x, sy: p.y - 40, vx: 400 * Math.cos(angle), vy: 400 * Math.sin(angle), row: -1, lobbed: false });
        }
      }
      return;
    }
    const backward = p.beh.splitShot && !playSound && this.config.mode !== 'tower';
    const off = p.rig ? p.rig.getShootOffset(p.beh.splitShot ? (backward ? 1 : 0) : undefined) : { dx: 26, dy: -46 };
    const sc = p.rig ? p.container.scale.x : UNITY_ENTITY_SCALE;
    const sx = p.x + off.dx * sc;
    const sy = p.raised ? p.container.y - 78 : p.container.y + off.dy * sc;

    if (playSound) {
      const sfxKey =
        p.beh.lanes === 'pierce_all'
          ? 'Fume'
          : p.beh.lanes === 'pierce_short'
            ? 'Puff'
            : p.beh.lanes === 'lob'
              ? 'Throw'
              : 'Throw2';
      audio.playSfx(sfxKey, 0.52, 70);
    }

    if (this.config.mode === 'tower' && p.beh.lanes !== 'five' && p.beh.lanes !== 'homing') {
      const tgt = this.findNearestHostileAnywhere(p.x, p.y - 34);
      const dx = tgt ? tgt.x - sx : 1;
      const dy = tgt ? (tgt.y - 38) - sy : 0;
      const len = Math.max(1, Math.hypot(dx, dy));
      const spd = 470;
      this.spawnBullet({
        p,
        sx,
        sy,
        vx: (dx / len) * spd,
        vy: (dy / len) * spd,
        row: -1,
        lobbed: false,
      });
      return;
    }

    if (backward) {
      this.spawnBullet({ p, sx: Math.min(sx, p.x - 12), sy, vx: -440, vy: 0, row: p.row, lobbed: false, bounce: true });
      return;
    }

    if (p.plantId === 1161) {
      const vx = 440 * this.gatlingSpeed(p);
      p.volleyStreak = (p.volleyStreak ?? 0) + 1;
      for (let n = -1; n <= 1; n++) {
        this.spawnBullet({ p, sx, sy: sy + n * 13, vx, vy: 0, row: p.row, lobbed: false });
      }
      return;
    }

    if (p.beh.lanes === 'three') {
      for (let dr = -1; dr <= 1; dr++) {
        const tr = p.row + dr;
        const edge = tr < 0 || tr >= this.rows;
        this.spawnBullet({
          p, sx: edge ? sx - 14 : sx,
          sy: sy + dr * (edge ? 12 : this.cellH * 0.25),
          vx: 430, vy: edge ? 0 : dr * (this.cellH / 0.35),
          row: edge ? p.row : tr, lobbed: false,
        });
      }
      return;
    }

    if (p.beh.lanes === 'five') {
      const angles = [0, Math.PI, -Math.PI * 0.5, -Math.PI * 0.22, Math.PI * 0.22];
      for (const ang of angles) {
        this.spawnBullet({
          p,
          sx: p.x,
          sy: p.y - 36,
          vx: Math.cos(ang) * 410,
          vy: Math.sin(ang) * 410,
          row: -1,
          lobbed: false,
          homing: p.plantId === 1085,
        });
      }
      return;
    }

    if (p.beh.lanes === 'homing') {
      this.spawnBullet({ p, sx, sy, vx: 380, vy: -40, row: -1, lobbed: false, homing: true });
      return;
    }

    if (p.beh.lanes === 'lob') {
      if (p.plantId === 1342) {
        for (const z of this.zombies) {
          if (this.isHostileTargetable(z) && Math.abs(z.row - p.row) <= 1 && z.x >= p.x - 10) this.lobAt(p, sx, sy, z);
        }
      } else {
        this.lobAt(p, sx, sy, this.findFurthestOrNearestHostileInRow(p.row, p.x));
      }
      return;
    }

    if (p.beh.lanes === 'pierce_short' || p.beh.lanes === 'pierce_all') {
      this.spawnBullet({
        p,
        sx,
        sy,
        vx: 470,
        vy: 0,
        row: p.row,
        lobbed: false,
        pierce: p.beh.lanes === 'pierce_all' ? Infinity : 1,
        lifeMax: (p.beh.rangeCols * this.cellW) / 470,
      });
      return;
    }

    const roller = p.beh.bulletKind === 'rollingnut' || p.beh.bulletKind === 'debris';
    this.spawnBullet({
      p, sx, sy: roller ? p.y - 14 : sy, vx: roller ? 360 : 440, vy: 0, row: p.row, lobbed: false,
      kind: p.plantId === 1076 && !p.raised ? 'puff' : undefined,
      pierce: roller ? Infinity : p.plantId === 36 ? 2 :
        p.plantId === 1079 || (p.plantId === 1427 && p.raised) || p.beh.bulletKind === 'frostspike' ? 3 : 1,
    });
  }

  private lobAt(p: PlantInstance, sx: number, sy: number, target: ZombieInstance | null): void {
    const tx = target ? Math.max(p.x, target.x - 12) : p.x + 360;
    const row = target?.row ?? p.row;
    const ty = this.rowGroundY(row) - 34;
    const flightT = Math.max(0.45, Math.min(0.95, Math.abs(tx - sx) / 480));
    this.spawnBullet({ p, row, ...arc(sx, sy, tx, ty, flightT, 880) });
  }

  private projectileSprite(kind: BulletKind, sprite?: Sprite): Sprite {
    const tex = assets.getCachedTexture(assets.getBulletTextureUrl(kind))
      ?? assets.getCachedTexture(assets.getBulletTextureUrl('pea'));
    const sp = sprite ?? this.bulletSprites.pop() ?? new Sprite();
    if (tex) {
      sp.texture = tex;
      sp.scale.set(projectileSize(kind) / Math.max(1, tex.width, tex.height));
    }
    sp.anchor.set(0.5);
    sp.rotation = 0;
    sp.tint = 0xffffff;
    return sp;
  }

  private spawnBullet(params: {
    p: PlantInstance | ZombieInstance;
    sx: number;
    sy: number;
    vx: number;
    vy: number;
    row: number;
    lobbed: boolean;
    homing?: boolean;
    bounce?: boolean;
    gravity?: number;
    tx?: number;
    ty?: number;
    pierce?: number;
    lifeMax?: number;
    kind?: BulletKind;
    resolvedDamage?: number;
    goldShot?: ZombieInstance | true;
    fragment?: boolean;
  }): void {
    const p = 'plantId' in params.p ? params.p : null;
    const beh = p?.beh ?? getPlantBehavior(0);
    let kind: BulletKind = params.kind ?? (p ? beh.bulletKind : 'hypnopea');
    let butterDur = beh.butterDur;
    if (kind === 'kernel' && Math.random() < 0.25) {
      kind = 'butter';
      butterDur = 4.0;
    }
    let sunDropAmount: number | undefined;
    if (p) p.shotsFired++;
    const fourth = p && p.shotsFired % 4 === 0;
    if (fourth && p.plantId === 987) kind = 'quickice';
    if (fourth && p.plantId === 988) kind = 'quicklight';
    const swift = kind === 'quickice' || kind === 'quicklight';
    const pierce = swift ? Infinity : kind === 'blazepea' || kind === 'lightspike' ||
      p?.plantId === 908 || p?.plantId === 987 ? 3 : params.pierce ?? 1;
    if (p?.plantId === 1000 && p.shotsFired % 3 === 0) {
      sunDropAmount = 5;
      kind = 'sunspark';
    }

    const sprite = this.projectileSprite(kind);
    if (params.fragment && p?.plantId === 964) sprite.scale.set(sprite.scale.x * 0.45);
    const sporeColor = beh.charmShot === 'rainbow' ? Math.floor(Math.random() * SPORE_COLORS.length) : undefined;
    if (sporeColor !== undefined) sprite.tint = SPORE_COLORS[sporeColor];
    if (p?.gold) {
      const url = moneyTexture(p.plantId, kind);
      const frame = url && assets.getCachedTexture(url);
      if (frame) {
        sprite.texture = frame;
        sprite.scale.set((p.plantId === 1503 ? 54 : projectileSize(kind)) / Math.max(frame.width, frame.height));
      }
    }
    sprite.position.set(params.sx, params.sy);
    this.projectileLayer.addChild(sprite);
    const shadowTex = params.lobbed && assets.getCachedTexture('assets/bullets/shadow.webp');
    let shadow: Sprite | undefined;
    if (shadowTex) {
      shadow = new Sprite(shadowTex);
      shadow.anchor.set(0.5);
      shadow.position.set(params.sx, params.p.y);
      shadow.width = projectileSize(kind);
      shadow.height = shadow.width * 0.35;
      shadow.alpha = 0.43;
      this.groundLayer.addChild(shadow);
    }

    const b: BulletInstance = {
      x: params.sx,
      y: params.sy,
      vx: params.vx * (swift ? 1.75 : 1),
      vy: params.vy * (swift ? 1.75 : 1),
      gravity: params.gravity ?? 0,
      targetX: params.tx ?? params.sx + 400,
      targetY: params.ty ?? params.sy,
      row: params.row,
      kind,
      damage: params.resolvedDamage ?? (!p ? 20 : this.computePlantDamage(
        kind === 'butter' ? p.gold ? beh.damage + 20 : Math.max(40, beh.damage * 2) : beh.damage,
        params.sx,
        params.sy,
      )),
      pierceLeft: pierce,
      homing: Boolean(params.homing),
      airOnly: p?.raised || p?.plantId === 1082 || p?.plantId === 1085,
      plantId: p?.plantId,
      lobbed: params.lobbed,
      ignited: false,
      splashRadius: !p && kind === 'cherrypea' ? 75 : beh.splashRadius,
      splashRatio: !p && kind === 'cherrypea' ? 0.5 : beh.splashRatio,
      chillDur: beh.chillDur,
      freezeDur: beh.freezeDur,
      freezePoints: p?.plantId === 915 && !params.lobbed ? 10 : beh.freezePoints ?? 0,
      butterDur,
      knockbackPx: beh.knockbackPx,
      charmShot: beh.charmShot,
      sporeColor,
      fromHypnoZombie: !p,
      goldShot: params.goldShot,
      manualId: beh.kind === 'manual' && params.lobbed ? p?.plantId : undefined,
      splitSource: p?.plantId === 953 && !params.fragment ? p : undefined,
      fragment: params.fragment,
      sunDropAmount,
      hitIds: pierce > 1 ? new Set<number>() : undefined,
      bounce: Boolean(params.bounce),
      shadow,
      sprite,
      life: params.lifeMax ?? 4.5,
    };
    if (this.moneyPlants.size && p && !b.lobbed && !b.homing && b.row >= 0 && b.vx > 0 && !b.vy) {
      const magnet = this.activeGoldMagnet(b.row);
      if (magnet) {
        b.row = magnet.row;
        b.vy = Math.sign(magnet.row - p.row) * 300;
        if (magnet.gold!.stored < 500) {
          magnet.gold!.stored += 25;
          this.earnMoney(magnet, 25);
        }
      }
    }
    this.bullets.push(b);
  }

  private updateBullets(dt: number): void {
    if (!this.bullets.length) return;
    const rowBuckets = this.rowTargets;
    const allHostiles = this.allTargets;
    allHostiles.length = 0;
    for (const row of rowBuckets) row.length = 0;
    for (const z of this.zombies) {
      if (!this.isHostileTargetable(z)) continue;
      allHostiles.push(z);
      if (z.row >= 0 && z.row < this.rows) {
        rowBuckets[z.row].push(z);
      }
    }

    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      const step = Math.min(dt, b.life);
      const startX = b.x;
      const startY = b.y;
      b.life -= step;

      let aimingHigh = Boolean(b.airOnly);
      if (b.homing) {
        const tgt = this.findNearestHostileAnywhere(b.x, b.y, b.kind === 'cactus' || !!b.airOnly);
        if (tgt && (!b.airOnly || tgt.beh.flying)) {
          aimingHigh = tgt.beh.flying;
          const dx = tgt.x - b.x;
          const dy = (tgt.y - (aimingHigh ? 78 : 42)) - b.y;
          const len = Math.max(1, Math.hypot(dx, dy));
          const scale = Math.min(420 / len, 1 / dt);
          b.vx = dx * scale;
          b.vy = dy * scale;
        }
      }

      b.x += b.vx * step;
      b.y += (b.vy + 0.5 * b.gravity * step) * step;
      b.vy += b.gravity * step;
      if (b.bounce && b.vx < 0 && b.x <= CAM_X_BATTLE + 10) {
        b.x = 2 * (CAM_X_BATTLE + 10) - b.x;
        b.vx = -b.vx;
        b.bounce = false;
      }

      // ThreePeater settles nicely into its target row line
      if (!b.lobbed && b.row >= 0 && b.vy !== 0) {
        const desiredY = this.rowGroundY(b.row) - 44;
        if ((b.vy > 0 && b.y >= desiredY) || (b.vy < 0 && b.y <= desiredY)) {
          b.y = desiredY;
          b.vy = 0;
        }
      }

      b.sprite.position.set(b.x, b.y);
      if (b.shadow) b.shadow.x = b.x;
      if (b.manualId && b.manualId !== 1132) {
        b.sprite.rotation = Math.atan2(b.vy, b.vx) + Math.PI / 2;
      } else if (b.kind.includes('star') || b.lobbed || b.kind === 'rollingnut' || b.kind === 'debris') {
        b.sprite.rotation += step * (b.lobbed ? 7 : 13);
      }

      if (b.x < -60 || b.x > WORLD_W + 60 || (!b.lobbed && b.y < -120) || b.y > VIEW_H + 80) {
        this.removeBulletAt(i);
        continue;
      }

      // Torchwood ignites passing peas
      if (!b.ignited && !b.lobbed && !b.fromHypnoZombie && (b.kind === 'pea' || b.kind === 'snowpea' || b.kind === 'hypnopea')) {
        const col = Math.floor((b.x - BOARD_X) / this.cellW);
        if (col >= 0 && col < this.cols && b.row >= 0 && b.row < this.rows) {
          const slot = this.tileGrid[b.row][col];
          const hasTorch = slot.mains.some((m) => m.beh.kind === 'torch' && (b.kind !== 'hypnopea' || m.plantId === 1394));
          if (hasTorch) {
            b.ignited = true;
            if (b.kind === 'snowpea') {
              b.kind = 'pea';
              b.chillDur = 0;
              b.freezePoints = 0;
              this.projectileSprite('pea', b.sprite);
            } else {
              b.kind = 'firepea';
              b.damage *= 2;
              b.splashRadius = 70;
              b.splashRatio = 0.45;
              this.projectileSprite('firepea', b.sprite);
              audio.playSfx(['FirePea', 'Ignite'], 0.55, 80);
            }
          }
        }
      }

      const candidates = b.row >= 0 && b.row < this.rows ? rowBuckets[b.row] : allHostiles;
      if (b.lobbed) {
        if (b.vy > 0 && b.y >= b.targetY) {
          // Land on the analytical aim point, independent of frame overshoot.
          b.x = b.targetX;
          b.y = b.targetY;
          if (b.goldShot) {
            this.goldImpact(b);
            this.removeBulletAt(i);
            continue;
          }
          if (b.manualId) {
            this.manualImpact(b);
            this.removeBulletAt(i);
            continue;
          }
          let nearest: ZombieInstance | null = null;
          let distance = 42;
          for (const z of candidates) {
            const d = Math.abs(z.x - b.x);
            if (d < distance && this.isHostileTargetable(z)) {
              distance = d;
              nearest = z;
            }
          }
          this.applyBulletImpact(b, nearest, allHostiles);
          this.removeBulletAt(i);
        } else if (b.life <= 0) this.removeBulletAt(i);
        continue;
      }

      // Test the full swept path, including the last partial frame of a
      // short-range spore. Resolve front to back even when spawn order differs.
      const dx = b.x - startX;
      const dy = b.y - startY;
      let flower: PlantInstance | undefined;
      let absorbAt = Infinity;
      if (this.endoFlames.size) {
        for (const p of this.endoFlames) {
          if (b.row >= 0 && p.row !== b.row) continue;
          const at = contactFraction(startX, startY, dx, dy, p.x, p.y);
          if (at < absorbAt) { flower = p; absorbAt = at; }
        }
      }
      do {
        let first = Infinity;
        let target: ZombieInstance | null = null;
        for (const z of candidates) {
          if ((aimingHigh && !z.beh.flying) || !this.isHostileTargetable(z) || b.hitIds?.has(z.uid)) continue;
          if (z.submerged && !b.homing && b.kind !== 'fume') continue;
          if (z.beh.flying && !aimingHigh && !b.homing && b.row !== -1 && b.kind !== 'fume') continue;
          const t = contactFraction(startX, startY, dx, dy, z.x, z.y - (aimingHigh ? 32 : 0));
          if (t < first) {
            target = z;
            first = t;
          }
        }
        if (flower && absorbAt < first) {
          b.pierceLeft = 0;
          this.particleSys.emitSunSparkle(flower.x, flower.y - 28);
          void this.spawnSun(flower.x, flower.y - 28, flower.y + 6, 25);
          if (++flower.shotsFired >= 6) this.removePlantKilledByZombie(flower);
          break;
        }
        if (!target) break;
        b.hitIds?.add(target.uid);
        this.applyBulletImpact(b, target, allHostiles);
        b.pierceLeft--;
      } while (b.pierceLeft > 0);
      if (b.pierceLeft <= 0 || b.life <= 0) this.removeBulletAt(i);
    }
  }

  private applyBulletImpact(
    b: BulletInstance,
    direct: ZombieInstance | null,
    allHostiles: ZombieInstance[],
  ): void {
    const ignoreShield = b.lobbed || !!b.hitIds || b.kind === 'fume' || b.kind === 'doompea';
    // Center the area effect on the actual impact, not the end of the frame.
    const x = direct?.x ?? b.x;
    const y = direct ? direct.y - 45 : b.y;

    if (direct) {
      const frozenBonus = direct.freezeTimer > 0 && (b.kind === 'snowpea' || b.kind === 'frostspike' || b.plantId === 1427 ||
        b.kind === 'wintermelon' || (b.freezePoints > 0 && b.lobbed));
      if (b.kind === 'firepea' || b.kind === 'superfireball') this.thaw(direct);
      let damage = b.damage * (frozenBonus || (b.plantId === 1427 && direct.beh.flying) ? 4 : 1);
      let chill = b.chillDur;
      let freeze = b.freezeDur;
      let frost = b.freezePoints;
      if (b.kind === 'lightspike' || b.kind === 'quicklight') {
        const hits = b.hitIds!.size;
        if (hits <= 2) void this.spawnSun(direct.x, direct.y - 30, direct.y + 6, 5);
        else if (this.sun > 15000 || this.config.infiniteSun) {
          if (!this.config.infiniteSun) this.sun -= 5;
          damage *= 1 + hits;
        }
        if (b.kind === 'quicklight') this.lightReserve.addHit(this.elapsedSec);
      } else if (b.kind === 'quickice' && direct.freezeTimer) {
        this.thaw(direct);
        chill = frost = freeze = 0;
        damage = b.damage * 48;
      } else if (b.kind === 'quickice' && direct.chillTimer) {
        freeze = 4;
        damage = b.damage * 12;
      } else if ((b.plantId === 908 || b.plantId === 987) && this.immuneToControl(direct)) {
        damage = b.damage * 4;
      }
      if (b.plantId === 1103 || b.plantId === 909) {
        const id = direct.zombieId;
        const threshold = id === 26 ? 10 : id === 206 ? 3 : id === 205 ? 20 : 0;
        if (threshold) {
          direct.interference = (direct.interference ?? 0) + 1;
          if (direct.interference >= threshold) this.killZombie(direct);
        } else if (direct.beh.flying && direct.a1Hp && id !== 25) damage = Math.max(500, damage * 10);
        else if ((direct.a2Hp && direct.beh.armor2Type === 'door') ||
          (direct.a1Hp && (direct.beh.armor1Type === 'bucket' || direct.beh.armor1Type === 'metal'))) damage *= 2;
      }
      this.damageZombie(direct, damage, {
        ignoreShield,
        chillDur: chill,
        freezeDur: freeze,
        freezePoints: frost,
        butterDur: b.butterDur,
        knockbackPx: b.knockbackPx,
      });
      if (b.kind === 'blazepea' || (b.plantId !== undefined && b.plantId >= 1319 && b.plantId <= 1322)) this.overheat(direct);
      if (b.kind === 'butter' && (b.plantId === 1138 || b.plantId === 1139)) {
        this.earnMoney(direct, b.plantId === 1138 ? 25 : 100);
      }
      if (b.charmShot) this.applyCharmShot(b, direct);
      if (b.sunDropAmount) {
        void this.spawnSun(direct.x, direct.y - 30, direct.y + 6, b.sunDropAmount);
      }
    }

    if (b.splashRadius > 0) {
      const spDmg = Math.max(1, Math.round(b.damage * b.splashRatio));
      for (const z of allHostiles) {
        // Explosive ice spikes explicitly deal both their direct and area damage.
        if ((z === direct && b.kind !== 'frostspike') || !this.isHostileTargetable(z)) continue;
        const dx = z.x - x;
        const dy = z.y - 45 - y;
        if (dx * dx + dy * dy <= b.splashRadius * b.splashRadius) {
          if (b.kind === 'firepea' || b.kind === 'superfireball') this.thaw(z);
          this.damageZombie(z, spDmg, {
            chillDur: b.chillDur, ignoreShield: b.lobbed,
            freezePoints: b.kind === 'wintermelon' ? 5 : 0,
          });
          if (b.charmShot) this.applyCharmShot(b, z);
        }
      }
    }

    if (b.kind === 'cherrypea') {
      this.particleSys.emitCherryImpact(x, y, b.splashRadius);
    } else {
      const splatColor =
        b.kind === 'snowpea' || b.kind === 'wintermelon' || b.kind === 'frostspike' || b.kind === 'quickice'
          ? 0x7dd3fc
          : b.kind === 'firepea' || b.kind === 'blazepea'
            ? 0xfb923c
            : b.kind === 'doompea' || b.kind === 'hypnopea'
              ? 0xc084fc
              : 0x86efac;
      const color = b.sporeColor === undefined ? splatColor : SPORE_COLORS[b.sporeColor];
      const light = b.sunDropAmount || b.kind === 'lightspike' || b.kind === 'quicklight';
      this.particleSys.emitSplat(x, y, light ? 0xffdc62 : color, b.hitIds ? 3 : 5);
    }
    audio.playSfx(['Splat', 'Splat2', 'Splat3'], 0.42, 65);
  }

  private removeBulletAt(idx: number): void {
    const b = this.bullets[idx];
    if (this.bulletSprites.length < 160) {
      this.projectileLayer.removeChild(b.sprite);
      this.bulletSprites.push(b.sprite);
    } else {
      b.sprite.destroy();
    }
    b.shadow?.destroy();
    const last = this.bullets.pop()!;
    if (idx < this.bullets.length) this.bullets[idx] = last;
  }

  private tryCharm(z: ZombieInstance): boolean {
    if (!this.isHostileTargetable(z) || z.beh.gargantuar || z.beh.vehicle || z.beh.isBoss || z.beh.isLeader) return false;
    z.hypnotized = true;
    z.container.scale.x = -Math.abs(z.container.scale.x);
    z.biteTimer = 0;
    audio.playSfx('MindControlled', 0.85, 100);
    this.particleSys.emitSplat(z.x, z.y - 48, 0xf0abfc, 8);
    return true;
  }

  private applyCharmShot(b: BulletInstance, z: ZombieInstance): void {
    if (b.charmShot === 'summon') {
      // A lost head starts irreversible bleed-out and ends targeting. An ally's
      // own peas have no summon trait, so the reaction cannot repeat itself.
      if ((z.dying || z.headDropped) && !z.removed && z.zombieId !== GOLD_BOX_ZOMBIE_ID) {
        void this.spawnZombieAt(100, z.row, z.x, { hypnotized: true });
        this.particleSys.emitSplat(z.x, z.y - 40, 0xe879f9, 9);
      }
      return;
    }
    if (!this.isHostileTargetable(z)) return;
    const fraction = (z.hp + z.a1Hp) / (z.maxHp + z.a1Max);
    switch (b.charmShot) {
      case 'rainbow':
        if (b.sporeColor !== undefined) z.sporeMask |= 1 << b.sporeColor;
        if (z.sporeMask === 0x7f) this.tryCharm(z);
        break;
      case 'fume':
        if (fraction < 0.5) {
          let chance = (0.5 - fraction) * 0.5;
          for (let mask = z.sporeMask; mask; mask &= mask - 1) chance += 0.05;
          if (Math.random() < chance) this.tryCharm(z);
        }
        break;
      case 'burst':
      case 'melon':
        if (fraction < (b.charmShot === 'burst' ? 0.6 : 0.5) && Math.random() < 0.25) this.tryCharm(z);
        break;
    }
  }

  private thaw(z: ZombieInstance): void {
    z.chillTimer = z.freezeTimer = z.freezePoints = 0;
  }

  private overheat(z: ZombieInstance): void {
    this.thaw(z);
    z.hot = 4;
  }

  private applyCold(z: ZombieInstance, chill = 0, freeze = 0, points = 0): void {
    if (this.immuneToControl(z)) return;
    z.hot = 0;
    z.chillTimer = Math.max(z.chillTimer, chill);
    if (freeze > 0) {
      z.freezeTimer = Math.max(z.freezeTimer, freeze);
      z.freezePoints = 0;
    } else if (points && !z.freezeTimer) {
      z.freezePoints += points;
      if (z.freezePoints >= 100) {
        z.freezePoints = 0;
        z.freezeTimer = 2;
        this.particleSys.emitSplat(z.x, z.y - 38, 0xa5f3fc, 8);
      }
    }
  }

  private damageZombie(
    z: ZombieInstance,
    amount: number,
    opts?: {
      ignoreShield?: boolean;
      trueDamage?: boolean;
      chillDur?: number;
      freezeDur?: number;
      freezePoints?: number;
      butterDur?: number;
      knockbackPx?: number;
      hypno?: boolean;
    },
  ): void {
    if (z.removed || z.dying) return;
    z.flashTimer = 0.08;
    if (opts?.chillDur || opts?.freezeDur || opts?.freezePoints) {
      this.applyCold(z, opts.chillDur, opts.freezeDur, opts.freezePoints);
    }
    if (opts?.butterDur && !this.immuneToControl(z)) z.butterTimer = Math.max(z.butterTimer, opts.butterDur);
    if (opts?.knockbackPx) z.x = Math.min(WORLD_W - 20, z.x + opts.knockbackPx);
    if (opts?.hypno && this.tryCharm(z)) return;

    let rem = amount;
    const dr = getDifficultyInfo(this.config.difficulty).damageReduction;
    if (dr > 0 && this.config.mode !== 'iz' && !z.hypnotized && !opts?.trueDamage) {
      rem = Math.max(1, rem * (1 - dr));
    }
    if (!opts?.ignoreShield && z.a2Hp > 0) {
      const absorbed = Math.min(z.a2Hp, rem);
      z.a2Hp -= absorbed;
      rem -= absorbed;
      if (z.a2Hp <= 0) {
        z.rig?.setPartGroupVisible('armor2', false);
        this.particleSys.emitArmorDrop(z.x, z.y, z.beh.armor2Type === 'paper' ? 0xf1f5f9 : 0x64748b);
        audio.playSfx(z.beh.armor2Type === 'paper' ? 'NewspaperRip' : 'ShieldHit', 0.75, 100);
        if (z.beh.enrageOnArmor2Break) {
          z.enraged = true;
          audio.playSfx(['NewspaperRargh', 'NewspaperRargh2'], 0.85, 200);
          if (z.animator?.hasClip('losepaper')) {
            z.animator.playBaseOneShot('losepaper', z.animator.hasClip('walk2') ? 'walk2' : 'walk');
          }
        }
      }
    }

    if (rem > 0 && z.a1Hp > 0) {
      const absorbed = Math.min(z.a1Hp, rem);
      z.a1Hp -= absorbed;
      rem -= absorbed;
      if (z.a1Hp <= 0) {
        z.rig?.setPartGroupVisible('armor1', false);
        const inner = DOLL_INNER.get(z.zombieId);
        if (inner !== undefined && !opts?.trueDamage) {
          // The shell is a separate enemy. The released doll keeps its lane,
          // allegiance and path, without paying out a second kill.
          this.particleSys.emitArmorDrop(z.x, z.y, 0xffce5c);
          audio.playSfx('ShieldHit2', 0.8, 100);
          this.replaceZombie(z, inner);
          return;
        }
        if (this.groundBalloon(z) && !opts?.trueDamage && !opts?.ignoreShield) rem = 0;
        this.particleSys.emitArmorDrop(z.x, z.y, z.beh.armor1Type === 'cone' ? 0xf97316 : 0x94a3b8);
        audio.playSfx(z.beh.armor1Type === 'cone' ? 'PlasticHit' : 'ShieldHit2', 0.7, 100);
      }
    }

    if (rem > 0) {
      if (!z.hypnotized) this.applyLifesteal(Math.min(z.hp, rem));
      z.hp -= rem;
      if (z.hp <= 0) {
        this.killZombie(z);
      } else if (z.beh.hasCriticalHp && z.hp < z.maxHp / 3 && !z.headDropped) {
        z.headDropped = true;
        z.rig?.setPartGroupVisible('head', false);
        this.particleSys.emitArmorDrop(z.x, z.y, 0x84a98c);
      }
    }
  }

  private groundBalloon(z: ZombieInstance): boolean {
    if (!z.beh.flying || !z.def.baseChain.includes('BalloonZombie')) return false;
    // Only this individual loses flight. The behavior registry is shared.
    z.beh = { ...z.beh, flying: false, speedPxPerSec: 14 };
    z.landing = 1.017;
    z.animator?.playBaseOneShot('fall', 'walk');
    this.particleSys.emitSplat(z.x, z.y - 90, 0xff6550, 9);
    audio.playSfx('BalloonPop', 0.63, 95);
    return true;
  }

  private immuneToControl(z: ZombieInstance): boolean {
    return z.def.baseChain.includes('DriverZombie') || z.def.baseChain.includes('SuperDriverZombie') ||
      z.def.baseChain.includes('IronGargantuar') || (z.beh.canPogo && !z.hasVaulted);
  }

  private replaceZombie(z: ZombieInstance, id: number): void {
    if (this.gloveHeldZombie === z) this.gloveHeldZombie = null;
    z.removed = true;
    z.rig?.destroy();
    z.container.destroy({ children: true });
    void this.spawnZombieAt(id, z.row, z.x, z);
  }

  private killZombie(z: ZombieInstance): void {
    if (z.dying || z.removed) return;
    if (this.gloveHeldZombie === z) {
      this.gloveHeldZombie = null;
    }
    if (z.zombieId === GOLD_BOX_ZOMBIE_ID) {
      // Golden boxes leave a full-health, non-ultimate zombie where their armor breaks.
      const water = this.config.scene.waterRows.includes(z.row);
      const pool = Object.values(assets.catalog.zombies).filter((candidate) =>
        candidate.hasRig && candidate.val > 0 && !candidate.baseChain.includes('RandomZombie') &&
        !candidate.tags.some((tag) => ['BannedInRandomZombies', 'UltimateZombie', 'BossZombies'].includes(tag)) &&
        candidate.tags.includes('WaterZombie') === water,
      );
      const replacement = pool[Math.floor(Math.random() * pool.length)];
      this.replaceZombie(z, replacement?.id ?? (water ? 11 : 0));
      return;
    }
    z.dying = true;
    z.hpBar.visible = false;
    if (!z.hypnotized) this.kills++;
    z.animator?.clearOverlay(true);
    if (z.animator?.hasClip('die')) {
      z.animator.playBase('die', false, 0, true);
      z.dieTimer = Math.max(0.45, z.animator.baseClip?.dur ?? 1.25);
    } else {
      z.dieTimer = 0.25;
    }
  }

  private damagePlant(p: PlantInstance, amount: number): void {
    if (p.dead) return;
    if (p.plantId === 905 || p.plantId === 963) {
      amount = 50;
      void this.spawnSun(p.x, p.y - 28, p.y + 6, 15);
    } else if ((p.plantId === 968 || p.plantId === 969) && (this.config.infiniteSun || this.sun >= 15)) {
      if (!this.config.infiniteSun) this.sun -= 15;
      p.hp += 50;
      this.powerEmperor(p, 2);
      amount = 0;
    }
    p.hp -= amount;
    p.flashTimer = 0.08;
    this.checkBreakpoints(p);
    if (p.hp <= 0) this.removePlantKilledByZombie(p);
  }

  private pushFromUmbrella(p: PlantInstance, z: ZombieInstance): void {
    const heavy = z.beh.gargantuar || z.beh.vehicle || z.beh.isLeader || z.beh.isBoss;
    const factor = p.plantId === 1186 && z.zombieId === 26 ? 0.25 : heavy ? 0.5 : 1;
    z.x = Math.min(WORLD_W - 20, z.x + 1.5 * this.cellW * factor);
    if (z.row === p.row && (p.plantId === 1127 || p.def.baseChain.includes('SuperUmbrella'))) this.garlicShift(z);
  }

  /** The front enemy triggers the fan on entering the tile. The sweep reaches farther. */
  private repelFromUmbrella(p: PlantInstance): void {
    const id = p.plantId;
    const airborne = id === 1186;
    const eligible = (z: ZombieInstance) => z.row === p.row && !z.jump && z.wpIdx === undefined &&
      z.beh.flying === airborne && this.isHostileTargetable(z);
    if (!this.zombies.some(z => eligible(z) && Math.abs(z.x - p.x) <= 0.5 * this.cellW)) return;
    p.umbrellaTimer = 1;
    p.animator?.playOverlay('block');
    this.particleSys.emitSplat(p.x, p.y - 56, 0xd4fa86, 10);
    audio.playSfx('ShieldHit', 0.54, 100);
    const damage = id === 1131 ? 80 : airborne || id === 1128 || id === 1455 || id === 1495 || id === 1207 ? 0 : 40;
    const group = this.zombies.filter(z => eligible(z) && Math.abs(z.x - p.x) <= 1.5 * this.cellW);
    if (id === 1207) this.explodeBombAt(4, p.x, p.y, 'cherry', 300);
    for (const z of group) {
      if (z.dying) continue;
      this.pushFromUmbrella(p, z);
      if (airborne) this.groundBalloon(z);
      if (damage) this.damageZombie(z, this.computePlantDamage(damage, p.x, p.y), { butterDur: id === 1115 ? 2 : 0 });
    }
    this.damagePlant(p, group.length > 4 ? 250 : group.length > 1 ? 150 : 100);
  }

  private umbrellaBlock(row: number, col: number): boolean {
    const umbrella = this.plants.find(p => !p.dead && p.frozenTimer <= 0 &&
      Math.abs(p.row - row) <= 1 && Math.abs(p.col - col) <= 1 && p.def.tags.includes('UmbrellaPlants'));
    if (!umbrella) return false;
    if (umbrella.gold) this.earnMoney(umbrella, umbrella.plantId === 1143 ? 25 : 50);
    umbrella.animator?.playOverlay('block');
    this.particleSys.emitSplat(umbrella.x, umbrella.y - 66, 0xd4fa86, 8);
    audio.playSfx('ShieldHit', 0.52, 120);
    return true;
  }

  private updateToss(z: ZombieInstance, dt: number): void {
    const flight = z.toss!;
    const t = Math.min(1, (flight.age += dt) / 1.25);
    z.x = flight.start + (flight.target - flight.start) * t;
    // The thrown clip includes the body lift and tumble. Only apply the
    // missing translation here, and keep the shadow on the actual lane.
    const lift = (1 - t) * (z.animator ? 28 + 94 * t : 92 + 220 * t);
    z.container.position.set(z.x, z.y - lift);
    if (flight.shadow) flight.shadow.y = lift / UNITY_ENTITY_SCALE;
    if (t < 1) return;
    flight.shadow?.destroy();
    z.toss = undefined;
    z.rig?.setShadowVisible(true);
    if (this.umbrellaBlock(z.row, Math.floor((z.x - BOARD_X) / this.cellW))) {
      this.killZombie(z);
      return;
    }
    z.animator?.playBaseOneShot('land', 'walk');
    z.landing = 0.5;
    this.particleSys.emitSplat(z.x, z.y, 0xb8874e, 6);
  }

  private resolveZombieAction(z: ZombieInstance, action: ZombieAction): void {
    if (action.kind === 'toss') {
      z.hasThrown = true;
      z.rig?.setPartGroupVisible('passenger', false);
      audio.playSfx(['Imp', 'Imp2'], 0.76, 180);
      const target = Math.max(this.colCenterX(1), z.x - 4.5 * this.cellW);
      void this.spawnZombieAt(37, z.row, z.x - 12, z, target);
    } else if (action.kind === 'crush') {
      const p = this.findBiteTargetPlant(z);
      if (!p) return;
      this.particleSys.emitSplat(p.x, p.y - 10, 0xcaa371, 15);
      const dmg = p.def.tags.includes('SpikeRockPlants') ? 50
        : p.def.tags.includes('UncrashablePlants') ? 500 : p.hp;
      this.damagePlant(p, dmg);
    } else if (action.kind === 'basketball') {
      z.ballsLeft = (z.ballsLeft ?? 25) - 1;
      this.enemyProjectiles.launch('basketball', z.rig, z.row, action.target, z.x, z.y, this.colCenterX(action.target));
      audio.playSfx('Throw', 0.65, 110);
    } else if (action.kind === 'ladder') {
      const p = this.findBiteTargetPlant(z);
      if (p?.uid !== action.target || z.a2Hp <= 0) return;
      z.a2Hp = 0;
      z.rig?.setPartGroupVisible('armor2', false);
      const sprite = equipmentSprite(z.rig, 'Zombie_ladder_1', 52);
      if (sprite) {
        sprite.position.set(p.x + 15, p.y - 39);
        sprite.zIndex = p.y + 1;
        this.entityLayer.addChild(sprite);
      }
      p.ladder = { sprite };
      audio.playSfx('ShieldHit', 0.75, 120);
    }
  }

  private updateZombies(dt: number): void {
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i];
      if (z.removed) {
        this.zombies.splice(i, 1);
        continue;
      }
      if (z.zombieId === GOLD_BOX_ZOMBIE_ID && z.a1Hp <= 0) {
        this.killZombie(z);
        continue;
      }

      if (z.flashTimer > 0) z.flashTimer = Math.max(0, z.flashTimer - dt);
      if (z.hot) z.hot = Math.max(0, z.hot - dt);
      if (z.chillTimer > 0) z.chillTimer = Math.max(0, z.chillTimer - dt);
      if (!z.chillTimer) z.freezePoints = 0;
      if (z.freezeTimer > 0) z.freezeTimer = Math.max(0, z.freezeTimer - dt);
      if (z.butterTimer > 0) z.butterTimer = Math.max(0, z.butterTimer - dt);

      const frozen = z.freezeTimer > 0 || z.butterTimer > 0;
      const speedScale = frozen ? 0 : (z.chillTimer > 0 ? 0.5 : 1) * (1 - (z.frostStacks ?? 0) * 0.005);
      if (z.animator) {
        z.animator.baseSpeed = speedScale * (z.enraged ? 1.8 : 1);
        z.animator.update(dt);
      }

      z.rig?.setVisualState({
        flash: z.flashTimer,
        frozen: z.freezeTimer > 0,
        chilled: z.chillTimer > 0,
        hot: !!z.hot,
        hypno: z.hypnotized,
      });

      if (z.dying) {
        z.dieTimer -= dt;
        if (z.dieTimer <= 0.3) {
          z.container.alpha = Math.max(0, z.dieTimer / 0.3);
        }
        if (z.dieTimer <= 0) {
          z.removed = true;
          z.rig?.destroy();
          z.container.destroy({ children: true });
          this.zombies.splice(i, 1);
        }
        continue;
      }

      if (z.headDropped) {
        z.hp -= Math.max(50, z.maxHp / 5.4) * dt;
        if (z.hp <= 0) {
          this.killZombie(z);
          continue;
        }
      }

      // Draw crisp small HP bar above damaged zombies
      this.redrawZombieHpBar(z);

      // Jack-in-the-box explosion timer
      if (z.jackTimer > 0 && !z.hypnotized && !z.headDropped) {
        z.jackTimer -= dt;
        if (z.jackTimer <= 0) {
          this.particleSys.emitExplosion(z.x, z.y - 30, 145, 'fire');
          audio.playSfx('Explosion', 0.9, 100);
          for (const p of [...this.plants]) {
            if (Math.hypot(p.x - z.x, p.y - z.y) <= 145) {
              const shell = this.tileGrid[p.row][p.col].pumpkin;
              if (shell?.plantId === 1169) {
                shell.hp = shell.maxHp;
                shell.animator?.playOverlay('electric');
              } else this.removePlantKilledByZombie(p);
            }
          }
          this.killZombie(z);
          continue;
        }
      }

      if (frozen) continue;
      if (z.specialCooldown) z.specialCooldown = Math.max(0, z.specialCooldown - dt * speedScale);

      if (z.toss) {
        this.updateToss(z, dt * speedScale);
        continue;
      }
      if (z.action) {
        const action = z.action;
        if (advanceZombieAction(action, dt * speedScale)) this.resolveZombieAction(z, action);
        if (action.age >= action.duration) z.action = undefined;
        continue;
      }
      if (z.landing && z.landing > 0) {
        z.landing = Math.max(0, z.landing - dt * speedScale);
        continue;
      }
      if (z.jump) {
        const jump = z.jump;
        const waiting = jump.age < jump.windup;
        jump.age += dt * speedScale;
        const t = Math.max(0, Math.min(1, (jump.age - jump.windup) / (jump.duration - jump.windup)));
        z.x = jump.start + (jump.target - jump.start) * t;
        if (jump.long && waiting && t > 0) {
          z.animator?.playBaseOneShot('jump2', 'walk');
          z.rig?.setShadowVisible(false);
          audio.playSfx('Boing', 0.85, 100);
        }
        z.container.position.set(z.x, z.y - (jump.long ? 420 * t * (1 - t) : 0));
        if (t === 1) {
          z.jump = undefined;
          if (jump.long) {
            z.rig?.setShadowVisible(true);
            z.hasVaulted = true;
            z.rig?.setPartGroupVisible('pogo', false);
            z.beh = { ...z.beh, speedPxPerSec: 13 };
          }
          if (z.beh.aquatic) this.particleSys.emitWaterSplash(z.x, z.y);
          if (z.zombieId === 27) {
            z.retreating = true;
            z.container.scale.x = -Math.abs(z.container.scale.x);
          }
        }
        continue;
      }
      if (z.retreating) {
        z.x += dt * speedScale * 24;
        z.container.x = z.x;
        if (z.x > WORLD_W + 40) {
          z.removed = true;
          z.rig?.destroy();
          z.container.destroy({ children: true });
        }
        continue;
      }
      if (z.zombieId === 17 && this.config.scene.waterRows.includes(z.row)) {
        const ahead = Math.floor((z.x - BOARD_X) / this.cellW);
        let surface = z.hypnotized || z.x < BOARD_X;
        for (let c = Math.max(0, ahead - 1); c <= Math.min(ahead, this.cols - 1); c++) {
          const tile = this.tileGrid[z.row][c];
          if (tile.pumpkin || tile.mains.length) surface = true;
        }
        if (surface === z.submerged) {
          z.submerged = !surface;
          this.particleSys.emitWaterSplash(z.x, z.y);
          z.animator?.playBaseOneShot(surface ? 'uptoeat' : 'backtoswim', surface ? 'idle' : 'swim');
          z.landing = 0.84;
          continue;
        }
      }

      if (z.hypnotized) {
        if (!z.headDropped && (z.zombieId === 100 || z.zombieId === 118 || (z.zombieId === 104 && !z.a2Hp))) {
          z.allyShotTimer -= dt;
          while (z.allyShotTimer <= 0) {
            const cherry = z.zombieId === 104;
            z.allyShotTimer += cherry ? 0.75 : z.zombieId === 118 ? 0.1 : 1.5;
            if (z.animator?.hasClip('shoot')) z.animator.playOverlay('shoot');
            this.spawnBullet({ p: z, row: z.row, sx: z.x + 14, sy: z.y - 56, vx: 440, vy: 0, lobbed: false,
              kind: cherry ? 'cherrypea' : 'hypnopea', resolvedDamage: cherry ? 1000 : 20 });
          }
        }
        // Hypnotized zombie marches right and fights hostile zombies in row
        const enemy = z.headDropped
          ? undefined
          : this.zombies.find(
              (o) => this.isHostileTargetable(o) && o.row === z.row && Math.abs(o.x - z.x) < 42,
            );
        if (enemy) {
          z.animator?.playBase('attack', true);
          z.biteTimer -= dt;
          if (z.biteTimer <= 0) {
            z.biteTimer = 0.4;
            this.damageZombie(enemy, 35, { ignoreShield: true });
            this.damageZombie(z, 25, { ignoreShield: true });
          }
        } else {
          const baseSpeed =
            z.beh.canVault && z.hasVaulted
              ? (z.beh.vaultedSpeedPxPerSec ?? 8.5)
              : z.beh.speedPxPerSec;
          const walkClip =
            z.beh.canVault && z.hasVaulted && z.animator?.hasClip('walk2')
              ? 'walk2'
              : z.headDropped && z.animator?.hasClip('losewalk')
                ? 'losewalk'
                : 'walk';
          z.animator?.playBase(walkClip, true);
          z.x +=
            baseSpeed *
            this.config.zombieSpeedMult *
            z.speedJitter *
            speedScale *
            (z.enraged ? 2.35 : 1) *
            dt;
          z.container.position.set(z.x, z.y);
          if (z.x > WORLD_W + 40) {
            z.removed = true;
            z.rig?.destroy();
            z.container.destroy({ children: true });
            this.zombies.splice(i, 1);
          }
        }
        continue;
      }

      // Check plant blockage in same row (flying zombies skip non-tall ground plants!)
      const targetPlant = this.findBiteTargetPlant(z);
      if (!z.headDropped && this.config.mode !== 'tower') {
        if (z.zombieId === 31 && !targetPlant && (z.ballsLeft ?? 25) > 0 && z.x <= this.colCenterX(this.cols - 1) + 12) {
          const col = this.tileGrid[z.row].findIndex(s => s.pumpkin || s.mains.length);
          if (col !== -1 && this.colCenterX(col) < z.x - this.cellW) {
            if (!z.specialCooldown) {
              z.specialCooldown = 3;
              z.action = beginZombieAction('basketball', z.animator, col);
            } else z.animator?.playBase('rest', true);
            continue;
          }
        } else if (z.zombieId === 26 && !z.specialCooldown) {
          const col = Math.floor((z.x - BOARD_X) / this.cellW);
          const slot = this.tileGrid[z.row][col];
          if (slot?.pumpkin || slot?.mains.length) {
            z.specialCooldown = 3;
            z.animator?.playBaseOneShot('throw', 'idle');
            this.enemyProjectiles.launch('airship', z.rig, z.row, col, z.x, z.y, z.x);
          }
        } else if (z.zombieId === 34 && !z.hasVaulted &&
            z.x <= this.colCenterX(this.cols - 1) && z.x >= this.colCenterX(5)) {
          z.jump = { start: z.x, target: z.x - 4 * this.cellW, age: 0, duration: 7, windup: 5, long: true };
          z.animator?.playBase('idle', true);
          continue;
        }
      }
      if ((z.zombieId === 35 || z.zombieId === 36) && this.config.mode !== 'tower') {
        if (!z.hasThrown && z.hp <= z.maxHp / 2 && z.x >= this.colCenterX(3)) {
          z.action = beginZombieAction('toss', z.animator);
          continue;
        }
        if (targetPlant) {
          z.action = beginZombieAction('crush', z.animator);
          continue;
        }
      }
      if (targetPlant) {
        if (z.zombieId === 33 && z.a2Hp > 0 && (targetPlant.beh.kind === 'wall' ||
            targetPlant.beh.tallBlock || targetPlant.def.layer === 'Pumpkin')) {
          z.action = beginZombieAction('ladder', z.animator, targetPlant.uid);
          continue;
        }
        if (z.beh.canPogo && !z.hasVaulted && !targetPlant.beh.tallBlock) {
          z.jump = { start: z.x, target: targetPlant.x - 0.61 * this.cellW, age: 0, duration: 1, windup: 0 };
          z.animator?.playBaseOneShot('jump', 'walk');
          audio.playSfx('PogoZombie', 0.55, 170);
          continue;
        }
        if (z.def.baseChain.includes('IronGargantuar') && !targetPlant.def.tags.includes('UncrashablePlants')) {
          if (targetPlant.def.tags.includes('SpikeRockPlants')) {
            z.lastSpikeUid = targetPlant.uid;
            this.damagePlant(targetPlant, 150);
          } else this.removePlantKilledByZombie(targetPlant);
          continue;
        }
        if ((z.zombieId === 19 || z.zombieId === 27) && !z.hasVaulted) {
          z.hasVaulted = true;
          if (!targetPlant.beh.tallBlock || z.zombieId === 27) {
            const target = z.zombieId === 27 ? targetPlant.x - 2.5 * this.cellW : targetPlant.x - 0.68 * this.cellW;
            z.jump = { start: z.x, target, age: 0, duration: 1.917, windup: 0 };
            z.animator?.playBaseOneShot('dolphinjump', 'swim');
            this.particleSys.emitWaterSplash(z.x, z.y);
            continue;
          }
        }
        if (z.beh.canVault && !z.hasVaulted && !targetPlant.beh.tallBlock) {
          z.hasVaulted = true;
          // The pole rig plants its pole at 0.75s and lands at JumpOver.
          z.jump = { start: z.x, target: targetPlant.x - 56, age: 0, duration: 3.5, windup: 0.75 };
          z.animator?.playBaseOneShot('zombie_polevaulter_jump', 'zombie_polevaulter_walk');
          audio.playSfx('PoleVault', 0.8, 120);
          continue;
        }
        if (z.beh.vehicle && !targetPlant.def.tags.includes('UncrashablePlants')) {
          if (targetPlant.beh.kind === 'spike' || targetPlant.plantId === 1048) {
            // Surviving vehicles can cross this tile only once per spike plant.
            z.lastSpikeUid = targetPlant.uid;
            this.puncture(z);
            const wear = targetPlant.plantId === 1048 ? 500 :
              targetPlant.def.baseChain.includes('SpikeRock') ? 50 : targetPlant.hp;
            targetPlant.hp -= wear;
            targetPlant.flashTimer = 0.08;
            if (targetPlant.hp > 0) continue;
          }
          this.removePlantKilledByZombie(targetPlant);
          continue;
        }

        const atkClip =
          z.enraged && z.animator?.hasClip('attack2')
            ? 'attack2'
            : z.headDropped && z.animator?.hasClip('attack_lose')
              ? 'attack_lose'
              : 'attack';
        z.animator?.playBase(atkClip, true);

        const revert = CHARM_REVERSION.get(targetPlant.plantId);
        if ((targetPlant.beh.kind === 'hypno' || revert !== undefined || targetPlant.plantId === 924) && this.tryCharm(z)) {
          if (isRoyalMushroom(targetPlant.plantId) && ++targetPlant.shotsFired < 5) continue;
          if (targetPlant.gold) this.earnMoney(targetPlant, targetPlant.plantId === 1449 ? 100 : 300);
          if (targetPlant.plantId === 1022) {
            z.container.scale.set(z.container.scale.x * 0.7, z.container.scale.y * 0.7);
            z.hp *= 0.7;
            z.maxHp *= 0.7;
          }
          if (revert !== undefined) {
            this.destroyPlantInstance(targetPlant);
            void this.placePlant(revert, targetPlant.row, targetPlant.col, { skipEntryEffect: true });
          } else if (targetPlant.plantId !== 924) {
            this.removePlantKilledByZombie(targetPlant);
          }
          continue;
        }

        if (isEmperorNut(targetPlant.plantId)) {
          // Convert one bite, never a fractional frame of continuous damage.
          z.biteTimer -= dt * speedScale * (z.enraged ? 1.5 : 1);
          if (z.biteTimer <= 0) {
            z.biteTimer += 0.5;
            this.damagePlant(targetPlant, z.beh.biteDps * 0.5);
            if (targetPlant.plantId === 968 || targetPlant.plantId === 969) {
              this.damageZombie(z, 20, { ignoreShield: true });
              this.overheat(z);
            }
          }
          continue;
        }
        let biteAmt = z.beh.biteDps * (z.enraged ? 1.5 : 1) * speedScale * dt;
        if (targetPlant.beh.kind === 'garlic') biteAmt = Math.min(biteAmt, 15);
        if (targetPlant.plantId === 1266) {
          if (!this.fortressDefense) {
            const kinds = new Set<number>();
            for (const p of this.plants) {
              if (p.beh.kind === 'wall' || p.def.tags.includes('WallNutPlants') || p.def.tags.includes('TallNutPlants')) {
                kinds.add(p.plantId);
              }
            }
            this.fortressDefense = 1 + kinds.size / 10;
          }
          biteAmt = Math.min(targetPlant.maxHp / 3, biteAmt / this.fortressDefense);
        }
        targetPlant.hp -= biteAmt;
        targetPlant.flashTimer = 0.08;
        this.checkBreakpoints(targetPlant);

        if (targetPlant.plantId === 1039 || targetPlant.plantId === 1189) {
          z.biteTimer -= dt;
          if (z.biteTimer <= 0) {
            z.biteTimer += 0.5;
            this.applyCold(z, targetPlant.beh.chillDur, 0, targetPlant.beh.freezePoints);
          }
        }
        if (targetPlant.beh.kind === 'garlic' && this.garlicShift(z)) {
          audio.playSfx(['Yuck', 'Yuck2'], 0.75, 150);
        }
        if (targetPlant.beh.thornsDamage > 0) {
          z.biteTimer -= dt;
          if (z.biteTimer <= 0) {
            z.biteTimer = 0.5;
            this.damageZombie(z, targetPlant.beh.thornsDamage * 0.5, { ignoreShield: true });
          }
        }
        if (targetPlant.beh.sunOnHit) {
          z.biteTimer -= dt;
          if (z.biteTimer <= 0) {
            z.biteTimer = 0.8;
            void this.spawnSun(targetPlant.x, targetPlant.y - 30, targetPlant.y + 6, 15);
          }
        }
        if (targetPlant.hp <= 0) {
          this.removePlantKilledByZombie(targetPlant);
        }
      } else if (this.config.mode === 'iz' && !z.headDropped && z.x <= BOARD_X - 6) {
        const brain = this.izBrains[z.row];
        if (brain && !brain.eaten) {
          const eatClip = z.animator?.hasClip('attack') ? 'attack' : 'eat';
          z.animator?.playBase(eatClip, true);
          brain.hp -= 140 * dt;
          if (brain.hp <= 0) {
            brain.eaten = true;
            brain.sprite.visible = false;
            audio.playSfx('Chomp', 0.9, 80);
            this.particleSys.emitFusionBurst(brain.sprite.x, brain.sprite.y);
            z.removed = true;
            z.rig?.destroy();
            z.container.destroy({ children: true });
            if (this.izBrains.every((b) => b.eaten)) {
              this.finishBattle(true);
              return;
            }
          }
        } else {
          z.removed = true;
          z.rig?.destroy();
          z.container.destroy({ children: true });
        }
      } else if (this.config.mode === 'tower' && this.config.towerConfig && z.wpIdx !== undefined) {
        const wps = this.config.towerConfig.waypoints;
        const tgt = wps[z.wpIdx];
        const walkClip =
          z.beh.flying && z.animator?.hasClip('fly')
            ? 'fly'
            : z.beh.canVault && z.hasVaulted && z.animator?.hasClip('walk2')
              ? 'walk2'
              : z.enraged && z.animator?.hasClip('walk2')
                ? 'walk2'
                : z.headDropped && z.animator?.hasClip('losewalk')
                  ? 'losewalk'
                  : 'walk';
        z.animator?.playBase(walkClip, true);
        const zSpdMult = this.config.modifiers?.zombieSpeedBonusMult ?? 1;
        const diffSpdMult = getDifficultyInfo(this.config.difficulty).speedMult;
        const baseSpeed =
          z.beh.canVault && z.hasVaulted
            ? (z.beh.vaultedSpeedPxPerSec ?? 8.5)
            : z.beh.speedPxPerSec;
        const spd =
          baseSpeed *
          this.config.zombieSpeedMult *
          zSpdMult *
          diffSpdMult *
          z.speedJitter *
          speedScale *
          (z.enraged ? 2.35 : 1);
        if (tgt) {
          const tx = this.colCenterX(tgt.col);
          const ty = this.rowGroundY(tgt.row);
          const dx = tx - z.x;
          const dy = ty - z.y;
          const dist = Math.hypot(dx, dy);
          const step = Math.max(16, spd * 1.35) * dt;
          if (dist <= step) {
            z.x = tx;
            z.y = ty;
            z.row = tgt.row;
            z.wpIdx++;
          } else {
            z.x += (dx / dist) * step;
            z.y += (dy / dist) * step;
            z.row = Math.max(0, Math.min(this.rows - 1, Math.floor((z.y - this.rowY0) / this.cellH)));
          }
          if (dx !== 0) {
            z.container.scale.x = dx > 0 ? -Math.abs(z.container.scale.x) : Math.abs(z.container.scale.x);
          }
          z.container.position.set(z.x, z.y);
          z.container.zIndex = z.y + 2;
        }
        if (!tgt || z.wpIdx >= wps.length) {
          if (!z.headDropped) {
            this.towerLivesLeft = Math.max(0, this.towerLivesLeft - (z.beh.isBoss || z.beh.isLeader ? 3 : 1));
            audio.playSfx('Buzzer', 0.85, 80);
          }
          z.removed = true;
          z.rig?.destroy();
          z.container.destroy({ children: true });
          this.zombies.splice(i, 1);
          this.emitHud();
          if (!z.headDropped && this.towerLivesLeft <= 0) {
            this.finishBattle(false);
            return;
          }
        }
      } else {
        const isWater = this.config.scene.waterRows.includes(z.row);
        const walkClip =
          z.beh.canPogo && !z.hasVaulted ? 'jump'
            : z.zombieId === 33 && !z.a2Hp ? 'walk2'
            : isWater && !z.hasVaulted && z.animator?.hasClip('ride') ? 'ride'
            : isWater && z.zombieId === 17 && !z.submerged ? 'idle'
            : z.beh.flying && z.animator?.hasClip('fly')
            ? 'fly'
            : z.beh.canVault && z.hasVaulted && z.animator?.hasClip('walk2')
              ? 'walk2'
              : z.enraged && z.animator?.hasClip('walk2')
                ? 'walk2'
                : isWater && z.animator?.hasClip('swim')
                  ? 'swim'
                  : z.headDropped && z.animator?.hasClip('losewalk')
                    ? 'losewalk'
                    : 'walk';
        z.animator?.playBase(walkClip, true);
        const zSpdMult = this.config.modifiers?.zombieSpeedBonusMult ?? 1;
        const diffSpdMult = this.config.mode === 'iz' ? 1 : getDifficultyInfo(this.config.difficulty).speedMult;
        const baseSpeed =
          z.beh.canVault && z.hasVaulted
            ? (z.beh.vaultedSpeedPxPerSec ?? 8.5)
            : z.beh.speedPxPerSec;
        const spd =
          baseSpeed *
          this.config.zombieSpeedMult *
          zSpdMult *
          diffSpdMult *
          z.speedJitter *
          speedScale *
          (z.enraged ? 2.35 : 1);
        z.x -= spd * dt;
        z.container.position.set(z.x, z.y);

        // Trigger row mower or lose house (non-IZ)
        if (this.config.mode !== 'iz' && !z.headDropped && z.x <= BOARD_X - 18) {
          const mower = this.mowers[z.row];
          if (mower && mower.active && !mower.triggered && !mower.removed) {
            mower.triggered = true;
            if (mower.kind === 'lawn') {
              if (!mower.animator && mower.rig) {
                mower.animator = new UnityAnimator(mower.rig, 'move');
              } else {
                const clip = mower.animator?.hasClip('move') ? 'move' : 'walk';
                mower.animator?.playBase(clip, true);
              }
            } else {
              mower.animator?.playBase('move_land', true);
            }
            audio.playSfx(mower.isWater ? 'PoolCleaner' : 'LawnMower', 0.95, 100);
          } else if (z.x <= BOARD_X - 75) {
            this.finishBattle(false);
            return;
          }
        }
      }
    }
  }

  private findBiteTargetPlant(z: ZombieInstance): PlantInstance | null {
    if (this.config.mode === 'tower' || z.headDropped) return null;
    const col = Math.floor((z.x - BOARD_X) / this.cellW);
    if (col < 0 || col >= this.cols) return null;
    const slot = this.tileGrid[z.row]?.[col];
    if (!slot) return null;
    if (z.beh.flying) {
      if (slot.fly) return slot.fly;
      for (const m of slot.mains) {
        if (m.beh.tallBlock) return m;
      }
      return null;
    }
    if (slot.pumpkin?.ladder || slot.mains.some(p => p.ladder)) return null;
    if (slot.pumpkin) return slot.pumpkin;
    if (slot.mains.length > 0) {
      const m = slot.mains[slot.mains.length - 1];
      if (z.lastSpikeUid !== m.uid && (m.beh.kind !== 'spike' || z.beh.vehicle || z.beh.gargantuar)) return m;
    }
    return null;
  }

  private redrawZombieHpBar(z: ZombieInstance): void {
    const curTotal = Math.max(0, z.hp) + Math.max(0, z.a1Hp) + Math.max(0, z.a2Hp);
    const maxTotal = z.maxHp + z.a1Max + z.a2Max;
    const key = curTotal >= maxTotal || maxTotal <= 0 ? -2 : Math.round(curTotal);
    if (key === z.lastHpBarKey) {
      return;
    }
    z.lastHpBarKey = key;
    const g = z.hpBar;
    g.clear();
    if (key === -2) {
      return;
    }
    const ratio = Math.max(0, Math.min(1, curTotal / maxTotal));
    const w = 36;
    g.rect(-w / 2, 0, w, 5).fill({ color: 0x0f172a, alpha: 0.78 });
    const barColor = ratio > 0.5 ? 0x22c55e : ratio > 0.25 ? 0xfacc15 : 0xef4444;
    g.rect(-w / 2 + 1, 1, (w - 2) * ratio, 3).fill(barColor);
  }

  private updateMowers(dt: number): void {
    for (const m of this.mowers) {
      if (m.removed) continue;
      if (m.kind !== 'lawn' || m.triggered) {
        m.animator?.update(dt);
      }
      if (!m.triggered) continue;

      m.x += 460 * dt;
      m.container.position.set(m.x, m.y);
      if (m.kind === 'pool' && !m.inWater && m.x >= BOARD_X + 8) {
        m.inWater = true;
        m.animator?.playBase('move_water', true);
      }
      for (const z of this.zombies) {
        if (!z.removed && !z.dying && !z.hypnotized && z.row === m.row && Math.abs(z.x - m.x) < 55) {
          this.killZombie(z);
        }
      }
      if (m.x > WORLD_W + 60) {
        m.removed = true;
        m.rig?.destroy();
        m.container.destroy({ children: true });
      }
    }
  }

  private startCherryBlast(x: number, y: number, plant: PlantInstance | null): void {
    const blast: CherryBlast = { x, y, plant, elapsed: 0, detonateAt: 1, animator: null };
    this.cherryBlasts.push(blast);
    audio.playSfx('Ignite', 0.65, 60);

    const showFuse = (data: LoadedRig | null) => {
      const clip = data?.data.clips.bomb;
      if (!data || !clip || this.destroyed || blast.plant?.dead || !this.cherryBlasts.includes(blast)) return;
      const rig = new UnityRigInstance(data);
      rig.container.position.set(x, y);
      rig.container.scale.set(UNITY_ENTITY_SCALE);
      this.fxOverlayLayer.addChild(rig.container);
      const animator = new UnityAnimator(rig, 'bomb');
      animator.playBase('bomb', false, 0, true);
      animator.seek(blast.elapsed);
      blast.animator = animator;
      blast.detonateAt = clip.events.find(([, name]) => name === 'Bomb')?.[0] ?? clip.dur;
    };
    const cached = assets.getCachedRig(`plant:${CHERRY_BOMB_ID}`);
    if (cached) showFuse(cached);
    else void assets.loadPlantRig(CHERRY_BOMB_ID).then(showFuse);
  }

  private updateCherryBlasts(dt: number): void {
    for (let i = this.cherryBlasts.length - 1; i >= 0; i--) {
      const blast = this.cherryBlasts[i];
      if (!blast.plant?.dead) {
        blast.elapsed += dt;
        if (blast.elapsed < blast.detonateAt) {
          blast.animator?.seek(blast.elapsed);
          continue;
        }
        this.explodeBombAt(CHERRY_BOMB_ID, blast.x, blast.y, 'cherry');
        if (blast.plant) this.destroyPlantInstance(blast.plant);
      }
      blast.animator?.rig.destroy();
      this.cherryBlasts.splice(i, 1);
    }
  }

  private explodeBombAt(plantId: number, x: number, y: number, theme: 'cherry' | 'doom', damage?: number | { resolved: number }): void {
    const beh = getPlantBehavior(plantId);
    const cherry = plantId === CHERRY_BOMB_ID || plantId === 1002;
    const radius = cherry ? 1.5 * this.cellW : beh.kind === 'mine' ? 0.74 * this.cellW : beh.explodeRadius;
    const yScale = cherry ? this.cellW / this.cellH : 1;
    const dmg = typeof damage === 'object' ? damage.resolved : this.computePlantDamage(damage ?? beh.explodeDamage, x, y);
    this.particleSys.emitExplosion(x, y - 26, radius, theme);
    audio.playSfx(theme === 'doom' ? 'DoomShroom' : 'CherryBomb', 0.95, 80);
    for (const p of this.plants) {
      if (p.ladder && Math.hypot(p.x - x, (p.y - y) * yScale) <= radius) this.removeLadder(p);
    }
    if (cherry) {
      for (const p of this.plants) {
        if ((p.plantId === 1003 || p.plantId === 1169) && Math.hypot(p.x - x, (p.y - y) * yScale) <= radius) {
          p.hp = Math.min(p.maxHp, p.hp + 200);
        }
      }
      const texture = assets.getCachedTexture('assets/ui/cherry_explosion.webp');
      if (texture) {
        const stamp = new Sprite(texture);
        stamp.anchor.set(0.5);
        stamp.position.set(x, y - 38);
        stamp.scale.set(radius * 1.2 / texture.width);
        this.addFadingEffect(stamp, 0.55);
      }
    }
    for (const z of this.zombies) {
      if (!z.removed && !z.dying && !z.hypnotized && Math.hypot(z.x - x, (z.y - y) * yScale) <= radius) {
        const rewardSun = plantId === 1002 && !z.headDropped;
        this.damageZombie(z, dmg, {
          ignoreShield: true, chillDur: beh.chillDur, freezeDur: beh.freezeDur,
          hypno: plantId === 1229 || plantId === 1231,
        });
        if (rewardSun) {
          void this.spawnSun(z.x, z.y - 24, z.y + 8, 25);
        }
      }
    }
  }

  private triggerBombPlant(inst: PlantInstance, theme: 'cherry' | 'doom'): void {
    this.explodeBombAt(inst.plantId, inst.x, inst.y, theme);
    if (inst.plantId === 1009) void this.spawnSun(inst.x, inst.y - 26, inst.y + 8, 50);
    if (inst.plantId === 1007) this.emitPotatoBurst(inst);
    if (theme === 'doom' && !this.config.scene.waterRows.includes(inst.row)) {
      const slot = this.tileGrid[inst.row][inst.col];
      slot.craterTimer = 180;
      this.craters.add(slot);
      const texture = assets.getCachedTexture('assets/ui/crater.webp');
      if (texture) {
        slot.crater?.destroy();
        const stamp = new Sprite(texture);
        stamp.anchor.set(0.5);
        stamp.position.set(this.colCenterX(inst.col), this.rowGroundY(inst.row) - this.cellH * 0.29);
        stamp.width = this.cellW * 0.98;
        stamp.height = this.cellH * 0.61;
        this.groundLayer.addChild(stamp);
        slot.crater = stamp;
      }
    }
    this.destroyPlantInstance(inst);
    if (inst.plantId === 1162 || inst.plantId === 1163) {
      const rowBlast = inst.plantId === 1163;
      for (let r = inst.row - (rowBlast ? 0 : 1); r <= inst.row + (rowBlast ? 0 : 1); r++) {
        const span = rowBlast ? 3 : 1;
        for (let c = inst.col - span; c <= inst.col + span; c++) this.sowMine(r, c, 5);
      }
    }
  }

  private sowMine(row: number, col: number, delay: number): void {
    if (this.previewTileAction(4, row, col)?.mode !== 'place') return;
    void this.placePlant(4, row, col).then(mine => {
      if (!mine || mine.dead || this.destroyed) return;
      mine.armTimer = delay;
      mine.armed = !delay;
      if (mine.armed) mine.animator?.playBase('armed');
    });
  }

  private emitPotatoBurst(p: PlantInstance): void {
    for (let i = 0; i < 36; i++) {
      const angle = (2 * Math.PI * i) / 36;
      this.spawnBullet({
        p, sx: p.x, sy: p.y - 26, vx: 365 * Math.cos(angle), vy: 365 * Math.sin(angle),
        row: -1, lobbed: false,
      });
    }
  }

  private triggerRowJalapeno(inst: PlantInstance): void {
    this.burnLane(inst, inst.row, inst.beh.explodeDamage);
    this.destroyPlantInstance(inst);
  }

  private phoenixWave(p: PlantInstance): void {
    for (let row = 0; row < this.rows; row++) {
      if (p.plantId === 962 && Math.abs(row - p.row) > 1) continue;
      this.burnLane(p, row, 1800);
    }
    // Stagger the six volleys so the volley remains visible, and one frame
    // never has to emit six full-board particle effects.
    if (p.plantId === 999) {
      this.spawnShotVolley(p, false);
      this.phoenixWaves.push({ source: p, left: 5, delay: 0.2 });
    }
  }

  private updatePhoenix(dt: number): void {
    for (let i = this.phoenixWaves.length - 1; i >= 0; i--) {
      const wave = this.phoenixWaves[i];
      wave.delay -= dt;
      while (wave.left && wave.delay <= 1e-6) {
        wave.delay += 0.2;
        wave.left--;
        for (let row = 0; row < this.rows; row++) this.burnLane(wave.source, row, 1800);
        this.spawnShotVolley(wave.source, false);
      }
      if (!wave.left) this.phoenixWaves.splice(i, 1);
    }
  }

  private burnLane(inst: PlantInstance, row: number, amount: number): void {
    for (const p of this.plants) {
      if (p.row !== row) continue;
      if (p.ladder) this.removeLadder(p);
      if (p.plantId === 968 || p.plantId === 969) {
        p.hp += 3000;
        this.powerEmperor(p, 10);
        p.animator?.playOverlay('fire');
      }
    }
    const dmg = this.computePlantDamage(amount, inst.x, inst.y);
    audio.playSfx('Jalapeno', 0.95, 80);
    const y = this.rowGroundY(row);
    const compact = isPhoenix(inst.plantId);
    for (let cx = BOARD_X + 35; cx <= WORLD_W - 60; cx += 65) {
      if (compact) this.particleSys.emitSplat(cx, y - 28, 0xff7627, 3);
      else this.particleSys.emitExplosion(cx, y - 24, 95, 'fire');
    }
    for (const z of this.zombies) {
      if (!z.removed && !z.dying && !z.hypnotized && z.row === row) {
        this.thaw(z);
        this.damageZombie(z, dmg, { ignoreShield: true, hypno: inst.plantId === 1336 && z.hp + z.a1Hp < dmg * 0.5 });
      }
    }
  }

  private triggerIceShroom(inst: PlantInstance, keep = false): void {
    const dmg = this.computePlantDamage(inst.beh.explodeDamage, inst.x, inst.y);
    audio.playSfx('Frozen', 0.95, 80);
    this.particleSys.emitExplosion(inst.x, inst.y - 26, 260, 'ice');
    for (const z of this.zombies) {
      if (!z.removed && !z.dying && !z.hypnotized) {
        this.damageZombie(z, dmg, {
          ignoreShield: true,
          freezeDur: inst.beh.freezeDur || 4.5,
          chillDur: inst.beh.chillDur || 12,
        });
      }
    }
    if (!keep) this.destroyPlantInstance(inst);
  }

  private triggerBlover(inst: PlantInstance): void {
    this.blowAwayBalloons();
    this.destroyPlantInstance(inst);
  }

  private blowAwayBalloons(): void {
    audio.playSfx('Blover', 0.95, 80);
    this.fogClearTimer = 30;
    for (const z of this.zombies) {
      if (!z.removed && !z.dying && !z.hypnotized && z.beh.flying) {
        if (z.def.tags.includes('IsAirShipZombie')) {
          z.x = Math.min(WORLD_W - 20, z.x + this.cellW / 2);
          z.container.x = z.x;
        } else this.killZombie(z);
      }
    }
  }

  private async spawnSun(
    x: number,
    y: number,
    targetY: number,
    value: number,
    source: 'drop' | 'sky' | 'izReward' = 'drop',
  ): Promise<void> {
    if (this.config.mode === 'iz' && source !== 'izReward') return;
    const arcPop = source !== 'sky';
    const key = value >= 50 ? 'bigsun' : value >= 35 ? 'bluesun' : 'sun';
    const rigData = await assets.loadCommonRig(key);
    if (this.destroyed) return;

    const container = new Container();
    container.position.set(x, y);
    this.collectibleLayer.addChild(container);

    let rig: UnityRigInstance | null = null;
    let animator: UnityAnimator | null = null;
    if (rigData) {
      rig = new UnityRigInstance(rigData);
      container.addChild(rig.container);
      animator = new UnityAnimator(rig, 'solar');
      const sunScale = value >= 50 ? 0.8 : value !== 25 ? 0.56 : 0.68;
      container.scale.set(sunScale);
    } else {
      const tex = assets.getCachedTexture(`assets/bullets/${key}.webp`);
      if (tex) {
        const sp = new Sprite(tex);
        sp.anchor.set(0.5);
        container.addChild(sp);
      }
      container.scale.set(0.68);
    }

    this.suns.push({
      uid: this.nextUid++,
      x,
      y,
      vx: arcPop ? (Math.random() - 0.5) * 44 : 0,
      vy: arcPop ? -135 : 52,
      targetY,
      value,
      life: 10,
      collecting: false,
      collectT: 0,
      startX: x,
      startY: y,
      container,
      rig,
      animator,
    });
  }

  private collectSun(s: SunInstance): void {
    if (s.collecting) return;
    s.collecting = true;
    s.collectT = 0;
    s.startX = s.x;
    s.startY = s.y;
    audio.playSfx('Points', 0.72, 45);
  }

  private updateSuns(dt: number): void {
    for (let i = this.suns.length - 1; i >= 0; i--) {
      const s = this.suns[i];
      s.animator?.update(dt);

      if (this.autoCollect && !s.collecting && s.life < 9.35) {
        this.collectSun(s);
      }

      if (s.collecting) {
        s.collectT += dt * 2.4;
        const t = Math.min(1, s.collectT);
        const ease = 1 - Math.pow(1 - t, 3);
        const goalX = this.camX + 52;
        const goalY = 34;
        s.x = s.startX + (goalX - s.startX) * ease;
        s.y = s.startY + (goalY - s.startY) * ease;
        s.container.position.set(s.x, s.y);
        s.container.scale.set(0.68 * (1 - ease * 0.45));
        if (t >= 1) {
          const sunMult = this.config.modifiers?.sunGainMult ?? 1;
          const gained = Math.max(5, Math.round(s.value * sunMult));
          const before = this.sun;
          this.sun = this.lightReserve.collect(this.elapsedSec, this.sun, gained);
          if (this.sun > before) for (const nut of this.sunEmperors) this.powerEmperor(nut, 1);
          this.particleSys.emitSunSparkle(goalX, goalY);
          s.rig?.destroy();
          s.container.destroy({ children: true });
          this.suns.splice(i, 1);
          this.emitHud();
        }
        continue;
      }

      if (s.vx !== 0) {
        s.vy += 380 * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        if (s.y >= s.targetY && s.vy > 0) {
          s.y = s.targetY;
          s.vx = 0;
          s.vy = 0;
        }
      } else if (s.y < s.targetY) {
        s.y = Math.min(s.targetY, s.y + s.vy * dt);
      }

      s.container.position.set(s.x, s.y);
      s.life -= dt;
      if (s.life <= 1.2) {
        s.container.alpha = Math.max(0, s.life / 1.2);
      }
      if (s.life <= 0) {
        s.rig?.destroy();
        s.container.destroy({ children: true });
        this.suns.splice(i, 1);
      }
    }
  }

  /** Draw only when the selection or a tile changes. Also visible without a mouse. */
  private updateFusionTargets(): void {
    const id = this.activePlantId();
    const changed = id !== this.highlightedId;
    if (!changed && !this.targetsDirty && this.highlightedPot === this.potFusionActive) return;
    this.targetsDirty = false;
    this.highlightedPot = this.potFusionActive;
    this.highlightedId = id;
    const g = this.fusionTargets;
    if (g.context.instructions.length) g.clear();
    if (id === null) return;
    if (changed && typeof window !== 'undefined') {
      const url = assets.getPlantPortraitUrl(id);
      if (url) void assets.loadTexture(url);
    }
    for (const line of this.tileGrid) {
      for (const slot of line) {
        if (!slot.base && !slot.mains.length && !slot.pumpkin && !slot.fly) continue;
        const { row, col } = slot;
        const target = id === 256 ? this.presentPool(row, col)[0] : id;
        const action = target === undefined ? null : this.previewTileAction(target, row, col);
        if (!action || action.mode === 'place') continue;
        if (id !== 256 && typeof window !== 'undefined' && !assets.getCachedRig(`plant:${action.resultId}`)) {
          void assets.loadPlantRig(action.resultId);
          const url = assets.getPlantPortraitUrl(action.resultId);
          if (url) void assets.loadTexture(url);
        }
        const x = BOARD_X + col * this.cellW + 4;
        const y = this.rowY0 + row * this.cellH + 4;
        const w = this.cellW - 8;
        const h = this.cellH - 8;
        g.roundRect(x, y, w, h, 11).fill({ color: 0xffd233, alpha: 0.15 })
          .stroke({ color: 0x8d5006, alpha: 0.8, width: 5 })
          .stroke({ color: 0xffea77, width: 2.5 });
        g.poly([x+w-9, y+1, x+w-1, y+10, x+w-9, y+19, x+w-17, y+10])
          .fill(0xffeb6f).stroke({ color: 0x9a5007, width: 2 });
      }
    }
  }

  private updateHoverDecal(): void {
    this.updateFusionTargets();
    this.placementGhost.visible = false;
    if (this.hoverGraphics.context.instructions.length) this.hoverGraphics.clear();
    const tile = this.hoverTile;
    const label = tile && this.phase === 'playing' ? this.drawHoverTile(tile.row, tile.col) : undefined;
    this.fusionPreviewLabel.visible = label !== undefined;
    if (label !== undefined && tile) {
      this.fusionPreviewLabel.text = label;
      const top = this.rowY0 + tile.row * this.cellH;
      this.fusionPreviewLabel.position.set(this.colCenterX(tile.col), tile.row ? top + 2 : top + 17);
    }
  }

  private drawHoverTile(row: number, col: number): string | undefined {
    const g = this.hoverGraphics;
    const x0 = BOARD_X + col * this.cellW;
    const y0 = this.rowY0 + row * this.cellH;
    const cx = x0 + this.cellW / 2;
    const pulse = 0.65 + 0.35 * Math.sin(performance.now() * 0.008);

    if (this.aiming) {
      const spec = CANNONS.get(this.aiming.plantId)!;
      const radius = spec.radius;
      const cy = this.rowGroundY(row) - 34;
      const color = spec.kind === 'icecob' ? 0x80eeff : spec.kind === 'firecob' ? 0xff9954 : 0xffdc4c;
      g.ellipse(cx, cy, this.cellW * radius, this.cellH * radius)
        .fill({ color, alpha: 0.18 * pulse }).stroke({ color, width: 3 });
      g.circle(cx, cy, 16).stroke({ color, width: 2.5 });
      g.moveTo(cx - 23, cy).lineTo(cx + 23, cy).moveTo(cx, cy - 23).lineTo(cx, cy + 23).stroke({ color, width: 2 });
      return;
    }

    if (this.config.mode === 'iz' && this.config.izConfig) {
      if (this.selectedCardIndex >= 0) {
        const zid = this.izZombieIds[this.selectedCardIndex];
        const zDef = assets.getZombie(zid);
        const allowed = col >= this.config.izConfig.redlineColumn;
        g.rect(x0 + 2, y0 + 2, this.cellW - 4, this.cellH - 4)
          .fill({ color: allowed ? 0x4ade80 : 0xef4444, alpha: allowed ? 0.22 : 0.2 })
          .stroke({ width: 2.5, color: allowed ? 0x86efac : 0xf87171, alpha: 0.9 });
        return allowed
          ? `🧟 投放: ${zDef?.name ?? ''}`
          : '需在红线右侧投放';
      }
      return;
    }

    if (this.shovelActive) {
      g.rect(x0 + 2, y0 + 2, this.cellW - 4, this.cellH - 4)
        .fill({ color: 0xef4444, alpha: 0.16 })
        .stroke({ width: 2.5, color: 0xf87171, alpha: 0.85 });
      return;
    }

    if (this.hammerActive) {
      g.circle(cx, y0 + this.cellH / 2, this.cellW * 1.15)
        .fill({ color: 0xf97316, alpha: 0.14 * pulse })
        .stroke({ width: 2.5, color: 0xfb923c, alpha: 0.9 });
      return '点击重锤范围';
    }

    if (this.wheelbarrowActive && !this.wheelbarrowStored) {
      const slot = this.tileGrid[row]?.[col];
      const cand = slot ? this.getTopPlantCandidate(slot) : null;
      const blocked = Boolean(cand && (cand.plantId === 1151 || cand.plantId === 310));
      const color = blocked ? 0xef4444 : 0x10b981;
      const strokeColor = blocked ? 0xf87171 : 0x34d399;
      g.rect(x0 + 2, y0 + 2, this.cellW - 4, this.cellH - 4)
        .fill({ color, alpha: cand ? 0.22 * pulse : 0.08 })
        .stroke({ width: 2.5, color: strokeColor, alpha: 0.9 });
      return blocked
        ? '不可收纳机械坚果'
        : cand
          ? `收纳：${cand.def.name}`
          : '点击有植物的格子收纳';
    }

    if (this.fertilizerActive) {
      g.rect(x0 + 2, y0 + 2, this.cellW - 4, this.cellH - 4)
        .fill({ color: 0xa3e635, alpha: 0.22 * pulse })
        .stroke({ width: 2.5, color: 0xd9f99d, alpha: 0.95 });
      const upgrade = this.fertilizerUpgrade(this.tileGrid[row][col]);
      return upgrade === undefined ? '点击施肥回血并结束蓄力' : `升级 → ${assets.getPlant(upgrade)?.name}`;
    }

    if (this.gloveActive && this.gloveHeldZombie) {
      g.rect(x0 + 2, y0 + 2, this.cellW - 4, this.cellH - 4)
        .fill({ color: 0xa855f7, alpha: 0.18 * pulse })
        .stroke({ width: 2.5, color: 0xd8b4fe, alpha: 0.9 });
      return `移动僵尸 → 第${row + 1}行`;
    }

    const activeId = this.activePlantId();

    if (activeId === null) {
      const main = this.tileGrid[row][col].mains[0];
      if (main && isEmperorNut(main.plantId) && this.config.mode !== 'iz') {
        const cost = main.plantId === 968 || main.plantId === 969 ? '500 血量' : this.config.infiniteSun ? '免费' : '500 阳光';
        const energy = main.plantId === 969 || main.plantId === 963 ? ` · 能量 ${main.shotsFired}/100` : '';
        return `点击蓄力 · ${cost}${energy}`;
      }
      if (main?.beh.kind === 'manual' && this.config.mode !== 'iz') {
        return main.armTimer > 0 ? `装填中 · ${Math.ceil(main.armTimer)} 秒` : main.plantId === 1043 ? '点击喷射整行' : '点击选择落点';
      }
      if (main?.plantId === 254) return `火红莲 · 已吸收 ${main.shotsFired}/6`;
      if (main?.wheatTimer !== undefined) return `大麦 · ${Math.ceil(main.wheatTimer)} 秒后变身`;
      const sprout = this.readySprout(this.tileGrid[row][col]);
      if (sprout) {
        g.rect(x0 + 2, y0 + 2, this.cellW - 4, this.cellH - 4)
          .stroke({ width: 2, color: 0xccff78, alpha: 0.9 });
        return `点击升级 · ${assets.getPlant(sprout.beh.sproutResult!)?.name}`;
      }
      const hoverVase = this.config.vasebreakerConfig ? this.getUnbrokenVaseAt(row, col) : undefined;
      if (hoverVase) {
        g.rect(x0 + 2, y0 + 2, this.cellW - 4, this.cellH - 4)
          .fill({ color: 0xf59e0b, alpha: 0.22 * pulse })
          .stroke({ width: 2.5, color: 0xfde047, alpha: 0.95 });
        return '🏺 点击砸罐';
      }
      if (this.gloveActive && !this.gloveHeldPlant) {
        g.rect(x0 + 2, y0 + 2, this.cellW - 4, this.cellH - 4).stroke({
          width: 2,
          color: this.gloveMode === 'zombie' ? 0xc084fc : 0x38bdf8,
          alpha: 0.75,
        });
      }
      return;
    }

    const target = activeId === 256 ? this.presentPool(row, col)[0] : activeId;
    const preview = target === undefined ? null : this.previewTileAction(target, row, col);
    if (!preview) {
      g.rect(x0 + 2, y0 + 2, this.cellW - 4, this.cellH - 4).fill({ color: 0xef4444, alpha: 0.14 });
      return this.placementHint(activeId, row, col);
    }

    if (preview.mode === 'fuse' || preview.mode === 'packet') {
      const targetDef = assets.getPlant(preview.resultId);
      const wide = preview.mode === 'fuse' && this.isDoublePlant(preview.resultId);
      const left = wide ? BOARD_X + preview.existing.col * this.cellW : x0;
      g.rect(left + 2, y0 + 2, this.cellW * (wide ? 2 : 1) - 4, this.cellH - 4)
        .fill({ color: 0xfacc15, alpha: 0.24 * pulse })
        .stroke({ width: 3, color: 0xfde047, alpha: 0.95 });
      if (preview.mode === 'packet') return `${activeId === 245 ? '模仿' : '合成'} → ${targetDef?.name}卡片`;
      return activeId === 256 ? '随机融合' : `融合 → ${targetDef?.name ?? ''}`;
    } else {
      const width = this.isDoublePlant(activeId) ? this.cellW * 2 : this.cellW;
      const left = preview.anchor !== undefined ? BOARD_X + preview.anchor * this.cellW : x0;
      g.rect(left + 2, y0 + 2, width - 4, this.cellH - 4)
        .fill({ color: 0x4ade80, alpha: 0.14 })
        .stroke({ width: 2, color: 0x86efac, alpha: 0.8 });
      const url = assets.getPlantPortraitUrl(activeId);
      const texture = url && assets.getCachedTexture(url);
      if (texture) {
        this.placementGhost.texture = texture;
        this.placementGhost.scale.set(Math.min(width * 0.77 / texture.width, this.cellH * 0.8 / texture.height));
        this.placementGhost.position.set(left + width / 2, this.rowGroundY(row));
        this.placementGhost.visible = true;
      }
    }
  }

  private findNearestHostileInRow(row: number, x: number, maxDist: number, behind = maxDist): ZombieInstance | null {
    let best: ZombieInstance | null = null;
    let bestD = maxDist;
    for (const z of this.zombies) {
      if (!this.isHostileTargetable(z) || z.row !== row || z.x < x - behind) continue;
      const d = Math.abs(z.x - x);
      if (d <= bestD) {
        bestD = d;
        best = z;
      }
    }
    return best;
  }

  private findFurthestOrNearestHostileInRow(row: number, x: number): ZombieInstance | null {
    let best: ZombieInstance | null = null;
    for (const z of this.zombies) {
      if (!this.isHostileTargetable(z) || z.row !== row || z.x < x - 12) continue;
      if (!best || z.x < best.x) best = z;
    }
    return best;
  }

  private findNearestHostileAnywhere(x: number, y: number, preferAir = false): ZombieInstance | null {
    let best: ZombieInstance | null = null;
    let bestD = Infinity;
    for (const z of this.zombies) {
      if (!this.isHostileTargetable(z)) continue;
      const dx = z.x - x;
      const dy = z.y - 40 - y;
      const d = dx * dx + dy * dy;
      if (preferAir && best?.beh.flying && !z.beh.flying) continue;
      if (d < bestD || (preferAir && z.beh.flying && !best?.beh.flying)) {
        bestD = d;
        best = z;
      }
    }
    return best;
  }

  getEndlessRound(): number {
    return this.endlessRound;
  }

  finishEndlessAndSettle(): void {
    const completedRounds = Math.max(0, this.endlessRound - 1);
    if (completedRounds > 0) {
      saveManager.recordSurvivalRound(this.config.levelKey, completedRounds);
    }
    this.finishBattle(true);
  }

  private finishBattle(won: boolean): void {
    if (this.phase === 'won' || this.phase === 'lost') return;
    this.phase = won ? 'won' : 'lost';
    this.app?.ticker?.stop();
    audio.stopBgm();
    audio.playSfx(won ? 'winmusic' : 'LoseMusic', 0.9, 100);
    this.emitHud();
    this.callbacks.onGameEnd(won, {
      kills: this.kills,
      fusions: this.fusions,
      elapsedSec: Math.round(this.elapsedSec),
      wavesCleared: this.endlessTotalWavesCleared + this.currentWave,
      mowerCount: this.mowers.length,
      mowersUsed: this.mowers.reduce((n, m) => n + Number(m.triggered), 0),
      rushes: this.rushes,
    });
  }

  getSnapshot(): HudSnapshot {
    const isIz = this.config.mode === 'iz';
    const isConv = Boolean(this.config.conveyorMode);
    const isVase = Boolean(this.config.vasebreakerConfig);

    const cards: HudCardState[] =
      isIz || isConv
        ? []
        : this.deckSlots.map((slot, idx) => {
            const effCost = this.getEffectiveSlotCost(idx);
            const cdLeft = this.cardCooldowns[idx] ?? 0;
            const effCdTotal = this.pendingCopies.has(slot) ? 1.5 :
              this.getEffectiveCardCd(slot.plantId) * (cdLeft > 0 ? this.cardCdScale[idx] : 1);
            return {
              plantId: slot.plantId,
              isSubCard: Boolean(slot.isSubCard),
              singleUse: Boolean(slot.original),
              cost: effCost,
              cooldownLeft: cdLeft,
              cooldownTotal: effCdTotal,
              affordable: cdLeft <= 0.05 && (this.config.infiniteSun || this.sun >= effCost),
            };
          });

    const izZombieCards: IzZombieCardState[] = isIz
      ? this.izZombieIds.map((zid) => {
          const cost = izZombieCost(zid);
          return {
            zombieId: zid,
            cost,
            affordable: this.sun >= cost,
          };
        })
      : [];

    const izBrainsTotal = this.izBrains.length || this.rows;
    const izBrainsLeft = isIz ? this.izBrains.filter((b) => !b.eaten).length : 0;
    const vasesTotal = isVase ? this.vases.length : 0;
    const vasesLeft = isVase ? this.vases.filter((v) => !v.broken).length : 0;
    const waveProg = isIz
      ? (izBrainsTotal - izBrainsLeft) / Math.max(1, izBrainsTotal)
      : isVase
        ? (vasesTotal - vasesLeft) / Math.max(1, vasesTotal)
        : Math.min(1, this.currentWave / Math.max(1, this.config.maxWaves));

    let activeBoss: ActiveBossHudInfo | null = null;
    for (const z of this.zombies) {
      if (z.removed || z.dying || z.hypnotized) continue;
      if (!z.beh.isBoss && !z.beh.isLeader && z.zombieId !== this.config.finaleZombieId) continue;
      if (!activeBoss || (z.beh.isBoss && z.hp > activeBoss.hp)) {
        activeBoss = {
          name: z.def.name,
          portrait: z.def.portrait || `z_${z.zombieId}.webp`,
          hp: Math.max(0, Math.round(z.hp)),
          maxHp: z.maxHp,
          armor: Math.max(0, Math.round(z.a1Hp + z.a2Hp)),
          armorMax: z.a1Max + z.a2Max,
        };
      }
    }

    return {
      phase: this.phase,
      mode: this.config.mode,
      mowersUsed: this.mowers.reduce((n, m) => n + Number(m.triggered), 0),
      rushes: this.rushes,
      difficulty: clampDifficulty(this.config.difficulty),
      sun: Math.round(this.sun),
      infiniteSun: Boolean(this.config.infiniteSun),
      wave: this.currentWave,
      maxWaves: this.config.maxWaves,
      waveProgress: waveProg,
      nextWaveSec: this.nextWaveSeconds(),
      rushReward: this.rushReward(),
      potFusion: this.canTargetPot() ? this.potFusionActive : null,
      aimingName: this.aiming?.def.name ?? null,
      gold: this.goldSnapshot(),
      cards,
      selectedCardIndex: this.selectedCardIndex,
      conveyorMode: isConv,
      conveyorCards: isConv ? this.conveyorCards.map((c) => ({ ...c })) : [],
      endlessRound: this.config.endless ? this.endlessRound : 0,
      izMode: isIz,
      izBrainsLeft,
      izBrainsTotal,
      izZombieCards,
      vaseMode: isVase,
      vasesLeft,
      vasesTotal,
      towerMode: this.config.mode === 'tower',
      towerLivesLeft: this.towerLivesLeft,
      towerLivesMax: this.towerLivesMax,
      stackerMode: Boolean(this.config.stackerMode),
      maliangMode: Boolean(this.config.maliangMode),
      maliangInk: Math.round(this.maliangInk),
      activeBoss,
      activeBuffLabels: this.config.modifiers?.activeBuffLabels ?? [],
      unlockedTools: { ...this.unlockedTools, fertilizer: this.unlockedTools.fertilizer || this.fertilizerCharges > 0 },
      timeStopActive: this.timeStopActive,
      shovelActive: this.shovelActive,
      gloveActive: this.gloveActive,
      gloveMode: this.gloveMode,
      gloveCooldownLeft: this.gloveCooldownLeft,
      gloveHoldingName: this.gloveHeldPlant
        ? assets.getPlant(this.gloveHeldPlant.plantId)?.name ?? null
        : null,
      gloveHoldingPlantId: this.gloveHeldPlant?.plantId ?? null,
      gloveHoldingZombieName: this.gloveHeldZombie ? this.gloveHeldZombie.def.name : null,
      gloveHoldingZombieId: this.gloveHeldZombie?.zombieId ?? null,
      hammerActive: this.hammerActive,
      hammerCooldownLeft: this.hammerCooldownLeft,
      wheelbarrowActive: this.wheelbarrowActive,
      wheelbarrowCooldownLeft: this.wheelbarrowCooldownLeft,
      wheelbarrowStoredPlantId: this.wheelbarrowStored?.plantId ?? null,
      wheelbarrowStoredPlantName: this.wheelbarrowStored
        ? assets.getPlant(this.wheelbarrowStored.plantId)?.name ?? null
        : null,
      fertilizerActive: this.fertilizerActive,
      fertilizerCharges: this.fertilizerCharges,
      fertilizerNextSec: !this.unlockedTools.fertilizer || this.fertilizerCharges >= 5 ? 0 : Math.ceil(this.fertilizerTimer),
      speed: this.speed,
      autoCollect: this.autoCollect,
      bannerText: this.bannerText,
      hugeWaveVisible: this.hugeWaveTimer > 0,
      finalWaveVisible: this.finalWaveTimer > 0,
      kills: this.kills,
      fusions: this.fusions,
      elapsedSec: Math.round(this.elapsedSec),
    };
  }

  private emitHud(): void {
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  /** Spawns a small test wave immediately (used in Sandbox mode). */
  spawnSandboxWave(): void {
    if (this.phase !== 'playing') return;
    const pool = this.config.allowedZombies.length > 0 ? this.config.allowedZombies : [0, 2, 4];
    for (let r = 0; r < this.rows; r++) {
      const zid = pool[r % pool.length];
      void this.spawnZombieAt(zid, r, 1090 + Math.random() * 55);
    }
    audio.playSfx('Awooga', 0.85, 300);
  }

  getDebugMetrics() {
    return {
      plants: this.plants.length,
      zombies: this.zombies.length,
      bullets: this.bullets.length + this.nutRolls.count,
      fps: Math.round(this.app?.ticker?.FPS ?? 0),
      resolution: this.app?.renderer?.resolution ?? 1,
    };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearPreviewZombies();
    for (const p of this.plants) p.rig?.destroy();
    for (const z of this.zombies) z.rig?.destroy();
    for (const m of this.mowers) m.rig?.destroy();
    for (const s of this.suns) s.rig?.destroy();
    for (const v of this.vases) v.container.destroy({ children: true });
    for (const sp of this.graveSprites.values()) sp.destroy();
    for (const blast of this.cherryBlasts) blast.animator?.rig.destroy();
    for (const effect of this.fadingEffects) effect.view.destroy();
    this.graveSprites.clear();
    this.cherryBlasts.length = 0;
    this.fadingEffects.length = 0;
    this.plants.length = 0;
    this.moneyPlants.clear();
    this.endoFlames.clear();
    this.pendingCopies.clear();
    this.zombies.length = 0;
    this.mowers.length = 0;
    this.suns.length = 0;
    this.vases.length = 0;
    this.bullets.length = 0;
    this.enemyProjectiles.destroy();
    this.nutRolls.destroy();
    this.sunEmperors.clear();
    this.phoenixWaves.length = 0;
    for (const sprite of this.bulletSprites) sprite.destroy();
    this.bulletSprites.length = 0;
    this.plantSnapshot.length = this.allTargets.length = this.rowTargets.length = 0;
    this.particleSys.destroy();
    this.fog?.destroy();
    this.cleanupRecovery?.();
    this.cleanupRecovery = null;
    if (this.app) {
      this.app.destroy(
        { removeView: true },
        { children: true, texture: false, textureSource: false },
      );
      this.app = null;
    }
    this.hostEl.innerHTML = '';
  }
}
