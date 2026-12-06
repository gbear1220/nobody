import * as THREE from 'three';

/**
 * Tile indices inside our packed 4x4 Kenney CC0 VFX atlas (/assets/arpg/vfx-atlas.png):
 *  0: slash_01    1: star_08     2: spark_06    3: scorch_01
 *  4: circle_05   5: trace_05    6: trace_01    7: spark_05
 *  8: magic_05    9: magic_03   10: twirl_02   11: smoke_07
 * 12: smoke_04   13: flame_02   14: light_02   15: circle_01
 */
export const VFX_TILE = {
  SLASH: 0,
  STAR: 1,
  LIGHTNING: 2,
  SCORCH: 3,
  GLOW: 4,
  COMET: 5,
  BEAM: 6,
  BOLT: 7,
  MAGIC_STAR: 8,
  RUNE: 9,
  TWIRL: 10,
  SMOKE: 11,
  DUST: 12,
  FLAME: 13,
  HALO: 14,
  RING: 15,
} as const;

interface SpriteEffect {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  life: number;
  vx: number;
  vy: number;
  vz: number;
  startScale: number;
  endScale: number;
  spin: number;
  flat: boolean;
  active: boolean;
}

interface DebrisChunk {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  scaleX: number;
  scaleY: number;
  scaleZ: number;
  age: number;
  life: number;
  color: THREE.Color;
  active: boolean;
}

interface TelegraphSlot {
  group: THREE.Group;
  fill: THREE.Mesh;
  ring: THREE.Mesh;
  age: number;
  duration: number;
  radius: number;
  active: boolean;
}

export interface LootBeamHandle {
  group: THREE.Group;
  x: number;
  z: number;
  dispose(): void;
}

/**
 * High-impact, Zero-GC WebGL VFX system combining:
 * - Packed 4x4 CC0 Kenney Particle Atlas sprites (slashes, starbursts, runes, flames, dust, rings)
 * - 3D Ballistic debris & tumbling gold coins (1 InstancedMesh)
 * - 3D Chain Lightning ribbon quads (visible thickness on mobile!)
 * - Diablo 2 vertical rarity loot beams
 * - Pooled blob shadows (1 InstancedMesh for all enemies!)
 */
export class ArpgVfx {
  private readonly scene: THREE.Scene;
  private readonly atlasTex: THREE.Texture;
  private readonly quadGeo = new THREE.PlaneGeometry(1, 1);

  private readonly sprites: SpriteEffect[] = [];
  private spriteCursor = 0;

  // Ballistic debris (wood, pottery, bones, gold coins) — 1 single InstancedMesh!
  private readonly debrisMax = 120;
  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly debris: DebrisChunk[] = [];
  private debrisCursor = 0;

  // Pooled soft dark blob shadows under units — 1 single InstancedMesh!
  private readonly shadowMax = 72;
  private readonly shadowMesh: THREE.InstancedMesh;

  // Ground telegraphs for Boss slams/charges
  private readonly telegraphs: TelegraphSlot[] = [];

  // Chain lightning ribbons
  private readonly bolts: Array<{ mesh: THREE.Mesh; age: number; life: number }> = [];

  private readonly dummy = new THREE.Object3D();
  private readonly tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    const loader = new THREE.TextureLoader();
    this.atlasTex = loader.load('/assets/arpg/vfx-atlas.png');
    this.atlasTex.colorSpace = THREE.SRGBColorSpace;
    this.atlasTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.atlasTex.magFilter = THREE.LinearFilter;

    // 1. Pre-allocate 72 atlas sprite slots
    for (let i = 0; i < 72; i++) {
      const mat = this.createAtlasMaterial(0xffffff, 0, true);
      const mesh = new THREE.Mesh(this.quadGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 10;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.sprites.push({
        mesh,
        mat,
        age: 0,
        life: 0.3,
        vx: 0,
        vy: 0,
        vz: 0,
        startScale: 1,
        endScale: 1.5,
        spin: 0,
        flat: false,
        active: false,
      });
    }

    // 2. Pre-allocate 120 ballistic debris chunks (1 draw call!)
    const chunkGeo = new THREE.DodecahedronGeometry(0.18, 0);
    const chunkMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.52,
      metalness: 0.25,
    });
    this.debrisMesh = new THREE.InstancedMesh(chunkGeo, chunkMat, this.debrisMax);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.count = 0;
    scene.add(this.debrisMesh);
    for (let i = 0; i < this.debrisMax; i++) {
      this.debris.push({
        x: 0, y: -10, z: 0, vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0, vrx: 0, vry: 0,
        scaleX: 1, scaleY: 1, scaleZ: 1,
        age: 0, life: 0.8, color: new THREE.Color(0xffffff), active: false,
      });
    }

    // 3. Pre-allocate 72 soft dark blob shadows (1 draw call!)
    const shadowGeo = new THREE.PlaneGeometry(1, 1);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec2 vUv;
        void main() {
          float r = length(vUv * 2.0 - 1.0);
          float a = (1.0 - smoothstep(0.15, 1.0, r)) * 0.44;
          gl_FragColor = vec4(0.03, 0.04, 0.08, a);
        }`,
    });
    this.shadowMesh = new THREE.InstancedMesh(shadowGeo, shadowMat, this.shadowMax);
    this.shadowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shadowMesh.renderOrder = 1;
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.count = 0;
    scene.add(this.shadowMesh);

    // 4. Pre-allocate 8 crisp boss ground telegraphs (high-contrast crimson + underlay!)
    for (let i = 0; i < 8; i++) {
      const group = new THREE.Group();
      const base = new THREE.Mesh(
        new THREE.CircleGeometry(1, 32),
        new THREE.MeshBasicMaterial({
          color: 0x1e050f,
          transparent: true,
          opacity: 0.48,
          depthWrite: false,
        }),
      );
      base.rotation.x = -Math.PI / 2;
      base.position.y = 0.06;
      base.renderOrder = 6;

      const fill = new THREE.Mesh(
        new THREE.CircleGeometry(1, 32),
        new THREE.MeshBasicMaterial({
          color: 0xff2644,
          transparent: true,
          opacity: 0.45,
          depthWrite: false,
        }),
      );
      fill.rotation.x = -Math.PI / 2;
      fill.position.y = 0.07;
      fill.renderOrder = 7;

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.92, 1.0, 32),
        new THREE.MeshBasicMaterial({
          color: 0xffd28a,
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.08;
      ring.renderOrder = 8;

      group.add(base, fill, ring);
      group.visible = false;
      scene.add(group);
      this.telegraphs.push({ group, fill, ring, age: 0, duration: 1, radius: 2, active: false });
    }
  }

  private createAtlasMaterial(colorHex: number, tileIndex: number, additive: boolean): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.atlasTex },
        uColor: { value: new THREE.Color(colorHex) },
        uTile: { value: new THREE.Vector2(tileIndex % 4, 3 - Math.floor(tileIndex / 4)) },
        uAlpha: { value: 1.0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform sampler2D uMap;
        uniform vec3 uColor;
        uniform vec2 uTile;
        uniform float uAlpha;
        varying vec2 vUv;
        void main() {
          vec2 uv = (uTile + vUv) * 0.25;
          float mask = texture2D(uMap, uv).a;
          float a = mask * uAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(uColor * (1.15 + mask * 0.45), a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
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
    rotY?: number;
    spin?: number;
    flat?: boolean;
    additive?: boolean;
  }): void {
    const slot = this.sprites[this.spriteCursor];
    this.spriteCursor = (this.spriteCursor + 1) % this.sprites.length;

    slot.active = true;
    slot.age = 0;
    slot.life = opts.life;
    slot.vx = opts.vx ?? 0;
    slot.vy = opts.vy ?? 0;
    slot.vz = opts.vz ?? 0;
    slot.startScale = opts.startScale;
    slot.endScale = opts.endScale;
    slot.spin = opts.spin ?? 0;
    slot.flat = Boolean(opts.flat);

    slot.mat.uniforms.uColor.value.setHex(opts.color);
    slot.mat.uniforms.uTile.value.set(opts.tile % 4, 3 - Math.floor(opts.tile / 4));
    slot.mat.uniforms.uAlpha.value = 1;
    slot.mat.blending = (opts.additive ?? true) ? THREE.AdditiveBlending : THREE.NormalBlending;

    slot.mesh.position.set(opts.x, opts.y, opts.z);
    slot.mesh.scale.setScalar(opts.startScale);
    if (slot.flat) {
      slot.mesh.rotation.set(-Math.PI / 2, 0, opts.rotY ?? 0);
    } else {
      slot.mesh.rotation.set(0, 0, opts.rotY ?? 0);
    }
    slot.mesh.visible = true;
  }

  /** Crisp 3D horizontal sword slash crescent! */
  public emitSlashArc(x: number, z: number, facingAngle: number, radius: number, color: number): void {
    this.spawnSprite({
      tile: VFX_TILE.SLASH,
      x: x + Math.sin(facingAngle) * (radius * 0.42),
      y: 1.05,
      z: z + Math.cos(facingAngle) * (radius * 0.42),
      color,
      startScale: radius * 1.45,
      endScale: radius * 1.95,
      life: 0.22,
      rotY: facingAngle - Math.PI * 0.5,
      spin: 2.2,
      flat: true,
    });
    // Crisp impact spark flare at blade tip
    this.spawnSprite({
      tile: VFX_TILE.STAR,
      x: x + Math.sin(facingAngle) * (radius * 0.8),
      y: 1.1,
      z: z + Math.cos(facingAngle) * (radius * 0.8),
      color: 0xfff4c2,
      startScale: 0.9,
      endScale: 0.2,
      life: 0.18,
      spin: 5,
    });
  }

  /** Hit starburst + radial shockwave ring on melee/arrow/spell impact! */
  public emitHitImpact(x: number, y: number, z: number, color: number, crit = false): void {
    this.spawnSprite({
      tile: crit ? VFX_TILE.MAGIC_STAR : VFX_TILE.STAR,
      x,
      y,
      z,
      color: crit ? 0xffe666 : color,
      startScale: crit ? 1.7 : 1.05,
      endScale: crit ? 2.5 : 1.45,
      life: crit ? 0.26 : 0.18,
      spin: crit ? 6 : 3,
    });
    if (crit) {
      this.spawnSprite({
        tile: VFX_TILE.RING,
        x,
        y: 0.14,
        z,
        color: 0xffcc44,
        startScale: 0.5,
        endScale: 2.6,
        life: 0.28,
        flat: true,
      });
    }
  }

  /** AoE Nova / Corpse Explosion / Frost Nova / Meteor Blast! */
  public emitNova(x: number, z: number, radius: number, color: number, innerColor = 0xffffff): void {
    this.spawnSprite({
      tile: VFX_TILE.RING,
      x,
      y: 0.14,
      z,
      color,
      startScale: 0.6,
      endScale: radius * 2.1,
      life: 0.36,
      flat: true,
    });
    this.spawnSprite({
      tile: VFX_TILE.RUNE,
      x,
      y: 0.12,
      z,
      color: innerColor,
      startScale: radius * 1.4,
      endScale: radius * 1.8,
      life: 0.42,
      spin: 2.4,
      flat: true,
    });
    this.spawnSprite({
      tile: VFX_TILE.SCORCH,
      x,
      y: 0.95,
      z,
      color,
      startScale: radius * 0.85,
      endScale: radius * 1.4,
      life: 0.32,
      vy: 1.2,
    });
  }

  /** Visible 3D lightning ribbon connecting two points (works cleanly on mobile WebGL2!). */
  public emitLightningRibbon(
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    color = 0x70e8ff,
  ): void {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.max(0.2, Math.hypot(dx, dz));
    const mat = this.createAtlasMaterial(color, VFX_TILE.LIGHTNING, true);
    const mesh = new THREE.Mesh(this.quadGeo, mat);
    mesh.position.set((x1 + x2) * 0.5, 1.15, (z1 + z2) * 0.5);
    mesh.scale.set(0.85, len * 1.05, 1);
    mesh.rotation.set(-Math.PI / 2, 0, Math.atan2(dx, dz));
    mesh.renderOrder = 11;
    this.scene.add(mesh);
    this.bolts.push({ mesh, age: 0, life: 0.2 });
  }

  /** Ballistic wood/pottery/bone/gold shatter fountain! */
  public emitDebrisBurst(
    x: number,
    z: number,
    count: number,
    colorHex: number,
    kind: 'wood' | 'pottery' | 'bone' | 'gold' | 'spark',
  ): void {
    this.tmpColor.setHex(colorHex);
    for (let i = 0; i < count; i++) {
      const slot = this.debris[this.debrisCursor];
      this.debrisCursor = (this.debrisCursor + 1) % this.debrisMax;
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.2 + Math.random() * 4.4;
      slot.active = true;
      slot.age = 0;
      slot.life = kind === 'gold' ? 0.95 : 0.72 + Math.random() * 0.3;
      slot.x = x + Math.cos(ang) * 0.25;
      slot.y = 0.55 + Math.random() * 0.5;
      slot.z = z + Math.sin(ang) * 0.25;
      slot.vx = Math.cos(ang) * spd;
      slot.vy = 3.6 + Math.random() * 3.8;
      slot.vz = Math.sin(ang) * spd;
      slot.rx = Math.random() * 6;
      slot.ry = Math.random() * 6;
      slot.rz = Math.random() * 6;
      slot.vrx = (Math.random() - 0.5) * 14;
      slot.vry = (Math.random() - 0.5) * 14;
      slot.color.copy(this.tmpColor);
      if (kind === 'wood') {
        slot.scaleX = 1.6;
        slot.scaleY = 0.45;
        slot.scaleZ = 0.55;
      } else if (kind === 'gold') {
        slot.scaleX = 0.85;
        slot.scaleY = 0.26;
        slot.scaleZ = 0.85;
      } else if (kind === 'bone') {
        slot.scaleX = 1.3;
        slot.scaleY = 0.42;
        slot.scaleZ = 0.42;
      } else {
        slot.scaleX = 0.9;
        slot.scaleY = 0.6;
        slot.scaleZ = 0.9;
      }
    }
  }

  /** Spawns a crisp ground telegraph ring for boss slams. */
  public spawnTelegraph(x: number, z: number, radius: number, duration: number): void {
    const slot = this.telegraphs.find((t) => !t.active) ?? this.telegraphs[0];
    slot.active = true;
    slot.age = 0;
    slot.duration = duration;
    slot.radius = radius;
    slot.group.position.set(x, 0, z);
    slot.group.scale.setScalar(radius);
    slot.fill.scale.setScalar(0.05);
    slot.group.visible = true;
  }

  /** Creates a Diablo 2 vertical rarity loot beam + glowing ground halo! */
  public createLootBeam(x: number, z: number, colorHex: number, tall = false): LootBeamHandle {
    const group = new THREE.Group();
    group.position.set(x, 0, z);

    const beamH = tall ? 5.6 : 3.8;
    const beamMat = this.createAtlasMaterial(colorHex, VFX_TILE.BEAM, true);
    beamMat.uniforms.uAlpha.value = tall ? 0.92 : 0.72;

    const p1 = new THREE.Mesh(this.quadGeo, beamMat);
    p1.scale.set(tall ? 1.5 : 1.05, beamH, 1);
    p1.position.y = beamH * 0.48;
    p1.renderOrder = 9;

    const p2 = p1.clone();
    p2.rotation.y = Math.PI / 2;

    const haloMat = this.createAtlasMaterial(colorHex, VFX_TILE.RING, true);
    haloMat.uniforms.uAlpha.value = 0.85;
    const halo = new THREE.Mesh(this.quadGeo, haloMat);
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.08;
    halo.scale.setScalar(tall ? 1.9 : 1.35);
    halo.renderOrder = 8;

    group.add(p1, p2, halo);
    this.scene.add(group);

    return {
      group,
      x,
      z,
      dispose: () => {
        this.scene.remove(group);
        beamMat.dispose();
        haloMat.dispose();
      },
    };
  }

  /** Updates the pooled ground blob shadows for all active characters in 1 draw call. */
  public syncBlobShadows(entries: Array<{ x: number; z: number; scale: number }>): void {
    const count = Math.min(entries.length, this.shadowMax);
    for (let i = 0; i < count; i++) {
      const e = entries[i];
      this.dummy.position.set(e.x, 0.035, e.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(e.scale);
      this.dummy.updateMatrix();
      this.shadowMesh.setMatrixAt(i, this.dummy.matrix);
    }
    this.shadowMesh.count = count;
    this.shadowMesh.instanceMatrix.needsUpdate = true;
  }

  public update(dt: number, camera: THREE.Camera): void {
    // 1. Atlas sprite effects
    for (const s of this.sprites) {
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      const t = s.age / s.life;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y += s.vy * dt;
      s.mesh.position.z += s.vz * dt;
      const sc = THREE.MathUtils.lerp(s.startScale, s.endScale, 1 - (1 - t) * (1 - t));
      s.mesh.scale.setScalar(sc);
      if (s.flat) {
        s.mesh.rotation.z += s.spin * dt;
      } else {
        s.mesh.quaternion.copy(camera.quaternion);
        s.mesh.rotateZ(s.spin * s.age);
      }
      s.mat.uniforms.uAlpha.value = Math.sin(Math.min(1, t * 4) * Math.PI * 0.5) * (1 - t * t);
    }

    // 2. Chain lightning ribbons
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.age += dt;
      if (b.age >= b.life) {
        this.scene.remove(b.mesh);
        (b.mesh.material as THREE.Material).dispose();
        this.bolts.splice(i, 1);
      } else {
        const mat = b.mesh.material as THREE.ShaderMaterial;
        mat.uniforms.uAlpha.value = 1 - b.age / b.life;
      }
    }

    // 3. Ballistic debris & gold coins
    let visibleDebris = 0;
    for (let i = 0; i < this.debrisMax; i++) {
      const c = this.debris[i];
      if (!c.active) continue;
      c.age += dt;
      if (c.age >= c.life) {
        c.active = false;
        continue;
      }
      c.vy -= 18 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;
      if (c.y < 0.08) {
        c.y = 0.08;
        c.vy = Math.abs(c.vy) * 0.42;
        c.vx *= 0.72;
        c.vz *= 0.72;
      }
      c.rx += c.vrx * dt;
      c.ry += c.vry * dt;
      const fade = 1 - Math.max(0, (c.age / c.life - 0.65) / 0.35);
      this.dummy.position.set(c.x, c.y, c.z);
      this.dummy.rotation.set(c.rx, c.ry, c.rz);
      this.dummy.scale.set(c.scaleX * fade, c.scaleY * fade, c.scaleZ * fade);
      this.dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(visibleDebris, this.dummy.matrix);
      this.debrisMesh.setColorAt(visibleDebris, c.color);
      visibleDebris++;
    }
    this.debrisMesh.count = visibleDebris;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;

    // 4. Boss telegraphs
    for (const tg of this.telegraphs) {
      if (!tg.active) continue;
      tg.age += dt;
      if (tg.age >= tg.duration) {
        tg.active = false;
        tg.group.visible = false;
        continue;
      }
      const p = tg.age / tg.duration;
      tg.fill.scale.setScalar(Math.max(0.05, p));
      const flash = p > 0.75 ? 0.5 + 0.5 * Math.sin(tg.age * 45) : 0;
      (tg.ring.material as THREE.MeshBasicMaterial).color.setHex(flash > 0.5 ? 0xffffff : 0xffd28a);
    }
  }
}
