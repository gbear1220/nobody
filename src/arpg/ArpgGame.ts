import * as THREE from 'three';
import { GameLoop } from '@/engine/GameLoop';
import { InputManager } from '@/engine/InputManager';
import { FloatingTextLayer } from '@/ui/FloatingTextLayer';
import { ArpgAudio } from './ArpgAudio';
import { ArpgVfx, VFX_TILE, type LootBeamHandle } from './ArpgVfx';
import { ArpgAssetBank, type AnimKey, type SpawnedActor } from './CharacterRig';
import {
  buildCatacombMap,
  MAP_COLS,
  MAP_ROWS,
  resolveMapCollision,
  TILE_SIZE,
  worldToCell,
  type CatacombMap,
} from './DungeonMap';
import { DungeonWorld, type ActiveDestructible } from './DungeonWorld';
import {
  ENEMY_ARCHETYPES,
  HERO_BASE_STATS,
  HERO_STARTER_WEAPON,
  RARITY_COLORS,
  SKILL_SPECS,
  WEAPON_LOOT_POOL,
  type EnemyArchetype,
  type ItemRarity,
  type SkillSlotKey,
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
  // Pending telegraphed attack (circle / cone / aim-line / heal)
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

interface DroppedLoot {
  id: number;
  item: WeaponItem;
  x: number;
  z: number;
  beam: LootBeamHandle;
  weaponMesh: THREE.Object3D | null;
}

interface SwingState {
  active: boolean;
  step: number; // 0 = diag, 1 = horiz, 2 = jump chop finisher
  elapsed: number;
  impactTime: number;
  totalTime: number;
  impactFired: boolean;
  facing: number;
  lungeSpeed: number;
  targetEnemyId: number | null;
  targetDestructId: number | null;
}

type ClickTarget =
  | { kind: 'enemy'; id: number }
  | { kind: 'destruct'; id: number }
  | { kind: 'point'; x: number; z: number }
  | null;

// Hand-painted grimdark gothic skill icon images (128x128 oil-and-metal artwork!)
const SKILL_ICON_URLS: Record<'LMB' | SkillSlotKey, string> = {
  LMB: '/assets/arpg/ui/icon-lmb.png',
  Q: '/assets/arpg/ui/icon-q.png',
  W: '/assets/arpg/ui/icon-w.png',
  E: '/assets/arpg/ui/icon-e.png',
  R: '/assets/arpg/ui/icon-r.png',
  D: '/assets/arpg/ui/icon-d.png',
  F: '/assets/arpg/ui/icon-f.png',
};

const MUTE_ICON_ON = `<svg viewBox="0 0 24 24"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/></svg>`;
const MUTE_ICON_OFF = `<svg viewBox="0 0 24 24"><path d="M16.5 12a4.5 4.5 0 0 0-2.5-4v2.2l2.4 2.4c.1-.2.1-.4.1-.6zM19 12c0 .9-.2 1.8-.5 2.6l1.5 1.5A8.8 8.8 0 0 0 21 12c0-4.3-3-7.9-7-8.8v2.1c2.9.9 5 3.5 5 6.7zM4.3 3L3 4.3 7.7 9H3v6h4l5 5v-6.7l4.2 4.2c-.7.5-1.4.9-2.2 1.2v2.1a8.8 8.8 0 0 0 3.7-1.8l2 2 1.3-1.3L4.3 3zM12 4L9.9 6.1 12 8.2V4z"/></svg>`;
const RESET_ICON = `<svg viewBox="0 0 24 24"><path d="M12 5V2L7 6l5 4V7a5 5 0 1 1-4.9 6H5a7 7 0 1 0 7-8z"/></svg>`;

export class ArpgGame {
  private readonly rootEl: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.OrthographicCamera;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly heroLight: THREE.PointLight;
  private readonly colossusLight: THREE.PointLight;

  private readonly assets = new ArpgAssetBank();
  private readonly world: DungeonWorld;
  private readonly vfx: ArpgVfx;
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

  private mode: 'loading' | 'title' | 'play' | 'dead' | 'victory' = 'loading';
  private elapsed = 0;

  // Hero State (Single Class: Unique Melee Skeleton Warrior)
  private heroActor: SpawnedActor | null = null;
  private heroX = 0;
  private heroZ = 0;
  private heroFacing = Math.PI * 0.75;
  private heroHp = HERO_BASE_STATS.maxHp;
  private heroMaxHp = HERO_BASE_STATS.maxHp;
  private heroGold = 0;
  private heroXp = 0;
  private nextSkillPointXp = 85;
  private unspentSkillPoints = 0;
  private heroWeapon: WeaponItem = { ...HERO_STARTER_WEAPON };
  private defeatedParties = new Set<string>();

  // Q / W / E / R / D / F Skill Ranks & Cooldowns
  private skillRanks: Record<SkillSlotKey, number> = { Q: 1, W: 1, E: 1, R: 1, D: 1, F: 1 };
  private cooldowns: Record<SkillSlotKey, number> = { Q: 0, W: 0, E: 0, R: 0, D: 0, F: 0 };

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

  // Frame-Synced 3-Hit Combo State
  private swing: SwingState = {
    active: false,
    step: 0,
    elapsed: 0,
    impactTime: 0.16,
    totalTime: 0.54,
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
  private stepSoundTimer = 0;

  // Active Skill States
  private isChannelingWhirlwind = false;
  private whirlwindTickTimer = 0;
  private chargeState: { active: boolean; timer: number; dirX: number; dirZ: number } = {
    active: false,
    timer: 0,
    dirX: 0,
    dirZ: 1,
  };
  private rollState: { active: boolean; elapsed: number; duration: number; dirX: number; dirZ: number; dustTimer: number } = {
    active: false,
    elapsed: 0,
    duration: 0.38,
    dirX: 0,
    dirZ: 1,
    dustTimer: 0,
  };
  private colossusTimer = 0;
  private colossusDuration = 10.0;
  private colossusVisualRatio = 0;
  private colossusBoltTimer = 0;
  private colossusZapTimer = 0;

  // Camera & Visceral Screen Punch
  private camX = 0;
  private camZ = 0;
  private camShake = 0;
  private camPunchX = 0;
  private camPunchZ = 0;
  private camZoom = 1.0;
  private frustumSize = 14.6;
  private viewW = 1280;
  private viewH = 800;

  // Entities
  private enemies: ActiveEnemy[] = [];
  private projectiles: EnemyProjectile[] = [];
  private loots: DroppedLoot[] = [];
  private nextEntityId = 1;
  private nearbyLoot: DroppedLoot | null = null;
  private visitedCells = new Set<string>();
  private frameCounter = 0;
  private lastRoomName = '지하묘역 초입';

  private readonly enemyShotGeo = new THREE.ConeGeometry(0.1, 0.72, 6);

  // UI Elements
  private uiEl!: HTMLElement;
  private loadingEl!: HTMLElement;
  private titleEl!: HTMLElement;
  private hudEl!: HTMLElement;
  private roomTitleEl!: HTMLElement;
  private goldEl!: HTMLElement;
  private partyCountEl!: HTMLElement;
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
  private weaponPlaqueEl!: HTMLElement;
  private colossusBarEl!: HTMLElement;
  private colossusFillEl!: HTMLElement;
  private lootPillEl!: HTMLElement;
  private bannerEl!: HTMLElement;
  private bannerTimer = 0;
  private modalEl!: HTMLElement;
  private muteBtnEl!: HTMLButtonElement;

  private slotButtons = new Map<SkillSlotKey, HTMLButtonElement>();
  private slotMasks = new Map<SkillSlotKey, HTMLElement>();
  private slotCdTexts = new Map<SkillSlotKey, HTMLElement>();
  private slotPips = new Map<SkillSlotKey, HTMLElement>();
  private rankUpBtns = new Map<SkillSlotKey, HTMLButtonElement>();

  constructor(rootEl: HTMLElement) {
    this.rootEl = rootEl;
    this.enemyShotGeo.rotateX(Math.PI / 2);

    // 1. WebGL Renderer (Dramatic Dark-Fantasy ACES Filmic grading)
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
    this.renderer.toneMappingExposure = 0.98;
    this.renderer.domElement.className = 'arpg-canvas';
    rootEl.appendChild(this.renderer.domElement);

    // Atmospheric subterranean crypt mist (cool-slate depth fog so dungeon feels velvety & moody, not harsh!)
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0c0f17);
    this.scene.fog = new THREE.Fog(0x0e121c, 18.5, 42);

    this.camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.5, 130);

    this.hemiLight = new THREE.HemisphereLight(0x6b82ab, 0x16121b, 0.62);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xa3bce6, 0.92);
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

    // Warm Diablo lantern aura centered on our Skeleton Warrior (carves warm pool through cool crypt fog!)
    this.heroLight = new THREE.PointLight(0xffa952, 3.4, 15.5, 1.38);
    this.heroLight.position.set(0, 3.2, 0);
    this.scene.add(this.heroLight);

    // Crackling cyan-gold Colossus light (0 until R Ultimate activates!)
    this.colossusLight = new THREE.PointLight(0x6be8ff, 0, 14, 1.3);
    this.scene.add(this.colossusLight);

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

    // 4. 100% 3D World & VFX Engine
    this.world = new DungeonWorld(this.scene);
    this.vfx = new ArpgVfx(this.scene);

    // 5. Build Gothic Diablo UI & Bind PC Mouse/Keyboard + Mobile Touch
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
  // Gothic Diablo / Queen's Domain / Warhammer-Inspired UI Builder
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
          <span class="title-kicker">FORGOTTEN BONE LORD · ACTION RPG</span>
          <h1 class="title-logo">NOBODY</h1>
          <div class="title-divider"></div>
          <div class="title-sub">유니크 해골 전사 vs 인간 모험가 원정대</div>
        </div>
        <div class="title-bottom">
          <div class="title-key-hint">
            <span><b>좌클릭</b> 이동 · 타겟 공격 · 파괴</span>
            <span><b>Q / 우클릭</b> 휠윈드</span>
            <span><b>W</b> 끌어당기기</span>
            <span><b>E</b> 돌진 강타</span>
            <span><b>R</b> 거신화</span>
            <span><b>D</b> 회복</span>
            <span><b>F</b> 구르기</span>
          </div>
          <button type="button" class="play-cta" id="arpg-start-btn">지하묘역 각성</button>
        </div>
      </section>

      <section class="arpg-hud" id="arpg-hud" hidden>
        <div class="hud-tl">
          <div class="room-title" id="arpg-room-title">지하묘역 초입</div>
          <div class="status-row">
            <span>금화 <b id="arpg-gold">0</b></span>
            <span>토벌대 <b id="arpg-parties">0/5</b></span>
          </div>
          <div class="status-xp" title="스킬 숙련 영혼"><div class="status-xp-fill" id="arpg-xp-fill"></div></div>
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
            <canvas class="minimap" id="arpg-minimap" width="108" height="108" aria-label="던전 지도"></canvas>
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
        <div class="colossus-bar" id="arpg-colossus-bar" hidden>
          <span>거신화 활성</span>
          <div class="colossus-track"><div class="colossus-fill" id="arpg-colossus-fill"></div></div>
        </div>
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

          <div class="skill-dock" id="arpg-skill-dock"></div>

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
    this.goldEl = this.uiEl.querySelector('#arpg-gold')!;
    this.partyCountEl = this.uiEl.querySelector('#arpg-parties')!;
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
    this.weaponPlaqueEl = this.uiEl.querySelector('#arpg-weapon-plaque')!;
    this.colossusBarEl = this.uiEl.querySelector('#arpg-colossus-bar')!;
    this.colossusFillEl = this.uiEl.querySelector('#arpg-colossus-fill')!;
    this.lootPillEl = this.uiEl.querySelector('#arpg-loot-pill')!;
    this.bannerEl = this.uiEl.querySelector('#arpg-banner')!;
    this.modalEl = this.uiEl.querySelector('#arpg-modal')!;
    this.muteBtnEl = this.uiEl.querySelector('#arpg-mute-btn')!;

    // Populate Forged Gothic Skill Slots: [LMB] | [Q/RMB] [W] [E] [R] | [D] [F]
    const dock = this.uiEl.querySelector('#arpg-skill-dock')!;

    // Basic Attack LMB Slot (works as tap/hold attack button on mobile too!)
    const lmbCell = document.createElement('div');
    lmbCell.className = 'skill-cell';
    const lmbBtn = document.createElement('button');
    lmbBtn.type = 'button';
    lmbBtn.className = 'skill-slot';
    lmbBtn.title = '기본 3연타 검격 (좌클릭)';
    lmbBtn.style.setProperty('--slot-col', '#e8dfd0');
    lmbBtn.innerHTML = `<img class="slot-art" src="${SKILL_ICON_URLS.LMB}" alt="기본 공격" /><span class="slot-key">LMB</span>`;
    lmbBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.audio.ensureUnlocked();
      this.triggerBasicAttackButton();
    });
    lmbCell.appendChild(lmbBtn);
    dock.appendChild(lmbCell);

    const sep1 = document.createElement('div');
    sep1.className = 'dock-sep';
    dock.appendChild(sep1);

    const buildSlot = (key: SkillSlotKey) => {
      const spec = SKILL_SPECS[key];
      const cell = document.createElement('div');
      cell.className = 'skill-cell';

      if (spec.maxRank > 1) {
        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'rank-up-btn';
        upBtn.textContent = '+';
        upBtn.title = `${spec.name} 강화`;
        upBtn.hidden = true;
        upBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.upgradeSkill(key);
        });
        cell.appendChild(upBtn);
        this.rankUpBtns.set(key, upBtn);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'skill-slot';
      btn.id = `arpg-slot-${key}`;
      btn.title = `${spec.name} — ${spec.subtitle}`;
      btn.style.setProperty('--slot-col', spec.accentHex);
      btn.innerHTML = `
        <img class="slot-art" src="${SKILL_ICON_URLS[key]}" alt="${spec.name}" />
        <span class="slot-key">${key}</span>
        ${key === 'Q' ? '<span class="slot-subkey">RMB</span>' : ''}
        <span class="slot-cd-mask"></span>
        <span class="slot-cd-text"></span>
        ${spec.maxRank > 1 ? '<span class="slot-pips"></span>' : ''}
      `;

      if (key === 'Q') {
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.audio.ensureUnlocked();
          this.qKeyDown = true;
        });
        const stopQ = () => {
          this.qKeyDown = false;
        };
        btn.addEventListener('pointerup', stopQ);
        btn.addEventListener('pointerleave', stopQ);
        btn.addEventListener('pointercancel', stopQ);
      } else {
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.audio.ensureUnlocked();
          this.castSkill(key);
        });
      }

      cell.appendChild(btn);
      dock.appendChild(cell);

      this.slotButtons.set(key, btn);
      this.slotMasks.set(key, btn.querySelector('.slot-cd-mask')!);
      this.slotCdTexts.set(key, btn.querySelector('.slot-cd-text')!);
      const pips = btn.querySelector<HTMLElement>('.slot-pips');
      if (pips) this.slotPips.set(key, pips);
    };

    for (const k of ['Q', 'W', 'E', 'R'] as SkillSlotKey[]) buildSlot(k);
    const sep2 = document.createElement('div');
    sep2.className = 'dock-sep';
    dock.appendChild(sep2);
    for (const k of ['D', 'F'] as SkillSlotKey[]) buildSlot(k);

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
        // Right-Click Hold = Instant Cancel into Channeling Q (Bone Whirlwind)!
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
      if (this.mode !== 'play') return;
      this.audio.ensureUnlocked();
      if (e.code === 'KeyQ') {
        this.qKeyDown = true;
        this.swing.active = false;
        this.clickTarget = null;
      } else if (e.code === 'KeyW' && !e.repeat) {
        this.castSkill('W');
      } else if (e.code === 'KeyE' && !e.repeat) {
        this.castSkill('E');
      } else if (e.code === 'KeyR' && !e.repeat) {
        this.castSkill('R');
      } else if (e.code === 'KeyD' && !e.repeat) {
        this.castSkill('D');
      } else if (e.code === 'KeyF' && !e.repeat) {
        this.castSkill('F');
      } else if (e.code === 'KeyG' || e.code === 'Space') {
        if (this.nearbyLoot) this.equipLoot(this.nearbyLoot);
      } else if (e.code === 'Digit1') {
        this.upgradeSkill('Q');
      } else if (e.code === 'Digit2') {
        this.upgradeSkill('W');
      } else if (e.code === 'Digit3') {
        this.upgradeSkill('E');
      } else if (e.code === 'Digit4') {
        this.upgradeSkill('R');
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

    // Precision 3D ray-to-body-center picking (so clicking enemy head, torso, OR feet always locks cleanly!)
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
    // Check if clicking near a dropped loot weapon to pick up!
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
    // Mobile/button basic attack: target nearest enemy or destructible in melee/aggro range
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
    // Free swing forward!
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
    this.heroGold = 0;
    this.heroXp = 0;
    this.nextSkillPointXp = 85;
    this.unspentSkillPoints = 0;
    this.heroWeapon = { ...HERO_STARTER_WEAPON };
    this.defeatedParties.clear();
    this.visitedCells.clear();

    this.skillRanks = { Q: 1, W: 1, E: 1, R: 1, D: 1, F: 1 };
    this.cooldowns = { Q: 0, W: 0, E: 0, R: 0, D: 0, F: 0 };
    this.swing.active = false;
    this.chargeState.active = false;
    this.rollState.active = false;
    this.isChannelingWhirlwind = false;
    this.colossusTimer = 0;
    this.colossusVisualRatio = 0;
    this.clickTarget = null;
    this.hurtGrace = 0;
    this.elapsed = 0;

    // Spawn all 5 handcrafted Human Adventurer Parties in their respective chambers!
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

    this.updateWeaponPlaque();
    this.refreshSkillPips();
    this.showBanner('잊혀진 지하묘역', '침입한 인간 모험가 원정대를 처단하라');
    this.mode = 'play';
  }

  private clearEntities(): void {
    if (this.heroActor) {
      this.scene.remove(this.heroActor.root);
      this.heroActor = null;
    }
    for (const e of this.enemies) this.scene.remove(e.actor.root);
    this.enemies = [];
    for (const p of this.projectiles) this.scene.remove(p.mesh);
    this.projectiles = [];
    for (const l of this.loots) {
      l.beam.dispose();
      if (l.weaponMesh) this.scene.remove(l.weaponMesh);
    }
    this.loots = [];
    this.nearbyLoot = null;
    this.lootPillEl.hidden = true;
    this.targetPlateEl.hidden = true;
    this.vfx.clearBladeTrail();
    this.floatingText.reset();
  }

  // =========================================================================
  // Frame-Synced 3-Hit Melee Combo & Q/W/E/R/D/F Skills
  // =========================================================================
  private getEffectiveDamage(): number {
    const colossusMult = this.colossusTimer > 0 ? 1.55 + (this.skillRanks.R - 1) * 0.15 : 1.0;
    return this.heroWeapon.damage * colossusMult;
  }

  private getEffectiveRange(): number {
    return this.heroWeapon.range * (this.colossusTimer > 0 ? 1.35 : 1.0);
  }

  private beginMeleeSwing(facing: number, targetEnemyId: number | null, targetDestructId: number | null): void {
    if (!this.heroActor || this.swing.active || this.rollState.active || this.chargeState.active) return;

    const speedMult = this.colossusTimer > 0 ? 1.25 : 1.0;
    const step = this.comboStep;
    this.comboStep = (this.comboStep + 1) % 3;
    this.comboResetTimer = 1.65;

    // Verified high-velocity KayKit 1H sword combo (trimmed dead startup + DEVASTATING 3rd-hit Finisher!)
    //   Step 0: Horizontal Cleave (peak @ 0.30s in 1.367s clip, 19.4 rad/s)
    //   Step 1: Heavy Overhead Chop (peak @ 0.633s in 1.067s clip, 17.9 rad/s)
    //   Step 2: Crushing Jump-Slam Finisher (peak @ 0.733s in 1.333s clip, 19.5 rad/s + ground slam!)
    const clip: AnimKey = step === 0 ? 'slash_horiz' : step === 1 ? 'chop_1h' : 'chop_jump';
    const startTime = step === 0 ? 0.08 : step === 1 ? 0.22 : 0.14;
    const animSpeed = (step === 0 ? 1.52 : step === 1 ? 1.48 : 1.32) * speedMult;
    const impactTime = (step === 0 ? 0.16 : step === 1 ? 0.28 : 0.44) / speedMult;
    const totalTime = (step === 0 ? 0.56 : step === 1 ? 0.56 : 0.82) / speedMult;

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
    this.attackCooldown = Math.max(totalTime, this.heroWeapon.attackInterval / speedMult);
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
      // Heavy crushing ground slam VFX & thunderous low-end audio even on open air!
      const slamX = this.heroX + fx * 1.55;
      const slamZ = this.heroZ + fz * 1.55;
      this.vfx.emitChargeSlam(slamX, slamZ, 2.55);
      this.audio.playChargeSlam();
    }

    let hitAny = false;
    let hadCrit = false;

    // 1. Cleave enemies in weapon swing cone (always includes explicitly clicked enemy if close!)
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
      });
      hitAny = true;
      if (isCrit) hadCrit = true;
    }

    // 2. Smash destructibles in weapon swing cone (or explicitly clicked destructible!)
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
      // Selective Hit-Stop & Heavy Directional Camera Punch!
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

  private getAimAngle(): number {
    if (this.cursorValid) {
      const dx = this.cursorWorldX - this.heroX;
      const dz = this.cursorWorldZ - this.heroZ;
      if (Math.hypot(dx, dz) > 0.2) return Math.atan2(dx, dz);
    }
    return this.heroFacing;
  }

  private castSkill(key: SkillSlotKey): void {
    if (this.mode !== 'play' || !this.heroActor) return;
    if (this.cooldowns[key] > 0) return;

    const spec = SKILL_SPECS[key];

    if (key === 'W') {
      // W: 망자의 손아귀 (Instant Single-Cast Pull Vortex!)
      this.cooldowns.W = spec.cooldown;
      const rank = this.skillRanks.W;
      const pullRadius = 6.6 + (rank - 1) * 0.65;
      const pullDmg = Math.round(this.getEffectiveDamage() * (0.55 + rank * 0.14));

      this.swing.active = false;
      this.heroActor.play('magic_cast', { loop: false, fade: 0.06, speed: 1.55, force: true });
      this.audio.playGravePull();
      this.vfx.emitPullVortex(this.heroX, this.heroZ, pullRadius);
      this.addCameraPunch(0, 0, 0.32);
      this.spawnLabel('망자의 손아귀!', this.heroX, 2.4, this.heroZ, '#c49aff', 1.15);

      for (const e of this.enemies) {
        if (e.dead) continue;
        const dx = this.heroX - e.x;
        const dz = this.heroZ - e.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= pullRadius) {
          this.alertParty(e.partyId);
          // Pull non-boss adventurers right into melee cleave range!
          const pullStrength = e.archetype.isBoss ? 6.5 : 17.5;
          const len = Math.max(0.01, dist);
          e.vx = (dx / len) * pullStrength;
          e.vz = (dz / len) * pullStrength;
          e.slowTimer = Math.max(e.slowTimer, 1.6);
          e.pendingCast = null; // Interrupts Healer & Mage casts!
          this.vfx.emitLightningRibbon(this.heroX, 1.1, this.heroZ, e.x, 1.1, e.z, 0xb278ff, 0.24);
          this.damageEnemy(e, pullDmg, { crit: false, knockback: 0, stagger: 0.45, color: 0xb278ff });
        }
      }
      return;
    }

    if (key === 'E') {
      // E: 해골 돌진 강타 (Charge Forward -> Heavy Impact Slam!)
      this.cooldowns.E = spec.cooldown;
      const ang = this.getAimAngle();
      this.heroFacing = ang;
      this.swing.active = false;
      this.rollState.active = false;
      this.clickTarget = null;
      this.chargeState = {
        active: true,
        timer: 0.34,
        dirX: Math.sin(ang),
        dirZ: Math.cos(ang),
      };
      this.hurtGrace = Math.max(this.hurtGrace, 0.38);
      this.heroActor.play('block', { loop: false, fade: 0.05, speed: 1.5, force: true });
      this.audio.playChargeLaunch();
      this.spawnLabel('해골 돌진!', this.heroX, 2.3, this.heroZ, '#f0be58', 1.1);
      return;
    }

    if (key === 'R') {
      // R: 거신화 (Grow larger + Crimson-Gold Shift + Crackling Lightning + All Stats Boost!)
      this.cooldowns.R = spec.cooldown;
      this.colossusDuration = 10.0 + (this.skillRanks.R - 1) * 2.0;
      this.colossusTimer = this.colossusDuration;
      this.colossusBoltTimer = 0;
      this.colossusZapTimer = 0.35;

      this.heroActor.play('taunt', { loop: false, fade: 0.06, speed: 1.35, force: true });
      this.audio.playColossusActivate();
      this.vfx.emitNova(this.heroX, this.heroZ, 4.2, 0x63e6ff, 0xffe48a);
      for (let i = 0; i < 6; i++) this.vfx.emitColossusAuraBolt(this.heroX, this.heroZ);
      this.addCameraPunch(0, 0, 0.62);
      this.spawnLabel('거신화 각성!!', this.heroX, 2.9, this.heroZ, '#78eeff', 1.38);
      return;
    }

    if (key === 'D') {
      // D: 영혼 회복 (Health Recovery Potion)
      this.cooldowns.D = spec.cooldown;
      const healAmt = Math.round(this.heroMaxHp * 0.42);
      this.heroHp = Math.min(this.heroMaxHp, this.heroHp + healAmt);
      this.audio.playPotionHeal();
      this.vfx.emitNova(this.heroX, this.heroZ, 2.1, 0x52d67a, 0xd8ffe6);
      this.spawnLabel(`+${healAmt} HP`, this.heroX, 2.2, this.heroZ, '#6dff9e', 1.18);
      return;
    }

    if (key === 'F') {
      // F: 진짜 360° 구르기 (True Forward Somersault Combat Roll!)
      if (this.rollState.active || this.chargeState.active) return;
      this.cooldowns.F = spec.cooldown;
      this.swing.active = false;
      this.clickTarget = null;
      this.vfx.clearBladeTrail();

      // Roll toward WASD/joystick if held, else toward mouse cursor!
      const move = this.getWorldMoveInput();
      let ang = this.getAimAngle();
      if (move.mag > 0.15) {
        ang = Math.atan2(move.x, move.z);
      }
      this.heroFacing = ang;
      this.rollState = {
        active: true,
        elapsed: 0,
        duration: 0.38,
        dirX: Math.sin(ang),
        dirZ: Math.cos(ang),
        dustTimer: 0,
      };
      this.hurtGrace = Math.max(this.hurtGrace, 0.32); // Clean i-frames through telegraphs!
      this.heroActor.play('crouch', { loop: false, fade: 0.04, speed: 1.6, force: true });
      this.audio.playRoll();
      this.vfx.emitRollDust(this.heroX, this.heroZ);
    }
  }

  private detonateChargeSlam(): void {
    this.chargeState.active = false;
    const rank = this.skillRanks.E;
    const radius = 3.2 + (rank - 1) * 0.3;
    const dmg = Math.round(this.getEffectiveDamage() * (1.55 + rank * 0.25));

    this.audio.playChargeSlam();
    this.vfx.emitChargeSlam(this.heroX, this.heroZ, radius);
    this.addCameraPunch(this.chargeState.dirX * 0.65, this.chargeState.dirZ * 0.65, 0.68);
    this.heroHitstopTimer = 0.072;

    for (const e of this.enemies) {
      if (e.dead) continue;
      if (Math.hypot(e.x - this.heroX, e.z - this.heroZ) <= radius + e.archetype.radius) {
        e.stunTimer = Math.max(e.stunTimer, 1.25);
        e.pendingCast = null;
        this.damageEnemy(e, dmg, {
          crit: true,
          finisher: true,
          knockback: 11.5,
          stagger: 0.55,
          color: 0xffb347,
        });
      }
    }
    for (const d of this.world.destructibles) {
      if (d.alive && Math.hypot(d.x - this.heroX, d.z - this.heroZ) <= radius + d.radius) {
        this.hitDestructible(d, dmg);
      }
    }
  }

  private upgradeSkill(key: SkillSlotKey): void {
    const spec = SKILL_SPECS[key];
    if (this.unspentSkillPoints <= 0 || this.skillRanks[key] >= spec.maxRank) return;
    this.unspentSkillPoints--;
    this.skillRanks[key]++;
    this.audio.playUiClick();
    this.vfx.emitNova(this.heroX, this.heroZ, 2.0, 0xf2c744, 0xffffff);
    this.spawnLabel(`${spec.name} 강화!`, this.heroX, 2.5, this.heroZ, '#f2c744', 1.15);
    this.refreshSkillPips();
  }

  private refreshSkillPips(): void {
    for (const key of ['Q', 'W', 'E', 'R'] as SkillSlotKey[]) {
      const spec = SKILL_SPECS[key];
      const rank = this.skillRanks[key];
      const pipsEl = this.slotPips.get(key);
      if (pipsEl) {
        let html = '';
        for (let i = 0; i < spec.maxRank; i++) {
          html += `<span class="slot-pip ${i < rank ? 'filled' : ''}"></span>`;
        }
        pipsEl.innerHTML = html;
      }
      const upBtn = this.rankUpBtns.get(key);
      if (upBtn) {
        upBtn.hidden = !(this.unspentSkillPoints > 0 && rank < spec.maxRank);
      }
    }
  }

  // =========================================================================
  // Damage, Party Alerting, Destructibles & Diablo Loot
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
    opts: { crit?: boolean; finisher?: boolean; knockback: number; stagger: number; color: number },
  ): void {
    if (e.dead) return;
    this.alertParty(e.partyId);

    // Shield Knight frontal block check (encourages rolling behind!)
    let dmg = rawDamage;
    let blocked = false;
    if (e.archetype.frontalBlock && e.stunTimer <= 0) {
      const toHeroX = this.heroX - e.x;
      const toHeroZ = this.heroZ - e.z;
      const len = Math.max(0.01, Math.hypot(toHeroX, toHeroZ));
      const dot = (toHeroX / len) * Math.sin(e.facing) + (toHeroZ / len) * Math.cos(e.facing);
      if (dot > 0.35) {
        dmg = Math.max(1, Math.round(rawDamage * (1 - e.archetype.frontalBlock)));
        blocked = true;
      }
    }

    e.hp -= dmg;
    const dx = e.x - this.heroX;
    const dz = e.z - this.heroZ;
    const len = Math.max(0.01, Math.hypot(dx, dz));
    const nx = dx / len;
    const nz = dz / len;

    e.actor.triggerHitFlash(0.095, opts.finisher || opts.crit ? 0.24 : 0.14);
    e.hitstopTimer = opts.finisher || opts.crit ? 0.07 : 0.036;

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

    // Real Knockback + Hit Flinch Animation (`Hit_A`/`Hit_B`!)
    const kbMult = e.archetype.isBoss ? 0.22 : 1.0;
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

    // Award Skill Point on XP milestone (no modal interruption!)
    while (this.heroXp >= this.nextSkillPointXp) {
      this.heroXp -= this.nextSkillPointXp;
      this.nextSkillPointXp = Math.round(this.nextSkillPointXp * 1.35 + 30);
      this.unspentSkillPoints++;
      this.spawnLabel('스킬 포인트 +1!', this.heroX, 2.7, this.heroZ, '#f7d983', 1.25);
      this.refreshSkillPips();
    }

    // Loot Drop check
    if (e.archetype.isBoss) {
      this.heroHitstopTimer = 0.1;
      this.addCameraPunch(0, 0, 0.78);
      this.spawnLootDrop(e.x, e.z, 'unique');
    } else if (e.archetype.role === 'tank' || e.archetype.role === 'healer' || Math.random() < 0.28) {
      this.spawnLootDrop(e.x, e.z, e.archetype.role === 'tank' ? 'rare' : 'magic');
    }

    // Check if the entire Human Adventurer Party was wiped out!
    const remainingInParty = this.enemies.some((o) => !o.dead && o.partyId === e.partyId);
    if (!remainingInParty && !this.defeatedParties.has(e.partyId)) {
      this.defeatedParties.add(e.partyId);
      this.showBanner(`${e.partyName} 전멸!`, `지하묘역 수호 (${this.defeatedParties.size}/${this.world.map.parties.length})`);
      if (this.defeatedParties.size >= this.world.map.parties.length) {
        setTimeout(() => {
          if (this.mode === 'play') this.triggerEndModal(true);
        }, 1200);
      }
    }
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
    const col = RARITY_COLORS[this.heroWeapon.rarity];
    this.weaponPlaqueEl.style.setProperty('--rar-col', col.hex);
    this.weaponPlaqueEl.innerHTML = `
      <span class="weapon-plaque-tag">${col.label} 무장</span>
      <span class="weapon-plaque-name">${this.heroWeapon.name}</span>
      <span class="weapon-plaque-stat">공격 <b>${this.heroWeapon.damage}</b> · 치명 <b>${Math.round(this.heroWeapon.critChance * 100)}%</b></span>
    `;
  }

  private weaponElementColor(): number {
    if (this.colossusTimer > 0) return 0x6be8ff;
    switch (this.heroWeapon.element) {
      case 'fire':
        return 0xff6b2e;
      case 'frost':
        return 0x66dcff;
      case 'lightning':
        return 0x70eeff;
      default:
        return 0xf2c679;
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

    // Cooldowns & timers tick cleanly even during brief selective hitstop
    for (const k of ['Q', 'W', 'E', 'R', 'D', 'F'] as SkillSlotKey[]) {
      if (this.cooldowns[k] > 0) this.cooldowns[k] = Math.max(0, this.cooldowns[k] - dt);
    }
    this.hurtGrace = Math.max(0, this.hurtGrace - dt);
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    if (this.comboResetTimer > 0) {
      this.comboResetTimer -= dt;
      if (this.comboResetTimer <= 0) this.comboStep = 0;
    }

    // Camera Shake & Directional Punch decay (always smooth 60fps!)
    this.camShake = Math.max(0, this.camShake - dt * 2.8);
    this.camPunchX *= Math.exp(-dt * 11);
    this.camPunchZ *= Math.exp(-dt * 11);

    // Update R Colossus Titan Transformation (scale, color shift, crackling lightning!)
    if (this.colossusTimer > 0) {
      this.colossusTimer = Math.max(0, this.colossusTimer - dt);
      this.colossusVisualRatio = Math.min(1, this.colossusVisualRatio + dt * 4.5);
      this.colossusBoltTimer -= dt;
      if (this.colossusBoltTimer <= 0) {
        this.colossusBoltTimer = 0.16;
        this.vfx.emitColossusAuraBolt(this.heroX, this.heroZ);
        if (Math.random() < 0.35) this.audio.playLightningCrack();
      }
      // Automatic nearby thunder zaps while giant!
      this.colossusZapTimer -= dt;
      if (this.colossusZapTimer <= 0) {
        this.colossusZapTimer = 1.05;
        const zapTarget = this.findNearestEnemy(6.2);
        if (zapTarget) {
          const zapDmg = Math.round(this.getEffectiveDamage() * (0.48 + this.skillRanks.R * 0.14));
          this.vfx.emitLightningRibbon(this.heroX, 2.2, this.heroZ, zapTarget.x, 1.1, zapTarget.z, 0x72eeff, 0.22);
          this.audio.playLightningCrack();
          this.damageEnemy(zapTarget, zapDmg, { crit: false, knockback: 2.0, stagger: 0.15, color: 0x72eeff });
        }
      }
    } else if (this.colossusVisualRatio > 0) {
      this.colossusVisualRatio = Math.max(0, this.colossusVisualRatio - dt * 3.0);
    }
    this.heroActor.setColossusVisual(this.colossusVisualRatio);
    this.colossusLight.intensity = this.colossusVisualRatio * (3.2 + Math.sin(this.elapsed * 22) * 0.7);
    this.colossusLight.position.set(this.heroX, 2.4, this.heroZ);

    // Selective Hitstop: freeze ONLY hero actor animation & movement during brief impact freeze!
    const heroFrozen = this.heroHitstopTimer > 0;
    if (heroFrozen) {
      this.heroHitstopTimer = Math.max(0, this.heroHitstopTimer - dt);
    } else {
      this.updateHeroLogic(dt);
    }

    this.updateEnemies(dt);
    this.updateProjectiles(dt);
    this.updateLoots(dt);
    this.world.update(dt, this.heroX, this.heroZ);
    this.vfx.update(dt, this.camera);
    this.syncBlobShadows();
    this.updateHoverRing();

    // Track visited dungeon cells for Fog-of-War Minimap & Room Banner
    const cell = worldToCell(this.heroX, this.heroZ);
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        this.visitedCells.add(`${cell.col + dc},${cell.row + dr}`);
      }
    }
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

    // Smooth camera tracking
    this.camX += (this.heroX - this.camX) * Math.min(1, dt * 8.5);
    this.camZ += (this.heroZ - this.camZ) * Math.min(1, dt * 8.5);

    this.syncHud();
  }

  private updateHeroLogic(dt: number): void {
    if (!this.heroActor) return;
    const speedMult = this.colossusTimer > 0 ? 1.22 : 1.0;
    const moveSpeed = HERO_BASE_STATS.moveSpeed * speedMult;

    // 1. Active F Combat Roll (True 360° Forward Somersault!)
    if (this.rollState.active) {
      this.rollState.elapsed += dt;
      const t = Math.min(1, this.rollState.elapsed / this.rollState.duration);
      // Fast burst -> smooth deceleration landing curve!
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

    // 2. Active E Skull Charge Slam!
    if (this.chargeState.active) {
      this.chargeState.timer -= dt;
      const next = resolveMapCollision(
        this.heroX + this.chargeState.dirX * 17.5 * dt,
        this.heroZ + this.chargeState.dirZ * 17.5 * dt,
        HERO_BASE_STATS.radius,
        this.world.map,
      );
      const hitWall = Math.hypot(next.x - (this.heroX + this.chargeState.dirX * 17.5 * dt), next.z - (this.heroZ + this.chargeState.dirZ * 17.5 * dt)) > 0.08;
      this.heroX = next.x;
      this.heroZ = next.z;
      this.vfx.emitRollDust(this.heroX, this.heroZ);

      // Slam immediately on impact with any enemy, wall, or max range!
      const collidedEnemy = this.enemies.some(
        (e) => !e.dead && Math.hypot(e.x - this.heroX, e.z - this.heroZ) < e.archetype.radius + 0.85,
      );
      if (collidedEnemy || hitWall || this.chargeState.timer <= 0) {
        this.detonateChargeSlam();
      }
      this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
      this.heroActor.root.rotation.y = this.heroFacing;
      this.heroActor.update(dt);
      return;
    }

    // 3. Active Q / RMB Channeling: 폭풍 뼈 휠윈드 (Blazing High-Speed Storm Cyclone!)
    const wantWhirlwind = this.qKeyDown || this.rmbDown;
    if (wantWhirlwind && this.swing.active) {
      this.swing.active = false;
      this.clickTarget = null;
    }
    this.isChannelingWhirlwind = wantWhirlwind;
    if (wantWhirlwind) {
      this.heroActor.play('spin', { loop: true, fade: 0.05, speed: 2.8 });
      // Roaring cyclone rotation (~4.8 full revolutions per second!)
      this.heroFacing += dt * 30.0;

      // Aggressive gliding speed (92%) toward cursor or arrow/touch stick while spinning!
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
          this.heroX + mx * moveSpeed * 0.92 * dt,
          this.heroZ + mz * moveSpeed * 0.92 * dt,
          HERO_BASE_STATS.radius,
          this.world.map,
        );
        this.heroX = next.x;
        this.heroZ = next.z;
      }

      // Live high-speed 3D swept blade ribbon + storm vortex layers!
      if (this.heroActor.getWeaponWorldSegment(this.tmpVecA, this.tmpVecB)) {
        // Extend trail tip slightly outward so storm cyclone arc looks fierce & wide!
        this.tmpVecB.sub(this.tmpVecA).multiplyScalar(1.32).add(this.tmpVecA);
        this.vfx.pushBladeTrail(this.tmpVecA, this.tmpVecB, this.weaponElementColor());
      }
      if ((this.frameCounter % 3) === 0) {
        this.vfx.emitWhirlwindStorm(this.heroX, this.heroZ, this.heroFacing, this.weaponElementColor());
      }

      // Rapid storm hit cadence (0.13s ticks! Low rank damage stays balanced while feeling like a furious storm!)
      this.whirlwindTickTimer -= dt;
      if (this.whirlwindTickTimer <= 0) {
        const rank = this.skillRanks.Q;
        this.whirlwindTickTimer = Math.max(0.095, 0.135 - (rank - 1) * 0.01);
        const tickDmg = Math.max(3, Math.round(this.getEffectiveDamage() * (0.2 + (rank - 1) * 0.09)));
        const spinRange = this.getEffectiveRange() + 0.72;
        this.audio.playWhirlwindTick();

        for (const e of this.enemies) {
          if (!e.dead && Math.hypot(e.x - this.heroX, e.z - this.heroZ) <= spinRange + e.archetype.radius) {
            this.damageEnemy(e, tickDmg, { crit: false, knockback: 2.0, stagger: 0.1, color: this.weaponElementColor() });
          }
        }
        for (const d of this.world.destructibles) {
          if (d.alive && Math.hypot(d.x - this.heroX, d.z - this.heroZ) <= spinRange + d.radius) {
            this.hitDestructible(d, tickDmg);
          }
        }
      }

      this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
      this.heroActor.root.rotation.y = this.heroFacing;
      this.heroActor.update(dt);
      return;
    }

    // 4. Active Frame-Synced 3-Hit Melee Swing!
    if (this.swing.active) {
      this.swing.elapsed += dt;
      // Micro forward lunge + leaping vertical arc on 3rd-hit slam finisher!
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

      // Stream live 3D Swept Sword Ribbon across active swing window!
      if (
        this.swing.elapsed >= Math.max(0.03, this.swing.impactTime - 0.07) &&
        this.swing.elapsed <= this.swing.impactTime + 0.15
      ) {
        if (this.heroActor.getWeaponWorldSegment(this.tmpVecA, this.tmpVecB)) {
          this.vfx.pushBladeTrail(this.tmpVecA, this.tmpVecB, this.weaponElementColor());
        }
      }

      // Fire damage + sparks + hitstop on the EXACT sword impact frame!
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

    // 5. Deliberate Movement (WASD / Mobile Joystick OR Diablo Click-to-Move / Click-to-Attack!)
    const stick = this.getWorldMoveInput();
    let isMoving = false;

    if (stick.mag > 0.08) {
      // Manual WASD/joystick cancels ground click-move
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
      } else if (this.clickTarget.kind === 'point') {
        // Holding LMB continuously updates ground move target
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
      this.heroActor.play('run', { loop: true, fade: 0.12, speed: 0.92 * speedMult });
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

      // Selective per-enemy hitstop freeze!
      if (e.hitstopTimer > 0) {
        e.hitstopTimer = Math.max(0, e.hitstopTimer - dt);
        continue;
      }

      e.slowTimer = Math.max(0, e.slowTimer - dt);
      e.stunTimer = Math.max(0, e.stunTimer - dt);
      e.staggerTimer = Math.max(0, e.staggerTimer - dt);

      // Apply decaying knockback/pull velocity
      e.vx *= Math.exp(-dt * 8.2);
      e.vz *= Math.exp(-dt * 8.2);

      const dxHero = this.heroX - e.x;
      const dzHero = this.heroZ - e.z;
      const distHero = Math.max(0.01, Math.hypot(dxHero, dzHero));
      const distFromHome = Math.hypot(e.x - e.homeX, e.z - e.homeZ);

      // Strict Diablo Territorial Aggro & Leash!
      if (!e.aggroed) {
        if (distHero <= e.aggroRadius) {
          this.alertParty(e.partyId);
        } else {
          // Stay calmly guarding home room!
          const res = resolveMapCollision(e.x + e.vx * dt, e.z + e.vz * dt, e.archetype.radius, this.world.map);
          e.x = res.x;
          e.z = res.z;
          e.actor.root.position.set(e.x, 0, e.z);
          e.actor.update(dt);
          continue;
        }
      } else if (distFromHome > e.leashRadius && distHero > e.aggroRadius * 1.15) {
        // Leash smoothly back to home territory instead of infinitely chasing across the map!
        e.aggroed = false;
        e.pendingCast = null;
        continue;
      }

      // If stunned or staggered, ONLY slide from knockback/pull!
      if (e.stunTimer > 0 || e.staggerTimer > 0) {
        const res = resolveMapCollision(e.x + e.vx * dt, e.z + e.vz * dt, e.archetype.radius, this.world.map);
        e.x = res.x;
        e.z = res.z;
        e.actor.root.position.set(e.x, 0, e.z);
        e.actor.update(dt);
        continue;
      }

      // Active Telegraphed Cast Resolution!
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
      const slowMult = e.slowTimer > 0 ? 0.55 : 1.0;

      // Cleric Healer AI: prioritize healing wounded Human Adventurers in her party!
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

      // Movement toward desired engagement range + peer separation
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
        // Ranged/casters gently kite backward if skeleton closes in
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

      // Initiate Telegraphed Attacks (Ground Circles, Cones, Sniper Aim Lines!)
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
      // Delayed Fire/Light AoE Ground Circle (1.25s telegraph -> dodge with F!)
      const r = role === 'mage' ? 2.6 : 2.1;
      const dur = 1.25;
      e.pendingCast = { kind: 'circle', timer: dur, x: this.heroX, z: this.heroZ, facing: e.facing, radius: r, damage: e.archetype.damage };
      this.vfx.spawnCircleTelegraph(this.heroX, this.heroZ, r, dur, role === 'mage' ? 0xff4228 : 0xffcc48);
      this.audio.playEnemyCast();
      e.actor.play('magic_cast', { loop: false, fade: 0.08, force: true });
    } else if (role === 'ranged') {
      // Crossbow Ranger Sniper Aim Laser (0.95s telegraph!)
      const dur = 0.95;
      e.pendingCast = { kind: 'line', timer: dur, x: e.x, z: e.z, facing: e.facing, radius: 11.5, damage: e.archetype.damage };
      this.vfx.spawnAimLine(e.x, e.z, e.facing, 11.5, dur);
      e.actor.play('bow_shoot', { loop: false, fade: 0.08, speed: 0.7, force: true });
    } else if (role === 'tank') {
      // Shield Knight Frontal Cone Bash (0.85s telegraph!)
      const dur = 0.85;
      const r = 3.2;
      const arc = 1.35;
      e.pendingCast = { kind: 'cone', timer: dur, x: e.x, z: e.z, facing: e.facing, radius: r, arc, damage: e.archetype.damage };
      this.vfx.spawnConeTelegraph(e.x, e.z, e.facing, r, arc, dur, 0xff5a36);
      e.actor.play('block', { loop: false, fade: 0.08, speed: 0.85, force: true });
    } else if (role === 'boss') {
      // Boss Paladin Commander Alaric: alternates Consecrated Leap Circle & Radiant Cone Cleave!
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
      // Berserker heavy circular axe slam (0.95s telegraph!)
      const dur = 0.95;
      const r = 2.8;
      e.pendingCast = { kind: 'circle', timer: dur, x: this.heroX, z: this.heroZ, facing: e.facing, radius: r, damage: e.archetype.damage };
      this.vfx.spawnCircleTelegraph(this.heroX, this.heroZ, r, dur, 0xff3b2f);
      e.actor.play('chop_heavy', { loop: false, fade: 0.08, speed: 0.85, force: true });
    } else {
      // Footman deliberate melee strike with 0.35s windup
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
        this.damagePlayer(c.damage);
      }
      if (e.archetype.isBoss) {
        // Boss fires 6 slow golden holy bolts after slam!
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
          this.damagePlayer(c.damage);
        }
      }
    } else if (c.kind === 'line') {
      this.audio.playSwordSwing(0, false);
      this.spawnEnemyBolt(e.x, e.z, c.facing, c.damage, 15.0, 0xffe299);
    } else if (c.kind === 'melee') {
      if (Math.hypot(this.heroX - e.x, this.heroZ - e.z) <= c.radius) {
        this.damagePlayer(c.damage);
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
        this.damagePlayer(p.damage);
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

  private damagePlayer(rawAmount: number): void {
    if (this.hurtGrace > 0 || this.mode !== 'play') return;
    const dr = this.colossusTimer > 0 ? 0.65 : 1.0;
    const dmg = Math.max(1, Math.round(rawAmount * dr));
    this.heroHp = Math.max(0, this.heroHp - dmg);
    this.hurtGrace = 0.52;
    this.heroActor?.triggerHitFlash(0.11, 0.18);
    this.audio.playPlayerHurt();
    this.addCameraPunch(0, 0, 0.35);
    this.spawnLabel(`-${dmg}`, this.heroX, 2.0, this.heroZ, '#ff555c', 1.12);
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

  private updateLoots(dt: number): void {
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
        const col = RARITY_COLORS[closest.item.rarity];
        const delta = closest.item.damage - this.heroWeapon.damage;
        const deltaStr = delta >= 0 ? `<em class="up">+${delta}</em>` : `<em class="dn">${delta}</em>`;
        this.lootPillEl.hidden = false;
        this.lootPillEl.style.setProperty('--rar-col', col.hex);
        this.lootPillEl.innerHTML = `
          <div class="loot-info">
            <span class="loot-rar">${col.label} 무장</span>
            <strong>${closest.item.name}</strong>
            <span>공격 ${closest.item.damage} ${deltaStr} · ${closest.item.flavor}</span>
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
    if (this.heroActor) entries.push({ x: this.heroX, z: this.heroZ, scale: 1.5 * (1 + this.colossusVisualRatio * 0.48) });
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
    this.bannerTimer = 2.6;
  }

  private triggerEndModal(victory: boolean): void {
    this.mode = victory ? 'victory' : 'dead';
    this.modalEl.hidden = false;
    this.modalEl.innerHTML = `
      <div class="modal-card">
        <h2>${victory ? 'CATACOMBS RECLAIMED' : 'SHATTERED BONES'}</h2>
        <p>${
          victory
            ? `모든 인간 원정대(${this.world.map.parties.length}개 파티)를 처단하고 지하묘역을 지켜냈습니다.<br/>획득 금화 ${this.heroGold}G · 최종 무장 ${this.heroWeapon.name}`
            : `인간 원정대에게 쓰러졌습니다. 구르기(F)로 장판을 피하고, 망자의 손아귀(W)로 치유사와 마법사를 먼저 끌어당겨 보세요.`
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
  // HUD Sync, Diablo Target Plate & Non-Rectangular Minimap
  // =========================================================================
  private syncHud(): void {
    const hpPct = Math.max(0, Math.min(100, (this.heroHp / Math.max(1, this.heroMaxHp)) * 100));
    this.hpFillEl.style.height = `${hpPct}%`;
    this.hpNumEl.textContent = `${Math.ceil(this.heroHp)}`;

    this.goldEl.textContent = `${this.heroGold}`;
    this.partyCountEl.textContent = `${this.defeatedParties.size}/${this.world.map.parties.length}`;
    this.xpFillEl.style.width = `${Math.min(100, (this.heroXp / Math.max(1, this.nextSkillPointXp)) * 100)}%`;

    // Colossus Active Timer Bar
    if (this.colossusTimer > 0) {
      this.colossusBarEl.hidden = false;
      this.colossusFillEl.style.width = `${(this.colossusTimer / this.colossusDuration) * 100}%`;
    } else {
      this.colossusBarEl.hidden = true;
    }

    // Update Q/W/E/R/D/F cooldown sweeps
    for (const key of ['Q', 'W', 'E', 'R', 'D', 'F'] as SkillSlotKey[]) {
      const cd = this.cooldowns[key];
      const maxCd = SKILL_SPECS[key].cooldown;
      const btn = this.slotButtons.get(key)!;
      const mask = this.slotMasks.get(key)!;
      const txt = this.slotCdTexts.get(key)!;

      btn.classList.toggle('on-cd', cd > 0);
      btn.classList.toggle('active-ch', (key === 'Q' && this.isChannelingWhirlwind) || (key === 'R' && this.colossusTimer > 0));
      if (cd > 0 && maxCd > 0) {
        mask.style.transform = `scaleY(${Math.min(1, cd / maxCd)})`;
        txt.textContent = cd >= 10 ? Math.ceil(cd).toString() : cd.toFixed(1);
      } else {
        mask.style.transform = 'scaleY(0)';
        txt.textContent = '';
      }
    }

    // Top-Center Diablo Target Plate (hovered or active enemy / destructible / aggroed boss!)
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
      this.targetRoleEl.textContent = `[${targetEnemy.archetype.roleLabel} · ${targetEnemy.partyName}]`;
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

  /**
   * 45° Isometric-Aligned Hero-Centered Radar Minimap!
   * Rotated by -45° so Screen-UP = Minimap-UP and Screen-RIGHT = Minimap-RIGHT 1:1 with the 3D camera!
   */
  private drawMinimap(map: CatacombMap): void {
    const ctx = this.minimapCtx;
    const size = this.minimapCanvas.width;
    const half = size * 0.5;
    ctx.clearRect(0, 0, size, size);

    ctx.save();
    // Circular compass clip
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.clip();

    // Deep obsidian parchment radar background
    const bg = ctx.createRadialGradient(half, half, 4, half, half, half);
    bg.addColorStop(0, '#18151b');
    bg.addColorStop(1, '#09080c');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);

    // Transform world coordinates -> Hero-centered, rotated +45° to match exact camera screen axes!
    // Camera is at (+14.5, 19.5, +14.5) looking toward (0,0,0):
    //   Screen Right = (+X - Z) / sqrt2, Screen Down = (+X + Z) / sqrt2
    //   => screenX = (dx - dz) * SQRT1_2 * scale, screenY = (dx + dz) * SQRT1_2 * scale
    const scale = 2.45; // px per world unit
    const SQRT1_2 = Math.SQRT1_2;
    const toMini = (wx: number, wz: number): [number, number] => {
      const dx = wx - this.heroX;
      const dz = wz - this.heroZ;
      return [half + (dx - dz) * SQRT1_2 * scale, half + (dx + dz) * SQRT1_2 * scale];
    };

    // Draw 45° rotated diamond tiles matching the 3D isometric dungeon geometry!
    const tileR = TILE_SIZE * 0.5 * scale * Math.SQRT2;
    for (let r = 0; r < MAP_ROWS; r++) {
      for (let c = 0; c < MAP_COLS; c++) {
        const code = map.grid[r][c];
        if (code === '.') continue;
        const wx = (c - MAP_COLS * 0.5 + 0.5) * TILE_SIZE;
        const wz = (r - MAP_ROWS * 0.5 + 0.5) * TILE_SIZE;
        const [mx, my] = toMini(wx, wz);
        if (mx < -tileR || mx > size + tileR || my < -tileR || my > size + tileR) continue;

        const seen = this.visitedCells.has(`${c},${r}`);
        ctx.fillStyle =
          code === 'B'
            ? seen
              ? 'rgba(175, 48, 44, 0.72)'
              : 'rgba(102, 32, 32, 0.36)'
            : code === 'W'
              ? seen
                ? 'rgba(146, 114, 78, 0.58)'
                : 'rgba(84, 68, 52, 0.25)'
              : seen
                ? 'rgba(138, 128, 112, 0.56)'
                : 'rgba(78, 76, 86, 0.26)';
        ctx.beginPath();
        ctx.moveTo(mx, my - tileR);
        ctx.lineTo(mx + tileR, my);
        ctx.lineTo(mx, my + tileR);
        ctx.lineTo(mx - tileR, my);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(20, 18, 24, 0.65)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
    }

    // Living enemy party dots
    for (const e of this.enemies) {
      if (e.dead) continue;
      const [mx, my] = toMini(e.x, e.z);
      ctx.fillStyle = e.archetype.isBoss ? '#ff3830' : e.archetype.role === 'healer' ? '#ffe066' : '#f0784a';
      ctx.beginPath();
      ctx.arc(mx, my, e.archetype.isBoss ? 4.0 : 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#09080c';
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
    ctx.fillStyle = 'rgba(235, 198, 115, 0.26)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 18, -0.45, 0.45);
    ctx.closePath();
    ctx.fill();
    // Crisp white-gold player arrowhead
    ctx.fillStyle = '#fff5dc';
    ctx.beginPath();
    ctx.moveTo(6.5, 0);
    ctx.lineTo(-4.5, -4);
    ctx.lineTo(-2.5, 0);
    ctx.lineTo(-4.5, 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.restore();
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

      ctx.fillStyle = 'rgba(8, 8, 12, 0.85)';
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
    this.heroLight.position.set(this.heroX, 3.1, this.heroZ);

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
