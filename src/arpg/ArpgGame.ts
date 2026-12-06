import * as THREE from 'three';
import { GameLoop } from '@/engine/GameLoop';
import { InputManager } from '@/engine/InputManager';
import { FloatingTextLayer } from '@/ui/FloatingTextLayer';
import { ArpgAudio } from './ArpgAudio';
import { ArpgVfx, VFX_TILE, type LootBeamHandle } from './ArpgVfx';
import { ArpgAssetBank, type SpawnedActor } from './CharacterRig';
import {
  cellToWorld,
  isCellWalkable,
  MAP_COLS,
  MAP_ROWS,
  resolveMapCollision,
  TILE_SIZE,
  worldToCell,
  type CatacombMap,
  type RoomCode,
} from './DungeonMap';
import { getStageDef, STAGE_CATALOG, type StageLightingSpec } from './StageCatalog';
import { buildStageMap } from './WorldGenerator';
import { DungeonWorld, type ActiveDestructible } from './DungeonWorld';
import { WhirlwindCyclone3D, type WhirlwindMutationVisuals } from './WhirlwindCyclone3D';
import {
  DNA_FAMILY_META,
  DUO_RESONANCES,
  ENEMY_ARCHETYPES,
  ESSENCE_POOL,
  getWhirlwindStage,
  HERO_BASE_STATS,
  HERO_DUAL_AXE_LOADOUT,
  type DnaFamily,
  type DuoResonanceDef,
  type EnemyArchetype,
  type EssenceId,
} from './types';
import './arpg.css';

interface ActiveEnemy {
  id: number;
  partyId: string;
  partyName: string;
  homeX: number;
  homeZ: number;
  aggroRadius: number;
  leashRadius: number;
  aggroed: boolean;
  archetype: EnemyArchetype;
  actor: SpawnedActor;
  x: number;
  z: number;
  vx: number;
  vz: number;
  facing: number;
  hp: number;
  maxHp: number;
  attackTimer: number;
  staggerTimer: number;
  stunTimer: number;
  slowTimer: number;
  hitstopTimer: number;
  pendingCast: {
    kind: 'circle' | 'cone' | 'line' | 'melee';
    timer: number;
    x: number;
    z: number;
    facing: number;
    radius: number;
    arc?: number;
    damage: number;
  } | null;
  dead: boolean;
  deathTimer: number;
}

interface EnemyProjectile {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  damage: number;
  life: number;
  radius: number;
}

interface HeroProjectile {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  damage: number;
  life: number;
  blazing: boolean;
  hitIds: Set<number>;
}

interface DroppedEssence {
  id: number;
  family: DnaFamily;
  x: number;
  z: number;
  beam: LootBeamHandle;
  crystalMesh: THREE.Mesh;
}

interface EssenceSocketState {
  id: EssenceId;
  rank: number;
}

/** Single crisp 1-hit chop ONLY when left-clicking an interactive destructible object! */
interface DestructChopState {
  active: boolean;
  elapsed: number;
  impactTime: number;
  totalTime: number;
  impactFired: boolean;
  facing: number;
  targetDestructId: number;
}

interface WhirlwindComputedStats {
  evolutionPower: number;
  radius: number;
  radiusMult: number;
  spinRateMult: number;
  moveSpeedMult: number;
  dmgMult: number;
  tickInterval: number;
  critBonus: number;
  critDmgMult: number;
  damageReduction: number;
  shieldPierce: number;
  executeThreshold: number;
  projDodge: number;
  leechPerHit: number;
  thornsDmg: number;
  activeDuos: DuoResonanceDef[];
  visuals: WhirlwindMutationVisuals;
}

type InspectKey = 'hp' | 'ww' | 'd' | 'f' | `ess:${number}` | null;

type ClickTarget =
  | { kind: 'destruct'; id: number }
  | { kind: 'essence'; id: number }
  | { kind: 'portal'; id: string }
  | { kind: 'point'; x: number; z: number }
  | null;

interface CheckpointSave {
  version: 1;
  worldSeed: number;
  stageId: string;
  areaLabel: string;
  x: number;
  z: number;
  heroLevel: number;
  heroXp: number;
  nextLevelXp: number;
  heroGold: number;
  essenceSockets: EssenceSocketState[];
  familyKills: Record<DnaFamily, number>;
  visitedStageIds: string[];
  clearedBossStageIds: string[];
  savedAt: number;
}

const CHECKPOINT_STORAGE_KEY = 'nobody_arpg_checkpoint_v1';

const MUTE_ICON_ON = `<svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>`;
const MUTE_ICON_OFF = `<svg viewBox="0 0 24 24"><path d="M16.5 12a4.5 4.5 0 0 0-2.5-4v2.2l2.4 2.4c.1-.2.1-.4.1-.6zM19 12c0 .9-.2 1.8-.5 2.6l1.5 1.5A8.8 8.8 0 0 0 21 12c0-4.3-3-7.9-7-8.8v2.1c2.9.9 5 3.5 5 6.7zM4.3 3L3 4.3 7.7 9H3v6h4l5 5v-6.7l4.2 4.2c-.7.5-1.4.9-2.2 1.2v2.1a8.8 8.8 0 0 0 3.7-1.8l2 2 1.3-1.3L4.3 3zM12 4L9.9 6.1 12 8.2V4z"/></svg>`;
const RESET_ICON = `<svg viewBox="0 0 24 24"><path d="M12 5V2L7 6l5 4V7a5 5 0 1 1-4.9 6H5a7 7 0 1 0 7-8z"/></svg>`;

const LIGHT_RADIUS_WORLD = 13.0;

export class ArpgGame {
  private readonly rootEl: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.OrthographicCamera;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly heroLight: THREE.PointLight;

  private readonly assets = new ArpgAssetBank();
  private readonly world: DungeonWorld;
  private readonly vfx: ArpgVfx;
  private readonly cyclone: WhirlwindCyclone3D;
  private readonly audio = new ArpgAudio();
  private readonly fxCanvas: HTMLCanvasElement;
  private readonly fxCtx: CanvasRenderingContext2D;
  private readonly floatingText: FloatingTextLayer;
  private input!: InputManager;
  private readonly loop: GameLoop;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();

  private mode: 'loading' | 'title' | 'play' | 'modal' | 'dead' | 'victory' = 'loading';
  private elapsed = 0;

  // Permanent Dual-Axe Viking Skeleton Warrior (auto-scaling HP, Defense, Move Speed with Level!)
  private heroName = 'Nobody';
  private heroActor: SpawnedActor | null = null;
  private heroX = 0;
  private heroZ = 0;
  private heroFacing = Math.PI * 0.75;
  private heroHp = HERO_BASE_STATS.maxHp;
  private heroMaxHp = HERO_BASE_STATS.maxHp;
  private heroLevel = 1;
  private heroXp = 0;
  private nextLevelXp = 70;
  private heroGold = 0;
  private defeatedParties = new Set<string>();

  // DNA Essence Evolution Sockets (Max 6 distinct Essences, each Rank 1..3)
  private essenceSockets: EssenceSocketState[] = [];
  private familyKills: Record<DnaFamily, number> = { melee: 0, ranged: 0, magic: 0 };
  private pendingModalChoices: Array<() => void> = [];

  // Cooldowns (D = Potion, F = Combat Roll)
  private potionCd = 0;
  private rollCd = 0;

  // Strict Input Hierarchy:
  //  - LMB = Movement ONLY (plus single 1-hit chop ONLY on interactive destructible objects)
  //  - RMB / Q = Whirlwind (IMMEDIATELY overrides LMB move when pressed while holding LMB!)
  private lmbDown = false;
  private rmbDown = false;
  private qKeyDown = false;
  private cursorWorldX = 0;
  private cursorWorldZ = 0;
  private cursorValid = false;
  private clickTarget: ClickTarget = null;
  private hoveredEnemyId: number | null = null;
  private hoveredDestructId: number | null = null;
  private hoverRing: THREE.Mesh;

  // Single 1-Hit Interactive Destructible Chop (ONLY for barrels/crates/pots/chests — NEVER enemies!)
  private destructChop: DestructChopState = {
    active: false,
    elapsed: 0,
    impactTime: 0.16,
    totalTime: 0.42,
    impactFired: false,
    facing: 0,
    targetDestructId: -1,
  };
  private hurtGrace = 0;
  private stepSoundTimer = 0;

  // Active Whirlwind & Progressive Evolution Timers
  private isChannelingWhirlwind = false;
  private whirlwindTickTimer = 0;
  private whirlwindTickCount = 0;
  private bladeHailTimer = 0;
  private thunderArcTimer = 0;
  private flamePatchTickTimer = 0;
  private cryoBlastTimer = 0;
  private windSlipTimer = 0;

  // Active 360° Combat Roll State (F)
  private rollState: { active: boolean; elapsed: number; duration: number; dirX: number; dirZ: number; dustTimer: number } = {
    active: false,
    elapsed: 0,
    duration: 0.38,
    dirX: 0,
    dirZ: 1,
    dustTimer: 0,
  };

  // Camera & Screen Punch
  private camX = 0;
  private camZ = 0;
  private camShake = 0;
  private camPunchX = 0;
  private camPunchZ = 0;
  private camZoom = 1.0;
  private frustumSize = 14.4;
  private viewW = 1280;
  private viewH = 800;

  // Multi-Stage World Progression & Minimap-Label Auto-Save Checkpoints
  private worldSeed = 2026;
  private currentStageId = 'field_01';
  private visitedStages = new Set<string>(['field_01']);
  private clearedBossStages = new Set<string>();
  private isLoadingStage = false;
  private portalGraceTimer = 0;
  private portalDwellTimer = 0;
  private hoveredPortalId: string | null = null;
  private lastLockedToastTs = 0;

  // Entities & 2-Tier Fog-of-War Grid (0 = pitch-black unexplored, 1 = dim explored memory, 2 = active LOS)
  private enemies: ActiveEnemy[] = [];
  private projectiles: EnemyProjectile[] = [];
  private heroProjectiles: HeroProjectile[] = [];
  private essences: DroppedEssence[] = [];
  private nextEntityId = 1;
  private fogGrid = new Uint8Array(MAP_ROWS * MAP_COLS);
  private frameCounter = 0;
  private lastRoomName = '저주받은 황야';

  private readonly enemyShotGeo = new THREE.ConeGeometry(0.1, 0.72, 6);
  private readonly boneDaggerGeo = new THREE.ConeGeometry(0.11, 0.78, 5);
  private readonly crystalGeo = new THREE.OctahedronGeometry(0.32, 0);

  // UI Elements
  private uiEl!: HTMLElement;
  private loadingEl!: HTMLElement;
  private titleEl!: HTMLElement;
  private titleResumeBtn!: HTMLButtonElement;
  private titleNewBtn!: HTMLButtonElement;
  private hudEl!: HTMLElement;
  private roomTitleEl!: HTMLElement;
  private autoSaveToastEl!: HTMLElement;
  private autoSaveToastTimer = 0;
  private heroCardBtn!: HTMLButtonElement;
  private heroNameEl!: HTMLElement;
  private heroLevelEl!: HTMLElement;
  private xpFillEl!: HTMLElement;
  private targetPlateEl!: HTMLElement;
  private targetNameEl!: HTMLElement;
  private targetRoleEl!: HTMLElement;
  private targetFillEl!: HTMLElement;
  private targetHpNumEl!: HTMLElement;
  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;
  private hpFillEl!: HTMLElement;
  private hpNumEl!: HTMLElement;
  private hpOrbBtn!: HTMLButtonElement;
  private wwSlotBtn!: HTMLButtonElement;
  private wwMobCountEl!: HTMLElement;
  private wwTouchPointerId: number | null = null;
  private wwTouchDownTs = 0;
  private lastTouchWwTs = 0;
  private potionBtn!: HTMLButtonElement;
  private potionMaskEl!: HTMLElement;
  private potionCdEl!: HTMLElement;
  private rollBtn!: HTMLButtonElement;
  private rollMaskEl!: HTMLElement;
  private rollCdEl!: HTMLElement;
  private essenceRackEl!: HTMLElement;
  private inspectPopupEl!: HTMLElement;
  private activeInspect: InspectKey = null;
  private activeInspectAnchor: HTMLElement | null = null;
  private bannerEl!: HTMLElement;
  private bannerTimer = 0;
  private modalEl!: HTMLElement;
  private muteBtnEl!: HTMLButtonElement;

  constructor(rootEl: HTMLElement) {
    this.rootEl = rootEl;
    this.enemyShotGeo.rotateX(Math.PI / 2);
    this.boneDaggerGeo.rotateX(Math.PI / 2);
    this.crystalGeo.scale(0.85, 1.45, 0.85);

    // 1. WebGL Renderer (Diablo 1/2 Moody ACES Filmic Grading)
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2.0));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.domElement.className = 'arpg-canvas';
    rootEl.appendChild(this.renderer.domElement);

    // 2. Diablo 1 Light Radius & Deep Catacomb Darkness
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x040407);
    this.scene.fog = new THREE.Fog(0x050509, 30.5, 47.0);

    this.camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.5, 130);

    this.hemiLight = new THREE.HemisphereLight(0x3a4a68, 0x09070c, 0.24);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0x7c95c2, 0.36);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(isMobile ? 1024 : 2048, isMobile ? 1024 : 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 90;
    this.sunLight.shadow.camera.left = -22;
    this.sunLight.shadow.camera.right = 22;
    this.sunLight.shadow.camera.top = 22;
    this.sunLight.shadow.camera.bottom = -22;
    this.sunLight.shadow.bias = -0.0004;
    this.scene.add(this.sunLight, this.sunLight.target);

    // Warm Diablo 1 Hero Light Radius
    this.heroLight = new THREE.PointLight(0xffa64d, 10.5, 14.8, 1.48);
    this.heroLight.position.set(0, 3.25, 0);
    this.scene.add(this.heroLight);

    // Hover Ring (for Enemies target plate & Destructible interaction)
    const ringGeo = new THREE.RingGeometry(0.68, 0.86, 28);
    ringGeo.rotateX(-Math.PI / 2);
    this.hoverRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: 0xe6a83a, transparent: true, opacity: 0.88, depthWrite: false, toneMapped: false }),
    );
    this.hoverRing.visible = false;
    this.hoverRing.position.y = 0.05;
    this.scene.add(this.hoverRing);

    // 3. 2D Canvas for Floating Combat Numbers + World-Space Mini Enemy HP Bars
    this.fxCanvas = document.createElement('canvas');
    this.fxCanvas.className = 'arpg-fx-canvas';
    rootEl.appendChild(this.fxCanvas);
    this.fxCtx = this.fxCanvas.getContext('2d')!;
    this.floatingText = new FloatingTextLayer(this.fxCanvas);

    // 4. 100% 3D World, Dual-Trail VFX & Progressive 5-Stage 3D Tornado Cyclone
    this.world = new DungeonWorld(this.scene);
    this.vfx = new ArpgVfx(this.scene);
    this.cyclone = new WhirlwindCyclone3D(this.scene);

    // 5. Focused Single-Skill Gothic UI & Input Bindings
    this.buildUi();
    this.input = new InputManager({
      touchZone: this.renderer.domElement,
      joyBaseEl: this.uiEl.querySelector<HTMLElement>('#arpg-joy-base'),
      joyKnobEl: this.uiEl.querySelector<HTMLElement>('#arpg-joy-knob'),
    });
    this.handleResize();
    window.addEventListener('resize', () => this.handleResize());
    this.bindControls();

    // 6. Fixed-60Hz Loop & Boot
    this.loop = new GameLoop(
      (dt) => this.fixedUpdate(dt),
      (_alpha, renderDt) => this.renderFrame(renderDt),
    );
    this.loop.start();
    void this.boot();
  }

  private async boot(): Promise<void> {
    await this.assets.preloadCore();
    const saved = this.readSavedCheckpoint();
    this.worldSeed = saved?.worldSeed ?? 2026;
    const previewStageId = saved?.stageId ?? 'field_01';
    const map = buildStageMap(previewStageId, this.worldSeed);
    await this.world.loadMap(map);
    this.applyStageLighting(map.lighting);
    this.spawnTitleDiorama(map);
    this.refreshTitleScreenButtons();
    this.loadingEl.hidden = true;
    this.titleEl.hidden = false;
    this.mode = 'title';
  }

  private applyStageLighting(lighting: StageLightingSpec): void {
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.setHex(lighting.bgHex);
    }
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.setHex(lighting.fogHex);
      this.scene.fog.near = lighting.fogNear;
      this.scene.fog.far = lighting.fogFar;
    }
    this.hemiLight.color.setHex(lighting.hemiSky);
    this.hemiLight.groundColor.setHex(lighting.hemiGround);
    this.hemiLight.intensity = lighting.hemiIntensity;
    this.sunLight.color.setHex(lighting.sunColor);
    this.sunLight.intensity = lighting.sunIntensity;
    this.heroLight.color.setHex(lighting.heroLightColor);
  }

  private spawnTitleDiorama(map: CatacombMap): void {
    if (this.heroActor) {
      this.scene.remove(this.heroActor.root);
      this.heroActor = null;
    }
    this.heroActor = this.assets.spawnActor({
      model: 'Skeleton_Warrior',
      paletteId: 'skel_warrior',
      scale: 1.0,
      eyeGlowHex: 0xff6230,
      rightWeapon: HERO_DUAL_AXE_LOADOUT.rightAsset,
      leftWeapon: HERO_DUAL_AXE_LOADOUT.leftAsset,
      castShadow: true,
      uniqueMaterial: true,
    });
    this.heroX = map.spawnPoint.x;
    this.heroZ = map.spawnPoint.z;
    this.heroFacing = Math.PI * 0.25;
    this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
    this.heroActor.root.rotation.y = this.heroFacing;
    this.heroActor.play('idle', { loop: true, fade: 0 });
    this.scene.add(this.heroActor.root);

    this.camX = this.heroX;
    this.camZ = this.heroZ;
    this.camZoom = 0.72;
    this.updateCameraProjection();
  }

  private handleResize(): void {
    this.viewW = Math.max(320, this.rootEl.clientWidth || window.innerWidth);
    this.viewH = Math.max(320, this.rootEl.clientHeight || window.innerHeight);
    this.renderer.setSize(this.viewW, this.viewH, false);

    const aspect = this.viewW / this.viewH;
    this.frustumSize = aspect < 1 ? Math.max(15.2, 13.4 / aspect) : 14.4;
    this.updateCameraProjection();
  }

  private updateCameraProjection(): void {
    const aspect = this.viewW / this.viewH;
    const h = this.frustumSize * this.camZoom;
    const w = h * aspect;
    this.camera.left = -w * 0.5;
    this.camera.right = w * 0.5;
    this.camera.top = h * 0.5;
    this.camera.bottom = -h * 0.5;
    this.camera.updateProjectionMatrix();
  }

  // =========================================================================
  // Focused Pure-Whirlwind Gothic UI (ZERO Items / ZERO LMB Basic Attack Slot!)
  //   [Blood Orb] + [RMB/Q 휠윈드 | D 회복 | F 구르기 | 6 Essence Sockets] + [Whirlwind Evolution Plaque]
  // =========================================================================
  private buildUi(): void {
    const vig = document.createElement('div');
    vig.className = 'arpg-vignette';
    this.rootEl.appendChild(vig);

    this.uiEl = document.createElement('div');
    this.uiEl.className = 'arpg-ui';
    this.uiEl.innerHTML = `
      <div class="arpg-loading" id="arpg-loading">
        <div class="loading-crest"></div>
        <div class="loading-text">ENTERING CATACOMBS...</div>
      </div>

      <section class="arpg-title" id="arpg-title" hidden>
        <div class="title-top">
          <img class="title-crest" src="/assets/arpg/ui/icon-crest.png" alt="" />
          <span class="title-kicker">DUAL-AXE WHIRLWIND EVOLUTION · DARK ARPG</span>
          <h1 class="title-logo">NOBODY</h1>
          <div class="title-divider"></div>
          <div class="title-sub">아이템 없는 순수 진화 — 쌍도끼 회전에서 대재앙 폭풍까지</div>
        </div>
        <div class="title-bottom">
          <div class="title-key-hint soul-panel">
            <span><b>좌클릭</b> 이동 · 오브젝트 파괴</span>
            <span><b>우클릭 / Q</b> 쌍도끼 휠윈드 (이동 중 즉시 발동)</span>
            <span><b>D</b> 영혼 회복</span>
            <span><b>F</b> 360° 구르기</span>
            <span><b>아이콘 클릭</b> 스킬·정수 상세 수치 확인</span>
          </div>
          <button type="button" class="play-cta" id="arpg-start-btn">원정 시작</button>
          <button type="button" class="secondary-cta" id="arpg-new-run-btn" hidden>새 원정 시작 (새 맵 시드)</button>
        </div>
      </section>

      <section class="arpg-hud" id="arpg-hud" hidden>
        <button type="button" class="hud-tl soul-panel" id="arpg-hero-card" aria-label="캐릭터 상태 확인">
          <div class="hero-portrait-frame">
            <img src="/assets/arpg/ui/hero-portrait.png" alt="Nobody" />
          </div>
          <div class="hero-id-col">
            <div class="hero-name-row">
              <span class="hero-name" id="arpg-hero-name">${this.heroName}</span>
              <span class="hero-level" id="arpg-hero-level">Lv. 1</span>
            </div>
            <div class="status-xp" title="경험치"><div class="status-xp-fill" id="arpg-xp-fill"></div></div>
          </div>
        </button>

        <div class="target-plate soul-panel" id="arpg-target-plate" hidden>
          <div class="target-head">
            <span class="target-name" id="arpg-target-name"></span>
            <span class="target-role" id="arpg-target-role"></span>
          </div>
          <div class="target-track">
            <div class="target-fill" id="arpg-target-fill"></div>
            <span class="target-hp-num" id="arpg-target-hp-num"></span>
          </div>
        </div>

        <div class="hud-tr">
          <button type="button" class="minimap-room soul-panel" id="arpg-room-title" title="세계 지도 · 구역 이동">저주받은 황야</button>
          <div class="autosave-toast" id="arpg-autosave-toast">자동 저장됨</div>
          <div class="minimap-compass">
            <canvas class="minimap" id="arpg-minimap" width="104" height="104" aria-label="던전 지도"></canvas>
            <span class="compass-pip cp-t"></span>
            <span class="compass-pip cp-r"></span>
            <span class="compass-pip cp-b"></span>
            <span class="compass-pip cp-l"></span>
          </div>
          <div class="icon-tools">
            <button type="button" class="tool-btn" id="arpg-mute-btn" aria-label="음소거">${MUTE_ICON_ON}</button>
            <button type="button" class="tool-btn" id="arpg-reset-btn" aria-label="재시작">${RESET_ICON}</button>
          </div>
        </div>

        <div class="zone-banner" id="arpg-banner" hidden></div>

        <div class="inspect-popup soul-panel" id="arpg-inspect-popup" hidden></div>

        <div class="joy-base" id="arpg-joy-base"><div class="joy-knob" id="arpg-joy-knob"></div></div>

        <div class="hud-bottom">
          <button type="button" class="hp-orb-wrap" id="arpg-hp-orb" aria-label="생명력 상태 확인">
            <div class="hp-orb-glass">
              <div class="hp-liquid" id="arpg-hp-fill"></div>
              <div class="hp-orb-shine"></div>
            </div>
            <img class="hp-orb-statue" src="/assets/arpg/ui/bone-dragon-orb.png" alt="" />
            <div class="hp-orb-text"><span id="arpg-hp-num">240</span><small>HP</small></div>
          </button>

          <div class="skill-dock soul-panel" id="arpg-skill-dock">
            <button type="button" class="mob-ww-drawer-btn soul-panel" id="arpg-ww-mob-btn" aria-label="적용된 휠윈드 강화 보기">강화 <b id="arpg-ww-mob-count">0/6</b></button>
            <button type="button" class="skill-slot primary-slot" id="arpg-slot-ww" aria-label="쌍도끼 휠윈드">
              <img class="slot-art" src="/assets/arpg/ui/icon-q.png" alt="쌍도끼 휠윈드" />
              <span class="slot-key">RMB</span>
            </button>

            <div class="dock-sep"></div>

            <button type="button" class="skill-slot" id="arpg-slot-d" aria-label="영혼 회복 상세">
              <img class="slot-art" src="/assets/arpg/ui/icon-d.png" alt="영혼 회복" />
              <span class="slot-key">D</span>
              <span class="slot-cd-mask" id="arpg-d-mask"></span>
              <span class="slot-cd-text" id="arpg-d-cd"></span>
            </button>

            <button type="button" class="skill-slot" id="arpg-slot-f" aria-label="360° 구르기 상세">
              <img class="slot-art" src="/assets/arpg/ui/icon-f.png" alt="구르기" />
              <span class="slot-key">F</span>
              <span class="slot-cd-mask" id="arpg-f-mask"></span>
              <span class="slot-cd-text" id="arpg-f-cd"></span>
            </button>

            <div class="dock-sep"></div>

            <div class="essence-rack" id="arpg-essence-rack" aria-label="휠윈드 부가 정수 6칸"></div>
          </div>
        </div>
      </section>

      <div class="arpg-modal" id="arpg-modal" hidden></div>
    `;
    this.rootEl.appendChild(this.uiEl);

    this.loadingEl = this.uiEl.querySelector('#arpg-loading')!;
    this.titleEl = this.uiEl.querySelector('#arpg-title')!;
    this.titleResumeBtn = this.uiEl.querySelector('#arpg-start-btn')!;
    this.titleNewBtn = this.uiEl.querySelector('#arpg-new-run-btn')!;
    this.hudEl = this.uiEl.querySelector('#arpg-hud')!;
    this.roomTitleEl = this.uiEl.querySelector('#arpg-room-title')!;
    this.autoSaveToastEl = this.uiEl.querySelector('#arpg-autosave-toast')!;
    this.heroCardBtn = this.uiEl.querySelector('#arpg-hero-card')!;
    this.heroNameEl = this.uiEl.querySelector('#arpg-hero-name')!;
    this.heroLevelEl = this.uiEl.querySelector('#arpg-hero-level')!;
    this.xpFillEl = this.uiEl.querySelector('#arpg-xp-fill')!;
    this.targetPlateEl = this.uiEl.querySelector('#arpg-target-plate')!;
    this.targetNameEl = this.uiEl.querySelector('#arpg-target-name')!;
    this.targetRoleEl = this.uiEl.querySelector('#arpg-target-role')!;
    this.targetFillEl = this.uiEl.querySelector('#arpg-target-fill')!;
    this.targetHpNumEl = this.uiEl.querySelector('#arpg-target-hp-num')!;
    this.minimapCanvas = this.uiEl.querySelector('#arpg-minimap')!;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.hpFillEl = this.uiEl.querySelector('#arpg-hp-fill')!;
    this.hpNumEl = this.uiEl.querySelector('#arpg-hp-num')!;
    this.hpOrbBtn = this.uiEl.querySelector('#arpg-hp-orb')!;
    this.wwSlotBtn = this.uiEl.querySelector('#arpg-slot-ww')!;
    this.wwMobCountEl = this.uiEl.querySelector('#arpg-ww-mob-count')!;
    const wwMobBtn = this.uiEl.querySelector<HTMLButtonElement>('#arpg-ww-mob-btn')!;
    wwMobBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.audio.ensureUnlocked();
      this.audio.playUiClick();
      this.toggleInspectPopup('ww', this.wwSlotBtn);
    });
    this.potionBtn = this.uiEl.querySelector('#arpg-slot-d')!;
    this.potionMaskEl = this.uiEl.querySelector('#arpg-d-mask')!;
    this.potionCdEl = this.uiEl.querySelector('#arpg-d-cd')!;
    this.rollBtn = this.uiEl.querySelector('#arpg-slot-f')!;
    this.rollMaskEl = this.uiEl.querySelector('#arpg-f-mask')!;
    this.rollCdEl = this.uiEl.querySelector('#arpg-f-cd')!;
    this.essenceRackEl = this.uiEl.querySelector('#arpg-essence-rack')!;
    this.inspectPopupEl = this.uiEl.querySelector('#arpg-inspect-popup')!;
    this.bannerEl = this.uiEl.querySelector('#arpg-banner')!;
    this.modalEl = this.uiEl.querySelector('#arpg-modal')!;
    this.muteBtnEl = this.uiEl.querySelector('#arpg-mute-btn')!;

    this.heroCardBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.audio.playUiClick();
      this.toggleInspectPopup('hp', this.hpOrbBtn);
    });

    this.hpOrbBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.audio.playUiClick();
      this.toggleInspectPopup('hp', this.hpOrbBtn);
    });

    // Desktop click on Whirlwind opens Detail Popup;
    // Mobile touch: Hold = Spin immediately (multi-touch safe with drag joystick!), Quick Tap (<220ms) = Toggle Applied Upgrades Popup!
    this.wwSlotBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.audio.ensureUnlocked();
      if (e.pointerType !== 'mouse') {
        e.preventDefault();
        this.wwTouchPointerId = e.pointerId;
        this.wwTouchDownTs = performance.now();
        this.qKeyDown = true;
        this.destructChop.active = false;
      }
    });
    const endTouchWw = (e: PointerEvent) => {
      if (this.wwTouchPointerId === null || e.pointerId !== this.wwTouchPointerId) return;
      const heldMs = performance.now() - this.wwTouchDownTs;
      this.wwTouchPointerId = null;
      this.qKeyDown = false;
      this.lastTouchWwTs = performance.now();
      if (e.type === 'pointerup' && heldMs < 450) {
        this.audio.playUiClick();
        this.toggleInspectPopup('ww', this.wwSlotBtn);
      }
    };
    window.addEventListener('pointerup', endTouchWw);
    window.addEventListener('pointercancel', endTouchWw);

    this.wwSlotBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (performance.now() - this.lastTouchWwTs < 500) return;
      this.audio.playUiClick();
      this.toggleInspectPopup('ww', this.wwSlotBtn);
    });

    this.potionBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.audio.ensureUnlocked();
      if (e.pointerType !== 'mouse') {
        e.preventDefault();
        this.castPotion();
      }
    });
    this.potionBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if ((e as PointerEvent).pointerType && (e as PointerEvent).pointerType !== 'mouse') return;
      this.audio.playUiClick();
      this.toggleInspectPopup('d', this.potionBtn);
    });

    this.rollBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.audio.ensureUnlocked();
      if (e.pointerType !== 'mouse') {
        e.preventDefault();
        this.castRoll();
      }
    });
    this.rollBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if ((e as PointerEvent).pointerType && (e as PointerEvent).pointerType !== 'mouse') return;
      this.audio.playUiClick();
      this.toggleInspectPopup('f', this.rollBtn);
    });

    this.inspectPopupEl.addEventListener('mousedown', (e) => e.stopPropagation());
    this.inspectPopupEl.addEventListener('click', (e) => e.stopPropagation());

    this.titleResumeBtn.addEventListener('click', () => {
      this.audio.ensureUnlocked();
      this.audio.playUiClick();
      const saved = this.readSavedCheckpoint();
      if (saved) {
        void this.respawnFromCheckpoint();
      } else {
        void this.startNewRun(true);
      }
    });

    this.titleNewBtn.addEventListener('click', () => {
      this.audio.ensureUnlocked();
      this.audio.playUiClick();
      this.clearSavedCheckpoint();
      void this.startNewRun(true);
    });

    this.roomTitleEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.mode !== 'play') return;
      this.audio.ensureUnlocked();
      this.audio.playUiClick();
      this.openWorldMapModal();
    });

    this.muteBtnEl.addEventListener('click', () => {
      const m = this.audio.toggleMute();
      this.muteBtnEl.innerHTML = m ? MUTE_ICON_OFF : MUTE_ICON_ON;
    });

    this.uiEl.querySelector('#arpg-reset-btn')!.addEventListener('click', () => {
      this.audio.playUiClick();
      this.openResetChoiceModal();
    });
  }

  private bindControls(): void {
    const canvas = this.renderer.domElement;
    // Block browser right-click context menu EVERYWHERE in the game viewport (canvas + HUD + modals!)
    const blockContext = (e: Event) => e.preventDefault();
    document.addEventListener('contextmenu', blockContext, { capture: true });
    window.addEventListener('contextmenu', blockContext);

    // Dismiss any open skill popup when starting a touch drag on the field
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' && this.mode === 'play') {
        this.closeInspectPopup();
        this.audio.ensureUnlocked();
      }
    });

    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      this.updateCursorRaycast(e.clientX, e.clientY);
      if (this.mode === 'play') {
        // Sync chorded mouse buttons bitmask (PointerEvents doesn't emit pointerdown/up on chorded 2nd button!)
        const rightNow = (e.buttons & 2) !== 0;
        const leftNow = (e.buttons & 1) !== 0;
        if (rightNow && !this.rmbDown) {
          this.rmbDown = true;
          this.destructChop.active = false;
        } else if (!rightNow && this.rmbDown) {
          this.rmbDown = false;
          if (leftNow && this.cursorValid) {
            this.clickTarget = { kind: 'point', x: this.cursorWorldX, z: this.cursorWorldZ };
          }
        }
        this.lmbDown = leftNow;
      }
    });

    // Use native mousedown/mouseup for PC mouse so chorded inputs (Hold LMB -> Press RMB!) ALWAYS fire immediately!
    canvas.addEventListener('mousedown', (e) => {
      if (this.mode !== 'play') return;
      this.closeInspectPopup();
      this.audio.ensureUnlocked();
      this.updateCursorRaycast(e.clientX, e.clientY);

      if (e.button === 0) {
        this.lmbDown = true;
        // Strict Input Hierarchy: if RMB/Q Whirlwind is ALREADY active, LMB does not interrupt Whirlwind!
        if (!this.rmbDown && !this.qKeyDown) {
          this.handleLeftClickAction();
        }
      } else if (e.button === 2) {
        // Strict Input Hierarchy: Pressing RMB while ALREADY holding LMB IMMEDIATELY triggers Whirlwind!
        this.rmbDown = true;
        this.destructChop.active = false;
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.lmbDown = false;
      if (e.button === 2) {
        this.rmbDown = false;
        // If LMB is still held when releasing RMB, smoothly resume walking toward cursor!
        if (this.lmbDown && this.cursorValid) {
          this.clickTarget = { kind: 'point', x: this.cursorWorldX, z: this.cursorWorldZ };
        }
      }
    });

    window.addEventListener('blur', () => {
      this.lmbDown = false;
      this.rmbDown = false;
      this.qKeyDown = false;
    });

    window.addEventListener('keydown', (e) => {
      if (this.mode === 'modal') {
        if (e.code === 'Digit1' && this.pendingModalChoices[0]) this.pendingModalChoices[0]();
        else if (e.code === 'Digit2' && this.pendingModalChoices[1]) this.pendingModalChoices[1]();
        else if (e.code === 'Digit3' && this.pendingModalChoices[2]) this.pendingModalChoices[2]();
        else if (e.code === 'Escape' && this.pendingModalChoices.length === 0) {
          this.modalEl.hidden = true;
          this.mode = 'play';
        }
        return;
      }
      if (this.mode !== 'play') return;
      this.audio.ensureUnlocked();

      if (e.code === 'Escape') {
        this.closeInspectPopup();
        return;
      }
      if (e.code === 'KeyQ') {
        this.closeInspectPopup();
        this.qKeyDown = true;
        this.destructChop.active = false;
      } else if (e.code === 'KeyD' && !e.repeat) {
        this.castPotion();
      } else if (e.code === 'KeyF' && !e.repeat) {
        this.castRoll();
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'KeyQ') {
        this.qKeyDown = false;
        if (this.lmbDown && this.cursorValid) {
          this.clickTarget = { kind: 'point', x: this.cursorWorldX, z: this.cursorWorldZ };
        }
      }
    });
  }

  private updateCursorRaycast(clientX: number, clientY: number): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const floorHits = this.raycaster.intersectObject(this.world.floorClickPlane);
    if (floorHits.length > 0) {
      this.cursorWorldX = floorHits[0].point.x;
      this.cursorWorldZ = floorHits[0].point.z;
      this.cursorValid = true;
    }

    this.hoveredEnemyId = null;
    this.hoveredDestructId = null;
    this.hoveredPortalId = null;
    if (!this.cursorValid) return;

    // Hovering portals (clickable to enter next/prev floor!)
    if (this.world.map?.portals) {
      let bestP = 2.4;
      for (const p of this.world.map.portals) {
        const d = Math.hypot(p.x - this.cursorWorldX, p.z - this.cursorWorldZ);
        if (d < p.radius + 0.5 && d < bestP) {
          bestP = d;
          this.hoveredPortalId = p.id;
        }
      }
    }

    // Hovering destructible objects (clickable for single 1-hit chop!)
    let bestD = 1.25;
    for (const d of this.world.destructibles) {
      if (!d.alive) continue;
      this.tmpVecA.set(d.x, 0.55, d.z);
      const rayDist = Math.sqrt(this.raycaster.ray.distanceSqToPoint(this.tmpVecA));
      const floorDist = Math.hypot(d.x - this.cursorWorldX, d.z - this.cursorWorldZ);
      const dist = Math.min(rayDist, floorDist);
      if (dist < d.radius + 0.65 && dist < bestD) {
        bestD = dist;
        this.hoveredDestructId = d.id;
      }
    }

    // Hovering enemies only updates the top target HP plate (LMB never basic-attacks enemies!)
    let bestE = 1.35;
    for (const e of this.enemies) {
      if (e.dead) continue;
      this.tmpVecA.set(e.x, 0.95 * e.archetype.scale, e.z);
      const rayDist = Math.sqrt(this.raycaster.ray.distanceSqToPoint(this.tmpVecA));
      const floorDist = Math.hypot(e.x - this.cursorWorldX, e.z - this.cursorWorldZ);
      const d = Math.min(rayDist, floorDist);
      if (d < e.archetype.radius + 0.72 && d < bestE) {
        bestE = d;
        this.hoveredEnemyId = e.id;
      }
    }
  }

  private handleLeftClickAction(): void {
    if (!this.cursorValid) return;

    // 1. Clicking an interactive destructible object -> walk up & 1-hit chop!
    if (this.hoveredDestructId !== null) {
      this.clickTarget = { kind: 'destruct', id: this.hoveredDestructId };
      return;
    }

    // 1b. Clicking a portal -> walk to the portal and enter!
    if (this.hoveredPortalId !== null) {
      this.clickTarget = { kind: 'portal', id: this.hoveredPortalId };
      return;
    }

    // 2. Clicking a dropped DNA Essence Crystal -> walk over & absorb!
    for (const es of this.essences) {
      if (Math.hypot(es.x - this.cursorWorldX, es.z - this.cursorWorldZ) < 1.35) {
        if (Math.hypot(es.x - this.heroX, es.z - this.heroZ) < 3.2) {
          this.collectEssence(es);
          return;
        }
        this.clickTarget = { kind: 'essence', id: es.id };
        return;
      }
    }

    // 3. Otherwise LMB is PURE MOVEMENT (never basic-attacks enemies!)
    this.clickTarget = { kind: 'point', x: this.cursorWorldX, z: this.cursorWorldZ };
    this.vfx.spawnSprite({
      tile: VFX_TILE.CIRCLE_02,
      x: this.cursorWorldX,
      y: 0.08,
      z: this.cursorWorldZ,
      color: 0xd9b366,
      startScale: 0.35,
      endScale: 1.05,
      life: 0.25,
      flat: true,
    });
  }

  // =========================================================================
  // Multi-Stage Run Management, Auto-Save Checkpoints & Diablo 2 World Map
  // =========================================================================
  private generateFreshWorldSeed(): number {
    return ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0) || 2026;
  }

  private readSavedCheckpoint(): CheckpointSave | null {
    try {
      const raw = window.localStorage.getItem(CHECKPOINT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<CheckpointSave>;
      if (
        parsed?.version !== 1 ||
        typeof parsed.stageId !== 'string' ||
        typeof parsed.x !== 'number' ||
        typeof parsed.z !== 'number' ||
        !STAGE_CATALOG.some((s) => s.id === parsed.stageId)
      ) {
        return null;
      }
      return {
        version: 1,
        worldSeed: typeof parsed.worldSeed === 'number' ? parsed.worldSeed >>> 0 : 2026,
        stageId: parsed.stageId,
        areaLabel: typeof parsed.areaLabel === 'string' ? parsed.areaLabel : getStageDef(parsed.stageId).name,
        x: parsed.x,
        z: parsed.z,
        heroLevel: Math.max(1, Number(parsed.heroLevel) || 1),
        heroXp: Math.max(0, Number(parsed.heroXp) || 0),
        nextLevelXp: Math.max(40, Number(parsed.nextLevelXp) || 70),
        heroGold: Math.max(0, Number(parsed.heroGold) || 0),
        essenceSockets: Array.isArray(parsed.essenceSockets) ? parsed.essenceSockets : [],
        familyKills: parsed.familyKills ?? { melee: 0, ranged: 0, magic: 0 },
        visitedStageIds: Array.isArray(parsed.visitedStageIds) ? parsed.visitedStageIds : [parsed.stageId],
        clearedBossStageIds: Array.isArray(parsed.clearedBossStageIds) ? parsed.clearedBossStageIds : [],
        savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      };
    } catch {
      return null;
    }
  }

  private writeCheckpoint(areaLabel: string, showToast = false): void {
    if (!this.world.map) return;
    const safePos = resolveMapCollision(this.heroX, this.heroZ, HERO_BASE_STATS.radius, this.world.map);
    const payload: CheckpointSave = {
      version: 1,
      worldSeed: this.worldSeed,
      stageId: this.currentStageId,
      areaLabel,
      x: Number(safePos.x.toFixed(2)),
      z: Number(safePos.z.toFixed(2)),
      heroLevel: this.heroLevel,
      heroXp: this.heroXp,
      nextLevelXp: this.nextLevelXp,
      heroGold: this.heroGold,
      essenceSockets: this.essenceSockets.map((s) => ({ ...s })),
      familyKills: { ...this.familyKills },
      visitedStageIds: Array.from(this.visitedStages),
      clearedBossStageIds: Array.from(this.clearedBossStages),
      savedAt: Date.now(),
    };
    try {
      window.localStorage.setItem(CHECKPOINT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
    this.refreshTitleScreenButtons();
    if (showToast && this.autoSaveToastEl) {
      this.autoSaveToastEl.classList.add('is-visible');
      this.autoSaveToastTimer = 1.65;
    }
  }

  private clearSavedCheckpoint(): void {
    try {
      window.localStorage.removeItem(CHECKPOINT_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    this.refreshTitleScreenButtons();
  }

  private refreshTitleScreenButtons(): void {
    if (!this.titleResumeBtn || !this.titleNewBtn) return;
    const saved = this.readSavedCheckpoint();
    if (saved) {
      this.titleResumeBtn.textContent = `이어하기 · ${saved.areaLabel}`;
      this.titleNewBtn.hidden = false;
    } else {
      this.titleResumeBtn.textContent = '원정 시작';
      this.titleNewBtn.hidden = true;
    }
  }

  private async startNewRun(freshSeed = false): Promise<void> {
    if (freshSeed) {
      this.worldSeed = this.generateFreshWorldSeed();
    }
    this.visitedStages = new Set(['field_01']);
    this.clearedBossStages = new Set();
    await this.loadStage('field_01', { arrival: 'start', keepHeroStats: false });
  }

  private async respawnFromCheckpoint(): Promise<void> {
    const saved = this.readSavedCheckpoint();
    if (!saved) {
      await this.startNewRun(true);
      return;
    }
    this.worldSeed = saved.worldSeed;
    this.heroLevel = saved.heroLevel;
    this.heroXp = saved.heroXp;
    this.nextLevelXp = saved.nextLevelXp;
    this.heroGold = saved.heroGold;
    this.essenceSockets = saved.essenceSockets.map((s) => ({ ...s }));
    this.familyKills = { ...saved.familyKills };
    this.visitedStages = new Set(saved.visitedStageIds);
    this.clearedBossStages = new Set(saved.clearedBossStageIds);
    this.heroMaxHp = this.getAutoMaxHp();
    this.heroHp = this.heroMaxHp;

    await this.loadStage(saved.stageId, {
      arrival: 'checkpoint',
      checkpointPos: { x: saved.x, z: saved.z },
      keepHeroStats: true,
    });
  }

  private async transitionToStage(
    stageId: string,
    arrival: 'start' | 'return',
  ): Promise<void> {
    if (this.isLoadingStage) return;
    await this.loadStage(stageId, { arrival, keepHeroStats: true });
  }

  private async loadStage(
    stageId: string,
    options: {
      arrival: 'start' | 'return' | 'checkpoint';
      checkpointPos?: { x: number; z: number };
      keepHeroStats: boolean;
    },
  ): Promise<void> {
    if (this.isLoadingStage) return;
    this.isLoadingStage = true;
    try {
      this.clearEntities(options.keepHeroStats && this.heroActor !== null);
      this.titleEl.hidden = true;
      this.modalEl.hidden = true;
      this.hudEl.hidden = false;
      this.audio.startAmbience();

      const stage = getStageDef(stageId);
      const map = buildStageMap(stage.id, this.worldSeed);
      await this.world.loadMap(map);
      this.applyStageLighting(map.lighting);

      this.currentStageId = stage.id;
      this.visitedStages.add(stage.id);
      this.fogGrid = new Uint8Array(map.rows * map.cols);
      this.defeatedParties.clear();

      if (!this.heroActor) {
        this.heroActor = this.assets.spawnActor({
          model: 'Skeleton_Warrior',
          paletteId: 'skel_warrior',
          scale: 1.0,
          eyeGlowHex: 0xff6230,
          rightWeapon: HERO_DUAL_AXE_LOADOUT.rightAsset,
          leftWeapon: HERO_DUAL_AXE_LOADOUT.leftAsset,
          castShadow: true,
          uniqueMaterial: true,
        });
        this.scene.add(this.heroActor.root);
      }

      if (!options.keepHeroStats) {
        this.heroLevel = 1;
        this.heroMaxHp = HERO_BASE_STATS.maxHp;
        this.heroHp = this.heroMaxHp;
        this.heroXp = 0;
        this.nextLevelXp = 70;
        this.heroGold = 0;
        this.essenceSockets = [];
        this.familyKills = { melee: 0, ranged: 0, magic: 0 };
        this.elapsed = 0;
      } else {
        this.heroMaxHp = this.getAutoMaxHp();
        this.heroHp = Math.min(this.heroMaxHp, Math.max(this.heroHp, Math.round(this.heroMaxHp * 0.5)));
      }

      const rawStart =
        options.arrival === 'checkpoint' && options.checkpointPos
          ? options.checkpointPos
          : options.arrival === 'return'
            ? map.returnPoint
            : map.spawnPoint;
      const safeHero = resolveMapCollision(rawStart.x, rawStart.z, HERO_BASE_STATS.radius, map);
      this.heroX = safeHero.x;
      this.heroZ = safeHero.z;
      this.heroFacing = options.arrival === 'return' ? -Math.PI * 0.25 : Math.PI * 0.75;
      this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
      this.heroActor.root.rotation.y = this.heroFacing;
      this.heroActor.setRollPose(null);
      this.heroActor.play('idle', { loop: true, fade: 0, force: true });
      this.heroActor.update(0.016);

      this.pendingModalChoices = [];
      this.potionCd = 0;
      this.rollCd = 0;
      this.destructChop.active = false;
      this.rollState.active = false;
      this.isChannelingWhirlwind = false;
      this.rmbDown = false;
      this.qKeyDown = false;
      this.lmbDown = false;
      this.whirlwindTickCount = 0;
      this.clickTarget = null;
      this.hoveredEnemyId = null;
      this.hoveredDestructId = null;
      this.hoveredPortalId = null;
      this.hurtGrace = 1.25;
      this.portalGraceTimer = 1.65;
      this.portalDwellTimer = 0;

      // Unlock next portal immediately if this stage's boss was already cleared
      if (stage.bossGated && this.clearedBossStages.has(stage.id)) {
        this.world.setPortalUnlocked('portal_next');
      }

      // Spawn stage-scaled enemies
      for (const party of map.parties) {
        for (const m of party.members) {
          const baseArch = ENEMY_ARCHETYPES[m.archetypeId];
          if (!baseArch) continue;
          const arch: EnemyArchetype = {
            ...baseArch,
            maxHp: Math.round(baseArch.maxHp * stage.enemyHpScale),
            damage: Math.max(4, Math.round(baseArch.damage * stage.enemyDmgScale)),
            xpValue: Math.round(baseArch.xpValue * stage.xpScale),
          };
          let pos = resolveMapCollision(party.homeX + m.offsetX, party.homeZ + m.offsetZ, arch.radius, map);
          // Safety cushion on checkpoint respawn so hero never spawns on top of enemies
          if (options.arrival === 'checkpoint') {
            const dx = pos.x - this.heroX;
            const dz = pos.z - this.heroZ;
            const d = Math.hypot(dx, dz);
            if (d < 7.0) {
              const ang = d > 0.01 ? Math.atan2(dz, dx) : Math.random() * Math.PI * 2;
              pos = resolveMapCollision(
                this.heroX + Math.cos(ang) * 7.8,
                this.heroZ + Math.sin(ang) * 7.8,
                arch.radius,
                map,
              );
            }
          }
          const actor = this.assets.spawnActor({
            model: arch.model,
            paletteId: arch.paletteId,
            scale: arch.scale,
            hideParts: arch.hideParts,
            rightWeapon: arch.rightWeapon,
            leftWeapon: arch.leftWeapon,
            castShadow: true,
          });
          actor.root.position.set(pos.x, 0, pos.z);
          actor.root.rotation.y = m.facing;
          actor.play('idle', { loop: true, fade: 0 });
          this.scene.add(actor.root);

          this.enemies.push({
            id: this.nextEntityId++,
            partyId: party.id,
            partyName: party.name,
            homeX: party.homeX,
            homeZ: party.homeZ,
            aggroRadius: party.aggroRadius,
            leashRadius: party.leashRadius,
            aggroed: false,
            archetype: arch,
            actor,
            x: pos.x,
            z: pos.z,
            vx: 0,
            vz: 0,
            facing: m.facing,
            hp: arch.maxHp,
            maxHp: arch.maxHp,
            attackTimer: 0.6 + Math.random() * 0.7,
            staggerTimer: 0,
            stunTimer: 0,
            slowTimer: 0,
            hitstopTimer: 0,
            pendingCast: null,
            dead: false,
            deathTimer: 0,
          });
        }
      }

      this.camX = this.heroX;
      this.camZ = this.heroZ;
      this.camZoom = 1.0;
      this.updateCameraProjection();

      this.updateFogOfWar(map);
      this.drawMinimap(map);
      this.closeInspectPopup();
      this.renderEssenceRack();
      this.refreshTierBadge();

      const initCell = worldToCell(this.heroX, this.heroZ, map.cols, map.rows);
      const initLabel = map.areaNames[initCell.row]?.[initCell.col] ?? map.stageName;
      this.lastRoomName = initLabel;
      this.roomTitleEl.textContent = initLabel;
      if (options.arrival !== 'checkpoint') {
        this.writeCheckpoint(initLabel, true);
      }

      const isTouchView = window.matchMedia('(pointer: coarse), (max-width: 860px)').matches;
      const subText =
        stage.id === 'field_01'
          ? isTouchView
            ? '화면 드래그로 이동 · 좌하단 버튼으로 휠윈드!'
            : stage.subtitle
          : stage.subtitle;
      this.showBanner(stage.name, subText);
      this.mode = 'play';
    } finally {
      this.isLoadingStage = false;
    }
  }

  private clearEntities(keepHero = false): void {
    if (!keepHero && this.heroActor) {
      this.scene.remove(this.heroActor.root);
      this.heroActor = null;
    }
    for (const e of this.enemies) this.scene.remove(e.actor.root);
    this.enemies = [];
    for (const p of this.projectiles) {
      this.scene.remove(p.mesh);
      (p.mesh.material as THREE.Material).dispose();
    }
    this.projectiles = [];
    for (const hp of this.heroProjectiles) {
      this.scene.remove(hp.mesh);
      (hp.mesh.material as THREE.Material).dispose();
    }
    this.heroProjectiles = [];
    for (const es of this.essences) {
      es.beam.dispose();
      this.scene.remove(es.crystalMesh);
      (es.crystalMesh.material as THREE.Material).dispose();
    }
    this.essences = [];
    this.targetPlateEl.hidden = true;
    this.vfx.clearBladeTrail();
    this.floatingText.reset();
  }

  // =========================================================================
  // Progressive Whirlwind Stats, DNA Essence Synergies & Visual Mutation Calculator
  // =========================================================================
  private getEssenceRank(id: EssenceId): number {
    return this.essenceSockets.find((s) => s.id === id)?.rank ?? 0;
  }

  private getEvolutionPower(): number {
    let total = 0;
    for (const s of this.essenceSockets) total += s.rank;
    return total;
  }

  private hasDuo(duoId: string): boolean {
    const def = DUO_RESONANCES.find((d) => d.id === duoId);
    if (!def) return false;
    return this.getEssenceRank(def.pair[0]) > 0 && this.getEssenceRank(def.pair[1]) > 0;
  }

  private getActiveDuos(): DuoResonanceDef[] {
    return DUO_RESONANCES.filter(
      (d) => this.getEssenceRank(d.pair[0]) > 0 && this.getEssenceRank(d.pair[1]) > 0,
    );
  }

  // Balanced Auto-Scaling Stats by Level (HP, Armor Defense, Move Speed, Base Attack Power)
  private getAutoMaxHp(): number {
    return HERO_BASE_STATS.maxHp + (this.heroLevel - 1) * 28;
  }

  private getAutoDefense(): number {
    return Math.min(0.32, (this.heroLevel - 1) * 0.035);
  }

  private getAutoMoveSpeed(): number {
    return Math.min(6.1, HERO_BASE_STATS.moveSpeed + (this.heroLevel - 1) * 0.16);
  }

  private getBaseDamage(): number {
    return HERO_DUAL_AXE_LOADOUT.baseDamage * (1 + (this.heroLevel - 1) * 0.1);
  }

  private getWhirlwindStats(): WhirlwindComputedStats {
    const evolutionPower = this.getEvolutionPower();
    const rCrush = this.getEssenceRank('crush_shockwave');
    const rIron = this.getEssenceRank('iron_bulwark');
    const rBlood = this.getEssenceRank('blood_funnel');
    const rShatter = this.getEssenceRank('shatter_vortex');
    const rColossal = this.getEssenceRank('colossal_tempest');
    const rGale = this.getEssenceRank('gale_overdrive');
    const rWind = this.getEssenceRank('windstrider');
    const rBlade = this.getEssenceRank('blade_hail');
    const rThunder = this.getEssenceRank('thunder_arc');
    const rInferno = this.getEssenceRank('inferno_wake');
    const rRime = this.getEssenceRank('rime_gale');
    const rVoid = this.getEssenceRank('void_pull');

    const activeDuos = this.getActiveDuos();
    const duoIds = new Set(activeDuos.map((d) => d.id));

    // Compact base radius at Stage 0 -> expands gradually with Colossal Tempest & Evolution!
    const radiusMult = 1.0 + [0, 0.22, 0.44, 0.7][rColossal];
    const spinRateMult = 1.0 + [0, 0.28, 0.5, 0.75][rGale];
    const moveSpeedMult = 0.92 * (1.0 + [0, 0.25, 0.42, 0.6][rWind]);

    let dmgMult = 1.0 + [0, 0.22, 0.4, 0.62][rCrush] + [0, 0.14, 0.26, 0.38][rShatter];
    if (rVoid >= 3) dmgMult += 0.18;
    if (duoIds.has('duo_iron_shatter')) dmgMult += 0.2;

    const tickInterval = Math.max(0.072, 0.14 / spinRateMult);
    const critBonus = [0, 0.06, 0.12, 0.18][rGale];
    const critDmgMult = duoIds.has('duo_crimson_hurricane') ? 2.05 : 1.75;

    const damageReduction = [0, 0.2, 0.32, 0.44][rIron];
    const shieldPierce = rShatter > 0 ? 1.0 : 0;
    const executeThreshold = [0, 0.15, 0.2, 0.25][rShatter];
    const projDodge = [0, 0.2, 0.32, 0.45][rWind];
    const leechPerHit = [0, 2.0, 3.5, 5.0][rBlood] * (duoIds.has('duo_crimson_hurricane') ? 1.4 : 1.0);
    const thornsDmg = [0, 18, 30, 45][rIron] * (duoIds.has('duo_iron_shatter') ? 2.0 : 1.0);

    return {
      evolutionPower,
      radius: HERO_DUAL_AXE_LOADOUT.baseRange * radiusMult,
      radiusMult,
      spinRateMult,
      moveSpeedMult,
      dmgMult,
      tickInterval,
      critBonus,
      critDmgMult,
      damageReduction,
      shieldPierce,
      executeThreshold,
      projDodge,
      leechPerHit,
      thornsDmg,
      activeDuos,
      visuals: {
        evolutionPower,
        radiusMult,
        spinRateMult,
        lightning: rThunder > 0,
        flameTrail: rInferno > 0,
        frost: rRime > 0,
        gravity: rVoid > 0,
        boneDaggers: rBlade > 0,
        ironBulwark: rIron > 0,
        bloodLeech: rBlood > 0,
        windstrider: rWind > 0,
        shatterSteel: rShatter > 0,
        baseWeaponHex: 0xdbe2ec,
      },
    };
  }

  private getTrailColor(stats: WhirlwindComputedStats): number {
    const v = stats.visuals;
    if (v.flameTrail) return 0xff6e30;
    if (v.lightning) return 0x6ceeff;
    if (v.frost) return 0x7ad8ff;
    if (v.gravity) return 0xb478ff;
    if (v.bloodLeech) return 0xe03244;
    if (v.windstrider) return 0x72ebb0;
    return 0xdce4ee; // Stage 0: Crisp cold steel dual-axe trail!
  }

  // =========================================================================
  // 3-Card DNA Essence Imprint Modal & Progressive Stage Plaque
  // =========================================================================
  private openEssenceDraftModal(family: DnaFamily): void {
    const familyEssences = Object.values(ESSENCE_POOL).filter((e) => e.family === family);
    const socketsFull = this.essenceSockets.length >= 6;

    let candidates = familyEssences.filter((e) => {
      const rank = this.getEssenceRank(e.id);
      if (rank >= e.maxRank) return false;
      if (socketsFull && rank === 0) return false;
      return true;
    });
    if (candidates.length === 0) {
      candidates = Object.values(ESSENCE_POOL).filter((e) => {
        const rank = this.getEssenceRank(e.id);
        return rank > 0 && rank < e.maxRank;
      });
    }
    if (candidates.length === 0) {
      this.heroGold += 50;
      this.heroHp = Math.min(this.heroMaxHp, this.heroHp + 45);
      this.spawnLabel('정수 포화! +50G · +45 HP', this.heroX, 2.35, this.heroZ, '#f2c744', 1.15);
      return;
    }

    const shuffled = [...candidates].sort(() => Math.random() - 0.5).slice(0, 3);
    const meta = DNA_FAMILY_META[family];

    this.mode = 'modal';
    this.closeInspectPopup();
    this.audio.updateWhirlwindAudio(false, 1, 0);
    this.lmbDown = false;
    this.rmbDown = false;
    this.qKeyDown = false;
    this.destructChop.active = false;
    this.clickTarget = null;

    const cardsHtml = shuffled
      .map((def, idx) => {
        const curRank = this.getEssenceRank(def.id);
        const nextRank = curRank + 1;
        const stars = '★'.repeat(nextRank);
        const rankBadge = curRank > 0 ? `강화 ${'★'.repeat(curRank)}→${stars}` : `신규 효과 · ${def.shortTag}`;
        return `
          <button type="button" class="draft-card" data-draft-idx="${idx}" style="--card-col:${def.accentHex}">
            <img src="${def.iconUrl}" alt="${def.name}" />
            <span class="draft-tag">[${idx + 1}] ${rankBadge}</span>
            <strong>${def.name}</strong>
            <span class="draft-desc">${def.rankDesc[nextRank - 1]}</span>
          </button>
        `;
      })
      .join('');

    this.modalEl.hidden = false;
    this.modalEl.innerHTML = `
      <div class="modal-card soul-panel">
        <div class="modal-kicker" style="color:${meta.colorHex}">${meta.label} 흡수</div>
        <h2>휠윈드 DNA 진화 각인</h2>
        <p>정수를 각인할수록 쌍도끼 휠윈드에 새로운 시각 효과와 전투 특성이 추가됩니다.</p>
        <div class="draft-grid">${cardsHtml}</div>
      </div>
    `;

    this.pendingModalChoices = shuffled.map((def) => () => this.applyEssenceChoice(def.id));
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-draft-idx]').forEach((btn) => {
      const idx = Number(btn.dataset.draftIdx);
      btn.addEventListener('click', () => {
        if (this.pendingModalChoices[idx]) this.pendingModalChoices[idx]();
      });
    });
  }

  private applyEssenceChoice(id: EssenceId): void {
    const def = ESSENCE_POOL[id];
    const existing = this.essenceSockets.find((s) => s.id === id);
    if (existing) {
      existing.rank = Math.min(def.maxRank, existing.rank + 1);
    } else if (this.essenceSockets.length < 6) {
      this.essenceSockets.push({ id, rank: 1 });
    }

    this.pendingModalChoices = [];
    this.modalEl.hidden = true;
    this.mode = 'play';

    this.renderEssenceRack();
    this.refreshTierBadge();

    this.audio.playEssenceChime(true);
    const accentNum = parseInt(def.accentHex.replace('#', ''), 16);
    this.vfx.emitNova(this.heroX, this.heroZ, 2.8, accentNum, 0xffffff);
    this.spawnLabel(`${def.name} 강화!`, this.heroX, 2.55, this.heroZ, def.accentHex, 1.24);
  }

  private renderEssenceRack(): void {
    let html = '';
    for (let i = 0; i < 6; i++) {
      const sock = this.essenceSockets[i];
      const selected = this.activeInspect === `ess:${i}`;
      if (sock) {
        const def = ESSENCE_POOL[sock.id];
        html += `
          <button type="button" class="essence-socket filled ${selected ? 'selected' : ''}" data-ess-idx="${i}" style="--ess-col:${def.accentHex}" aria-label="${def.name} 상세">
            <img src="${def.iconUrl}" alt="${def.name}" />
            <span class="essence-rank-badge">★${sock.rank}</span>
          </button>
        `;
      } else {
        html += `<button type="button" class="essence-socket empty ${selected ? 'selected' : ''}" data-ess-idx="${i}" aria-label="빈 정수 소켓 ${i + 1}"></button>`;
      }
    }
    this.essenceRackEl.innerHTML = html;

    this.essenceRackEl.querySelectorAll<HTMLButtonElement>('[data-ess-idx]').forEach((btn) => {
      const idx = Number(btn.dataset.essIdx);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.audio.playUiClick();
        this.toggleInspectPopup(`ess:${idx}`, btn);
      });
    });

    if (this.wwMobCountEl) {
      this.wwMobCountEl.textContent = `${this.essenceSockets.length}/6`;
    }
  }

  private toggleInspectPopup(key: Exclude<InspectKey, null>, anchorEl: HTMLElement): void {
    if (this.activeInspect === key && !this.inspectPopupEl.hidden) {
      this.closeInspectPopup();
      return;
    }
    this.activeInspect = key;
    this.activeInspectAnchor = anchorEl;
    this.renderInspectPopup();
  }

  private closeInspectPopup(): void {
    this.activeInspect = null;
    this.activeInspectAnchor = null;
    this.inspectPopupEl.hidden = true;
    this.syncSelectedSlotStyles();
  }

  private syncSelectedSlotStyles(): void {
    this.wwSlotBtn.classList.toggle('selected', this.activeInspect === 'ww');
    this.potionBtn.classList.toggle('selected', this.activeInspect === 'd');
    this.rollBtn.classList.toggle('selected', this.activeInspect === 'f');
    this.essenceRackEl.querySelectorAll<HTMLElement>('[data-ess-idx]').forEach((el) => {
      el.classList.toggle('selected', this.activeInspect === `ess:${el.dataset.essIdx}`);
    });
  }

  private renderInspectPopup(): void {
    if (!this.activeInspect) {
      this.inspectPopupEl.hidden = true;
      this.syncSelectedSlotStyles();
      return;
    }

    const stats = this.getWhirlwindStats();
    const st = getWhirlwindStage(stats.evolutionPower);
    let accent = '#c6a568';
    let bodyHtml = '';

    if (this.activeInspect === 'ww') {
      accent = st.accentHex;
      const tickDmg = Math.max(5, Math.round(this.getBaseDamage() * 0.38 * stats.dmgMult));
      const critChancePct = Math.round((HERO_DUAL_AXE_LOADOUT.baseCrit + stats.critBonus) * 100);
      const hitsPerSec = 1 / stats.tickInterval;
      const avgMult = 1 + (critChancePct / 100) * (stats.critDmgMult - 1);
      const estDps = Math.round(tickDmg * hitsPerSec * avgMult);
      const rpmPct = Math.round(stats.spinRateMult * 100);
      const movePct = Math.round(stats.moveSpeedMult * 100);
      const drPct = Math.round(stats.damageReduction * 100);

      const essRows =
        this.essenceSockets.length === 0
          ? `<div class="pop-essence-row"><b style="color:var(--bone-dim)">각인된 정수 없음</b><span>모험가 처치 후 흡수</span></div>`
          : this.essenceSockets
              .map((s) => {
                const def = ESSENCE_POOL[s.id];
                return `<div class="pop-essence-row"><b style="color:${def.accentHex}">${def.name} ${'★'.repeat(s.rank)}</b><span>${def.shortTag}</span></div>`;
              })
              .join('');

      const isTouchView = window.matchMedia('(pointer: coarse), (max-width: 860px)').matches;
      bodyHtml = `
        <div class="pop-head">
          <img class="pop-icon" src="/assets/arpg/ui/icon-q.png" alt="쌍도끼 휠윈드" />
          <div class="pop-title-col">
            <div class="pop-kicker">${isTouchView ? '주력 스킬 · 좌하단 버튼 유지' : '주력 스킬 · 우클릭 / Q 유지'}</div>
            <div class="pop-title">쌍도끼 휠윈드</div>
            <div class="pop-sub">${st.subtitle}</div>
          </div>
          <button type="button" class="pop-close" id="arpg-pop-close" aria-label="닫기">×</button>
        </div>
        <div class="pop-stats">
          <div class="pop-stat-box"><span class="pop-stat-label">타격당 피해 (치명 시)</span><span class="pop-stat-val">${tickDmg} (${Math.round(tickDmg * stats.critDmgMult)})</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">초당 타격 / 예상 DPS</span><span class="pop-stat-val">${hitsPerSec.toFixed(1)}회 · ${estDps}</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">회전 반경 / 회전 속도</span><span class="pop-stat-val">${stats.radius.toFixed(2)}m · ${rpmPct}%</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">치명타 확률 / 배율</span><span class="pop-stat-val">${critChancePct}% · ×${stats.critDmgMult.toFixed(2)}</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">회전 중 이동속도</span><span class="pop-stat-val">${movePct}%</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">피해 감소 / 적중 흡혈</span><span class="pop-stat-val">${drPct}% · +${stats.leechPerHit.toFixed(1)} HP</span></div>
        </div>
        <div class="pop-section-title">적용 중인 부가 효과 (${this.essenceSockets.length}/6)</div>
        <div class="pop-essence-list">${essRows}</div>
      `;
    } else if (this.activeInspect === 'd') {
      accent = '#e34852';
      const healAmt = Math.round(this.heroMaxHp * 0.45);
      const statusStr = this.potionCd > 0 ? `대기 중 (${this.potionCd.toFixed(1)}초)` : '사용 가능';
      bodyHtml = `
        <div class="pop-head">
          <img class="pop-icon" src="/assets/arpg/ui/icon-d.png" alt="영혼 회복" />
          <div class="pop-title-col">
            <div class="pop-kicker">생존 스킬 · 단축키 [D]</div>
            <div class="pop-title">영혼 회복 물약</div>
            <div class="pop-sub">${statusStr}</div>
          </div>
          <button type="button" class="pop-close" id="arpg-pop-close" aria-label="닫기">×</button>
        </div>
        <div class="pop-stats">
          <div class="pop-stat-box"><span class="pop-stat-label">즉시 회복량</span><span class="pop-stat-val">+${healAmt} HP (45%)</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">재사용 대기시간</span><span class="pop-stat-val">${HERO_BASE_STATS.potionCooldown.toFixed(1)}초</span></div>
        </div>
        <div class="pop-desc">응축된 영혼을 마셔 최대 생명력의 45%를 즉시 회복합니다. 위급한 순간 D 키로 사용하세요.</div>
      `;
    } else if (this.activeInspect === 'f') {
      accent = '#e8c468';
      const statusStr = this.rollCd > 0 ? `대기 중 (${this.rollCd.toFixed(1)}초)` : '사용 가능';
      bodyHtml = `
        <div class="pop-head">
          <img class="pop-icon" src="/assets/arpg/ui/icon-f.png" alt="360° 구르기" />
          <div class="pop-title-col">
            <div class="pop-kicker">회피 스킬 · 단축키 [F]</div>
            <div class="pop-title">360° 회피 구르기</div>
            <div class="pop-sub">${statusStr}</div>
          </div>
          <button type="button" class="pop-close" id="arpg-pop-close" aria-label="닫기">×</button>
        </div>
        <div class="pop-stats">
          <div class="pop-stat-box"><span class="pop-stat-label">구르기 무적 판정</span><span class="pop-stat-val">0.34초</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">재사용 대기시간</span><span class="pop-stat-val">${HERO_BASE_STATS.rollCooldown.toFixed(1)}초</span></div>
        </div>
        <div class="pop-desc">커서 방향으로 빠르게 360° 전방 구르기를 시전합니다. 마법사 장판과 궁수 저격을 무적으로 돌파할 수 있습니다.</div>
      `;
    } else if (this.activeInspect === 'hp') {
      accent = '#d83842';
      const baseDef = this.getAutoDefense();
      const baseDefPct = Math.round(baseDef * 100);
      const totalDrPct = Math.max(baseDefPct, Math.round((1 - (1 - baseDef) * (1 - stats.damageReduction)) * 100));
      const defDisplay = stats.damageReduction > 0 ? `${baseDefPct}% (회전 시 ${totalDrPct}%)` : `${baseDefPct}%`;
      bodyHtml = `
        <div class="pop-head">
          <img class="pop-icon" src="/assets/arpg/ui/hero-portrait.png" alt="${this.heroName}" />
          <div class="pop-title-col">
            <div class="pop-kicker">Lv. ${this.heroLevel} · 레벨업 시 자동 성장</div>
            <div class="pop-title">${this.heroName}</div>
            <div class="pop-sub">체력 · 방어력 · 이동속도 자동 상승</div>
          </div>
          <button type="button" class="pop-close" id="arpg-pop-close" aria-label="닫기">×</button>
        </div>
        <div class="pop-stats">
          <div class="pop-stat-box"><span class="pop-stat-label">현재 / 최대 체력</span><span class="pop-stat-val">${Math.ceil(this.heroHp)} / ${this.heroMaxHp}</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">방어력 (피해 경감)</span><span class="pop-stat-val">${defDisplay}</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">이동 속도</span><span class="pop-stat-val">${this.getAutoMoveSpeed().toFixed(2)} m/s</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">투사체 회피 확률</span><span class="pop-stat-val">${Math.round(stats.projDodge * 100)}%</span></div>
        </div>
      `;
    } else if (this.activeInspect.startsWith('ess:')) {
      const idx = Number(this.activeInspect.slice(4));
      const sock = this.essenceSockets[idx];
      if (sock) {
        const def = ESSENCE_POOL[sock.id];
        const fam = DNA_FAMILY_META[def.family];
        accent = def.accentHex;
        const nextDesc =
          sock.rank < def.maxRank
            ? `<div class="pop-rank-next">다음 강화 (★${sock.rank + 1}): ${def.rankDesc[sock.rank]}</div>`
            : `<div class="pop-rank-next" style="color:var(--gold-hi)">✦ 최대 등급(★★★) 달성</div>`;

        bodyHtml = `
          <div class="pop-head">
            <img class="pop-icon" src="${def.iconUrl}" alt="${def.name}" />
            <div class="pop-title-col">
              <div class="pop-kicker">슬롯 #${idx + 1} · ${fam.label} · ${'★'.repeat(sock.rank)}</div>
              <div class="pop-title">${def.name}</div>
              <div class="pop-sub">${def.shortTag}</div>
            </div>
            <button type="button" class="pop-close" id="arpg-pop-close" aria-label="닫기">×</button>
          </div>
          <div class="pop-desc">${def.desc}</div>
          <div class="pop-rank-row">
            <div><b>현재 효과 (★${sock.rank}):</b> ${def.rankDesc[sock.rank - 1]}</div>
            ${nextDesc}
          </div>
        `;
      } else {
        accent = '#9c9589';
        bodyHtml = `
          <div class="pop-head">
            <div class="pop-title-col">
              <div class="pop-kicker">휠윈드 부가 소켓 #${idx + 1}</div>
              <div class="pop-title">비어 있는 정수 소켓</div>
              <div class="pop-sub">최대 6개의 DNA 정수를 동시에 장착 가능</div>
            </div>
            <button type="button" class="pop-close" id="arpg-pop-close" aria-label="닫기">×</button>
          </div>
          <div class="pop-desc">인간 모험가나 황금 보물상자에서 드롭되는 <b>근접(강철) · 원거리(질풍) · 마법(폭풍)</b> 정수를 흡수해 휠윈드의 외형과 효과를 진화시키세요.</div>
        `;
      }
    }

    this.inspectPopupEl.style.setProperty('--pop-col', accent);
    this.inspectPopupEl.innerHTML = bodyHtml;
    this.inspectPopupEl.hidden = false;
    this.inspectPopupEl.querySelector('#arpg-pop-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeInspectPopup();
    });

    if (this.activeInspectAnchor) {
      const rect = this.activeInspectAnchor.getBoundingClientRect();
      const centerX = rect.left + rect.width * 0.5;
      const halfPop = Math.min(168, this.viewW * 0.46);
      const clampedX = Math.max(halfPop + 10, Math.min(this.viewW - halfPop - 10, centerX));
      this.inspectPopupEl.style.left = `${clampedX}px`;
    } else {
      this.inspectPopupEl.style.left = '50%';
    }
    this.syncSelectedSlotStyles();
  }

  private refreshTierBadge(): void {
    this.heroNameEl.textContent = this.heroName;
    this.heroLevelEl.textContent = `Lv. ${this.heroLevel}`;
  }

  // =========================================================================
  // Single 1-Hit Interactive Destructible Chop, Potion (D) & 360° Roll (F)
  // =========================================================================
  private beginDestructibleChop(facing: number, destructId: number): void {
    if (!this.heroActor || this.destructChop.active || this.rollState.active) return;
    this.heroFacing = facing;
    this.heroActor.play('chop_1h', { loop: false, fade: 0.05, speed: 1.7, startTime: 0.18, force: true });
    this.audio.playSwordSwing(1, false);
    this.vfx.clearBladeTrail();
    this.destructChop = {
      active: true,
      elapsed: 0,
      impactTime: 0.15,
      totalTime: 0.38,
      impactFired: false,
      facing,
      targetDestructId: destructId,
    };
  }

  private getAimAngle(): number {
    if (this.cursorValid) {
      const dx = this.cursorWorldX - this.heroX;
      const dz = this.cursorWorldZ - this.heroZ;
      if (Math.hypot(dx, dz) > 0.2) return Math.atan2(dx, dz);
    }
    return this.heroFacing;
  }

  private castPotion(): void {
    if (this.mode !== 'play' || this.potionCd > 0) return;
    this.potionCd = HERO_BASE_STATS.potionCooldown;
    const healAmt = Math.round(this.heroMaxHp * 0.45);
    this.heroHp = Math.min(this.heroMaxHp, this.heroHp + healAmt);
    this.audio.playPotionHeal();
    this.vfx.emitNova(this.heroX, this.heroZ, 2.2, 0x52d67a, 0xd8ffe6);
    this.spawnLabel(`+${healAmt} HP`, this.heroX, 2.25, this.heroZ, '#6dff9e', 1.18);
  }

  private castRoll(): void {
    if (this.mode !== 'play' || !this.heroActor || this.rollCd > 0 || this.rollState.active) return;
    this.rollCd = HERO_BASE_STATS.rollCooldown;
    this.destructChop.active = false;
    this.clickTarget = null;
    this.vfx.clearBladeTrail();

    const move = this.getWorldMoveInput();
    let ang = this.getAimAngle();
    if (move.mag > 0.15) ang = Math.atan2(move.x, move.z);

    this.heroFacing = ang;
    this.rollState = {
      active: true,
      elapsed: 0,
      duration: 0.38,
      dirX: Math.sin(ang),
      dirZ: Math.cos(ang),
      dustTimer: 0,
    };
    this.hurtGrace = Math.max(this.hurtGrace, 0.34);
    this.heroActor.play('crouch', { loop: false, fade: 0.04, speed: 1.6, force: true });
    this.audio.playRoll();
    this.vfx.emitRollDust(this.heroX, this.heroZ);
  }

  // =========================================================================
  // Whirlwind Mutation Sub-Attacks (Chain Lightning, Bone Daggers, Flame Patches, Cryo Shatter)
  // =========================================================================
  private fireChainLightning(
    originX: number,
    originZ: number,
    bounces: number,
    range: number,
    damage: number,
    guaranteedCrit: boolean,
  ): void {
    let curX = originX;
    let curZ = originZ;
    const visited = new Set<number>();

    for (let b = 0; b < bounces; b++) {
      let best: ActiveEnemy | null = null;
      let bestD = range;
      for (const e of this.enemies) {
        if (e.dead || visited.has(e.id)) continue;
        const d = Math.hypot(e.x - curX, e.z - curZ);
        if (d < bestD) {
          bestD = d;
          best = e;
        }
      }
      if (!best) break;
      visited.add(best.id);
      this.vfx.emitLightningRibbon(curX, 1.35, curZ, best.x, 1.15, best.z, 0x6ceeff, 0.22);
      if (b === 0) this.audio.playLightningCrack();
      const isCrit = guaranteedCrit || Math.random() < HERO_DUAL_AXE_LOADOUT.baseCrit;
      const finalDmg = Math.round(damage * (isCrit ? 1.65 : 1.0));
      this.damageEnemy(best, finalDmg, { crit: isCrit, knockback: 1.5, stagger: 0.12, color: 0x6ceeff });
      curX = best.x;
      curZ = best.z;
    }
  }

  private fireBoneDaggerVolley(count: number, damage: number, blazing: boolean): void {
    const baseAngle = this.heroFacing;
    for (let i = 0; i < count; i++) {
      const ang = baseAngle + (i / count) * Math.PI * 2;
      const mat = new THREE.MeshBasicMaterial({ color: blazing ? 0xff8232 : 0xf2ebd8, toneMapped: false });
      const mesh = new THREE.Mesh(this.boneDaggerGeo, mat);
      mesh.position.set(this.heroX + Math.sin(ang) * 0.9, 1.05, this.heroZ + Math.cos(ang) * 0.9);
      mesh.rotation.y = ang;
      this.scene.add(mesh);
      this.heroProjectiles.push({
        mesh,
        x: mesh.position.x,
        y: 1.05,
        z: mesh.position.z,
        vx: Math.sin(ang) * 14.5,
        vz: Math.cos(ang) * 14.5,
        damage,
        life: 0.9,
        blazing,
        hitIds: new Set<number>(),
      });
    }
    this.audio.playBladeVolley();
  }

  private updateHeroProjectiles(dt: number): void {
    for (let i = this.heroProjectiles.length - 1; i >= 0; i--) {
      const p = this.heroProjectiles[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.mesh.position.set(p.x, p.y, p.z);

      const clamped = resolveMapCollision(p.x, p.z, 0.14, this.world.map);
      if (Math.hypot(clamped.x - p.x, clamped.z - p.z) > 0.06 || p.life <= 0) {
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.heroProjectiles.splice(i, 1);
        continue;
      }

      for (const e of this.enemies) {
        if (e.dead || p.hitIds.has(e.id)) continue;
        if (Math.hypot(e.x - p.x, e.z - p.z) <= e.archetype.radius + 0.55) {
          p.hitIds.add(e.id);
          this.damageEnemy(e, p.damage, { crit: false, knockback: 2.2, stagger: 0.1, color: p.blazing ? 0xff782c : 0xe8e0cc });
          if (p.blazing) {
            this.vfx.emitNova(e.x, e.z, 2.2, 0xff6220, 0xffe494);
            this.audio.playFlameFlare();
            const splash = Math.round(p.damage * 0.65);
            for (const o of this.enemies) {
              if (!o.dead && o.id !== e.id && Math.hypot(o.x - e.x, o.z - e.z) <= 2.2 + o.archetype.radius) {
                this.damageEnemy(o, splash, { crit: false, knockback: 1.5, stagger: 0.08, color: 0xff6220 });
              }
            }
          }
        }
      }
    }
  }

  // =========================================================================
  // Damage, Party Alerting, Destructibles & DNA Essence Drops (NO ITEMS!)
  // =========================================================================
  private alertParty(partyId: string): void {
    let newlyAlerted = false;
    let pName = '';
    for (const e of this.enemies) {
      if (!e.dead && e.partyId === partyId && !e.aggroed) {
        e.aggroed = true;
        newlyAlerted = true;
        pName = e.partyName;
      }
    }
    if (newlyAlerted && pName) {
      this.spawnLabel(`${pName} 조우!`, this.heroX, 2.55, this.heroZ, '#f0c66e', 1.12);
    }
  }

  private damageEnemy(
    e: ActiveEnemy,
    rawDamage: number,
    opts: { crit?: boolean; finisher?: boolean; knockback: number; stagger: number; color: number; shieldPierce?: number; whirlwind?: boolean },
  ): void {
    if (e.dead) return;
    this.alertParty(e.partyId);

    let dmg = rawDamage;
    let blocked = false;
    const pierce = opts.shieldPierce ?? 0;
    if (e.archetype.frontalBlock && e.stunTimer <= 0 && pierce < 1.0) {
      const toHeroX = this.heroX - e.x;
      const toHeroZ = this.heroZ - e.z;
      const len = Math.max(0.01, Math.hypot(toHeroX, toHeroZ));
      const dot = (toHeroX / len) * Math.sin(e.facing) + (toHeroZ / len) * Math.cos(e.facing);
      if (dot > 0.35) {
        const effBlock = e.archetype.frontalBlock * (1 - pierce);
        dmg = Math.max(1, Math.round(rawDamage * (1 - effBlock)));
        blocked = effBlock > 0.08;
      }
    }

    e.hp -= dmg;
    const dx = e.x - this.heroX;
    const dz = e.z - this.heroZ;
    const len = Math.max(0.01, Math.hypot(dx, dz));
    const nx = dx / len;
    const nz = dz / len;

    e.actor.triggerHitFlash(0.095, opts.finisher || opts.crit ? 0.24 : 0.14);
    e.hitstopTimer = opts.finisher || opts.crit ? 0.06 : 0.028;

    const armored = e.archetype.model === 'Knight' || Boolean(e.archetype.isBoss);
    this.audio.playMeleeHit({ crit: opts.crit, armored, finisher: opts.finisher, blocked, whirlwind: opts.whirlwind });
    this.vfx.emitHitImpact(
      e.x,
      1.05 * e.archetype.scale,
      e.z,
      nx,
      nz,
      blocked ? 0xb8dcff : opts.color,
      Boolean(opts.crit || opts.finisher),
    );

    this.spawnLabel(
      blocked ? `막음 ${dmg}` : opts.crit ? `${dmg}!` : `${dmg}`,
      e.x,
      1.7 * e.archetype.scale,
      e.z,
      blocked ? '#9ecbff' : opts.crit ? '#ffe14d' : '#fff5e6',
      opts.crit ? 1.24 : 0.96,
    );

    const kbMult = e.archetype.isBoss ? 0.2 : 1.0;
    if (opts.knockback > 0) {
      e.vx += nx * opts.knockback * kbMult;
      e.vz += nz * opts.knockback * kbMult;
    }
    if (opts.stagger > 0 && !e.archetype.isBoss) {
      e.staggerTimer = Math.max(e.staggerTimer, opts.stagger);
      e.actor.play(opts.finisher ? 'hit_b' : 'hit_a', { loop: false, fade: 0.04, speed: 1.35, force: true });
    }

    if (e.hp <= 0) {
      this.killEnemy(e);
    }
  }

  private killEnemy(e: ActiveEnemy): void {
    e.dead = true;
    e.deathTimer = 0.85;
    e.pendingCast = null;
    e.actor.play('death', { loop: false, fade: 0.05, speed: 1.2, force: true });

    this.heroGold += e.archetype.goldValue;
    this.heroXp += e.archetype.xpValue;
    this.vfx.emitDebrisBurst(e.x, e.z, e.archetype.isBoss ? 18 : 7, 0xffd84a, 'gold');

    // DNA Essence Crystal Drop (100% pure Whirlwind evolution — ZERO item drops!)
    const fam = e.archetype.dnaFamily;
    this.familyKills[fam]++;
    const isPriorityElite =
      e.archetype.isBoss ||
      e.archetype.id === 'shield_knight' ||
      e.archetype.id === 'cleric_healer' ||
      e.archetype.id === 'pyro_mage' ||
      e.archetype.id === 'berserker';
    if (this.familyKills[fam] === 1 || this.familyKills[fam] % 2 === 0 || isPriorityElite) {
      this.spawnEssenceCrystal(e.x, e.z, fam);
    }
    if (e.archetype.isBoss) {
      this.addCameraPunch(0, 0, 0.78);
      const stage = getStageDef(this.currentStageId);
      if (stage.bossGated && !this.clearedBossStages.has(this.currentStageId)) {
        this.clearedBossStages.add(this.currentStageId);
        this.writeCheckpoint(this.lastRoomName, true);
        if (this.currentStageId === 'castle_03') {
          this.showBanner('총사령관 격파!', '왕좌의 대성당을 정복했습니다!');
          setTimeout(() => {
            if (this.mode === 'play') this.triggerEndModal(true);
          }, 1100);
        } else {
          this.world.setPortalUnlocked('portal_next');
          this.audio.playEssenceChime(true);
          this.showBanner('보스 격파!', '다음 구역으로 향하는 차원문이 열렸습니다');
        }
      }
    }

    // Balanced Auto-Scaling Level-Up (HP, Defense, Move Speed & Base Power rise automatically!)
    while (this.heroXp >= this.nextLevelXp) {
      this.heroXp -= this.nextLevelXp;
      this.heroLevel++;
      this.nextLevelXp = Math.round(this.nextLevelXp * 1.42 + 45);
      this.heroMaxHp = this.getAutoMaxHp();
      this.heroHp = Math.min(this.heroMaxHp, this.heroHp + Math.round(this.heroMaxHp * 0.35));
      this.refreshTierBadge();
      this.vfx.emitNova(this.heroX, this.heroZ, 2.8, 0xf2c744, 0xffffff);
      this.spawnLabel(`Lv.${this.heroLevel} 달성!`, this.heroX, 2.7, this.heroZ, '#f7d983', 1.3);
    }

    // Party wipeout check
    const remainingInParty = this.enemies.some((o) => !o.dead && o.partyId === e.partyId);
    if (!remainingInParty && !this.defeatedParties.has(e.partyId)) {
      this.defeatedParties.add(e.partyId);
      const stage = getStageDef(this.currentStageId);
      if (!stage.bossGated || !e.archetype.isBoss) {
        this.showBanner(`${e.partyName} 전멸!`, `${stage.name} (${this.defeatedParties.size}/${this.world.map.parties.length})`);
      }
    }
  }

  private spawnEssenceCrystal(x: number, z: number, family: DnaFamily): void {
    const meta = DNA_FAMILY_META[family];
    const ex = x + (Math.random() - 0.5) * 0.9;
    const ez = z + (Math.random() - 0.5) * 0.9;
    const beam = this.vfx.createLootBeam(ex, ez, meta.colorNum, true);
    const mat = new THREE.MeshBasicMaterial({ color: meta.colorNum, toneMapped: false });
    const crystalMesh = new THREE.Mesh(this.crystalGeo, mat);
    crystalMesh.position.set(ex, 0.82, ez);
    this.scene.add(crystalMesh);

    this.essences.push({ id: this.nextEntityId++, family, x: ex, z: ez, beam, crystalMesh });
    this.audio.playEssenceChime(false);
    this.spawnLabel(meta.label, ex, 2.05, ez, meta.colorHex, 1.06);
  }

  private collectEssence(es: DroppedEssence): void {
    es.beam.dispose();
    this.scene.remove(es.crystalMesh);
    (es.crystalMesh.material as THREE.Material).dispose();
    this.essences = this.essences.filter((x) => x.id !== es.id);
    if (this.clickTarget?.kind === 'essence' && this.clickTarget.id === es.id) {
      this.clickTarget = null;
    }
    this.audio.playPotionHeal();
    this.openEssenceDraftModal(es.family);
  }

  private hitDestructible(d: ActiveDestructible, dmg: number): void {
    d.hp -= dmg;
    d.hitFlash = 0.14;
    this.audio.playMeleeHit({ armored: d.material === 'gold' });
    this.vfx.emitHitImpact(d.x, 0.7, d.z, d.x - this.heroX, d.z - this.heroZ, 0xd8a866, false);

    if (d.hp <= 0) {
      d.alive = false;
      d.mesh.visible = false;
      if (this.clickTarget?.kind === 'destruct' && this.clickTarget.id === d.id) {
        this.clickTarget = null;
      }
      this.audio.playDestructibleBreak(d.material);
      const col = d.material === 'wood' ? 0x8f5b34 : d.material === 'pottery' ? 0xc2784a : 0xffd84a;
      this.vfx.emitDebrisBurst(d.x, d.z, d.material === 'gold' ? 14 : 10, col, d.material);
      this.vfx.emitRollDust(d.x, d.z);

      const gold = d.kind === 'chest' ? 40 : 8;
      this.heroGold += gold;
      this.spawnLabel(`+${gold}G`, d.x, 1.2, d.z, '#f2c744', 0.95);

      // Gold chests reward a DNA Essence Crystal (NO weapon items!)
      if (d.kind === 'chest' || d.guaranteedLoot) {
        const fams: DnaFamily[] = ['melee', 'ranged', 'magic'];
        const pick = fams[Math.floor(Math.random() * fams.length)];
        this.spawnEssenceCrystal(d.x, d.z, pick);
      } else if (Math.random() < 0.3) {
        this.heroHp = Math.min(this.heroMaxHp, this.heroHp + 20);
        this.spawnLabel('+20 HP', d.x, 1.5, d.z, '#6dff9e', 0.92);
      }
    }
  }

  // =========================================================================
  // Fixed 60Hz Simulation Step
  // =========================================================================
  private getWorldMoveInput(): { x: number; z: number; mag: number } {
    const raw = this.input.getMoveVector();
    const len = Math.hypot(raw.x, raw.z);
    if (len < 0.08) return { x: 0, z: 0, mag: 0 };
    const SQRT1_2 = Math.SQRT1_2;
    return {
      x: (raw.x + raw.z) * SQRT1_2,
      z: (-raw.x + raw.z) * SQRT1_2,
      mag: Math.min(1, len),
    };
  }

  private fixedUpdate(dt: number): void {
    this.elapsed += dt;
    this.frameCounter++;
    this.input.modalOpen = this.mode !== 'play';

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.bannerEl.hidden = true;
    }

    if (this.autoSaveToastTimer > 0) {
      this.autoSaveToastTimer -= dt;
      if (this.autoSaveToastTimer <= 0) this.autoSaveToastEl?.classList.remove('is-visible');
    }

    if (this.mode === 'title') {
      this.heroActor?.update(dt);
      this.world.update(dt, this.heroX, this.heroZ);
      return;
    }

    if (this.mode !== 'play' || !this.heroActor) return;

    this.potionCd = Math.max(0, this.potionCd - dt);
    this.rollCd = Math.max(0, this.rollCd - dt);
    this.hurtGrace = Math.max(0, this.hurtGrace - dt);
    this.portalGraceTimer = Math.max(0, this.portalGraceTimer - dt);

    this.camShake = Math.max(0, this.camShake - dt * 2.8);
    this.camPunchX *= Math.exp(-dt * 11);
    this.camPunchZ *= Math.exp(-dt * 11);

    this.updateHeroLogic(dt);

    // Progressive 5-Stage 3D Volumetric Cyclone + Continuous Wind-Cleaving Audio (zero choppy clicks!)
    const wwStats = this.getWhirlwindStats();
    this.cyclone.update(dt, this.isChannelingWhirlwind, this.heroX, this.heroZ, wwStats.visuals, this.vfx);
    this.audio.updateWhirlwindAudio(this.isChannelingWhirlwind, wwStats.spinRateMult, wwStats.evolutionPower);

    // Inferno Wake persistent floor magma damage
    const rInferno = this.getEssenceRank('inferno_wake');
    if (rInferno > 0) {
      this.flamePatchTickTimer -= dt;
      if (this.flamePatchTickTimer <= 0) {
        this.flamePatchTickTimer = 0.4;
        const patches = this.cyclone.getActiveFlamePatches();
        if (patches.length > 0) {
          const burnDmg = Math.max(4, Math.round(this.getBaseDamage() * [0, 0.42, 0.6, 0.82][rInferno]));
          for (const e of this.enemies) {
            if (e.dead) continue;
            if (patches.some((p) => Math.hypot(e.x - p.x, e.z - p.z) <= p.radius + e.archetype.radius)) {
              this.damageEnemy(e, burnDmg, { crit: false, knockback: 0, stagger: 0, color: 0xff5a18 });
            }
          }
        }
      }
    }

    this.updateEnemies(dt);
    this.updateProjectiles(dt);
    this.updateHeroProjectiles(dt);
    this.updateEssences(dt);
    this.world.update(dt, this.heroX, this.heroZ);
    this.vfx.update(dt, this.camera);
    this.syncBlobShadows();
    this.updateHoverRing();

    if ((this.frameCounter % 4) === 0 && this.world.map) {
      this.updateFogOfWar(this.world.map);
      const cell = worldToCell(this.heroX, this.heroZ, this.world.map.cols, this.world.map.rows);
      const roomLabel = this.world.map.areaNames[cell.row]?.[cell.col] ?? this.world.map.stageName;
      if (roomLabel && roomLabel !== this.lastRoomName) {
        this.lastRoomName = roomLabel;
        this.roomTitleEl.textContent = roomLabel;
        this.writeCheckpoint(roomLabel, true);
      }
    }

    // Check interactive portal trigger (requires leaving spawn cushion first, then short dwell)
    if (this.world.map && !this.isLoadingStage && this.portalGraceTimer <= 0) {
      let touchingPortal = false;
      for (const p of this.world.map.portals) {
        if (Math.hypot(this.heroX - p.x, this.heroZ - p.z) <= p.radius) {
          touchingPortal = true;
          const bossLocked = Boolean(p.lockedByBoss && !this.clearedBossStages.has(this.currentStageId));
          if (bossLocked) {
            const now = performance.now();
            if (now - this.lastLockedToastTs > 1500) {
              this.lastLockedToastTs = now;
              this.spawnLabel('보스를 처치해야 열립니다!', p.x, 2.2, p.z, '#ff5b4d', 1.05);
            }
          } else {
            this.portalDwellTimer += dt;
            if (this.portalDwellTimer >= 0.22 || (this.clickTarget?.kind === 'portal' && this.clickTarget.id === p.id)) {
              this.clickTarget = null;
              this.portalDwellTimer = 0;
              void this.transitionToStage(p.targetStageId, p.kind === 'prev' ? 'return' : 'start');
              return;
            }
          }
          break;
        }
      }
      if (!touchingPortal) this.portalDwellTimer = 0;
    }

    this.camX += (this.heroX - this.camX) * Math.min(1, dt * 8.5);
    this.camZ += (this.heroZ - this.camZ) * Math.min(1, dt * 8.5);

    this.syncHud();
  }

  private updateHeroLogic(dt: number): void {
    if (!this.heroActor) return;
    const moveSpeed = this.getAutoMoveSpeed();

    // 1. Active F Combat Roll (True 360° Forward Somersault!)
    if (this.rollState.active) {
      this.isChannelingWhirlwind = false;
      this.rollState.elapsed += dt;
      const t = Math.min(1, this.rollState.elapsed / this.rollState.duration);
      const speedCurve = 15.2 * (1 - t * 0.62);
      const next = resolveMapCollision(
        this.heroX + this.rollState.dirX * speedCurve * dt,
        this.heroZ + this.rollState.dirZ * speedCurve * dt,
        HERO_BASE_STATS.radius,
        this.world.map,
      );
      this.heroX = next.x;
      this.heroZ = next.z;
      this.heroActor.setRollPose(t);

      this.rollState.dustTimer -= dt;
      if (this.rollState.dustTimer <= 0) {
        this.rollState.dustTimer = 0.065;
        this.vfx.emitRollDust(this.heroX, this.heroZ);
      }

      if (t >= 1) {
        this.rollState.active = false;
        this.heroActor.setRollPose(null);
        this.vfx.emitRollDust(this.heroX, this.heroZ);
        this.audio.playFootstep();
      }
      this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
      this.heroActor.root.rotation.y = this.heroFacing;
      this.heroActor.update(dt);
      return;
    }

    // 2. Strict Top-Priority RMB / Q Channeling: Blazing-Fast Dual-Axe Whirlwind!
    // Holding LMB and pressing RMB IMMEDIATELY enters Whirlwind on frame 0!
    const wantWhirlwind = this.rmbDown || this.qKeyDown;
    if (wantWhirlwind && this.destructChop.active) {
      this.destructChop.active = false;
    }
    this.isChannelingWhirlwind = wantWhirlwind;
    if (wantWhirlwind) {
      const stats = this.getWhirlwindStats();
      this.heroActor.play('spin', { loop: true, fade: 0.04, speed: 3.6 * stats.spinRateMult });
      // Blazing-fast Skeleton Warrior body spin (~7.6 rev/s base -> 13+ rev/s with Gale Overdrive!)
      this.heroFacing += dt * 48.0 * stats.spinRateMult;

      // Smooth gliding toward cursor or touch stick while spinning
      const move = this.getWorldMoveInput();
      let mx = 0;
      let mz = 0;
      if (move.mag > 0.08) {
        mx = move.x;
        mz = move.z;
      } else if (this.cursorValid) {
        const dx = this.cursorWorldX - this.heroX;
        const dz = this.cursorWorldZ - this.heroZ;
        const d = Math.hypot(dx, dz);
        if (d > 0.45) {
          mx = dx / d;
          mz = dz / d;
        }
      }
      if (mx !== 0 || mz !== 0) {
        const next = resolveMapCollision(
          this.heroX + mx * moveSpeed * stats.moveSpeedMult * dt,
          this.heroZ + mz * moveSpeed * stats.moveSpeedMult * dt,
          HERO_BASE_STATS.radius,
          this.world.map,
        );
        this.heroX = next.x;
        this.heroZ = next.z;
      }

      // Update actor world transform BEFORE sampling dual axe blade trails so trails stay 100% locked to spinning hands!
      this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
      this.heroActor.root.rotation.y = this.heroFacing;
      this.heroActor.update(dt);

      // Dual-Axe Swept Steel/Elemental Trails (BOTH Right & Left Axes!)
      const trailCol = this.getTrailColor(stats);
      const trailExtend = 1.04 + (stats.radiusMult - 1) * 0.85;
      if (this.heroActor.getWeaponWorldSegment(this.tmpVecA, this.tmpVecB)) {
        this.tmpVecB.sub(this.tmpVecA).multiplyScalar(trailExtend).add(this.tmpVecA);
        this.vfx.pushBladeTrail(this.tmpVecA, this.tmpVecB, trailCol, 0);
      }
      if (this.heroActor.getLeftWeaponWorldSegment(this.tmpVecA, this.tmpVecB)) {
        this.tmpVecB.sub(this.tmpVecA).multiplyScalar(trailExtend).add(this.tmpVecA);
        this.vfx.pushBladeTrail(this.tmpVecA, this.tmpVecB, trailCol, 1);
      }

      // Windstrider slipstream wisps when gliding at high speed!
      if (stats.visuals.windstrider && (mx !== 0 || mz !== 0)) {
        this.windSlipTimer -= dt;
        if (this.windSlipTimer <= 0) {
          this.windSlipTimer = 0.08;
          this.vfx.spawnSprite({
            tile: VFX_TILE.TWIRL_01,
            x: this.heroX - mx * 0.4,
            y: 0.25,
            z: this.heroZ - mz * 0.4,
            color: 0x72ebb0,
            startScale: 0.75,
            endScale: 1.55,
            life: 0.24,
            flat: true,
            spin: 9,
          });
        }
      }

      // Gravity Suction ('void_pull')
      const rVoid = this.getEssenceRank('void_pull');
      if (rVoid > 0) {
        const pullRange = [0, 5.5, 6.8, 8.0][rVoid];
        const pullForce = [0, 8.5, 11.5, 14.5][rVoid];
        for (const e of this.enemies) {
          if (e.dead) continue;
          const dx = this.heroX - e.x;
          const dz = this.heroZ - e.z;
          const d = Math.hypot(dx, dz);
          if (d > 1.3 && d <= pullRange) {
            this.alertParty(e.partyId);
            const k = (e.archetype.isBoss ? 0.25 : 1.0) * pullForce * dt;
            e.vx += (dx / d) * k;
            e.vz += (dz / d) * k;
          }
        }
      }

      // Duo: Cryo Singularity frost shatter blast
      if (this.hasDuo('duo_cryo_singularity')) {
        this.cryoBlastTimer -= dt;
        if (this.cryoBlastTimer <= 0) {
          this.cryoBlastTimer = 1.2;
          const blastR = stats.radius * 1.25;
          const blastDmg = Math.round(this.getBaseDamage() * 0.95);
          let shattered = false;
          for (const e of this.enemies) {
            if (!e.dead && e.slowTimer > 0 && Math.hypot(e.x - this.heroX, e.z - this.heroZ) <= blastR + e.archetype.radius) {
              this.damageEnemy(e, blastDmg, { crit: true, knockback: 4.0, stagger: 0.25, color: 0x92f0ff });
              shattered = true;
            }
          }
          if (shattered) {
            this.vfx.emitNova(this.heroX, this.heroZ, blastR, 0x82ebff, 0xffffff);
            this.audio.playFrostShatter();
          }
        }
      }

      // Blade Hail 360° piercing bone daggers
      const rBlade = this.getEssenceRank('blade_hail');
      if (rBlade > 0) {
        this.bladeHailTimer -= dt;
        if (this.bladeHailTimer <= 0) {
          this.bladeHailTimer = [0, 0.65, 0.5, 0.38][rBlade];
          const count = [0, 4, 6, 8][rBlade];
          const daggerDmg = Math.max(6, Math.round(this.getBaseDamage() * 0.52));
          this.fireBoneDaggerVolley(count, daggerDmg, this.hasDuo('duo_blazing_blades'));
        }
      }

      // Thunder Arc 3D chain lightning
      const rThunder = this.getEssenceRank('thunder_arc');
      if (rThunder > 0) {
        this.thunderArcTimer -= dt;
        if (this.thunderArcTimer <= 0) {
          this.thunderArcTimer = [0, 0.58, 0.44, 0.32][rThunder];
          const skybreaker = this.hasDuo('duo_skybreaker');
          const bloodstorm = this.hasDuo('duo_bloodstorm');
          const bounces = [0, 2, 3, 4][rThunder] + (bloodstorm ? 1 : 0);
          const range = 6.2 * (skybreaker ? 1.4 : 1.0);
          const dmg = Math.round(this.getBaseDamage() * [0, 0.65, 0.9, 1.2][rThunder] * (skybreaker ? 1.35 : 1.0));
          this.fireChainLightning(this.heroX, this.heroZ, bounces, range, dmg, bloodstorm);
        }
      }

      // Main Whirlwind Damage Cadence
      this.whirlwindTickTimer -= dt;
      if (this.whirlwindTickTimer <= 0) {
        this.whirlwindTickTimer = stats.tickInterval;
        this.whirlwindTickCount++;
        const rRime = this.getEssenceRank('rime_gale');
        const rCrush = this.getEssenceRank('crush_shockwave');
        const baseTickDmg = Math.max(5, Math.round(this.getBaseDamage() * 0.38 * stats.dmgMult));

        const isShockwaveTick = rCrush > 0 && this.whirlwindTickCount % (7 - rCrush) === 0;
        if (isShockwaveTick) {
          this.vfx.emitNova(this.heroX, this.heroZ, stats.radius * 1.32, 0xe85848, 0xffd2a0);
          this.audio.playShockwavePulse();
          this.addCameraPunch(0, 0, 0.24);
        }

        const hitRadius = isShockwaveTick ? stats.radius * 1.32 : stats.radius;
        for (const e of this.enemies) {
          if (e.dead) continue;
          const dist = Math.hypot(e.x - this.heroX, e.z - this.heroZ);
          if (dist > hitRadius + e.archetype.radius) continue;

          if (rRime > 0) e.slowTimer = Math.max(e.slowTimer, 2.2);

          const isCrit = Math.random() < HERO_DUAL_AXE_LOADOUT.baseCrit + stats.critBonus;
          let dmg = baseTickDmg * (isShockwaveTick ? 1.65 : 1.0);
          if (rRime > 0 && e.slowTimer > 0) {
            dmg *= 1 + [0, 0.2, 0.32, 0.45][rRime];
          }
          if (isCrit) dmg *= stats.critDmgMult;
          dmg = Math.max(5, Math.round(dmg));

          if (stats.leechPerHit > 0) {
            const heal = stats.leechPerHit * (isCrit ? 2.0 : 1.0);
            this.heroHp = Math.min(this.heroMaxHp, this.heroHp + heal);
          }

          this.damageEnemy(e, dmg, {
            crit: isCrit,
            finisher: isShockwaveTick,
            knockback: isShockwaveTick ? 6.5 : 1.8,
            stagger: isShockwaveTick ? 0.32 : 0.08,
            color: trailCol,
            shieldPierce: stats.shieldPierce,
            whirlwind: true,
          });

          if (!e.dead && !e.archetype.isBoss && stats.executeThreshold > 0 && e.hp / e.maxHp <= stats.executeThreshold) {
            this.vfx.emitNova(e.x, e.z, 1.8, 0xf05832, 0xffd2a8);
            this.spawnLabel('처형!!', e.x, 2.1, e.z, '#ff6842', 1.25);
            e.hp = 0;
            this.killEnemy(e);
          }
        }

        for (const d of this.world.destructibles) {
          if (d.alive && Math.hypot(d.x - this.heroX, d.z - this.heroZ) <= hitRadius + d.radius) {
            this.hitDestructible(d, baseTickDmg);
          }
        }
      }
      return;
    }

    // 3. Single 1-Hit Interactive Destructible Chop (ONLY barrels/crates/pots/chests!)
    if (this.destructChop.active) {
      this.destructChop.elapsed += dt;
      this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
      this.heroActor.root.rotation.y = this.heroFacing;
      this.heroActor.update(dt);

      if (this.destructChop.elapsed >= 0.04 && this.destructChop.elapsed <= this.destructChop.impactTime + 0.12) {
        if (this.heroActor.getWeaponWorldSegment(this.tmpVecA, this.tmpVecB)) {
          this.vfx.pushBladeTrail(this.tmpVecA, this.tmpVecB, 0xdce4ee, 0);
        }
      }
      if (!this.destructChop.impactFired && this.destructChop.elapsed >= this.destructChop.impactTime) {
        this.destructChop.impactFired = true;
        const d = this.world.destructibles.find((x) => x.id === this.destructChop.targetDestructId && x.alive);
        if (d) {
          this.hitDestructible(d, Math.max(999, d.hp)); // Crisp 1-hit object smash!
          this.addCameraPunch(Math.sin(this.destructChop.facing) * 0.22, Math.cos(this.destructChop.facing) * 0.22, 0.2);
        }
      }
      if (this.destructChop.elapsed >= this.destructChop.totalTime) {
        this.destructChop.active = false;
        this.clickTarget = null;
      }
      return;
    }

    // 4. Pure Movement (Arrow Keys / Touch Joystick OR LMB Hold/Click-to-Move!)
    const stick = this.getWorldMoveInput();
    let isMoving = false;

    if (stick.mag > 0.08) {
      if (this.clickTarget?.kind === 'point') this.clickTarget = null;
      const next = resolveMapCollision(
        this.heroX + stick.x * moveSpeed * dt,
        this.heroZ + stick.z * moveSpeed * dt,
        HERO_BASE_STATS.radius,
        this.world.map,
      );
      this.heroX = next.x;
      this.heroZ = next.z;
      this.heroFacing = Math.atan2(stick.x, stick.z);
      isMoving = true;
    } else if (this.clickTarget) {
      if (this.clickTarget.kind === 'destruct') {
        const destId = this.clickTarget.id;
        const d = this.world.destructibles.find((x) => x.id === destId && x.alive);
        if (!d) {
          this.clickTarget = null;
        } else {
          const dx = d.x - this.heroX;
          const dz = d.z - this.heroZ;
          const dist = Math.hypot(dx, dz);
          if (dist <= HERO_DUAL_AXE_LOADOUT.interactRange + d.radius - 0.15) {
            this.beginDestructibleChop(Math.atan2(dx, dz), d.id);
            this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
            this.heroActor.root.rotation.y = this.heroFacing;
            this.heroActor.update(dt);
            return;
          } else {
            const nx = dx / dist;
            const nz = dz / dist;
            const next = resolveMapCollision(
              this.heroX + nx * moveSpeed * dt,
              this.heroZ + nz * moveSpeed * dt,
              HERO_BASE_STATS.radius,
              this.world.map,
            );
            this.heroX = next.x;
            this.heroZ = next.z;
            this.heroFacing = Math.atan2(nx, nz);
            isMoving = true;
          }
        }
      } else if (this.clickTarget.kind === 'essence') {
        const esId = this.clickTarget.id;
        const es = this.essences.find((x) => x.id === esId);
        if (!es) {
          this.clickTarget = null;
        } else {
          const dx = es.x - this.heroX;
          const dz = es.z - this.heroZ;
          const dist = Math.hypot(dx, dz);
          if (dist < 1.55) {
            this.collectEssence(es);
            this.clickTarget = null;
          } else {
            const next = resolveMapCollision(
              this.heroX + (dx / dist) * moveSpeed * dt,
              this.heroZ + (dz / dist) * moveSpeed * dt,
              HERO_BASE_STATS.radius,
              this.world.map,
            );
            this.heroX = next.x;
            this.heroZ = next.z;
            this.heroFacing = Math.atan2(dx, dz);
            isMoving = true;
          }
        }
      } else if (this.clickTarget.kind === 'portal') {
        const portalId = this.clickTarget.id;
        const p = this.world.map.portals.find((x) => x.id === portalId);
        if (!p) {
          this.clickTarget = null;
        } else {
          const dx = p.x - this.heroX;
          const dz = p.z - this.heroZ;
          const dist = Math.hypot(dx, dz);
          if (dist <= Math.max(1.2, p.radius * 0.72)) {
            if (p.lockedByBoss && !this.clearedBossStages.has(this.currentStageId)) {
              this.clickTarget = null;
              this.spawnLabel('보스를 처치해야 열립니다!', p.x, 2.2, p.z, '#ff5b4d', 1.05);
            } else if (!this.isLoadingStage) {
              this.clickTarget = null;
              void this.transitionToStage(p.targetStageId, p.kind === 'prev' ? 'return' : 'start');
              return;
            }
          } else {
            const nx = dx / dist;
            const nz = dz / dist;
            const next = resolveMapCollision(
              this.heroX + nx * moveSpeed * dt,
              this.heroZ + nz * moveSpeed * dt,
              HERO_BASE_STATS.radius,
              this.world.map,
            );
            this.heroX = next.x;
            this.heroZ = next.z;
            this.heroFacing = Math.atan2(nx, nz);
            isMoving = true;
          }
        }
      } else if (this.clickTarget.kind === 'point') {
        if (this.lmbDown && this.cursorValid && this.hoveredDestructId === null) {
          this.clickTarget.x = this.cursorWorldX;
          this.clickTarget.z = this.cursorWorldZ;
        }
        const dx = this.clickTarget.x - this.heroX;
        const dz = this.clickTarget.z - this.heroZ;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.35) {
          this.clickTarget = null;
        } else {
          const nx = dx / dist;
          const nz = dz / dist;
          const next = resolveMapCollision(
            this.heroX + nx * moveSpeed * dt,
            this.heroZ + nz * moveSpeed * dt,
            HERO_BASE_STATS.radius,
            this.world.map,
          );
          this.heroX = next.x;
          this.heroZ = next.z;
          this.heroFacing = Math.atan2(nx, nz);
          isMoving = true;
        }
      }
    }

    if (isMoving) {
      this.stepSoundTimer -= dt;
      if (this.stepSoundTimer <= 0) {
        this.stepSoundTimer = 0.36;
        this.audio.playFootstep();
      }
      this.heroActor.play('run', { loop: true, fade: 0.12, speed: 0.94 });
    } else if (!this.destructChop.active) {
      this.heroActor.play('idle', { loop: true, fade: 0.14 });
    }

    this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
    this.heroActor.root.rotation.y = this.heroFacing;
    this.heroActor.update(dt);
  }

  // =========================================================================
  // Human Adventurer Party AI
  // =========================================================================
  private updateEnemies(dt: number): void {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.dead) {
        e.deathTimer -= dt;
        e.actor.update(dt);
        if (e.deathTimer <= 0) {
          this.scene.remove(e.actor.root);
          this.enemies.splice(i, 1);
        }
        continue;
      }

      if (e.hitstopTimer > 0) {
        e.hitstopTimer = Math.max(0, e.hitstopTimer - dt);
        continue;
      }

      e.slowTimer = Math.max(0, e.slowTimer - dt);
      e.stunTimer = Math.max(0, e.stunTimer - dt);
      e.staggerTimer = Math.max(0, e.staggerTimer - dt);

      e.vx *= Math.exp(-dt * 8.2);
      e.vz *= Math.exp(-dt * 8.2);

      const dxHero = this.heroX - e.x;
      const dzHero = this.heroZ - e.z;
      const distHero = Math.max(0.01, Math.hypot(dxHero, dzHero));
      const distFromHome = Math.hypot(e.x - e.homeX, e.z - e.homeZ);

      if (!e.aggroed) {
        if (distHero <= e.aggroRadius) {
          this.alertParty(e.partyId);
        } else {
          const res = resolveMapCollision(e.x + e.vx * dt, e.z + e.vz * dt, e.archetype.radius, this.world.map);
          e.x = res.x;
          e.z = res.z;
          e.actor.root.position.set(e.x, 0, e.z);
          e.actor.update(dt);
          continue;
        }
      } else if (distFromHome > e.leashRadius && distHero > e.aggroRadius * 1.15) {
        e.aggroed = false;
        e.pendingCast = null;
        continue;
      }

      if (e.stunTimer > 0 || e.staggerTimer > 0) {
        const res = resolveMapCollision(e.x + e.vx * dt, e.z + e.vz * dt, e.archetype.radius, this.world.map);
        e.x = res.x;
        e.z = res.z;
        e.actor.root.position.set(e.x, 0, e.z);
        e.actor.update(dt);
        continue;
      }

      if (e.pendingCast) {
        e.pendingCast.timer -= dt;
        if (e.pendingCast.timer <= 0) {
          this.resolveEnemyCast(e);
        }
        e.actor.update(dt);
        continue;
      }

      const nx = dxHero / distHero;
      const nz = dzHero / distHero;
      const rRime = this.getEssenceRank('rime_gale');
      const slowMult = e.slowTimer > 0 ? 1 - [0.42, 0.35, 0.48, 0.6][rRime] : 1.0;

      e.attackTimer -= dt;
      if (e.archetype.role === 'healer' && e.attackTimer <= 0) {
        const wounded = this.findWoundedPartyMate(e.partyId, e.id);
        if (wounded) {
          e.attackTimer = e.archetype.attackCooldown;
          e.facing = Math.atan2(wounded.x - e.x, wounded.z - e.z);
          e.actor.root.rotation.y = e.facing;
          e.actor.play('magic_cast', { loop: false, fade: 0.08, force: true });
          const healAmt = Math.min(wounded.maxHp - wounded.hp, 36);
          wounded.hp += healAmt;
          this.audio.playClericHeal();
          this.vfx.emitHealBeam(e.x, e.z, wounded.x, wounded.z);
          this.spawnLabel(`+${healAmt} 치유`, wounded.x, 1.9, wounded.z, '#ffe478', 1.0);
          e.actor.update(dt);
          continue;
        }
      }

      const desiredRange =
        e.archetype.role === 'ranged' || e.archetype.role === 'mage' || e.archetype.role === 'healer'
          ? e.archetype.attackRange * 0.78
          : e.archetype.attackRange * 0.82;

      let moveX = e.vx;
      let moveZ = e.vz;
      let isMoving = false;
      if (distHero > desiredRange) {
        const spd = e.archetype.speed * slowMult;
        moveX += nx * spd;
        moveZ += nz * spd;
        isMoving = true;
      } else if ((e.archetype.role === 'ranged' || e.archetype.role === 'mage' || e.archetype.role === 'healer') && distHero < 3.6) {
        const spd = e.archetype.speed * 0.65 * slowMult;
        moveX -= nx * spd;
        moveZ -= nz * spd;
        isMoving = true;
      }

      for (let j = 0; j < this.enemies.length; j++) {
        if (i === j || this.enemies[j].dead) continue;
        const o = this.enemies[j];
        const sdx = e.x - o.x;
        const sdz = e.z - o.z;
        const sd = Math.hypot(sdx, sdz);
        const minSep = e.archetype.radius + o.archetype.radius + 0.12;
        if (sd > 0.001 && sd < minSep) {
          const push = (minSep - sd) * 4.2;
          moveX += (sdx / sd) * push;
          moveZ += (sdz / sd) * push;
        }
      }

      const resolved = resolveMapCollision(e.x + moveX * dt, e.z + moveZ * dt, e.archetype.radius, this.world.map);
      e.x = resolved.x;
      e.z = resolved.z;
      e.facing = Math.atan2(nx, nz);
      e.actor.root.position.set(e.x, 0, e.z);
      e.actor.root.rotation.y = e.facing;

      if (e.attackTimer <= 0 && distHero <= e.archetype.attackRange + 0.5) {
        e.attackTimer = e.archetype.attackCooldown;
        this.startEnemyTelegraph(e);
      } else if (e.attackTimer < e.archetype.attackCooldown - 0.45) {
        e.actor.play(isMoving ? 'run' : 'idle', { loop: true, fade: 0.14 });
      }

      e.actor.update(dt);
    }
  }

  private startEnemyTelegraph(e: ActiveEnemy): void {
    const role = e.archetype.role;
    if (role === 'mage' || role === 'healer') {
      const r = role === 'mage' ? 2.6 : 2.1;
      const dur = 1.25;
      e.pendingCast = { kind: 'circle', timer: dur, x: this.heroX, z: this.heroZ, facing: e.facing, radius: r, damage: e.archetype.damage };
      this.vfx.spawnCircleTelegraph(this.heroX, this.heroZ, r, dur, role === 'mage' ? 0xff4228 : 0xffcc48);
      this.audio.playEnemyCast();
      e.actor.play('magic_cast', { loop: false, fade: 0.08, force: true });
    } else if (role === 'ranged') {
      const dur = 0.95;
      e.pendingCast = { kind: 'line', timer: dur, x: e.x, z: e.z, facing: e.facing, radius: 11.5, damage: e.archetype.damage };
      this.vfx.spawnAimLine(e.x, e.z, e.facing, 11.5, dur);
      e.actor.play('bow_shoot', { loop: false, fade: 0.08, speed: 0.7, force: true });
    } else if (role === 'tank') {
      const dur = 0.85;
      const r = 3.2;
      const arc = 1.35;
      e.pendingCast = { kind: 'cone', timer: dur, x: e.x, z: e.z, facing: e.facing, radius: r, arc, damage: e.archetype.damage };
      this.vfx.spawnConeTelegraph(e.x, e.z, e.facing, r, arc, dur, 0xff5a36);
      e.actor.play('block', { loop: false, fade: 0.08, speed: 0.85, force: true });
    } else if (role === 'boss') {
      const useCircle = Math.random() < 0.55;
      if (useCircle) {
        const dur = 1.05;
        const r = 3.6;
        e.pendingCast = { kind: 'circle', timer: dur, x: this.heroX, z: this.heroZ, facing: e.facing, radius: r, damage: Math.round(e.archetype.damage * 1.25) };
        this.vfx.spawnCircleTelegraph(this.heroX, this.heroZ, r, dur, 0xffa62b);
        e.actor.play('chop_heavy', { loop: false, fade: 0.08, speed: 0.82, force: true });
      } else {
        const dur = 0.9;
        const r = 4.2;
        const arc = 1.65;
        e.pendingCast = { kind: 'cone', timer: dur, x: e.x, z: e.z, facing: e.facing, radius: r, arc, damage: e.archetype.damage };
        this.vfx.spawnConeTelegraph(e.x, e.z, e.facing, r, arc, dur, 0xff3b2f);
        e.actor.play('slash_horiz', { loop: false, fade: 0.08, speed: 0.85, force: true });
      }
    } else if (e.archetype.id === 'berserker') {
      const dur = 0.95;
      const r = 2.8;
      e.pendingCast = { kind: 'circle', timer: dur, x: this.heroX, z: this.heroZ, facing: e.facing, radius: r, damage: e.archetype.damage };
      this.vfx.spawnCircleTelegraph(this.heroX, this.heroZ, r, dur, 0xff3b2f);
      e.actor.play('chop_heavy', { loop: false, fade: 0.08, speed: 0.85, force: true });
    } else {
      e.pendingCast = { kind: 'melee', timer: 0.35, x: e.x, z: e.z, facing: e.facing, radius: e.archetype.attackRange + 0.55, damage: e.archetype.damage };
      e.actor.play('slash_horiz', { loop: false, fade: 0.08, speed: 1.0, force: true });
    }
  }

  private resolveEnemyCast(e: ActiveEnemy): void {
    const c = e.pendingCast;
    e.pendingCast = null;
    if (!c) return;

    if (c.kind === 'circle') {
      this.vfx.emitNova(c.x, c.z, c.radius, e.archetype.role === 'boss' ? 0xffb347 : 0xff4526, 0xfff2c2);
      this.audio.playChargeSlam();
      if (Math.hypot(this.heroX - c.x, this.heroZ - c.z) <= c.radius + 0.3) {
        this.damagePlayer(c.damage, e);
      }
      if (e.archetype.isBoss) {
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2 + this.elapsed;
          this.spawnEnemyBolt(c.x, c.z, ang, Math.round(c.damage * 0.55), 7.2, 0xffcf5c);
        }
      }
    } else if (c.kind === 'cone') {
      this.vfx.emitSlashBurst(c.x, c.z, c.facing, 0xff7040, c.radius * 1.15);
      this.audio.playSwordSwing(2, true);
      const dx = this.heroX - c.x;
      const dz = this.heroZ - c.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= c.radius + 0.35) {
        const dot = dist > 0.01 ? (dx * Math.sin(c.facing) + dz * Math.cos(c.facing)) / dist : 1;
        if (dot >= Math.cos((c.arc ?? 1.4) * 0.55)) {
          this.damagePlayer(c.damage, e);
        }
      }
    } else if (c.kind === 'line') {
      this.audio.playSwordSwing(0, false);
      this.spawnEnemyBolt(e.x, e.z, c.facing, c.damage, 15.0, 0xffe299);
    } else if (c.kind === 'melee') {
      if (Math.hypot(this.heroX - e.x, this.heroZ - e.z) <= c.radius) {
        this.damagePlayer(c.damage, e);
      }
    }
  }

  private spawnEnemyBolt(x: number, z: number, angle: number, damage: number, speed: number, color: number): void {
    const mat = new THREE.MeshBasicMaterial({ color, toneMapped: false });
    const mesh = new THREE.Mesh(this.enemyShotGeo, mat);
    mesh.position.set(x, 1.05, z);
    mesh.rotation.y = angle;
    this.scene.add(mesh);
    this.projectiles.push({
      mesh,
      x,
      y: 1.05,
      z,
      vx: Math.sin(angle) * speed,
      vz: Math.cos(angle) * speed,
      damage,
      life: 1.6,
      radius: 0.35,
    });
  }

  private updateProjectiles(dt: number): void {
    const wwStats = this.isChannelingWhirlwind ? this.getWhirlwindStats() : null;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.mesh.position.set(p.x, p.y, p.z);

      const clamped = resolveMapCollision(p.x, p.z, 0.15, this.world.map);
      if (Math.hypot(clamped.x - p.x, clamped.z - p.z) > 0.06 || p.life <= 0) {
        this.removeProjectile(i);
        continue;
      }
      if (Math.hypot(this.heroX - p.x, this.heroZ - p.z) <= p.radius + HERO_BASE_STATS.radius) {
        if (wwStats && wwStats.projDodge > 0 && Math.random() < wwStats.projDodge) {
          this.spawnLabel('바람 회피!', this.heroX, 2.2, this.heroZ, '#7ef288', 1.05);
        } else {
          this.damagePlayer(p.damage);
        }
        this.removeProjectile(i);
      }
    }
  }

  private removeProjectile(idx: number): void {
    const p = this.projectiles[idx];
    this.scene.remove(p.mesh);
    (p.mesh.material as THREE.Material).dispose();
    this.projectiles.splice(idx, 1);
  }

  private damagePlayer(rawAmount: number, attacker?: ActiveEnemy): void {
    if (this.hurtGrace > 0 || this.mode !== 'play') return;

    const wwStats = this.isChannelingWhirlwind ? this.getWhirlwindStats() : null;
    const baseDefMult = 1 - this.getAutoDefense();
    const wwDrMult = wwStats ? 1 - wwStats.damageReduction : 1.0;
    const dmg = Math.max(1, Math.round(rawAmount * baseDefMult * wwDrMult));
    this.heroHp = Math.max(0, this.heroHp - dmg);
    this.hurtGrace = 0.52;
    this.heroActor?.triggerHitFlash(0.11, 0.18);
    this.audio.playPlayerHurt();
    this.addCameraPunch(0, 0, 0.34);
    this.spawnLabel(`-${dmg}`, this.heroX, 2.0, this.heroZ, '#ff555c', 1.12);

    if (wwStats && wwStats.thornsDmg > 0) {
      this.vfx.emitNova(this.heroX, this.heroZ, 2.8, 0xe6b85c, 0xfff0c2);
      if (attacker && !attacker.dead && Math.hypot(attacker.x - this.heroX, attacker.z - this.heroZ) <= 4.8) {
        this.damageEnemy(attacker, Math.round(wwStats.thornsDmg), { crit: false, knockback: 5.5, stagger: 0.25, color: 0xe6b85c });
      }
    }

    if (this.heroHp <= 0) {
      this.heroActor?.play('death', { loop: false, fade: 0.06, force: true });
      this.triggerEndModal(false);
    }
  }

  private findWoundedPartyMate(partyId: string, selfId: number): ActiveEnemy | null {
    let best: ActiveEnemy | null = null;
    let lowestPct = 0.78;
    for (const e of this.enemies) {
      if (e.dead || e.partyId !== partyId || e.id === selfId) continue;
      const pct = e.hp / e.maxHp;
      if (pct < lowestPct) {
        lowestPct = pct;
        best = e;
      }
    }
    return best;
  }

  private updateEssences(dt: number): void {
    for (let i = this.essences.length - 1; i >= 0; i--) {
      const es = this.essences[i];
      es.crystalMesh.rotation.y += dt * 2.8;
      es.crystalMesh.position.y = 0.85 + Math.sin(this.elapsed * 3.8 + es.id) * 0.16;
      if (this.mode === 'play' && Math.hypot(es.x - this.heroX, es.z - this.heroZ) < 1.65) {
        this.collectEssence(es);
        return;
      }
    }
  }

  private updateHoverRing(): void {
    const destId = this.hoveredDestructId ?? (this.clickTarget?.kind === 'destruct' ? this.clickTarget.id : null);
    if (destId !== null) {
      const d = this.world.destructibles.find((x) => x.id === destId && x.alive);
      if (d) {
        this.hoverRing.visible = true;
        this.hoverRing.position.set(d.x, 0.05, d.z);
        this.hoverRing.scale.setScalar(d.radius * 1.35);
        (this.hoverRing.material as THREE.MeshBasicMaterial).color.setHex(0xe6b84c);
        return;
      }
    }
    if (this.hoveredPortalId !== null && this.world.map) {
      const p = this.world.map.portals.find((x) => x.id === this.hoveredPortalId);
      if (p) {
        const locked = Boolean(p.lockedByBoss && !this.clearedBossStages.has(this.currentStageId));
        this.hoverRing.visible = true;
        this.hoverRing.position.set(p.x, 0.06, p.z);
        this.hoverRing.scale.setScalar(p.radius * 1.12);
        (this.hoverRing.material as THREE.MeshBasicMaterial).color.setHex(locked ? 0xff463c : p.colorHex);
        return;
      }
    }
    if (this.hoveredEnemyId !== null) {
      const e = this.enemies.find((x) => x.id === this.hoveredEnemyId && !x.dead);
      if (e) {
        this.hoverRing.visible = true;
        this.hoverRing.position.set(e.x, 0.05, e.z);
        this.hoverRing.scale.setScalar(e.archetype.scale * 1.1);
        (this.hoverRing.material as THREE.MeshBasicMaterial).color.setHex(0xd64038);
        return;
      }
    }
    this.hoverRing.visible = false;
  }

  private syncBlobShadows(): void {
    const entries: Array<{ x: number; z: number; scale: number }> = [];
    if (this.heroActor) entries.push({ x: this.heroX, z: this.heroZ, scale: 1.5 });
    for (const e of this.enemies) {
      if (!e.dead) entries.push({ x: e.x, z: e.z, scale: 1.45 * e.archetype.scale });
    }
    this.vfx.syncBlobShadows(entries);
  }

  private addCameraPunch(dx: number, dz: number, shake: number): void {
    this.camPunchX += dx;
    this.camPunchZ += dz;
    this.camShake = Math.min(1.0, this.camShake + shake);
  }

  private showBanner(title: string, subtitle: string): void {
    this.bannerEl.hidden = false;
    this.bannerEl.innerHTML = `<strong>${title}</strong><span>${subtitle}</span>`;
    this.bannerTimer = 2.8;
  }

  private triggerEndModal(victory: boolean): void {
    this.mode = victory ? 'victory' : 'dead';
    this.isChannelingWhirlwind = false;
    this.closeInspectPopup();
    this.audio.updateWhirlwindAudio(false, 1, 0);
    const st = getWhirlwindStage(this.getEvolutionPower());
    const saved = this.readSavedCheckpoint();
    const savedLabel = saved?.areaLabel ?? this.lastRoomName;

    this.modalEl.hidden = false;
    if (victory) {
      this.modalEl.innerHTML = `
        <div class="modal-card compact soul-panel">
          <div class="modal-kicker">SANCTUM CONQUERED</div>
          <h2>왕성 정복 · 폭풍의 군주</h2>
          <p>황야에서 병영, 마법사의 탑 10층, 왕좌의 대성당까지 모든 인간 원정대를 쓸어버렸습니다.<br/>Lv.${this.heroLevel} · 휠윈드 ${st.stage}단계 (${st.name}) · 정수 ${this.essenceSockets.length}개</p>
          <div class="modal-btn-col">
            <button type="button" class="play-cta" id="arpg-retry-btn">새 원정 시작 (새 맵 시드)</button>
          </div>
        </div>
      `;
      this.modalEl.querySelector('#arpg-retry-btn')!.addEventListener('click', () => {
        this.audio.playUiClick();
        this.clearSavedCheckpoint();
        void this.startNewRun(true);
      });
    } else {
      this.modalEl.innerHTML = `
        <div class="modal-card compact soul-panel">
          <div class="modal-kicker">SHATTERED BONES</div>
          <h2>해골이 부서졌습니다</h2>
          <p>인간 원정대에게 쓰러졌습니다. 구르기(F)로 장판을 피하고 휠윈드 정수를 모아 반격하세요.<br/><b style="color:#f1dcb1">마지막 저장 지점: ${savedLabel}</b></p>
          <div class="modal-btn-col">
            <button type="button" class="play-cta" id="arpg-respawn-btn">마지막 진입 장소에서 재시작</button>
            <button type="button" class="secondary-cta" id="arpg-fresh-btn">처음부터 새 원정 시작</button>
          </div>
        </div>
      `;
      this.modalEl.querySelector('#arpg-respawn-btn')!.addEventListener('click', () => {
        this.audio.playUiClick();
        void this.respawnFromCheckpoint();
      });
      this.modalEl.querySelector('#arpg-fresh-btn')!.addEventListener('click', () => {
        this.audio.playUiClick();
        this.clearSavedCheckpoint();
        void this.startNewRun(true);
      });
    }
  }

  private openWorldMapModal(): void {
    this.mode = 'modal';
    this.isChannelingWhirlwind = false;
    this.rmbDown = false;
    this.qKeyDown = false;
    this.lmbDown = false;
    this.closeInspectPopup();
    this.audio.updateWhirlwindAudio(false, 1, 0);

    const acts: Array<{ key: string; title: string }> = [
      { key: 'field', title: '제1막 · 시작 필드' },
      { key: 'barracks', title: '제2막 · 병영 (총 4개 층)' },
      { key: 'tower', title: '제3막 · 마법사의 탑 (총 10개 층)' },
      { key: 'castle_field', title: '제4막 · 성 외곽 대필드' },
      { key: 'castle', title: '제4막 · 성 내부 (총 3개 층)' },
    ];

    const seedHex = this.worldSeed.toString(16).toUpperCase().padStart(8, '0');
    const actSections = acts
      .map((a) => {
        const chips = STAGE_CATALOG.filter((s) => s.act === a.key)
          .map((s) => {
            const isCurrent = s.id === this.currentStageId;
            const isVisited = this.visitedStages.has(s.id);
            const cls = isCurrent ? 'is-current' : isVisited ? 'is-visited' : 'is-locked';
            const clearedMark = s.bossGated && this.clearedBossStages.has(s.id) ? ' ★' : '';
            return `<button type="button" class="stage-chip ${cls}" data-stage-id="${s.id}" ${isVisited ? '' : 'disabled'}>${s.shortName}${clearedMark}</button>`;
          })
          .join('');
        return `<div class="worldmap-act"><div class="worldmap-act-title">${a.title}</div><div class="worldmap-stages">${chips}</div></div>`;
      })
      .join('');

    this.modalEl.hidden = false;
    this.modalEl.innerHTML = `
      <div class="modal-card worldmap-card soul-panel">
        <div class="worldmap-head">
          <div>
            <div class="modal-kicker">WORLD MAP · DIABLO II WAYPOINT MATRIX</div>
            <h2 style="margin:0">던전 지도 및 구역 이동</h2>
          </div>
          <div class="worldmap-seed">MAP SEED #${seedHex}</div>
        </div>
        <p style="margin-bottom:12px">방문한 구역(밝은 칩)을 클릭하면 해당 층 입구로 즉시 이동합니다. 구역 이름이 바뀔 때마다 자동 저장됩니다.</p>
        ${actSections}
        <div class="modal-btn-col" style="margin-top:14px">
          <button type="button" class="play-cta" id="arpg-worldmap-close">닫기</button>
        </div>
      </div>
    `;

    this.modalEl.querySelector('#arpg-worldmap-close')!.addEventListener('click', () => {
      this.audio.playUiClick();
      this.modalEl.hidden = true;
      this.mode = 'play';
    });

    this.modalEl.querySelectorAll<HTMLButtonElement>('.stage-chip[data-stage-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetId = btn.dataset.stageId!;
        this.audio.playUiClick();
        if (targetId === this.currentStageId) {
          this.modalEl.hidden = true;
          this.mode = 'play';
          return;
        }
        void this.loadStage(targetId, { arrival: 'start', keepHeroStats: true });
      });
    });
  }

  private openResetChoiceModal(): void {
    this.mode = 'modal';
    this.isChannelingWhirlwind = false;
    this.rmbDown = false;
    this.qKeyDown = false;
    this.lmbDown = false;
    this.closeInspectPopup();
    this.audio.updateWhirlwindAudio(false, 1, 0);

    const saved = this.readSavedCheckpoint();
    this.modalEl.hidden = false;
    this.modalEl.innerHTML = `
      <div class="modal-card compact soul-panel">
        <div class="modal-kicker">CHECKPOINT & REBUILD</div>
        <h2>재시작 옵션</h2>
        <p>${saved ? `마지막 저장 지점(<b>${saved.areaLabel}</b>)으로 돌아가거나, 새로운 랜덤 던전 시드로 1막부터 다시 시작할 수 있습니다.` : '새로운 랜덤 던전 시드로 원정을 다시 시작합니다.'}</p>
        <div class="modal-btn-col">
          ${saved ? '<button type="button" class="play-cta" id="arpg-rc-cp">마지막 저장 지점으로 복귀</button>' : ''}
          <button type="button" class="${saved ? 'secondary-cta' : 'play-cta'}" id="arpg-rc-new">새 원정 시작 (새 맵 시드)</button>
          <button type="button" class="secondary-cta" id="arpg-rc-cancel">계속 플레이</button>
        </div>
      </div>
    `;

    this.modalEl.querySelector('#arpg-rc-cp')?.addEventListener('click', () => {
      this.audio.playUiClick();
      void this.respawnFromCheckpoint();
    });
    this.modalEl.querySelector('#arpg-rc-new')!.addEventListener('click', () => {
      this.audio.playUiClick();
      this.clearSavedCheckpoint();
      void this.startNewRun(true);
    });
    this.modalEl.querySelector('#arpg-rc-cancel')!.addEventListener('click', () => {
      this.audio.playUiClick();
      this.modalEl.hidden = true;
      this.mode = 'play';
    });
  }

  // =========================================================================
  // 2-Tier Line-of-Sight Fog of War & True Pitch-Black Unexplored 45° Minimap
  // =========================================================================
  private hasGridLos(grid: RoomCode[][], c0: number, r0: number, c1: number, r1: number): boolean {
    const steps = Math.max(Math.abs(c1 - c0), Math.abs(r1 - r0)) * 2;
    if (steps === 0) return true;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const cc = Math.round(c0 + (c1 - c0) * t);
      const rr = Math.round(r0 + (r1 - r0) * t);
      if (!isCellWalkable(grid, cc, rr)) return false;
    }
    return true;
  }

  private updateFogOfWar(map: CatacombMap): void {
    for (let i = 0; i < this.fogGrid.length; i++) {
      if (this.fogGrid[i] === 2) this.fogGrid[i] = 1;
    }
    const hc = worldToCell(this.heroX, this.heroZ, map.cols, map.rows);
    const tileRadius = Math.ceil(LIGHT_RADIUS_WORLD / TILE_SIZE);
    for (let r = Math.max(0, hc.row - tileRadius); r <= Math.min(map.rows - 1, hc.row + tileRadius); r++) {
      for (let c = Math.max(0, hc.col - tileRadius); c <= Math.min(map.cols - 1, hc.col + tileRadius); c++) {
        if (!isCellWalkable(map.grid, c, r)) continue;
        const pos = cellToWorld(c, r, map.cols, map.rows);
        if (Math.hypot(pos.x - this.heroX, pos.z - this.heroZ) > LIGHT_RADIUS_WORLD) continue;
        if (this.hasGridLos(map.grid, hc.col, hc.row, c, r)) {
          this.fogGrid[r * map.cols + c] = 2;
        }
      }
    }
  }

  private drawMinimap(map: CatacombMap): void {
    const ctx = this.minimapCtx;
    const size = this.minimapCanvas.width;
    const half = size * 0.5;
    ctx.clearRect(0, 0, size, size);

    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 1, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = '#040407';
    ctx.fillRect(0, 0, size, size);

    const scale = 2.42;
    const SQRT1_2 = Math.SQRT1_2;
    const toMini = (wx: number, wz: number): [number, number] => {
      const dx = wx - this.heroX;
      const dz = wz - this.heroZ;
      return [half + (dx - dz) * SQRT1_2 * scale, half + (dx + dz) * SQRT1_2 * scale];
    };

    const hc = worldToCell(this.heroX, this.heroZ, map.cols, map.rows);
    const rMin = Math.max(0, hc.row - 14);
    const rMax = Math.min(map.rows - 1, hc.row + 14);
    const cMin = Math.max(0, hc.col - 14);
    const cMax = Math.min(map.cols - 1, hc.col + 14);

    const halfT = TILE_SIZE * 0.5;
    const wallSegments: Array<[number, number, number, number, boolean]> = [];

    for (let r = rMin; r <= rMax; r++) {
      for (let c = cMin; c <= cMax; c++) {
        const vis = this.fogGrid[r * map.cols + c];
        if (vis === 0) continue;
        const code = map.grid[r][c];
        if (code === '.') continue;

        const center = cellToWorld(c, r, map.cols, map.rows);
        const wx = center.x;
        const wz = center.z;
        const pN = toMini(wx - halfT, wz - halfT);
        const pE = toMini(wx + halfT, wz - halfT);
        const pS = toMini(wx + halfT, wz + halfT);
        const pW = toMini(wx - halfT, wz + halfT);

        const isLit = vis === 2;
        ctx.fillStyle =
          code === 'B'
            ? isLit
              ? 'rgba(186, 52, 46, 0.78)'
              : 'rgba(72, 24, 24, 0.45)'
            : code === 'W'
              ? isLit
                ? 'rgba(156, 122, 78, 0.7)'
                : 'rgba(58, 48, 36, 0.42)'
              : code === 'R'
                ? isLit
                  ? 'rgba(184, 160, 122, 0.72)'
                  : 'rgba(72, 62, 48, 0.42)'
                : isLit
                  ? 'rgba(148, 136, 114, 0.68)'
                  : 'rgba(54, 52, 60, 0.44)';

        ctx.beginPath();
        ctx.moveTo(pN[0], pN[1]);
        ctx.lineTo(pE[0], pE[1]);
        ctx.lineTo(pS[0], pS[1]);
        ctx.lineTo(pW[0], pW[1]);
        ctx.closePath();
        ctx.fill();

        if (!isCellWalkable(map.grid, c, r - 1)) wallSegments.push([pN[0], pN[1], pE[0], pE[1], isLit]);
        if (!isCellWalkable(map.grid, c + 1, r)) wallSegments.push([pE[0], pE[1], pS[0], pS[1], isLit]);
        if (!isCellWalkable(map.grid, c, r + 1)) wallSegments.push([pS[0], pS[1], pW[0], pW[1], isLit]);
        if (!isCellWalkable(map.grid, c - 1, r)) wallSegments.push([pW[0], pW[1], pN[0], pN[1], isLit]);
      }
    }

    for (const [x1, y1, x2, y2, isLit] of wallSegments) {
      ctx.strokeStyle = isLit ? 'rgba(236, 198, 118, 0.92)' : 'rgba(128, 108, 72, 0.48)';
      ctx.lineWidth = isLit ? 1.5 : 1.0;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(255, 196, 108, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(half, half, LIGHT_RADIUS_WORLD * scale * 0.78, 0, Math.PI * 2);
    ctx.stroke();

    // Portals (shown whenever their tile has been revealed!)
    for (const p of map.portals) {
      const pCell = worldToCell(p.x, p.z, map.cols, map.rows);
      if ((this.fogGrid[pCell.row * map.cols + pCell.col] ?? 0) === 0) continue;
      const [px, py] = toMini(p.x, p.z);
      const locked = Boolean(p.lockedByBoss && !this.clearedBossStages.has(this.currentStageId));
      ctx.fillStyle = p.kind === 'prev' ? '#58c4ff' : locked ? '#ff463c' : '#ffd262';
      ctx.beginPath();
      ctx.moveTo(px, py - 4.5);
      ctx.lineTo(px + 4.5, py);
      ctx.lineTo(px, py + 4.5);
      ctx.lineTo(px - 4.5, py);
      ctx.closePath();
      ctx.fill();
    }

    for (const es of this.essences) {
      const cell = worldToCell(es.x, es.z, map.cols, map.rows);
      if ((this.fogGrid[cell.row * map.cols + cell.col] ?? 0) === 0) continue;
      const [mx, my] = toMini(es.x, es.z);
      ctx.fillStyle = DNA_FAMILY_META[es.family].colorHex;
      ctx.beginPath();
      ctx.moveTo(mx, my - 3.5);
      ctx.lineTo(mx + 3.5, my);
      ctx.lineTo(mx, my + 3.5);
      ctx.lineTo(mx - 3.5, my);
      ctx.closePath();
      ctx.fill();
    }

    for (const e of this.enemies) {
      if (e.dead) continue;
      const cell = worldToCell(e.x, e.z, map.cols, map.rows);
      if ((this.fogGrid[cell.row * map.cols + cell.col] ?? 0) !== 2) continue;
      const [mx, my] = toMini(e.x, e.z);
      ctx.fillStyle = e.archetype.isBoss ? '#ff3830' : e.archetype.role === 'healer' ? '#ffe066' : '#f0784a';
      ctx.beginPath();
      ctx.arc(mx, my, e.archetype.isBoss ? 3.8 : 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#040407';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    const fdx = Math.sin(this.heroFacing);
    const fdz = Math.cos(this.heroFacing);
    const screenAng = Math.atan2((fdx + fdz) * SQRT1_2, (fdx - fdz) * SQRT1_2);
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(screenAng);
    ctx.fillStyle = 'rgba(255, 204, 122, 0.24)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 17, -0.45, 0.45);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#fff5dc';
    ctx.beginPath();
    ctx.moveTo(6.2, 0);
    ctx.lineTo(-4.2, -3.8);
    ctx.lineTo(-2.3, 0);
    ctx.lineTo(-4.2, 3.8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  // =========================================================================
  // HUD Sync, Target Plate & Rendering
  // =========================================================================
  private syncHud(): void {
    const hpPct = Math.max(0, Math.min(100, (this.heroHp / Math.max(1, this.heroMaxHp)) * 100));
    this.hpFillEl.style.height = `${hpPct}%`;
    this.hpNumEl.textContent = `${Math.ceil(this.heroHp)}`;
    this.xpFillEl.style.width = `${Math.min(100, (this.heroXp / Math.max(1, this.nextLevelXp)) * 100)}%`;

    this.wwSlotBtn.classList.toggle('active-ch', this.isChannelingWhirlwind);

    this.potionBtn.classList.toggle('on-cd', this.potionCd > 0);
    if (this.potionCd > 0) {
      this.potionMaskEl.style.transform = `scaleY(${Math.min(1, this.potionCd / HERO_BASE_STATS.potionCooldown)})`;
      this.potionCdEl.textContent = this.potionCd >= 10 ? Math.ceil(this.potionCd).toString() : this.potionCd.toFixed(1);
    } else {
      this.potionMaskEl.style.transform = 'scaleY(0)';
      this.potionCdEl.textContent = '';
    }

    this.rollBtn.classList.toggle('on-cd', this.rollCd > 0);
    if (this.rollCd > 0) {
      this.rollMaskEl.style.transform = `scaleY(${Math.min(1, this.rollCd / HERO_BASE_STATS.rollCooldown)})`;
      this.rollCdEl.textContent = this.rollCd.toFixed(1);
    } else {
      this.rollMaskEl.style.transform = 'scaleY(0)';
      this.rollCdEl.textContent = '';
    }

    const targetEnemy =
      this.enemies.find((e) => !e.dead && e.id === this.hoveredEnemyId) ??
      this.enemies.find((e) => !e.dead && e.aggroed && e.archetype.isBoss);

    if (targetEnemy) {
      this.targetPlateEl.hidden = false;
      this.targetPlateEl.classList.toggle('is-boss', Boolean(targetEnemy.archetype.isBoss));
      this.targetPlateEl.classList.remove('is-destruct');
      this.targetNameEl.textContent = targetEnemy.archetype.name;
      this.targetRoleEl.textContent = `[${targetEnemy.archetype.roleLabel} · ${DNA_FAMILY_META[targetEnemy.archetype.dnaFamily].label}]`;
      this.targetFillEl.style.width = `${Math.max(0, (targetEnemy.hp / targetEnemy.maxHp) * 100)}%`;
      this.targetHpNumEl.textContent = `${Math.ceil(targetEnemy.hp)} / ${targetEnemy.maxHp}`;
    } else {
      const clickedDestId = this.clickTarget?.kind === 'destruct' ? this.clickTarget.id : null;
      const targetDest =
        this.world.destructibles.find((d) => d.alive && d.id === this.hoveredDestructId) ??
        (clickedDestId !== null ? this.world.destructibles.find((d) => d.alive && d.id === clickedDestId) : undefined);
      if (targetDest) {
        this.targetPlateEl.hidden = false;
        this.targetPlateEl.classList.remove('is-boss');
        this.targetPlateEl.classList.add('is-destruct');
        this.targetNameEl.textContent = targetDest.name;
        this.targetRoleEl.textContent = '[좌클릭 1타 파괴]';
        this.targetFillEl.style.width = '100%';
        this.targetHpNumEl.textContent = '';
      } else {
        this.targetPlateEl.hidden = true;
      }
    }

    if ((this.frameCounter % 6) === 0 && this.world.map) {
      this.drawMinimap(this.world.map);
    }
  }

  private drawWorldEnemyHpBars(): void {
    const ctx = this.fxCtx;
    for (const e of this.enemies) {
      if (e.dead || (!e.aggroed && e.hp >= e.maxHp)) continue;
      this.tmpProj.set(e.x, 2.25 * e.archetype.scale, e.z).project(this.camera);
      if (this.tmpProj.z > 1) continue;
      const sx = (this.tmpProj.x * 0.5 + 0.5) * this.viewW;
      const sy = (-this.tmpProj.y * 0.5 + 0.5) * this.viewH;
      const w = e.archetype.isBoss ? 68 : 42;
      const h = e.archetype.isBoss ? 7 : 5;
      const pct = Math.max(0, e.hp / e.maxHp);

      ctx.fillStyle = 'rgba(6, 6, 10, 0.88)';
      ctx.fillRect(sx - w * 0.5 - 1, sy - 1, w + 2, h + 2);
      ctx.fillStyle = e.archetype.role === 'healer' ? '#e8c448' : e.archetype.isBoss ? '#ff7c2b' : '#d63232';
      ctx.fillRect(sx - w * 0.5, sy, w * pct, h);
    }

    // Crisp Portal Waypoint Badges on nearby transitions
    if (this.world.map?.portals) {
      ctx.save();
      ctx.font = '700 12px Pretendard, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const p of this.world.map.portals) {
        if (Math.hypot(p.x - this.heroX, p.z - this.heroZ) > 16) continue;
        this.tmpProj.set(p.x, 2.35, p.z).project(this.camera);
        if (this.tmpProj.z > 1) continue;
        const sx = (this.tmpProj.x * 0.5 + 0.5) * this.viewW;
        const sy = (-this.tmpProj.y * 0.5 + 0.5) * this.viewH;
        const locked = Boolean(p.lockedByBoss && !this.clearedBossStages.has(this.currentStageId));
        const txt = locked ? `${p.label} (보스 처치 필요)` : `${p.kind === 'prev' ? '◀ ' : '▶ '}${p.label}`;
        const tw = ctx.measureText(txt).width + 14;
        ctx.fillStyle = 'rgba(6, 7, 11, 0.85)';
        ctx.fillRect(sx - tw * 0.5, sy - 11, tw, 22);
        ctx.strokeStyle = locked ? '#ff5548' : p.kind === 'prev' ? '#58c4ff' : '#ffd262';
        ctx.lineWidth = 1;
        ctx.strokeRect(sx - tw * 0.5, sy - 11, tw, 22);
        ctx.fillStyle = locked ? '#ff8b80' : p.kind === 'prev' ? '#bce9ff' : '#fff0c4';
        ctx.fillText(txt, sx, sy + 0.5);
      }
      ctx.restore();
    }
  }

  private renderFrame(renderDt: number): void {
    const shakeMag = this.camShake * this.camShake * 0.72;
    const sx = (Math.random() - 0.5) * 2 * shakeMag + this.camPunchX;
    const sz = (Math.random() - 0.5) * 2 * shakeMag + this.camPunchZ;

    const focusX = this.camX + sx;
    const focusZ = this.camZ + sz;

    this.camera.position.set(focusX + 14.5, 19.5, focusZ + 14.5);
    this.camera.lookAt(focusX, 0.7, focusZ);

    this.sunLight.position.set(focusX - 12, 26, focusZ + 14);
    this.sunLight.target.position.set(focusX, 0, focusZ);
    this.sunLight.target.updateMatrixWorld();

    this.heroLight.position.set(this.heroX, 3.25, this.heroZ);
    this.heroLight.intensity = 10.5 + Math.sin(this.elapsed * 5.2) * 0.45 + Math.sin(this.elapsed * 13.7) * 0.2;

    this.renderer.render(this.scene, this.camera);
    this.floatingText.updateAndRender(renderDt, this.camera);
    if (this.mode === 'play') {
      this.drawWorldEnemyHpBars();
    }
  }

  private spawnLabel(text: string, x: number, y: number, z: number, color: string, scale = 1): void {
    this.floatingText.spawn(x, y, z, text, color, Math.round(16 * scale));
  }
}
