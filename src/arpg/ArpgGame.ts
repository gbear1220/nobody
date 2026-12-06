import * as THREE from 'three';
import { GameLoop } from '@/engine/GameLoop';
import { InputManager } from '@/engine/InputManager';
import { FloatingTextLayer } from '@/ui/FloatingTextLayer';
import { ArpgAudio } from './ArpgAudio';
import { ArpgVfx, VFX_TILE, type LootBeamHandle } from './ArpgVfx';
import { ArpgAssetBank, type SpawnedActor } from './CharacterRig';
import { ChunkedInfiniteWorld } from './ChunkedInfiniteWorld';
import { WhirlwindCyclone3D, type WhirlwindMutationVisuals } from './WhirlwindCyclone3D';
import {
  ARENA_BIOMES,
  ELITE_AFFIXES,
  getArenaBiome,
  getWavePhase,
  SURVIVAL_DURATION_SEC,
  SURVIVOR_PASSIVES,
  ULTIMATE_AWAKENINGS,
  WHIRLWIND_CORE_LEVELS,
  type ArenaBiomeDef,
  type ArenaBiomeId,
  type EliteAffixId,
  type PassiveId,
  type UltimateAwakeningId,
} from './SurvivorsConfig';
import {
  DNA_FAMILY_META,
  DUO_RESONANCES,
  ENEMY_ARCHETYPES,
  ESSENCE_POOL,
  HERO_BASE_STATS,
  HERO_DUAL_AXE_LOADOUT,
  type DnaFamily,
  type DuoResonanceDef,
  type EnemyArchetype,
  type EssenceId,
} from './types';
import type { StageLightingSpec } from './StageCatalog';
import './arpg.css';

interface ActiveEnemy {
  id: number;
  archetype: EnemyArchetype;
  actor: SpawnedActor;
  poolKey: string;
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
  isElite: boolean;
  affixes: EliteAffixId[];
  affixBoltCd: number;
  auraRing: THREE.Mesh | null;
  displayName: string;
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

type GemKind = 'xp_sm' | 'xp_md' | 'xp_lg' | 'heal';

interface GroundGem {
  active: boolean;
  kind: GemKind;
  x: number;
  z: number;
  value: number;
  magnetized: boolean;
  phase: number;
}

interface EssenceSocketState {
  id: EssenceId;
  rank: number;
}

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
  whirlwindLevel: number;
  evolutionPower: number;
  visualStage: number;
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
  projBlock: number;
  projDodge: number;
  leechPerHit: number;
  thornsDmg: number;
  activeDuos: DuoResonanceDef[];
  visuals: WhirlwindMutationVisuals;
}

interface ArenaRecord {
  bestSec: number;
  bestKills: number;
  cleared: boolean;
}

type InspectKey = 'hp' | 'ww' | 'd' | 'f' | `ess:${number}` | null;

type ClickTarget =
  | { kind: 'destruct'; id: number }
  | { kind: 'essence'; id: number }
  | { kind: 'shrine'; id: number }
  | { kind: 'point'; x: number; z: number }
  | null;

const MUTE_ICON_ON = `<svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>`;
const MUTE_ICON_OFF = `<svg viewBox="0 0 24 24"><path d="M16.5 12a4.5 4.5 0 0 0-2.5-4v2.2l2.4 2.4c.1-.2.1-.4.1-.6zM19 12c0 .9-.2 1.8-.5 2.6l1.5 1.5A8.8 8.8 0 0 0 21 12c0-4.3-3-7.9-7-8.8v2.1c2.9.9 5 3.5 5 6.7zM4.3 3L3 4.3 7.7 9H3v6h4l5 5v-6.7l4.2 4.2c-.7.5-1.4.9-2.2 1.2v2.1a8.8 8.8 0 0 0 3.7-1.8l2 2 1.3-1.3L4.3 3zM12 4L9.9 6.1 12 8.2V4z"/></svg>`;
const RESET_ICON = `<svg viewBox="0 0 24 24"><path d="M12 5V2L7 6l5 4V7a5 5 0 1 1-4.9 6H5a7 7 0 1 0 7-8z"/></svg>`;

const RECORDS_STORAGE_KEY = 'nobody_survivors_records_v1';
const MAX_GEMS = 240;

export class ArpgGame {
  private readonly rootEl: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.OrthographicCamera;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly heroLight: THREE.PointLight;

  private readonly assets = new ArpgAssetBank();
  private readonly world: ChunkedInfiniteWorld;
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
  private readonly gemDummy = new THREE.Object3D();

  private mode: 'loading' | 'title' | 'play' | 'modal' | 'dead' | 'victory' = 'loading';
  private elapsed = 0;

  // Arena Selection & Survivors Timer State
  private selectedBiomeId: ArenaBiomeId = 'moor';
  private currentBiome: ArenaBiomeDef = ARENA_BIOMES[0];
  private worldSeed = 2026;
  private runElapsed = 0;
  private endlessMode = false;
  private bossSpawned = false;
  private killCount = 0;
  private nextEliteMilestone = 120;
  private nextEndlessEliteSec = 690;
  private spawnAccumTimer = 0;
  private pendingLevelUps = 0;
  private isStartingRun = false;

  // Hero State (2.A Toggle Whirlwind Default-ON!)
  private heroName = 'Nobody';
  private heroActor: SpawnedActor | null = null;
  private heroX = 0;
  private heroZ = 0;
  private heroFacing = Math.PI * 0.75;
  private heroHp = HERO_BASE_STATS.maxHp;
  private heroMaxHp = HERO_BASE_STATS.maxHp;
  private heroLevel = 1;
  private heroXp = 0;
  private nextLevelXp = 68;
  private heroGold = 0;
  private heroSlowTimer = 0;
  private frenzyBuffTimer = 0;

  // 10-Level Whirlwind + 3 Ultimates + 6 Essences + 4 Passives
  private whirlwindEnabled = true;
  private whirlwindLevel = 1;
  private ultimateAwakening: UltimateAwakeningId | null = null;
  private essenceSockets: EssenceSocketState[] = [];
  private passiveRanks: Record<PassiveId, number> = {
    vital_bones: 0,
    fleet_stride: 0,
    soul_magnet: 0,
    execution_edge: 0,
  };
  private pendingModalChoices: Array<() => void> = [];

  // Cooldowns (D = Potion, F = 360° Combat Roll)
  private potionCd = 0;
  private rollCd = 0;

  // Input State (LMB = pure move, RMB/Q = Toggle Whirlwind!)
  private lmbDown = false;
  private cursorWorldX = 0;
  private cursorWorldZ = 0;
  private cursorValid = false;
  private clickTarget: ClickTarget = null;
  private hoveredEnemyId: number | null = null;
  private hoveredDestructId: number | null = null;
  private hoveredShrineId: number | null = null;
  private hoverRing: THREE.Mesh;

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

  // Active Whirlwind & Sub-Skill Timers
  private isChannelingWhirlwind = true;
  private whirlwindTickTimer = 0;
  private whirlwindTickCount = 0;
  private bladeHailTimer = 0;
  private thunderArcTimer = 0;
  private ultimateBoltTimer = 0;
  private flamePatchTickTimer = 0;
  private cryoBlastTimer = 0;
  private windSlipTimer = 0;

  private rollState: { active: boolean; elapsed: number; duration: number; dirX: number; dirZ: number; dustTimer: number } = {
    active: false,
    elapsed: 0,
    duration: 0.38,
    dirX: 0,
    dirZ: 1,
    dustTimer: 0,
  };

  // Camera & Screen Shake
  private camX = 0;
  private camZ = 0;
  private camShake = 0;
  private camPunchX = 0;
  private camPunchZ = 0;
  private camZoom = 1.0;
  private frustumSize = 15.2;
  private viewW = 1280;
  private viewH = 800;

  // Entities, Actor Pooling & Instanced XP Gems
  private enemies: ActiveEnemy[] = [];
  private readonly actorPool = new Map<string, SpawnedActor[]>();
  private projectiles: EnemyProjectile[] = [];
  private heroProjectiles: HeroProjectile[] = [];
  private essences: DroppedEssence[] = [];
  private readonly gems: GroundGem[] = [];
  private gemCursor = 0;
  private readonly gemInstancedMesh: THREE.InstancedMesh;
  private nextEntityId = 1;
  private frameCounter = 0;

  private readonly enemyShotGeo = new THREE.ConeGeometry(0.11, 0.72, 6);
  private readonly boneDaggerGeo = new THREE.ConeGeometry(0.11, 0.78, 5);
  private readonly crystalGeo = new THREE.OctahedronGeometry(0.32, 0);
  private readonly eliteRingGeo = new THREE.RingGeometry(0.97, 1.03, 32);

  // UI Elements
  private uiEl!: HTMLElement;
  private loadingEl!: HTMLElement;
  private titleEl!: HTMLElement;
  private titleArenaGridEl!: HTMLElement;
  private hudEl!: HTMLElement;
  private timerClockEl!: HTMLElement;
  private timerPhaseEl!: HTMLElement;
  private killCountEl!: HTMLElement;
  private wwLevelBadgeEl!: HTMLElement;
  private roomTitleEl!: HTMLElement;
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
  private wwSlotKeyEl!: HTMLElement;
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
    this.eliteRingGeo.rotateX(-Math.PI / 2);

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
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.domElement.className = 'arpg-canvas';
    rootEl.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x060912);
    this.scene.fog = new THREE.Fog(0x080c18, 32.0, 54.0);

    this.camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.5, 130);

    this.hemiLight = new THREE.HemisphereLight(0x4a628a, 0x0d0f18, 0.34);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0x8ca8d8, 0.48);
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

    this.heroLight = new THREE.PointLight(0xffac58, 10.8, 15.2, 1.45);
    this.heroLight.position.set(0, 3.25, 0);
    this.scene.add(this.heroLight);

    const ringGeo = new THREE.RingGeometry(0.68, 0.86, 28);
    ringGeo.rotateX(-Math.PI / 2);
    this.hoverRing = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: 0xe6a83a, transparent: true, opacity: 0.88, depthWrite: false, toneMapped: false }),
    );
    this.hoverRing.visible = false;
    this.hoverRing.position.y = 0.05;
    this.scene.add(this.hoverRing);

    // Pooled Instanced 3D XP Gems & Health Rubies (SINGLE Draw Call for 240 Gems!)
    const gemGeo = new THREE.OctahedronGeometry(0.24, 0);
    gemGeo.scale(0.85, 1.35, 0.85);
    const gemMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.gemInstancedMesh = new THREE.InstancedMesh(gemGeo, gemMat, MAX_GEMS);
    this.gemInstancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.gemInstancedMesh.frustumCulled = false;
    const initColor = new THREE.Color(0x52b8ff);
    for (let i = 0; i < MAX_GEMS; i++) {
      this.gems.push({ active: false, kind: 'xp_sm', x: 0, z: 0, value: 14, magnetized: false, phase: i * 0.4 });
      this.gemDummy.position.set(0, -30, 0);
      this.gemDummy.scale.setScalar(0.001);
      this.gemDummy.updateMatrix();
      this.gemInstancedMesh.setMatrixAt(i, this.gemDummy.matrix);
      this.gemInstancedMesh.setColorAt(i, initColor);
    }
    this.gemInstancedMesh.instanceMatrix.needsUpdate = true;
    if (this.gemInstancedMesh.instanceColor) this.gemInstancedMesh.instanceColor.needsUpdate = true;
    this.scene.add(this.gemInstancedMesh);

    this.fxCanvas = document.createElement('canvas');
    this.fxCanvas.className = 'arpg-fx-canvas';
    rootEl.appendChild(this.fxCanvas);
    this.fxCtx = this.fxCanvas.getContext('2d')!;
    this.floatingText = new FloatingTextLayer(this.fxCanvas);

    this.world = new ChunkedInfiniteWorld(this.scene);
    this.vfx = new ArpgVfx(this.scene);
    this.cyclone = new WhirlwindCyclone3D(this.scene);

    this.buildUi();
    this.input = new InputManager({
      touchZone: this.renderer.domElement,
      joyBaseEl: this.uiEl.querySelector<HTMLElement>('#arpg-joy-base'),
      joyKnobEl: this.uiEl.querySelector<HTMLElement>('#arpg-joy-knob'),
    });
    this.handleResize();
    window.addEventListener('resize', () => this.handleResize());
    this.bindControls();

    this.loop = new GameLoop(
      (dt) => this.fixedUpdate(dt),
      (_alpha, renderDt) => this.renderFrame(renderDt),
    );
    this.loop.start();
    void this.boot();
  }

  private async boot(): Promise<void> {
    await this.assets.preloadCore();
    const biome = getArenaBiome(this.selectedBiomeId);
    this.currentBiome = biome;
    await this.world.initBiome(biome, this.worldSeed);
    this.applyStageLighting(biome.lighting);
    this.spawnTitleDiorama();
    this.renderArenaCards();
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

  private spawnTitleDiorama(): void {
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
    this.heroX = 0;
    this.heroZ = 0;
    this.heroFacing = Math.PI * 0.25;
    this.heroActor.root.position.set(0, 0, 0);
    this.heroActor.root.rotation.y = this.heroFacing;
    this.heroActor.setRollPose(null);
    this.heroActor.play('idle', { loop: true, fade: 0, force: true });
    this.camX = 0;
    this.camZ = 0;
    this.camZoom = 0.76;
    this.updateCameraProjection();
  }

  private handleResize(): void {
    this.viewW = Math.max(320, this.rootEl.clientWidth || window.innerWidth);
    this.viewH = Math.max(320, this.rootEl.clientHeight || window.innerHeight);
    this.renderer.setSize(this.viewW, this.viewH, false);

    const aspect = this.viewW / this.viewH;
    this.frustumSize = aspect < 1 ? Math.max(16.0, 14.0 / aspect) : 15.2;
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
  // Records Persistence
  // =========================================================================
  private readRecords(): Partial<Record<ArenaBiomeId, ArenaRecord>> {
    try {
      const raw = window.localStorage.getItem(RECORDS_STORAGE_KEY);
      if (!raw) return {};
      return JSON.parse(raw) as Partial<Record<ArenaBiomeId, ArenaRecord>>;
    } catch {
      return {};
    }
  }

  private saveRecord(biomeId: ArenaBiomeId, sec: number, kills: number, cleared: boolean): void {
    const all = this.readRecords();
    const prev = all[biomeId];
    all[biomeId] = {
      bestSec: Math.max(prev?.bestSec ?? 0, Math.floor(sec)),
      bestKills: Math.max(prev?.bestKills ?? 0, kills),
      cleared: Boolean(prev?.cleared || cleared),
    };
    try {
      window.localStorage.setItem(RECORDS_STORAGE_KEY, JSON.stringify(all));
    } catch {
      // Ignore storage errors
    }
  }

  private formatClock(sec: number): string {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m.toString().padStart(2, '0')}:${r.toString().padStart(2, '0')}`;
  }

  // =========================================================================
  // Focused Survivors Gothic UI + Arena Selector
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
        <div class="loading-text">AWAKENING THE HORDE...</div>
      </div>

      <section class="arpg-title" id="arpg-title" hidden>
        <div class="title-top">
          <img class="title-crest" src="/assets/arpg/ui/icon-crest.png" alt="" />
          <span class="title-kicker">3D HORDE SURVIVORS · DUAL-AXE WHIRLWIND EVOLUTION</span>
          <h1 class="title-logo">NOBODY</h1>
          <div class="title-divider"></div>
          <div class="title-sub">끝없이 펼쳐지는 3D 전장 · 10단계 휠윈드 진화로 대군을 베어넘겨라</div>
        </div>

        <div class="arena-select-grid" id="arpg-arena-grid"></div>

        <div class="title-bottom">
          <div class="title-key-hint soul-panel">
            <span><b>좌클릭 / WASD</b> 이동 · 질주</span>
            <span><b>우클릭 / Q</b> 휠윈드 ON/OFF (토글 꺼서 질주 회피)</span>
            <span><b>D</b> 영혼 회복</span>
            <span><b>F</b> 360° 무적 구르기</span>
          </div>
          <button type="button" class="play-cta" id="arpg-start-btn">출격 (10분 생존)</button>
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

        <div class="hud-top-center">
          <div class="survivors-timer-box soul-panel" id="arpg-timer-box">
            <div class="timer-main-row">
              <span class="timer-clock" id="arpg-timer-clock">00:00</span>
              <span class="timer-cap" id="arpg-timer-phase">1단계 · 선봉 척후대</span>
            </div>
            <div class="timer-sub-row">
              <span id="arpg-kill-count">☠ 0</span>
              <span class="timer-dot">·</span>
              <span id="arpg-ww-lvl">휠윈드 Lv.1/10</span>
            </div>
          </div>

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
        </div>

        <div class="hud-tr">
          <button type="button" class="minimap-room soul-panel" id="arpg-room-title" title="전장 정보">저주받은 황야</button>
          <div class="minimap-compass">
            <canvas class="minimap" id="arpg-minimap" width="104" height="104" aria-label="레이더 지도"></canvas>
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
            <div class="hp-orb-text"><span id="arpg-hp-num">${HERO_BASE_STATS.maxHp}</span><small>HP</small></div>
          </button>

          <div class="skill-dock soul-panel" id="arpg-skill-dock">
            <button type="button" class="mob-ww-drawer-btn soul-panel" id="arpg-ww-mob-btn" aria-label="적용된 휠윈드 강화 보기">강화 <b id="arpg-ww-mob-count">0/6</b></button>
            <button type="button" class="skill-slot primary-slot active-ch" id="arpg-slot-ww" aria-label="쌍도끼 휠윈드 토글">
              <img class="slot-art" src="/assets/arpg/ui/icon-q.png" alt="쌍도끼 휠윈드" />
              <span class="slot-key" id="arpg-ww-key-tag">ON</span>
            </button>

            <div class="dock-sep"></div>

            <button type="button" class="skill-slot" id="arpg-slot-d" aria-label="영혼 회복">
              <img class="slot-art" src="/assets/arpg/ui/icon-d.png" alt="영혼 회복" />
              <span class="slot-key">D</span>
              <span class="slot-cd-mask" id="arpg-d-mask"></span>
              <span class="slot-cd-text" id="arpg-d-cd"></span>
            </button>

            <button type="button" class="skill-slot" id="arpg-slot-f" aria-label="360° 구르기">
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
    this.titleArenaGridEl = this.uiEl.querySelector('#arpg-arena-grid')!;
    this.hudEl = this.uiEl.querySelector('#arpg-hud')!;
    this.timerClockEl = this.uiEl.querySelector('#arpg-timer-clock')!;
    this.timerPhaseEl = this.uiEl.querySelector('#arpg-timer-phase')!;
    this.killCountEl = this.uiEl.querySelector('#arpg-kill-count')!;
    this.wwLevelBadgeEl = this.uiEl.querySelector('#arpg-ww-lvl')!;
    this.roomTitleEl = this.uiEl.querySelector('#arpg-room-title')!;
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
    this.wwSlotKeyEl = this.uiEl.querySelector('#arpg-ww-key-tag')!;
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

    this.uiEl.querySelector<HTMLButtonElement>('#arpg-ww-mob-btn')!.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.audio.ensureUnlocked();
      this.audio.playUiClick();
      this.toggleInspectPopup('ww', this.wwSlotBtn);
    });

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

    // 2.A: Mobile tap toggles Whirlwind ON/OFF; Desktop click inspects WW popup (RMB/Q toggles on PC!)
    this.wwSlotBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.audio.ensureUnlocked();
      if (e.pointerType !== 'mouse') {
        e.preventDefault();
        this.toggleWhirlwind();
      }
    });
    this.wwSlotBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if ((e as PointerEvent).pointerType && (e as PointerEvent).pointerType !== 'mouse') return;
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

    this.uiEl.querySelector('#arpg-start-btn')!.addEventListener('click', () => {
      this.audio.ensureUnlocked();
      this.audio.playUiClick();
      void this.startRun(this.selectedBiomeId, true);
    });

    this.roomTitleEl.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.mode !== 'play') return;
      this.audio.playUiClick();
      this.openArenaInfoModal();
    });

    this.muteBtnEl.addEventListener('click', () => {
      const m = this.audio.toggleMute();
      this.muteBtnEl.innerHTML = m ? MUTE_ICON_OFF : MUTE_ICON_ON;
    });

    this.uiEl.querySelector('#arpg-reset-btn')!.addEventListener('click', () => {
      this.audio.playUiClick();
      this.openRestartMenuModal();
    });
  }

  private renderArenaCards(): void {
    const records = this.readRecords();
    this.titleArenaGridEl.innerHTML = ARENA_BIOMES.map((b) => {
      const selected = b.id === this.selectedBiomeId;
      const rec = records[b.id];
      const recStr = rec
        ? rec.cleared
          ? `★ 클리어 · 최다 ${rec.bestKills}킬`
          : `최고 ${this.formatClock(rec.bestSec)}`
        : '미도전';
      return `
        <button type="button" class="arena-card soul-panel ${selected ? 'is-selected' : ''}" data-biome-id="${b.id}">
          <div class="arena-top">
            <span class="arena-stars">${b.stars}</span>
            <span class="arena-rec ${rec?.cleared ? 'is-cleared' : ''}">${recStr}</span>
          </div>
          <strong>${b.name}</strong>
          <span>${b.subtitle}</span>
        </button>
      `;
    }).join('');

    this.titleArenaGridEl.querySelectorAll<HTMLButtonElement>('[data-biome-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.biomeId as ArenaBiomeId;
        if (id === this.selectedBiomeId) return;
        this.audio.ensureUnlocked();
        this.audio.playUiClick();
        this.selectedBiomeId = id;
        this.renderArenaCards();
        const biome = getArenaBiome(id);
        this.currentBiome = biome;
        this.applyStageLighting(biome.lighting);
        void this.world.initBiome(biome, this.worldSeed);
      });
    });
  }

  private bindControls(): void {
    const canvas = this.renderer.domElement;
    const blockContext = (e: Event) => e.preventDefault();
    document.addEventListener('contextmenu', blockContext, { capture: true });
    window.addEventListener('contextmenu', blockContext);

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
        this.lmbDown = (e.buttons & 1) !== 0;
      }
    });

    canvas.addEventListener('mousedown', (e) => {
      if (this.mode !== 'play') return;
      this.closeInspectPopup();
      this.audio.ensureUnlocked();
      this.updateCursorRaycast(e.clientX, e.clientY);

      if (e.button === 0) {
        this.lmbDown = true;
        this.handleLeftClickAction();
      } else if (e.button === 2) {
        // 2.A: Right-Click toggles Whirlwind ON <-> OFF!
        this.toggleWhirlwind();
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.lmbDown = false;
    });

    window.addEventListener('blur', () => {
      this.lmbDown = false;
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
      } else if (e.code === 'KeyQ' && !e.repeat) {
        this.closeInspectPopup();
        this.toggleWhirlwind();
      } else if (e.code === 'KeyD' && !e.repeat) {
        this.castPotion();
      } else if (e.code === 'KeyF' && !e.repeat) {
        this.castRoll();
      }
    });
  }

  private toggleWhirlwind(): void {
    this.whirlwindEnabled = !this.whirlwindEnabled;
    this.destructChop.active = false;
    this.audio.playUiClick();
    this.wwSlotKeyEl.textContent = this.whirlwindEnabled ? 'ON' : 'OFF';
    this.spawnLabel(
      this.whirlwindEnabled ? '휠윈드 가동' : '질주 모드 (이속 100%)',
      this.heroX,
      2.2,
      this.heroZ,
      this.whirlwindEnabled ? '#ffd262' : '#7ef2a0',
      1.05,
    );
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
    this.hoveredShrineId = null;
    if (!this.cursorValid) return;

    let bestS = 2.0;
    for (const s of this.world.getActiveShrines()) {
      const dist = Math.hypot(s.x - this.cursorWorldX, s.z - this.cursorWorldZ);
      if (dist < 2.0 && dist < bestS) {
        bestS = dist;
        this.hoveredShrineId = s.id;
      }
    }

    let bestD = 1.25;
    for (const d of this.world.getActiveDestructibles()) {
      this.tmpVecA.set(d.x, 0.55, d.z);
      const rayDist = Math.sqrt(this.raycaster.ray.distanceSqToPoint(this.tmpVecA));
      const floorDist = Math.hypot(d.x - this.cursorWorldX, d.z - this.cursorWorldZ);
      const dist = Math.min(rayDist, floorDist);
      if (dist < d.radius + 0.65 && dist < bestD) {
        bestD = dist;
        this.hoveredDestructId = d.id;
      }
    }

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
    if (this.hoveredShrineId !== null) {
      this.clickTarget = { kind: 'shrine', id: this.hoveredShrineId };
      return;
    }
    if (this.hoveredDestructId !== null) {
      this.clickTarget = { kind: 'destruct', id: this.hoveredDestructId };
      return;
    }
    for (const es of this.essences) {
      if (Math.hypot(es.x - this.cursorWorldX, es.z - this.cursorWorldZ) < 1.35) {
        this.clickTarget = { kind: 'essence', id: es.id };
        return;
      }
    }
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
  // Survivors Run Start / Reset & Actor Pooling
  // =========================================================================
  private async startRun(biomeId: ArenaBiomeId, freshSeed = true): Promise<void> {
    if (this.isStartingRun) return;
    this.isStartingRun = true;
    try {
      this.clearRunEntities();
      if (freshSeed) {
        this.worldSeed = ((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0) || 2026;
      }
      this.selectedBiomeId = biomeId;
      this.currentBiome = getArenaBiome(biomeId);

      this.titleEl.hidden = true;
      this.modalEl.hidden = true;
      this.hudEl.hidden = false;
      this.audio.startAmbience();

      await this.world.initBiome(this.currentBiome, this.worldSeed);
      this.applyStageLighting(this.currentBiome.lighting);

      this.spawnTitleDiorama();

      this.runElapsed = 0;
      this.endlessMode = false;
      this.bossSpawned = false;
      this.killCount = 0;
      this.nextEliteMilestone = 120;
      this.nextEndlessEliteSec = SURVIVAL_DURATION_SEC + 90;
      this.spawnAccumTimer = 0.25;
      this.pendingLevelUps = 0;

      this.whirlwindEnabled = true;
      this.isChannelingWhirlwind = true;
      this.whirlwindLevel = 1;
      this.ultimateAwakening = null;
      this.essenceSockets = [];
      this.passiveRanks = { vital_bones: 0, fleet_stride: 0, soul_magnet: 0, execution_edge: 0 };

      this.heroLevel = 1;
      this.heroXp = 0;
      this.nextLevelXp = this.computeNextLevelXp(1);
      this.heroMaxHp = this.getAutoMaxHp();
      this.heroHp = this.heroMaxHp;
      this.heroGold = 0;
      this.heroSlowTimer = 0;
      this.frenzyBuffTimer = 0;

      this.potionCd = 0;
      this.rollCd = 0;
      this.destructChop.active = false;
      this.rollState.active = false;
      this.lmbDown = false;
      this.whirlwindTickCount = 0;
      this.clickTarget = null;
      this.hurtGrace = 0.8;
      this.elapsed = 0;

      // Spawn immediate initial scouting pack around edges so action starts within seconds!
      const initPhase = getWavePhase(0, this.currentBiome);
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + Math.random() * 0.4;
        const dist = 12.5 + Math.random() * 3.5;
        this.spawnWaveEnemy('footman', this.heroX + Math.cos(ang) * dist, this.heroZ + Math.sin(ang) * dist, {
          hpMult: initPhase.hpMult,
          dmgMult: initPhase.dmgMult,
          speedMult: initPhase.speedMult,
        });
      }

      this.camX = 0;
      this.camZ = 0;
      this.camZoom = 1.0;
      this.updateCameraProjection();

      this.roomTitleEl.textContent = this.currentBiome.name;
      this.wwSlotKeyEl.textContent = 'ON';
      this.closeInspectPopup();
      this.renderEssenceRack();
      this.refreshTierBadge();
      this.drawMinimap();

      const isTouchView = window.matchMedia('(pointer: coarse), (max-width: 860px)').matches;
      this.showBanner(
        this.currentBiome.name,
        isTouchView
          ? '드래그 이동 · 좌하단 버튼 휠윈드 토글 · 10분 생존!'
          : '좌클릭 이동 · 우클릭/Q 휠윈드 ON/OFF · 10분 생존!',
      );
      this.mode = 'play';
    } finally {
      this.isStartingRun = false;
    }
  }

  private clearRunEntities(): void {
    for (const e of this.enemies) {
      this.scene.remove(e.actor.root);
      if (e.auraRing) {
        this.scene.remove(e.auraRing);
        (e.auraRing.material as THREE.Material).dispose();
      }
      this.recycleEnemyActor(e);
    }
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

    for (let i = 0; i < MAX_GEMS; i++) {
      this.gems[i].active = false;
    }
    this.syncGemInstancedMesh();

    this.targetPlateEl.hidden = true;
    this.vfx.clearBladeTrail();
    this.floatingText.reset();
  }

  private getEnemyPoolKey(arch: EnemyArchetype, castShadow: boolean): string {
    return `${arch.model}::${arch.paletteId}::${arch.rightWeapon}::${arch.leftWeapon ?? ''}::${castShadow ? 1 : 0}`;
  }

  private acquireEnemyActor(arch: EnemyArchetype, castShadow: boolean): { actor: SpawnedActor; poolKey: string } {
    const poolKey = this.getEnemyPoolKey(arch, castShadow);
    const list = this.actorPool.get(poolKey);
    if (list && list.length > 0) {
      const actor = list.pop()!;
      actor.root.scale.setScalar(arch.scale);
      actor.setRollPose(null);
      actor.play('idle', { loop: true, fade: 0, force: true });
      actor.update(0.016);
      return { actor, poolKey };
    }
    const actor = this.assets.spawnActor({
      model: arch.model,
      paletteId: arch.paletteId,
      scale: arch.scale,
      hideParts: arch.hideParts,
      rightWeapon: arch.rightWeapon,
      leftWeapon: arch.leftWeapon,
      castShadow,
    });
    return { actor, poolKey };
  }

  private recycleEnemyActor(e: ActiveEnemy): void {
    let list = this.actorPool.get(e.poolKey);
    if (!list) {
      list = [];
      this.actorPool.set(e.poolKey, list);
    }
    if (list.length < 24) {
      list.push(e.actor);
    }
  }

  // =========================================================================
  // 10-Level Whirlwind Stats, 3 Ultimates, 6 Essences & 4 Passives
  // =========================================================================
  private computeNextLevelXp(lv: number): number {
    return Math.round(42 + lv * 26 + lv * lv * 4.5);
  }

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

  private getAutoMaxHp(): number {
    return HERO_BASE_STATS.maxHp + (this.heroLevel - 1) * 18 + this.passiveRanks.vital_bones * 42;
  }

  private getAutoDefense(): number {
    return Math.min(0.32, (this.heroLevel - 1) * 0.02);
  }

  private getAutoMoveSpeed(): number {
    const frenzy = this.frenzyBuffTimer > 0 ? 1.18 : 1.0;
    const slow = this.heroSlowTimer > 0 ? 0.74 : 1.0;
    return Math.min(7.8, HERO_BASE_STATS.moveSpeed * (1 + this.passiveRanks.fleet_stride * 0.11) * frenzy * slow);
  }

  private getBaseDamage(): number {
    return HERO_DUAL_AXE_LOADOUT.baseDamage * (1 + this.passiveRanks.execution_edge * 0.18 + (this.heroLevel - 1) * 0.05);
  }

  private getRollCooldown(): number {
    return Math.max(0.85, HERO_BASE_STATS.rollCooldown * Math.pow(0.9, this.passiveRanks.fleet_stride));
  }

  private getWhirlwindStats(): WhirlwindComputedStats {
    const core = WHIRLWIND_CORE_LEVELS[Math.max(0, Math.min(9, this.whirlwindLevel - 1))];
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

    let radiusMult = (core.radius / HERO_DUAL_AXE_LOADOUT.baseRange) * (1.0 + [0, 0.14, 0.28, 0.44][rColossal]);
    if (this.ultimateAwakening === 'iron_cataclysm') radiusMult *= 1.26;

    let spinRateMult = core.spinRateMult * (1.0 + [0, 0.18, 0.34, 0.52][rGale]);
    if (this.ultimateAwakening === 'thundergod') spinRateMult *= 1.22;
    if (this.frenzyBuffTimer > 0) spinRateMult *= 1.45;

    const moveSpeedMult = core.moveSpeedMult * (1.0 + [0, 0.14, 0.26, 0.4][rWind]);

    let dmgMult = core.dmgMult * (1.0 + [0, 0.22, 0.4, 0.62][rCrush] + [0, 0.14, 0.26, 0.38][rShatter]);
    if (rVoid >= 3) dmgMult += 0.18;
    if (duoIds.has('duo_iron_shatter')) dmgMult += 0.2;

    const tickInterval = Math.max(0.068, core.tickInterval / (this.frenzyBuffTimer > 0 ? 1.35 : 1 + [0, 0.12, 0.22, 0.34][rGale]));
    const critBonus =
      core.critBonus +
      [0, 0.05, 0.1, 0.15][rGale] +
      this.passiveRanks.execution_edge * 0.04 +
      (this.frenzyBuffTimer > 0 ? 0.25 : 0);
    const critDmgMult = duoIds.has('duo_crimson_hurricane') ? 2.05 : 1.75;

    const damageReduction = [0, 0.16, 0.26, 0.38][rIron];
    const shieldPierce = rShatter > 0 ? 1.0 : core.level >= 5 ? 0.5 : 0;
    let executeThreshold = [0, 0.12, 0.17, 0.22][rShatter];
    if (this.ultimateAwakening === 'bloodstorm') executeThreshold = Math.max(executeThreshold, 0.22);

    const projBlock = this.ultimateAwakening === 'iron_cataclysm' ? 0.78 : core.projBlock;
    const projDodge = [0, 0.16, 0.28, 0.4][rWind];
    let leechPerHit = [0, 1.5, 2.8, 4.2][rBlood] * (duoIds.has('duo_crimson_hurricane') ? 1.4 : 1.0);
    if (this.ultimateAwakening === 'bloodstorm') leechPerHit += 4.5;
    const thornsDmg = [0, 18, 30, 45][rIron] * (duoIds.has('duo_iron_shatter') ? 2.0 : 1.0);

    // Visual evolution stage comes strictly from Core Breakthroughs (Lv.1->10) so storm grows dramatically!
    const visualStage = core.visualStage;

    return {
      whirlwindLevel: this.whirlwindLevel,
      evolutionPower: Math.max(visualStage * 2, evolutionPower),
      visualStage,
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
      projBlock,
      projDodge,
      leechPerHit,
      thornsDmg,
      activeDuos,
      visuals: {
        evolutionPower: Math.max(visualStage === 0 ? 0 : visualStage * 2 + 1, evolutionPower),
        radiusMult,
        spinRateMult,
        lightning: rThunder > 0 || this.ultimateAwakening === 'thundergod',
        flameTrail: rInferno > 0,
        frost: rRime > 0,
        gravity: rVoid > 0,
        boneDaggers: rBlade > 0,
        ironBulwark: rIron > 0 || this.ultimateAwakening === 'iron_cataclysm',
        bloodLeech: rBlood > 0 || this.ultimateAwakening === 'bloodstorm',
        windstrider: rWind > 0 || core.level >= 3,
        shatterSteel: rShatter > 0 || core.level >= 5,
        baseWeaponHex:
          this.ultimateAwakening === 'bloodstorm'
            ? 0xff4654
            : this.ultimateAwakening === 'thundergod'
              ? 0x68ebff
              : this.ultimateAwakening === 'iron_cataclysm'
                ? 0xf4c45c
                : 0xdbe2ec,
      },
    };
  }

  private getTrailColor(stats: WhirlwindComputedStats): number {
    if (this.ultimateAwakening === 'bloodstorm') return 0xe83246;
    if (this.ultimateAwakening === 'thundergod') return 0x62ebff;
    if (this.ultimateAwakening === 'iron_cataclysm') return 0xf0be54;
    const v = stats.visuals;
    if (v.flameTrail) return 0xff6e30;
    if (v.lightning) return 0x6ceeff;
    if (v.frost) return 0x7ad8ff;
    if (v.gravity) return 0xb478ff;
    if (v.bloodLeech) return 0xe03244;
    return 0xdce4ee;
  }

  // =========================================================================
  // Level-Up Draft (10-Level Core + Lv.10 Ultimate + 6 Essences + 4 Passives)
  // =========================================================================
  private openLevelUpDraftModal(): void {
    if (this.mode !== 'play') return;

    // Special Dedicated Lv.10 Ultimate Awakening Draft!
    if (this.whirlwindLevel === 9 && !this.ultimateAwakening) {
      const ults = Object.values(ULTIMATE_AWAKENINGS);
      this.enterDraftModalState();
      const cardsHtml = ults
        .map(
          (u, idx) => `
          <button type="button" class="draft-card" data-draft-idx="${idx}" style="--card-col:${u.accentHex}">
            <img src="${u.iconUrl}" alt="${u.name}" />
            <span class="draft-tag">[${idx + 1}] 휠윈드 Lv.10 궁극 각성</span>
            <strong>${u.name}</strong>
            <span class="draft-desc">${u.desc}</span>
            <span class="draft-synergy">${u.tag}</span>
          </button>
        `,
        )
        .join('');

      this.modalEl.hidden = false;
      this.modalEl.innerHTML = `
        <div class="modal-card soul-panel">
          <div class="modal-kicker" style="color:#ffd262">WHIRLWIND LV.10 · ULTIMATE AWAKENING</div>
          <h2>휠윈드 최종 궁극 각성</h2>
          <p>쌍도끼 휠윈드가 Lv.10 정점에 도달했습니다. 폭풍의 군주 형태를 선택하세요.</p>
          <div class="draft-grid">${cardsHtml}</div>
        </div>
      `;
      this.pendingModalChoices = ults.map((u) => () => this.applyUltimateChoice(u.id));
      this.wireModalDraftClicks();
      return;
    }

    type DraftOption =
      | { kind: 'ww'; nextLv: number }
      | { kind: 'essence'; id: EssenceId }
      | { kind: 'passive'; id: PassiveId };

    const options: DraftOption[] = [];

    if (this.whirlwindLevel < 9) {
      options.push({ kind: 'ww', nextLv: this.whirlwindLevel + 1 });
    }

    const socketsFull = this.essenceSockets.length >= 6;
    const validEssences = Object.values(ESSENCE_POOL)
      .filter((e) => {
        const r = this.getEssenceRank(e.id);
        return r < e.maxRank && !(socketsFull && r === 0);
      })
      .sort(() => Math.random() - 0.5);

    const validPassives = Object.values(SURVIVOR_PASSIVES)
      .filter((p) => this.passiveRanks[p.id] < p.maxRank)
      .sort(() => Math.random() - 0.5);

    if (validEssences.length > 0) {
      options.push({ kind: 'essence', id: validEssences[0].id });
    }
    if (validPassives.length > 0 && options.length < 3) {
      options.push({ kind: 'passive', id: validPassives[0].id });
    }
    for (let i = 1; i < validEssences.length && options.length < 3; i++) {
      options.push({ kind: 'essence', id: validEssences[i].id });
    }
    for (let i = 1; i < validPassives.length && options.length < 3; i++) {
      options.push({ kind: 'passive', id: validPassives[i].id });
    }

    if (options.length === 0) {
      this.heroGold += 60;
      this.heroHp = Math.min(this.heroMaxHp, this.heroHp + 55);
      this.spawnLabel('완전 각성! +55 HP', this.heroX, 2.35, this.heroZ, '#f2c744', 1.15);
      this.processNextQueuedLevelUp();
      return;
    }

    this.enterDraftModalState();
    const cardsHtml = options
      .map((opt, idx) => {
        if (opt.kind === 'ww') {
          const spec = WHIRLWIND_CORE_LEVELS[opt.nextLv - 1];
          const badge = spec.breakthrough ? `핵심 돌파 Lv.${opt.nextLv}/10` : `코어 진화 Lv.${opt.nextLv}/10`;
          return `
            <button type="button" class="draft-card" data-draft-idx="${idx}" style="--card-col:#f0b84c">
              <img src="/assets/arpg/ui/icon-q.png" alt="휠윈드 Lv.${opt.nextLv}" />
              <span class="draft-tag">[${idx + 1}] ${badge}</span>
              <strong>휠윈드 · ${spec.name}</strong>
              <span class="draft-desc">${spec.summary}</span>
            </button>
          `;
        }
        if (opt.kind === 'essence') {
          const def = ESSENCE_POOL[opt.id];
          const cur = this.getEssenceRank(def.id);
          const next = cur + 1;
          const badge = cur > 0 ? `정수 강화 ${'★'.repeat(cur)}→${'★'.repeat(next)}` : `신규 부가 효과 · ${def.shortTag}`;
          return `
            <button type="button" class="draft-card" data-draft-idx="${idx}" style="--card-col:${def.accentHex}">
              <img src="${def.iconUrl}" alt="${def.name}" />
              <span class="draft-tag">[${idx + 1}] ${badge}</span>
              <strong>${def.name}</strong>
              <span class="draft-desc">${def.rankDesc[next - 1]}</span>
            </button>
          `;
        }
        const pDef = SURVIVOR_PASSIVES[opt.id];
        const cur = this.passiveRanks[opt.id];
        return `
          <button type="button" class="draft-card" data-draft-idx="${idx}" style="--card-col:${pDef.accentHex}">
            <img src="${pDef.iconUrl}" alt="${pDef.name}" />
            <span class="draft-tag">[${idx + 1}] 전투 특성 Lv.${cur + 1}/${pDef.maxRank}</span>
            <strong>${pDef.name}</strong>
            <span class="draft-desc">${pDef.descPerRank}</span>
          </button>
        `;
      })
      .join('');

    this.modalEl.hidden = false;
    this.modalEl.innerHTML = `
      <div class="modal-card soul-panel">
        <div class="modal-kicker">LEVEL ${this.heroLevel} · WHIRLWIND EVOLUTION</div>
        <h2>전투 진화 선택</h2>
        <p>휠윈드 본체 레벨, 부가 특수 효과, 또는 생존 특성을 강화하세요.</p>
        <div class="draft-grid">${cardsHtml}</div>
      </div>
    `;

    this.pendingModalChoices = options.map((opt) => () => {
      if (opt.kind === 'ww') this.applyWhirlwindCoreLevelUp(opt.nextLv);
      else if (opt.kind === 'essence') this.applyEssenceChoice(opt.id);
      else this.applyPassiveChoice(opt.id);
    });
    this.wireModalDraftClicks();
  }

  private enterDraftModalState(): void {
    this.mode = 'modal';
    this.closeInspectPopup();
    this.audio.updateWhirlwindAudio(false, 1, 0);
    this.lmbDown = false;
    this.destructChop.active = false;
    this.clickTarget = null;
  }

  private wireModalDraftClicks(): void {
    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-draft-idx]').forEach((btn) => {
      const idx = Number(btn.dataset.draftIdx);
      btn.addEventListener('click', () => {
        if (this.pendingModalChoices[idx]) this.pendingModalChoices[idx]();
      });
    });
  }

  private finishModalChoice(): void {
    this.pendingModalChoices = [];
    this.modalEl.hidden = true;
    this.mode = 'play';
    this.renderEssenceRack();
    this.refreshTierBadge();
    this.processNextQueuedLevelUp();
  }

  private processNextQueuedLevelUp(): void {
    if (this.pendingLevelUps > 0 && this.mode === 'play') {
      this.pendingLevelUps--;
      this.openLevelUpDraftModal();
    }
  }

  private applyWhirlwindCoreLevelUp(nextLv: number): void {
    this.whirlwindLevel = Math.min(10, nextLv);
    const spec = WHIRLWIND_CORE_LEVELS[this.whirlwindLevel - 1];
    this.audio.playEssenceChime(Boolean(spec.breakthrough));
    this.vfx.emitNova(this.heroX, this.heroZ, 3.2, 0xffbe52, 0xffffff);
    this.spawnLabel(`휠윈드 Lv.${this.whirlwindLevel} · ${spec.name}!`, this.heroX, 2.65, this.heroZ, '#ffd86e', 1.28);
    this.finishModalChoice();
  }

  private applyUltimateChoice(id: UltimateAwakeningId): void {
    this.whirlwindLevel = 10;
    this.ultimateAwakening = id;
    const def = ULTIMATE_AWAKENINGS[id];
    const col = parseInt(def.accentHex.replace('#', ''), 16);
    this.audio.playEssenceChime(true);
    this.vfx.emitNova(this.heroX, this.heroZ, 4.4, col, 0xffffff);
    this.addCameraPunch(0, 0, 0.55);
    this.showBanner(`궁극 각성 · ${def.name}`, def.tag);
    this.finishModalChoice();
  }

  private applyPassiveChoice(id: PassiveId): void {
    const def = SURVIVOR_PASSIVES[id];
    this.passiveRanks[id] = Math.min(def.maxRank, this.passiveRanks[id] + 1);
    this.heroMaxHp = this.getAutoMaxHp();
    if (id === 'vital_bones') {
      this.heroHp = Math.min(this.heroMaxHp, this.heroHp + 42);
    }
    this.audio.playPotionHeal();
    const col = parseInt(def.accentHex.replace('#', ''), 16);
    this.vfx.emitNova(this.heroX, this.heroZ, 2.6, col, 0xffffff);
    this.spawnLabel(`${def.name} Lv.${this.passiveRanks[id]}`, this.heroX, 2.55, this.heroZ, def.accentHex, 1.2);
    this.finishModalChoice();
  }

  private openEssenceDraftModal(family: DnaFamily): void {
    const familyEssences = Object.values(ESSENCE_POOL).filter((e) => e.family === family);
    const socketsFull = this.essenceSockets.length >= 6;
    let candidates = familyEssences.filter((e) => {
      const rank = this.getEssenceRank(e.id);
      return rank < e.maxRank && !(socketsFull && rank === 0);
    });
    if (candidates.length === 0) {
      candidates = Object.values(ESSENCE_POOL).filter((e) => {
        const rank = this.getEssenceRank(e.id);
        return rank < e.maxRank && !(socketsFull && rank === 0);
      });
    }
    if (candidates.length === 0) {
      this.heroGold += 50;
      this.heroHp = Math.min(this.heroMaxHp, this.heroHp + 45);
      this.spawnLabel('정수 포화! +45 HP', this.heroX, 2.35, this.heroZ, '#f2c744', 1.15);
      return;
    }

    const shuffled = [...candidates].sort(() => Math.random() - 0.5).slice(0, 3);
    const meta = DNA_FAMILY_META[family];
    this.enterDraftModalState();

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
        <div class="modal-kicker" style="color:${meta.colorHex}">${meta.label} 각인</div>
        <h2>정예 정수 흡수</h2>
        <p>정예나 황금 상자에서 추출한 부가 특수 효과를 휠윈드에 각인합니다.</p>
        <div class="draft-grid">${cardsHtml}</div>
      </div>
    `;
    this.pendingModalChoices = shuffled.map((def) => () => this.applyEssenceChoice(def.id));
    this.wireModalDraftClicks();
  }

  private applyEssenceChoice(id: EssenceId): void {
    const def = ESSENCE_POOL[id];
    const existing = this.essenceSockets.find((s) => s.id === id);
    if (existing) {
      existing.rank = Math.min(def.maxRank, existing.rank + 1);
    } else if (this.essenceSockets.length < 6) {
      this.essenceSockets.push({ id, rank: 1 });
    }
    this.audio.playEssenceChime(true);
    const accentNum = parseInt(def.accentHex.replace('#', ''), 16);
    this.vfx.emitNova(this.heroX, this.heroZ, 2.8, accentNum, 0xffffff);
    this.spawnLabel(`${def.name} 각인!`, this.heroX, 2.55, this.heroZ, def.accentHex, 1.24);
    this.finishModalChoice();
  }

  // =========================================================================
  // Essence Rack, Inspection Popups & Badges
  // =========================================================================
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
    const core = WHIRLWIND_CORE_LEVELS[Math.max(0, Math.min(9, this.whirlwindLevel - 1))];
    let accent = '#c6a568';
    let bodyHtml = '';

    if (this.activeInspect === 'ww') {
      accent = this.ultimateAwakening ? ULTIMATE_AWAKENINGS[this.ultimateAwakening].accentHex : '#f0b84c';
      const tickDmg = Math.max(5, Math.round(this.getBaseDamage() * 0.38 * stats.dmgMult));
      const critChancePct = Math.round((HERO_DUAL_AXE_LOADOUT.baseCrit + stats.critBonus) * 100);
      const hitsPerSec = 1 / stats.tickInterval;
      const avgMult = 1 + (critChancePct / 100) * (stats.critDmgMult - 1);
      const estDps = Math.round(tickDmg * hitsPerSec * avgMult);
      const rpmPct = Math.round(stats.spinRateMult * 100);
      const movePct = Math.round(stats.moveSpeedMult * 100);
      const ultName = this.ultimateAwakening ? ` · ${ULTIMATE_AWAKENINGS[this.ultimateAwakening].name}` : '';

      const essRows =
        this.essenceSockets.length === 0
          ? `<div class="pop-essence-row"><b style="color:var(--bone-dim)">적용된 정수 없음</b><span>레벨업 · 정예 · 상자에서 획득</span></div>`
          : this.essenceSockets
              .map((s) => {
                const def = ESSENCE_POOL[s.id];
                return `<div class="pop-essence-row"><b style="color:${def.accentHex}">${def.name} ${'★'.repeat(s.rank)}</b><span>${def.shortTag}</span></div>`;
              })
              .join('');

      bodyHtml = `
        <div class="pop-head">
          <img class="pop-icon" src="/assets/arpg/ui/icon-q.png" alt="쌍도끼 휠윈드" />
          <div class="pop-title-col">
            <div class="pop-kicker">주력 스킬 Lv.${this.whirlwindLevel}/10${ultName}</div>
            <div class="pop-title">쌍도끼 휠윈드 · ${core.name}</div>
            <div class="pop-sub">${core.summary}</div>
          </div>
          <button type="button" class="pop-close" id="arpg-pop-close" aria-label="닫기">×</button>
        </div>
        <div class="pop-stats">
          <div class="pop-stat-box"><span class="pop-stat-label">타격당 피해 (치명 시)</span><span class="pop-stat-val">${tickDmg} (${Math.round(tickDmg * stats.critDmgMult)})</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">초당 타격 / 예상 DPS</span><span class="pop-stat-val">${hitsPerSec.toFixed(1)}회 · ${estDps}</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">회전 반경 / 투사체 상쇄</span><span class="pop-stat-val">${stats.radius.toFixed(2)}m · ${Math.round(stats.projBlock * 100)}%</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">치명타 / 회전 속도</span><span class="pop-stat-val">${critChancePct}% · ${rpmPct}%</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">회전 중 이동속도</span><span class="pop-stat-val">${movePct}%</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">적중 흡혈 / 피해감소</span><span class="pop-stat-val">+${stats.leechPerHit.toFixed(1)} HP · ${Math.round(stats.damageReduction * 100)}%</span></div>
        </div>
        <div class="pop-section-title">적용 중인 부가 효과 (${this.essenceSockets.length}/6)</div>
        <div class="pop-essence-list">${essRows}</div>
      `;
    } else if (this.activeInspect === 'd') {
      accent = '#e34852';
      const healAmt = Math.round(this.heroMaxHp * 0.45);
      bodyHtml = `
        <div class="pop-head">
          <img class="pop-icon" src="/assets/arpg/ui/icon-d.png" alt="영혼 회복" />
          <div class="pop-title-col">
            <div class="pop-kicker">생존 스킬 · 단축키 [D]</div>
            <div class="pop-title">영혼 회복 물약</div>
            <div class="pop-sub">${this.potionCd > 0 ? `대기 중 (${this.potionCd.toFixed(1)}초)` : '사용 가능'}</div>
          </div>
          <button type="button" class="pop-close" id="arpg-pop-close" aria-label="닫기">×</button>
        </div>
        <div class="pop-stats">
          <div class="pop-stat-box"><span class="pop-stat-label">즉시 회복량</span><span class="pop-stat-val">+${healAmt} HP (45%)</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">재사용 대기시간</span><span class="pop-stat-val">${HERO_BASE_STATS.potionCooldown.toFixed(1)}초</span></div>
        </div>
      `;
    } else if (this.activeInspect === 'f') {
      accent = '#e8c468';
      bodyHtml = `
        <div class="pop-head">
          <img class="pop-icon" src="/assets/arpg/ui/icon-f.png" alt="360° 구르기" />
          <div class="pop-title-col">
            <div class="pop-kicker">회피 스킬 · 단축키 [F]</div>
            <div class="pop-title">360° 무적 구르기</div>
            <div class="pop-sub">${this.rollCd > 0 ? `대기 중 (${this.rollCd.toFixed(1)}초)` : '사용 가능'}</div>
          </div>
          <button type="button" class="pop-close" id="arpg-pop-close" aria-label="닫기">×</button>
        </div>
        <div class="pop-stats">
          <div class="pop-stat-box"><span class="pop-stat-label">무적 판정</span><span class="pop-stat-val">0.34초</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">재사용 대기시간</span><span class="pop-stat-val">${this.getRollCooldown().toFixed(2)}초</span></div>
        </div>
      `;
    } else if (this.activeInspect === 'hp') {
      accent = '#d83842';
      bodyHtml = `
        <div class="pop-head">
          <img class="pop-icon" src="/assets/arpg/ui/hero-portrait.png" alt="${this.heroName}" />
          <div class="pop-title-col">
            <div class="pop-kicker">Lv.${this.heroLevel} · ${this.currentBiome.name}</div>
            <div class="pop-title">${this.heroName}</div>
            <div class="pop-sub">처치 ${this.killCount} · 시간 ${this.formatClock(this.runElapsed)}</div>
          </div>
          <button type="button" class="pop-close" id="arpg-pop-close" aria-label="닫기">×</button>
        </div>
        <div class="pop-stats">
          <div class="pop-stat-box"><span class="pop-stat-label">체력 / 방어</span><span class="pop-stat-val">${Math.ceil(this.heroHp)}/${this.heroMaxHp} (${Math.round(this.getAutoDefense() * 100)}%)</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">이동 속도</span><span class="pop-stat-val">${this.getAutoMoveSpeed().toFixed(2)} m/s</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">자석 반경</span><span class="pop-stat-val">${(3.8 * (1 + this.passiveRanks.soul_magnet * 0.36)).toFixed(1)}m</span></div>
          <div class="pop-stat-box"><span class="pop-stat-label">추가 공격력</span><span class="pop-stat-val">+${this.passiveRanks.execution_edge * 18}%</span></div>
        </div>
      `;
    } else if (this.activeInspect.startsWith('ess:')) {
      const idx = Number(this.activeInspect.slice(4));
      const sock = this.essenceSockets[idx];
      if (sock) {
        const def = ESSENCE_POOL[sock.id];
        accent = def.accentHex;
        bodyHtml = `
          <div class="pop-head">
            <img class="pop-icon" src="${def.iconUrl}" alt="${def.name}" />
            <div class="pop-title-col">
              <div class="pop-kicker">소켓 #${idx + 1} · ${'★'.repeat(sock.rank)}</div>
              <div class="pop-title">${def.name}</div>
              <div class="pop-sub">${def.shortTag}</div>
            </div>
            <button type="button" class="pop-close" id="arpg-pop-close" aria-label="닫기">×</button>
          </div>
          <div class="pop-desc">${def.desc}</div>
          <div class="pop-rank-row"><b>현재 효과:</b> ${def.rankDesc[sock.rank - 1]}</div>
        `;
      } else {
        bodyHtml = `
          <div class="pop-head">
            <div class="pop-title-col">
              <div class="pop-kicker">부가 정수 소켓 #${idx + 1}</div>
              <div class="pop-title">빈 소켓</div>
            </div>
            <button type="button" class="pop-close" id="arpg-pop-close" aria-label="닫기">×</button>
          </div>
          <div class="pop-desc">레벨업 또는 정예/보물상자 처치 시 최대 6개의 부가 정수를 장착할 수 있습니다.</div>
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
      this.inspectPopupEl.style.left = `${Math.max(halfPop + 10, Math.min(this.viewW - halfPop - 10, centerX))}px`;
    } else {
      this.inspectPopupEl.style.left = '50%';
    }
    this.syncSelectedSlotStyles();
  }

  private refreshTierBadge(): void {
    this.heroNameEl.textContent = this.heroName;
    this.heroLevelEl.textContent = `Lv. ${this.heroLevel}`;
    const ult = this.ultimateAwakening ? ` · ★` : '';
    this.wwLevelBadgeEl.textContent = `휠윈드 Lv.${this.whirlwindLevel}/10${ult}`;
    this.killCountEl.textContent = `☠ ${this.killCount}`;
  }

  // =========================================================================
  // Single Chop (Destructibles), Potion (D) & 360° Invulnerable Roll (F)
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
    this.rollCd = this.getRollCooldown();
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
    this.hurtGrace = Math.max(this.hurtGrace, 0.36);
    this.heroActor.play('crouch', { loop: false, fade: 0.04, speed: 1.6, force: true });
    this.audio.playRoll();
    this.vfx.emitRollDust(this.heroX, this.heroZ);
  }

  // =========================================================================
  // Wave Director, Elite Spawner & 10:00 Stage Boss
  // =========================================================================
  private updateWaveDirector(dt: number): void {
    const phase = getWavePhase(this.runElapsed, this.currentBiome);

    // 1. Scheduled Diablo 2 Affix Elites (2m, 4m, 6m, 8m) + Endless Elites
    if (this.runElapsed >= this.nextEliteMilestone && this.nextEliteMilestone < SURVIVAL_DURATION_SEC) {
      const affixCount = this.nextEliteMilestone >= 360 ? 2 : 1;
      this.spawnElitePack(affixCount);
      this.nextEliteMilestone += 120;
    } else if (this.runElapsed >= SURVIVAL_DURATION_SEC && !this.bossSpawned) {
      this.bossSpawned = true;
      this.spawnStageBoss();
    } else if (this.endlessMode && this.runElapsed >= this.nextEndlessEliteSec) {
      this.spawnElitePack(2);
      this.nextEndlessEliteSec += 90;
    }

    // 2. Horde Density Maintainer (keep total active under 95)
    let activeCount = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      if (!this.enemies[i].dead) activeCount++;
    }
    this.spawnAccumTimer -= dt;
    if (this.spawnAccumTimer <= 0 && activeCount < phase.targetCount && activeCount < 96) {
      this.spawnAccumTimer = phase.spawnInterval;
      const batchSize = phase.targetCount >= 50 ? 2 : 1;
      for (let b = 0; b < batchSize && activeCount < 96; b++) {
        const archId = this.pickWeightedArchetype(phase.pool);
        const ang = Math.random() * Math.PI * 2;
        const dist = 16.5 + Math.random() * 4.5;
        this.spawnWaveEnemy(archId, this.heroX + Math.cos(ang) * dist, this.heroZ + Math.sin(ang) * dist, {
          hpMult: phase.hpMult,
          dmgMult: phase.dmgMult,
          speedMult: phase.speedMult,
        });
        activeCount++;
      }
    }
  }

  private pickWeightedArchetype(pool: Array<{ archetypeId: string; weight: number }>): string {
    let total = 0;
    for (const p of pool) total += p.weight;
    let r = Math.random() * total;
    for (const p of pool) {
      r -= p.weight;
      if (r <= 0) return p.archetypeId;
    }
    return pool[0].archetypeId;
  }

  private spawnWaveEnemy(
    archetypeId: string,
    x: number,
    z: number,
    opts: {
      hpMult: number;
      dmgMult: number;
      speedMult: number;
      isElite?: boolean;
      affixes?: EliteAffixId[];
      forceBossName?: string;
    },
  ): void {
    const base = ENEMY_ARCHETYPES[archetypeId];
    if (!base) return;
    const isBoss = Boolean(opts.forceBossName || base.isBoss);
    const affixes = opts.affixes ?? [];
    const hasExtraFast = affixes.includes('extra_fast');
    const hasFire = affixes.includes('fire_enchanted');

    const arch: EnemyArchetype = {
      ...base,
      isBoss,
      scale: isBoss ? 1.42 : opts.isElite ? base.scale * 1.18 : base.scale,
      maxHp: Math.round(base.maxHp * opts.hpMult * (opts.isElite ? 3.8 : 1.0)),
      damage: Math.round(base.damage * opts.dmgMult * (hasFire ? 1.25 : 1.0) * (opts.isElite ? 1.3 : 1.0)),
      speed: base.speed * opts.speedMult * (hasExtraFast ? 1.36 : 1.0),
      attackCooldown: base.attackCooldown * (hasExtraFast ? 0.78 : 1.0),
    };

    const pos = this.world.resolveCollision(x, z, arch.radius);
    const { actor, poolKey } = this.acquireEnemyActor(arch, Boolean(opts.isElite || isBoss));
    actor.root.position.set(pos.x, 0, pos.z);
    const facing = Math.atan2(this.heroX - pos.x, this.heroZ - pos.z);
    actor.root.rotation.y = facing;
    this.scene.add(actor.root);

    let auraRing: THREE.Mesh | null = null;
    if (opts.isElite || isBoss) {
      const col = isBoss
        ? 0xff4036
        : affixes.includes('fanaticism')
          ? 0xff4842
          : affixes[0]
            ? ELITE_AFFIXES[affixes[0]].colorNum
            : 0xffc44d;
      auraRing = new THREE.Mesh(
        this.eliteRingGeo,
        new THREE.MeshBasicMaterial({
          color: col,
          transparent: true,
          opacity: affixes.includes('fanaticism') ? 0.42 : 0.72,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      auraRing.position.set(pos.x, 0.06, pos.z);
      auraRing.scale.setScalar(affixes.includes('fanaticism') ? 4.8 : arch.scale * 1.15);
      this.scene.add(auraRing);
    }

    const affixTags = affixes.map((a) => ELITE_AFFIXES[a].name).join(' · ');
    const displayName = opts.forceBossName
      ? `${opts.forceBossName}${affixTags ? ` (${affixTags})` : ''}`
      : opts.isElite
        ? `[정예] ${arch.name}${affixTags ? ` · ${affixTags}` : ''}`
        : arch.name;

    this.enemies.push({
      id: this.nextEntityId++,
      archetype: arch,
      actor,
      poolKey,
      x: pos.x,
      z: pos.z,
      vx: 0,
      vz: 0,
      facing,
      hp: arch.maxHp,
      maxHp: arch.maxHp,
      attackTimer: 0.6 + Math.random() * 0.6,
      staggerTimer: 0,
      stunTimer: 0,
      slowTimer: 0,
      hitstopTimer: 0,
      isElite: Boolean(opts.isElite),
      affixes,
      affixBoltCd: 0,
      auraRing,
      displayName,
      pendingCast: null,
      dead: false,
      deathTimer: 0,
    });
  }

  private spawnElitePack(affixCount: number): void {
    const allAffixes: EliteAffixId[] = [
      'lightning_enchanted',
      'cold_enchanted',
      'fire_enchanted',
      'stone_skin',
      'extra_fast',
      'fanaticism',
    ];
    const picked = [...allAffixes].sort(() => Math.random() - 0.5).slice(0, affixCount);
    const phase = getWavePhase(this.runElapsed, this.currentBiome);
    const ang = Math.random() * Math.PI * 2;
    const dist = 16.0;
    const ex = this.heroX + Math.cos(ang) * dist;
    const ez = this.heroZ + Math.sin(ang) * dist;

    this.spawnWaveEnemy('shield_knight', ex, ez, {
      hpMult: phase.hpMult * 1.35,
      dmgMult: phase.dmgMult,
      speedMult: phase.speedMult,
      isElite: true,
      affixes: picked,
    });
    for (let k = 0; k < 3; k++) {
      this.spawnWaveEnemy('footman', ex + (Math.random() - 0.5) * 3.5, ez + (Math.random() - 0.5) * 3.5, {
        hpMult: phase.hpMult,
        dmgMult: phase.dmgMult,
        speedMult: phase.speedMult,
      });
    }
    const labels = picked.map((id) => `${ELITE_AFFIXES[id].badge} ${ELITE_AFFIXES[id].name}`).join(' · ');
    this.showBanner('정예 원정대장 출현!', labels);
  }

  private spawnStageBoss(): void {
    const phase = getWavePhase(this.runElapsed, this.currentBiome);
    const ang = Math.random() * Math.PI * 2;
    const bx = this.heroX + Math.cos(ang) * 16.5;
    const bz = this.heroZ + Math.sin(ang) * 16.5;
    this.spawnWaveEnemy('boss_paladin', bx, bz, {
      hpMult: phase.hpMult * 1.15,
      dmgMult: phase.dmgMult * 1.08,
      speedMult: 1.12,
      isElite: true,
      affixes: ['lightning_enchanted', 'fanaticism'],
      forceBossName: this.currentBiome.bossName,
    });
    this.audio.playChargeSlam();
    this.addCameraPunch(0, 0, 0.72);
    this.showBanner(`최종 보스 · ${this.currentBiome.bossName}`, '10분 생존 돌파! 보스를 쓰러뜨려 전장을 정복하라!');
  }

  // =========================================================================
  // Instanced 3D XP Gems & Health Rubies
  // =========================================================================
  private spawnGem(x: number, z: number, kind: GroundGem['kind'], value: number): void {
    const slot = this.gems[this.gemCursor];
    this.gemCursor = (this.gemCursor + 1) % MAX_GEMS;
    slot.active = true;
    slot.kind = kind;
    slot.x = x + (Math.random() - 0.5) * 0.85;
    slot.z = z + (Math.random() - 0.5) * 0.85;
    slot.value = value;
    slot.magnetized = false;
  }

  private updateGems(dt: number): void {
    const pickupRadius = 3.8 * (1 + this.passiveRanks.soul_magnet * 0.36);
    const xpMult = 1 + this.passiveRanks.soul_magnet * 0.12;

    for (let i = 0; i < MAX_GEMS; i++) {
      const g = this.gems[i];
      if (!g.active) continue;
      const dx = this.heroX - g.x;
      const dz = this.heroZ - g.z;
      const d = Math.hypot(dx, dz);

      if (d <= pickupRadius) g.magnetized = true;
      if (g.magnetized && d > 0.05) {
        const pullSpd = 15.5;
        g.x += (dx / d) * pullSpd * dt;
        g.z += (dz / d) * pullSpd * dt;
      }

      if (d < 0.85) {
        g.active = false;
        if (g.kind === 'heal') {
          this.heroHp = Math.min(this.heroMaxHp, this.heroHp + g.value);
          this.audio.playPotionHeal();
          this.spawnLabel(`+${g.value} HP`, this.heroX, 2.0, this.heroZ, '#ff687c', 1.0);
        } else {
          this.heroXp += Math.round(g.value * xpMult);
          this.audio.playEssenceChime(false);
          if (this.heroXp >= this.nextLevelXp) {
            this.triggerXpLevelUps();
          }
        }
      }
    }
    this.syncGemInstancedMesh();
  }

  private triggerXpLevelUps(): void {
    let leveled = 0;
    while (this.heroXp >= this.nextLevelXp) {
      this.heroXp -= this.nextLevelXp;
      this.heroLevel++;
      this.nextLevelXp = this.computeNextLevelXp(this.heroLevel);
      this.heroMaxHp = this.getAutoMaxHp();
      this.heroHp = Math.min(this.heroMaxHp, this.heroHp + Math.round(this.heroMaxHp * 0.2));
      leveled++;
    }
    if (leveled > 0) {
      this.refreshTierBadge();
      this.vfx.emitNova(this.heroX, this.heroZ, 2.8, 0xf2c744, 0xffffff);
      this.spawnLabel(`Lv.${this.heroLevel} 달성!`, this.heroX, 2.7, this.heroZ, '#f7d983', 1.3);
      this.pendingLevelUps += leveled - 1;
      if (this.mode === 'play') {
        this.openLevelUpDraftModal();
      }
    }
  }

  private syncGemInstancedMesh(): void {
    const col = new THREE.Color();
    for (let i = 0; i < MAX_GEMS; i++) {
      const g = this.gems[i];
      if (!g.active) {
        this.gemDummy.position.set(0, -30, 0);
        this.gemDummy.scale.setScalar(0.001);
        this.gemDummy.updateMatrix();
        this.gemInstancedMesh.setMatrixAt(i, this.gemDummy.matrix);
        continue;
      }
      const bob = 0.48 + Math.sin(this.elapsed * 4.2 + g.phase) * 0.12;
      const sc = g.kind === 'xp_lg' ? 1.45 : g.kind === 'xp_md' ? 1.15 : g.kind === 'heal' ? 1.18 : 0.9;
      this.gemDummy.position.set(g.x, bob, g.z);
      this.gemDummy.rotation.set(0, this.elapsed * 2.6 + g.phase, 0);
      this.gemDummy.scale.setScalar(sc);
      this.gemDummy.updateMatrix();
      this.gemInstancedMesh.setMatrixAt(i, this.gemDummy.matrix);
      col.setHex(
        g.kind === 'heal'
          ? 0xff4258
          : g.kind === 'xp_lg'
            ? 0xffd24a
            : g.kind === 'xp_md'
              ? 0x4ee888
              : 0x52b8ff,
      );
      this.gemInstancedMesh.setColorAt(i, col);
    }
    this.gemInstancedMesh.instanceMatrix.needsUpdate = true;
    if (this.gemInstancedMesh.instanceColor) this.gemInstancedMesh.instanceColor.needsUpdate = true;
  }

  // =========================================================================
  // Whirlwind Sub-Attacks & Combat Damage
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
      this.damageEnemy(best, finalDmg, { crit: isCrit, knockback: 1.5, stagger: 0.12, color: 0x6ceeff, elemental: true });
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

      const clamped = this.world.resolveCollision(p.x, p.z, 0.14);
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
          this.damageEnemy(e, p.damage, { crit: false, knockback: 2.2, stagger: 0.1, color: p.blazing ? 0xff782c : 0xe8e0cc, elemental: p.blazing });
          if (p.blazing) {
            this.vfx.emitNova(e.x, e.z, 2.2, 0xff6220, 0xffe494);
            this.audio.playFlameFlare();
            const splash = Math.round(p.damage * 0.65);
            for (const o of this.enemies) {
              if (!o.dead && o.id !== e.id && Math.hypot(o.x - e.x, o.z - e.z) <= 2.2 + o.archetype.radius) {
                this.damageEnemy(o, splash, { crit: false, knockback: 1.5, stagger: 0.08, color: 0xff6220, elemental: true });
              }
            }
          }
        }
      }
    }
  }

  private damageEnemy(
    e: ActiveEnemy,
    rawDamage: number,
    opts: {
      crit?: boolean;
      finisher?: boolean;
      knockback: number;
      stagger: number;
      color: number;
      shieldPierce?: number;
      whirlwind?: boolean;
      elemental?: boolean;
    },
  ): void {
    if (e.dead) return;

    let dmg = rawDamage;
    let blocked = false;
    let stoneMitigated = false;

    const pierce = opts.shieldPierce ?? 0;
    if (e.archetype.frontalBlock && e.stunTimer <= 0 && pierce < 1.0) {
      const toHeroX = this.heroX - e.x;
      const toHeroZ = this.heroZ - e.z;
      const len = Math.max(0.01, Math.hypot(toHeroX, toHeroZ));
      const dot = (toHeroX / len) * Math.sin(e.facing) + (toHeroZ / len) * Math.cos(e.facing);
      if (dot > 0.35) {
        const effBlock = e.archetype.frontalBlock * (1 - pierce);
        dmg = Math.max(1, Math.round(dmg * (1 - effBlock)));
        blocked = effBlock > 0.08;
      }
    }

    // Diablo 2 Stone Skin Affix: resists physical damage 45% (bypassed by Crits & Elemental hits!)
    if (e.affixes.includes('stone_skin') && !opts.elemental && !opts.crit) {
      dmg = Math.max(1, Math.round(dmg * 0.55));
      stoneMitigated = true;
    }

    e.hp -= dmg;
    const dx = e.x - this.heroX;
    const dz = e.z - this.heroZ;
    const len = Math.max(0.01, Math.hypot(dx, dz));
    const nx = dx / len;
    const nz = dz / len;

    e.actor.triggerHitFlash(opts.whirlwind ? 0.032 : 0.085, opts.finisher || opts.crit ? 0.22 : 0.13);
    if (!opts.whirlwind) e.hitstopTimer = opts.finisher || opts.crit ? 0.05 : 0.024;

    const armored = e.archetype.model === 'Knight' || Boolean(e.archetype.isBoss) || stoneMitigated;
    this.audio.playMeleeHit({ crit: opts.crit, armored, finisher: opts.finisher, blocked, whirlwind: opts.whirlwind });
    this.vfx.emitHitImpact(
      e.x,
      1.05 * e.archetype.scale,
      e.z,
      nx,
      nz,
      blocked || stoneMitigated ? 0xb8dcff : opts.color,
      Boolean(opts.crit || opts.finisher),
      Boolean(opts.whirlwind),
    );

    this.spawnLabel(
      blocked ? `막음 ${dmg}` : opts.crit ? `${dmg}!` : `${dmg}`,
      e.x,
      1.7 * e.archetype.scale,
      e.z,
      blocked ? '#9ecbff' : stoneMitigated ? '#c8c4bc' : opts.crit ? '#ffe14d' : '#fff5e6',
      opts.crit ? 1.24 : 0.96,
    );

    // Diablo 2 Lightning Enchanted Affix: bursts 4 Charged Bolts when struck!
    if (e.hp > 0 && e.affixes.includes('lightning_enchanted') && e.affixBoltCd <= 0) {
      e.affixBoltCd = 0.55;
      this.audio.playLightningCrack();
      const baseAng = Math.atan2(this.heroX - e.x, this.heroZ - e.z);
      for (let k = 0; k < 4; k++) {
        this.spawnEnemyBolt(e.x, e.z, baseAng + (k * Math.PI) / 2, Math.round(e.archetype.damage * 0.48), 9.6, 0x63e6ff);
      }
    }

    const kbMult = e.archetype.isBoss ? 0.15 : e.isElite ? 0.45 : 1.0;
    if (opts.knockback > 0) {
      e.vx += nx * opts.knockback * kbMult;
      e.vz += nz * opts.knockback * kbMult;
    }
    if (opts.stagger > 0 && !e.archetype.isBoss && !e.isElite) {
      e.staggerTimer = Math.max(e.staggerTimer, opts.stagger);
    }

    if (e.hp <= 0) {
      this.killEnemy(e);
    }
  }

  private killEnemy(e: ActiveEnemy): void {
    e.dead = true;
    e.deathTimer = 0.65;
    e.pendingCast = null;
    e.actor.play('death', { loop: false, fade: 0.05, speed: 1.35, force: true });
    if (e.auraRing) {
      this.scene.remove(e.auraRing);
      (e.auraRing.material as THREE.Material).dispose();
      e.auraRing = null;
    }

    this.killCount++;
    this.heroGold += e.archetype.goldValue;
    this.vfx.emitDebrisBurst(e.x, e.z, e.archetype.isBoss ? 18 : 6, 0xffd84a, 'gold');

    // Diablo 2 Death Affixes (Cold Nova / Fire Explosion)
    if (e.affixes.includes('cold_enchanted')) {
      const r = 4.4;
      this.vfx.emitNova(e.x, e.z, r, 0x82d8ff, 0xffffff);
      this.audio.playFrostShatter();
      if (Math.hypot(this.heroX - e.x, this.heroZ - e.z) <= r) {
        this.heroSlowTimer = Math.max(this.heroSlowTimer, 2.2);
        this.damagePlayer(Math.round(e.archetype.damage * 0.72), e);
      }
    }
    if (e.affixes.includes('fire_enchanted')) {
      const r = 4.6;
      this.vfx.emitNova(e.x, e.z, r, 0xff6220, 0xffe494);
      this.audio.playFlameFlare();
      if (Math.hypot(this.heroX - e.x, this.heroZ - e.z) <= r) {
        this.damagePlayer(Math.round(e.archetype.damage * 0.85), e);
      }
    }

    // Drop XP Gems + Occasional Heal Ruby
    if (e.archetype.isBoss) {
      for (let k = 0; k < 5; k++) this.spawnGem(e.x, e.z, 'xp_lg', 120);
      this.spawnEssenceCrystal(e.x, e.z, e.archetype.dnaFamily);
      this.addCameraPunch(0, 0, 0.82);
      this.saveRecord(this.selectedBiomeId, this.runElapsed, this.killCount, true);
      if (!this.endlessMode) {
        this.showBanner(`${this.currentBiome.bossName} 격파!`, '전장을 정복했습니다!');
        setTimeout(() => {
          if (this.mode === 'play') this.triggerEndModal(true);
        }, 1000);
      }
    } else if (e.isElite) {
      this.spawnGem(e.x, e.z, 'xp_lg', 115);
      this.spawnEssenceCrystal(e.x, e.z, e.archetype.dnaFamily);
      this.spawnGem(e.x + 0.6, e.z, 'heal', 40);
      this.addCameraPunch(0, 0, 0.35);
    } else if (e.archetype.xpValue >= 32) {
      this.spawnGem(e.x, e.z, 'xp_md', 36);
    } else {
      this.spawnGem(e.x, e.z, 'xp_sm', 14);
      if (Math.random() < 0.03) this.spawnGem(e.x, e.z, 'heal', 35);
    }
    this.killCountEl.textContent = `☠ ${this.killCount}`;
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

  private hitDestructible(d: ReturnType<ChunkedInfiniteWorld['getActiveDestructibles']>[number], dmg: number): void {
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

      if (d.kind === 'chest' || d.guaranteedLoot) {
        const fams: DnaFamily[] = ['melee', 'ranged', 'magic'];
        this.spawnEssenceCrystal(d.x, d.z, fams[Math.floor(Math.random() * fams.length)]);
        this.spawnGem(d.x, d.z, 'xp_lg', 100);
      } else {
        this.spawnGem(d.x, d.z, 'xp_md', 30);
        if (Math.random() < 0.28) this.spawnGem(d.x, d.z, 'heal', 38);
      }
    }
  }

  private triggerShrine(shrineId: number): void {
    const sh = this.world.activateShrine(shrineId);
    if (!sh) return;
    if (this.clickTarget?.kind === 'shrine' && this.clickTarget.id === shrineId) {
      this.clickTarget = null;
    }
    this.audio.playEssenceChime(true);
    this.vfx.emitNova(sh.x, sh.z, 3.8, sh.colorHex, 0xffffff);

    if (sh.kind === 'heal') {
      this.heroHp = this.heroMaxHp;
      this.spawnLabel('치유의 성소 · 체력 완전 회복!', sh.x, 2.3, sh.z, '#52f29b', 1.25);
    } else if (sh.kind === 'magnet') {
      for (const g of this.gems) {
        if (g.active && g.kind !== 'heal') g.magnetized = true;
      }
      this.spawnLabel('자석의 성소 · 모든 보석 흡수!', sh.x, 2.3, sh.z, '#5ed8ff', 1.25);
    } else {
      this.frenzyBuffTimer = 12.0;
      this.spawnLabel('광폭의 성소 · 12초 광란!', sh.x, 2.3, sh.z, '#ffb848', 1.25);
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

    if (this.mode === 'title') {
      this.heroActor?.update(dt);
      this.world.update(dt, this.heroX, this.heroZ);
      return;
    }

    if (this.mode !== 'play' || !this.heroActor) return;

    this.runElapsed += dt;
    this.potionCd = Math.max(0, this.potionCd - dt);
    this.rollCd = Math.max(0, this.rollCd - dt);
    this.hurtGrace = Math.max(0, this.hurtGrace - dt);
    this.heroSlowTimer = Math.max(0, this.heroSlowTimer - dt);
    this.frenzyBuffTimer = Math.max(0, this.frenzyBuffTimer - dt);

    this.camShake = Math.max(0, this.camShake - dt * 2.8);
    this.camPunchX *= Math.exp(-dt * 11);
    this.camPunchZ *= Math.exp(-dt * 11);

    this.updateHeroLogic(dt);

    const wwStats = this.getWhirlwindStats();
    this.cyclone.update(dt, this.isChannelingWhirlwind, this.heroX, this.heroZ, wwStats.visuals, this.vfx);
    this.audio.updateWhirlwindAudio(this.isChannelingWhirlwind, wwStats.spinRateMult, wwStats.evolutionPower);

    // Inferno Wake persistent floor magma ticks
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
              this.damageEnemy(e, burnDmg, { crit: false, knockback: 0, stagger: 0, color: 0xff5a18, elemental: true });
            }
          }
        }
      }
    }

    this.updateWaveDirector(dt);
    this.updateEnemies(dt);
    this.updateProjectiles(dt);
    this.updateHeroProjectiles(dt);
    this.updateGems(dt);
    this.updateEssences(dt);
    this.world.update(dt, this.heroX, this.heroZ);
    this.vfx.update(dt, this.camera);
    this.syncBlobShadows();
    this.updateHoverRing();

    // Shrine proximity auto-trigger
    for (const sh of this.world.getActiveShrines()) {
      if (Math.hypot(sh.x - this.heroX, sh.z - this.heroZ) <= 2.15) {
        this.triggerShrine(sh.id);
        break;
      }
    }

    this.camX += (this.heroX - this.camX) * Math.min(1, dt * 8.5);
    this.camZ += (this.heroZ - this.camZ) * Math.min(1, dt * 8.5);
    this.syncHud();
  }

  private updateHeroLogic(dt: number): void {
    if (!this.heroActor) return;
    const moveSpeed = this.getAutoMoveSpeed();

    // 1. Active 360° Combat Roll (F)
    if (this.rollState.active) {
      this.isChannelingWhirlwind = false;
      this.rollState.elapsed += dt;
      const t = Math.min(1, this.rollState.elapsed / this.rollState.duration);
      const speedCurve = 15.2 * (1 - t * 0.62);
      const next = this.world.resolveCollision(
        this.heroX + this.rollState.dirX * speedCurve * dt,
        this.heroZ + this.rollState.dirZ * speedCurve * dt,
        HERO_BASE_STATS.radius,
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

    // Compute unified movement direction (Stick/WASD OR Click-to-Move / Hold LMB!)
    const stick = this.getWorldMoveInput();
    let moveX = 0;
    let moveZ = 0;
    let isMoving = false;

    if (stick.mag > 0.08) {
      if (this.clickTarget?.kind === 'point') this.clickTarget = null;
      moveX = stick.x;
      moveZ = stick.z;
      isMoving = true;
    } else if (this.clickTarget) {
      if (this.clickTarget.kind === 'destruct') {
        const destId = this.clickTarget.id;
        const dest = this.world.getActiveDestructibles().find((x) => x.id === destId);
        if (!dest) {
          this.clickTarget = null;
        } else {
          const dx = dest.x - this.heroX;
          const dz = dest.z - this.heroZ;
          const dist = Math.hypot(dx, dz);
          if (!this.whirlwindEnabled && dist <= HERO_DUAL_AXE_LOADOUT.interactRange + dest.radius - 0.15) {
            this.beginDestructibleChop(Math.atan2(dx, dz), dest.id);
            this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
            this.heroActor.root.rotation.y = this.heroFacing;
            this.heroActor.update(dt);
            return;
          } else if (dist > 0.35) {
            moveX = dx / dist;
            moveZ = dz / dist;
            isMoving = true;
          }
        }
      } else if (this.clickTarget.kind === 'shrine') {
        const sh = this.world.getActiveShrines().find((x) => x.id === (this.clickTarget as { id: number }).id);
        if (!sh) this.clickTarget = null;
        else {
          const dx = sh.x - this.heroX;
          const dz = sh.z - this.heroZ;
          const dist = Math.hypot(dx, dz);
          if (dist > 1.8) {
            moveX = dx / dist;
            moveZ = dz / dist;
            isMoving = true;
          }
        }
      } else if (this.clickTarget.kind === 'essence') {
        const es = this.essences.find((x) => x.id === (this.clickTarget as { id: number }).id);
        if (!es) this.clickTarget = null;
        else {
          const dx = es.x - this.heroX;
          const dz = es.z - this.heroZ;
          const dist = Math.hypot(dx, dz);
          if (dist > 1.2) {
            moveX = dx / dist;
            moveZ = dz / dist;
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
          moveX = dx / dist;
          moveZ = dz / dist;
          isMoving = true;
        }
      }
    }

    // 2. Toggle Whirlwind Active (2.A: ON by default; toggle OFF with RMB/Q for 100% sprint!)
    this.isChannelingWhirlwind = this.whirlwindEnabled;
    if (this.whirlwindEnabled) {
      this.destructChop.active = false;
      const stats = this.getWhirlwindStats();
      this.heroActor.play('spin', { loop: true, fade: 0.04, speed: 3.6 * stats.spinRateMult });
      this.heroFacing += dt * 44.0 * stats.spinRateMult;

      if (isMoving) {
        const next = this.world.resolveCollision(
          this.heroX + moveX * moveSpeed * stats.moveSpeedMult * dt,
          this.heroZ + moveZ * moveSpeed * stats.moveSpeedMult * dt,
          HERO_BASE_STATS.radius,
        );
        this.heroX = next.x;
        this.heroZ = next.z;
      }

      this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
      this.heroActor.root.rotation.y = this.heroFacing;
      this.heroActor.update(dt);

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

      if (stats.visuals.windstrider && isMoving) {
        this.windSlipTimer -= dt;
        if (this.windSlipTimer <= 0) {
          this.windSlipTimer = 0.08;
          this.vfx.spawnSprite({
            tile: VFX_TILE.TWIRL_01,
            x: this.heroX - moveX * 0.4,
            y: 0.25,
            z: this.heroZ - moveZ * 0.4,
            color: 0x72ebb0,
            startScale: 0.75,
            endScale: 1.55,
            life: 0.24,
            flat: true,
            spin: 9,
          });
        }
      }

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
            const k = (e.archetype.isBoss ? 0.2 : 1.0) * pullForce * dt;
            e.vx += (dx / d) * k;
            e.vz += (dz / d) * k;
          }
        }
      }

      if (this.hasDuo('duo_cryo_singularity')) {
        this.cryoBlastTimer -= dt;
        if (this.cryoBlastTimer <= 0) {
          this.cryoBlastTimer = 1.2;
          const blastR = stats.radius * 1.25;
          const blastDmg = Math.round(this.getBaseDamage() * 0.95);
          let shattered = false;
          for (const e of this.enemies) {
            if (!e.dead && e.slowTimer > 0 && Math.hypot(e.x - this.heroX, e.z - this.heroZ) <= blastR + e.archetype.radius) {
              this.damageEnemy(e, blastDmg, { crit: true, knockback: 4.0, stagger: 0.25, color: 0x92f0ff, elemental: true });
              shattered = true;
            }
          }
          if (shattered) {
            this.vfx.emitNova(this.heroX, this.heroZ, blastR, 0x82ebff, 0xffffff);
            this.audio.playFrostShatter();
          }
        }
      }

      const rBlade = this.getEssenceRank('blade_hail');
      if (rBlade > 0) {
        this.bladeHailTimer -= dt;
        if (this.bladeHailTimer <= 0) {
          this.bladeHailTimer = [0, 0.65, 0.5, 0.38][rBlade];
          this.fireBoneDaggerVolley([0, 4, 6, 8][rBlade], Math.max(6, Math.round(this.getBaseDamage() * 0.52)), this.hasDuo('duo_blazing_blades'));
        }
      }

      const rThunder = this.getEssenceRank('thunder_arc');
      if (rThunder > 0) {
        this.thunderArcTimer -= dt;
        if (this.thunderArcTimer <= 0) {
          this.thunderArcTimer = [0, 0.58, 0.44, 0.32][rThunder];
          const skybreaker = this.hasDuo('duo_skybreaker');
          const bloodstorm = this.hasDuo('duo_bloodstorm');
          const bounces = [0, 2, 3, 4][rThunder] + (bloodstorm ? 1 : 0);
          const range = 6.5 * (skybreaker ? 1.4 : 1.0);
          const dmg = Math.round(this.getBaseDamage() * [0, 0.65, 0.9, 1.2][rThunder] * (skybreaker ? 1.35 : 1.0));
          this.fireChainLightning(this.heroX, this.heroZ, bounces, range, dmg, bloodstorm);
        }
      }

      if (this.ultimateAwakening === 'thundergod') {
        this.ultimateBoltTimer -= dt;
        if (this.ultimateBoltTimer <= 0) {
          this.ultimateBoltTimer = 0.34;
          this.fireChainLightning(this.heroX, this.heroZ, 5, 8.5, Math.round(this.getBaseDamage() * 1.45), true);
        }
      }

      this.whirlwindTickTimer -= dt;
      if (this.whirlwindTickTimer <= 0) {
        this.whirlwindTickTimer = stats.tickInterval;
        this.whirlwindTickCount++;
        const rRime = this.getEssenceRank('rime_gale');
        const rCrush = this.getEssenceRank('crush_shockwave');
        const baseTickDmg = Math.max(5, Math.round(this.getBaseDamage() * 0.52 * stats.dmgMult));

        const shockFreq = this.ultimateAwakening === 'iron_cataclysm' ? 4 : rCrush > 0 ? 7 - rCrush : 0;
        const isShockwaveTick = shockFreq > 0 && this.whirlwindTickCount % shockFreq === 0;
        if (isShockwaveTick) {
          const shockR = stats.radius * (this.ultimateAwakening === 'iron_cataclysm' ? 1.48 : 1.32);
          this.vfx.emitNova(this.heroX, this.heroZ, shockR, 0xe85848, 0xffd2a0);
          this.audio.playShockwavePulse();
          this.addCameraPunch(0, 0, 0.24);
        }

        const hitRadius = isShockwaveTick ? stats.radius * 1.35 : stats.radius;
        for (const e of this.enemies) {
          if (e.dead) continue;
          const dist = Math.hypot(e.x - this.heroX, e.z - this.heroZ);
          if (dist > hitRadius + e.archetype.radius) continue;

          if (rRime > 0) e.slowTimer = Math.max(e.slowTimer, 2.2);

          const isCrit = Math.random() < HERO_DUAL_AXE_LOADOUT.baseCrit + stats.critBonus;
          let dmg = baseTickDmg * (isShockwaveTick ? 1.65 : 1.0);
          if (rRime > 0 && e.slowTimer > 0) dmg *= 1 + [0, 0.2, 0.32, 0.45][rRime];
          if (isCrit) dmg *= stats.critDmgMult;
          dmg = Math.max(5, Math.round(dmg));

          if (stats.leechPerHit > 0) {
            this.heroHp = Math.min(this.heroMaxHp, this.heroHp + stats.leechPerHit * (isCrit ? 2.0 : 1.0));
          }

          this.damageEnemy(e, dmg, {
            crit: isCrit,
            finisher: isShockwaveTick,
            knockback: isShockwaveTick ? 6.2 : this.whirlwindLevel >= 3 ? 2.2 : 1.1,
            stagger: isShockwaveTick ? 0.3 : 0.08,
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

        for (const d of this.world.getActiveDestructibles()) {
          if (Math.hypot(d.x - this.heroX, d.z - this.heroZ) <= hitRadius + d.radius) {
            this.hitDestructible(d, baseTickDmg);
          }
        }
      }
      return;
    }

    // 3. Single 1-Hit Chop on Destructibles when Whirlwind is OFF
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
        const d = this.world.getActiveDestructibles().find((x) => x.id === this.destructChop.targetDestructId);
        if (d) this.hitDestructible(d, Math.max(999, d.hp));
      }
      if (this.destructChop.elapsed >= this.destructChop.totalTime) {
        this.destructChop.active = false;
        this.clickTarget = null;
      }
      return;
    }

    // 4. Pure Sprint Movement (100% full speed when Whirlwind toggled OFF!)
    if (isMoving) {
      const next = this.world.resolveCollision(
        this.heroX + moveX * moveSpeed * dt,
        this.heroZ + moveZ * moveSpeed * dt,
        HERO_BASE_STATS.radius,
      );
      this.heroX = next.x;
      this.heroZ = next.z;
      this.heroFacing = Math.atan2(moveX, moveZ);
      this.stepSoundTimer -= dt;
      if (this.stepSoundTimer <= 0) {
        this.stepSoundTimer = 0.34;
        this.audio.playFootstep();
      }
      this.heroActor.play('run', { loop: true, fade: 0.12, speed: 1.0 });
    } else {
      this.heroActor.play('idle', { loop: true, fade: 0.14 });
    }

    this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
    this.heroActor.root.rotation.y = this.heroFacing;
    this.heroActor.update(dt);
  }

  // =========================================================================
  // Horde Enemy AI, Fanaticism Aura, Separation & Off-Screen Recycling
  // =========================================================================
  private updateEnemies(dt: number): void {
    // Collect active Fanaticism elite positions once per frame
    const fanaticSources: Array<{ x: number; z: number }> = [];
    for (let k = 0; k < this.enemies.length; k++) {
      const en = this.enemies[k];
      if (!en.dead && en.affixes.includes('fanaticism')) {
        fanaticSources.push({ x: en.x, z: en.z });
      }
    }

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.dead) {
        e.deathTimer -= dt;
        e.actor.update(dt);
        if (e.deathTimer <= 0) {
          this.scene.remove(e.actor.root);
          this.recycleEnemyActor(e);
          this.enemies.splice(i, 1);
        }
        continue;
      }

      if (e.affixBoltCd > 0) e.affixBoltCd -= dt;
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

      // Off-screen Perimeter Recycling (non-boss enemies > 27u relocate ahead!)
      if (!e.archetype.isBoss && distHero > 27.5) {
        const ang = Math.random() * Math.PI * 2;
        const rPos = this.world.resolveCollision(
          this.heroX + Math.cos(ang) * 18.5,
          this.heroZ + Math.sin(ang) * 18.5,
          e.archetype.radius,
        );
        e.x = rPos.x;
        e.z = rPos.z;
        e.pendingCast = null;
        continue;
      }

      const lodSkip = distHero > 11.5 && ((e.id + this.frameCounter) & 1) !== 0;

      if (e.stunTimer > 0 || e.staggerTimer > 0) {
        const res = this.world.resolveCollision(e.x + e.vx * dt, e.z + e.vz * dt, e.archetype.radius);
        e.x = res.x;
        e.z = res.z;
        e.actor.root.position.set(e.x, 0, e.z);
        e.auraRing?.position.set(e.x, 0.06, e.z);
        e.actor.update(dt, lodSkip);
        continue;
      }

      if (e.pendingCast) {
        e.pendingCast.timer -= dt;
        if (e.pendingCast.timer <= 0) this.resolveEnemyCast(e);
        e.actor.update(dt, lodSkip);
        continue;
      }

      const nx = dxHero / distHero;
      const nz = dzHero / distHero;
      const rRime = this.getEssenceRank('rime_gale');
      const slowMult = e.slowTimer > 0 ? 1 - [0.35, 0.35, 0.48, 0.6][rRime] : 1.0;

      let fanMult = 1.0;
      for (let f = 0; f < fanaticSources.length; f++) {
        if (Math.hypot(e.x - fanaticSources[f].x, e.z - fanaticSources[f].z) <= 6.5) {
          fanMult = 1.25;
          break;
        }
      }

      e.attackTimer -= dt * fanMult;
      const desiredRange =
        e.archetype.role === 'ranged' || e.archetype.role === 'mage' || e.archetype.role === 'healer'
          ? e.archetype.attackRange * 0.78
          : e.archetype.attackRange * 0.82;

      let moveX = e.vx;
      let moveZ = e.vz;
      let isMoving = false;
      if (distHero > desiredRange) {
        const spd = e.archetype.speed * slowMult * fanMult;
        moveX += nx * spd;
        moveZ += nz * spd;
        isMoving = true;
      }

      // Fast neighbor separation
      const checkStep = this.enemies.length > 45 ? 2 : 1;
      for (let j = (this.frameCounter + i) % checkStep; j < this.enemies.length; j += checkStep) {
        if (i === j || this.enemies[j].dead) continue;
        const o = this.enemies[j];
        const sdx = e.x - o.x;
        const sdz = e.z - o.z;
        const d2 = sdx * sdx + sdz * sdz;
        const minSep = e.archetype.radius + o.archetype.radius + 0.1;
        if (d2 > 0.0001 && d2 < minSep * minSep) {
          const sd = Math.sqrt(d2);
          const push = (minSep - sd) * 4.5;
          moveX += (sdx / sd) * push;
          moveZ += (sdz / sd) * push;
        }
      }

      const resolved = this.world.resolveCollision(e.x + moveX * dt, e.z + moveZ * dt, e.archetype.radius);
      e.x = resolved.x;
      e.z = resolved.z;
      e.facing = Math.atan2(nx, nz);
      e.actor.root.position.set(e.x, 0, e.z);
      e.actor.root.rotation.y = e.facing;
      if (e.auraRing) {
        e.auraRing.position.set(e.x, 0.06, e.z);
      }

      if (e.attackTimer <= 0 && distHero <= e.archetype.attackRange + 0.5) {
        e.attackTimer = e.archetype.attackCooldown;
        this.startEnemyTelegraph(e, fanMult);
      } else if (e.attackTimer < e.archetype.attackCooldown - 0.45) {
        e.actor.play(isMoving ? 'run' : 'idle', { loop: true, fade: 0.14 });
      }

      e.actor.update(dt, lodSkip);
    }
  }

  private startEnemyTelegraph(e: ActiveEnemy, dmgMult = 1.0): void {
    const role = e.archetype.role;
    const dmg = Math.round(e.archetype.damage * dmgMult);
    if (role === 'mage' || role === 'healer') {
      const r = 2.4;
      const dur = 1.15;
      e.pendingCast = { kind: 'circle', timer: dur, x: this.heroX, z: this.heroZ, facing: e.facing, radius: r, damage: dmg };
      this.vfx.spawnCircleTelegraph(this.heroX, this.heroZ, r, dur, 0xff4228);
      e.actor.play('magic_cast', { loop: false, fade: 0.08, force: true });
    } else if (role === 'ranged') {
      const dur = 0.85;
      e.pendingCast = { kind: 'line', timer: dur, x: e.x, z: e.z, facing: e.facing, radius: 11.5, damage: dmg };
      this.vfx.spawnAimLine(e.x, e.z, e.facing, 11.5, dur);
      e.actor.play('bow_shoot', { loop: false, fade: 0.08, speed: 0.75, force: true });
    } else if (role === 'tank') {
      const dur = 0.75;
      const r = 3.0;
      const arc = 1.35;
      e.pendingCast = { kind: 'cone', timer: dur, x: e.x, z: e.z, facing: e.facing, radius: r, arc, damage: dmg };
      this.vfx.spawnConeTelegraph(e.x, e.z, e.facing, r, arc, dur, 0xff5a36);
      e.actor.play('block', { loop: false, fade: 0.08, speed: 0.85, force: true });
    } else if (role === 'boss') {
      const dur = 0.95;
      const r = 3.8;
      e.pendingCast = { kind: 'circle', timer: dur, x: this.heroX, z: this.heroZ, facing: e.facing, radius: r, damage: Math.round(dmg * 1.25) };
      this.vfx.spawnCircleTelegraph(this.heroX, this.heroZ, r, dur, 0xffa62b);
      e.actor.play('chop_heavy', { loop: false, fade: 0.08, speed: 0.82, force: true });
    } else {
      e.pendingCast = { kind: 'melee', timer: 0.3, x: e.x, z: e.z, facing: e.facing, radius: e.archetype.attackRange + 0.55, damage: dmg };
      e.actor.play('slash_horiz', { loop: false, fade: 0.08, speed: 1.0, force: true });
    }
  }

  private resolveEnemyCast(e: ActiveEnemy): void {
    const c = e.pendingCast;
    e.pendingCast = null;
    if (!c) return;

    if (c.kind === 'circle') {
      this.vfx.emitNova(c.x, c.z, c.radius, e.archetype.isBoss ? 0xffb347 : 0xff4526, 0xfff2c2);
      this.audio.playChargeSlam();
      if (Math.hypot(this.heroX - c.x, this.heroZ - c.z) <= c.radius + 0.3) {
        this.damagePlayer(c.damage, e);
      }
      if (e.archetype.isBoss) {
        for (let k = 0; k < 8; k++) {
          this.spawnEnemyBolt(c.x, c.z, (k / 8) * Math.PI * 2 + this.elapsed, Math.round(c.damage * 0.52), 7.8, 0xffcf5c);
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
        if (dot >= Math.cos((c.arc ?? 1.4) * 0.55)) this.damagePlayer(c.damage, e);
      }
    } else if (c.kind === 'line') {
      this.audio.playSwordSwing(0, false);
      this.spawnEnemyBolt(e.x, e.z, c.facing, c.damage, 14.5, 0xffe299);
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
      life: 1.8,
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

      const clamped = this.world.resolveCollision(p.x, p.z, 0.15);
      if (Math.hypot(clamped.x - p.x, clamped.z - p.z) > 0.06 || p.life <= 0) {
        this.removeProjectile(i);
        continue;
      }
      if (Math.hypot(this.heroX - p.x, this.heroZ - p.z) <= p.radius + HERO_BASE_STATS.radius) {
        if (wwStats && wwStats.projBlock > 0 && Math.random() < wwStats.projBlock) {
          this.spawnLabel('칼날 상쇄!', this.heroX, 2.1, this.heroZ, '#ffd262', 0.95);
        } else if (wwStats && wwStats.projDodge > 0 && Math.random() < wwStats.projDodge) {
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

    if (attacker?.affixes.includes('cold_enchanted')) {
      this.heroSlowTimer = Math.max(this.heroSlowTimer, 2.0);
    }

    const wwStats = this.isChannelingWhirlwind ? this.getWhirlwindStats() : null;
    const baseDefMult = 1 - this.getAutoDefense();
    const wwDrMult = wwStats ? 1 - wwStats.damageReduction : 1.0;
    const dmg = Math.max(1, Math.round(rawAmount * baseDefMult * wwDrMult));
    this.heroHp = Math.max(0, this.heroHp - dmg);
    this.hurtGrace = 0.5;
    this.heroActor?.triggerHitFlash(0.11, 0.18);
    this.audio.playPlayerHurt();
    this.addCameraPunch(0, 0, 0.34);
    this.spawnLabel(`-${dmg}`, this.heroX, 2.0, this.heroZ, '#ff555c', 1.15);

    if (wwStats && wwStats.thornsDmg > 0) {
      this.vfx.emitNova(this.heroX, this.heroZ, 2.8, 0xe6b85c, 0xfff0c2);
      if (attacker && !attacker.dead && Math.hypot(attacker.x - this.heroX, attacker.z - this.heroZ) <= 4.8) {
        this.damageEnemy(attacker, Math.round(wwStats.thornsDmg), { crit: false, knockback: 5.5, stagger: 0.25, color: 0xe6b85c });
      }
    }

    if (this.heroHp <= 0) {
      this.saveRecord(this.selectedBiomeId, this.runElapsed, this.killCount, false);
      this.heroActor?.play('death', { loop: false, fade: 0.06, force: true });
      this.triggerEndModal(false);
    }
  }

  private updateEssences(dt: number): void {
    for (let i = this.essences.length - 1; i >= 0; i--) {
      const es = this.essences[i];
      es.crystalMesh.rotation.y += dt * 2.8;
      es.crystalMesh.position.y = 0.85 + Math.sin(this.elapsed * 3.8 + es.id) * 0.16;
      if (this.mode === 'play' && Math.hypot(es.x - this.heroX, es.z - this.heroZ) < 1.85) {
        this.collectEssence(es);
        return;
      }
    }
  }

  private updateHoverRing(): void {
    if (this.hoveredShrineId !== null) {
      const s = this.world.getActiveShrines().find((x) => x.id === this.hoveredShrineId);
      if (s) {
        this.hoverRing.visible = true;
        this.hoverRing.position.set(s.x, 0.06, s.z);
        this.hoverRing.scale.setScalar(1.9);
        (this.hoverRing.material as THREE.MeshBasicMaterial).color.setHex(s.colorHex);
        return;
      }
    }
    const destId = this.hoveredDestructId ?? (this.clickTarget?.kind === 'destruct' ? this.clickTarget.id : null);
    if (destId !== null) {
      const d = this.world.getActiveDestructibles().find((x) => x.id === destId);
      if (d) {
        this.hoverRing.visible = true;
        this.hoverRing.position.set(d.x, 0.05, d.z);
        this.hoverRing.scale.setScalar(d.radius * 1.35);
        (this.hoverRing.material as THREE.MeshBasicMaterial).color.setHex(0xe6b84c);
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

  // =========================================================================
  // End Modals (10:00 Boss Victory + Endless Option / Death Retry)
  // =========================================================================
  private triggerEndModal(victory: boolean): void {
    this.mode = victory ? 'victory' : 'dead';
    this.isChannelingWhirlwind = false;
    this.closeInspectPopup();
    this.audio.updateWhirlwindAudio(false, 1, 0);

    this.modalEl.hidden = false;
    if (victory) {
      this.modalEl.innerHTML = `
        <div class="modal-card compact soul-panel">
          <div class="modal-kicker">ARENA CONQUERED · 10:00 SURVIVED</div>
          <h2>${this.currentBiome.name} 정복!</h2>
          <p>${this.currentBiome.bossName}을(를) 쓰러뜨렸습니다.<br/>생존 시간 <b>${this.formatClock(this.runElapsed)}</b> · 처치 <b>${this.killCount}</b> · 휠윈드 Lv.${this.whirlwindLevel}/10</p>
          <div class="modal-btn-col">
            <button type="button" class="play-cta" id="arpg-endless-btn">무한 모드 계속 (ENDLESS)</button>
            <button type="button" class="secondary-cta" id="arpg-title-btn">전장 선택으로 복귀</button>
          </div>
        </div>
      `;
      this.modalEl.querySelector('#arpg-endless-btn')!.addEventListener('click', () => {
        this.audio.playUiClick();
        this.endlessMode = true;
        this.modalEl.hidden = true;
        this.mode = 'play';
        this.showBanner('무한 모드 돌입!', '끝없이 몰려오는 대군 속에서 한계를 시험하라');
      });
      this.modalEl.querySelector('#arpg-title-btn')!.addEventListener('click', () => {
        this.audio.playUiClick();
        this.returnToArenaSelect();
      });
    } else {
      this.modalEl.innerHTML = `
        <div class="modal-card compact soul-panel">
          <div class="modal-kicker">SHATTERED BONES</div>
          <h2>전장에서 쓰러졌습니다</h2>
          <p>${this.currentBiome.name} · 생존 시간 <b style="color:#f1dcb1">${this.formatClock(this.runElapsed)}</b> · 처치 <b style="color:#f1dcb1">${this.killCount}</b><br/>Lv.${this.heroLevel} · 휠윈드 Lv.${this.whirlwindLevel}/10</p>
          <div class="modal-btn-col">
            <button type="button" class="play-cta" id="arpg-retry-btn">즉시 재도전</button>
            <button type="button" class="secondary-cta" id="arpg-title-btn">전장 선택</button>
          </div>
        </div>
      `;
      this.modalEl.querySelector('#arpg-retry-btn')!.addEventListener('click', () => {
        this.audio.playUiClick();
        void this.startRun(this.selectedBiomeId, true);
      });
      this.modalEl.querySelector('#arpg-title-btn')!.addEventListener('click', () => {
        this.audio.playUiClick();
        this.returnToArenaSelect();
      });
    }
  }

  private returnToArenaSelect(): void {
    this.clearRunEntities();
    this.modalEl.hidden = true;
    this.hudEl.hidden = true;
    this.titleEl.hidden = false;
    this.mode = 'title';
    this.spawnTitleDiorama();
    this.renderArenaCards();
  }

  private openArenaInfoModal(): void {
    this.mode = 'modal';
    this.closeInspectPopup();
    this.audio.updateWhirlwindAudio(false, 1, 0);
    const seedHex = this.worldSeed.toString(16).toUpperCase().padStart(8, '0');
    this.modalEl.hidden = false;
    this.modalEl.innerHTML = `
      <div class="modal-card compact soul-panel">
        <div class="modal-kicker">INFINITE HORDE ARENA · SEED #${seedHex}</div>
        <h2>${this.currentBiome.name}</h2>
        <p>${this.currentBiome.subtitle}<br/>목표 보스: <b>${this.currentBiome.bossName}</b> (10:00 출현)<br/>생존 ${this.formatClock(this.runElapsed)} · 처치 ${this.killCount}</p>
        <div class="modal-btn-col">
          <button type="button" class="play-cta" id="arpg-info-resume">전투 계속</button>
          <button type="button" class="secondary-cta" id="arpg-info-title">전장 선택으로 나가기</button>
        </div>
      </div>
    `;
    this.modalEl.querySelector('#arpg-info-resume')!.addEventListener('click', () => {
      this.audio.playUiClick();
      this.modalEl.hidden = true;
      this.mode = 'play';
    });
    this.modalEl.querySelector('#arpg-info-title')!.addEventListener('click', () => {
      this.audio.playUiClick();
      this.returnToArenaSelect();
    });
  }

  private openRestartMenuModal(): void {
    this.mode = 'modal';
    this.closeInspectPopup();
    this.audio.updateWhirlwindAudio(false, 1, 0);
    this.modalEl.hidden = false;
    this.modalEl.innerHTML = `
      <div class="modal-card compact soul-panel">
        <div class="modal-kicker">RUN OPTIONS</div>
        <h2>전장 재시작</h2>
        <p>현재 전장(${this.currentBiome.name})을 새 시드로 다시 시작하거나 전장 선택 화면으로 돌아갑니다.</p>
        <div class="modal-btn-col">
          <button type="button" class="play-cta" id="arpg-rm-retry">새 시드로 재출격</button>
          <button type="button" class="secondary-cta" id="arpg-rm-title">전장 선택으로</button>
          <button type="button" class="secondary-cta" id="arpg-rm-cancel">계속 플레이</button>
        </div>
      </div>
    `;
    this.modalEl.querySelector('#arpg-rm-retry')!.addEventListener('click', () => {
      this.audio.playUiClick();
      void this.startRun(this.selectedBiomeId, true);
    });
    this.modalEl.querySelector('#arpg-rm-title')!.addEventListener('click', () => {
      this.audio.playUiClick();
      this.returnToArenaSelect();
    });
    this.modalEl.querySelector('#arpg-rm-cancel')!.addEventListener('click', () => {
      this.audio.playUiClick();
      this.modalEl.hidden = true;
      this.mode = 'play';
    });
  }

  // =========================================================================
  // 45° Infinite Radar Minimap + HUD Sync + World Overlays
  // =========================================================================
  private drawMinimap(): void {
    const ctx = this.minimapCtx;
    const size = this.minimapCanvas.width;
    const half = size * 0.5;
    ctx.clearRect(0, 0, size, size);

    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 1, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = '#06070c';
    ctx.fillRect(0, 0, size, size);

    const scale = 1.95;
    const SQRT1_2 = Math.SQRT1_2;
    const toMini = (wx: number, wz: number): [number, number] => {
      const dx = wx - this.heroX;
      const dz = wz - this.heroZ;
      return [half + (dx - dz) * SQRT1_2 * scale, half + (dx + dz) * SQRT1_2 * scale];
    };

    // Subtle collider obstacle marks
    ctx.fillStyle = 'rgba(132, 120, 98, 0.36)';
    for (const c of this.world.getActiveColliders()) {
      const cx = (c.minX + c.maxX) * 0.5;
      const cz = (c.minZ + c.maxZ) * 0.5;
      if (Math.hypot(cx - this.heroX, cz - this.heroZ) > 36) continue;
      const [mx, my] = toMini(cx, cz);
      ctx.fillRect(mx - 1.5, my - 1.5, 3, 3);
    }

    // Light radius circle
    ctx.strokeStyle = 'rgba(255, 196, 108, 0.2)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(half, half, 13 * scale * 0.78, 0, Math.PI * 2);
    ctx.stroke();

    // Shrines (bright emerald/cyan/gold diamonds)
    for (const sh of this.world.getActiveShrines()) {
      if (Math.hypot(sh.x - this.heroX, sh.z - this.heroZ) > 38) continue;
      const [sx, sy] = toMini(sh.x, sh.z);
      ctx.fillStyle = sh.kind === 'heal' ? '#52f29b' : sh.kind === 'magnet' ? '#5ed8ff' : '#ffb848';
      ctx.beginPath();
      ctx.moveTo(sx, sy - 4);
      ctx.lineTo(sx + 4, sy);
      ctx.lineTo(sx, sy + 4);
      ctx.lineTo(sx - 4, sy);
      ctx.closePath();
      ctx.fill();
    }

    // Essence Crystals
    for (const es of this.essences) {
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

    // Enemies (Boss red, Elites gold, normal orange)
    for (const e of this.enemies) {
      if (e.dead) continue;
      const [mx, my] = toMini(e.x, e.z);
      ctx.fillStyle = e.archetype.isBoss ? '#ff3830' : e.isElite ? '#ffd24a' : '#e8683a';
      ctx.beginPath();
      ctx.arc(mx, my, e.archetype.isBoss ? 4.0 : e.isElite ? 3.2 : 1.9, 0, Math.PI * 2);
      ctx.fill();
    }

    // Hero Arrow
    const fdx = Math.sin(this.heroFacing);
    const fdz = Math.cos(this.heroFacing);
    const screenAng = Math.atan2((fdx + fdz) * SQRT1_2, (fdx - fdz) * SQRT1_2);
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(screenAng);
    ctx.fillStyle = '#fff5dc';
    ctx.beginPath();
    ctx.moveTo(5.8, 0);
    ctx.lineTo(-3.8, -3.5);
    ctx.lineTo(-2.0, 0);
    ctx.lineTo(-3.8, 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  private syncHud(): void {
    const hpPct = Math.max(0, Math.min(100, (this.heroHp / Math.max(1, this.heroMaxHp)) * 100));
    this.hpFillEl.style.height = `${hpPct}%`;
    this.hpNumEl.textContent = `${Math.ceil(this.heroHp)}`;
    this.xpFillEl.style.width = `${Math.min(100, (this.heroXp / Math.max(1, this.nextLevelXp)) * 100)}%`;

    this.wwSlotBtn.classList.toggle('active-ch', this.whirlwindEnabled);
    this.wwSlotKeyEl.textContent = this.whirlwindEnabled ? 'ON' : 'OFF';

    // Survival Clock & Phase
    this.timerClockEl.textContent = this.formatClock(this.runElapsed);
    const phase = getWavePhase(this.runElapsed, this.currentBiome);
    this.timerPhaseEl.textContent = this.endlessMode ? `${phase.phaseName} · 무한` : `${phase.phaseName} / 10:00`;

    this.potionBtn.classList.toggle('on-cd', this.potionCd > 0);
    if (this.potionCd > 0) {
      this.potionMaskEl.style.transform = `scaleY(${Math.min(1, this.potionCd / HERO_BASE_STATS.potionCooldown)})`;
      this.potionCdEl.textContent = this.potionCd >= 10 ? Math.ceil(this.potionCd).toString() : this.potionCd.toFixed(1);
    } else {
      this.potionMaskEl.style.transform = 'scaleY(0)';
      this.potionCdEl.textContent = '';
    }

    const rollCap = this.getRollCooldown();
    this.rollBtn.classList.toggle('on-cd', this.rollCd > 0);
    if (this.rollCd > 0) {
      this.rollMaskEl.style.transform = `scaleY(${Math.min(1, this.rollCd / rollCap)})`;
      this.rollCdEl.textContent = this.rollCd.toFixed(1);
    } else {
      this.rollMaskEl.style.transform = 'scaleY(0)';
      this.rollCdEl.textContent = '';
    }

    const targetEnemy =
      this.enemies.find((e) => !e.dead && e.id === this.hoveredEnemyId) ??
      this.enemies.find((e) => !e.dead && e.archetype.isBoss) ??
      this.enemies.find((e) => !e.dead && e.isElite);

    if (targetEnemy) {
      this.targetPlateEl.hidden = false;
      this.targetPlateEl.classList.toggle('is-boss', Boolean(targetEnemy.archetype.isBoss || targetEnemy.isElite));
      this.targetPlateEl.classList.remove('is-destruct');
      this.targetNameEl.textContent = targetEnemy.displayName;
      this.targetRoleEl.textContent = `[${targetEnemy.archetype.roleLabel}]`;
      this.targetFillEl.style.width = `${Math.max(0, (targetEnemy.hp / targetEnemy.maxHp) * 100)}%`;
      this.targetHpNumEl.textContent = `${Math.ceil(targetEnemy.hp)} / ${targetEnemy.maxHp}`;
    } else {
      this.targetPlateEl.hidden = true;
    }

    if ((this.frameCounter % 6) === 0) {
      this.drawMinimap();
    }
  }

  private drawWorldOverlays(): void {
    const ctx = this.fxCtx;
    for (const e of this.enemies) {
      if (e.dead || (!e.isElite && !e.archetype.isBoss && e.hp >= e.maxHp)) continue;
      this.tmpProj.set(e.x, 2.25 * e.archetype.scale, e.z).project(this.camera);
      if (this.tmpProj.z > 1) continue;
      const sx = (this.tmpProj.x * 0.5 + 0.5) * this.viewW;
      const sy = (-this.tmpProj.y * 0.5 + 0.5) * this.viewH;
      const w = e.archetype.isBoss ? 72 : e.isElite ? 54 : 38;
      const h = e.archetype.isBoss ? 7 : 4.5;
      const pct = Math.max(0, e.hp / e.maxHp);

      ctx.fillStyle = 'rgba(6, 6, 10, 0.88)';
      ctx.fillRect(sx - w * 0.5 - 1, sy - 1, w + 2, h + 2);
      ctx.fillStyle = e.archetype.isBoss ? '#ff3c2e' : e.isElite ? '#ffd24a' : '#d63232';
      ctx.fillRect(sx - w * 0.5, sy, w * pct, h);
    }

    // Crisp floating Shrine badges when close
    ctx.save();
    ctx.font = '700 11px Pretendard, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const sh of this.world.getActiveShrines()) {
      if (Math.hypot(sh.x - this.heroX, sh.z - this.heroZ) > 15) continue;
      this.tmpProj.set(sh.x, 2.3, sh.z).project(this.camera);
      if (this.tmpProj.z > 1) continue;
      const sx = (this.tmpProj.x * 0.5 + 0.5) * this.viewW;
      const sy = (-this.tmpProj.y * 0.5 + 0.5) * this.viewH;
      const txt = `✦ ${sh.name}`;
      const tw = ctx.measureText(txt).width + 12;
      ctx.fillStyle = 'rgba(6, 7, 11, 0.85)';
      ctx.fillRect(sx - tw * 0.5, sy - 10, tw, 20);
      ctx.strokeStyle = '#' + sh.colorHex.toString(16).padStart(6, '0');
      ctx.strokeRect(sx - tw * 0.5, sy - 10, tw, 20);
      ctx.fillStyle = '#fff5dc';
      ctx.fillText(txt, sx, sy + 0.5);
    }
    ctx.restore();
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
    this.heroLight.intensity = 10.8 + Math.sin(this.elapsed * 5.2) * 0.45 + Math.sin(this.elapsed * 13.7) * 0.2;

    this.renderer.render(this.scene, this.camera);
    this.floatingText.updateAndRender(renderDt, this.camera);
    if (this.mode === 'play') {
      this.drawWorldOverlays();
    }
  }

  private spawnLabel(text: string, x: number, y: number, z: number, color: string, scale = 1): void {
    this.floatingText.spawn(x, y, z, text, color, Math.round(16 * scale));
  }
}
