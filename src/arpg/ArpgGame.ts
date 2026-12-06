import * as THREE from 'three';
import { GameLoop } from '@/engine/GameLoop';
import { InputManager } from '@/engine/InputManager';
import { FloatingTextLayer } from '@/ui/FloatingTextLayer';
import { ArpgAudio } from './ArpgAudio';
import { ArpgVfx, VFX_TILE, type LootBeamHandle } from './ArpgVfx';
import { ArpgAssetBank, type AnimKey, type SpawnedActor } from './CharacterRig';
import {
  buildCatacombMap,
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
import { DungeonWorld, type ActiveDestructible } from './DungeonWorld';
import { WhirlwindCyclone3D, type WhirlwindMutationVisuals } from './WhirlwindCyclone3D';
import {
  DNA_FAMILY_META,
  DUO_RESONANCES,
  ENEMY_ARCHETYPES,
  ESSENCE_POOL,
  HERO_BASE_STATS,
  HERO_STARTER_WEAPON,
  RARITY_COLORS,
  WEAPON_LOOT_POOL,
  type DnaFamily,
  type DuoResonanceDef,
  type EnemyArchetype,
  type EssenceId,
  type ItemRarity,
  type WeaponItem,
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

interface DroppedLoot {
  id: number;
  item: WeaponItem;
  x: number;
  z: number;
  beam: LootBeamHandle;
  weaponMesh: THREE.Object3D | null;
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

interface SwingState {
  active: boolean;
  step: number; // 0 = horiz cleave, 1 = overhead chop, 2 = jump-slam finisher
  elapsed: number;
  impactTime: number;
  totalTime: number;
  impactFired: boolean;
  facing: number;
  lungeSpeed: number;
  targetEnemyId: number | null;
  targetDestructId: number | null;
}

interface WhirlwindComputedStats {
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

type ClickTarget =
  | { kind: 'enemy'; id: number }
  | { kind: 'destruct'; id: number }
  | { kind: 'essence'; id: number }
  | { kind: 'point'; x: number; z: number }
  | null;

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

  // Hero State (Single Signature Skill Skeleton Warrior: Lv 1 Bare-Bones -> Lv 2 Whirlwind Awakening -> 6 DNA Essence Sockets)
  private heroActor: SpawnedActor | null = null;
  private heroX = 0;
  private heroZ = 0;
  private heroFacing = Math.PI * 0.75;
  private heroHp = HERO_BASE_STATS.maxHp;
  private heroMaxHp = HERO_BASE_STATS.maxHp;
  private heroLevel = 1;
  private heroXp = 0;
  private nextLevelXp = 65; // First Scouting Party (Footman 35 + Ranger 38 = 73 XP) triggers Lv 2 Awakening!
  private heroGold = 0;
  private heroWeapon: WeaponItem = { ...HERO_STARTER_WEAPON };
  private defeatedParties = new Set<string>();

  // Signature Skill & DNA Essence Evolution State
  private whirlwindUnlocked = false;
  private essenceSockets: EssenceSocketState[] = [];
  private familyKills: Record<DnaFamily, number> = { melee: 0, ranged: 0, magic: 0 };
  private pendingModalChoices: Array<() => void> = [];

  // Cooldowns (D = Potion, F = Combat Roll)
  private potionCd = 0;
  private rollCd = 0;

  // Input / Click-to-Attack / Channeling State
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

  // Frame-Synced 3-Hit Melee Combo State
  private swing: SwingState = {
    active: false,
    step: 0,
    elapsed: 0,
    impactTime: 0.16,
    totalTime: 0.56,
    impactFired: false,
    facing: 0,
    lungeSpeed: 0,
    targetEnemyId: null,
    targetDestructId: null,
  };
  private comboStep = 0;
  private comboResetTimer = 0;
  private attackCooldown = 0;
  private heroHitstopTimer = 0;
  private hurtGrace = 0;
  private essencePickupDelay = 0;
  private stepSoundTimer = 0;

  // Active Whirlwind & Mutation Timers
  private isChannelingWhirlwind = false;
  private whirlwindTickTimer = 0;
  private whirlwindTickCount = 0;
  private bladeHailTimer = 0;
  private thunderArcTimer = 0;
  private flamePatchTickTimer = 0;
  private cryoBlastTimer = 0;

  // Active 360° Combat Roll State (F)
  private rollState: { active: boolean; elapsed: number; duration: number; dirX: number; dirZ: number; dustTimer: number } = {
    active: false,
    elapsed: 0,
    duration: 0.38,
    dirX: 0,
    dirZ: 1,
    dustTimer: 0,
  };

  // Camera & Visceral Screen Punch
  private camX = 0;
  private camZ = 0;
  private camShake = 0;
  private camPunchX = 0;
  private camPunchZ = 0;
  private camZoom = 1.0;
  private frustumSize = 14.4;
  private viewW = 1280;
  private viewH = 800;

  // Entities & 2-Tier Fog-of-War Grid (0 = pitch-black unexplored, 1 = dim explored memory, 2 = active LOS)
  private enemies: ActiveEnemy[] = [];
  private projectiles: EnemyProjectile[] = [];
  private heroProjectiles: HeroProjectile[] = [];
  private loots: DroppedLoot[] = [];
  private essences: DroppedEssence[] = [];
  private nextEntityId = 1;
  private nearbyLoot: DroppedLoot | null = null;
  private readonly fogGrid = new Uint8Array(MAP_ROWS * MAP_COLS);
  private frameCounter = 0;
  private lastRoomName = '지하묘역 초입';

  private readonly enemyShotGeo = new THREE.ConeGeometry(0.1, 0.72, 6);
  private readonly boneDaggerGeo = new THREE.ConeGeometry(0.11, 0.78, 5);
  private readonly crystalGeo = new THREE.OctahedronGeometry(0.32, 0);

  // UI Elements
  private uiEl!: HTMLElement;
  private loadingEl!: HTMLElement;
  private titleEl!: HTMLElement;
  private hudEl!: HTMLElement;
  private roomTitleEl!: HTMLElement;
  private tierBadgeEl!: HTMLElement;
  private goldEl!: HTMLElement;
  private partyCountEl!: HTMLElement;
  private xpFillEl!: HTMLElement;
  private duoStripEl!: HTMLElement;
  private targetPlateEl!: HTMLElement;
  private targetNameEl!: HTMLElement;
  private targetRoleEl!: HTMLElement;
  private targetFillEl!: HTMLElement;
  private targetHpNumEl!: HTMLElement;
  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;
  private hpFillEl!: HTMLElement;
  private hpNumEl!: HTMLElement;
  private wwSlotBtn!: HTMLButtonElement;
  private wwLockTagEl!: HTMLElement;
  private potionBtn!: HTMLButtonElement;
  private potionMaskEl!: HTMLElement;
  private potionCdEl!: HTMLElement;
  private rollBtn!: HTMLButtonElement;
  private rollMaskEl!: HTMLElement;
  private rollCdEl!: HTMLElement;
  private essenceRackEl!: HTMLElement;
  private weaponPlaqueEl!: HTMLElement;
  private lootPillEl!: HTMLElement;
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

    // 2. Diablo 1 Light Radius & Deep Catacomb Darkness!
    // Ortho camera sits 27.82u from focus -> Fog(30.5, 47.0) keeps 0% washout on hero while outer rooms plunge into brooding ink!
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

    // Warm Diablo 1 Hero Light Radius (carves crisp golden torch pool out of pitch-dark stone crypt!)
    this.heroLight = new THREE.PointLight(0xffa64d, 10.5, 14.8, 1.48);
    this.heroLight.position.set(0, 3.25, 0);
    this.scene.add(this.heroLight);

    // Target Hover / Click Ground Ring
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

    // 4. 100% 3D World, VFX & True Diablo 2 5-Layer Volumetric Tornado Cyclone!
    this.world = new DungeonWorld(this.scene);
    this.vfx = new ArpgVfx(this.scene);
    this.cyclone = new WhirlwindCyclone3D(this.scene);

    // 5. Build Focused Gothic Diablo UI & Bind PC/Mobile Controls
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
    const map = buildCatacombMap(2026);
    await this.world.loadMap(map);
    this.spawnTitleDiorama(map);
    this.loadingEl.hidden = true;
    this.titleEl.hidden = false;
    this.mode = 'title';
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
      rightWeapon: this.heroWeapon.rightAsset,
      leftWeapon: this.heroWeapon.leftAsset,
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
  // Focused Gothic Diablo UI:
  //   [Blood Orb] + [LMB | RMB(휠윈드) | D | F  ||  6 Essence Sockets] + [Illustrated Weapon Plaque]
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
          <span class="title-kicker">SINGLE-SKILL EVOLUTION · DARK ARPG</span>
          <h1 class="title-logo">NOBODY</h1>
          <div class="title-divider"></div>
          <div class="title-sub">맨몸 해골에서 폭풍의 군주로 — 휠윈드 DNA 진화 액션</div>
        </div>
        <div class="title-bottom">
          <div class="title-key-hint">
            <span><b>좌클릭</b> 이동 · 3연타 검격 · 파괴</span>
            <span><b>우클릭 / Q</b> 휠윈드 (Lv.2 각성)</span>
            <span><b>D</b> 영혼 회복</span>
            <span><b>F</b> 360° 구르기</span>
            <span><b>정수 흡수</b> 모험가 처치 → 휠윈드 진화</span>
          </div>
          <button type="button" class="play-cta" id="arpg-start-btn">지하묘역 각성</button>
        </div>
      </section>

      <section class="arpg-hud" id="arpg-hud" hidden>
        <div class="hud-tl">
          <div class="room-head">
            <div class="room-title" id="arpg-room-title">지하묘역 초입</div>
            <span class="hero-tier-badge" id="arpg-tier-badge">Lv.1 맨몸 해골</span>
          </div>
          <div class="status-row">
            <span>금화 <b id="arpg-gold">0</b></span>
            <span>원정대 <b id="arpg-parties">0/5</b></span>
          </div>
          <div class="status-xp" title="경험치"><div class="status-xp-fill" id="arpg-xp-fill"></div></div>
          <div class="duo-strip" id="arpg-duo-strip"></div>
        </div>

        <div class="target-plate" id="arpg-target-plate" hidden>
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
          <div class="minimap-compass">
            <canvas class="minimap" id="arpg-minimap" width="104" height="104" aria-label="던전 지도"></canvas>
            <img class="minimap-bezel" src="/assets/arpg/ui/orb-border.png" alt="" />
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
        <div class="loot-pill" id="arpg-loot-pill" hidden></div>

        <div class="joy-base" id="arpg-joy-base"><div class="joy-knob" id="arpg-joy-knob"></div></div>

        <div class="hud-bottom">
          <div class="hp-orb-wrap" aria-label="생명력">
            <div class="hp-orb-glass">
              <div class="hp-liquid" id="arpg-hp-fill"></div>
              <div class="hp-orb-shine"></div>
            </div>
            <img class="hp-orb-frame" src="/assets/arpg/ui/orb-border.png" alt="" />
            <div class="hp-orb-text"><span id="arpg-hp-num">230</span><small>HP</small></div>
          </div>

          <div class="skill-dock" id="arpg-skill-dock">
            <button type="button" class="skill-slot" id="arpg-slot-lmb" title="기본 3연타 검격 (좌클릭)">
              <img class="slot-art" src="/assets/arpg/ui/icon-lmb.png" alt="기본 공격" />
              <span class="slot-key">LMB</span>
            </button>

            <button type="button" class="skill-slot locked" id="arpg-slot-ww" title="주력기: 뼈 휠윈드 (Lv.2 각성 · 우클릭 / Q 유지)">
              <img class="slot-art" src="/assets/arpg/ui/icon-q.png" alt="뼈 휠윈드" />
              <span class="slot-key">RMB</span>
              <span class="slot-lock-tag" id="arpg-ww-lock">Lv.2</span>
            </button>

            <div class="dock-sep"></div>

            <button type="button" class="skill-slot" id="arpg-slot-d" title="영혼 회복 물약 (D)">
              <img class="slot-art" src="/assets/arpg/ui/icon-d.png" alt="영혼 회복" />
              <span class="slot-key">D</span>
              <span class="slot-cd-mask" id="arpg-d-mask"></span>
              <span class="slot-cd-text" id="arpg-d-cd"></span>
            </button>

            <button type="button" class="skill-slot" id="arpg-slot-f" title="360° 회피 구르기 (F)">
              <img class="slot-art" src="/assets/arpg/ui/icon-f.png" alt="구르기" />
              <span class="slot-key">F</span>
              <span class="slot-cd-mask" id="arpg-f-mask"></span>
              <span class="slot-cd-text" id="arpg-f-cd"></span>
            </button>

            <div class="dock-sep"></div>

            <div class="essence-rack" id="arpg-essence-rack" aria-label="휠윈드 DNA 정수 소켓"></div>
          </div>

          <div class="weapon-plaque" id="arpg-weapon-plaque"></div>
        </div>
      </section>

      <div class="arpg-modal" id="arpg-modal" hidden></div>
    `;
    this.rootEl.appendChild(this.uiEl);

    this.loadingEl = this.uiEl.querySelector('#arpg-loading')!;
    this.titleEl = this.uiEl.querySelector('#arpg-title')!;
    this.hudEl = this.uiEl.querySelector('#arpg-hud')!;
    this.roomTitleEl = this.uiEl.querySelector('#arpg-room-title')!;
    this.tierBadgeEl = this.uiEl.querySelector('#arpg-tier-badge')!;
    this.goldEl = this.uiEl.querySelector('#arpg-gold')!;
    this.partyCountEl = this.uiEl.querySelector('#arpg-parties')!;
    this.xpFillEl = this.uiEl.querySelector('#arpg-xp-fill')!;
    this.duoStripEl = this.uiEl.querySelector('#arpg-duo-strip')!;
    this.targetPlateEl = this.uiEl.querySelector('#arpg-target-plate')!;
    this.targetNameEl = this.uiEl.querySelector('#arpg-target-name')!;
    this.targetRoleEl = this.uiEl.querySelector('#arpg-target-role')!;
    this.targetFillEl = this.uiEl.querySelector('#arpg-target-fill')!;
    this.targetHpNumEl = this.uiEl.querySelector('#arpg-target-hp-num')!;
    this.minimapCanvas = this.uiEl.querySelector('#arpg-minimap')!;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.hpFillEl = this.uiEl.querySelector('#arpg-hp-fill')!;
    this.hpNumEl = this.uiEl.querySelector('#arpg-hp-num')!;
    this.wwSlotBtn = this.uiEl.querySelector('#arpg-slot-ww')!;
    this.wwLockTagEl = this.uiEl.querySelector('#arpg-ww-lock')!;
    this.potionBtn = this.uiEl.querySelector('#arpg-slot-d')!;
    this.potionMaskEl = this.uiEl.querySelector('#arpg-d-mask')!;
    this.potionCdEl = this.uiEl.querySelector('#arpg-d-cd')!;
    this.rollBtn = this.uiEl.querySelector('#arpg-slot-f')!;
    this.rollMaskEl = this.uiEl.querySelector('#arpg-f-mask')!;
    this.rollCdEl = this.uiEl.querySelector('#arpg-f-cd')!;
    this.essenceRackEl = this.uiEl.querySelector('#arpg-essence-rack')!;
    this.weaponPlaqueEl = this.uiEl.querySelector('#arpg-weapon-plaque')!;
    this.lootPillEl = this.uiEl.querySelector('#arpg-loot-pill')!;
    this.bannerEl = this.uiEl.querySelector('#arpg-banner')!;
    this.modalEl = this.uiEl.querySelector('#arpg-modal')!;
    this.muteBtnEl = this.uiEl.querySelector('#arpg-mute-btn')!;

    // Wire Dock Action Buttons (supports mobile touch + desktop clicks!)
    this.uiEl.querySelector('#arpg-slot-lmb')!.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audio.ensureUnlocked();
      this.triggerBasicAttackButton();
    });

    this.wwSlotBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audio.ensureUnlocked();
      if (!this.whirlwindUnlocked) {
        this.spawnLabel('Lv.2 달성 시 휠윈드 각성!', this.heroX, 2.3, this.heroZ, '#e8c982', 1.05);
        return;
      }
      this.qKeyDown = true;
      this.swing.active = false;
      this.clickTarget = null;
    });
    const stopWw = () => {
      this.qKeyDown = false;
    };
    this.wwSlotBtn.addEventListener('pointerup', stopWw);
    this.wwSlotBtn.addEventListener('pointerleave', stopWw);
    this.wwSlotBtn.addEventListener('pointercancel', stopWw);

    this.potionBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audio.ensureUnlocked();
      this.castPotion();
    });

    this.rollBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audio.ensureUnlocked();
      this.castRoll();
    });

    this.uiEl.querySelector('#arpg-start-btn')!.addEventListener('click', () => {
      this.audio.ensureUnlocked();
      this.audio.playUiClick();
      void this.startNewRun();
    });

    this.muteBtnEl.addEventListener('click', () => {
      const m = this.audio.toggleMute();
      this.muteBtnEl.innerHTML = m ? MUTE_ICON_OFF : MUTE_ICON_ON;
    });

    this.uiEl.querySelector('#arpg-reset-btn')!.addEventListener('click', () => {
      this.audio.playUiClick();
      void this.startNewRun();
    });
  }

  private bindControls(): void {
    const canvas = this.renderer.domElement;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      this.updateCursorRaycast(e.clientX, e.clientY);
    });

    canvas.addEventListener('pointerdown', (e) => {
      if (this.mode !== 'play' || e.pointerType === 'touch') return;
      this.audio.ensureUnlocked();
      this.updateCursorRaycast(e.clientX, e.clientY);

      if (e.button === 0) {
        this.lmbDown = true;
        this.handleLeftClickAction();
      } else if (e.button === 2) {
        if (!this.whirlwindUnlocked) {
          this.spawnLabel('Lv.2 각성 필요!', this.heroX, 2.25, this.heroZ, '#e8c982', 1.0);
          return;
        }
        // Zero-lag instant cancel from LMB swing into 3D Volumetric Tornado Whirlwind!
        this.rmbDown = true;
        this.swing.active = false;
        this.clickTarget = null;
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (e.button === 0) this.lmbDown = false;
      if (e.button === 2) this.rmbDown = false;
    });

    window.addEventListener('keydown', (e) => {
      if (this.mode === 'modal') {
        if (e.code === 'Digit1' && this.pendingModalChoices[0]) this.pendingModalChoices[0]();
        else if (e.code === 'Digit2' && this.pendingModalChoices[1]) this.pendingModalChoices[1]();
        else if (e.code === 'Digit3' && this.pendingModalChoices[2]) this.pendingModalChoices[2]();
        else if (e.code === 'Enter' && this.pendingModalChoices.length === 1) this.pendingModalChoices[0]();
        return;
      }
      if (this.mode !== 'play') return;
      this.audio.ensureUnlocked();

      if (e.code === 'KeyQ') {
        if (!this.whirlwindUnlocked) {
          if (!e.repeat) this.spawnLabel('Lv.2 각성 필요!', this.heroX, 2.25, this.heroZ, '#e8c982', 1.0);
          return;
        }
        this.qKeyDown = true;
        this.swing.active = false;
        this.clickTarget = null;
      } else if (e.code === 'KeyD' && !e.repeat) {
        this.castPotion();
      } else if (e.code === 'KeyF' && !e.repeat) {
        this.castRoll();
      } else if ((e.code === 'KeyG' || e.code === 'Space') && !e.repeat) {
        if (this.nearbyLoot) this.equipLoot(this.nearbyLoot);
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'KeyQ') this.qKeyDown = false;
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

    // Precision 3D ray-to-body-center target picking
    this.hoveredEnemyId = null;
    this.hoveredDestructId = null;
    if (!this.cursorValid) return;

    let bestDist = 1.35;
    for (const e of this.enemies) {
      if (e.dead) continue;
      this.tmpVecA.set(e.x, 0.95 * e.archetype.scale, e.z);
      const rayDist = Math.sqrt(this.raycaster.ray.distanceSqToPoint(this.tmpVecA));
      const floorDist = Math.hypot(e.x - this.cursorWorldX, e.z - this.cursorWorldZ);
      const d = Math.min(rayDist, floorDist);
      if (d < e.archetype.radius + 0.72 && d < bestDist) {
        bestDist = d;
        this.hoveredEnemyId = e.id;
      }
    }
    if (this.hoveredEnemyId === null) {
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
    }
  }

  private handleLeftClickAction(): void {
    if (!this.cursorValid) return;
    if (this.hoveredEnemyId !== null) {
      this.clickTarget = { kind: 'enemy', id: this.hoveredEnemyId };
      return;
    }
    if (this.hoveredDestructId !== null) {
      this.clickTarget = { kind: 'destruct', id: this.hoveredDestructId };
      return;
    }
    // Click on dropped DNA Essence Crystal to walk over & absorb
    for (const es of this.essences) {
      if (Math.hypot(es.x - this.cursorWorldX, es.z - this.cursorWorldZ) < 1.35) {
        if (this.whirlwindUnlocked && Math.hypot(es.x - this.heroX, es.z - this.heroZ) < 3.2) {
          this.collectEssence(es);
          return;
        }
        this.clickTarget = { kind: 'essence', id: es.id };
        return;
      }
    }
    // Click on dropped weapon loot to equip
    for (const l of this.loots) {
      if (Math.hypot(l.x - this.cursorWorldX, l.z - this.cursorWorldZ) < 1.3) {
        if (Math.hypot(l.x - this.heroX, l.z - this.heroZ) < 3.2) {
          this.equipLoot(l);
          return;
        }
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

  private triggerBasicAttackButton(): void {
    const nearEnemy = this.findNearestEnemy(6.5);
    if (nearEnemy) {
      this.clickTarget = { kind: 'enemy', id: nearEnemy.id };
      return;
    }
    const nearDestruct = this.findNearestDestructible(4.5);
    if (nearDestruct) {
      this.clickTarget = { kind: 'destruct', id: nearDestruct.id };
      return;
    }
    this.beginMeleeSwing(this.heroFacing, null, null);
  }

  // =========================================================================
  // Run Initialization & Handcrafted Human Adventurer Party Spawning
  // =========================================================================
  private async startNewRun(): Promise<void> {
    this.clearEntities();
    this.titleEl.hidden = true;
    this.modalEl.hidden = true;
    this.hudEl.hidden = false;
    this.audio.startAmbience();

    const map = buildCatacombMap(2026);
    await this.world.loadMap(map);

    this.heroActor = this.assets.spawnActor({
      model: 'Skeleton_Warrior',
      paletteId: 'skel_warrior',
      scale: 1.0,
      eyeGlowHex: 0xff6230,
      rightWeapon: HERO_STARTER_WEAPON.rightAsset,
      leftWeapon: HERO_STARTER_WEAPON.leftAsset,
      castShadow: true,
      uniqueMaterial: true,
    });
    this.heroX = map.spawnPoint.x;
    this.heroZ = map.spawnPoint.z;
    this.heroFacing = Math.PI * 0.75;
    this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
    this.heroActor.root.rotation.y = this.heroFacing;
    this.heroActor.play('awaken', { loop: false, fade: 0, speed: 1.35 });
    this.scene.add(this.heroActor.root);

    this.heroMaxHp = HERO_BASE_STATS.maxHp;
    this.heroHp = this.heroMaxHp;
    this.heroLevel = 1;
    this.heroXp = 0;
    this.nextLevelXp = 65;
    this.heroGold = 0;
    this.heroWeapon = { ...HERO_STARTER_WEAPON };
    this.defeatedParties.clear();
    this.fogGrid.fill(0);

    this.whirlwindUnlocked = false;
    this.essenceSockets = [];
    this.familyKills = { melee: 0, ranged: 0, magic: 0 };
    this.pendingModalChoices = [];

    this.potionCd = 0;
    this.rollCd = 0;
    this.swing.active = false;
    this.rollState.active = false;
    this.isChannelingWhirlwind = false;
    this.rmbDown = false;
    this.qKeyDown = false;
    this.lmbDown = false;
    this.whirlwindTickCount = 0;
    this.clickTarget = null;
    this.hurtGrace = 0;
    this.essencePickupDelay = 0;
    this.elapsed = 0;

    // Spawn all 5 Handcrafted Human Adventurer Parties
    for (const party of map.parties) {
      for (const m of party.members) {
        const arch = ENEMY_ARCHETYPES[m.archetypeId];
        if (!arch) continue;
        const pos = resolveMapCollision(party.homeX + m.offsetX, party.homeZ + m.offsetZ, arch.radius, map);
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
    this.updateWeaponPlaque();
    this.renderEssenceRack();
    this.refreshTierBadge();
    this.showBanner('잊혀진 지하묘역', '정찰대를 처치해 Lv.2 휠윈드를 각성하라');
    this.mode = 'play';
  }

  private clearEntities(): void {
    if (this.heroActor) {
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
    for (const l of this.loots) {
      l.beam.dispose();
      if (l.weaponMesh) this.scene.remove(l.weaponMesh);
    }
    this.loots = [];
    for (const es of this.essences) {
      es.beam.dispose();
      this.scene.remove(es.crystalMesh);
      (es.crystalMesh.material as THREE.Material).dispose();
    }
    this.essences = [];
    this.nearbyLoot = null;
    this.lootPillEl.hidden = true;
    this.targetPlateEl.hidden = true;
    this.vfx.clearBladeTrail();
    this.floatingText.reset();
  }

  // =========================================================================
  // Single-Skill Whirlwind Stats, Essence Synergy & Mutation Visual Calculator
  // =========================================================================
  private getEssenceRank(id: EssenceId): number {
    return this.essenceSockets.find((s) => s.id === id)?.rank ?? 0;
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

  private getWhirlwindStats(): WhirlwindComputedStats {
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

    let radiusMult = 1.0 + [0, 0.28, 0.52, 0.78][rColossal];
    if (this.heroWeapon.baseId === 'w_frost_greatsword') radiusMult += 0.12;
    if (this.heroWeapon.baseId === 'w_cinder_halberd') radiusMult += 0.2;

    const spinRateMult = 1.0 + [0, 0.28, 0.5, 0.75][rGale];
    const moveSpeedMult = 0.94 * (1.0 + [0, 0.25, 0.42, 0.6][rWind]);

    let dmgMult = 1.0 + [0, 0.22, 0.4, 0.62][rCrush] + [0, 0.14, 0.26, 0.38][rShatter];
    if (rVoid >= 3) dmgMult += 0.18;
    if (duoIds.has('duo_iron_shatter')) dmgMult += 0.2;
    if (this.heroWeapon.baseId === 'w_cinder_halberd') dmgMult += 0.25;

    const tickInterval = Math.max(0.075, 0.145 / spinRateMult);
    let critBonus = [0, 0.06, 0.12, 0.18][rGale];
    if (this.heroWeapon.baseId === 'w_knight_steel') critBonus += 0.08;
    const critDmgMult = duoIds.has('duo_crimson_hurricane') ? 2.05 : 1.75;

    const damageReduction = [0, 0.2, 0.32, 0.44][rIron];
    let shieldPierce = rShatter > 0 ? 1.0 : 0;
    if (this.heroWeapon.baseId === 'w_iron_cleaver') shieldPierce = Math.max(shieldPierce, 0.5);

    const executeThreshold = [0, 0.15, 0.2, 0.25][rShatter];
    const projDodge = [0, 0.2, 0.32, 0.45][rWind];
    const leechPerHit = [0, 2.0, 3.5, 5.0][rBlood] * (duoIds.has('duo_crimson_hurricane') ? 1.4 : 1.0);
    const thornsDmg = [0, 18, 30, 45][rIron] * (duoIds.has('duo_iron_shatter') ? 2.0 : 1.0);

    const baseRange = Math.max(2.65, this.heroWeapon.range + 0.55);

    return {
      radius: baseRange * radiusMult,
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
        radiusMult,
        spinRateMult,
        lightning: rThunder > 0,
        flameTrail: rInferno > 0,
        frost: rRime > 0,
        gravity: rVoid > 0,
        boneDaggers: rBlade > 0,
        ironBulwark: rIron > 0,
        bloodLeech: rBlood > 0,
        baseWeaponHex: this.weaponElementColor(),
      },
    };
  }

  private getEffectiveDamage(): number {
    const levelMult = 1 + (this.heroLevel - 1) * 0.08;
    return this.heroWeapon.damage * levelMult;
  }

  private getEffectiveRange(): number {
    return this.heroWeapon.range;
  }

  // =========================================================================
  // Level 2 Signature Skill Awakening & 3-Card DNA Essence Imprint Modals
  // =========================================================================
  private openAwakeningModal(): void {
    this.mode = 'modal';
    this.lmbDown = false;
    this.rmbDown = false;
    this.qKeyDown = false;
    this.swing.active = false;
    this.clickTarget = null;

    this.modalEl.hidden = false;
    this.modalEl.innerHTML = `
      <div class="modal-card">
        <div class="modal-kicker">LEVEL 2 · SIGNATURE SKILL AWAKENING</div>
        <h2>주력기 각성</h2>
        <p>맨몸 해골의 굴레를 벗어던지고 단 하나의 주력기를 선택하세요.<br/>선택한 주력기는 처치한 모험가의 DNA 정수로 끝없이 진화합니다.</p>
        <div class="draft-grid four-col">
          <button type="button" class="draft-card" id="arpg-awake-ww" style="--card-col:#f09434">
            <img src="/assets/arpg/ui/icon-q.png" alt="뼈 휠윈드" />
            <span class="draft-tag">선택 가능 · 우클릭 / Q</span>
            <strong>뼈 휠윈드</strong>
            <span class="draft-desc">거대한 3D 회오리 폭풍을 일으켜 사방의 모험가를 갈아버리고, 근접·원거리·마법 정수로 진화합니다.</span>
            <span class="draft-synergy">단축키 [1] 각성</span>
          </button>

          <button type="button" class="draft-card" disabled style="--card-col:#998877">
            <img src="/assets/arpg/ui/icon-e.png" alt="뼈 돌격" />
            <span class="draft-tag">추후 업데이트</span>
            <strong>뼈 돌격</strong>
            <span class="draft-desc">전방을 꿰뚫는 직선 돌격과 지진 충격파로 진화하는 돌격형 주력기.</span>
          </button>

          <button type="button" class="draft-card" disabled style="--card-col:#998877">
            <img src="/assets/arpg/ui/icon-r.png" alt="불사의 광폭" />
            <span class="draft-tag">추후 업데이트</span>
            <strong>불사의 광폭</strong>
            <span class="draft-desc">처치와 피격으로 거대화·번개 폭주하는 버서커 주력기.</span>
          </button>

          <button type="button" class="draft-card" disabled style="--card-col:#998877">
            <img src="/assets/arpg/ui/icon-w.png" alt="해골 강타" />
            <span class="draft-tag">추후 업데이트</span>
            <strong>해골 강타</strong>
            <span class="draft-desc">단일 강타를 지면 균열과 압쇄로 진화시키는 파워배쉬 주력기.</span>
          </button>
        </div>
      </div>
    `;

    const unlockWw = () => {
      this.whirlwindUnlocked = true;
      this.essencePickupDelay = 0.85;
      this.pendingModalChoices = [];
      this.modalEl.hidden = true;
      this.mode = 'play';
      this.wwSlotBtn.classList.remove('locked');
      this.wwLockTagEl.hidden = true;
      this.refreshTierBadge();
      this.audio.playColossusActivate();
      this.vfx.emitNova(this.heroX, this.heroZ, 3.8, 0xf2b850, 0xfff5d6);
      this.addCameraPunch(0, 0, 0.52);
      this.showBanner('주력기 각성 · 뼈 휠윈드!', '우클릭(RMB) 또는 Q를 길게 유지 · 정수를 모아 진화하라');
      this.spawnLabel('뼈 휠윈드 각성!!', this.heroX, 2.7, this.heroZ, '#f7d983', 1.32);
    };

    this.pendingModalChoices = [unlockWw];
    this.modalEl.querySelector('#arpg-awake-ww')!.addEventListener('click', unlockWw);
  }

  private openEssenceDraftModal(family: DnaFamily): void {
    const familyEssences = Object.values(ESSENCE_POOL).filter((e) => e.family === family);
    const socketsFull = this.essenceSockets.length >= 6;

    // Candidate selection: if all 6 sockets are full, prioritize upgrading already-socketed essences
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
      // Every socket is maxed at Rank 3 -> bonus heal & gold!
      this.heroGold += 50;
      this.heroHp = Math.min(this.heroMaxHp, this.heroHp + 45);
      this.spawnLabel('정수 포화! +50G · +45 HP', this.heroX, 2.35, this.heroZ, '#f2c744', 1.15);
      return;
    }

    // Shuffle and pick up to 3 distinct cards
    const shuffled = [...candidates].sort(() => Math.random() - 0.5).slice(0, 3);
    const meta = DNA_FAMILY_META[family];

    this.mode = 'modal';
    this.lmbDown = false;
    this.rmbDown = false;
    this.qKeyDown = false;
    this.swing.active = false;
    this.clickTarget = null;

    const cardsHtml = shuffled
      .map((def, idx) => {
        const curRank = this.getEssenceRank(def.id);
        const nextRank = curRank + 1;
        const stars = '★'.repeat(nextRank);
        const rankBadge = curRank > 0 ? `강화 ${'★'.repeat(curRank)}→${stars}` : `신규 각인 · ${def.shortTag}`;
        const synergy = DUO_RESONANCES.find(
          (d) =>
            (d.pair[0] === def.id && this.getEssenceRank(d.pair[1]) > 0) ||
            (d.pair[1] === def.id && this.getEssenceRank(d.pair[0]) > 0),
        );
        return `
          <button type="button" class="draft-card" data-draft-idx="${idx}" style="--card-col:${def.accentHex}">
            <img src="${def.iconUrl}" alt="${def.name}" />
            <span class="draft-tag">[${idx + 1}] ${rankBadge}</span>
            <strong>${def.name}</strong>
            <span class="draft-desc">${def.rankDesc[nextRank - 1]}</span>
            ${synergy ? `<span class="draft-synergy">공명 시너지: ${synergy.name}</span>` : ''}
          </button>
        `;
      })
      .join('');

    this.modalEl.hidden = false;
    this.modalEl.innerHTML = `
      <div class="modal-card">
        <div class="modal-kicker" style="color:${meta.colorHex}">${meta.label} 흡수</div>
        <h2>휠윈드 DNA 정수 각인</h2>
        <p>모험가에게서 추출한 정수를 휠윈드에 각인해 외형과 성능을 진화시키세요.</p>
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
    const prevDuos = new Set(this.getActiveDuos().map((d) => d.id));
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
    this.audio.playLootDrop('rare');
    const accentNum = parseInt(def.accentHex.replace('#', ''), 16);
    this.vfx.emitNova(this.heroX, this.heroZ, 3.0, accentNum, 0xffffff);
    this.spawnLabel(`정수 각인: ${def.name}!`, this.heroX, 2.55, this.heroZ, def.accentHex, 1.24);

    // Check if a Cross-DNA Duo Resonance just awakened!
    const newDuos = this.getActiveDuos().filter((d) => !prevDuos.has(d.id));
    if (newDuos.length > 0) {
      const duo = newDuos[0];
      this.audio.playColossusActivate();
      this.showBanner(`DNA 공명 각성 · ${duo.name}!`, duo.desc);
    }
  }

  private renderEssenceRack(): void {
    let html = '';
    for (let i = 0; i < 6; i++) {
      const sock = this.essenceSockets[i];
      if (sock) {
        const def = ESSENCE_POOL[sock.id];
        html += `
          <div class="essence-socket filled" style="--ess-col:${def.accentHex}" title="${def.name} (★${sock.rank}) — ${def.rankDesc[sock.rank - 1]}">
            <img src="${def.iconUrl}" alt="${def.name}" />
            <span class="essence-rank-badge">${sock.rank}</span>
          </div>
        `;
      } else {
        html += `<div class="essence-socket" title="빈 DNA 정수 소켓 (모험가 처치 후 각인)"></div>`;
      }
    }
    this.essenceRackEl.innerHTML = html;

    const duos = this.getActiveDuos();
    this.duoStripEl.innerHTML = duos
      .map(
        (d) =>
          `<span class="duo-chip" style="--duo-col:${d.accentHex}" title="${d.desc}">✦ ${d.name}</span>`,
      )
      .join('');
  }

  private refreshTierBadge(): void {
    const label = !this.whirlwindUnlocked
      ? `Lv.${this.heroLevel} 맨몸 해골`
      : this.essenceSockets.length >= 4
        ? `Lv.${this.heroLevel} 폭풍의 군주`
        : `Lv.${this.heroLevel} 휠윈드 각성`;
    this.tierBadgeEl.textContent = label;
  }

  // =========================================================================
  // Frame-Synced 3-Hit Melee Combo, Potion (D) & 360° Combat Roll (F)
  // =========================================================================
  private beginMeleeSwing(facing: number, targetEnemyId: number | null, targetDestructId: number | null): void {
    if (!this.heroActor || this.swing.active || this.rollState.active) return;

    const step = this.comboStep;
    this.comboStep = (this.comboStep + 1) % 3;
    this.comboResetTimer = 1.65;

    // Verified high-velocity KayKit 1H sword combo + DEVASTATING 3rd-hit Jump-Slam Finisher!
    const clip: AnimKey = step === 0 ? 'slash_horiz' : step === 1 ? 'chop_1h' : 'chop_jump';
    const startTime = step === 0 ? 0.08 : step === 1 ? 0.22 : 0.14;
    const animSpeed = step === 0 ? 1.52 : step === 1 ? 1.48 : 1.32;
    const impactTime = step === 0 ? 0.16 : step === 1 ? 0.28 : 0.44;
    const totalTime = step === 0 ? 0.56 : step === 1 ? 0.56 : 0.82;

    this.heroFacing = facing;
    this.heroActor.play(clip, { loop: false, fade: 0.06, speed: animSpeed, startTime, force: true });
    this.audio.playSwordSwing(step, step === 2);

    this.swing = {
      active: true,
      step,
      elapsed: 0,
      impactTime,
      totalTime,
      impactFired: false,
      facing,
      lungeSpeed: step === 2 ? 3.8 : 1.9,
      targetEnemyId,
      targetDestructId,
    };
    this.attackCooldown = Math.max(totalTime, this.heroWeapon.attackInterval);
    this.vfx.clearBladeTrail();
  }

  private resolveMeleeImpact(): void {
    const isFinisher = this.swing.step === 2;
    const range = this.getEffectiveRange() + (isFinisher ? 0.85 : 0);
    const arcHalf = isFinisher ? 1.65 : 1.2;
    const fx = Math.sin(this.swing.facing);
    const fz = Math.cos(this.swing.facing);
    const elemColor = this.weaponElementColor();

    this.vfx.emitSlashBurst(this.heroX, this.heroZ, this.swing.facing, elemColor, isFinisher ? 4.4 : 3.1);
    if (isFinisher) {
      const slamX = this.heroX + fx * 1.55;
      const slamZ = this.heroZ + fz * 1.55;
      this.vfx.emitChargeSlam(slamX, slamZ, 2.55);
      this.audio.playChargeSlam();
    }

    let hitAny = false;
    let hadCrit = false;

    for (const e of this.enemies) {
      if (e.dead) continue;
      const dx = e.x - this.heroX;
      const dz = e.z - this.heroZ;
      const dist = Math.hypot(dx, dz);
      if (dist > range + e.archetype.radius) continue;

      const isExplicit = e.id === this.swing.targetEnemyId;
      const dot = dist > 0.01 ? (dx * fx + dz * fz) / dist : 1;
      if (!isExplicit && dot < Math.cos(arcHalf) && dist > 1.2) continue;

      const critChance = this.heroWeapon.critChance + (isFinisher ? 0.16 : 0);
      const isCrit = Math.random() < critChance;
      const dmg = Math.round(this.getEffectiveDamage() * (isFinisher ? 2.05 : 1.0) * (isCrit ? 1.75 : 1.0));
      this.damageEnemy(e, dmg, {
        crit: isCrit || isFinisher,
        finisher: isFinisher,
        knockback: isFinisher ? 12.5 : 5.2,
        stagger: isFinisher ? 0.54 : 0.25,
        color: isFinisher ? 0xffb84d : elemColor,
        shieldPierce: this.heroWeapon.baseId === 'w_iron_cleaver' ? 0.5 : 0,
      });
      if (isCrit) this.triggerWeaponCritPassive(e);
      hitAny = true;
      if (isCrit) hadCrit = true;
    }

    for (const d of this.world.destructibles) {
      if (!d.alive) continue;
      const dx = d.x - this.heroX;
      const dz = d.z - this.heroZ;
      const dist = Math.hypot(dx, dz);
      if (dist > range + d.radius + 0.35) continue;
      const isExplicit = d.id === this.swing.targetDestructId;
      const dot = dist > 0.01 ? (dx * fx + dz * fz) / dist : 1;
      if (!isExplicit && dot < Math.cos(arcHalf) && dist > 1.1) continue;

      this.hitDestructible(d, Math.round(this.getEffectiveDamage() * (isFinisher ? 2.0 : 1.0)));
      hitAny = true;
    }

    if (hitAny || isFinisher) {
      if (hitAny) {
        this.heroHitstopTimer = isFinisher ? 0.085 : hadCrit ? 0.06 : 0.038;
      }
      this.addCameraPunch(
        fx * (isFinisher ? 0.68 : 0.28),
        fz * (isFinisher ? 0.68 : 0.28),
        isFinisher ? 0.62 : hadCrit ? 0.42 : 0.24,
      );
    }
  }

  private triggerWeaponCritPassive(primaryTarget: ActiveEnemy): void {
    if (this.heroWeapon.baseId === 'w_storm_hammer') {
      this.fireChainLightning(primaryTarget.x, primaryTarget.z, 2, 5.5, Math.round(this.getEffectiveDamage() * 0.55), false, primaryTarget.id);
    } else if (this.heroWeapon.baseId === 'w_cinder_halberd') {
      this.vfx.emitNova(primaryTarget.x, primaryTarget.z, 3.0, 0xff5a18, 0xffe49c);
      const novaDmg = Math.round(this.getEffectiveDamage() * 0.65);
      for (const o of this.enemies) {
        if (!o.dead && o.id !== primaryTarget.id && Math.hypot(o.x - primaryTarget.x, o.z - primaryTarget.z) <= 3.0 + o.archetype.radius) {
          this.damageEnemy(o, novaDmg, { crit: false, knockback: 3.0, stagger: 0.15, color: 0xff6e2e });
        }
      }
    }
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
    this.swing.active = false;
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
    skipEnemyId = -1,
  ): void {
    let curX = originX;
    let curZ = originZ;
    const visited = new Set<number>();
    if (skipEnemyId >= 0) visited.add(skipEnemyId);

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
      const isCrit = guaranteedCrit || Math.random() < this.heroWeapon.critChance;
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
    this.audio.playSwordSwing(0, false);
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
  // Damage, Party Alerting, Destructibles, DNA Essence Crystals & Diablo Loot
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
    opts: { crit?: boolean; finisher?: boolean; knockback: number; stagger: number; color: number; shieldPierce?: number },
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
    e.hitstopTimer = opts.finisher || opts.crit ? 0.065 : 0.032;

    const armored = e.archetype.model === 'Knight' || Boolean(e.archetype.isBoss);
    this.audio.playMeleeHit({ crit: opts.crit, armored, finisher: opts.finisher, blocked });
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

    if (this.heroWeapon.element === 'frost') {
      e.slowTimer = Math.max(e.slowTimer, 2.0);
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

    if (this.clickTarget?.kind === 'enemy' && this.clickTarget.id === e.id) {
      this.clickTarget = null;
    }

    this.heroGold += e.archetype.goldValue;
    this.heroXp += e.archetype.xpValue;
    this.vfx.emitDebrisBurst(e.x, e.z, e.archetype.isBoss ? 18 : 7, 0xffd84a, 'gold');

    // DNA Essence Crystal Drop Logic:
    //  - 1st kill of EACH DNA family (melee / ranged / magic) is 100% guaranteed to drop!
    //  - Every 2nd kill of that family + any Elite/Boss guarantees another Crystal!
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

    // Illustrated Weapon Loot Drop check
    if (e.archetype.isBoss) {
      this.heroHitstopTimer = 0.1;
      this.addCameraPunch(0, 0, 0.78);
      this.spawnLootDrop(e.x, e.z, 'unique');
    } else if (e.archetype.role === 'tank' || e.archetype.role === 'healer' || Math.random() < 0.32) {
      this.spawnLootDrop(e.x, e.z, e.archetype.role === 'tank' ? 'rare' : 'magic');
    }

    // Level-Up check (Lv 1 -> Lv 2 opens Signature Skill Awakening Modal!)
    let triggerAwakening = false;
    while (this.heroXp >= this.nextLevelXp) {
      this.heroXp -= this.nextLevelXp;
      this.heroLevel++;
      this.nextLevelXp = Math.round(this.nextLevelXp * 1.42 + 45);
      this.heroMaxHp += 22;
      this.heroHp = Math.min(this.heroMaxHp, this.heroHp + 40);
      this.refreshTierBadge();
      this.vfx.emitNova(this.heroX, this.heroZ, 3.0, 0xf2c744, 0xffffff);
      this.spawnLabel(`LEVEL ${this.heroLevel}!`, this.heroX, 2.75, this.heroZ, '#f7d983', 1.32);

      if (this.heroLevel >= 2 && !this.whirlwindUnlocked) {
        triggerAwakening = true;
      }
    }

    // Party wipeout check
    const remainingInParty = this.enemies.some((o) => !o.dead && o.partyId === e.partyId);
    if (!remainingInParty && !this.defeatedParties.has(e.partyId)) {
      this.defeatedParties.add(e.partyId);
      if (!triggerAwakening) {
        this.showBanner(`${e.partyName} 전멸!`, `지하묘역 수호 (${this.defeatedParties.size}/${this.world.map.parties.length})`);
      }
      if (this.defeatedParties.size >= this.world.map.parties.length) {
        setTimeout(() => {
          if (this.mode === 'play') this.triggerEndModal(true);
        }, 1200);
      }
    }

    if (triggerAwakening) {
      this.openAwakeningModal();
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
    this.audio.playLootDrop('magic');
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

      if (d.guaranteedLoot) {
        this.spawnLootDrop(d.x, d.z, d.guaranteedLoot);
      } else if (d.kind === 'chest') {
        this.spawnLootDrop(d.x, d.z, 'rare');
      } else if (Math.random() < 0.25) {
        this.heroHp = Math.min(this.heroMaxHp, this.heroHp + 18);
        this.spawnLabel('+18 HP', d.x, 1.5, d.z, '#6dff9e', 0.92);
      }
    }
  }

  private spawnLootDrop(x: number, z: number, minRarity: ItemRarity): void {
    const order: ItemRarity[] = ['common', 'magic', 'rare', 'unique'];
    const minIdx = order.indexOf(minRarity);
    const eligible = WEAPON_LOOT_POOL.filter((w) => order.indexOf(w.rarity) >= minIdx);
    const base = (eligible.length ? eligible : WEAPON_LOOT_POOL)[Math.floor(Math.random() * (eligible.length || WEAPON_LOOT_POOL.length))];
    if (!base) return;

    const item: WeaponItem = {
      ...base,
      id: `${base.id}_${this.nextEntityId++}`,
      damage: Math.round(base.damage * (0.95 + Math.random() * 0.12)),
    };
    const col = RARITY_COLORS[item.rarity];
    const lx = x + (Math.random() - 0.5) * 1.1;
    const lz = z + (Math.random() - 0.5) * 1.1;
    const beam = this.vfx.createLootBeam(lx, lz, col.num, item.rarity === 'unique' || item.rarity === 'rare');
    const weaponMesh = this.assets.cloneWeaponMesh(item.rightAsset);
    if (weaponMesh) {
      weaponMesh.position.set(lx, 0.72, lz);
      this.scene.add(weaponMesh);
    }

    this.loots.push({ id: this.nextEntityId++, item, x: lx, z: lz, beam, weaponMesh });
    this.audio.playLootDrop(item.rarity);
    this.spawnLabel(item.name, lx, 1.85, lz, col.hex, 1.05);
  }

  private equipLoot(loot: DroppedLoot): void {
    this.heroWeapon = loot.item;
    this.heroActor?.setWeapons(loot.item.rightAsset, loot.item.leftAsset);
    this.audio.playLootDrop(loot.item.rarity);
    this.vfx.emitNova(this.heroX, this.heroZ, 2.2, RARITY_COLORS[loot.item.rarity].num, 0xffffff);
    this.spawnLabel(`장착: ${loot.item.name}`, this.heroX, 2.4, this.heroZ, RARITY_COLORS[loot.item.rarity].hex, 1.15);

    loot.beam.dispose();
    if (loot.weaponMesh) this.scene.remove(loot.weaponMesh);
    this.loots = this.loots.filter((l) => l.id !== loot.id);
    this.nearbyLoot = null;
    this.lootPillEl.hidden = true;
    this.updateWeaponPlaque();
  }

  private updateWeaponPlaque(): void {
    const w = this.heroWeapon;
    const col = RARITY_COLORS[w.rarity];
    this.weaponPlaqueEl.style.setProperty('--rar-col', col.hex);
    this.weaponPlaqueEl.innerHTML = `
      <div class="weapon-icon-box"><img src="${w.iconUrl}" alt="${w.name}" /></div>
      <div class="weapon-meta">
        <span class="weapon-plaque-tag">${col.label} 무장</span>
        <span class="weapon-plaque-name">${w.name}</span>
        <span class="weapon-plaque-stat">공격 <b>${w.damage}</b> · 치명 <b>${Math.round(w.critChance * 100)}%</b></span>
      </div>
      <div class="weapon-tooltip">
        <div class="wt-head">
          <img src="${w.iconUrl}" alt="${w.name}" />
          <div>
            <div class="weapon-plaque-tag">${col.label} 등급 무기</div>
            <div class="weapon-plaque-name">${w.name}</div>
            <div class="weapon-plaque-stat">공격 <b>${w.damage}</b> · 치명 <b>${Math.round(w.critChance * 100)}%</b> · 사거리 <b>${w.range.toFixed(1)}m</b></div>
          </div>
        </div>
        <div class="wt-body">
          <div class="wt-passive-title">✦ ${w.passiveName}</div>
          <div>${w.passiveDesc}</div>
        </div>
      </div>
    `;
  }

  private weaponElementColor(): number {
    switch (this.heroWeapon.element) {
      case 'fire':
        return 0xff6b2e;
      case 'frost':
        return 0x66dcff;
      case 'lightning':
        return 0x70eeff;
      default:
        return 0xe6d6b5;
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

    this.potionCd = Math.max(0, this.potionCd - dt);
    this.rollCd = Math.max(0, this.rollCd - dt);
    this.hurtGrace = Math.max(0, this.hurtGrace - dt);
    this.essencePickupDelay = Math.max(0, this.essencePickupDelay - dt);
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    if (this.comboResetTimer > 0) {
      this.comboResetTimer -= dt;
      if (this.comboResetTimer <= 0) this.comboStep = 0;
    }

    this.camShake = Math.max(0, this.camShake - dt * 2.8);
    this.camPunchX *= Math.exp(-dt * 11);
    this.camPunchZ *= Math.exp(-dt * 11);

    const heroFrozen = this.heroHitstopTimer > 0;
    if (heroFrozen) {
      this.heroHitstopTimer = Math.max(0, this.heroHitstopTimer - dt);
    } else {
      this.updateHeroLogic(dt);
    }

    // Always update the 5-Layer 3D Volumetric Tornado Cyclone & persistent magma floor decals!
    const wwStats = this.getWhirlwindStats();
    this.cyclone.update(dt, this.isChannelingWhirlwind, this.heroX, this.heroZ, wwStats.visuals, this.vfx);

    // Inferno Wake persistent magma ground damage (even after spinning away!)
    const rInferno = this.getEssenceRank('inferno_wake');
    if (rInferno > 0) {
      this.flamePatchTickTimer -= dt;
      if (this.flamePatchTickTimer <= 0) {
        this.flamePatchTickTimer = 0.4;
        const patches = this.cyclone.getActiveFlamePatches();
        if (patches.length > 0) {
          const burnDmg = Math.max(4, Math.round(this.getEffectiveDamage() * [0, 0.42, 0.6, 0.82][rInferno]));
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
    this.updateLootsAndEssences(dt);
    this.world.update(dt, this.heroX, this.heroZ);
    this.vfx.update(dt, this.camera);
    this.syncBlobShadows();
    this.updateHoverRing();

    // Update 2-Tier Line-of-Sight Fog of War & Room Title
    if ((this.frameCounter % 4) === 0 && this.world.map) {
      this.updateFogOfWar(this.world.map);
      const cell = worldToCell(this.heroX, this.heroZ);
      const code = this.world.map.grid[cell.row]?.[cell.col];
      const roomLabel =
        code === 'A'
          ? '지하묘역 초입'
          : code === 'C'
            ? '중앙 대성당 홀'
            : code === 'W'
              ? '서쪽 무기고'
              : code === 'E'
                ? '동쪽 마도서고'
                : code === 'B'
                  ? '북동쪽 대성소'
                  : this.lastRoomName;
      if (roomLabel !== this.lastRoomName) {
        this.lastRoomName = roomLabel;
        this.roomTitleEl.textContent = roomLabel;
      }
    }

    this.camX += (this.heroX - this.camX) * Math.min(1, dt * 8.5);
    this.camZ += (this.heroZ - this.camZ) * Math.min(1, dt * 8.5);

    this.syncHud();
  }

  private updateHeroLogic(dt: number): void {
    if (!this.heroActor) return;
    const moveSpeed = HERO_BASE_STATS.moveSpeed;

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

    // 2. Active RMB / Q Signature Channeling: Diablo 2 Volumetric Tornado Whirlwind!
    const wantWhirlwind = this.whirlwindUnlocked && (this.qKeyDown || this.rmbDown);
    if (wantWhirlwind && this.swing.active) {
      this.swing.active = false;
      this.clickTarget = null;
    }
    this.isChannelingWhirlwind = wantWhirlwind;
    if (wantWhirlwind) {
      const stats = this.getWhirlwindStats();
      this.heroActor.play('spin', { loop: true, fade: 0.05, speed: 2.6 * stats.spinRateMult });
      this.heroFacing += dt * 31.0 * stats.spinRateMult;

      // Glide toward cursor or arrow/touch stick while spinning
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
        if (d > 0.55) {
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

      // Live swept weapon ribbon complementing the 5-layer 3D tornado funnel
      if (this.heroActor.getWeaponWorldSegment(this.tmpVecA, this.tmpVecB)) {
        this.tmpVecB.sub(this.tmpVecA).multiplyScalar(1.25 * stats.radiusMult).add(this.tmpVecA);
        this.vfx.pushBladeTrail(this.tmpVecA, this.tmpVecB, stats.visuals.flameTrail ? 0xff6b2e : stats.visuals.lightning ? 0x6ceeff : this.weaponElementColor());
      }

      // Continuous Gravity Suction ('void_pull') pulls distant archers/healers straight into the funnel!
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

      // Duo Resonance: Cryo Singularity ('void_pull' + 'rime_gale') periodic frost shatter blast!
      if (this.hasDuo('duo_cryo_singularity')) {
        this.cryoBlastTimer -= dt;
        if (this.cryoBlastTimer <= 0) {
          this.cryoBlastTimer = 1.2;
          const blastR = stats.radius * 1.25;
          const blastDmg = Math.round(this.getEffectiveDamage() * 0.95);
          let shattered = false;
          for (const e of this.enemies) {
            if (!e.dead && e.slowTimer > 0 && Math.hypot(e.x - this.heroX, e.z - this.heroZ) <= blastR + e.archetype.radius) {
              this.damageEnemy(e, blastDmg, { crit: true, knockback: 4.0, stagger: 0.25, color: 0x92f0ff });
              shattered = true;
            }
          }
          if (shattered) {
            this.vfx.emitNova(this.heroX, this.heroZ, blastR, 0x82ebff, 0xffffff);
            this.audio.playChargeSlam();
          }
        }
      }

      // Ranged Essence: Blade Hail ('blade_hail') — launches 360° piercing bone daggers!
      const rBlade = this.getEssenceRank('blade_hail');
      if (rBlade > 0) {
        this.bladeHailTimer -= dt;
        if (this.bladeHailTimer <= 0) {
          this.bladeHailTimer = [0, 0.65, 0.5, 0.38][rBlade];
          const count = [0, 4, 6, 8][rBlade];
          const daggerDmg = Math.max(6, Math.round(this.getEffectiveDamage() * 0.52));
          this.fireBoneDaggerVolley(count, daggerDmg, this.hasDuo('duo_blazing_blades'));
        }
      }

      // Magic Essence: Thunder Arc ('thunder_arc') — fires 3D chain lightning!
      const rThunder = this.getEssenceRank('thunder_arc');
      if (rThunder > 0) {
        this.thunderArcTimer -= dt;
        if (this.thunderArcTimer <= 0) {
          this.thunderArcTimer = [0, 0.58, 0.44, 0.32][rThunder];
          const skybreaker = this.hasDuo('duo_skybreaker');
          const bloodstorm = this.hasDuo('duo_bloodstorm');
          const bounces = [0, 2, 3, 4][rThunder] + (bloodstorm ? 1 : 0);
          const range = 6.2 * (skybreaker ? 1.4 : 1.0);
          const dmg = Math.round(this.getEffectiveDamage() * [0, 0.65, 0.9, 1.2][rThunder] * (skybreaker ? 1.35 : 1.0));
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
        const baseTickDmg = Math.max(4, Math.round(this.getEffectiveDamage() * 0.34 * stats.dmgMult));
        this.audio.playWhirlwindTick();

        const isShockwaveTick = rCrush > 0 && this.whirlwindTickCount % (7 - rCrush) === 0;
        if (isShockwaveTick) {
          this.vfx.emitNova(this.heroX, this.heroZ, stats.radius * 1.32, 0xe85848, 0xffd2a0);
          this.audio.playChargeSlam();
          this.addCameraPunch(0, 0, 0.32);
        }

        const hitRadius = isShockwaveTick ? stats.radius * 1.32 : stats.radius;
        for (const e of this.enemies) {
          if (e.dead) continue;
          const dist = Math.hypot(e.x - this.heroX, e.z - this.heroZ);
          if (dist > hitRadius + e.archetype.radius) continue;

          if (rRime > 0) {
            e.slowTimer = Math.max(e.slowTimer, 2.2);
          }

          const isCrit = Math.random() < this.heroWeapon.critChance + stats.critBonus;
          let dmg = baseTickDmg * (isShockwaveTick ? 1.65 : 1.0);
          if (rRime > 0 && e.slowTimer > 0) {
            dmg *= 1 + [0, 0.2, 0.32, 0.45][rRime];
          }
          if (isCrit) dmg *= stats.critDmgMult;
          dmg = Math.max(4, Math.round(dmg));

          // Blood Funnel Leech
          if (stats.leechPerHit > 0) {
            const heal = stats.leechPerHit * (isCrit ? 2.0 : 1.0);
            this.heroHp = Math.min(this.heroMaxHp, this.heroHp + heal);
          }

          const hitColor = stats.visuals.flameTrail
            ? 0xff6e30
            : stats.visuals.frost
              ? 0x7ad8ff
              : stats.visuals.lightning
                ? 0x6ceeff
                : this.weaponElementColor();

          this.damageEnemy(e, dmg, {
            crit: isCrit,
            finisher: isShockwaveTick,
            knockback: isShockwaveTick ? 6.5 : 1.8,
            stagger: isShockwaveTick ? 0.32 : 0.08,
            color: hitColor,
            shieldPierce: stats.shieldPierce,
          });

          if (isCrit && !e.dead) {
            this.triggerWeaponCritPassive(e);
          }

          // Shatter Vortex Execute on non-boss enemies below threshold!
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

      this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
      this.heroActor.root.rotation.y = this.heroFacing;
      this.heroActor.update(dt);
      return;
    }

    // 3. Active Frame-Synced 3-Hit Melee Swing!
    if (this.swing.active) {
      this.swing.elapsed += dt;
      if (this.swing.elapsed < this.swing.impactTime + 0.06) {
        const next = resolveMapCollision(
          this.heroX + Math.sin(this.swing.facing) * this.swing.lungeSpeed * dt,
          this.heroZ + Math.cos(this.swing.facing) * this.swing.lungeSpeed * dt,
          HERO_BASE_STATS.radius,
          this.world.map,
        );
        this.heroX = next.x;
        this.heroZ = next.z;
      }
      if (this.swing.step === 2) {
        const p = Math.min(1, this.swing.elapsed / Math.max(0.05, this.swing.impactTime));
        const hop = p < 1 ? Math.sin(p * Math.PI) * 0.42 : 0;
        const slamSquash =
          this.swing.elapsed >= this.swing.impactTime && this.swing.elapsed < this.swing.impactTime + 0.14
            ? Math.sin(((this.swing.elapsed - this.swing.impactTime) / 0.14) * Math.PI) * 0.18
            : 0;
        this.heroActor.rollPivot.position.y = 0.72 + hop - slamSquash * 0.3;
        this.heroActor.rollPivot.scale.set(1 + slamSquash * 0.65, 1 - slamSquash, 1 + slamSquash * 0.65);
      }
      if (this.swing.elapsed >= this.swing.totalTime) {
        this.heroActor.setRollPose(null);
      }

      if (
        this.swing.elapsed >= Math.max(0.03, this.swing.impactTime - 0.07) &&
        this.swing.elapsed <= this.swing.impactTime + 0.15
      ) {
        if (this.heroActor.getWeaponWorldSegment(this.tmpVecA, this.tmpVecB)) {
          this.vfx.pushBladeTrail(this.tmpVecA, this.tmpVecB, this.weaponElementColor());
        }
      }

      if (!this.swing.impactFired && this.swing.elapsed >= this.swing.impactTime) {
        this.swing.impactFired = true;
        this.resolveMeleeImpact();
      }

      if (this.swing.elapsed >= this.swing.totalTime) {
        this.swing.active = false;
      }

      this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
      this.heroActor.root.rotation.y = this.heroFacing;
      this.heroActor.update(dt);
      return;
    }

    // 4. Deliberate Movement (Arrow Keys / Touch Stick OR Diablo Click-to-Move / Click-to-Attack!)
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
      if (this.clickTarget.kind === 'enemy') {
        const targetId = this.clickTarget.id;
        const target = this.enemies.find((e) => e.id === targetId && !e.dead);
        if (!target) {
          this.clickTarget = null;
        } else {
          const dx = target.x - this.heroX;
          const dz = target.z - this.heroZ;
          const dist = Math.hypot(dx, dz);
          const engageDist = this.getEffectiveRange() + target.archetype.radius - 0.25;
          if (dist <= engageDist) {
            if (this.attackCooldown <= 0) {
              this.beginMeleeSwing(Math.atan2(dx, dz), target.id, null);
              this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
              this.heroActor.root.rotation.y = this.heroFacing;
              this.heroActor.update(dt);
              return;
            } else {
              this.heroFacing = Math.atan2(dx, dz);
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
      } else if (this.clickTarget.kind === 'destruct') {
        const destId = this.clickTarget.id;
        const d = this.world.destructibles.find((x) => x.id === destId && x.alive);
        if (!d) {
          this.clickTarget = null;
        } else {
          const dx = d.x - this.heroX;
          const dz = d.z - this.heroZ;
          const dist = Math.hypot(dx, dz);
          if (dist <= this.getEffectiveRange() + d.radius - 0.15) {
            if (this.attackCooldown <= 0) {
              this.beginMeleeSwing(Math.atan2(dx, dz), null, d.id);
              this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
              this.heroActor.root.rotation.y = this.heroFacing;
              this.heroActor.update(dt);
              return;
            } else {
              this.heroFacing = Math.atan2(dx, dz);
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
            if (this.whirlwindUnlocked) this.collectEssence(es);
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
      } else if (this.clickTarget.kind === 'point') {
        if (this.lmbDown && this.cursorValid && this.hoveredEnemyId === null && this.hoveredDestructId === null) {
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
      this.heroActor.play('run', { loop: true, fade: 0.12, speed: 0.92 });
    } else if (!this.swing.active && (this.heroActor.currentAnim !== 'awaken' || this.elapsed > 1.3)) {
      this.heroActor.play('idle', { loop: true, fade: 0.14 });
    }

    this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
    this.heroActor.root.rotation.y = this.heroFacing;
    this.heroActor.update(dt);
  }

  // =========================================================================
  // Human Adventurer Party AI (Territorial Aggro, Leashing, Telegraphs, Healer!)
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
    const dr = wwStats ? 1 - wwStats.damageReduction : 1.0;
    const dmg = Math.max(1, Math.round(rawAmount * dr));
    this.heroHp = Math.max(0, this.heroHp - dmg);
    this.hurtGrace = 0.52;
    this.heroActor?.triggerHitFlash(0.11, 0.18);
    this.audio.playPlayerHurt();
    this.addCameraPunch(0, 0, 0.34);
    this.spawnLabel(`-${dmg}`, this.heroX, 2.0, this.heroZ, '#ff555c', 1.12);

    // Iron Bulwark Thorns retaliation while spinning!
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

  private findNearestEnemy(maxRange: number): ActiveEnemy | null {
    let best: ActiveEnemy | null = null;
    let bestD = maxRange;
    for (const e of this.enemies) {
      if (e.dead) continue;
      const d = Math.hypot(e.x - this.heroX, e.z - this.heroZ);
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return best;
  }

  private findNearestDestructible(maxRange: number): ActiveDestructible | null {
    let best: ActiveDestructible | null = null;
    let bestD = maxRange;
    for (const d of this.world.destructibles) {
      if (!d.alive) continue;
      const dist = Math.hypot(d.x - this.heroX, d.z - this.heroZ);
      if (dist < bestD) {
        bestD = dist;
        best = d;
      }
    }
    return best;
  }

  private updateLootsAndEssences(dt: number): void {
    // 1. Floating & auto-collecting DNA Essence Crystals (once Whirlwind is awakened at Lv 2!)
    for (let i = this.essences.length - 1; i >= 0; i--) {
      const es = this.essences[i];
      es.crystalMesh.rotation.y += dt * 2.8;
      es.crystalMesh.position.y = 0.85 + Math.sin(this.elapsed * 3.8 + es.id) * 0.16;
      if (this.whirlwindUnlocked && this.essencePickupDelay <= 0 && this.mode === 'play' && Math.hypot(es.x - this.heroX, es.z - this.heroZ) < 1.65) {
        this.collectEssence(es);
        return; // Modal opened!
      }
    }

    // 2. Dropped Illustrated Weapons
    let closest: DroppedLoot | null = null;
    let bestDist = 2.7;
    for (const l of this.loots) {
      if (l.weaponMesh) {
        l.weaponMesh.rotation.y += dt * 1.8;
        l.weaponMesh.position.y = 0.72 + Math.sin(this.elapsed * 3.2 + l.id) * 0.14;
      }
      const d = Math.hypot(l.x - this.heroX, l.z - this.heroZ);
      if (d < bestDist) {
        bestDist = d;
        closest = l;
      }
    }

    if (closest !== this.nearbyLoot) {
      this.nearbyLoot = closest;
      if (closest) {
        const w = closest.item;
        const col = RARITY_COLORS[w.rarity];
        const delta = w.damage - this.heroWeapon.damage;
        const deltaStr = delta >= 0 ? `<em class="up">+${delta}</em>` : `<em class="dn">${delta}</em>`;
        this.lootPillEl.hidden = false;
        this.lootPillEl.style.setProperty('--rar-col', col.hex);
        this.lootPillEl.innerHTML = `
          <img class="loot-thumb" src="${w.iconUrl}" alt="${w.name}" />
          <div class="loot-info">
            <span class="loot-rar">${col.label} 무장</span>
            <strong>${w.name}</strong>
            <span class="loot-stats">공격 ${w.damage} ${deltaStr} · 치명 ${Math.round(w.critChance * 100)}%</span>
            <span class="loot-passive">✦ ${w.passiveName}: ${w.passiveDesc}</span>
          </div>
          <button type="button" class="loot-equip-btn" id="arpg-equip-btn">장착</button>
        `;
        this.lootPillEl.querySelector('#arpg-equip-btn')!.addEventListener('click', () => {
          if (this.nearbyLoot) this.equipLoot(this.nearbyLoot);
        });
      } else {
        this.lootPillEl.hidden = true;
      }
    }
  }

  private updateHoverRing(): void {
    const enemyId = this.hoveredEnemyId ?? (this.clickTarget?.kind === 'enemy' ? this.clickTarget.id : null);
    if (enemyId !== null) {
      const e = this.enemies.find((x) => x.id === enemyId && !x.dead);
      if (e) {
        this.hoverRing.visible = true;
        this.hoverRing.position.set(e.x, 0.05, e.z);
        this.hoverRing.scale.setScalar(e.archetype.scale * 1.12);
        (this.hoverRing.material as THREE.MeshBasicMaterial).color.setHex(0xe84238);
        return;
      }
    }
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
    this.modalEl.hidden = false;
    this.modalEl.innerHTML = `
      <div class="modal-card compact">
        <div class="modal-kicker">${victory ? 'CATACOMBS RECLAIMED' : 'SHATTERED BONES'}</div>
        <h2>${victory ? '폭풍의 군주 승리' : '해골이 부서졌습니다'}</h2>
        <p>${
          victory
            ? `모든 인간 원정대(${this.world.map.parties.length}개 파티)를 처단하고 지하묘역을 지켜냈습니다.<br/>Lv.${this.heroLevel} · 정수 ${this.essenceSockets.length}개 각인 · 무장 ${this.heroWeapon.name}`
            : `인간 원정대에게 쓰러졌습니다. 구르기(F)로 장판을 피하고, DNA 정수를 모아 휠윈드를 진화시켜 보세요.`
        }</p>
        <button type="button" class="play-cta" id="arpg-retry-btn">다시 출격</button>
      </div>
    `;
    this.modalEl.querySelector('#arpg-retry-btn')!.addEventListener('click', () => {
      this.audio.playUiClick();
      void this.startNewRun();
    });
  }

  // =========================================================================
  // 2-Tier Line-of-Sight Fog of War & True Pitch-Black Unexplored 45° Minimap!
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
    const hc = worldToCell(this.heroX, this.heroZ);
    const tileRadius = Math.ceil(LIGHT_RADIUS_WORLD / TILE_SIZE);
    for (let r = Math.max(0, hc.row - tileRadius); r <= Math.min(MAP_ROWS - 1, hc.row + tileRadius); r++) {
      for (let c = Math.max(0, hc.col - tileRadius); c <= Math.min(MAP_COLS - 1, hc.col + tileRadius); c++) {
        if (!isCellWalkable(map.grid, c, r)) continue;
        const pos = cellToWorld(c, r);
        if (Math.hypot(pos.x - this.heroX, pos.z - this.heroZ) > LIGHT_RADIUS_WORLD) continue;
        if (this.hasGridLos(map.grid, hc.col, hc.row, c, r)) {
          this.fogGrid[r * MAP_COLS + c] = 2;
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

    // True Pitch-Black Unexplored Abyss (#040407 — ZERO spoiler gray tiles!)
    ctx.fillStyle = '#040407';
    ctx.fillRect(0, 0, size, size);

    const scale = 2.42;
    const SQRT1_2 = Math.SQRT1_2;
    const toMini = (wx: number, wz: number): [number, number] => {
      const dx = wx - this.heroX;
      const dz = wz - this.heroZ;
      return [half + (dx - dz) * SQRT1_2 * scale, half + (dx + dz) * SQRT1_2 * scale];
    };

    const halfT = TILE_SIZE * 0.5;
    const wallSegments: Array<[number, number, number, number, boolean]> = [];

    for (let r = 0; r < MAP_ROWS; r++) {
      for (let c = 0; c < MAP_COLS; c++) {
        const vis = this.fogGrid[r * MAP_COLS + c];
        if (vis === 0) continue; // Unexplored stays 100% pure pitch black!
        const code = map.grid[r][c];
        if (code === '.') continue;

        const wx = (c - MAP_COLS * 0.5 + 0.5) * TILE_SIZE;
        const wz = (r - MAP_ROWS * 0.5 + 0.5) * TILE_SIZE;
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

        // Collect Diablo-1 crisp perimeter wall borders where walkable tile touches void!
        if (!isCellWalkable(map.grid, c, r - 1)) wallSegments.push([pN[0], pN[1], pE[0], pE[1], isLit]);
        if (!isCellWalkable(map.grid, c + 1, r)) wallSegments.push([pE[0], pE[1], pS[0], pS[1], isLit]);
        if (!isCellWalkable(map.grid, c, r + 1)) wallSegments.push([pS[0], pS[1], pW[0], pW[1], isLit]);
        if (!isCellWalkable(map.grid, c - 1, r)) wallSegments.push([pW[0], pW[1], pN[0], pN[1], isLit]);
      }
    }

    // Crisp Diablo-1 Golden/Amber Wall Perimeter Strokes
    for (const [x1, y1, x2, y2, isLit] of wallSegments) {
      ctx.strokeStyle = isLit ? 'rgba(236, 198, 118, 0.92)' : 'rgba(128, 108, 72, 0.48)';
      ctx.lineWidth = isLit ? 1.5 : 1.0;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    // Subtle warm Light Radius ring around hero
    ctx.strokeStyle = 'rgba(255, 196, 108, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(half, half, LIGHT_RADIUS_WORLD * scale * 0.78, 0, Math.PI * 2);
    ctx.stroke();

    // Dropped DNA Essence Crystals (visible inside explored areas!)
    for (const es of this.essences) {
      const cell = worldToCell(es.x, es.z);
      if (this.fogGrid[cell.row * MAP_COLS + cell.col] === 0) continue;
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

    // Living enemy dots — STRICTLY hidden outside active Line-of-Sight (vis === 2)!
    for (const e of this.enemies) {
      if (e.dead) continue;
      const cell = worldToCell(e.x, e.z);
      if (this.fogGrid[cell.row * MAP_COLS + cell.col] !== 2) continue;
      const [mx, my] = toMini(e.x, e.z);
      ctx.fillStyle = e.archetype.isBoss ? '#ff3830' : e.archetype.role === 'healer' ? '#ffe066' : '#f0784a';
      ctx.beginPath();
      ctx.arc(mx, my, e.archetype.isBoss ? 3.8 : 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#040407';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Hero facing vision arrow in exact screen orientation!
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

    this.goldEl.textContent = `${this.heroGold}`;
    this.partyCountEl.textContent = `${this.defeatedParties.size}/${this.world.map.parties.length}`;
    this.xpFillEl.style.width = `${Math.min(100, (this.heroXp / Math.max(1, this.nextLevelXp)) * 100)}%`;

    this.wwSlotBtn.classList.toggle('locked', !this.whirlwindUnlocked);
    this.wwLockTagEl.hidden = this.whirlwindUnlocked;
    this.wwSlotBtn.classList.toggle('active-ch', this.isChannelingWhirlwind);

    // D Potion Cooldown
    this.potionBtn.classList.toggle('on-cd', this.potionCd > 0);
    if (this.potionCd > 0) {
      this.potionMaskEl.style.transform = `scaleY(${Math.min(1, this.potionCd / HERO_BASE_STATS.potionCooldown)})`;
      this.potionCdEl.textContent = this.potionCd >= 10 ? Math.ceil(this.potionCd).toString() : this.potionCd.toFixed(1);
    } else {
      this.potionMaskEl.style.transform = 'scaleY(0)';
      this.potionCdEl.textContent = '';
    }

    // F Roll Cooldown
    this.rollBtn.classList.toggle('on-cd', this.rollCd > 0);
    if (this.rollCd > 0) {
      this.rollMaskEl.style.transform = `scaleY(${Math.min(1, this.rollCd / HERO_BASE_STATS.rollCooldown)})`;
      this.rollCdEl.textContent = this.rollCd.toFixed(1);
    } else {
      this.rollMaskEl.style.transform = 'scaleY(0)';
      this.rollCdEl.textContent = '';
    }

    // Top-Center Diablo Target Plate
    const clickedEnemyId = this.clickTarget?.kind === 'enemy' ? this.clickTarget.id : null;
    const targetEnemy =
      this.enemies.find((e) => !e.dead && e.id === this.hoveredEnemyId) ??
      (clickedEnemyId !== null ? this.enemies.find((e) => !e.dead && e.id === clickedEnemyId) : undefined) ??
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
        this.targetRoleEl.textContent = '[좌클릭 파괴 가능]';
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

    // Organic Diablo 1 Torchlight Radius breath centered on the Skeleton Warrior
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
