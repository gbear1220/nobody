import * as THREE from 'three';
import { GameLoop } from '@/engine/GameLoop';
import { InputManager } from '@/engine/InputManager';
import { FloatingTextLayer } from '@/ui/FloatingTextLayer';
import { ArpgAudio } from './ArpgAudio';
import { ArpgVfx, VFX_TILE, type LootBeamHandle } from './ArpgVfx';
import { ArpgAssetBank, type SpawnedActor } from './CharacterRig';
import { ModularWorld } from './ModularWorld';
import {
  ENEMY_ARCHETYPES,
  HERO_CLASSES,
  RARITY_COLORS,
  SKILL_UPGRADES,
  WEAPON_LOOT_POOL,
  ZONES,
  type EliteAffix,
  type EnemyArchetype,
  type HeroClassId,
  type ItemRarity,
  type WeaponItem,
  type ZoneId,
} from './types';
import {
  generateZoneLayout,
  GRID_COLS,
  resolveWorldCollision,
  type ZoneLayout,
} from './ZoneLayout';
import './arpg.css';

interface ActiveEnemy {
  id: number;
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
  windupTimer: number;
  windupX: number;
  windupZ: number;
  slowTimer: number;
  isElite: boolean;
  affix?: EliteAffix;
  auraMesh?: THREE.Mesh;
  dead: boolean;
  deathTimer: number;
}

interface Projectile {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  damage: number;
  crit: boolean;
  fromPlayer: boolean;
  pierceLeft: number;
  hitSet: Set<number>;
  life: number;
  color: number;
  element?: WeaponItem['element'];
  radius: number;
  aoeRadius?: number;
}

interface DroppedLoot {
  id: number;
  item: WeaponItem;
  x: number;
  z: number;
  beam: LootBeamHandle;
  weaponMesh: THREE.Object3D | null;
}

const ZONE_ORDER: ZoneId[] = ['crypt', 'outpost', 'citadel'];

export class ArpgGame {
  private readonly rootEl: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.OrthographicCamera;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly heroLight: THREE.PointLight;
  private readonly fog: THREE.Fog;

  private readonly assets = new ArpgAssetBank();
  private readonly world: ModularWorld;
  private readonly vfx: ArpgVfx;
  private readonly audio = new ArpgAudio();
  private readonly fxCanvas: HTMLCanvasElement;
  private readonly floatingText: FloatingTextLayer;
  private input!: InputManager;
  private readonly loop: GameLoop;

  private mode: 'loading' | 'title' | 'play' | 'upgrade' | 'pause' | 'dead' | 'victory' = 'loading';
  private selectedClass: HeroClassId = 'warrior';
  private zoneIndex = 0;
  private zoneSeed = 1337;
  private elapsed = 0;

  // Hero state
  private heroActor: SpawnedActor | null = null;
  private heroX = 0;
  private heroZ = 0;
  private heroFacing = 0;
  private heroHp = 145;
  private heroMaxHp = 145;
  private heroGold = 0;
  private heroKills = 0;
  private zoneKills = 0;
  private heroSouls = 0;
  private nextUpgradeSouls = 75;
  private heroWeapon: WeaponItem = HERO_CLASSES.warrior.starterWeapon;
  private skillRanks = new Map<string, number>();

  private attackCooldown = 0;
  private comboStep = 0;
  private dashCooldown = 0;
  private dashTimer = 0;
  private dashDirX = 0;
  private dashDirZ = 1;
  private ultCooldown = 0;
  private ultActiveTimer = 0;
  private ultTickTimer = 0;
  private frenzyTimer = 0;
  private hurtGrace = 0;
  private hitstopTimer = 0;

  // Camera shake & smooth tracking
  private camX = 0;
  private camZ = 0;
  private camTrauma = 0;
  private camRecoilX = 0;
  private camRecoilZ = 0;
  private camZoom = 1.0;
  private frustumSize = 15.5;
  private viewW = 1280;
  private viewH = 800;

  // Entities
  private enemies: ActiveEnemy[] = [];
  private projectiles: Projectile[] = [];
  private loots: DroppedLoot[] = [];
  private nextEntityId = 1;
  private bossSpawned = false;
  private bossSlain = false;
  private activeBoss: ActiveEnemy | null = null;
  private encounterTriggered = new Set<number>();
  private ambientSpawnTimer = 2.5;
  private frameCounter = 0;
  private nearbyLoot: DroppedLoot | null = null;

  // Shared projectile geometries
  private readonly arrowGeo = new THREE.ConeGeometry(0.11, 0.85, 6);
  private readonly orbGeo = new THREE.SphereGeometry(0.24, 10, 8);
  private readonly enemyShotGeo = new THREE.SphereGeometry(0.22, 8, 8);

  // Minimal UI references
  private uiEl!: HTMLElement;
  private loadingEl!: HTMLElement;
  private titleEl!: HTMLElement;
  private hudEl!: HTMLElement;
  private hpFillEl!: HTMLElement;
  private hpTextEl!: HTMLElement;
  private soulFillEl!: HTMLElement;
  private zoneNameEl!: HTMLElement;
  private goldEl!: HTMLElement;
  private killsEl!: HTMLElement;
  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;
  private bossBarEl!: HTMLElement;
  private bossNameEl!: HTMLElement;
  private bossFillEl!: HTMLElement;
  private weaponPillEl!: HTMLElement;
  private dashBtnEl!: HTMLButtonElement;
  private dashCdEl!: HTMLElement;
  private ultBtnEl!: HTMLButtonElement;
  private ultCdEl!: HTMLElement;
  private lootPillEl!: HTMLElement;
  private modalEl!: HTMLElement;
  private bannerEl!: HTMLElement;
  private bannerTimer = 0;
  private muteBtnEl!: HTMLButtonElement;

  // Title diorama preview actor
  private titlePreviewActor: SpawnedActor | null = null;

  constructor(rootEl: HTMLElement) {
    this.rootEl = rootEl;
    this.arrowGeo.rotateX(Math.PI / 2);

    // 1. WebGL Renderer (Mobile DPR cap 1.5, Desktop 2.0, Neutral tone mapping)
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
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.domElement.className = 'arpg-canvas';
    rootEl.appendChild(this.renderer.domElement);

    // 2. Scene, Cozy-Gothic Lighting & Fixed 45° Diablo Orthographic Camera
    this.scene = new THREE.Scene();
    this.fog = new THREE.Fog(0x161c28, 26, 62);
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(0x161c28);

    this.camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.5, 130);

    this.hemiLight = new THREE.HemisphereLight(0x96b8f0, 0x342c44, 1.28);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xe2eeff, 1.78);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(isMobile ? 1024 : 2048, isMobile ? 1024 : 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 90;
    this.sunLight.shadow.camera.left = -22;
    this.sunLight.shadow.camera.right = 22;
    this.sunLight.shadow.camera.top = 22;
    this.sunLight.shadow.camera.bottom = -22;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight, this.sunLight.target);

    // Warm Diablo player-centered lantern aura light
    this.heroLight = new THREE.PointLight(0xffbd6b, 3.0, 15, 1.35);
    this.heroLight.position.set(0, 3.2, 0);
    this.scene.add(this.heroLight);

    // 3. 2D Overlay Canvas for crisp floating combat numbers
    this.fxCanvas = document.createElement('canvas');
    this.fxCanvas.className = 'arpg-fx-canvas';
    rootEl.appendChild(this.fxCanvas);
    this.floatingText = new FloatingTextLayer(this.fxCanvas);

    // 4. World, VFX & UI
    this.world = new ModularWorld(this.scene);
    this.vfx = new ArpgVfx(this.scene);

    // 5. Build Ultra-Minimal Responsive UI & Unified PC/Mobile Input
    this.buildUi();
    this.input = new InputManager({
      touchZone: this.renderer.domElement,
      joyBaseEl: this.uiEl.querySelector<HTMLElement>('#arpg-joy-base'),
      joyKnobEl: this.uiEl.querySelector<HTMLElement>('#arpg-joy-knob'),
    });
    this.handleResize();
    window.addEventListener('resize', () => this.handleResize());
    this.bindHotkeys();

    // 6. Start Fixed-60Hz Game Loop & Boot Assets
    this.loop = new GameLoop(
      (dt) => this.fixedUpdate(dt),
      (_alpha, renderDt) => this.renderFrame(renderDt),
    );
    this.loop.start();
    void this.boot();
  }

  private async boot(): Promise<void> {
    await this.assets.preloadCore();
    const params = new URLSearchParams(window.location.search);
    const qClass = params.get('class') as HeroClassId | null;
    if (qClass && qClass in HERO_CLASSES) {
      this.selectedClass = qClass;
    }
    const qZone = params.get('zone') as ZoneId | null;
    const initialZone: ZoneId = qZone && ZONE_ORDER.includes(qZone) ? qZone : 'crypt';
    this.zoneIndex = ZONE_ORDER.indexOf(initialZone);

    const layout = generateZoneLayout(initialZone, this.zoneSeed);
    await this.world.loadZone(layout);
    this.applyZoneAtmosphere(initialZone);
    this.loadingEl.hidden = true;
    this.showTitle();
  }

  private applyZoneAtmosphere(zoneId: ZoneId): void {
    const z = ZONES[zoneId];
    this.scene.background = new THREE.Color(z.fogHex);
    this.fog.color.setHex(z.fogHex);
    this.hemiLight.color.setHex(z.ambientHex);
    this.sunLight.color.setHex(z.sunHex);
  }

  private handleResize(): void {
    this.viewW = Math.max(320, this.rootEl.clientWidth || window.innerWidth);
    this.viewH = Math.max(320, this.rootEl.clientHeight || window.innerHeight);
    this.renderer.setSize(this.viewW, this.viewH, false);

    const aspect = this.viewW / this.viewH;
    // Portrait mobile guarantees >= 13.5u horizontal sightline so enemies & telegraphs stay clear!
    const baseH = aspect < 1 ? Math.max(15.5, 13.5 / aspect) : 15.2;
    this.frustumSize = baseH;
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

  private bindHotkeys(): void {
    window.addEventListener('keydown', (e) => {
      if (this.mode === 'play') {
        if (e.code === 'Space') {
          e.preventDefault();
          this.tryDash();
        } else if (e.code === 'KeyQ' || e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
          e.preventDefault();
          this.tryUltimate();
        } else if (e.code === 'KeyE') {
          if (this.nearbyLoot) this.equipLoot(this.nearbyLoot);
        } else if (e.code === 'Escape') {
          this.togglePause();
        }
      } else if (this.mode === 'pause' && e.code === 'Escape') {
        this.togglePause();
      } else if (this.mode === 'upgrade') {
        if (e.code === 'Digit1') this.modalEl.querySelectorAll<HTMLButtonElement>('.upg-card')[0]?.click();
        if (e.code === 'Digit2') this.modalEl.querySelectorAll<HTMLButtonElement>('.upg-card')[1]?.click();
        if (e.code === 'Digit3') this.modalEl.querySelectorAll<HTMLButtonElement>('.upg-card')[2]?.click();
      } else if (this.mode === 'title' && e.code === 'Enter') {
        void this.startNewRun();
      }
    });
  }

  private buildUi(): void {
    this.uiEl = document.createElement('div');
    this.uiEl.className = 'arpg-ui';
    this.uiEl.innerHTML = `
      <div class="arpg-loading" id="arpg-loading">
        <div class="loading-crest">☠</div>
        <p>지하묘역의 봉인을 여는 중…</p>
      </div>

      <section class="arpg-title" id="arpg-title" hidden>
        <div class="title-top">
          <span class="title-kicker">UNBOUND SKELETON ARPG</span>
          <h1 class="title-logo">NOBODY</h1>
        </div>
        <div class="title-bottom">
          <div class="class-picker" id="arpg-class-picker"></div>
          <button type="button" class="play-cta" id="arpg-start-btn">출격하기</button>
        </div>
      </section>

      <section class="arpg-hud" id="arpg-hud" hidden>
        <div class="hud-tl">
          <div class="hp-globe" aria-label="체력">
            <div class="hp-liquid" id="arpg-hp-fill"></div>
            <span class="hp-value" id="arpg-hp-text">145</span>
          </div>
          <div class="hud-meta">
            <div class="zone-label" id="arpg-zone-name">1구역 · 지하묘역</div>
            <div class="meta-row">
              <span class="meta-gold">🪙 <b id="arpg-gold">0</b></span>
              <span class="meta-kills">☠ <b id="arpg-kills">0/26</b></span>
            </div>
            <div class="soul-bar" title="영혼 각성 게이지"><div class="soul-fill" id="arpg-soul-fill"></div></div>
          </div>
        </div>

        <div class="hud-tr">
          <canvas class="minimap" id="arpg-minimap" width="78" height="78" aria-label="미니맵"></canvas>
          <div class="icon-tools">
            <button type="button" class="tool-btn" id="arpg-mute-btn" aria-label="음소거">🔊</button>
            <button type="button" class="tool-btn" id="arpg-pause-btn" aria-label="일시정지">❚❚</button>
          </div>
        </div>

        <div class="boss-bar" id="arpg-boss-bar" hidden>
          <div class="boss-name" id="arpg-boss-name"></div>
          <div class="boss-track"><div class="boss-fill" id="arpg-boss-fill"></div></div>
        </div>

        <div class="zone-banner" id="arpg-banner" hidden></div>

        <div class="loot-pill" id="arpg-loot-pill" hidden></div>

        <div class="joy-base" id="arpg-joy-base"><div class="joy-knob" id="arpg-joy-knob"></div></div>

        <div class="hud-bottom">
          <div class="weapon-badge" id="arpg-weapon-pill"></div>
          <div class="action-dock">
            <button type="button" class="act-btn dash-btn" id="arpg-dash-btn">
              <span class="act-icon">💨</span>
              <span class="act-key">SPACE</span>
              <span class="act-cd" id="arpg-dash-cd"></span>
            </button>
            <button type="button" class="act-btn ult-btn" id="arpg-ult-btn">
              <span class="act-icon">🔥</span>
              <span class="act-key">Q</span>
              <span class="act-cd" id="arpg-ult-cd"></span>
            </button>
          </div>
        </div>
      </section>

      <div class="arpg-modal" id="arpg-modal" hidden></div>
    `;
    this.rootEl.appendChild(this.uiEl);

    this.loadingEl = this.uiEl.querySelector('#arpg-loading')!;
    this.titleEl = this.uiEl.querySelector('#arpg-title')!;
    this.hudEl = this.uiEl.querySelector('#arpg-hud')!;
    this.hpFillEl = this.uiEl.querySelector('#arpg-hp-fill')!;
    this.hpTextEl = this.uiEl.querySelector('#arpg-hp-text')!;
    this.soulFillEl = this.uiEl.querySelector('#arpg-soul-fill')!;
    this.zoneNameEl = this.uiEl.querySelector('#arpg-zone-name')!;
    this.goldEl = this.uiEl.querySelector('#arpg-gold')!;
    this.killsEl = this.uiEl.querySelector('#arpg-kills')!;
    this.minimapCanvas = this.uiEl.querySelector('#arpg-minimap')!;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.bossBarEl = this.uiEl.querySelector('#arpg-boss-bar')!;
    this.bossNameEl = this.uiEl.querySelector('#arpg-boss-name')!;
    this.bossFillEl = this.uiEl.querySelector('#arpg-boss-fill')!;
    this.weaponPillEl = this.uiEl.querySelector('#arpg-weapon-pill')!;
    this.dashBtnEl = this.uiEl.querySelector('#arpg-dash-btn')!;
    this.dashCdEl = this.uiEl.querySelector('#arpg-dash-cd')!;
    this.ultBtnEl = this.uiEl.querySelector('#arpg-ult-btn')!;
    this.ultCdEl = this.uiEl.querySelector('#arpg-ult-cd')!;
    this.lootPillEl = this.uiEl.querySelector('#arpg-loot-pill')!;
    this.modalEl = this.uiEl.querySelector('#arpg-modal')!;
    this.bannerEl = this.uiEl.querySelector('#arpg-banner')!;
    this.muteBtnEl = this.uiEl.querySelector('#arpg-mute-btn')!;

    // Populate 3 Skeleton Class Cards on Title
    const picker = this.uiEl.querySelector('#arpg-class-picker')!;
    for (const id of ['warrior', 'mage', 'archer'] as HeroClassId[]) {
      const def = HERO_CLASSES[id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'class-card';
      btn.dataset.classId = id;
      btn.style.setProperty('--cls-accent', def.accentHex);
      btn.innerHTML = `<strong>${def.name}</strong><span>${def.subtitle}</span>`;
      btn.addEventListener('click', () => this.selectTitleClass(id));
      picker.appendChild(btn);
    }

    this.uiEl.querySelector('#arpg-start-btn')!.addEventListener('click', () => {
      this.audio.ensureUnlocked();
      void this.startNewRun();
    });
    this.dashBtnEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.tryDash();
    });
    this.ultBtnEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.tryUltimate();
    });
    this.muteBtnEl.addEventListener('click', () => {
      const muted = this.audio.toggleMute();
      this.muteBtnEl.textContent = muted ? '🔇' : '🔊';
    });
    this.uiEl.querySelector('#arpg-pause-btn')!.addEventListener('click', () => this.togglePause());
  }

  private showTitle(): void {
    this.mode = 'title';
    this.titleEl.hidden = false;
    this.hudEl.hidden = true;
    this.modalEl.hidden = true;
    this.clearCombatEntities();
    this.selectTitleClass(this.selectedClass);
  }

  private selectTitleClass(classId: HeroClassId): void {
    this.selectedClass = classId;
    this.titleEl.querySelectorAll<HTMLButtonElement>('.class-card').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.classId === classId));
    });

    if (this.titlePreviewActor) {
      this.scene.remove(this.titlePreviewActor.root);
      this.titlePreviewActor = null;
    }

    const def = HERO_CLASSES[classId];
    const paletteMap: Record<HeroClassId, string> = {
      warrior: 'skel_warrior',
      mage: 'skel_mage',
      archer: 'skel_archer',
    };
    const actor = this.assets.spawnActor({
      model: def.model,
      paletteId: paletteMap[classId],
      scale: 1.38,
      eyeGlowHex: def.eyeColor,
      rightWeapon: def.starterWeapon.rightAsset,
      leftWeapon: def.starterWeapon.leftAsset,
      castShadow: true,
    });
    const sp = this.world.layout.spawnPoint;
    actor.root.position.set(sp.x, 0, sp.z);
    actor.play('taunt', { loop: false, fade: 0 });
    this.scene.add(actor.root);
    this.titlePreviewActor = actor;
    this.camX = sp.x;
    this.camZ = sp.z;
    this.camZoom = 0.72;
    this.updateCameraProjection();
  }

  private async startNewRun(): Promise<void> {
    if (this.titlePreviewActor) {
      this.scene.remove(this.titlePreviewActor.root);
      this.titlePreviewActor = null;
    }
    this.titleEl.hidden = true;
    this.modalEl.hidden = true;
    this.hudEl.hidden = false;
    this.audio.startBgm();

    const def = HERO_CLASSES[this.selectedClass];
    const params = new URLSearchParams(window.location.search);
    const qZone = params.get('zone') as ZoneId | null;
    const startZone: ZoneId = qZone && ZONE_ORDER.includes(qZone) ? qZone : 'crypt';
    this.zoneIndex = ZONE_ORDER.indexOf(startZone);
    this.zoneSeed = Math.floor(Date.now() % 100000);
    this.elapsed = 0;
    this.heroMaxHp = def.maxHp;
    this.heroHp = def.maxHp;
    this.heroGold = 0;
    this.heroKills = 0;
    this.heroSouls = 0;
    this.nextUpgradeSouls = 70;
    this.heroWeapon = { ...def.starterWeapon };
    this.skillRanks.clear();
    this.dashCooldown = 0;
    this.ultCooldown = 0;
    this.ultActiveTimer = 0;
    this.frenzyTimer = 0;

    await this.enterZone(ZONE_ORDER[this.zoneIndex]);
    this.mode = 'play';
  }

  private async enterZone(zoneId: ZoneId): Promise<void> {
    this.clearCombatEntities();
    const layout = generateZoneLayout(zoneId, this.zoneSeed + this.zoneIndex * 77);
    await this.world.loadZone(layout);
    this.applyZoneAtmosphere(zoneId);

    // Spawn Hero Skeleton
    const def = HERO_CLASSES[this.selectedClass];
    const paletteMap: Record<HeroClassId, string> = {
      warrior: 'skel_warrior',
      mage: 'skel_mage',
      archer: 'skel_archer',
    };
    this.heroActor = this.assets.spawnActor({
      model: def.model,
      paletteId: paletteMap[this.selectedClass],
      scale: 1.0,
      eyeGlowHex: def.eyeColor,
      rightWeapon: this.heroWeapon.rightAsset,
      leftWeapon: this.heroWeapon.leftAsset,
      castShadow: true,
    });
    this.heroX = layout.spawnPoint.x;
    this.heroZ = layout.spawnPoint.z;
    this.heroFacing = Math.PI * 0.75;
    this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
    this.heroActor.root.rotation.y = this.heroFacing;
    this.heroActor.play('awaken', { loop: false, fade: 0 });
    this.scene.add(this.heroActor.root);

    this.camX = this.heroX;
    this.camZ = this.heroZ;
    this.camZoom = 1.0;
    this.updateCameraProjection();

    this.zoneKills = 0;
    this.bossSpawned = false;
    this.bossSlain = false;
    this.activeBoss = null;
    this.encounterTriggered.clear();
    this.bossBarEl.hidden = true;

    const zDef = ZONES[zoneId];
    this.zoneNameEl.textContent = zDef.name;
    this.showBanner(zDef.name, zDef.subtitle);
    this.updateWeaponPill();
    this.syncHud();

    // Immediately spawn a welcome skirmish pack just up the path so action begins within 2 seconds!
    this.spawnPack(this.heroX + 7.5, this.heroZ - 5.5, 4, false);
  }

  private clearCombatEntities(): void {
    if (this.heroActor) {
      this.scene.remove(this.heroActor.root);
      this.heroActor = null;
    }
    for (const e of this.enemies) {
      this.scene.remove(e.actor.root);
      if (e.auraMesh) this.scene.remove(e.auraMesh);
    }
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
  }

  private showBanner(title: string, sub: string): void {
    this.bannerEl.innerHTML = `<strong>${title}</strong><span>${sub}</span>`;
    this.bannerEl.hidden = false;
    this.bannerTimer = 2.6;
  }

  private togglePause(): void {
    if (this.mode === 'play') {
      this.mode = 'pause';
      this.modalEl.hidden = false;
      this.modalEl.innerHTML = `
        <div class="modal-box">
          <h2>일시 정지</h2>
          <div class="modal-actions">
            <button type="button" class="play-cta" id="arpg-resume">계속하기</button>
            <button type="button" class="ghost-btn" id="arpg-to-title">타이틀로</button>
          </div>
        </div>`;
      this.modalEl.querySelector('#arpg-resume')!.addEventListener('click', () => this.togglePause());
      this.modalEl.querySelector('#arpg-to-title')!.addEventListener('click', () => this.showTitle());
    } else if (this.mode === 'pause') {
      this.mode = 'play';
      this.modalEl.hidden = true;
    }
  }

  // --- COMBAT ACTIONS ---

  private getRank(id: string): number {
    return this.skillRanks.get(id) ?? 0;
  }

  /** Rotates screen-space WASD/joystick vector 45° into Diablo isometric world XZ! */
  private getWorldMoveInput(): { x: number; z: number } {
    const raw = this.input.getMoveVector();
    const s = Math.SQRT1_2;
    return {
      x: (raw.x + raw.z) * s,
      z: (-raw.x + raw.z) * s,
    };
  }

  private tryDash(): void {
    if (this.mode !== 'play' || this.dashCooldown > 0 || !this.heroActor) return;
    const def = HERO_CLASSES[this.selectedClass];
    this.dashCooldown = def.dashCooldown;
    this.dashTimer = 0.24;
    this.hurtGrace = Math.max(this.hurtGrace, 0.34);

    const move = this.getWorldMoveInput();
    if (Math.hypot(move.x, move.z) > 0.1) {
      const len = Math.hypot(move.x, move.z);
      this.dashDirX = move.x / len;
      this.dashDirZ = move.z / len;
      this.heroFacing = Math.atan2(this.dashDirX, this.dashDirZ);
    } else {
      this.dashDirX = Math.sin(this.heroFacing);
      this.dashDirZ = Math.cos(this.heroFacing);
    }

    this.audio.playDash();
    this.heroActor.play('dodge', { loop: false, fade: 0.05, speed: 1.5, force: true });
    this.vfx.spawnSprite({
      tile: VFX_TILE.DUST,
      x: this.heroX,
      y: 0.5,
      z: this.heroZ,
      color: 0xc2d8ee,
      startScale: 1.1,
      endScale: 2.3,
      life: 0.34,
      additive: false,
    });

    // Class-specific Dash Proc!
    if (this.selectedClass === 'mage') {
      // Phantom Blink leaves a Frost Nova at departure!
      this.vfx.emitNova(this.heroX, this.heroZ, 3.2, 0x70dcff, 0xffffff);
      this.audio.playMagicCast('frost');
      for (const e of this.enemies) {
        if (e.dead) continue;
        if (Math.hypot(e.x - this.heroX, e.z - this.heroZ) <= 3.4 + e.archetype.radius) {
          e.slowTimer = 2.4;
          this.damageEnemy(e, this.heroWeapon.damage * 0.9, false, 0x70dcff, 4.5);
        }
      }
    } else if (this.selectedClass === 'archer') {
      // Tumble Volley fires 3 guaranteed-crit arrows at nearest threat!
      const target = this.findNearestEnemy(11);
      const aim = target
        ? Math.atan2(target.x - this.heroX, target.z - this.heroZ)
        : this.heroFacing + Math.PI;
      for (const spread of [-0.24, 0, 0.24]) {
        this.spawnPlayerProjectile(aim + spread, this.heroWeapon.damage * 0.95, true, 14.5, 2, 0x98ff55);
      }
      this.audio.playBowShot();
    }
  }

  private tryUltimate(): void {
    if (this.mode !== 'play' || this.ultCooldown > 0 || !this.heroActor) return;
    const def = HERO_CLASSES[this.selectedClass];
    this.ultCooldown = def.ultCooldown;
    this.ultActiveTimer = this.selectedClass === 'warrior' ? 2.6 : this.selectedClass === 'archer' ? 2.2 : 1.8;
    this.ultTickTimer = 0;
    this.audio.playUlt();
    this.addTrauma(0.38);

    if (this.selectedClass === 'warrior') {
      this.heroActor.play('melee_spin', { loop: true, fade: 0.08, speed: 1.8, force: true });
      this.spawnLabel('해골 휠윈드!!', this.heroX, 2.4, this.heroZ, '#ff8844', 1.25);
    } else if (this.selectedClass === 'mage') {
      this.heroActor.play('magic_cast', { loop: false, fade: 0.08, speed: 1.3, force: true });
      this.spawnLabel('영혼 유성우!!', this.heroX, 2.4, this.heroZ, '#d68cff', 1.25);
    } else {
      this.heroActor.play('bow_shoot', { loop: true, fade: 0.08, speed: 1.8, force: true });
      this.spawnLabel('화살 폭풍!!', this.heroX, 2.4, this.heroZ, '#96ff5e', 1.25);
    }
  }

  private performAutoAttack(target: ActiveEnemy): void {
    if (!this.heroActor) return;
    const def = HERO_CLASSES[this.selectedClass];
    const angle = Math.atan2(target.x - this.heroX, target.z - this.heroZ);
    this.heroFacing = angle;

    const critChance = this.heroWeapon.critChance + this.getRank('brutal_crit') * 0.10;
    const isCrit = Math.random() < critChance;
    const critMult = isCrit ? 1.85 + this.getRank('brutal_crit') * 0.35 : 1.0;
    const baseDmg = Math.round(this.heroWeapon.damage * critMult);
    const elemColor = this.elementColor(this.heroWeapon.element, def.eyeColor);

    this.comboStep = (this.comboStep + 1) % 3;

    if (this.selectedClass === 'warrior') {
      const cleaveRank = this.getRank('warrior_cleave');
      const range = (def.attackRange + this.heroWeapon.rangeBonus) * (1 + cleaveRank * 0.24);
      const isFinisher = this.comboStep === 0;
      const isFullSpin = isFinisher && cleaveRank > 0;

      this.heroActor.play(isFullSpin ? 'melee_spin' : isFinisher ? 'melee_chop' : 'melee_slash', {
        loop: false,
        fade: 0.06,
        speed: 1.55,
        force: true,
      });
      this.audio.playSwordSlash(isFinisher);
      this.vfx.emitSlashArc(this.heroX, this.heroZ, angle, range, isFinisher ? 0xffa642 : elemColor);
      if (isFullSpin) {
        this.vfx.spawnSprite({
          tile: VFX_TILE.TWIRL,
          x: this.heroX,
          y: 0.9,
          z: this.heroZ,
          color: 0xff8c38,
          startScale: range * 1.4,
          endScale: range * 2.1,
          life: 0.28,
          spin: 8,
          flat: true,
        });
      }

      // Hit all enemies in cleave arc + smash barrels/crates/pots in front!
      let hitCount = 0;
      for (const e of this.enemies) {
        if (e.dead) continue;
        const dx = e.x - this.heroX;
        const dz = e.z - this.heroZ;
        const dist = Math.hypot(dx, dz);
        if (dist > range + e.archetype.radius) continue;
        if (!isFullSpin) {
          const toE = Math.atan2(dx, dz);
          const diff = Math.abs(Math.atan2(Math.sin(toE - angle), Math.cos(toE - angle)));
          if (diff > 1.25 && dist > 1.2) continue;
        }
        hitCount++;
        const dmg = Math.round(baseDmg * (isFinisher ? 1.32 : 1.0));
        this.damageEnemy(e, dmg, isCrit || isFinisher, elemColor, isFinisher ? 6.5 : 4.2);
      }
      this.hitDestructiblesInRadius(
        this.heroX + Math.sin(angle) * (range * 0.55),
        this.heroZ + Math.cos(angle) * (range * 0.55),
        range * 0.72,
        baseDmg,
      );

      // Unique Warrior Procs
      if (isFinisher && this.heroWeapon.uniqueEffect === 'fire_nova') {
        this.vfx.emitNova(this.heroX, this.heroZ, 3.6, 0xff5a18, 0xffe46b);
        this.audio.playMagicCast('fire');
        for (const e of this.enemies) {
          if (!e.dead && Math.hypot(e.x - this.heroX, e.z - this.heroZ) <= 3.8 + e.archetype.radius) {
            this.damageEnemy(e, Math.round(baseDmg * 0.85), false, 0xff6b24, 5);
          }
        }
      }
      if (hitCount > 0) {
        this.addRecoil(-Math.sin(angle) * 0.24, -Math.cos(angle) * 0.24);
        if (isCrit || isFinisher) {
          this.hitstopTimer = Math.max(this.hitstopTimer, 0.028);
          this.addTrauma(0.16);
        }
      }
    } else if (this.selectedClass === 'mage') {
      this.heroActor.play('magic_shoot', { loop: false, fade: 0.06, speed: 1.5, force: true });
      this.audio.playMagicCast(this.heroWeapon.element === 'fire' ? 'fire' : this.heroWeapon.element === 'frost' ? 'frost' : 'arcane');
      const count = 1 + this.getRank('mage_split') + (this.heroWeapon.uniqueEffect === 'triple_orb' ? 2 : 0);
      for (let i = 0; i < count; i++) {
        const spread = (i - (count - 1) * 0.5) * 0.22;
        this.spawnPlayerProjectile(
          angle + spread,
          baseDmg,
          isCrit,
          12.2,
          0,
          elemColor,
          1.35 + this.getRank('mage_split') * 0.28,
        );
      }
    } else {
      // Archer
      this.heroActor.play('bow_shoot', { loop: false, fade: 0.05, speed: 1.65, force: true });
      this.audio.playBowShot();
      const extraVolley = this.getRank('archer_volley') + (this.heroWeapon.uniqueEffect === 'storm_arrows' ? 2 : 0);
      const count = 1 + extraVolley;
      const pierce = 1 + this.getRank('archer_volley');
      for (let i = 0; i < count; i++) {
        const spread = (i - (count - 1) * 0.5) * 0.16;
        this.spawnPlayerProjectile(angle + spread, baseDmg, isCrit, 16.0, pierce, elemColor);
      }
    }
  }

  private spawnPlayerProjectile(
    angle: number,
    damage: number,
    crit: boolean,
    speed: number,
    pierceLeft: number,
    color: number,
    aoeRadius?: number,
  ): void {
    const isArrow = this.selectedClass === 'archer';
    const mat = new THREE.MeshBasicMaterial({ color, toneMapped: false });
    const mesh = new THREE.Mesh(isArrow ? this.arrowGeo : this.orbGeo, mat);
    const sx = this.heroX + Math.sin(angle) * 0.8;
    const sz = this.heroZ + Math.cos(angle) * 0.8;
    mesh.position.set(sx, 1.12, sz);
    mesh.rotation.y = angle;
    if (crit) mesh.scale.setScalar(1.25);
    this.scene.add(mesh);

    this.projectiles.push({
      mesh,
      x: sx,
      y: 1.12,
      z: sz,
      vx: Math.sin(angle) * speed,
      vz: Math.cos(angle) * speed,
      damage,
      crit,
      fromPlayer: true,
      pierceLeft,
      hitSet: new Set<number>(),
      life: 1.15,
      color,
      element: this.heroWeapon.element,
      radius: isArrow ? 0.34 : 0.42,
      aoeRadius,
    });
  }

  private spawnEnemyProjectile(
    fromX: number,
    fromZ: number,
    angle: number,
    damage: number,
    speed: number,
    color: number,
  ): void {
    const mat = new THREE.MeshBasicMaterial({ color, toneMapped: false });
    const mesh = new THREE.Mesh(this.enemyShotGeo, mat);
    mesh.position.set(fromX, 1.1, fromZ);
    this.scene.add(mesh);
    this.projectiles.push({
      mesh,
      x: fromX,
      y: 1.1,
      z: fromZ,
      vx: Math.sin(angle) * speed,
      vz: Math.cos(angle) * speed,
      damage,
      crit: false,
      fromPlayer: false,
      pierceLeft: 0,
      hitSet: new Set<number>(),
      life: 1.9,
      color,
      radius: 0.32,
    });
  }

  private elementColor(elem: WeaponItem['element'] | undefined, fallback: number): number {
    if (elem === 'fire') return 0xff7024;
    if (elem === 'frost') return 0x6ce2ff;
    if (elem === 'lightning') return 0xffe44d;
    if (elem === 'poison') return 0x86f538;
    if (elem === 'arcane') return 0xc97bff;
    return fallback;
  }

  private damageEnemy(
    e: ActiveEnemy,
    damage: number,
    crit: boolean,
    color: number,
    knockback: number,
    allowChain = true,
  ): void {
    if (e.dead) return;
    const shieldMult = e.affix === 'shielded' ? 0.72 : 1.0;
    const finalDmg = Math.max(1, Math.round(damage * shieldMult));
    e.hp -= finalDmg;
    e.actor.triggerHitFlash(0.085);

    const armored = e.archetype.model === 'Knight' || e.archetype.isBoss;
    this.audio.playHit(crit, armored);
    this.vfx.emitHitImpact(e.x, 1.1 * e.archetype.scale, e.z, color, crit);
    this.spawnLabel(
      crit ? `${finalDmg}!` : `${finalDmg}`,
      e.x + (Math.random() - 0.5) * 0.4,
      1.6 * e.archetype.scale,
      e.z,
      crit ? '#ffe14d' : '#ffffff',
      crit ? 1.22 : 0.92,
    );

    // Directional knockback (reduced on giant bosses!)
    const dx = e.x - this.heroX;
    const dz = e.z - this.heroZ;
    const len = Math.max(0.01, Math.hypot(dx, dz));
    const kbMult = e.archetype.isBoss ? 0.18 : e.isElite ? 0.45 : 1.0;
    e.vx += (dx / len) * knockback * kbMult;
    e.vz += (dz / len) * knockback * kbMult;

    if (this.heroWeapon.element === 'frost') {
      e.slowTimer = Math.max(e.slowTimer, 1.8);
    }

    // Chain Lightning proc (from skill or lightning weapon)
    const chainRank = this.getRank('chain_volt') + (this.heroWeapon.element === 'lightning' ? 1 : 0);
    if (allowChain && chainRank > 0 && (crit || Math.random() < 0.38)) {
      this.triggerChainLightning(e, Math.round(finalDmg * 0.55), 1 + chainRank);
    }

    if (e.hp <= 0) {
      this.killEnemy(e);
    }
  }

  private triggerChainLightning(origin: ActiveEnemy, dmg: number, bounces: number): void {
    const visited = new Set<number>([origin.id]);
    let cur = origin;
    this.audio.playMagicCast('lightning');
    for (let b = 0; b < bounces; b++) {
      let best: ActiveEnemy | null = null;
      let bestD = 5.4;
      for (const cand of this.enemies) {
        if (cand.dead || visited.has(cand.id)) continue;
        const d = Math.hypot(cand.x - cur.x, cand.z - cur.z);
        if (d < bestD) {
          bestD = d;
          best = cand;
        }
      }
      if (!best) break;
      visited.add(best.id);
      this.vfx.emitLightningRibbon(cur.x, cur.z, best.x, best.z, 0x70ecff);
      this.damageEnemy(best, dmg, false, 0x70ecff, 1.8, false);
      cur = best;
    }
  }

  private killEnemy(e: ActiveEnemy): void {
    e.dead = true;
    e.deathTimer = 0.72;
    e.actor.play('death', { loop: false, fade: 0.06, speed: 1.25, force: true });
    if (e.auraMesh) {
      this.scene.remove(e.auraMesh);
      e.auraMesh = undefined;
    }

    this.heroKills++;
    this.zoneKills++;
    this.heroGold += e.archetype.goldValue * (e.isElite ? 2 : 1);
    this.heroSouls += e.archetype.soulValue * (e.isElite ? 2 : 1);

    // Tumbling gold coins & gear sparks!
    this.vfx.emitDebrisBurst(e.x, e.z, e.archetype.isBoss ? 18 : 6, 0xffd84a, 'gold');
    this.audio.playCoinClink();

    // Bone Leech survival heal
    const leech = this.getRank('bone_leech');
    if (leech > 0) {
      this.heroHp = Math.min(this.heroMaxHp, this.heroHp + 3 + leech * 2);
    }

    // Corpse Explosion proc!
    const corpseRank = this.getRank('corpse_blast');
    if (corpseRank > 0) {
      const r = 2.6 + corpseRank * 0.45;
      this.vfx.emitNova(e.x, e.z, r, 0xff5a22, 0xffe48a);
      this.audio.playMagicCast('fire');
      for (const other of this.enemies) {
        if (!other.dead && Math.hypot(other.x - e.x, other.z - e.z) <= r + other.archetype.radius) {
          this.damageEnemy(other, Math.round(this.heroWeapon.damage * (0.75 + corpseRank * 0.22)), false, 0xff6e2b, 5, false);
        }
      }
    }

    // Frost Nova on kill!
    const frostRank = this.getRank('frost_nova');
    if (frostRank > 0) {
      const r = 2.8 + frostRank * 0.4;
      this.vfx.emitNova(e.x, e.z, r, 0x62dcff, 0xffffff);
      for (const other of this.enemies) {
        if (!other.dead && Math.hypot(other.x - e.x, other.z - e.z) <= r + other.archetype.radius) {
          other.slowTimer = 2.6;
          this.damageEnemy(other, Math.round(this.heroWeapon.damage * 0.45 * frostRank), false, 0x62dcff, 2.5, false);
        }
      }
    }

    // Diablo 2 Loot Drop Roll!
    if (e.archetype.isBoss) {
      this.hitstopTimer = 0.085;
      this.addTrauma(0.65);
      this.bossSlain = true;
      this.activeBoss = null;
      this.bossBarEl.hidden = true;
      this.world.activatePortal();
      this.spawnLootDrop(e.x, e.z, 'unique');
      this.showBanner('영웅 격파!', '성소 북쪽의 푸른 차원문으로 진격하세요');
    } else if (e.isElite) {
      this.hitstopTimer = 0.04;
      this.addTrauma(0.28);
      this.spawnLootDrop(e.x, e.z, Math.random() < 0.45 ? 'unique' : 'rare');
    } else if (Math.random() < 0.14) {
      this.spawnLootDrop(e.x, e.z, Math.random() < 0.28 ? 'rare' : 'magic');
    }

    // Check Soul Milestone Upgrade (zero "Lv." wording!)
    if (this.heroSouls >= this.nextUpgradeSouls && this.mode === 'play') {
      this.heroSouls -= this.nextUpgradeSouls;
      this.nextUpgradeSouls = Math.round(this.nextUpgradeSouls * 1.38 + 25);
      this.openUpgradeModal();
    }
  }

  private hitDestructiblesInRadius(cx: number, cz: number, radius: number, dmg: number): void {
    for (const d of this.world.destructibles) {
      if (!d.alive) continue;
      if (Math.hypot(d.x - cx, d.z - cz) > radius + d.radius) continue;
      d.hp -= dmg;
      d.hitFlash = 0.12;
      if (d.hp <= 0) {
        d.alive = false;
        d.mesh.visible = false;
        this.audio.playDestructibleBreak(d.material);
        const debrisColor =
          d.material === 'wood' ? 0x8f5b34 : d.material === 'pottery' ? 0xc2784a : 0xffd84a;
        this.vfx.emitDebrisBurst(d.x, d.z, d.material === 'gold' ? 14 : 9, debrisColor, d.material === 'gold' ? 'gold' : d.material);
        this.vfx.spawnSprite({
          tile: VFX_TILE.DUST,
          x: d.x,
          y: 0.5,
          z: d.z,
          color: 0xd8cdb8,
          startScale: 0.8,
          endScale: 2.1,
          life: 0.34,
          additive: false,
        });
        const goldBonus = d.kind === 'chest' ? 35 : 8;
        this.heroGold += goldBonus;
        this.spawnLabel(`+${goldBonus}G`, d.x, 1.2, d.z, '#ffd84a', 0.92);
        if (d.kind === 'chest') {
          this.spawnLootDrop(d.x, d.z, Math.random() < 0.35 ? 'unique' : 'rare');
        } else if (Math.random() < 0.25) {
          // Small healing drop from smashed barrels/pots!
          this.heroHp = Math.min(this.heroMaxHp, this.heroHp + 16);
          this.spawnLabel('+16 HP', d.x, 1.5, d.z, '#6bff8a', 0.9);
        }
      }
    }
  }

  private spawnLootDrop(x: number, z: number, minRarity: ItemRarity): void {
    const classPool = WEAPON_LOOT_POOL.filter((w) => w.heroClass === this.selectedClass);
    const rarityOrder: ItemRarity[] = ['common', 'magic', 'rare', 'unique'];
    const minIdx = rarityOrder.indexOf(minRarity);
    const eligible = classPool.filter((w) => rarityOrder.indexOf(w.rarity) >= minIdx);
    const base = (eligible.length ? eligible : classPool)[Math.floor(Math.random() * (eligible.length || classPool.length))];
    if (!base) return;

    // Slight Diablo-2 random roll on damage (+/- 10%) + zone scaling
    const zoneMult = 1 + this.zoneIndex * 0.22;
    const item: WeaponItem = {
      ...base,
      id: `${base.id}_${this.nextEntityId++}`,
      damage: Math.round(base.damage * zoneMult * (0.94 + Math.random() * 0.14)),
    };

    const col = RARITY_COLORS[item.rarity];
    const lx = x + (Math.random() - 0.5) * 1.1;
    const lz = z + (Math.random() - 0.5) * 1.1;
    const beam = this.vfx.createLootBeam(lx, lz, col.num, item.rarity === 'unique' || item.rarity === 'rare');
    const weaponMesh = this.assets.cloneWeaponMesh(item.rightAsset);
    if (weaponMesh) {
      weaponMesh.position.set(lx, 0.72, lz);
      weaponMesh.scale.multiplyScalar(0.95);
      this.scene.add(weaponMesh);
    }

    this.loots.push({ id: this.nextEntityId++, item, x: lx, z: lz, beam, weaponMesh });
    this.audio.playLootDrop(item.rarity);
    this.spawnLabel(item.name, lx, 1.8, lz, col.hex, 1.02);
  }

  private equipLoot(loot: DroppedLoot): void {
    this.heroWeapon = loot.item;
    if (this.heroActor) {
      this.heroActor.setWeapons(loot.item.rightAsset, loot.item.leftAsset);
    }
    this.audio.playLootDrop(loot.item.rarity);
    this.vfx.emitNova(this.heroX, this.heroZ, 2.2, RARITY_COLORS[loot.item.rarity].num, 0xffffff);
    this.spawnLabel(`장착! ${loot.item.name}`, this.heroX, 2.3, this.heroZ, RARITY_COLORS[loot.item.rarity].hex, 1.15);

    // Remove picked loot
    loot.beam.dispose();
    if (loot.weaponMesh) this.scene.remove(loot.weaponMesh);
    this.loots = this.loots.filter((l) => l.id !== loot.id);
    this.nearbyLoot = null;
    this.lootPillEl.hidden = true;
    this.updateWeaponPill();
  }

  private updateWeaponPill(): void {
    const col = RARITY_COLORS[this.heroWeapon.rarity];
    this.weaponPillEl.style.setProperty('--rar-col', col.hex);
    this.weaponPillEl.innerHTML = `<span class="wp-dot"></span><strong>${this.heroWeapon.name}</strong><em>공격 ${this.heroWeapon.damage}</em>`;
  }

  // --- ENEMY & BOSS SPAWNING ---

  private spawnPack(cx: number, cz: number, count: number, includeElite: boolean): void {
    const zDef = ZONES[ZONE_ORDER[this.zoneIndex]];
    for (let i = 0; i < count; i++) {
      if (this.enemies.length >= 28) break; // Strict mobile 60fps SkinnedMesh cap!
      const archId = zDef.enemyPool[Math.floor(Math.random() * zDef.enemyPool.length)];
      const arch = ENEMY_ARCHETYPES[archId];
      if (!arch) continue;
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.5;
      const dist = 1.6 + Math.random() * 2.2;
      const pos = resolveWorldCollision(cx + Math.cos(ang) * dist, cz + Math.sin(ang) * dist, arch.radius, this.world.layout);
      this.spawnEnemyUnit(arch, pos.x, pos.z, includeElite && i === 0);
    }
  }

  private spawnEnemyUnit(arch: EnemyArchetype, x: number, z: number, isElite: boolean): ActiveEnemy {
    const zoneScaleHp = 1 + this.zoneIndex * 0.25;
    const scale = arch.scale * (isElite ? 1.28 : 1.0);
    const actor = this.assets.spawnActor({
      model: arch.model,
      paletteId: arch.paletteId,
      scale,
      hideParts: arch.hideParts,
      rightWeapon: arch.rightWeapon,
      leftWeapon: arch.leftWeapon,
      castShadow: Boolean(arch.isBoss || isElite),
    });
    actor.root.position.set(x, 0, z);
    actor.play('run', { loop: true, fade: 0 });
    this.scene.add(actor.root);

    let auraMesh: THREE.Mesh | undefined;
    let affix: EliteAffix | undefined;
    if (isElite || arch.isBoss) {
      const affixes: EliteAffix[] = ['flame', 'aura', 'swift', 'shielded'];
      affix = isElite ? affixes[Math.floor(Math.random() * affixes.length)] : undefined;
      const ringCol = arch.isBoss ? 0xff4238 : affix === 'flame' ? 0xff7b24 : affix === 'shielded' ? 0x62b8ff : 0xffd84a;
      auraMesh = new THREE.Mesh(
        new THREE.RingGeometry(arch.radius * (isElite ? 1.2 : 1.05), arch.radius * (isElite ? 1.55 : 1.38), 28),
        new THREE.MeshBasicMaterial({
          color: ringCol,
          transparent: true,
          opacity: 0.72,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      auraMesh.rotation.x = -Math.PI / 2;
      auraMesh.position.set(x, 0.05, z);
      this.scene.add(auraMesh);
    }

    const maxHp = Math.round(arch.maxHp * zoneScaleHp * (isElite ? 2.2 : 1.0));
    const unit: ActiveEnemy = {
      id: this.nextEntityId++,
      archetype: arch,
      actor,
      x,
      z,
      vx: 0,
      vz: 0,
      facing: 0,
      hp: maxHp,
      maxHp,
      attackTimer: 0.6 + Math.random() * 0.7,
      windupTimer: 0,
      windupX: x,
      windupZ: z,
      slowTimer: 0,
      isElite,
      affix,
      auraMesh,
      dead: false,
      deathTimer: 0,
    };
    this.enemies.push(unit);
    return unit;
  }

  private spawnZoneBoss(): void {
    if (this.bossSpawned) return;
    this.bossSpawned = true;
    const zDef = ZONES[ZONE_ORDER[this.zoneIndex]];
    const bossArch = ENEMY_ARCHETYPES[zDef.bossId];
    if (!bossArch) return;

    const bp = this.world.layout.bossPoint;
    const boss = this.spawnEnemyUnit(bossArch, bp.x, bp.z, false);
    this.activeBoss = boss;
    boss.actor.play('taunt', { loop: false, fade: 0.08 });
    this.audio.playBossRoar();
    this.addTrauma(0.55);
    this.bossBarEl.hidden = false;
    this.bossNameEl.textContent = `${bossArch.name}`;
    this.showBanner(bossArch.name, bossArch.bossTitle ?? '인간 원정대 수호 영웅');
  }

  // --- UPGRADE MODAL ---

  private openUpgradeModal(): void {
    this.mode = 'upgrade';
    const eligible = SKILL_UPGRADES.filter(
      (u) => (!u.heroClass || u.heroClass === this.selectedClass) && this.getRank(u.id) < u.maxRank,
    );
    const shuffled = [...eligible].sort(() => Math.random() - 0.5).slice(0, 3);
    if (shuffled.length === 0) {
      this.mode = 'play';
      return;
    }

    this.modalEl.hidden = false;
    this.modalEl.innerHTML = `
      <div class="modal-box upg-box">
        <span class="modal-kicker">SOUL AWAKENING</span>
        <h2>영혼 각성 선택</h2>
        <div class="upg-grid">
          ${shuffled
            .map((u, idx) => {
              const r = this.getRank(u.id);
              const stars = '★'.repeat(r + 1) + '☆'.repeat(Math.max(0, u.maxRank - r - 1));
              return `
                <button type="button" class="upg-card" data-upg="${u.id}" style="--upg-accent:${u.accent}">
                  <div class="upg-head"><span class="upg-tag">${u.tag}</span><span class="upg-key">${idx + 1}</span></div>
                  <strong>${u.name}</strong>
                  <p>${u.desc}</p>
                  <div class="upg-stars">${stars}</div>
                </button>`;
            })
            .join('')}
        </div>
      </div>`;

    this.modalEl.querySelectorAll<HTMLButtonElement>('.upg-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.upg!;
        this.applyUpgrade(id);
      });
    });
  }

  private applyUpgrade(id: string): void {
    this.skillRanks.set(id, this.getRank(id) + 1);
    if (id === 'bone_leech') {
      this.heroMaxHp += 30;
      this.heroHp = Math.min(this.heroMaxHp, this.heroHp + 35);
    }
    this.audio.playLootDrop('rare');
    this.vfx.emitNova(this.heroX, this.heroZ, 2.8, 0xffe46b, 0xffffff);
    this.modalEl.hidden = true;
    this.mode = 'play';
  }

  private triggerEndModal(victory: boolean): void {
    this.mode = victory ? 'victory' : 'dead';
    this.modalEl.hidden = false;
    this.modalEl.innerHTML = `
      <div class="modal-box end-box">
        <span class="modal-kicker">${victory ? 'CITADEL CONQUERED' : 'SHATTERED BONES'}</span>
        <h2>${victory ? '왕국 성채 점령 완료!' : '뼈가 부서졌습니다'}</h2>
        <p class="end-stats">처치 <b>${this.heroKills}</b> · 약탈 금화 <b>${this.heroGold}G</b> · 무기 <b>${this.heroWeapon.name}</b></p>
        <div class="modal-actions">
          <button type="button" class="play-cta" id="arpg-retry">다시 출격</button>
          <button type="button" class="ghost-btn" id="arpg-title-back">직업 변경</button>
        </div>
      </div>`;
    this.modalEl.querySelector('#arpg-retry')!.addEventListener('click', () => void this.startNewRun());
    this.modalEl.querySelector('#arpg-title-back')!.addEventListener('click', () => this.showTitle());
  }

  // --- MAIN FIXED SIMULATION STEP ---

  private fixedUpdate(dt: number): void {
    this.elapsed += dt;
    this.frameCounter++;

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.bannerEl.hidden = true;
    }

    if (this.mode === 'title') {
      if (this.titlePreviewActor) {
        this.titlePreviewActor.root.rotation.y = Math.sin(this.elapsed * 0.75) * 0.55;
        this.titlePreviewActor.update(dt);
      }
      this.world.update(this.elapsed, dt, this.camX, this.camZ);
      this.vfx.update(dt, this.camera);
      return;
    }

    this.input.modalOpen = this.mode !== 'play';
    if (this.mode !== 'play' || !this.heroActor) return;

    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= dt;
      return;
    }

    // Cooldowns
    this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    this.ultCooldown = Math.max(0, this.ultCooldown - dt);
    this.hurtGrace = Math.max(0, this.hurtGrace - dt);
    this.frenzyTimer = Math.max(0, this.frenzyTimer - dt);

    // 1. Hero Movement (WASD / Virtual Mobile Joystick / Dash!)
    const def = HERO_CLASSES[this.selectedClass];
    const swiftMult = 1 + this.getRank('swift_strike') * 0.06 + (this.frenzyTimer > 0 ? 0.28 : 0);
    let moving = false;

    if (this.dashTimer > 0) {
      this.dashTimer -= dt;
      const dashSpd = def.moveSpeed * 2.85;
      const next = resolveWorldCollision(
        this.heroX + this.dashDirX * dashSpd * dt,
        this.heroZ + this.dashDirZ * dashSpd * dt,
        0.55,
        this.world.layout,
      );
      this.heroX = next.x;
      this.heroZ = next.z;
      moving = true;
      if (this.selectedClass === 'warrior') {
        // Warrior shield-charge knocks & damages humans along dash path!
        for (const e of this.enemies) {
          if (!e.dead && Math.hypot(e.x - this.heroX, e.z - this.heroZ) < 1.55 + e.archetype.radius) {
            this.damageEnemy(e, Math.round(this.heroWeapon.damage * 0.45), false, 0xffaa44, 7.0, false);
          }
        }
        this.hitDestructiblesInRadius(this.heroX, this.heroZ, 1.35, 30);
      }
    } else {
      const mv = this.getWorldMoveInput();
      const mag = Math.hypot(mv.x, mv.z);
      if (mag > 0.04) {
        const nx = mv.x / Math.max(1, mag);
        const nz = mv.z / Math.max(1, mag);
        const spd = def.moveSpeed * swiftMult * Math.min(1, mag);
        const next = resolveWorldCollision(
          this.heroX + nx * spd * dt,
          this.heroZ + nz * spd * dt,
          0.55,
          this.world.layout,
        );
        this.heroX = next.x;
        this.heroZ = next.z;
        this.heroFacing = Math.atan2(nx, nz);
        moving = true;
      }
    }

    this.heroActor.root.position.set(this.heroX, 0, this.heroZ);
    const curY = this.heroActor.root.rotation.y;
    const deltaA = Math.atan2(Math.sin(this.heroFacing - curY), Math.cos(this.heroFacing - curY));
    this.heroActor.root.rotation.y = curY + deltaA * (1 - Math.exp(-dt * 16));

    // Locomotion animation when not locked in dash/ult/attack swing
    if (this.dashTimer <= 0 && this.ultActiveTimer <= 0 && this.attackCooldown < 0.25) {
      this.heroActor.play(moving ? 'run' : 'idle', { loop: true, fade: 0.12, speed: moving ? 1.15 : 1.0 });
    }
    this.heroActor.update(dt);

    // 2. Active Ultimate Processing
    if (this.ultActiveTimer > 0) {
      this.ultActiveTimer -= dt;
      this.ultTickTimer -= dt;
      if (this.ultTickTimer <= 0) {
        if (this.selectedClass === 'warrior') {
          this.ultTickTimer = 0.22;
          const r = 3.9 + this.getRank('warrior_cleave') * 0.45;
          this.vfx.spawnSprite({
            tile: VFX_TILE.TWIRL,
            x: this.heroX,
            y: 0.95,
            z: this.heroZ,
            color: 0xff7030,
            startScale: r * 1.4,
            endScale: r * 2.1,
            life: 0.26,
            spin: 9,
            flat: true,
          });
          this.audio.playSwordSlash(true);
          this.hitDestructiblesInRadius(this.heroX, this.heroZ, r, 40);
          for (const e of this.enemies) {
            if (!e.dead && Math.hypot(e.x - this.heroX, e.z - this.heroZ) <= r + e.archetype.radius) {
              this.damageEnemy(e, Math.round(this.heroWeapon.damage * 0.92), Math.random() < 0.35, 0xff8c38, 4.5);
            }
          }
        } else if (this.selectedClass === 'mage') {
          this.ultTickTimer = 0.24;
          const target = this.findNearestEnemy(12);
          const mx = (target ? target.x : this.heroX) + (Math.random() - 0.5) * 4.2;
          const mz = (target ? target.z : this.heroZ) + (Math.random() - 0.5) * 4.2;
          this.vfx.emitNova(mx, mz, 3.2, 0xc864ff, 0xffe48a);
          this.audio.playMagicCast('fire');
          this.addTrauma(0.18);
          this.hitDestructiblesInRadius(mx, mz, 3.0, 40);
          for (const e of this.enemies) {
            if (!e.dead && Math.hypot(e.x - mx, e.z - mz) <= 3.3 + e.archetype.radius) {
              this.damageEnemy(e, Math.round(this.heroWeapon.damage * 1.55), true, 0xd47eff, 5.5);
            }
          }
        } else {
          this.ultTickTimer = 0.14;
          const target = this.findNearestEnemy(12);
          const aim = target ? Math.atan2(target.x - this.heroX, target.z - this.heroZ) : this.heroFacing;
          for (const spread of [-0.28, 0, 0.28]) {
            this.spawnPlayerProjectile(aim + spread + (Math.random() - 0.5) * 0.12, Math.round(this.heroWeapon.damage * 0.95), true, 17.5, 2, 0x98ff48);
          }
          this.audio.playBowShot();
        }
      }
    }

    // 3. Auto-Attack Engine (Vampire-Survivors-like snappy targeting!)
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    if (this.attackCooldown <= 0 && this.dashTimer <= 0 && !(this.selectedClass === 'warrior' && this.ultActiveTimer > 0)) {
      const range = (def.attackRange + this.heroWeapon.rangeBonus) * (this.selectedClass === 'warrior' ? 1 + this.getRank('warrior_cleave') * 0.24 : 1);
      const target = this.findNearestEnemy(range + 0.8);
      if (target) {
        const rateMult = this.heroWeapon.attackRate * (1 + this.getRank('swift_strike') * 0.22) * (this.frenzyTimer > 0 ? 1.45 : 1.0);
        this.attackCooldown = Math.max(0.16, def.attackCooldown / rateMult);
        this.performAutoAttack(target);
      }
    }

    // 4. Encounters, Shrines, Boss Trigger & Exit Portal
    this.updateZoneProgression(dt);

    // 5. Update Enemies & Boss AI
    this.updateEnemies(dt);

    // 6. Update Projectiles
    this.updateProjectiles(dt);

    // 7. Update Loots & Contextual 1-Tap Compare Pill
    this.updateLoots(dt);

    // 8. World, VFX & Blob Shadows
    this.world.update(this.elapsed, dt, this.heroX, this.heroZ);
    this.vfx.update(dt, this.camera);
    this.syncBlobShadows();

    // 9. Camera Follow + Recoil + Trauma Shake
    const follow = 1 - Math.exp(-dt * 8.5);
    this.camX += (this.heroX - this.camX) * follow;
    this.camZ += (this.heroZ - this.camZ) * follow;
    this.camRecoilX *= Math.exp(-dt * 12);
    this.camRecoilZ *= Math.exp(-dt * 12);
    this.camTrauma = Math.max(0, this.camTrauma - dt * 1.9);

    // Subtle zoom-out during boss encounter for wide telegraph clarity on mobile!
    const targetZoom = this.activeBoss ? 1.15 : 1.0;
    if (Math.abs(this.camZoom - targetZoom) > 0.002) {
      this.camZoom += (targetZoom - this.camZoom) * (1 - Math.exp(-dt * 4));
      this.updateCameraProjection();
    }

    this.syncHud();
  }

  private updateZoneProgression(dt: number): void {
    const layout = this.world.layout;
    const zDef = ZONES[layout.zoneId];

    // Trigger handcrafted room encounters as player approaches each chunk
    for (let i = 0; i < layout.encounterAnchors.length; i++) {
      if (this.encounterTriggered.has(i)) continue;
      const anc = layout.encounterAnchors[i];
      if (Math.hypot(anc.x - this.heroX, anc.z - this.heroZ) < 13.5) {
        this.encounterTriggered.add(i);
        this.spawnPack(anc.x, anc.z, anc.count, Boolean(anc.isElite));
      }
    }

    // Ambient patrol spawns keep hack-and-slash flow lively before boss spawns
    this.ambientSpawnTimer -= dt;
    if (this.ambientSpawnTimer <= 0 && !this.bossSlain && this.enemies.filter((e) => !e.dead).length < 14) {
      this.ambientSpawnTimer = 5.2;
      const ang = Math.random() * Math.PI * 2;
      const sx = this.heroX + Math.cos(ang) * 11.5;
      const sz = this.heroZ + Math.sin(ang) * 11.5;
      this.spawnPack(sx, sz, 3, Math.random() < 0.22);
    }

    // Interactive Shrines
    for (const s of this.world.shrines) {
      if (s.used) continue;
      if (Math.hypot(s.x - this.heroX, s.z - this.heroZ) < 1.85) {
        s.used = true;
        this.audio.playLootDrop('unique');
        this.vfx.emitNova(s.x, s.z, 3.6, s.color, 0xffffff);
        if (s.kind === 'healing') {
          this.heroHp = this.heroMaxHp;
          this.spawnLabel('치유의 성소 · 체력 완전 회복!', s.x, 2.2, s.z, '#6dff9e', 1.15);
        } else if (s.kind === 'frenzy') {
          this.frenzyTimer = 9.0;
          this.spawnLabel('광란의 성소 · 공속·이속 폭주!', s.x, 2.2, s.z, '#ff9842', 1.15);
        } else {
          this.heroGold += 60;
          this.spawnLootDrop(s.x, s.z + 1.2, 'rare');
          this.spawnLabel('약탈의 성소 · 보물 출현!', s.x, 2.2, s.z, '#ffe14d', 1.15);
        }
      }
    }

    // Boss Trigger: either reach target kill count OR enter Boss Sanctum!
    if (!this.bossSpawned) {
      const distBoss = Math.hypot(layout.bossPoint.x - this.heroX, layout.bossPoint.z - this.heroZ);
      if (this.zoneKills >= zDef.targetKills || distBoss < 10.5) {
        this.spawnZoneBoss();
      }
    }

    // Exit Portal into next zone (or Victory on Zone 3!)
    if (this.world.isPortalActive()) {
      const distPortal = Math.hypot(layout.portalPoint.x - this.heroX, layout.portalPoint.z - this.heroZ);
      if (distPortal < 1.8) {
        if (this.zoneIndex + 1 < ZONE_ORDER.length) {
          this.zoneIndex++;
          this.heroHp = Math.min(this.heroMaxHp, this.heroHp + Math.round(this.heroMaxHp * 0.45));
          void this.enterZone(ZONE_ORDER[this.zoneIndex]);
        } else {
          this.triggerEndModal(true);
        }
      }
    }
  }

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

      e.slowTimer = Math.max(0, e.slowTimer - dt);
      const dx = this.heroX - e.x;
      const dz = this.heroZ - e.z;
      const dist = Math.max(0.01, Math.hypot(dx, dz));
      const nx = dx / dist;
      const nz = dz / dist;

      // Apply decaying knockback velocity
      e.vx *= Math.exp(-dt * 9);
      e.vz *= Math.exp(-dt * 9);

      // Boss Telegraphed Slam Windup
      if (e.windupTimer > 0) {
        e.windupTimer -= dt;
        if (e.windupTimer <= 0) {
          // Detonate boss slam!
          const slamR = 3.4;
          this.vfx.emitNova(e.windupX, e.windupZ, slamR, 0xff4238, 0xffe48a);
          this.audio.playBossRoar();
          this.addTrauma(0.35);
          if (Math.hypot(this.heroX - e.windupX, this.heroZ - e.windupZ) <= slamR + 0.45) {
            this.damagePlayer(e.archetype.damage * 1.3);
          }
          // Radial holy bolts on Citadel/Boss!
          const count = e.archetype.id === 'boss_aurelius' ? 10 : 6;
          for (let k = 0; k < count; k++) {
            const ang = (k / count) * Math.PI * 2 + this.elapsed;
            this.spawnEnemyProjectile(e.x, e.z, ang, Math.round(e.archetype.damage * 0.72), 7.8, 0xff9a38);
          }
        }
        e.actor.update(dt);
        continue;
      }

      // Movement & separation
      const slowMult = e.slowTimer > 0 ? 0.55 : 1.0;
      const swiftAffix = e.affix === 'swift' ? 1.32 : 1.0;
      const desiredRange = e.archetype.role === 'ranged' || e.archetype.role === 'caster'
        ? e.archetype.attackRange * 0.72
        : e.archetype.attackRange * 0.78;

      let moveX = e.vx;
      let moveZ = e.vz;
      let isMoving = false;
      if (dist > desiredRange && dist < 24) {
        const spd = e.archetype.speed * slowMult * swiftAffix;
        moveX += nx * spd;
        moveZ += nz * spd;
        isMoving = true;
      }

      // Soft peer separation so human packs fan out nicely
      for (let j = 0; j < this.enemies.length; j++) {
        if (i === j || this.enemies[j].dead) continue;
        const o = this.enemies[j];
        const sdx = e.x - o.x;
        const sdz = e.z - o.z;
        const sd = Math.hypot(sdx, sdz);
        const minSep = e.archetype.radius + o.archetype.radius;
        if (sd > 0.001 && sd < minSep) {
          const push = (minSep - sd) * 4.5;
          moveX += (sdx / sd) * push;
          moveZ += (sdz / sd) * push;
        }
      }

      const resolved = resolveWorldCollision(e.x + moveX * dt, e.z + moveZ * dt, e.archetype.radius, this.world.layout);
      e.x = resolved.x;
      e.z = resolved.z;
      e.facing = Math.atan2(nx, nz);
      e.actor.root.position.set(e.x, 0, e.z);
      e.actor.root.rotation.y = e.facing;
      if (e.auraMesh) {
        e.auraMesh.position.set(e.x, 0.05, e.z);
        e.auraMesh.rotation.z += dt * 1.4;
      }

      // Attack AI
      e.attackTimer -= dt;
      if (e.attackTimer <= 0 && dist <= e.archetype.attackRange + 0.6) {
        e.attackTimer = e.archetype.attackCooldown;
        if (e.archetype.isBoss) {
          // Boss cycles telegraphed slam & direct strike
          e.windupTimer = 0.92;
          e.windupX = this.heroX;
          e.windupZ = this.heroZ;
          this.vfx.spawnTelegraph(e.windupX, e.windupZ, 3.4, 0.92);
          e.actor.play('melee_chop', { loop: false, fade: 0.08, speed: 0.85, force: true });
        } else if (e.archetype.role === 'ranged' || e.archetype.role === 'caster') {
          e.actor.play(e.archetype.role === 'caster' ? 'magic_shoot' : 'bow_shoot', { loop: false, fade: 0.08, force: true });
          const col = e.archetype.role === 'caster' ? 0xff7030 : 0xffdf7a;
          this.spawnEnemyProjectile(e.x, e.z, e.facing, e.archetype.damage, 8.2, col);
        } else {
          e.actor.play('melee_slash', { loop: false, fade: 0.08, force: true });
          if (dist <= e.archetype.attackRange + 0.5) {
            this.damagePlayer(e.archetype.damage);
          }
        }
      } else if (e.attackTimer < e.archetype.attackCooldown - 0.35) {
        e.actor.play(isMoving ? 'run' : 'idle', { loop: true, fade: 0.14 });
      }

      // Stagger animation mixer updates on distant mobs to keep mobile 60fps rock-solid!
      const farSkip = dist > 11 && ((this.frameCounter + e.id) & 1) === 1;
      e.actor.update(dt * (farSkip ? 0 : dist > 11 ? 2 : 1), farSkip);
    }
  }

  private updateProjectiles(dt: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.mesh.position.set(p.x, p.y, p.z);

      // Wall collision
      const clamped = resolveWorldCollision(p.x, p.z, 0.15, this.world.layout);
      if (Math.hypot(clamped.x - p.x, clamped.z - p.z) > 0.05 || p.life <= 0) {
        this.removeProjectile(i);
        continue;
      }

      if (p.fromPlayer) {
        // Check destructibles
        this.hitDestructiblesInRadius(p.x, p.z, p.radius + 0.3, p.damage);

        // Check enemies
        let consumed = false;
        for (const e of this.enemies) {
          if (e.dead || p.hitSet.has(e.id)) continue;
          if (Math.hypot(e.x - p.x, e.z - p.z) <= p.radius + e.archetype.radius) {
            p.hitSet.add(e.id);
            this.damageEnemy(e, p.damage, p.crit, p.color, 3.2);
            if (p.aoeRadius) {
              this.vfx.emitNova(p.x, p.z, p.aoeRadius, p.color, 0xffffff);
              for (const other of this.enemies) {
                if (!other.dead && other.id !== e.id && Math.hypot(other.x - p.x, other.z - p.z) <= p.aoeRadius + other.archetype.radius) {
                  this.damageEnemy(other, Math.round(p.damage * 0.6), false, p.color, 2.2, false);
                }
              }
            }
            if (p.pierceLeft > 0) {
              p.pierceLeft--;
            } else {
              consumed = true;
              break;
            }
          }
        }
        if (consumed) this.removeProjectile(i);
      } else {
        // Enemy projectile vs Hero
        if (Math.hypot(this.heroX - p.x, this.heroZ - p.z) <= p.radius + 0.48) {
          this.damagePlayer(p.damage);
          this.removeProjectile(i);
        }
      }
    }
  }

  private removeProjectile(idx: number): void {
    const p = this.projectiles[idx];
    this.scene.remove(p.mesh);
    (p.mesh.material as THREE.Material).dispose();
    this.projectiles.splice(idx, 1);
  }

  private updateLoots(dt: number): void {
    let closest: DroppedLoot | null = null;
    let bestDist = 2.6;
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
            <span class="loot-rar">${col.label}</span>
            <strong>${closest.item.name}</strong>
            <span>공격 ${closest.item.damage} ${deltaStr}</span>
          </div>
          <button type="button" class="loot-equip-btn" id="arpg-equip-btn">장착 <kbd>E</kbd></button>`;
        this.lootPillEl.querySelector('#arpg-equip-btn')!.addEventListener('click', () => {
          if (this.nearbyLoot) this.equipLoot(this.nearbyLoot);
        });
      } else {
        this.lootPillEl.hidden = true;
      }
    }
  }

  private damagePlayer(amount: number): void {
    if (this.hurtGrace > 0 || this.mode !== 'play') return;
    const dmg = Math.max(1, Math.round(amount));
    this.heroHp = Math.max(0, this.heroHp - dmg);
    this.hurtGrace = 0.55;
    this.heroActor?.triggerHitFlash(0.11);
    this.audio.playPlayerHurt();
    this.addTrauma(0.32);
    this.spawnLabel(`-${dmg}`, this.heroX, 1.9, this.heroZ, '#ff5a66', 1.1);
    if (this.heroHp <= 0) {
      this.heroActor?.play('death', { loop: false, fade: 0.06, force: true });
      this.triggerEndModal(false);
    }
  }

  private findNearestEnemy(maxRange: number): ActiveEnemy | null {
    let best: ActiveEnemy | null = null;
    let bestDist = maxRange;
    for (const e of this.enemies) {
      if (e.dead) continue;
      const d = Math.hypot(e.x - this.heroX, e.z - this.heroZ);
      if (d < bestDist) {
        bestDist = d;
        best = e;
      }
    }
    return best;
  }

  private syncBlobShadows(): void {
    const entries: Array<{ x: number; z: number; scale: number }> = [];
    if (this.heroActor) entries.push({ x: this.heroX, z: this.heroZ, scale: 1.5 });
    for (const e of this.enemies) {
      if (!e.dead) entries.push({ x: e.x, z: e.z, scale: 1.45 * e.archetype.scale });
    }
    this.vfx.syncBlobShadows(entries);
  }

  private addTrauma(amount: number): void {
    this.camTrauma = Math.min(1, this.camTrauma + amount);
  }

  private addRecoil(dx: number, dz: number): void {
    this.camRecoilX += dx;
    this.camRecoilZ += dz;
  }

  private syncHud(): void {
    const hpPct = Math.max(0, Math.min(100, (this.heroHp / Math.max(1, this.heroMaxHp)) * 100));
    this.hpFillEl.style.height = `${hpPct}%`;
    this.hpTextEl.textContent = `${Math.ceil(this.heroHp)}`;

    const soulPct = Math.min(100, (this.heroSouls / Math.max(1, this.nextUpgradeSouls)) * 100);
    this.soulFillEl.style.width = `${soulPct}%`;

    this.goldEl.textContent = `${this.heroGold}`;
    const zDef = ZONES[ZONE_ORDER[this.zoneIndex]];
    this.killsEl.textContent = this.bossSpawned
      ? (this.bossSlain ? '차원문 개방!' : '보스 출현!')
      : `${Math.min(this.zoneKills, zDef.targetKills)}/${zDef.targetKills}`;

    // Dash & Ult cooldown display
    this.dashBtnEl.classList.toggle('on-cd', this.dashCooldown > 0);
    this.dashCdEl.textContent = this.dashCooldown > 0 ? this.dashCooldown.toFixed(1) : '';
    this.ultBtnEl.classList.toggle('on-cd', this.ultCooldown > 0);
    this.ultBtnEl.classList.toggle('ready', this.ultCooldown <= 0);
    this.ultCdEl.textContent = this.ultCooldown > 0 ? Math.ceil(this.ultCooldown).toString() : '';

    if (this.activeBoss && !this.activeBoss.dead) {
      const bpct = Math.max(0, (this.activeBoss.hp / this.activeBoss.maxHp) * 100);
      this.bossFillEl.style.width = `${bpct}%`;
    }

    // Draw compact 3x3 Fog-of-War Minimap (every 6 frames -> zero perf cost!)
    if ((this.frameCounter % 6) === 0 && this.world.layout) {
      this.drawMinimap(this.world.layout);
    }
  }

  private drawMinimap(layout: ZoneLayout): void {
    const ctx = this.minimapCtx;
    const size = this.minimapCanvas.width;
    ctx.clearRect(0, 0, size, size);
    const cell = size / GRID_COLS;

    for (const c of layout.chunks) {
      const x = c.col * cell;
      const y = c.row * cell;
      ctx.fillStyle = c.isBoss
        ? (c.visited ? 'rgba(215, 58, 52, 0.55)' : 'rgba(120, 38, 42, 0.35)')
        : c.visited
          ? 'rgba(130, 165, 210, 0.36)'
          : 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(x + 2, y + 2, cell - 4, cell - 4);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.strokeRect(x + 2, y + 2, cell - 4, cell - 4);
    }

    // Shrines
    for (const s of this.world.shrines) {
      if (s.used) continue;
      const mx = ((s.x + 24) / 48) * size;
      const my = ((s.z + 24) / 48) * size;
      ctx.fillStyle = '#ffd84a';
      ctx.beginPath();
      ctx.arc(mx, my, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Boss / Portal dot
    const bx = ((layout.bossPoint.x + 24) / 48) * size;
    const by = ((layout.bossPoint.z + 24) / 48) * size;
    ctx.fillStyle = this.world.isPortalActive() ? '#55e8ff' : '#ff4c42';
    ctx.beginPath();
    ctx.arc(bx, by, 3.6, 0, Math.PI * 2);
    ctx.fill();

    // Hero dot
    const hx = ((this.heroX + 24) / 48) * size;
    const hy = ((this.heroZ + 24) / 48) * size;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(hx, hy, 3.4, 0, Math.PI * 2);
    ctx.fill();
  }

  private renderFrame(renderDt: number): void {
    const shake = this.camTrauma * this.camTrauma * 0.45;
    const sx = (Math.sin(this.elapsed * 55) * shake) + this.camRecoilX;
    const sz = (Math.cos(this.elapsed * 63) * shake) + this.camRecoilZ;

    const focusX = this.camX + sx;
    const focusZ = this.camZ + sz;

    // Classic 45° Diablo isometric orthographic framing
    this.camera.position.set(focusX + 14.5, 19.5, focusZ + 14.5);
    this.camera.lookAt(focusX, 0.8, focusZ);

    // Keep shadow frustum & hero lantern centered on the action
    this.sunLight.position.set(focusX - 12, 26, focusZ + 14);
    this.sunLight.target.position.set(focusX, 0, focusZ);
    this.sunLight.target.updateMatrixWorld();
    this.heroLight.position.set(this.heroX, 3.0, this.heroZ);

    this.renderer.render(this.scene, this.camera);
    this.floatingText.updateAndRender(renderDt, this.camera);
  }

  private spawnLabel(text: string, x: number, y: number, z: number, color: string, scale = 1): void {
    this.floatingText.spawn(x, y, z, text, color, Math.round(16 * scale));
  }
}
