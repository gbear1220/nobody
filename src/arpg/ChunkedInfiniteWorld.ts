import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  TILE_SIZE,
  type BoxCollider,
  type DestructibleSpec,
  type FloorTileSpec,
  type StaticPropSpec,
  type TorchSpec,
} from './DungeonMap';
import { getArenaBiome, type ArenaBiomeDef, type ArenaBiomeId } from './SurvivorsConfig';

export const CHUNK_TILES = 10;
export const CHUNK_SIZE = CHUNK_TILES * TILE_SIZE; // 40.0u per chunk; 3x3 grid = 120u x 120u active world!

export type ShrineKind = 'heal' | 'magnet' | 'frenzy';

export interface ShrineSpec {
  id: number;
  kind: ShrineKind;
  name: string;
  x: number;
  z: number;
  colorHex: number;
}

export interface InfiniteDestructible extends DestructibleSpec {
  mesh: THREE.Object3D;
  alive: boolean;
  hitFlash: number;
  chunkKey: string;
}

export interface InfiniteShrine extends ShrineSpec {
  mesh: THREE.Group;
  ringMesh: THREE.Mesh;
  used: boolean;
  chunkKey: string;
}

export interface ChunkSpec {
  cx: number;
  cz: number;
  key: string;
  floors: Array<Omit<FloorTileSpec, 'room'>>;
  props: StaticPropSpec[];
  colliders: BoxCollider[];
  destructibles: DestructibleSpec[];
  torches: TorchSpec[];
  shrine: ShrineSpec | null;
}

interface TorchFlame {
  mesh: THREE.Sprite;
  baseY: number;
  phase: number;
  baseScale: number;
}

interface MistPatch {
  mesh: THREE.Mesh;
  offsetX: number;
  offsetZ: number;
  speed: number;
  phase: number;
}

interface LoadedChunk {
  cx: number;
  cz: number;
  key: string;
  group: THREE.Group;
  colliders: BoxCollider[];
  destructibles: InfiniteDestructible[];
  shrines: InfiniteShrine[];
  torches: TorchSpec[];
  flames: TorchFlame[];
}

export function hashChunkSeed(worldSeed: number, cx: number, cz: number): number {
  let h = worldSeed >>> 0;
  h = Math.imul(h ^ (cx * 374761393), 668265263) >>> 0;
  h = Math.imul(h ^ (cz * 1274126177), 2246822519) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PRELOAD_ASSETS: string[] = [
  'dungeon/floor_dirt_large.gltf',
  'dungeon/floor_dirt_large_rocky.gltf',
  'dungeon/floor_tile_large_rocks.gltf',
  'dungeon/floor_tile_large.gltf',
  'dungeon/floor_tile_big_grate.gltf',
  'dungeon/floor_tile_big_spikes.gltf',
  'dungeon/floor_wood_large_dark.gltf',
  'dungeon/floor_wood_large.gltf',
  'dungeon/barrel_large.gltf',
  'dungeon/box_small.gltf',
  'props/legacy/potA.gltf.glb',
  'props/legacy/potB.gltf.glb',
  'dungeon/chest.gltf',
  'dungeon/chest_gold.gltf',
  'dungeon/pillar.gltf',
  'dungeon/pillar_decorated.gltf',
  'dungeon/column.gltf',
  'dungeon/torch_lit.gltf',
  'dungeon/candle_triple.gltf',
  'dungeon/rubble_half.gltf',
  'dungeon/table_long_decorated_A.gltf',
  'dungeon/crates_stacked.gltf',
  'dungeon/coin_stack_large.gltf',
  'halloween/coffin_decorated.gltf',
  'halloween/gravestone.gltf',
  'halloween/grave_A.gltf',
  'halloween/shrine_candles.gltf',
  'halloween/lantern_standing.gltf',
  'halloween/tree_dead_large.gltf',
  'halloween/arch.gltf',
  'forest/Tree_1_A_Color1.gltf',
  'forest/Tree_2_A_Color1.gltf',
  'forest/Rock_3_R_Color1.gltf',
  'forest/Bush_1_A_Color1.gltf',
  'props/legacy/weaponRack.gltf.glb',
  'props/legacy/bookcaseFilled.gltf.glb',
  'props/legacy/bookcaseFilled_broken.gltf.glb',
  'props/legacy/potionLarge_blue.gltf.glb',
  'props/rpg/anvil.gltf',
  'props/spooky/cauldron.glb',
  'town/fountainRoundDetail.glb',
  'town/cart.glb',
  'town/stallRed.glb',
  'town/lantern.glb',
  'town/hedge.glb',
  'town/pillarStone.glb',
  'town/bannerRed.glb',
];

const BIOME_POI_DECK: Record<ArenaBiomeId, string[]> = {
  moor: ['graveyard', 'camp', 'ruins', 'grove'],
  barracks: ['armory', 'pillar_hall', 'camp', 'ruins'],
  arcane: ['library', 'alchemy', 'pillar_hall', 'graveyard'],
  citadel: ['fountain_plaza', 'siege_carts', 'garrison_outpost', 'courtyard_garden', 'armory'],
};

const SHRINE_META: Record<ShrineKind, { name: string; colorHex: number }> = {
  heal: { name: '치유의 성소', colorHex: 0x52f29b },
  magnet: { name: '자석의 성소', colorHex: 0x5ed8ff },
  frenzy: { name: '광폭의 성소', colorHex: 0xffb848 },
};

/**
 * Pure deterministic Diablo 2 POI Chunk Generator for Infinite 3x3 Streaming.
 * No walls trap the player — generous open sightlines & tactical obstacles!
 */
export function generateChunkSpec(
  biomeId: ArenaBiomeId,
  worldSeed: number,
  cx: number,
  cz: number,
): ChunkSpec {
  const biome = getArenaBiome(biomeId);
  const seed = hashChunkSeed(worldSeed, cx, cz);
  const rand = mulberry32(seed);
  const key = `${cx},${cz}`;
  const centerX = cx * CHUNK_SIZE;
  const centerZ = cz * CHUNK_SIZE;

  const floors: Array<Omit<FloorTileSpec, 'room'>> = [];
  const props: StaticPropSpec[] = [];
  const colliders: BoxCollider[] = [];
  const destructibles: DestructibleSpec[] = [];
  const torches: TorchSpec[] = [];

  // Deterministic unique entity ID block per chunk
  const idBase = ((seed & 0xfffff) + 1) * 32;
  let destructSeq = 0;

  const addBox = (x: number, z: number, hw: number, hd: number) => {
    colliders.push({ minX: x - hw, maxX: x + hw, minZ: z - hd, maxZ: z + hd });
  };

  const addDestruct = (
    kind: DestructibleSpec['kind'],
    x: number,
    z: number,
    guaranteedLoot?: DestructibleSpec['guaranteedLoot'],
  ) => {
    const table: Record<
      DestructibleSpec['kind'],
      { name: string; asset: string; scale: number; r: number; hp: number; mat: DestructibleSpec['material'] }
    > = {
      barrel: { name: '오래된 나무통', asset: 'dungeon/barrel_large.gltf', scale: 0.94, r: 0.68, hp: 18, mat: 'wood' },
      crate: { name: '원정대 보급 상자', asset: 'dungeon/box_small.gltf', scale: 1.06, r: 0.66, hp: 20, mat: 'wood' },
      pot: {
        name: '고대 도자기 항아리',
        asset: rand() < 0.5 ? 'props/legacy/potA.gltf.glb' : 'props/legacy/potB.gltf.glb',
        scale: 1.18,
        r: 0.54,
        hp: 14,
        mat: 'pottery',
      },
      chest: {
        name: '황금 보물 상자',
        asset: guaranteedLoot ? 'dungeon/chest_gold.gltf' : 'dungeon/chest.gltf',
        scale: 1.04,
        r: 0.78,
        hp: 26,
        mat: 'gold',
      },
    };
    const cfg = table[kind];
    destructibles.push({
      id: idBase + ++destructSeq,
      name: cfg.name,
      kind,
      asset: cfg.asset,
      x,
      z,
      rotY: rand() * Math.PI * 2,
      scale: cfg.scale,
      radius: cfg.r,
      hp: cfg.hp,
      material: cfg.mat,
      guaranteedLoot,
    });
  };

  // 1. 10x10 3D Floor Tiles + Organic POI Plaza Floor Pad
  const poiQuadX = rand() < 0.5 ? -7 : 7;
  const poiQuadZ = rand() < 0.5 ? -7 : 7;
  const isOrigin = cx === 0 && cz === 0;

  for (let lr = 0; lr < CHUNK_TILES; lr++) {
    for (let lc = 0; lc < CHUNK_TILES; lc++) {
      const wx = centerX + (lc - CHUNK_TILES * 0.5 + 0.5) * TILE_SIZE;
      const wz = centerZ + (lr - CHUNK_TILES * 0.5 + 0.5) * TILE_SIZE;

      let asset = biome.floorPalette[Math.floor(rand() * biome.floorPalette.length)];
      if (isOrigin && Math.abs(wx) <= 9 && Math.abs(wz) <= 9) {
        asset = biome.accentFloor;
      } else if (!isOrigin && Math.hypot(wx - (centerX + poiQuadX), wz - (centerZ + poiQuadZ)) <= 7.5) {
        asset = rand() < 0.65 ? biome.accentFloor : biome.altFloor;
      }
      const keepAligned = asset.includes('grate') || asset.includes('wood') || asset.includes('spikes');
      const rotY = keepAligned ? 0 : Math.floor(rand() * 4) * (Math.PI / 2);
      floors.push({ col: lc, row: lr, x: wx, z: wz, asset, rotY });
    }
  }

  // 2. Origin Chunk (0,0): Clean Open Awakening Plaza
  if (isOrigin) {
    for (const [ox, oz] of [
      [-12, -12],
      [12, -12],
      [-12, 12],
      [12, 12],
    ]) {
      props.push({ asset: 'dungeon/pillar_decorated.gltf', x: ox, y: 0, z: oz, rotY: 0, scale: 0.92, castShadow: true });
      props.push({ asset: 'dungeon/torch_lit.gltf', x: ox, y: 2.5, z: oz, rotY: 0, scale: 1.15 });
      torches.push({ x: ox, y: 3.15, z: oz, color: biome.lighting.torchColor, intensity: 3.0, hasFlame: true });
      addBox(ox, oz, 0.88, 0.88);
    }
    addDestruct('barrel', -6.2, -5.2);
    addDestruct('pot', 6.5, -4.8);
    addDestruct('crate', -5.4, 6.2);
    addDestruct('pot', 6.0, 5.8);
    return { cx, cz, key, floors, props, colliders, destructibles, torches, shrine: null };
  }

  // 3. Curated Diablo 2 POI Landmark stamped into (poiX, poiZ)
  const poiX = centerX + poiQuadX;
  const poiZ = centerZ + poiQuadZ;
  const deck = BIOME_POI_DECK[biomeId];
  const poiKind = deck[Math.floor(rand() * deck.length)];
  const rot = rand() * Math.PI * 2;

  if (poiKind === 'graveyard') {
    props.push({ asset: 'halloween/coffin_decorated.gltf', x: poiX, y: 0, z: poiZ, rotY: 0.35, scale: 1.1, castShadow: true });
    addBox(poiX, poiZ, 1.05, 1.35);
    props.push({ asset: 'halloween/gravestone.gltf', x: poiX - 3.4, y: 0, z: poiZ - 2.6, rotY: 0.2, scale: 1.1, castShadow: true });
    props.push({ asset: 'halloween/grave_A.gltf', x: poiX + 3.2, y: 0, z: poiZ + 2.4, rotY: -0.3, scale: 1.1 });
    props.push({ asset: 'halloween/lantern_standing.gltf', x: poiX + 2.4, y: 0, z: poiZ - 2.2, rotY: 0, scale: 1.85 });
    torches.push({ x: poiX + 2.4, y: 1.6, z: poiZ - 2.2, color: biome.lighting.torchColor, intensity: 2.6, hasFlame: true });
    addDestruct('pot', poiX - 2.6, poiZ + 2.6);
  } else if (poiKind === 'camp') {
    props.push({ asset: 'dungeon/table_long_decorated_A.gltf', x: poiX, y: 0, z: poiZ, rotY: 0.25, scale: 1.0, castShadow: true });
    addBox(poiX, poiZ, 1.75, 0.85);
    props.push({ asset: 'dungeon/torch_lit.gltf', x: poiX + 2.8, y: 0, z: poiZ - 1.4, rotY: 0, scale: 1.12, castShadow: true });
    torches.push({ x: poiX + 2.8, y: 1.6, z: poiZ - 1.4, color: biome.lighting.torchColor, intensity: 2.6, hasFlame: true });
    addDestruct('barrel', poiX - 2.8, poiZ + 2.2);
    addDestruct('crate', poiX + 2.6, poiZ + 2.4);
  } else if (poiKind === 'ruins') {
    for (const [dx, dz] of [
      [-3.5, -3.5],
      [3.5, -3.5],
      [-3.5, 3.5],
      [3.5, 3.5],
    ]) {
      props.push({ asset: 'dungeon/pillar.gltf', x: poiX + dx, y: 0, z: poiZ + dz, rotY: 0, scale: 0.9, castShadow: true });
      addBox(poiX + dx, poiZ + dz, 0.72, 0.72);
    }
    props.push({ asset: 'dungeon/rubble_half.gltf', x: poiX, y: 0, z: poiZ, rotY: rot, scale: 0.68 });
    addDestruct('pot', poiX + 1.8, poiZ - 1.4);
  } else if (poiKind === 'grove') {
    props.push({ asset: 'forest/Tree_1_A_Color1.gltf', x: poiX - 2.6, y: 0, z: poiZ - 2.2, rotY: rot, scale: 1.22, castShadow: true });
    addBox(poiX - 2.6, poiZ - 2.2, 0.85, 0.85);
    props.push({ asset: 'forest/Rock_3_R_Color1.gltf', x: poiX + 2.8, y: 0, z: poiZ + 1.8, rotY: rot + 1, scale: 0.54, castShadow: true });
    addBox(poiX + 2.8, poiZ + 1.8, 1.15, 0.95);
    props.push({ asset: 'forest/Bush_1_A_Color1.gltf', x: poiX, y: 0, z: poiZ + 3.2, rotY: 0, scale: 4.5 });
    addDestruct('barrel', poiX + 2.2, poiZ - 2.6);
  } else if (poiKind === 'armory') {
    props.push({ asset: 'props/legacy/weaponRack.gltf.glb', x: poiX - 2.4, y: 0, z: poiZ - 2.0, rotY: 0.3, scale: 1.35, castShadow: true });
    addBox(poiX - 2.4, poiZ - 2.0, 1.0, 0.65);
    props.push({ asset: 'props/rpg/anvil.gltf', x: poiX + 2.4, y: 0, z: poiZ + 1.4, rotY: 0.6, scale: 1.15, castShadow: true });
    addBox(poiX + 2.4, poiZ + 1.4, 0.72, 0.72);
    addDestruct('crate', poiX, poiZ + 2.8);
  } else if (poiKind === 'pillar_hall') {
    for (const [dx, dz] of [
      [-3.8, -3.4],
      [3.8, -3.4],
      [-3.8, 3.4],
      [3.8, 3.4],
    ]) {
      props.push({ asset: 'dungeon/pillar_decorated.gltf', x: poiX + dx, y: 0, z: poiZ + dz, rotY: 0, scale: 0.92, castShadow: true });
      addBox(poiX + dx, poiZ + dz, 0.88, 0.88);
    }
    props.push({ asset: 'dungeon/torch_lit.gltf', x: poiX + 3.8, y: 2.5, z: poiZ - 3.4, rotY: 0, scale: 1.1 });
    torches.push({ x: poiX + 3.8, y: 3.15, z: poiZ - 3.4, color: biome.lighting.torchColor, intensity: 2.8, hasFlame: true });
    addDestruct('barrel', poiX, poiZ);
  } else if (poiKind === 'library' || poiKind === 'alchemy') {
    props.push({
      asset: poiKind === 'library' ? 'props/legacy/bookcaseFilled.gltf.glb' : 'props/legacy/bookcaseFilled_broken.gltf.glb',
      x: poiX,
      y: 0,
      z: poiZ - 2.6,
      rotY: 0,
      scale: 1.3,
      castShadow: true,
    });
    addBox(poiX, poiZ - 2.6, 1.25, 0.65);
    props.push({ asset: 'props/spooky/cauldron.glb', x: poiX + 2.4, y: 0, z: poiZ + 1.8, rotY: 0, scale: 1.35, castShadow: true });
    addBox(poiX + 2.4, poiZ + 1.8, 0.82, 0.82);
    torches.push({ x: poiX + 2.4, y: 1.55, z: poiZ + 1.8, color: 0xa05eff, intensity: 2.7, hasFlame: true });
    props.push({ asset: 'props/legacy/potionLarge_blue.gltf.glb', x: poiX - 2.4, y: 0, z: poiZ + 1.8, rotY: 0, scale: 1.22 });
    addDestruct('pot', poiX, poiZ + 2.6);
  } else if (poiKind === 'fountain_plaza') {
    props.push({ asset: 'town/fountainRoundDetail.glb', x: poiX, y: 0, z: poiZ, rotY: 0, scale: 2.5, castShadow: true });
    addBox(poiX, poiZ, 2.0, 2.0);
    props.push({ asset: 'town/lantern.glb', x: poiX - 3.6, y: 0, z: poiZ - 3.6, rotY: 0, scale: 2.2 });
    torches.push({ x: poiX - 3.6, y: 2.6, z: poiZ - 3.6, color: 0xffb347, intensity: 2.5, hasFlame: true });
    addDestruct('crate', poiX + 3.4, poiZ + 2.8);
  } else if (poiKind === 'siege_carts') {
    props.push({ asset: 'town/cart.glb', x: poiX - 1.6, y: 0, z: poiZ, rotY: 0.4, scale: 2.3, castShadow: true });
    addBox(poiX - 1.6, poiZ, 1.0, 1.45);
    props.push({ asset: 'town/stallRed.glb', x: poiX + 2.6, y: 0, z: poiZ - 1.2, rotY: -0.25, scale: 2.2, castShadow: true });
    addBox(poiX + 2.6, poiZ - 1.2, 1.05, 1.05);
    addDestruct('barrel', poiX + 1.8, poiZ + 2.8);
  } else if (poiKind === 'garrison_outpost') {
    props.push({ asset: 'dungeon/crates_stacked.gltf', x: poiX - 2.0, y: 0, z: poiZ - 1.4, rotY: 0.3, scale: 0.95, castShadow: true });
    addBox(poiX - 2.0, poiZ - 1.4, 0.85, 0.85);
    props.push({ asset: 'town/bannerRed.glb', x: poiX + 2.4, y: 0, z: poiZ - 2.2, rotY: 0, scale: 3.0 });
    addDestruct('barrel', poiX + 2.0, poiZ + 2.2);
  } else {
    // courtyard_garden
    props.push({ asset: 'town/hedge.glb', x: poiX - 2.8, y: 0, z: poiZ - 1.5, rotY: 0, scale: 3.4, castShadow: true });
    props.push({ asset: 'town/pillarStone.glb', x: poiX, y: 0, z: poiZ, rotY: 0, scale: 3.6, castShadow: true });
    addBox(poiX, poiZ, 0.65, 0.65);
    addDestruct('pot', poiX + 2.5, poiZ + 2.2);
  }

  // 4. Opposite Quadrant Accent / Interactive Shrine / Bonus Gold Chest!
  const oppX = centerX - poiQuadX;
  const oppZ = centerZ - poiQuadZ;
  const oppRoll = rand();

  let shrine: ShrineSpec | null = null;
  if (oppRoll < 0.3) {
    const kinds: ShrineKind[] = ['heal', 'magnet', 'frenzy'];
    const sk = kinds[Math.floor(rand() * kinds.length)];
    const meta = SHRINE_META[sk];
    shrine = {
      id: idBase + 30,
      kind: sk,
      name: meta.name,
      x: oppX,
      z: oppZ,
      colorHex: meta.colorHex,
    };
    props.push({ asset: 'halloween/shrine_candles.gltf', x: oppX, y: 0, z: oppZ, rotY: 0, scale: 1.25, castShadow: true });
    addBox(oppX, oppZ, 0.72, 0.72);
    torches.push({ x: oppX, y: 1.75, z: oppZ, color: meta.colorHex, intensity: 2.8, hasFlame: true });
  } else if (oppRoll < 0.54) {
    addDestruct('chest', oppX, oppZ, 'magic');
  } else {
    if (biomeId === 'moor') {
      props.push({ asset: 'halloween/tree_dead_large.gltf', x: oppX, y: 0, z: oppZ, rotY: rot, scale: 1.15, castShadow: true });
      addBox(oppX, oppZ, 0.75, 0.75);
    } else {
      props.push({ asset: 'dungeon/column.gltf', x: oppX, y: 0, z: oppZ, rotY: 0, scale: 0.95, castShadow: true });
      props.push({ asset: 'dungeon/torch_lit.gltf', x: oppX, y: 2.5, z: oppZ, rotY: 0, scale: 1.1 });
      torches.push({ x: oppX, y: 3.15, z: oppZ, color: biome.lighting.torchColor, intensity: 2.6, hasFlame: true });
      addBox(oppX, oppZ, 0.72, 0.72);
    }
    addDestruct(rand() < 0.5 ? 'barrel' : 'pot', oppX + 2.8, oppZ - 2.2);
  }

  return { cx, cz, key, floors, props, colliders, destructibles, torches, shrine };
}

/**
 * 100% Synchronous Hitch-Free 3x3 Infinite Chunk Streamer
 * Preloads the arena's templates once on start, then streams chunks endlessly around the hero!
 */
export class ChunkedInfiniteWorld {
  private readonly loader = new GLTFLoader();
  private readonly templateCache = new Map<string, THREE.Group>();
  private readonly root = new THREE.Group();
  private readonly chunks = new Map<string, LoadedChunk>();
  private readonly torchLights: THREE.PointLight[] = [];
  private readonly mistPatches: MistPatch[] = [];
  private readonly dustPoints: THREE.Points;

  public readonly floorClickPlane: THREE.Mesh;
  private readonly abyssPlane: THREE.Mesh;
  public biome!: ArenaBiomeDef;
  private worldSeed = 2026;
  private lastChunkX = 999999;
  private lastChunkZ = 999999;

  private flameTexture: THREE.CanvasTexture;
  private mistTexture: THREE.CanvasTexture;
  private mistMat!: THREE.MeshLambertMaterial;
  private time = 0;

  constructor(scene: THREE.Scene) {
    this.root.name = 'InfiniteSurvivorsWorld';
    scene.add(this.root);

    this.flameTexture = this.createFlameTexture();
    this.mistTexture = this.createMistTexture();

    this.floorClickPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(240, 240),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.floorClickPlane.rotation.x = -Math.PI / 2;
    this.floorClickPlane.position.y = 0;
    scene.add(this.floorClickPlane);

    this.abyssPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(240, 240),
      new THREE.MeshBasicMaterial({ color: 0x030306 }),
    );
    this.abyssPlane.rotation.x = -Math.PI / 2;
    this.abyssPlane.position.y = -1.25;
    scene.add(this.abyssPlane);

    // 6 Pooled warm dynamic PointLights following hero across infinite chunks
    for (let i = 0; i < 6; i++) {
      const pl = new THREE.PointLight(0xff8430, 0, 14.5, 1.48);
      pl.castShadow = false;
      scene.add(pl);
      this.torchLights.push(pl);
    }

    // 22 Hero-Centered Low-Lying Ground Mist Patches
    const mistGeo = new THREE.PlaneGeometry(13, 13);
    mistGeo.rotateX(-Math.PI / 2);
    this.mistMat = new THREE.MeshLambertMaterial({
      map: this.mistTexture,
      color: 0x7b90b2,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    for (let i = 0; i < 22; i++) {
      const m = new THREE.Mesh(mistGeo, this.mistMat);
      const ang = (i / 22) * Math.PI * 2;
      const dist = 5 + (i % 5) * 6.5;
      const ox = Math.cos(ang) * dist;
      const oz = Math.sin(ang) * dist;
      m.position.set(ox, 0.22 + (i % 3) * 0.2, oz);
      m.rotation.y = i * 1.3;
      this.root.add(m);
      this.mistPatches.push({ mesh: m, offsetX: ox, offsetZ: oz, speed: 0.16 + (i % 4) * 0.05, phase: i * 0.8 });
    }

    // Floating ember / dust motes
    const count = 90;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 56;
      pos[i * 3 + 1] = 0.5 + Math.random() * 4.5;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 56;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const dustMat = new THREE.PointsMaterial({
      color: 0xffcfa0,
      size: 0.14,
      transparent: true,
      opacity: 0.34,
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
    for (const [bx, by, br, alpha] of [
      [128, 128, 120, 0.34],
      [96, 118, 78, 0.24],
      [158, 138, 84, 0.24],
    ]) {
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

  public async initBiome(biome: ArenaBiomeDef, worldSeed: number): Promise<void> {
    this.clearChunks();
    this.biome = biome;
    this.worldSeed = worldSeed >>> 0;
    this.lastChunkX = 999999;
    this.lastChunkZ = 999999;

    (this.abyssPlane.material as THREE.MeshBasicMaterial).color.setHex(biome.lighting.bgHex);
    this.mistMat.color.setHex(biome.lighting.mistColor);
    this.mistMat.opacity = biome.lighting.mistOpacity;

    await Promise.all(PRELOAD_ASSETS.map((a) => this.loadTemplate(a)));
    this.ensureChunksAround(0, 0);
  }

  private ensureChunksAround(hcx: number, hcz: number): void {
    if (hcx === this.lastChunkX && hcz === this.lastChunkZ) return;
    this.lastChunkX = hcx;
    this.lastChunkZ = hcz;

    // 1. Unload distant chunks beyond 3x3 neighborhood
    for (const [k, ch] of this.chunks.entries()) {
      if (Math.abs(ch.cx - hcx) > 1 || Math.abs(ch.cz - hcz) > 1) {
        this.root.remove(ch.group);
        this.chunks.delete(k);
      }
    }

    // 2. Build missing chunks in [hcx-1..hcx+1, hcz-1..hcz+1] synchronously
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cx = hcx + dx;
        const cz = hcz + dz;
        const key = `${cx},${cz}`;
        if (!this.chunks.has(key)) {
          this.chunks.set(key, this.instantiateChunk(cx, cz));
        }
      }
    }
  }

  private instantiateChunk(cx: number, cz: number): LoadedChunk {
    const spec = generateChunkSpec(this.biome.id, this.worldSeed, cx, cz);
    const group = new THREE.Group();
    group.name = `Chunk_${spec.key}`;

    const dummy = new THREE.Object3D();

    // 1. Instanced Floor Tiles
    const floorBuckets = new Map<string, typeof spec.floors>();
    for (const f of spec.floors) {
      let arr = floorBuckets.get(f.asset);
      if (!arr) {
        arr = [];
        floorBuckets.set(f.asset, arr);
      }
      arr.push(f);
    }
    for (const [asset, list] of floorBuckets.entries()) {
      const tpl = this.templateCache.get(asset);
      if (!tpl) continue;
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
          dummy.position.set(f.x, -0.05, f.z);
          dummy.rotation.set(0, f.rotY, 0);
          dummy.scale.setScalar(1.0);
          dummy.updateMatrix();
          m.multiplyMatrices(dummy.matrix, localMat);
          inst.setMatrixAt(i, m);
        }
        inst.instanceMatrix.needsUpdate = true;
        group.add(inst);
      } else {
        for (const f of list) {
          const tile = tpl.clone(true);
          tile.position.set(f.x, -0.05, f.z);
          tile.rotation.y = f.rotY;
          group.add(tile);
        }
      }
    }

    // 2. Static POI & Accent Props
    for (const p of spec.props) {
      const tpl = this.templateCache.get(p.asset);
      if (!tpl) continue;
      const obj = tpl.clone(true);
      obj.position.set(p.x, p.y, p.z);
      obj.rotation.y = p.rotY;
      obj.scale.setScalar(p.scale);
      if (p.castShadow) {
        obj.traverse((o) => {
          if (o instanceof THREE.Mesh) o.castShadow = true;
        });
      }
      group.add(obj);
    }

    // 3. Destructibles
    const destructibles: InfiniteDestructible[] = [];
    for (const d of spec.destructibles) {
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
      group.add(obj);
      destructibles.push({ ...d, mesh: obj, alive: true, hitFlash: 0, chunkKey: spec.key });
    }

    // 4. Interactive Shrines (Glowing Rune Circle!)
    const shrines: InfiniteShrine[] = [];
    if (spec.shrine) {
      const s = spec.shrine;
      const sGrp = new THREE.Group();
      sGrp.position.set(s.x, 0, s.z);
      const ringGeo = new THREE.RingGeometry(1.45, 1.82, 28);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: s.colorHex,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.y = 0.08;
      sGrp.add(ringMesh);
      group.add(sGrp);
      shrines.push({ ...s, mesh: sGrp, ringMesh, used: false, chunkKey: spec.key });
    }

    // 5. Torch Flame Sprites
    const flames: TorchFlame[] = [];
    for (const t of spec.torches) {
      if (!t.hasFlame) continue;
      const spr = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.flameTexture,
          color: t.color,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      const baseScale = t.color === 0xa05eff ? 1.3 : 0.95;
      spr.position.set(t.x, t.y, t.z);
      spr.scale.set(baseScale, baseScale * 1.35, 1);
      group.add(spr);
      flames.push({ mesh: spr, baseY: t.y, phase: Math.random() * Math.PI * 2, baseScale });
    }

    this.root.add(group);
    return {
      cx,
      cz,
      key: spec.key,
      group,
      colliders: spec.colliders,
      destructibles,
      shrines,
      torches: spec.torches,
      flames,
    };
  }

  public update(dt: number, heroX: number, heroZ: number): void {
    this.time += dt;
    if (!this.biome) return;

    this.floorClickPlane.position.set(heroX, 0, heroZ);
    this.abyssPlane.position.set(heroX, -1.25, heroZ);
    const hcx = Math.round(heroX / CHUNK_SIZE);
    const hcz = Math.round(heroZ / CHUNK_SIZE);
    this.ensureChunksAround(hcx, hcz);

    // 1. Gather all active torches and rank nearest 6 warm PointLights
    const ranked: Array<{ t: TorchSpec; idx: number; d2: number }> = [];
    let tIdx = 0;
    for (const ch of this.chunks.values()) {
      for (const t of ch.torches) {
        ranked.push({ t, idx: tIdx++, d2: (t.x - heroX) ** 2 + (t.z - heroZ) ** 2 });
      }
      for (const tf of ch.flames) {
        const wobble = Math.sin(this.time * 13.5 + tf.phase) * 0.14 + Math.cos(this.time * 21 + tf.phase) * 0.08;
        tf.mesh.scale.set(tf.baseScale * (1 + wobble * 0.5), tf.baseScale * (1.35 + wobble), 1);
        tf.mesh.position.y = tf.baseY + wobble * 0.08;
      }
      for (const d of ch.destructibles) {
        if (!d.alive) continue;
        if (d.hitFlash > 0) {
          d.hitFlash = Math.max(0, d.hitFlash - dt);
          const s = 1 + (d.hitFlash / 0.14) * 0.22;
          d.mesh.scale.set(d.scale * s, d.scale * (2 - s), d.scale * s);
        } else {
          d.mesh.scale.setScalar(d.scale);
        }
      }
      for (const sh of ch.shrines) {
        if (sh.used) continue;
        const pulse = 1 + Math.sin(this.time * 4.5 + sh.id) * 0.09;
        sh.ringMesh.scale.setScalar(pulse);
      }
    }

    ranked.sort((a, b) => a.d2 - b.d2);
    for (let i = 0; i < this.torchLights.length; i++) {
      const light = this.torchLights[i];
      const item = ranked[i];
      if (!item) {
        light.intensity = 0;
        continue;
      }
      const dist = Math.sqrt(item.d2);
      const rangeFade = THREE.MathUtils.clamp(1 - (dist - 16.5) / 8.5, 0, 1);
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

    // 2. Hero-centered drifting ground mist & ambient dust motes
    for (let i = 0; i < this.mistPatches.length; i++) {
      const mp = this.mistPatches[i];
      mp.mesh.position.x = heroX + mp.offsetX + Math.sin(this.time * mp.speed + mp.phase) * 1.4;
      mp.mesh.position.z = heroZ + mp.offsetZ + Math.cos(this.time * mp.speed * 0.8 + mp.phase) * 1.2;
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
  }

  public resolveCollision(x: number, z: number, radius: number): { x: number; z: number } {
    let rx = x;
    let rz = z;
    for (const ch of this.chunks.values()) {
      for (let i = 0; i < ch.colliders.length; i++) {
        const b = ch.colliders[i];
        const closestX = Math.max(b.minX, Math.min(rx, b.maxX));
        const closestZ = Math.max(b.minZ, Math.min(rz, b.maxZ));
        const dx = rx - closestX;
        const dz = rz - closestZ;
        const d2 = dx * dx + dz * dz;
        if (d2 < radius * radius) {
          if (d2 > 1e-6) {
            const d = Math.sqrt(d2);
            rx += (dx / d) * (radius - d);
            rz += (dz / d) * (radius - d);
          } else {
            const cx = (b.minX + b.maxX) * 0.5;
            const cz = (b.minZ + b.maxZ) * 0.5;
            const ox = (b.maxX - b.minX) * 0.5 + radius - Math.abs(rx - cx);
            const oz = (b.maxZ - b.minZ) * 0.5 + radius - Math.abs(rz - cz);
            if (ox < oz) rx += rx >= cx ? ox : -ox;
            else rz += rz >= cz ? oz : -oz;
          }
        }
      }
    }
    return { x: rx, z: rz };
  }

  public getActiveChunkCount(): number {
    return this.chunks.size;
  }

  public getActiveDestructibles(): InfiniteDestructible[] {
    const out: InfiniteDestructible[] = [];
    for (const ch of this.chunks.values()) {
      for (const d of ch.destructibles) {
        if (d.alive) out.push(d);
      }
    }
    return out;
  }

  public getActiveShrines(): InfiniteShrine[] {
    const out: InfiniteShrine[] = [];
    for (const ch of this.chunks.values()) {
      for (const s of ch.shrines) {
        if (!s.used) out.push(s);
      }
    }
    return out;
  }

  public getActiveColliders(): BoxCollider[] {
    const out: BoxCollider[] = [];
    for (const ch of this.chunks.values()) {
      for (const c of ch.colliders) out.push(c);
    }
    return out;
  }

  public activateShrine(shrineId: number): InfiniteShrine | null {
    for (const ch of this.chunks.values()) {
      const found = ch.shrines.find((s) => s.id === shrineId && !s.used);
      if (found) {
        found.used = true;
        found.ringMesh.visible = false;
        return found;
      }
    }
    return null;
  }

  private clearChunks(): void {
    for (const ch of this.chunks.values()) {
      this.root.remove(ch.group);
    }
    this.chunks.clear();
  }
}
