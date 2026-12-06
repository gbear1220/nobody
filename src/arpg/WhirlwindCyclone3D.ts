import * as THREE from 'three';
import type { ArpgVfx } from './ArpgVfx';

export interface WhirlwindMutationVisuals {
  /** Sum of all socketed Essence ranks (0 = Stage 0 raw dual-axe spin -> 12+ = full storm lord!) */
  evolutionPower: number;
  radiusMult: number;
  spinRateMult: number;
  lightning: boolean;
  flameTrail: boolean;
  frost: boolean;
  gravity: boolean;
  boneDaggers: boolean;
  ironBulwark: boolean;
  bloodLeech: boolean;
  windstrider: boolean;
  shatterSteel: boolean;
  baseWeaponHex: number;
}

interface OrbitShard {
  angle: number;
  heightNorm: number;
  riseSpeed: number;
  radialOff: number;
  tumbleX: number;
  scale: number;
}

interface FlameDecal {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  x: number;
  z: number;
}

function buildTornadoConeGeo(
  topR: number,
  botR: number,
  height: number,
  radialSegs: number,
  heightSegs: number,
  flarePow: number,
  rippleAmp: number,
): THREE.CylinderGeometry {
  const geo = new THREE.CylinderGeometry(topR, botR, height, radialSegs, heightSegs, true);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = (y + height * 0.5) / height;
    const theta = Math.atan2(z, x);
    const targetR =
      botR + (topR - botR) * Math.pow(ny, flarePow) + Math.sin(theta * 3 + ny * 5.2) * rippleAmp * ny;
    const curR = Math.hypot(x, z) || 1;
    const k = targetR / curR;
    pos.setXYZ(i, x * k, y + height * 0.5, z * k);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function buildPolarSlashRing(innerR: number, outerR: number, segs = 40): THREE.RingGeometry {
  const geo = new THREE.RingGeometry(innerR, outerR, segs, 1);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const u = (Math.atan2(z, x) + Math.PI) / (Math.PI * 2);
    const v = THREE.MathUtils.clamp((r - innerR) / (outerR - innerR), 0, 1);
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * True Diablo 2-Style 5-Layer 3D Volumetric Tornado Whirlwind!
 *  Layer 1: Sculpted concave outer tornado funnel with independent scrolling wind-streak UV + clamped vertical alpha mask
 *  Layer 2: Counter-rotating inner high-speed wind-blade cone for real 3D volumetric parallax
 *  Layer 3: 3 tilted gyroscopic orbital slash-arc rings at staggered heights
 *  Layer 4: Ground suction dust spiral (NormalBlending) + outer wind-shear glow ring (AdditiveBlending)
 *  Layer 5: 42 helical orbiting bone shards & elemental sparks (InstancedMesh)
 *  Plus real-time visual mutations for Lightning, Flame Trail decals, Frost Mist, Gravity Suction, Iron Bulwark & Orbiting Bone Daggers!
 */
export class WhirlwindCyclone3D {
  private readonly root = new THREE.Group();
  private readonly outerFunnel: THREE.Mesh;
  private readonly outerMat: THREE.MeshBasicMaterial;
  private readonly outerWindTex: THREE.CanvasTexture;

  private readonly innerCore: THREE.Mesh;
  private readonly innerMat: THREE.MeshBasicMaterial;
  private readonly innerBladeTex: THREE.CanvasTexture;

  private readonly slashPivots: THREE.Group[] = [];
  private readonly slashMeshes: THREE.Mesh[] = [];
  private readonly slashMats: THREE.MeshBasicMaterial[] = [];

  private readonly groundDust: THREE.Mesh;
  private readonly groundDustMat: THREE.MeshBasicMaterial;
  private readonly groundShear: THREE.Mesh;
  private readonly groundShearMat: THREE.MeshBasicMaterial;

  private readonly shardsMesh: THREE.InstancedMesh;
  private readonly shards: OrbitShard[] = [];
  private readonly daggerOrbitGroup = new THREE.Group();
  private readonly shieldOrbitGroup = new THREE.Group();
  private readonly frostMistGroup = new THREE.Group();
  private readonly cycloneLight: THREE.PointLight;

  private readonly flameDecals: FlameDecal[] = [];
  private flameDecalCursor = 0;
  private lastFlameX = 9999;
  private lastFlameZ = 9999;

  private readonly dummy = new THREE.Object3D();
  private readonly tmpColA = new THREE.Color();
  private readonly tmpColB = new THREE.Color();

  private chargeEnvelope = 0;
  private currentScale = 1;
  private time = 0;
  private arcTimer = 0;
  private gravityPulseTimer = 0;

  constructor(scene: THREE.Scene) {
    this.root.visible = false;
    scene.add(this.root);

    const alphaMask = this.createFunnelAlphaMask();
    this.outerWindTex = this.createWindStreakTexture(false);
    this.innerBladeTex = this.createWindStreakTexture(true);
    const slashArcTex = this.createSlashArcTexture();
    const suctionTex = this.createSuctionSpiralTexture();
    const magmaTex = this.createMagmaDecalTexture();

    // Layer 1: Outer Inverted Tornado Funnel
    this.outerMat = new THREE.MeshBasicMaterial({
      map: this.outerWindTex,
      alphaMap: alphaMask,
      color: 0xd8d0c0,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.outerFunnel = new THREE.Mesh(buildTornadoConeGeo(2.35, 0.64, 2.55, 28, 8, 1.38, 0.08), this.outerMat);
    this.outerFunnel.position.y = 0.08;
    this.outerFunnel.renderOrder = 11;
    this.root.add(this.outerFunnel);

    // Layer 2: Inner Counter-Rotating Wind-Blade Cone
    this.innerMat = new THREE.MeshBasicMaterial({
      map: this.innerBladeTex,
      alphaMap: alphaMask,
      color: 0xffe4b0,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.innerCore = new THREE.Mesh(buildTornadoConeGeo(1.48, 0.42, 2.25, 24, 6, 1.18, 0.04), this.innerMat);
    this.innerCore.position.y = 0.1;
    this.innerCore.renderOrder = 11;
    this.root.add(this.innerCore);

    // Layer 3: 3 Tilted Gyroscopic Orbital Slash Rings
    const ringSpecs = [
      { inR: 1.05, outR: 1.95, y: 0.62, rx: 0.24, rz: -0.18, col: 0xfff0cc },
      { inR: 1.35, outR: 2.48, y: 1.18, rx: -0.2, rz: 0.26, col: 0xffc978 },
      { inR: 1.65, outR: 2.82, y: 1.78, rx: 0.3, rz: 0.16, col: 0xd8c8a8 },
    ];
    for (const rs of ringSpecs) {
      const pivot = new THREE.Group();
      pivot.position.y = rs.y;
      pivot.rotation.set(rs.rx, 0, rs.rz);
      const mat = new THREE.MeshBasicMaterial({
        map: slashArcTex,
        color: rs.col,
        transparent: true,
        opacity: 0.86,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(buildPolarSlashRing(rs.inR, rs.outR, 40), mat);
      mesh.renderOrder = 12;
      pivot.add(mesh);
      this.root.add(pivot);
      this.slashPivots.push(pivot);
      this.slashMeshes.push(mesh);
      this.slashMats.push(mat);
    }

    // Layer 4: Ground Suction Dust Vortex + Outer Wind Shear Ring
    const dustGeo = new THREE.PlaneGeometry(5.2, 5.2);
    dustGeo.rotateX(-Math.PI / 2);
    this.groundDustMat = new THREE.MeshBasicMaterial({
      map: suctionTex,
      color: 0xb8a68a,
      transparent: true,
      opacity: 0.5,
      blending: THREE.NormalBlending,
      depthWrite: false,
    });
    this.groundDust = new THREE.Mesh(dustGeo, this.groundDustMat);
    this.groundDust.position.y = 0.06;
    this.groundDust.renderOrder = 10;
    this.root.add(this.groundDust);

    const shearGeo = new THREE.PlaneGeometry(5.9, 5.9);
    shearGeo.rotateX(-Math.PI / 2);
    this.groundShearMat = new THREE.MeshBasicMaterial({
      map: suctionTex,
      color: 0xffe2a8,
      transparent: true,
      opacity: 0.38,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.groundShear = new THREE.Mesh(shearGeo, this.groundShearMat);
    this.groundShear.position.y = 0.09;
    this.groundShear.renderOrder = 10;
    this.root.add(this.groundShear);

    // Layer 5: 42 Helical Orbiting Bone Shards & Elemental Sparks
    const shardGeo = new THREE.OctahedronGeometry(0.11, 0);
    shardGeo.scale(0.55, 1.85, 0.45);
    const shardMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.shardsMesh = new THREE.InstancedMesh(shardGeo, shardMat, 42);
    this.shardsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shardsMesh.frustumCulled = false;
    this.shardsMesh.renderOrder = 12;
    this.root.add(this.shardsMesh);

    for (let i = 0; i < 42; i++) {
      this.shards.push({
        angle: (i / 42) * Math.PI * 2 + Math.random() * 0.5,
        heightNorm: Math.random(),
        riseSpeed: 0.52 + Math.random() * 0.5,
        radialOff: (Math.random() - 0.5) * 0.35,
        tumbleX: Math.random() * Math.PI * 2,
        scale: 0.65 + Math.random() * 0.65,
      });
      this.shardsMesh.setColorAt(i, new THREE.Color(0xefe6d2));
    }

    // Mutation Sub-Visual A: Orbiting 3D Bone Daggers (visible when 'blade_hail' is socketed!)
    const daggerGeo = new THREE.ConeGeometry(0.085, 0.55, 5);
    daggerGeo.rotateX(Math.PI / 2);
    const daggerMat = new THREE.MeshBasicMaterial({ color: 0xf4ecd6, toneMapped: false });
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const d = new THREE.Mesh(daggerGeo, daggerMat);
      d.position.set(Math.cos(ang) * 2.05, 1.08, Math.sin(ang) * 2.05);
      d.rotation.y = -ang;
      this.daggerOrbitGroup.add(d);
    }
    this.daggerOrbitGroup.visible = false;
    this.root.add(this.daggerOrbitGroup);

    // Mutation Sub-Visual B: Iron Bulwark Orbiting Shield Plates
    const plateGeo = new THREE.BoxGeometry(0.46, 0.62, 0.08);
    const plateMat = new THREE.MeshBasicMaterial({
      color: 0xe6b85c,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2;
      const p = new THREE.Mesh(plateGeo, plateMat);
      p.position.set(Math.cos(ang) * 1.95, 1.0, Math.sin(ang) * 1.95);
      p.rotation.y = -ang + Math.PI / 2;
      this.shieldOrbitGroup.add(p);
    }
    this.shieldOrbitGroup.visible = false;
    this.root.add(this.shieldOrbitGroup);

    // Mutation Sub-Visual C: Orbiting Frost Mist Ring
    const frostGeo = new THREE.PlaneGeometry(2.1, 2.1);
    frostGeo.rotateX(-Math.PI / 2);
    const frostMat = new THREE.MeshBasicMaterial({
      map: suctionTex,
      color: 0x8be6ff,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const fm = new THREE.Mesh(frostGeo, frostMat);
      fm.position.set(Math.cos(ang) * 2.1, 0.25 + (i % 3) * 0.14, Math.sin(ang) * 2.1);
      this.frostMistGroup.add(fm);
    }
    this.frostMistGroup.visible = false;
    this.root.add(this.frostMistGroup);

    // Dynamic Cyclone Elemental Light
    this.cycloneLight = new THREE.PointLight(0xffb85c, 0, 10.5, 1.5);
    this.cycloneLight.position.set(0, 1.6, 0);
    this.root.add(this.cycloneLight);

    // Mutation Sub-Visual D: 18-Slot Pooled World Flame Trail Decals ('inferno_wake')
    const decalGeo = new THREE.PlaneGeometry(2.8, 2.8);
    decalGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 18; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: magmaTex,
        color: 0xff5a18,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(decalGeo, mat);
      mesh.visible = false;
      mesh.position.y = 0.055;
      mesh.renderOrder = 9;
      scene.add(mesh);
      this.flameDecals.push({ mesh, mat, life: 0, maxLife: 2.6, x: 0, z: 0 });
    }
  }

  public getActiveFlamePatches(): Array<{ x: number; z: number; radius: number }> {
    const out: Array<{ x: number; z: number; radius: number }> = [];
    for (const d of this.flameDecals) {
      if (d.life > 0.2) out.push({ x: d.x, z: d.z, radius: 1.5 });
    }
    return out;
  }

  public update(
    dt: number,
    active: boolean,
    heroX: number,
    heroZ: number,
    vis: WhirlwindMutationVisuals,
    vfx: ArpgVfx,
  ): void {
    this.time += dt;

    // Update persistent world-space burning flame decals even after Whirlwind stops!
    for (let i = 0; i < this.flameDecals.length; i++) {
      const d = this.flameDecals[i];
      if (d.life <= 0) continue;
      d.life -= dt;
      if (d.life <= 0) {
        d.mesh.visible = false;
        continue;
      }
      const p = d.life / d.maxLife;
      d.mat.opacity = Math.min(0.75, p * 1.15);
      d.mesh.scale.setScalar(0.95 + (1 - p) * 0.25);
    }

    // Smooth spin-up / spin-down envelope
    if (active) {
      this.chargeEnvelope = Math.min(1, this.chargeEnvelope + dt * 9.0);
    } else {
      this.chargeEnvelope = Math.max(0, this.chargeEnvelope - dt * 6.8);
    }

    if (this.chargeEnvelope <= 0.01) {
      this.root.visible = false;
      this.cycloneLight.intensity = 0;
      return;
    }

    this.root.visible = true;
    this.root.position.set(heroX, 0, heroZ);

    const ease = 1 - Math.pow(1 - this.chargeEnvelope, 3);
    const power = Math.max(0, vis.evolutionPower);
    this.currentScale += (vis.radiusMult - this.currentScale) * Math.min(1, dt * 8);

    // Progressive Stage-0 -> Stage-4 visual scaling!
    // At power=0 (fresh start): ZERO funnel, ZERO rings, ZERO shards — ONLY subtle floor scuff dust around the fast-spinning dual-axe hero!
    const funnelProg = THREE.MathUtils.clamp((power - 4) / 6, 0, 1);
    const innerProg = THREE.MathUtils.clamp((power - 0.5) / 4.5, 0, 1);
    const xzScale = (0.38 + 0.62 * ease) * this.currentScale;
    const yScale = (0.42 + 0.58 * ease) * (0.68 + 0.32 * funnelProg) * (1 + (this.currentScale - 1) * 0.35);
    this.root.scale.set(xzScale, yScale, xzScale);

    // Choose layered elemental palette (Primary outer funnel + Secondary inner core!)
    let primaryHex = vis.baseWeaponHex;
    let secondaryHex = 0xefe8d8;
    if (vis.flameTrail) {
      primaryHex = 0xff5a1f;
      secondaryHex = vis.lightning ? 0x6ceeff : 0xffd86b;
    } else if (vis.frost) {
      primaryHex = 0x6ed4ff;
      secondaryHex = vis.lightning ? 0x9cf4ff : 0xe8fbff;
    } else if (vis.lightning) {
      primaryHex = 0x42a8ff;
      secondaryHex = 0x8ef5ff;
    } else if (vis.gravity) {
      primaryHex = 0x8e48ff;
      secondaryHex = 0xd9a8ff;
    } else if (vis.bloodLeech) {
      primaryHex = 0xd92638;
      secondaryHex = 0xff8a7a;
    } else if (vis.windstrider) {
      primaryHex = 0x72ebb0;
      secondaryHex = 0xd8fff0;
    } else if (vis.shatterSteel) {
      primaryHex = 0xd8e0ec;
      secondaryHex = 0xffffff;
    }

    // Layer 1: Outer Inverted Tornado Funnel (awakens gently at power >= 5, reaches full storm at power 10+!)
    this.outerFunnel.visible = power >= 5;
    if (this.outerFunnel.visible) {
      this.outerMat.color.setHex(primaryHex);
      this.outerMat.opacity = (0.22 + 0.38 * funnelProg) * ease;
      const fSc = 0.72 + 0.28 * funnelProg;
      this.outerFunnel.scale.set(fSc, 0.78 + 0.22 * funnelProg, fSc);
    }

    // Layer 2: Inner Counter-Rotating Wind-Wisp Core (awakens subtly at power >= 1!)
    this.innerCore.visible = power >= 1;
    if (this.innerCore.visible) {
      this.innerMat.color.setHex(secondaryHex);
      this.innerMat.opacity = (0.24 + 0.5 * innerProg) * ease;
      const iSc = 0.7 + 0.3 * innerProg;
      this.innerCore.scale.set(iSc, 0.62 + 0.38 * innerProg, iSc);
    }

    // Layer 3: Tilted Gyroscopic Orbital Slash Rings (1 ring at power >= 3, 2 at >= 5, 3 at >= 7!)
    const ringUnlockThresholds = [3, 5, 7];
    this.slashMats[0].color.setHex(vis.shatterSteel ? 0xffffff : 0xf2e8d2);
    this.slashMats[1].color.setHex(primaryHex);
    this.slashMats[2].color.setHex(secondaryHex);
    for (let i = 0; i < 3; i++) {
      const unlocked = power >= ringUnlockThresholds[i];
      this.slashPivots[i].visible = unlocked;
      if (unlocked) {
        const ringFade = THREE.MathUtils.clamp((power - ringUnlockThresholds[i] + 1) / 3, 0.45, 1);
        this.slashMats[i].opacity = 0.78 * ringFade * ease;
      }
    }

    // Layer 4: Subtle Foot-Scuff Ground Dust (Stage 0 = compact & faint, grows smoothly with power!)
    const dustScale = power === 0 ? 0.48 : 0.62 + 0.38 * Math.min(1, power / 8);
    this.groundDust.scale.setScalar(dustScale);
    this.groundDustMat.opacity = (power === 0 ? 0.22 : 0.32 + 0.22 * Math.min(1, power / 8)) * ease;

    // Ground Wind-Shear Glow Ring (ONLY appears once gravity pull is active OR power >= 4!)
    this.groundShear.visible = vis.gravity || power >= 4;
    if (this.groundShear.visible) {
      this.groundShearMat.color.setHex(vis.gravity ? 0xb878ff : primaryHex);
      this.groundShearMat.opacity = (vis.gravity ? 0.44 : 0.22 + 0.2 * funnelProg) * ease;
    }

    const spd = vis.spinRateMult;

    // Layer 1 & 2 animation
    if (this.outerFunnel.visible) {
      this.outerFunnel.rotation.y += dt * 9.5 * spd;
      this.outerWindTex.offset.x -= dt * 3.1 * spd;
      this.outerWindTex.offset.y += (vis.gravity ? 2.4 : -2.1) * dt * spd;
    }
    if (this.innerCore.visible) {
      this.innerCore.rotation.y -= dt * 15.0 * spd;
      this.innerBladeTex.offset.x += dt * 4.8 * spd;
      this.innerBladeTex.offset.y -= dt * 3.2 * spd;
    }

    // Layer 3 animation
    const ringSpins = [22.5, 27.0, -19.5];
    const precess = [3.0, -3.8, 2.4];
    for (let i = 0; i < 3; i++) {
      if (!this.slashPivots[i].visible) continue;
      this.slashMeshes[i].rotation.y += dt * ringSpins[i] * spd;
      this.slashPivots[i].rotation.y += dt * precess[i] * spd;
    }

    // Layer 4 animation
    this.groundDust.rotation.y += dt * 14.5 * spd;
    if (this.groundShear.visible) {
      this.groundShear.rotation.y += dt * (vis.gravity ? -20.0 : 18.0) * spd;
      if (vis.gravity) {
        const imp = 1.48 - ((this.time * 2.3) % 1) * 0.95;
        this.groundShear.scale.setScalar(imp);
      } else {
        this.groundShear.scale.setScalar(0.82 + 0.18 * funnelProg + Math.sin(this.time * 14) * 0.05);
      }
    }

    // Layer 5: Helical Orbiting Shards (scales progressively from 0 at power < 6 up to 42 at power 12+!)
    const activeShardCount = power < 6 ? 0 : Math.min(42, (power - 5) * 6);
    this.shardsMesh.visible = activeShardCount > 0;
    if (activeShardCount > 0) {
      this.tmpColA.setHex(primaryHex);
      this.tmpColB.setHex(secondaryHex);
      for (let i = 0; i < this.shards.length; i++) {
        if (i >= activeShardCount) {
          this.dummy.position.set(0, -30, 0);
          this.dummy.scale.setScalar(0.001);
          this.dummy.updateMatrix();
          this.shardsMesh.setMatrixAt(i, this.dummy.matrix);
          continue;
        }
        const p = this.shards[i];
        p.heightNorm = (p.heightNorm + p.riseSpeed * dt * spd) % 1.0;
        const funnelR = 0.56 + 1.82 * Math.pow(p.heightNorm, 1.3) + p.radialOff;
        const omega = (10.5 + (1 - p.heightNorm) * 12.0) * spd;
        p.angle += omega * dt;
        const fade = Math.min(p.heightNorm / 0.14, (1 - p.heightNorm) / 0.18, 1);
        this.dummy.position.set(Math.cos(p.angle) * funnelR, 0.15 + p.heightNorm * 2.35, Math.sin(p.angle) * funnelR);
        this.dummy.rotation.set(p.tumbleX + this.time * 8, -p.angle, Math.PI * 0.35);
        this.dummy.scale.setScalar(p.scale * fade * ease);
        this.dummy.updateMatrix();
        this.shardsMesh.setMatrixAt(i, this.dummy.matrix);
        this.shardsMesh.setColorAt(i, i % 2 === 0 ? this.tmpColA : this.tmpColB);
      }
      this.shardsMesh.instanceMatrix.needsUpdate = true;
      if (this.shardsMesh.instanceColor) this.shardsMesh.instanceColor.needsUpdate = true;
    }

    // Toggle & spin per-Essence signature sub-visuals (immediate visual reward the moment you pick that Essence!)
    this.daggerOrbitGroup.visible = vis.boneDaggers;
    if (vis.boneDaggers) this.daggerOrbitGroup.rotation.y -= dt * 13.5 * spd;

    this.shieldOrbitGroup.visible = vis.ironBulwark;
    if (vis.ironBulwark) this.shieldOrbitGroup.rotation.y += dt * 6.5;

    this.frostMistGroup.visible = vis.frost;
    if (vis.frost) this.frostMistGroup.rotation.y -= dt * 5.2;

    // Cyclone Elemental Dynamic Light (0 at Stage 0 -> scales gently as elemental upgrades stack!)
    this.cycloneLight.color.setHex(primaryHex);
    const hasElement = vis.lightning || vis.flameTrail || vis.frost || vis.gravity || vis.bloodLeech;
    this.cycloneLight.intensity =
      power === 0 ? 0 : (hasElement ? 2.4 + 2.2 * funnelProg : 0.8 + 1.4 * funnelProg) * ease;

    // Lightning Funnel Arcs (crackling straight across the 3D tornado wall!)
    if (active && vis.lightning) {
      this.arcTimer -= dt;
      if (this.arcTimer <= 0) {
        this.arcTimer = 0.08;
        const a1 = Math.random() * Math.PI * 2;
        const ny1 = 0.15 + Math.random() * 0.7;
        const ny2 = Math.min(0.95, ny1 + 0.15 + Math.random() * 0.3);
        const r1 = (0.65 + 1.75 * ny1) * this.currentScale;
        const r2 = (0.65 + 1.75 * ny2) * this.currentScale;
        vfx.emitLightningRibbon(
          heroX + Math.cos(a1) * r1,
          0.15 + ny1 * 2.3,
          heroZ + Math.sin(a1) * r1,
          heroX + Math.cos(a1 + 1.2) * r2,
          0.15 + ny2 * 2.3,
          heroZ + Math.sin(a1 + 1.2) * r2,
          0x72eeff,
          0.11,
        );
      }
    }

    // Flame Trail Ground Decals (dropped as skeleton spins across the floor!)
    if (active && vis.flameTrail) {
      if (Math.hypot(heroX - this.lastFlameX, heroZ - this.lastFlameZ) >= 1.45) {
        this.lastFlameX = heroX;
        this.lastFlameZ = heroZ;
        const slot = this.flameDecals[this.flameDecalCursor];
        this.flameDecalCursor = (this.flameDecalCursor + 1) % this.flameDecals.length;
        slot.x = heroX;
        slot.z = heroZ;
        slot.life = slot.maxLife;
        slot.mesh.position.set(heroX, 0.055, heroZ);
        slot.mesh.rotation.y = Math.random() * Math.PI * 2;
        slot.mesh.visible = true;
      }
    }

    // Gravity Pull inward pulse ring
    if (active && vis.gravity) {
      this.gravityPulseTimer -= dt;
      if (this.gravityPulseTimer <= 0) {
        this.gravityPulseTimer = 0.22;
        vfx.emitPullVortex(heroX, heroZ, 2.8 * this.currentScale);
      }
    }
  }

  private createWindStreakTexture(isInnerBlade: boolean): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 512, 256);

    const count = isInnerBlade ? 26 : 38;
    const dy = isInnerBlade ? 256 : 128;
    for (let i = 0; i < count; i++) {
      const x0 = (i / count) * 512 + (Math.random() - 0.5) * 28;
      const y0 = Math.random() * 256;
      const lenFrac = 0.45 + Math.random() * 0.48;
      const dxSeg = 512 * lenFrac;
      const dySeg = dy * lenFrac;
      const outerW = isInnerBlade ? 7 + Math.random() * 6 : 14 + Math.random() * 10;
      const coreW = isInnerBlade ? 2.2 + Math.random() * 1.8 : 3.5 + Math.random() * 2.5;
      const alpha = isInnerBlade ? 0.82 : 0.56;

      // Wrap across S and T for 100% seamless scrolling!
      for (const ox of [-512, 0, 512]) {
        for (const oy of [-256, 0, 256]) {
          const sx = x0 + ox;
          const sy = y0 + oy;
          const ex = sx + dxSeg;
          const ey = sy - dySeg;
          const grad = ctx.createLinearGradient(sx, sy, ex, ey);
          grad.addColorStop(0, 'rgba(255,255,255,0)');
          grad.addColorStop(0.35, `rgba(255,255,255,${alpha})`);
          grad.addColorStop(0.7, `rgba(255,255,255,${(alpha * 0.85).toFixed(2)})`);
          grad.addColorStop(1, 'rgba(255,255,255,0)');

          ctx.strokeStyle = grad;
          ctx.lineCap = 'round';
          ctx.lineWidth = outerW;
          ctx.globalAlpha = 0.34;
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(ex, ey);
          ctx.stroke();

          ctx.lineWidth = coreW;
          ctx.globalAlpha = 0.92;
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(ex, ey);
          ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(isInnerBlade ? 3.0 : 2.0, isInnerBlade ? 1.0 : 1.15);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createFunnelAlphaMask(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0.0, '#000000');
    g.addColorStop(0.22, '#ffffff');
    g.addColorStop(0.78, '#ffffff');
    g.addColorStop(1.0, '#000000');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 16, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }

  private createSlashArcTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 64);

    for (const startU of [0, 128]) {
      for (let dx = 0; dx < 112; dx++) {
        const t = dx / 112;
        const head = t < 0.14 ? t / 0.14 : Math.pow(1 - (t - 0.14) / 0.86, 1.75);
        const x = (startU + dx) % 256;
        const g = ctx.createLinearGradient(x, 0, x, 64);
        g.addColorStop(0.0, 'rgba(255,255,255,0)');
        g.addColorStop(0.55, `rgba(255,255,255,${(head * 0.42).toFixed(3)})`);
        g.addColorStop(0.8, `rgba(255,255,255,${(head * 0.98).toFixed(3)})`);
        g.addColorStop(0.95, `rgba(255,255,255,${(head * 0.35).toFixed(3)})`);
        g.addColorStop(1.0, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x, 0, 1.5, 64);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createSuctionSpiralTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);
    ctx.save();
    ctx.translate(128, 128);
    ctx.lineCap = 'round';

    for (let arm = 0; arm < 6; arm++) {
      const baseA = (arm / 6) * Math.PI * 2;
      for (let step = 0; step < 36; step++) {
        const t0 = step / 36;
        const t1 = (step + 1) / 36;
        const a0 = baseA + t0 * 3.1;
        const a1 = baseA + t1 * 3.1;
        const r0 = 18 + t0 * 102;
        const r1 = 18 + t1 * 102;
        const env = Math.sin(t0 * Math.PI);
        ctx.strokeStyle = `rgba(255,255,255,${(env * 0.62).toFixed(3)})`;
        ctx.lineWidth = 2 + env * 11;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a0) * r0, Math.sin(a0) * r0);
        ctx.lineTo(Math.cos(a1) * r1, Math.sin(a1) * r1);
        ctx.stroke();
      }
    }
    ctx.restore();

    ctx.globalCompositeOperation = 'destination-in';
    const mask = ctx.createRadialGradient(128, 128, 14, 128, 128, 124);
    mask.addColorStop(0.0, 'rgba(255,255,255,0)');
    mask.addColorStop(0.28, 'rgba(255,255,255,1)');
    mask.addColorStop(0.75, 'rgba(255,255,255,1)');
    mask.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, 256, 256);
    ctx.globalCompositeOperation = 'source-over';

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createMagmaDecalTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    g.addColorStop(0, 'rgba(255, 224, 120, 0.95)');
    g.addColorStop(0.38, 'rgba(255, 92, 24, 0.72)');
    g.addColorStop(0.75, 'rgba(155, 24, 10, 0.28)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
}
