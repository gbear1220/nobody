import * as THREE from 'three';

export const VFX_TILE = {
  SLASH_01: 0,
  SLASH_02: 1,
  SLASH_03: 2,
  SLASH_04: 3,
  SPARK_01: 4,
  SPARK_04: 5,
  SPARK_06: 6,
  STAR_06: 7,
  CIRCLE_02: 8,
  CIRCLE_05: 9,
  TWIRL_01: 10,
  SCORCH_01: 11,
  FIRE_01: 12,
  FLAME_02: 13,
  SMOKE_01: 14,
  DUST: 15,
} as const;

interface SpriteParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  life: number;
  maxLife: number;
  vx: number;
  vy: number;
  vz: number;
  startScale: number;
  endScale: number;
  spin: number;
  flat: boolean;
  rotY: number;
}

interface DebrisPiece {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  vrx: number;
  vry: number;
  life: number;
  scale: number;
  color: THREE.Color;
}

interface RibbonEffect {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
}

interface TelegraphHandle {
  group: THREE.Group;
  fillMesh: THREE.Mesh;
  life: number;
  maxLife: number;
  kind: 'circle' | 'cone' | 'line';
}

export interface LootBeamHandle {
  group: THREE.Group;
  dispose(): void;
}

/**
 * High-impact ARPG VFX Engine:
 * - True 3D Swept Sword Ribbon Mesh tracking weapon world-space [hilt, tip] every frame!
 * - Directional impact sparks, ground cracks, shockwave rings, W pull vortex, R Colossus lightning.
 * - Tactical Diablo ground telegraphs (Circle AoE, Cone Slam, Sniper Aim Line, Cleric Heal Beam).
 * - Zero-GC pooled sprite particles, instanced ballistic debris/gold, and instanced blob shadows.
 */
export class ArpgVfx {
  private readonly scene: THREE.Scene;
  private readonly atlas: THREE.Texture;
  private readonly sprites: SpriteParticle[] = [];
  private readonly debris: DebrisPiece[] = [];
  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly shadowMesh: THREE.InstancedMesh;
  private readonly ribbons: RibbonEffect[] = [];
  private readonly telegraphs: TelegraphHandle[] = [];
  private readonly dummy = new THREE.Object3D();

  // Dual 3D Swept Axe Blade Ribbons (Slot 0 = Right Axe, Slot 1 = Left Axe!)
  private readonly trailSegments = 14;
  private readonly trails: Array<{
    baseHist: THREE.Vector3[];
    tipHist: THREE.Vector3[];
    geo: THREE.BufferGeometry;
    mat: THREE.MeshBasicMaterial;
    mesh: THREE.Mesh;
    count: number;
    fade: number;
  }> = [];

  // Dynamic brief impact flash PointLight for juicy melee crits & slams!
  private readonly impactLight: THREE.PointLight;
  private impactLightTimer = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    const loader = new THREE.TextureLoader();
    this.atlas = loader.load('/assets/arpg/vfx-atlas.png');
    this.atlas.colorSpace = THREE.SRGBColorSpace;
    this.atlas.minFilter = THREE.LinearFilter;
    this.atlas.magFilter = THREE.LinearFilter;

    // 1. Pooled 4x4 VFX Atlas Sprites (120 slots for horde swarms)
    const quadGeo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 120; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.atlas.clone(),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      mat.map!.repeat.set(0.25, 0.25);
      const mesh = new THREE.Mesh(quadGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 10;
      scene.add(mesh);
      this.sprites.push({
        mesh,
        mat,
        active: false,
        life: 0,
        maxLife: 1,
        vx: 0,
        vy: 0,
        vz: 0,
        startScale: 1,
        endScale: 1,
        spin: 0,
        flat: false,
        rotY: 0,
      });
    }

    // 2. Pooled Ballistic Debris, Sparks & Gold Coins (140 slots)
    const debrisGeo = new THREE.BoxGeometry(0.16, 0.1, 0.18);
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.35,
    });
    this.debrisMesh = new THREE.InstancedMesh(debrisGeo, debrisMat, 140);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.frustumCulled = false;
    scene.add(this.debrisMesh);

    for (let i = 0; i < 140; i++) {
      this.debris.push({
        active: false,
        x: 0,
        y: -10,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        vrx: 0,
        vry: 0,
        life: 0,
        scale: 0,
        color: new THREE.Color(0xffffff),
      });
      this.dummy.position.set(0, -20, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
      this.debrisMesh.setColorAt(i, new THREE.Color(0xffffff));
    }

    // 3. Instanced Blob Shadows (128 slots for dense Survivors hordes)
    const shadowTex = this.createBlobShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(1, 1);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    this.shadowMesh = new THREE.InstancedMesh(shadowGeo, shadowMat, 128);
    this.shadowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shadowMesh.frustumCulled = false;
    scene.add(this.shadowMesh);

    // 4. Dual 3D Swept Axe Blade Ribbons (Right & Left Hands!)
    for (let slot = 0; slot < 2; slot++) {
      const baseHist: THREE.Vector3[] = [];
      const tipHist: THREE.Vector3[] = [];
      for (let i = 0; i < this.trailSegments; i++) {
        baseHist.push(new THREE.Vector3());
        tipHist.push(new THREE.Vector3());
      }
      const geo = new THREE.BufferGeometry();
      const vertCount = this.trailSegments * 2;
      const positions = new Float32Array(vertCount * 3);
      const colors = new Float32Array(vertCount * 3);
      const indices: number[] = [];
      for (let i = 0; i < this.trailSegments - 1; i++) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.setIndex(indices);
      const mat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 12;
      scene.add(mesh);
      this.trails.push({ baseHist, tipHist, geo, mat, mesh, count: 0, fade: 0 });
    }

    // 5. Dynamic Impact PointLight Flash
    this.impactLight = new THREE.PointLight(0xffb85c, 0, 9, 1.5);
    scene.add(this.impactLight);
  }

  private createBlobShadowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    g.addColorStop(0, 'rgba(0,0,0,0.92)');
    g.addColorStop(0.65, 'rgba(0,0,0,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }

  /** Push a new world-space axe [hilt, tip] sample into slot 0 (right) or slot 1 (left) swept ribbon */
  public pushBladeTrail(base: THREE.Vector3, tip: THREE.Vector3, colorHex: number, slot: 0 | 1 = 0): void {
    const tr = this.trails[slot];
    if (!tr) return;
    for (let i = this.trailSegments - 1; i > 0; i--) {
      tr.baseHist[i].copy(tr.baseHist[i - 1]);
      tr.tipHist[i].copy(tr.tipHist[i - 1]);
    }
    tr.baseHist[0].copy(base);
    tr.tipHist[0].copy(tip);
    tr.count = Math.min(this.trailSegments, tr.count + 1);
    tr.fade = 1.0;

    if (tr.count < 2) return;
    this.rebuildBladeTrailMesh(tr, colorHex);
  }

  public clearBladeTrail(): void {
    for (const tr of this.trails) {
      tr.count = 0;
      tr.fade = 0;
      tr.mesh.visible = false;
    }
  }

  private rebuildBladeTrailMesh(tr: ArpgVfx['trails'][number], colorHex: number): void {
    const pos = tr.geo.getAttribute('position') as THREE.BufferAttribute;
    const col = tr.geo.getAttribute('color') as THREE.BufferAttribute;
    const edgeColor = new THREE.Color(colorHex);
    const coreColor = new THREE.Color(0xfff5e0);

    for (let i = 0; i < this.trailSegments; i++) {
      const idx = Math.min(i, tr.count - 1);
      const b = tr.baseHist[idx];
      const t = tr.tipHist[idx];
      const fade = Math.max(0, 1 - i / Math.max(2, tr.count - 1));
      const f2 = fade * fade;

      pos.setXYZ(i * 2, b.x, b.y, b.z);
      pos.setXYZ(i * 2 + 1, t.x, t.y, t.z);

      col.setXYZ(i * 2, edgeColor.r * f2 * 0.36, edgeColor.g * f2 * 0.36, edgeColor.b * f2 * 0.36);
      col.setXYZ(
        i * 2 + 1,
        (edgeColor.r * 0.55 + coreColor.r * 0.45) * f2,
        (edgeColor.g * 0.55 + coreColor.g * 0.45) * f2,
        (edgeColor.b * 0.55 + coreColor.b * 0.45) * f2,
      );
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    tr.mesh.visible = true;
  }

  public spawnSprite(opts: {
    tile: number;
    x: number;
    y: number;
    z: number;
    color: number;
    startScale: number;
    endScale: number;
    life: number;
    vx?: number;
    vy?: number;
    vz?: number;
    flat?: boolean;
    rotY?: number;
    spin?: number;
    additive?: boolean;
  }): void {
    let slot: SpriteParticle | null = null;
    for (let i = 0; i < this.sprites.length; i++) {
      if (!this.sprites[i].active) {
        slot = this.sprites[i];
        break;
      }
    }
    if (!slot) slot = this.sprites[0];

    const col = opts.tile % 4;
    const row = Math.floor(opts.tile / 4);
    slot.mat.map!.offset.set(col * 0.25, 1 - (row + 1) * 0.25);
    slot.mat.color.setHex(opts.color);
    slot.mat.blending = opts.additive === false ? THREE.NormalBlending : THREE.AdditiveBlending;
    slot.mat.opacity = 1;

    slot.active = true;
    slot.life = opts.life;
    slot.maxLife = opts.life;
    slot.vx = opts.vx ?? 0;
    slot.vy = opts.vy ?? 0;
    slot.vz = opts.vz ?? 0;
    slot.startScale = opts.startScale;
    slot.endScale = opts.endScale;
    slot.spin = opts.spin ?? 0;
    slot.flat = Boolean(opts.flat);
    slot.rotY = opts.rotY ?? 0;

    slot.mesh.visible = true;
    slot.mesh.position.set(opts.x, opts.y, opts.z);
    slot.mesh.scale.setScalar(opts.startScale);
    if (slot.flat) {
      slot.mesh.rotation.set(-Math.PI / 2, 0, slot.rotY);
    } else {
      slot.mesh.rotation.set(0, 0, slot.rotY);
    }
  }

  public emitWhirlwindStorm(x: number, z: number, facing: number, color: number): void {
    // Roaring multi-layered storm vortex + spinning blade arcs + kicked-up floor wind ring!
    this.spawnSprite({
      tile: VFX_TILE.TWIRL_01,
      x,
      y: 0.92,
      z,
      color,
      startScale: 3.1,
      endScale: 4.5,
      life: 0.14,
      flat: true,
      rotY: -facing,
      spin: 22.0,
    });
    this.spawnSprite({
      tile: VFX_TILE.SLASH_02,
      x: x + Math.sin(facing) * 0.55,
      y: 1.05,
      z: z + Math.cos(facing) * 0.55,
      color: 0xffe49c,
      startScale: 2.9,
      endScale: 3.9,
      life: 0.12,
      flat: true,
      rotY: -facing + Math.PI * 0.5,
      spin: 18.0,
    });
    this.spawnSprite({
      tile: VFX_TILE.CIRCLE_05,
      x,
      y: 0.25,
      z,
      color: 0xd8a866,
      startScale: 2.4,
      endScale: 3.8,
      life: 0.16,
      flat: true,
      spin: -15.0,
    });
  }

  public emitSlashBurst(x: number, z: number, facing: number, color: number, scale = 3.1): void {
    const ox = Math.sin(facing) * 1.15;
    const oz = Math.cos(facing) * 1.15;
    this.spawnSprite({
      tile: VFX_TILE.SLASH_02,
      x: x + ox,
      y: 1.05,
      z: z + oz,
      color,
      startScale: scale * 0.78,
      endScale: scale * 1.15,
      life: 0.2,
      flat: true,
      rotY: -facing + Math.PI * 0.5,
    });
    this.spawnSprite({
      tile: VFX_TILE.SLASH_03,
      x: x + ox,
      y: 1.08,
      z: z + oz,
      color: 0xffffff,
      startScale: scale * 0.65,
      endScale: scale * 0.96,
      life: 0.14,
      flat: true,
      rotY: -facing + Math.PI * 0.5,
    });
  }

  public emitHitImpact(
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirZ: number,
    color: number,
    heavy: boolean,
    compact = false,
  ): void {
    const scaleBias = compact ? 0.52 : 1.0;
    // Crisp bright flash + impact star + directional sparks + brief dynamic light flash!
    this.spawnSprite({
      tile: heavy ? VFX_TILE.STAR_06 : VFX_TILE.SPARK_04,
      x,
      y,
      z,
      color: heavy ? 0xffcc48 : color,
      startScale: (heavy ? 1.45 : 0.95) * scaleBias,
      endScale: (heavy ? 2.6 : 1.7) * scaleBias,
      life: compact ? 0.12 : heavy ? 0.22 : 0.15,
      rotY: Math.random() * Math.PI * 2,
    });
    if (!compact) {
      this.spawnSprite({
        tile: VFX_TILE.CIRCLE_02,
        x,
        y: 0.15,
        z,
        color: heavy ? 0xff9840 : color,
        startScale: 0.6,
        endScale: heavy ? 2.6 : 1.5,
        life: 0.22,
        flat: true,
      });
    }

    // Directional sparks flying along the impact vector!
    const sparkCount = compact ? (heavy ? 5 : 2) : heavy ? 10 : 5;
    const len = Math.max(0.01, Math.hypot(dirX, dirZ));
    const nx = dirX / len;
    const nz = dirZ / len;
    for (let i = 0; i < sparkCount; i++) {
      const spread = (Math.random() - 0.5) * 1.15;
      const cos = Math.cos(spread);
      const sin = Math.sin(spread);
      const sx = nx * cos - nz * sin;
      const sz = nx * sin + nz * cos;
      const spd = (heavy ? 5.5 : 3.8) + Math.random() * 4.2;
      this.spawnDebrisOne(
        x,
        y,
        z,
        sx * spd,
        2.5 + Math.random() * 3.8,
        sz * spd,
        heavy ? 0xffcc55 : color,
        heavy ? 0.65 : 0.45,
        0.38,
      );
    }

    // Dynamic warm impact flash light!
    this.impactLight.position.set(x, y + 0.6, z);
    this.impactLight.color.setHex(heavy ? 0xffb84d : color);
    this.impactLight.intensity = heavy ? 5.5 : 3.0;
    this.impactLightTimer = heavy ? 0.12 : 0.07;
  }

  public emitPullVortex(cx: number, cz: number, radius: number): void {
    this.spawnSprite({
      tile: VFX_TILE.TWIRL_01,
      x: cx,
      y: 0.22,
      z: cz,
      color: 0xa86bff,
      startScale: radius * 2.1,
      endScale: 0.9,
      life: 0.42,
      flat: true,
      spin: 9.0,
    });
    this.spawnSprite({
      tile: VFX_TILE.CIRCLE_05,
      x: cx,
      y: 0.16,
      z: cz,
      color: 0xd9b3ff,
      startScale: radius * 2.0,
      endScale: 0.7,
      life: 0.36,
      flat: true,
    });
  }

  public emitChargeSlam(cx: number, cz: number, radius: number): void {
    this.spawnSprite({
      tile: VFX_TILE.SCORCH_01,
      x: cx,
      y: 0.12,
      z: cz,
      color: 0xff8a30,
      startScale: radius * 0.9,
      endScale: radius * 2.05,
      life: 0.55,
      flat: true,
    });
    this.spawnSprite({
      tile: VFX_TILE.CIRCLE_05,
      x: cx,
      y: 0.22,
      z: cz,
      color: 0xffe48a,
      startScale: 0.8,
      endScale: radius * 2.25,
      life: 0.34,
      flat: true,
    });
    this.emitDebrisBurst(cx, cz, 14, 0x8f887d, 'wood');
    this.impactLight.position.set(cx, 1.5, cz);
    this.impactLight.color.setHex(0xff9c42);
    this.impactLight.intensity = 7.0;
    this.impactLightTimer = 0.18;
  }

  public emitNova(x: number, z: number, radius: number, color: number, innerColor = 0xffffff): void {
    this.spawnSprite({
      tile: VFX_TILE.CIRCLE_05,
      x,
      y: 0.18,
      z,
      color,
      startScale: 0.7,
      endScale: radius * 2.1,
      life: 0.34,
      flat: true,
      spin: 3.5,
    });
    this.spawnSprite({
      tile: VFX_TILE.STAR_06,
      x,
      y: 0.35,
      z,
      color: innerColor,
      startScale: 0.8,
      endScale: radius * 1.45,
      life: 0.26,
      flat: true,
    });
  }

  /** Jagged crackling 3D lightning ribbon for R Colossus Titan Form & Storm Hammer procs! */
  public emitLightningRibbon(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    color = 0x70ecff,
    life = 0.16,
  ): void {
    const segs = 6;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const jitter = i === 0 || i === segs ? 0 : 0.45;
      pts.push(
        new THREE.Vector3(
          x1 + (x2 - x1) * t + (Math.random() - 0.5) * jitter,
          y1 + (y2 - y1) * t + (Math.random() - 0.5) * jitter * 0.7,
          z1 + (z2 - z1) * t + (Math.random() - 0.5) * jitter,
        ),
      );
    }
    const verts: number[] = [];
    const halfW = 0.095;
    for (let i = 0; i < segs; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dir = new THREE.Vector3().subVectors(b, a).normalize();
      const perp = new THREE.Vector3(-dir.z, 0.25, dir.x).normalize().multiplyScalar(halfW);
      verts.push(
        a.x - perp.x, a.y - perp.y, a.z - perp.z,
        a.x + perp.x, a.y + perp.y, a.z + perp.z,
        b.x + perp.x, b.y + perp.y, b.z + perp.z,
        a.x - perp.x, a.y - perp.y, a.z - perp.z,
        b.x + perp.x, b.y + perp.y, b.z + perp.z,
        b.x - perp.x, b.y - perp.y, b.z - perp.z,
      );
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 14;
    this.scene.add(mesh);
    this.ribbons.push({ mesh, life, maxLife: life });
  }

  public emitColossusAuraBolt(heroX: number, heroZ: number): void {
    const a1 = Math.random() * Math.PI * 2;
    const a2 = a1 + (Math.random() * 1.8 + 0.8);
    const r1 = 0.7 + Math.random() * 0.9;
    const r2 = 1.1 + Math.random() * 1.4;
    const y1 = 0.3 + Math.random() * 2.5;
    const y2 = 0.1 + Math.random() * 1.8;
    this.emitLightningRibbon(
      heroX + Math.cos(a1) * r1,
      y1,
      heroZ + Math.sin(a1) * r1,
      heroX + Math.cos(a2) * r2,
      y2,
      heroZ + Math.sin(a2) * r2,
      Math.random() < 0.5 ? 0x72eeff : 0xffe48a,
      0.14,
    );
  }

  public emitHealBeam(fromX: number, fromZ: number, toX: number, toZ: number): void {
    this.emitLightningRibbon(fromX, 1.4, fromZ, toX, 1.25, toZ, 0xffe478, 0.34);
    this.emitNova(toX, toZ, 1.5, 0x6dff9e, 0xfff2b0);
  }

  public emitRollDust(x: number, z: number): void {
    this.spawnSprite({
      tile: VFX_TILE.DUST,
      x: x + (Math.random() - 0.5) * 0.4,
      y: 0.28,
      z: z + (Math.random() - 0.5) * 0.4,
      color: 0xc8c0b4,
      startScale: 0.55,
      endScale: 1.45,
      life: 0.3,
      vy: 0.6,
      additive: false,
    });
  }

  private spawnDebrisOne(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    colorHex: number,
    scale: number,
    life: number,
  ): void {
    for (let i = 0; i < this.debris.length; i++) {
      const p = this.debris[i];
      if (p.active) continue;
      p.active = true;
      p.x = x;
      p.y = y;
      p.z = z;
      p.vx = vx;
      p.vy = vy;
      p.vz = vz;
      p.rx = Math.random() * 6;
      p.ry = Math.random() * 6;
      p.vrx = (Math.random() - 0.5) * 14;
      p.vry = (Math.random() - 0.5) * 14;
      p.life = life;
      p.scale = scale;
      p.color.setHex(colorHex);
      return;
    }
  }

  public emitDebrisBurst(x: number, z: number, count: number, colorHex: number, kind: 'wood' | 'pottery' | 'gold' = 'wood'): void {
    for (let n = 0; n < count; n++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.4 + Math.random() * 4.4;
      this.spawnDebrisOne(
        x + (Math.random() - 0.5) * 0.35,
        0.55 + Math.random() * 0.4,
        z + (Math.random() - 0.5) * 0.35,
        Math.cos(ang) * spd,
        3.6 + Math.random() * 4.2,
        Math.sin(ang) * spd,
        colorHex,
        kind === 'gold' ? 0.65 : 0.9 + Math.random() * 0.5,
        0.75 + Math.random() * 0.4,
      );
    }
  }

  /** Filling crimson ground circle danger zone (Mage fireblast / Berserker slam / Boss leap) */
  public spawnCircleTelegraph(x: number, z: number, radius: number, duration: number, color = 0xff3b2f): void {
    const group = new THREE.Group();
    group.position.set(x, 0.06, z);

    const ringGeo = new THREE.RingGeometry(radius - 0.14, radius, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.92, depthWrite: false, toneMapped: false }),
    );
    const fillGeo = new THREE.CircleGeometry(radius, 36);
    fillGeo.rotateX(-Math.PI / 2);
    const fillMesh = new THREE.Mesh(
      fillGeo,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.32, depthWrite: false, toneMapped: false }),
    );
    fillMesh.scale.setScalar(0.05);
    group.add(ring, fillMesh);
    this.scene.add(group);
    this.telegraphs.push({ group, fillMesh, life: duration, maxLife: duration, kind: 'circle' });
  }

  /** Filling frontal cone danger zone (Shield Knight bash / Paladin cleave) */
  public spawnConeTelegraph(
    x: number,
    z: number,
    facing: number,
    radius: number,
    arcRad: number,
    duration: number,
    color = 0xff4c33,
  ): void {
    const group = new THREE.Group();
    group.position.set(x, 0.06, z);
    group.rotation.y = facing;

    const ringGeo = new THREE.RingGeometry(radius - 0.14, radius, 20, 1, Math.PI / 2 - arcRad / 2, arcRad);
    ringGeo.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false }),
    );

    const fillGeo = new THREE.CircleGeometry(radius, 20, Math.PI / 2 - arcRad / 2, arcRad);
    fillGeo.rotateX(-Math.PI / 2);
    const fillMesh = new THREE.Mesh(
      fillGeo,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.3, depthWrite: false, toneMapped: false }),
    );
    fillMesh.scale.setScalar(0.05);
    group.add(ring, fillMesh);
    this.scene.add(group);
    this.telegraphs.push({ group, fillMesh, life: duration, maxLife: duration, kind: 'cone' });
  }

  /** Crisp crimson aim telegraph line for Crossbow Rangers before firing! */
  public spawnAimLine(x: number, z: number, facing: number, length: number, duration: number): void {
    const group = new THREE.Group();
    group.position.set(x, 0.1, z);
    group.rotation.y = facing;

    const lineGeo = new THREE.PlaneGeometry(0.18, length);
    lineGeo.rotateX(-Math.PI / 2);
    lineGeo.translate(0, 0, length * 0.5);
    const fillMesh = new THREE.Mesh(
      lineGeo,
      new THREE.MeshBasicMaterial({
        color: 0xff3b3b,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    group.add(fillMesh);
    this.scene.add(group);
    this.telegraphs.push({ group, fillMesh, life: duration, maxLife: duration, kind: 'line' });
  }

  public createLootBeam(x: number, z: number, colorHex: number, tall: boolean): LootBeamHandle {
    const group = new THREE.Group();
    group.position.set(x, 0.06, z);

    const h = tall ? 6.2 : 3.8;
    const beamGeo = new THREE.CylinderGeometry(0.05, 0.24, h, 8, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: tall ? 0.62 : 0.42,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.y = h * 0.5;

    const ringGeo = new THREE.RingGeometry(0.42, 0.68, 22);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    group.add(beam, ring);
    this.scene.add(group);

    return {
      group,
      dispose: () => {
        this.scene.remove(group);
        beamGeo.dispose();
        beamMat.dispose();
        ringGeo.dispose();
        ringMat.dispose();
      },
    };
  }

  public syncBlobShadows(entries: Array<{ x: number; z: number; scale: number }>): void {
    const max = Math.min(entries.length, this.shadowMesh.count);
    for (let i = 0; i < this.shadowMesh.count; i++) {
      if (i < max) {
        const e = entries[i];
        this.dummy.position.set(e.x, 0.03, e.z);
        this.dummy.rotation.set(0, 0, 0);
        this.dummy.scale.setScalar(e.scale);
      } else {
        this.dummy.position.set(0, -25, 0);
        this.dummy.scale.setScalar(0.001);
      }
      this.dummy.updateMatrix();
      this.shadowMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.shadowMesh.instanceMatrix.needsUpdate = true;
  }

  public update(dt: number, camera: THREE.Camera): void {
    // Fade dual swept axe ribbons smoothly once spin/chop ends
    for (const tr of this.trails) {
      if (tr.fade > 0) {
        tr.fade = Math.max(0, tr.fade - dt * 6.5);
        tr.mat.opacity = tr.fade * 0.88;
        if (tr.fade <= 0) {
          tr.mesh.visible = false;
          tr.count = 0;
        }
      }
    }

    // Impact PointLight flash decay
    if (this.impactLightTimer > 0) {
      this.impactLightTimer = Math.max(0, this.impactLightTimer - dt);
      if (this.impactLightTimer <= 0) this.impactLight.intensity = 0;
    }

    // Update pooled VFX sprites
    for (let i = 0; i < this.sprites.length; i++) {
      const s = this.sprites[i];
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      const t = 1 - s.life / s.maxLife;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y += s.vy * dt;
      s.mesh.position.z += s.vz * dt;
      const sc = s.startScale + (s.endScale - s.startScale) * t;
      s.mesh.scale.setScalar(sc);
      s.mat.opacity = t < 0.18 ? t / 0.18 : Math.max(0, 1 - (t - 0.18) / 0.82);

      if (s.flat) {
        s.rotY += s.spin * dt;
        s.mesh.rotation.set(-Math.PI / 2, 0, s.rotY);
      } else {
        s.mesh.quaternion.copy(camera.quaternion);
        s.rotY += s.spin * dt;
        s.mesh.rotateZ(s.rotY);
      }
    }

    // Update ballistic debris & sparks
    let debrisDirty = false;
    for (let i = 0; i < this.debris.length; i++) {
      const p = this.debris[i];
      if (!p.active) continue;
      debrisDirty = true;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this.dummy.position.set(0, -25, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
        continue;
      }
      p.vy -= 18 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.08) {
        p.y = 0.08;
        p.vy = Math.abs(p.vy) * 0.35;
        p.vx *= 0.62;
        p.vz *= 0.62;
      }
      p.rx += p.vrx * dt;
      p.ry += p.vry * dt;
      const fade = Math.min(1, p.life * 2.5);
      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.rotation.set(p.rx, p.ry, 0);
      this.dummy.scale.setScalar(p.scale * fade);
      this.dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, this.dummy.matrix);
      this.debrisMesh.setColorAt(i, p.color);
    }
    if (debrisDirty) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
      if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
    }

    // Update 3D lightning / heal ribbons
    for (let i = this.ribbons.length - 1; i >= 0; i--) {
      const r = this.ribbons[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
        this.ribbons.splice(i, 1);
      } else {
        (r.mesh.material as THREE.MeshBasicMaterial).opacity = r.life / r.maxLife;
      }
    }

    // Update tactical ground telegraphs
    for (let i = this.telegraphs.length - 1; i >= 0; i--) {
      const tg = this.telegraphs[i];
      tg.life -= dt;
      if (tg.life <= 0) {
        this.scene.remove(tg.group);
        tg.group.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.geometry.dispose();
            (o.material as THREE.Material).dispose();
          }
        });
        this.telegraphs.splice(i, 1);
      } else {
        const p = 1 - tg.life / tg.maxLife;
        if (tg.kind === 'line') {
          (tg.fillMesh.material as THREE.MeshBasicMaterial).opacity = 0.35 + p * 0.55;
        } else {
          tg.fillMesh.scale.setScalar(0.08 + p * 0.92);
        }
      }
    }
  }
}
