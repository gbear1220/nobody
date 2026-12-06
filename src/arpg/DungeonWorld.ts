import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CatacombMap, DestructibleSpec, MapPortalSpec } from './DungeonMap';

export interface ActiveDestructible extends DestructibleSpec {
  mesh: THREE.Object3D;
  alive: boolean;
  hitFlash: number;
}

interface PortalVisual {
  spec: MapPortalSpec;
  group: THREE.Group;
  innerRing: THREE.Mesh;
  outerRing: THREE.Mesh;
  beam: THREE.Mesh;
  halo: THREE.Sprite;
  unlocked: boolean;
}

interface TorchFlame {
  mesh: THREE.Sprite;
  baseY: number;
  phase: number;
  baseScale: number;
}

interface MistPatch {
  mesh: THREE.Mesh;
  baseX: number;
  baseZ: number;
  speed: number;
  phase: number;
}

const MAX_TORCH_LIGHTS = 6;

/**
 * 100% 3D KayKit Dungeon Remastered 1.1 World Renderer:
 * - ZERO flat 2D canvas floor planes! Every walkable tile is an instanced 3D KayKit floor tile.
 * - Sub-floor abyss plane sits beneath iron floor grates for dramatic depth.
 * - Live flickering 3D torch flames + pooled warm PointLights tracking nearest torches.
 * - Interactive destructible meshes supporting direct left-click raycast & hit-squash feedback.
 */
export class DungeonWorld {
  private readonly loader = new GLTFLoader();
  private readonly templateCache = new Map<string, THREE.Group>();
  private readonly root = new THREE.Group();
  private readonly torchLights: THREE.PointLight[] = [];
  private readonly torchFlames: TorchFlame[] = [];
  private readonly mistPatches: MistPatch[] = [];
  private readonly portalVisuals: PortalVisual[] = [];
  private readonly dustPoints: THREE.Points;

  public map!: CatacombMap;
  public destructibles: ActiveDestructible[] = [];
  public readonly floorClickPlane: THREE.Mesh;

  private flameTexture: THREE.CanvasTexture;
  private mistTexture: THREE.CanvasTexture;
  private time = 0;

  constructor(scene: THREE.Scene) {
    this.root.name = 'CatacombWorld';
    scene.add(this.root);

    this.flameTexture = this.createFlameTexture();
    this.mistTexture = this.createMistTexture();

    // Invisible mathematical ground plane at y=0 strictly for instant 0-cost mouse click raycasting!
    this.floorClickPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(280, 280),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.floorClickPlane.rotation.x = -Math.PI / 2;
    this.floorClickPlane.position.y = 0;
    scene.add(this.floorClickPlane);

    // Pooled warm dynamic dungeon torch lights (tight golden Diablo-1 wall pools!)
    for (let i = 0; i < MAX_TORCH_LIGHTS; i++) {
      const pl = new THREE.PointLight(0xff8430, 0, 12.5, 1.52);
      pl.castShadow = false;
      scene.add(pl);
      this.torchLights.push(pl);
    }

    // Subtle atmospheric floating dungeon dust motes & ember specks
    const count = 90;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 58;
      pos[i * 3 + 1] = 0.5 + Math.random() * 4.5;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 58;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const dustMat = new THREE.PointsMaterial({
      color: 0xffcfa0,
      size: 0.14,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.dustPoints = new THREE.Points(dustGeo, dustMat);
    scene.add(this.dustPoints);
  }

  private createMistTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 256);
    const blobs = [
      [128, 128, 120, 0.34],
      [96, 118, 78, 0.24],
      [158, 138, 84, 0.24],
      [120, 152, 72, 0.2],
    ];
    for (const [bx, by, br, alpha] of blobs) {
      const g = ctx.createRadialGradient(bx, by, 4, bx, by, br);
      g.addColorStop(0, `rgba(148, 174, 212, ${alpha})`);
      g.addColorStop(0.55, `rgba(110, 132, 168, ${(alpha * 0.45).toFixed(2)})`);
      g.addColorStop(1, 'rgba(65, 80, 110, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 256, 256);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createFlameTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 38, 2, 32, 32, 28);
    g.addColorStop(0.0, 'rgba(255, 252, 220, 1.0)');
    g.addColorStop(0.28, 'rgba(255, 175, 58, 0.92)');
    g.addColorStop(0.62, 'rgba(230, 74, 18, 0.45)');
    g.addColorStop(1.0, 'rgba(180, 30, 0, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private async loadTemplate(assetRelPath: string): Promise<THREE.Group | null> {
    const cached = this.templateCache.get(assetRelPath);
    if (cached) return cached;
    try {
      const gltf = await this.loader.loadAsync(`/assets/arpg/${assetRelPath}`);
      gltf.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.receiveShadow = true;
          if (obj.material instanceof THREE.MeshStandardMaterial) {
            obj.material.side = THREE.FrontSide;
            obj.material.roughness = Math.max(0.68, obj.material.roughness);
            obj.material.metalness = Math.min(0.18, obj.material.metalness);
          }
        }
      });
      this.templateCache.set(assetRelPath, gltf.scene);
      return gltf.scene;
    } catch {
      return null;
    }
  }

  public async loadMap(map: CatacombMap): Promise<void> {
    this.clear();
    this.map = map;

    // Deep pitch-black gothic abyss pit floor far below the iron floor grates
    const abyss = new THREE.Mesh(
      new THREE.PlaneGeometry(260, 260),
      new THREE.MeshBasicMaterial({ color: map.lighting?.bgHex ?? 0x030306 }),
    );
    abyss.rotation.x = -Math.PI / 2;
    abyss.position.y = -1.25;
    this.root.add(abyss);

    // Preload all unique GLTF/GLB assets used in this dungeon in parallel
    const uniqueAssets = new Set<string>();
    for (const f of map.floors) uniqueAssets.add(f.asset);
    for (const p of map.props) uniqueAssets.add(p.asset);
    for (const d of map.destructibles) uniqueAssets.add(d.asset);
    await Promise.all(Array.from(uniqueAssets).map((a) => this.loadTemplate(a)));

    // 1. Place 100% Real 3D KayKit Floor Tiles (batched by InstancedMesh when single-mesh, else cloned!)
    const floorGroups = new Map<string, typeof map.floors>();
    for (const f of map.floors) {
      let arr = floorGroups.get(f.asset);
      if (!arr) {
        arr = [];
        floorGroups.set(f.asset, arr);
      }
      arr.push(f);
    }

    const dummy = new THREE.Object3D();
    for (const [asset, list] of floorGroups.entries()) {
      const tpl = this.templateCache.get(asset);
      if (!tpl) continue;

      // Extract meshes inside template for crisp GPU instancing
      const childMeshes: THREE.Mesh[] = [];
      tpl.updateMatrixWorld(true);
      tpl.traverse((o) => {
        if (o instanceof THREE.Mesh) childMeshes.push(o);
      });

      if (childMeshes.length === 1) {
        const src = childMeshes[0];
        const inst = new THREE.InstancedMesh(src.geometry, src.material, list.length);
        inst.receiveShadow = true;
        inst.castShadow = false;
        const localMat = src.matrixWorld;
        const m = new THREE.Matrix4();
        for (let i = 0; i < list.length; i++) {
          const f = list[i];
          // Shift y=-0.05 so KayKit tile top (+0.05) sits at exact world y=0.00!
          dummy.position.set(f.x, -0.05, f.z);
          dummy.rotation.set(0, f.rotY, 0);
          dummy.scale.setScalar(1.0);
          dummy.updateMatrix();
          m.multiplyMatrices(dummy.matrix, localMat);
          inst.setMatrixAt(i, m);
        }
        inst.instanceMatrix.needsUpdate = true;
        this.root.add(inst);
      } else {
        for (const f of list) {
          const tile = tpl.clone(true);
          tile.position.set(f.x, -0.05, f.z);
          tile.rotation.y = f.rotY;
          this.root.add(tile);
        }
      }
    }

    // 2. Place 3D Walls, Arches, Pillars, Torches, Banners, Trees & Furniture (InstancedMesh batched >= 4!)
    const propBuckets = new Map<string, { asset: string; castShadow: boolean; items: typeof map.props }>();
    for (const p of map.props) {
      const key = `${p.asset}::${p.castShadow ? 1 : 0}`;
      let bucket = propBuckets.get(key);
      if (!bucket) {
        bucket = { asset: p.asset, castShadow: Boolean(p.castShadow), items: [] };
        propBuckets.set(key, bucket);
      }
      bucket.items.push(p);
    }

    for (const bucket of propBuckets.values()) {
      const tpl = this.templateCache.get(bucket.asset);
      if (!tpl) continue;
      const childMeshes: THREE.Mesh[] = [];
      tpl.updateMatrixWorld(true);
      tpl.traverse((o) => {
        if (o instanceof THREE.Mesh) childMeshes.push(o);
      });

      if (childMeshes.length === 1 && bucket.items.length >= 4) {
        const src = childMeshes[0];
        const inst = new THREE.InstancedMesh(src.geometry, src.material, bucket.items.length);
        inst.receiveShadow = true;
        inst.castShadow = bucket.castShadow;
        const localMat = src.matrixWorld;
        const m = new THREE.Matrix4();
        for (let i = 0; i < bucket.items.length; i++) {
          const p = bucket.items[i];
          dummy.position.set(p.x, p.y, p.z);
          dummy.rotation.set(0, p.rotY, 0);
          dummy.scale.setScalar(p.scale);
          dummy.updateMatrix();
          m.multiplyMatrices(dummy.matrix, localMat);
          inst.setMatrixAt(i, m);
        }
        inst.instanceMatrix.needsUpdate = true;
        this.root.add(inst);
      } else {
        for (const p of bucket.items) {
          const obj = tpl.clone(true);
          obj.position.set(p.x, p.y, p.z);
          obj.rotation.y = p.rotY;
          obj.scale.setScalar(p.scale);
          if (bucket.castShadow) {
            obj.traverse((o) => {
              if (o instanceof THREE.Mesh) o.castShadow = true;
            });
          }
          this.root.add(obj);
        }
      }
    }

    // 3. Place Interactive Destructible Objects (clickable with LMB!)
    for (const d of map.destructibles) {
      const tpl = this.templateCache.get(d.asset);
      if (!tpl) continue;
      const obj = tpl.clone(true);
      obj.position.set(d.x, 0, d.z);
      obj.rotation.y = d.rotY;
      obj.scale.setScalar(d.scale);
      obj.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.userData.destructibleId = d.id;
        }
      });
      this.root.add(obj);
      this.destructibles.push({ ...d, mesh: obj, alive: true, hitFlash: 0 });
    }

    // 4. Spawn Live Flickering Fire Sprites on Wall Torches & Cauldrons!
    for (const t of map.torches) {
      if (!t.hasFlame) continue;
      const mat = new THREE.SpriteMaterial({
        map: this.flameTexture,
        color: t.color,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const spr = new THREE.Sprite(mat);
      const baseScale = t.color === 0xa05eff ? 1.35 : 0.95;
      spr.position.set(t.x, t.y, t.z);
      spr.scale.set(baseScale, baseScale * 1.35, 1);
      this.root.add(spr);
      this.torchFlames.push({
        mesh: spr,
        baseY: t.y,
        phase: Math.random() * Math.PI * 2,
        baseScale,
      });
    }

    // 5. Light-Reactive Low-Lying Subterranean Mist (capped density for large 36x36 maps!)
    const mistGeo = new THREE.PlaneGeometry(11.5, 11.5);
    mistGeo.rotateX(-Math.PI / 2);
    const mistMat = new THREE.MeshLambertMaterial({
      map: this.mistTexture,
      color: map.lighting?.mistColor ?? 0x7b90b2,
      transparent: true,
      opacity: map.lighting?.mistOpacity ?? 0.3,
      depthWrite: false,
    });
    const mistStride = Math.max(6, Math.ceil(map.floors.length / 42));
    for (let i = 0; i < map.floors.length; i += mistStride) {
      const f = map.floors[i];
      const m = new THREE.Mesh(mistGeo, mistMat);
      const y = 0.22 + (i % 3) * 0.22;
      m.position.set(f.x, y, f.z);
      m.rotation.y = (i * 1.7) % (Math.PI * 2);
      this.root.add(m);
      this.mistPatches.push({
        mesh: m,
        baseX: f.x,
        baseZ: f.z,
        speed: 0.18 + (i % 4) * 0.06,
        phase: i * 0.9,
      });
    }

    // 6. 3D Glowing Stage Transition Portals (Previous / Next Floor / Boss-Gated)
    for (const portal of map.portals) {
      const grp = new THREE.Group();
      grp.position.set(portal.x, 0, portal.z);
      const colorHex = portal.colorHex;

      const innerGeo = new THREE.RingGeometry(0.82, 1.24, 28);
      innerGeo.rotateX(-Math.PI / 2);
      const innerMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      });
      const innerRing = new THREE.Mesh(innerGeo, innerMat);
      innerRing.position.y = 0.08;

      const outerGeo = new THREE.RingGeometry(1.38, 1.56, 6);
      outerGeo.rotateX(-Math.PI / 2);
      const outerMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.58,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      });
      const outerRing = new THREE.Mesh(outerGeo, outerMat);
      outerRing.position.y = 0.09;

      const beamGeo = new THREE.CylinderGeometry(0.55, 0.96, 3.8, 18, 1, true);
      const beamMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: portal.lockedByBoss ? 0.14 : 0.22,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      });
      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.y = 1.95;

      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.flameTexture,
          color: colorHex,
          transparent: true,
          opacity: 0.75,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      halo.position.y = 1.15;
      halo.scale.set(2.2, 2.8, 1);

      grp.add(innerRing, outerRing, beam, halo);
      this.root.add(grp);
      this.portalVisuals.push({
        spec: portal,
        group: grp,
        innerRing,
        outerRing,
        beam,
        halo,
        unlocked: !portal.lockedByBoss,
      });
    }
  }

  public setPortalUnlocked(portalId: string): void {
    const pv = this.portalVisuals.find((p) => p.spec.id === portalId);
    if (!pv) return;
    pv.unlocked = true;
    pv.spec.lockedByBoss = false;
    const openColor = 0xffbe52;
    (pv.innerRing.material as THREE.MeshBasicMaterial).color.setHex(openColor);
    (pv.outerRing.material as THREE.MeshBasicMaterial).color.setHex(openColor);
    const beamMat = pv.beam.material as THREE.MeshBasicMaterial;
    beamMat.color.setHex(openColor);
    beamMat.opacity = 0.26;
    pv.halo.material.color.setHex(openColor);
  }

  public update(dt: number, heroX: number, heroZ: number): void {
    this.time += dt;
    if (!this.map) return;

    // 1. Assign the 5 pooled warm PointLights to the 5 nearest dungeon torches with organic flicker
    const ranked = this.map.torches
      .map((t, idx) => ({ t, idx, d2: (t.x - heroX) ** 2 + (t.z - heroZ) ** 2 }))
      .sort((a, b) => a.d2 - b.d2);

    for (let i = 0; i < this.torchLights.length; i++) {
      const light = this.torchLights[i];
      const item = ranked[i];
      if (!item) {
        light.intensity = 0;
        continue;
      }
      const dist = Math.sqrt(item.d2);
      const rangeFade = THREE.MathUtils.clamp(1 - (dist - 15.5) / 7.5, 0, 1);
      if (rangeFade <= 0) {
        light.intensity = 0;
        continue;
      }
      const flicker =
        1.0 +
        Math.sin(this.time * 9.3 + item.idx * 2.1) * 0.12 +
        Math.cos(this.time * 16.7 + item.idx * 3.7) * 0.06;
      light.position.set(item.t.x, item.t.y, item.t.z);
      light.color.setHex(item.t.color);
      light.intensity = item.t.intensity * 2.15 * flicker * rangeFade;
    }

    // 2. Animate flickering torch flame sprites
    for (let i = 0; i < this.torchFlames.length; i++) {
      const tf = this.torchFlames[i];
      const wobble = Math.sin(this.time * 13.5 + tf.phase) * 0.14 + Math.cos(this.time * 21 + tf.phase) * 0.08;
      tf.mesh.scale.set(tf.baseScale * (1 + wobble * 0.5), tf.baseScale * (1.35 + wobble), 1);
      tf.mesh.position.y = tf.baseY + wobble * 0.08;
    }

    // 3. Destructible hit-squash spring
    for (let i = 0; i < this.destructibles.length; i++) {
      const d = this.destructibles[i];
      if (!d.alive) continue;
      if (d.hitFlash > 0) {
        d.hitFlash = Math.max(0, d.hitFlash - dt);
        const s = 1 + (d.hitFlash / 0.14) * 0.22;
        d.mesh.scale.set(d.scale * s, d.scale * (2 - s), d.scale * s);
      } else {
        d.mesh.scale.setScalar(d.scale);
      }
    }

    // 4. Slow drifting ground mist patches + rising ambient crypt dust motes
    for (let i = 0; i < this.mistPatches.length; i++) {
      const mp = this.mistPatches[i];
      mp.mesh.position.x = mp.baseX + Math.sin(this.time * mp.speed + mp.phase) * 1.4;
      mp.mesh.position.z = mp.baseZ + Math.cos(this.time * mp.speed * 0.8 + mp.phase) * 1.2;
      mp.mesh.rotation.y += dt * 0.04;
    }

    const attr = this.dustPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < attr.count; i++) {
      let x = attr.getX(i);
      let z = attr.getZ(i);
      let y = attr.getY(i) + dt * 0.24;
      if (y > 5.0) y = 0.35;
      if (x - heroX > 28) x -= 56;
      else if (x - heroX < -28) x += 56;
      if (z - heroZ > 28) z -= 56;
      else if (z - heroZ < -28) z += 56;
      attr.setXYZ(i, x, y, z);
    }
    attr.needsUpdate = true;

    // 5. Animate 3D stage transition portals
    for (let i = 0; i < this.portalVisuals.length; i++) {
      const pv = this.portalVisuals[i];
      const pulse = 1 + Math.sin(this.time * 4.2 + i) * 0.08;
      pv.innerRing.rotation.z += dt * 1.4;
      pv.outerRing.rotation.z -= dt * 0.9;
      pv.innerRing.scale.setScalar(pulse);
      pv.halo.position.y = 1.15 + Math.sin(this.time * 3.1 + i) * 0.16;
      pv.halo.scale.set(2.1 * pulse, 2.7 * pulse, 1);
    }
  }

  public clear(): void {
    while (this.root.children.length > 0) {
      this.root.remove(this.root.children[0]);
    }
    this.destructibles = [];
    this.torchFlames.length = 0;
    this.mistPatches.length = 0;
    this.portalVisuals.length = 0;
  }
}
