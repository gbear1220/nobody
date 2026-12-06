import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  GRID_COLS,
  GRID_ROWS,
  pointToChunk,
  WORLD_HALF,
  type DestructibleSpec,
  type ShrineSpec,
  type ZoneLayout,
} from './ZoneLayout';
import { ZONES, type ZoneId } from './types';

export interface ActiveDestructible extends DestructibleSpec {
  mesh: THREE.Object3D;
  alive: boolean;
  hitFlash: number;
}

export interface ActiveShrine extends ShrineSpec {
  beacon: THREE.Mesh;
  ring: THREE.Mesh;
}

/**
 * Builds rich, cozy-gothic Diablo-2-inspired 3D modular worlds using KayKit + Kenney CC0 assets.
 * Mobile 60fps architecture:
 * - Chunk visibility culling (only nearby 3x3 chunks active)
 * - Strictly 4 pooled warm PointLights tracking the 4 closest torches/shrines
 * - Textured procedural cobblestone/grass ground plane + road spine (0 heavy per-fragment trig loops!)
 */
export class ModularWorld {
  public readonly root = new THREE.Group();
  private readonly loader = new GLTFLoader();
  private readonly templateCache = new Map<string, THREE.Group>();
  private readonly chunkGroups: THREE.Group[] = [];
  private readonly pooledLights: THREE.PointLight[] = [];
  private readonly portalGroup = new THREE.Group();
  private portalRing!: THREE.Mesh;
  private portalCore!: THREE.Mesh;
  private portalActive = false;

  public layout!: ZoneLayout;
  public destructibles: ActiveDestructible[] = [];
  public shrines: ActiveShrine[] = [];

  constructor(scene: THREE.Scene) {
    this.root.name = 'ModularWorld';
    scene.add(this.root);

    // 4 pooled dynamic PointLights (reassigned to the 4 nearest torches/shrines every frame)
    for (let i = 0; i < 4; i++) {
      const light = new THREE.PointLight(0xff9c42, 0, 12, 1.8);
      light.castShadow = false;
      this.root.add(light);
      this.pooledLights.push(light);
    }

    this.buildPortalVisual();
  }

  private buildPortalVisual(): void {
    const ringGeo = new THREE.TorusGeometry(1.45, 0.14, 12, 32);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x55e8ff, toneMapped: false });
    this.portalRing = new THREE.Mesh(ringGeo, ringMat);
    this.portalRing.position.y = 1.65;

    const coreGeo = new THREE.CircleGeometry(1.32, 24);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0x2c8dff,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.portalCore = new THREE.Mesh(coreGeo, coreMat);
    this.portalCore.position.y = 1.65;

    this.portalGroup.add(this.portalRing, this.portalCore);
    this.portalGroup.visible = false;
    this.root.add(this.portalGroup);
  }

  private createGroundTexture(zoneId: ZoneId): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    if (zoneId === 'crypt') {
      // Cozy-gothic cobblestone dungeon tiles with subtle moss & mortar
      ctx.fillStyle = '#242a36';
      ctx.fillRect(0, 0, 512, 512);
      const step = 64;
      for (let y = 0; y < 512; y += step) {
        for (let x = 0; x < 512; x += step) {
          const offset = ((y / step) % 2) * 32;
          const bx = (x + offset) % 512;
          const shade = 44 + (((x * 13 + y * 29) >> 3) % 14);
          ctx.fillStyle = `rgb(${shade}, ${shade + 5}, ${shade + 14})`;
          ctx.fillRect(bx + 3, y + 3, step - 6, step - 6);
          ctx.fillStyle = `rgba(110, 145, 115, ${((x + y) % 128 === 0) ? 0.12 : 0.03})`;
          ctx.fillRect(bx + 5, y + 5, step - 10, step - 10);
        }
      }
    } else if (zoneId === 'outpost') {
      // Warm mossy forest meadow & packed earth
      ctx.fillStyle = '#3d5234';
      ctx.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 420; i++) {
        const rx = (i * 97) % 512;
        const ry = (i * 151) % 512;
        const r = 10 + (i % 26);
        ctx.fillStyle = i % 3 === 0 ? 'rgba(92, 125, 62, 0.22)' : 'rgba(68, 56, 40, 0.16)';
        ctx.beginPath();
        ctx.arc(rx, ry, r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Royal Citadel warm limestone & slate courtyard flagstones
      ctx.fillStyle = '#363042';
      ctx.fillRect(0, 0, 512, 512);
      const step = 64;
      for (let y = 0; y < 512; y += step) {
        for (let x = 0; x < 512; x += step) {
          const shade = 64 + (((x * 17 + y * 11) >> 3) % 14);
          ctx.fillStyle = `rgb(${shade + 4}, ${shade}, ${shade + 12})`;
          ctx.fillRect(x + 2, y + 2, step - 4, step - 4);
        }
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(14, 14);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private createPathTexture(zoneId: ZoneId): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 512);

    const isOutpost = zoneId === 'outpost';
    const isCitadel = zoneId === 'citadel';
    const baseRgb = isOutpost ? '122, 98, 66' : isCitadel ? '102, 78, 120' : '68, 78, 98';
    const stoneRgb = isOutpost ? '146, 120, 82' : isCitadel ? '132, 108, 152' : '90, 102, 126';

    // Feathered horizontal gradient so path blends organically into floor tiles/grass
    const hGrad = ctx.createLinearGradient(0, 0, 256, 0);
    hGrad.addColorStop(0.0, `rgba(${baseRgb}, 0)`);
    hGrad.addColorStop(0.22, `rgba(${baseRgb}, 0.58)`);
    hGrad.addColorStop(0.5, `rgba(${baseRgb}, 0.72)`);
    hGrad.addColorStop(0.78, `rgba(${baseRgb}, 0.58)`);
    hGrad.addColorStop(1.0, `rgba(${baseRgb}, 0)`);
    ctx.fillStyle = hGrad;
    ctx.fillRect(0, 0, 256, 512);

    // Hand-placed stepping cobblestones / dirt mottles down the center
    let seed = zoneId === 'outpost' ? 401 : zoneId === 'citadel' ? 709 : 131;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 64; i++) {
      const cx = 56 + rnd() * 144;
      const cy = 24 + rnd() * 464;
      const rx = 10 + rnd() * 20;
      const ry = 8 + rnd() * 16;
      const alpha = 0.25 + rnd() * 0.3;
      ctx.fillStyle = `rgba(${stoneRgb}, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, (rnd() - 0.5) * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft end fade on top & bottom caps so segment ends never show sharp polygon edges
    ctx.globalCompositeOperation = 'destination-in';
    const vGrad = ctx.createLinearGradient(0, 0, 0, 512);
    vGrad.addColorStop(0.0, 'rgba(255,255,255,0)');
    vGrad.addColorStop(0.14, 'rgba(255,255,255,1)');
    vGrad.addColorStop(0.86, 'rgba(255,255,255,1)');
    vGrad.addColorStop(1.0, 'rgba(255,255,255,0)');
    ctx.fillStyle = vGrad;
    ctx.fillRect(0, 0, 256, 512);
    ctx.globalCompositeOperation = 'source-over';

    const tex = new THREE.CanvasTexture(canvas);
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
            obj.material.roughness = Math.max(0.62, obj.material.roughness);
          }
        }
      });
      this.templateCache.set(assetRelPath, gltf.scene);
      return gltf.scene;
    } catch {
      return null;
    }
  }

  public async loadZone(layout: ZoneLayout): Promise<void> {
    this.clearZone();
    this.layout = layout;
    const zoneDef = ZONES[layout.zoneId];

    // 1. Textured biome floor plane (receives real shadows from Hero, Boss & tall walls)
    const groundGeo = new THREE.PlaneGeometry(WORLD_HALF * 2 + 12, WORLD_HALF * 2 + 12);
    const groundMat = new THREE.MeshStandardMaterial({
      map: this.createGroundTexture(layout.zoneId),
      roughness: 0.92,
      metalness: 0.02,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.name = 'ZoneGround';
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0;
    ground.receiveShadow = true;
    this.root.add(ground);

    // Organic feathered cobblestone/dirt path spine connecting Spawn -> Center -> Boss Sanctum
    const pathTex = this.createPathTexture(layout.zoneId);
    const pathMat = new THREE.MeshStandardMaterial({
      map: pathTex,
      transparent: true,
      depthWrite: false,
      roughness: 0.94,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    const pathWaypoints = [
      new THREE.Vector3(-16, 0.02, 16),
      new THREE.Vector3(0, 0.02, 16),
      new THREE.Vector3(0, 0.02, 0),
      new THREE.Vector3(16, 0.02, 0),
      new THREE.Vector3(16, 0.02, -16),
    ];
    for (let i = 0; i < pathWaypoints.length - 1; i++) {
      const a = pathWaypoints[i];
      const b = pathWaypoints[i + 1];
      const len = a.distanceTo(b) + 4.4;
      const seg = new THREE.Mesh(new THREE.PlaneGeometry(4.2, len), pathMat);
      seg.rotation.x = -Math.PI / 2;
      seg.position.set((a.x + b.x) * 0.5, 0.025, (a.z + b.z) * 0.5);
      seg.rotation.z = Math.atan2(b.x - a.x, b.z - a.z);
      seg.receiveShadow = true;
      this.root.add(seg);
    }

    // Create 9 chunk groups for fast visibility culling
    for (let i = 0; i < GRID_COLS * GRID_ROWS; i++) {
      const g = new THREE.Group();
      g.name = `Chunk_${i}`;
      this.root.add(g);
      this.chunkGroups.push(g);
    }

    // Preload all distinct assets used in this zone in parallel
    const uniquePaths = new Set<string>();
    for (const p of layout.props) uniquePaths.add(p.asset);
    for (const d of layout.destructibles) uniquePaths.add(d.asset);
    await Promise.all(Array.from(uniquePaths).map((path) => this.loadTemplate(path)));

    // Instantiate static props into their chunk groups
    for (const p of layout.props) {
      const tpl = this.templateCache.get(p.asset);
      if (!tpl) continue;
      const mesh = tpl.clone(true);
      mesh.position.set(p.x, p.y, p.z);
      mesh.rotation.y = p.rotY;
      mesh.scale.setScalar(p.scale);
      if (p.castShadow) {
        mesh.traverse((o) => {
          if (o instanceof THREE.Mesh) o.castShadow = true;
        });
      }
      this.chunkGroups[p.chunkIdx]?.add(mesh);
    }

    // Instantiate destructibles (barrels, crates, clay pots, chests!)
    for (const d of layout.destructibles) {
      const tpl = this.templateCache.get(d.asset);
      if (!tpl) continue;
      const mesh = tpl.clone(true);
      mesh.position.set(d.x, 0, d.z);
      mesh.rotation.y = d.rotY;
      mesh.scale.setScalar(d.scale);
      mesh.traverse((o) => {
        if (o instanceof THREE.Mesh) o.castShadow = true;
      });
      this.chunkGroups[d.chunkIdx]?.add(mesh);
      this.destructibles.push({ ...d, mesh, alive: true, hitFlash: 0 });
    }

    // Instantiate glowing Diablo 2 Shrine beacons
    for (const s of layout.shrines) {
      const beacon = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.45, 0),
        new THREE.MeshBasicMaterial({ color: s.color, toneMapped: false }),
      );
      beacon.position.set(s.x, 2.2, s.z);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(1.05, 1.32, 28),
        new THREE.MeshBasicMaterial({
          color: s.color,
          transparent: true,
          opacity: 0.65,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(s.x, 0.05, s.z);
      this.chunkGroups[s.chunkIdx]?.add(beacon, ring);
      this.shrines.push({ ...s, beacon, ring });
    }

    // Boss Sanctum ground crest ring
    const bossRing = new THREE.Mesh(
      new THREE.RingGeometry(4.4, 4.85, 40),
      new THREE.MeshBasicMaterial({
        color: 0xff4c38,
        transparent: true,
        opacity: 0.34,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    bossRing.rotation.x = -Math.PI / 2;
    bossRing.position.set(layout.bossPoint.x, 0.04, layout.bossPoint.z);
    this.chunkGroups[2]?.add(bossRing);

    // Position next-zone portal (activates once boss is slain)
    this.portalGroup.position.set(layout.portalPoint.x, 0, layout.portalPoint.z);
    this.portalGroup.visible = false;
    this.portalActive = false;

    // Reset pooled torch colors
    for (const l of this.pooledLights) {
      l.color.setHex(zoneDef.sunHex);
      l.intensity = 0;
    }
  }

  public activatePortal(): void {
    this.portalActive = true;
    this.portalGroup.visible = true;
  }

  public isPortalActive(): boolean {
    return this.portalActive;
  }

  public clearZone(): void {
    for (const g of this.chunkGroups) {
      this.root.remove(g);
    }
    this.chunkGroups.length = 0;
    const toRemove = this.root.children.filter(
      (c) => c !== this.portalGroup && !this.pooledLights.includes(c as THREE.PointLight),
    );
    for (const c of toRemove) this.root.remove(c);
    this.destructibles = [];
    this.shrines = [];
  }

  public update(time: number, dt: number, playerX: number, playerZ: number): void {
    if (!this.layout) return;

    // 1. Fog-of-war discovery + 3x3 chunk visibility culling
    const pChunk = pointToChunk(playerX, playerZ);
    const cell = this.layout.chunks[pChunk.idx];
    if (cell) cell.visited = true;

    for (let i = 0; i < this.chunkGroups.length; i++) {
      const c = this.layout.chunks[i];
      const visible = Math.abs(c.col - pChunk.col) <= 1 && Math.abs(c.row - pChunk.row) <= 1;
      this.chunkGroups[i].visible = visible;
    }

    // 2. Assign the 4 pooled dynamic PointLights to the 4 nearest torches/shrines (zero mobile light explosion!)
    const sorted = this.layout.torches
      .map((t) => ({ t, d2: (t.x - playerX) ** 2 + (t.z - playerZ) ** 2 }))
      .sort((a, b) => a.d2 - b.d2);

    for (let i = 0; i < this.pooledLights.length; i++) {
      const light = this.pooledLights[i];
      const entry = sorted[i];
      if (entry && entry.d2 < 400) {
        const flicker = 0.88 + 0.12 * Math.sin(time * 9.5 + i * 2.1);
        light.position.set(entry.t.x, entry.t.y, entry.t.z);
        light.color.setHex(entry.t.color);
        light.intensity = entry.t.intensity * flicker;
      } else {
        light.intensity = 0;
      }
    }

    // 3. Animate shrine beacons & destructible hit squash
    for (const s of this.shrines) {
      if (s.used) {
        s.beacon.visible = false;
        s.ring.visible = false;
      } else {
        s.beacon.position.y = 2.1 + Math.sin(time * 3.0 + s.id) * 0.22;
        s.beacon.rotation.y = time * 1.6;
        const pulse = 1 + Math.sin(time * 4.2 + s.id) * 0.08;
        s.ring.scale.set(pulse, pulse, 1);
      }
    }

    for (const d of this.destructibles) {
      if (!d.alive) continue;
      if (d.hitFlash > 0) {
        d.hitFlash = Math.max(0, d.hitFlash - dt);
        const s = d.scale * (1 + Math.sin((d.hitFlash / 0.12) * Math.PI) * 0.16);
        d.mesh.scale.set(s, d.scale * 0.88, s);
      } else {
        d.mesh.scale.setScalar(d.scale);
      }
    }

    // 4. Animate active exit portal
    if (this.portalActive) {
      this.portalRing.rotation.z = time * 1.4;
      this.portalCore.rotation.z = -time * 2.1;
      const s = 1 + Math.sin(time * 4.5) * 0.06;
      this.portalGroup.scale.setScalar(s);
    }
  }
}
