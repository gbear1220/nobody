import type { ZoneId } from './types';

export const CHUNK_SIZE = 16;
export const GRID_COLS = 3;
export const GRID_ROWS = 3;
export const WORLD_HALF = (CHUNK_SIZE * GRID_COLS) / 2; // 24u -> world spans [-24, +24]

export interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  chunkIdx: number;
}

export interface PropPlacement {
  asset: string; // path relative to /assets/arpg/
  x: number;
  y: number;
  z: number;
  rotY: number;
  scale: number;
  castShadow?: boolean;
  chunkIdx: number;
}

export interface DestructibleSpec {
  id: number;
  kind: 'barrel' | 'crate' | 'pot' | 'chest';
  asset: string;
  x: number;
  z: number;
  rotY: number;
  scale: number;
  radius: number;
  hp: number;
  material: 'wood' | 'pottery' | 'gold';
  chunkIdx: number;
}

export interface ShrineSpec {
  id: number;
  kind: 'healing' | 'frenzy' | 'fortune';
  label: string;
  x: number;
  z: number;
  color: number;
  used: boolean;
  chunkIdx: number;
}

export interface TorchAnchor {
  x: number;
  y: number;
  z: number;
  color: number;
  intensity: number;
}

export interface ChunkCell {
  col: number;
  row: number;
  idx: number;
  theme: string;
  cx: number;
  cz: number;
  visited: boolean;
  isSpawn: boolean;
  isBoss: boolean;
}

export interface ZoneLayout {
  zoneId: ZoneId;
  chunks: ChunkCell[];
  spawnPoint: { x: number; z: number };
  bossPoint: { x: number; z: number };
  portalPoint: { x: number; z: number };
  colliders: BoxCollider[];
  props: PropPlacement[];
  destructibles: DestructibleSpec[];
  shrines: ShrineSpec[];
  torches: TorchAnchor[];
  encounterAnchors: Array<{ x: number; z: number; chunkIdx: number; count: number; isElite?: boolean }>;
}

function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function chunkCenter(col: number, row: number): { cx: number; cz: number } {
  return {
    cx: -WORLD_HALF + (col + 0.5) * CHUNK_SIZE,
    cz: -WORLD_HALF + (row + 0.5) * CHUNK_SIZE,
  };
}

export function pointToChunk(x: number, z: number): { col: number; row: number; idx: number } {
  const col = Math.max(0, Math.min(GRID_COLS - 1, Math.floor((x + WORLD_HALF) / CHUNK_SIZE)));
  const row = Math.max(0, Math.min(GRID_ROWS - 1, Math.floor((z + WORLD_HALF) / CHUNK_SIZE)));
  return { col, row, idx: row * GRID_COLS + col };
}

/**
 * Generates a rich, handcrafted Diablo-2-inspired 3x3 modular chunk zone (48x48u).
 * Guarantees wide connected corridors/roads between all 9 chunks, varied landmark POIs
 * (crypt mausoleum, market square fountain, half-timbered barracks, windmill blacksmith,
 * wizard tower library, royal courtyard), smashable barrels/pots/crates, and shrines.
 */
export function generateZoneLayout(zoneId: ZoneId, seed = 1337): ZoneLayout {
  const rand = mulberry32(seed);
  const chunks: ChunkCell[] = [];
  const colliders: BoxCollider[] = [];
  const props: PropPlacement[] = [];
  const destructibles: DestructibleSpec[] = [];
  const shrines: ShrineSpec[] = [];
  const torches: TorchAnchor[] = [];
  const encounterAnchors: ZoneLayout['encounterAnchors'] = [];

  let destructId = 1;
  let shrineId = 1;

  const addBox = (cx: number, cz: number, hw: number, hd: number, chunkIdx: number) => {
    colliders.push({ minX: cx - hw, maxX: cx + hw, minZ: cz - hd, maxZ: cz + hd, chunkIdx });
  };

  const addDestruct = (
    kind: DestructibleSpec['kind'],
    x: number,
    z: number,
    chunkIdx: number,
  ) => {
    const map: Record<DestructibleSpec['kind'], { asset: string; scale: number; r: number; hp: number; mat: DestructibleSpec['material'] }> = {
      barrel: { asset: 'dungeon/barrel_small.gltf', scale: 1.05, r: 0.62, hp: 18, mat: 'wood' },
      crate: { asset: 'dungeon/box_small.gltf', scale: 1.0, r: 0.62, hp: 20, mat: 'wood' },
      pot: { asset: rand() < 0.5 ? 'props/legacy/potA.gltf.glb' : 'props/legacy/potB.gltf.glb', scale: 1.15, r: 0.52, hp: 12, mat: 'pottery' },
      chest: { asset: rand() < 0.35 ? 'dungeon/chest_gold.gltf' : 'dungeon/chest.gltf', scale: 0.95, r: 0.72, hp: 28, mat: 'gold' },
    };
    const spec = map[kind];
    destructibles.push({
      id: destructId++,
      kind,
      asset: spec.asset,
      x,
      z,
      rotY: rand() * Math.PI * 2,
      scale: spec.scale,
      radius: spec.r,
      hp: spec.hp,
      material: spec.mat,
      chunkIdx,
    });
  };

  const themeMatrix: Record<ZoneId, string[]> = {
    crypt: [
      'graveyard', 'armory', 'boss_sanctum',
      'pillar_hall', 'shrine_cross', 'library_wing',
      'crypt_spawn', 'coffin_hall', 'crypt_mausoleum',
    ],
    outpost: [
      'barracks', 'smithy_mill', 'boss_fort',
      'forest_edge', 'market_square', 'guard_camp',
      'outpost_spawn', 'roadside_stalls', 'forest_glade',
    ],
    citadel: [
      'wizard_tower', 'grand_hall', 'boss_cathedral',
      'courtyard_west', 'shrine_plaza', 'alchemy_sanctum',
      'citadel_spawn', 'royal_armory', 'garden_cloister',
    ],
  };

  const themes = themeMatrix[zoneId];

  for (let row = 0; row < GRID_ROWS; row++) {
    for (let col = 0; col < GRID_COLS; col++) {
      const idx = row * GRID_COLS + col;
      const { cx, cz } = chunkCenter(col, row);
      const theme = themes[idx];
      const isSpawn = col === 0 && row === 2;
      const isBoss = col === 2 && row === 0;
      chunks.push({ col, row, idx, theme, cx, cz, visited: isSpawn, isSpawn, isBoss });

      // 1. Outer perimeter boundary walls / trees / fences (keeps world framed like Diablo 2!)
      const perimeterStep = 4;
      const wallScale = zoneId === 'outpost' ? 1.0 : 1.0;
      if (row === 0) {
        // North outer wall
        for (let k = -6; k <= 6; k += perimeterStep) {
          if (zoneId === 'outpost') {
            props.push({ asset: k % 8 === 0 ? 'forest/Tree_1_A_Color1.gltf' : 'town/fence.glb', x: cx + k, y: 0, z: cz - 7.5, rotY: 0, scale: k % 8 === 0 ? 1.15 : 2.8, castShadow: true, chunkIdx: idx });
          } else {
            const wallAsset = k === 0 && isBoss ? 'dungeon/wall_arched.gltf' : Math.abs(k) === 2 ? 'dungeon/wall_cracked.gltf' : 'dungeon/wall.gltf';
            props.push({ asset: wallAsset, x: cx + k, y: 0, z: cz - 7.6, rotY: 0, scale: wallScale, castShadow: true, chunkIdx: idx });
            if (k === -2 || k === 2) {
              props.push({ asset: zoneId === 'citadel' ? 'dungeon/banner_yellow.gltf' : 'dungeon/banner_red.gltf', x: cx + k, y: 0.3, z: cz - 7.0, rotY: 0, scale: 1.0, chunkIdx: idx });
            }
          }
        }
        addBox(cx, cz - 7.8, 8.0, 0.75, idx);
      }
      if (row === GRID_ROWS - 1) {
        // South outer border (low fences/ruins so south camera never gets blocked!)
        for (let k = -6; k <= 6; k += perimeterStep) {
          props.push({
            asset: zoneId === 'crypt' ? 'halloween/fence.gltf' : 'town/fence.glb',
            x: cx + k,
            y: 0,
            z: cz + 7.5,
            rotY: 0,
            scale: zoneId === 'crypt' ? 1.4 : 2.6,
            chunkIdx: idx,
          });
        }
        addBox(cx, cz + 7.8, 8.0, 0.65, idx);
      }
      if (col === 0) {
        // West outer wall
        for (let k = -6; k <= 6; k += perimeterStep) {
          if (zoneId === 'outpost') {
            props.push({ asset: k % 8 === 0 ? 'forest/Tree_2_A_Color1.gltf' : 'forest/Rock_1_J_Color1.gltf', x: cx - 7.5, y: 0, z: cz + k, rotY: rand() * 3, scale: k % 8 === 0 ? 1.15 : 0.9, castShadow: true, chunkIdx: idx });
          } else {
            props.push({ asset: 'dungeon/wall.gltf', x: cx - 7.6, y: 0, z: cz + k, rotY: Math.PI / 2, scale: 1.0, castShadow: true, chunkIdx: idx });
          }
        }
        addBox(cx - 7.8, cz, 0.75, 8.0, idx);
      }
      if (col === GRID_COLS - 1) {
        // East outer wall
        for (let k = -6; k <= 6; k += perimeterStep) {
          if (zoneId === 'outpost') {
            props.push({ asset: k % 8 === 0 ? 'forest/Tree_4_A_Color1.gltf' : 'town/fence.glb', x: cx + 7.5, y: 0, z: cz + k, rotY: Math.PI / 2, scale: k % 8 === 0 ? 1.1 : 2.8, castShadow: true, chunkIdx: idx });
          } else {
            props.push({ asset: 'dungeon/wall.gltf', x: cx + 7.6, y: 0, z: cz + k, rotY: -Math.PI / 2, scale: 1.0, castShadow: true, chunkIdx: idx });
          }
        }
        addBox(cx + 7.8, cz, 0.75, 8.0, idx);
      }

      // 2. Handcrafted thematic POI dressing per chunk (ensures zero monotony!)
      switch (theme) {
        case 'crypt_spawn': {
          // Iconic starting crypt arch + warm twin lanterns + smashable starter barrels
          props.push({ asset: 'halloween/arch.gltf', x: cx - 2.4, y: 0, z: cz - 3.6, rotY: 0, scale: 1.15, castShadow: true, chunkIdx: idx });
          props.push({ asset: 'halloween/lantern_standing.gltf', x: cx - 4.4, y: 0, z: cz - 2.2, rotY: 0.4, scale: 1.0, chunkIdx: idx });
          props.push({ asset: 'halloween/lantern_standing.gltf', x: cx + 3.6, y: 0, z: cz - 3.0, rotY: -0.3, scale: 1.0, chunkIdx: idx });
          props.push({ asset: 'halloween/coffin.gltf', x: cx - 4.6, y: 0, z: cz + 2.4, rotY: 0.25, scale: 1.05, castShadow: true, chunkIdx: idx });
          addBox(cx - 4.6, cz + 2.4, 0.9, 1.4, idx);
          torches.push({ x: cx - 4.4, y: 2.3, z: cz - 2.2, color: 0xffa042, intensity: 2.4 });
          torches.push({ x: cx + 3.6, y: 2.3, z: cz - 3.0, color: 0xffa042, intensity: 2.4 });
          addDestruct('barrel', cx + 4.4, cz + 1.8, idx);
          addDestruct('pot', cx + 5.2, cz + 2.8, idx);
          addDestruct('crate', cx - 1.8, cz + 4.6, idx);
          break;
        }
        case 'pillar_hall': {
          for (const [px, pz] of [[-3.6, -3.4], [3.6, -3.4], [-3.6, 3.4], [3.6, 3.4]]) {
            props.push({ asset: 'dungeon/column.gltf', x: cx + px, y: 0, z: cz + pz, rotY: 0, scale: 1.25, castShadow: true, chunkIdx: idx });
            addBox(cx + px, cz + pz, 0.72, 0.72, idx);
          }
          props.push({ asset: 'dungeon/candle_triple.gltf', x: cx - 3.6, y: 0, z: cz - 2.2, rotY: 0, scale: 1.15, chunkIdx: idx });
          torches.push({ x: cx, y: 2.2, z: cz, color: 0xff9238, intensity: 2.2 });
          addDestruct('barrel', cx - 5.4, cz, idx);
          addDestruct('pot', cx + 5.4, cz - 1.2, idx);
          addDestruct('pot', cx + 5.2, cz + 0.4, idx);
          encounterAnchors.push({ x: cx, z: cz, chunkIdx: idx, count: 5 });
          break;
        }
        case 'graveyard': {
          for (const [gx, gz, a] of [[-4.2, -2.5, 0.1], [-1.5, -3.2, -0.1], [2.4, -2.2, 0.15], [-3.2, 2.8, -0.2], [3.6, 2.4, 0.1]]) {
            props.push({ asset: gx < 0 ? 'halloween/grave_A.gltf' : 'halloween/grave_B.gltf', x: cx + gx, y: 0, z: cz + gz, rotY: a, scale: 0.9, castShadow: true, chunkIdx: idx });
            addBox(cx + gx, cz + gz, 0.75, 0.55, idx);
          }
          props.push({ asset: 'halloween/tree_dead_large.gltf', x: cx + 4.8, y: 0, z: cz - 4.2, rotY: 0.5, scale: 0.95, castShadow: true, chunkIdx: idx });
          addBox(cx + 4.8, cz - 4.2, 0.9, 0.9, idx);
          props.push({ asset: 'halloween/ribcage.gltf', x: cx, y: 0, z: cz + 0.6, rotY: 0.7, scale: 1.0, chunkIdx: idx });
          addDestruct('chest', cx - 4.8, cz - 5.0, idx);
          addDestruct('pot', cx + 1.2, cz + 4.2, idx);
          encounterAnchors.push({ x: cx, z: cz, chunkIdx: idx, count: 5, isElite: true });
          break;
        }
        case 'crypt_mausoleum': {
          // Giant gothic crypt centerpiece landmark!
          props.push({ asset: 'halloween/crypt.gltf', x: cx + 1.6, y: 0, z: cz - 1.8, rotY: -0.25, scale: 0.72, castShadow: true, chunkIdx: idx });
          addBox(cx + 1.6, cz - 1.8, 2.3, 2.8, idx);
          props.push({ asset: 'halloween/lantern_standing.gltf', x: cx - 3.0, y: 0, z: cz + 1.5, rotY: 0.2, scale: 1.05, chunkIdx: idx });
          torches.push({ x: cx - 3.0, y: 2.4, z: cz + 1.5, color: 0x62ffd0, intensity: 2.3 });
          addDestruct('chest', cx - 4.2, cz - 3.8, idx);
          addDestruct('barrel', cx - 4.8, cz + 3.6, idx);
          addDestruct('pot', cx + 4.6, cz + 3.8, idx);
          encounterAnchors.push({ x: cx - 3.2, z: cz + 0.4, chunkIdx: idx, count: 5 });
          break;
        }
        case 'armory':
        case 'royal_armory': {
          props.push({ asset: 'dungeon/table_long.gltf', x: cx - 2.6, y: 0, z: cz - 2.4, rotY: 0, scale: 1.0, castShadow: true, chunkIdx: idx });
          addBox(cx - 2.6, cz - 2.4, 1.0, 2.0, idx);
          props.push({ asset: 'props/legacy/weaponRack.gltf.glb', x: cx + 3.4, y: 0, z: cz - 4.4, rotY: 0, scale: 1.25, castShadow: true, chunkIdx: idx });
          props.push({ asset: 'props/rpg/anvil.gltf', x: cx + 3.6, y: 0, z: cz + 2.4, rotY: 0.5, scale: 1.0, castShadow: true, chunkIdx: idx });
          addBox(cx + 3.6, cz + 2.4, 0.85, 0.55, idx);
          addDestruct('crate', cx - 4.8, cz + 3.2, idx);
          addDestruct('barrel', cx - 3.6, cz + 3.8, idx);
          addDestruct('chest', cx + 5.2, cz - 2.2, idx);
          encounterAnchors.push({ x: cx + 0.5, z: cz + 0.5, chunkIdx: idx, count: 5 });
          break;
        }
        case 'library_wing':
        case 'alchemy_sanctum': {
          props.push({ asset: 'props/legacy/bookcaseFilled.gltf.glb', x: cx - 4.2, y: 0, z: cz - 4.4, rotY: 0, scale: 1.22, castShadow: true, chunkIdx: idx });
          props.push({ asset: 'props/legacy/bookcaseFilled_broken.gltf.glb', x: cx + 0.2, y: 0, z: cz - 4.4, rotY: 0, scale: 1.22, castShadow: true, chunkIdx: idx });
          addBox(cx - 2.0, cz - 4.4, 3.4, 0.75, idx);
          props.push({ asset: 'props/spooky/cauldron.glb', x: cx + 2.6, y: 0, z: cz + 1.2, rotY: 0, scale: 1.25, castShadow: true, chunkIdx: idx });
          addBox(cx + 2.6, cz + 1.2, 0.85, 0.85, idx);
          props.push({ asset: 'props/legacy/potionLarge_red.gltf.glb', x: cx + 1.4, y: 0, z: cz + 2.1, rotY: 0, scale: 1.2, chunkIdx: idx });
          props.push({ asset: 'props/legacy/potionLarge_blue.gltf.glb', x: cx + 3.7, y: 0, z: cz + 0.4, rotY: 0, scale: 1.2, chunkIdx: idx });
          torches.push({ x: cx + 2.6, y: 1.8, z: cz + 1.2, color: 0xa65eff, intensity: 2.5 });
          addDestruct('pot', cx - 4.2, cz + 2.6, idx);
          addDestruct('pot', cx - 3.0, cz + 3.4, idx);
          addDestruct('chest', cx + 4.8, cz - 3.6, idx);
          encounterAnchors.push({ x: cx - 1.0, z: cz + 0.8, chunkIdx: idx, count: 5, isElite: true });
          break;
        }
        case 'coffin_hall': {
          props.push({ asset: 'halloween/coffin_decorated.gltf', x: cx - 2.8, y: 0, z: cz - 1.2, rotY: Math.PI / 2, scale: 1.1, castShadow: true, chunkIdx: idx });
          props.push({ asset: 'halloween/coffin.gltf', x: cx + 2.8, y: 0, z: cz + 1.4, rotY: Math.PI / 2, scale: 1.1, castShadow: true, chunkIdx: idx });
          addBox(cx - 2.8, cz - 1.2, 1.4, 0.85, idx);
          addBox(cx + 2.8, cz + 1.4, 1.4, 0.85, idx);
          addDestruct('barrel', cx - 4.4, cz + 3.8, idx);
          addDestruct('pot', cx + 4.4, cz - 3.6, idx);
          encounterAnchors.push({ x: cx, z: cz, chunkIdx: idx, count: 4 });
          break;
        }
        case 'shrine_cross':
        case 'shrine_plaza': {
          // Iconic Diablo 2 Shrine Plaza in the dead center of the zone!
          props.push({ asset: 'halloween/shrine_candles.gltf', x: cx, y: 0, z: cz, rotY: 0, scale: 1.2, castShadow: true, chunkIdx: idx });
          addBox(cx, cz, 0.85, 0.85, idx);
          const sKind = zoneId === 'crypt' ? 'frenzy' : 'healing';
          shrines.push({
            id: shrineId++,
            kind: sKind,
            label: sKind === 'frenzy' ? '광란의 성소' : '치유의 성소',
            x: cx,
            z: cz + 1.6,
            color: sKind === 'frenzy' ? 0xff7a2e : 0x4dff9e,
            used: false,
            chunkIdx: idx,
          });
          torches.push({ x: cx, y: 2.4, z: cz, color: sKind === 'frenzy' ? 0xff7a2e : 0x4dff9e, intensity: 2.8 });
          for (const [bx, bz] of [[-4.8, -4.4], [4.8, -4.4], [-4.8, 4.4], [4.8, 4.4]]) {
            props.push({ asset: 'dungeon/pillar.gltf', x: cx + bx, y: 0, z: cz + bz, rotY: 0, scale: 1.1, castShadow: true, chunkIdx: idx });
            addBox(cx + bx, cz + bz, 0.65, 0.65, idx);
          }
          addDestruct('pot', cx - 2.8, cz + 3.2, idx);
          addDestruct('barrel', cx + 3.0, cz - 2.8, idx);
          encounterAnchors.push({ x: cx + 2.8, z: cz + 2.6, chunkIdx: idx, count: 5 });
          break;
        }
        // --- ZONE 2: HUMAN OUTPOST & VILLAGE (Kenney Fantasy Town + KayKit Forest/RPG!) ---
        case 'outpost_spawn': {
          props.push({ asset: 'town/fenceGate.glb', x: cx, y: 0, z: cz - 5.2, rotY: 0, scale: 2.8, castShadow: true, chunkIdx: idx });
          props.push({ asset: 'town/lantern.glb', x: cx - 3.6, y: 0, z: cz - 3.4, rotY: 0, scale: 2.6, chunkIdx: idx });
          props.push({ asset: 'forest/Tree_1_A_Color1.gltf', x: cx - 5.2, y: 0, z: cz + 2.2, rotY: 0.4, scale: 1.05, castShadow: true, chunkIdx: idx });
          addBox(cx - 5.2, cz + 2.2, 0.9, 0.9, idx);
          torches.push({ x: cx - 3.6, y: 2.5, z: cz - 3.4, color: 0xffb85c, intensity: 2.5 });
          addDestruct('barrel', cx + 4.2, cz + 2.4, idx);
          addDestruct('crate', cx + 5.2, cz + 1.4, idx);
          break;
        }
        case 'market_square': {
          // Charming human town square with stone fountain, red/green market stalls, carts & shrine!
          props.push({ asset: 'town/fountainRoundDetail.glb', x: cx, y: 0, z: cz, rotY: 0, scale: 1.8, castShadow: true, chunkIdx: idx });
          addBox(cx, cz, 1.85, 1.85, idx);
          props.push({ asset: 'town/stallRed.glb', x: cx - 4.8, y: 0, z: cz - 3.6, rotY: 0.4, scale: 2.2, castShadow: true, chunkIdx: idx });
          props.push({ asset: 'town/stallGreen.glb', x: cx + 4.8, y: 0, z: cz - 3.2, rotY: -0.45, scale: 2.2, castShadow: true, chunkIdx: idx });
          addBox(cx - 4.8, cz - 3.6, 1.15, 1.15, idx);
          addBox(cx + 4.8, cz - 3.2, 1.15, 1.15, idx);
          props.push({ asset: 'town/cart.glb', x: cx - 4.2, y: 0, z: cz + 4.2, rotY: 0.6, scale: 2.1, castShadow: true, chunkIdx: idx });
          shrines.push({
            id: shrineId++,
            kind: 'fortune',
            label: '약탈의 성소',
            x: cx,
            z: cz + 2.6,
            color: 0xffd84a,
            used: false,
            chunkIdx: idx,
          });
          torches.push({ x: cx, y: 2.5, z: cz, color: 0xffd84a, intensity: 2.6 });
          addDestruct('barrel', cx + 3.6, cz + 4.0, idx);
          addDestruct('crate', cx + 4.8, cz + 3.4, idx);
          encounterAnchors.push({ x: cx - 2.6, z: cz + 2.2, chunkIdx: idx, count: 6, isElite: true });
          break;
        }
        case 'barracks': {
          // Charming half-timbered human barracks house facade (Kenney Fantasy Town!)
          for (let wx = -3; wx <= 3; wx += 3) {
            const wall = wx === 0 ? 'town/wallWoodDoor.glb' : 'town/wallWoodWindowShutters.glb';
            props.push({ asset: wall, x: cx + wx, y: 0, z: cz - 2.4, rotY: Math.PI / 2, scale: 2.9, castShadow: true, chunkIdx: idx });
            props.push({ asset: 'town/roofHighGable.glb', x: cx + wx, y: 2.85, z: cz - 2.4, rotY: 0, scale: 2.9, castShadow: true, chunkIdx: idx });
          }
          addBox(cx, cz - 2.4, 4.6, 1.5, idx);
          props.push({ asset: 'props/legacy/weaponRack.gltf.glb', x: cx - 4.8, y: 0, z: cz + 2.2, rotY: 0.6, scale: 1.2, castShadow: true, chunkIdx: idx });
          props.push({ asset: 'town/bannerRed.glb', x: cx + 4.6, y: 0, z: cz - 1.0, rotY: 0, scale: 2.4, chunkIdx: idx });
          addDestruct('barrel', cx - 2.8, cz + 3.2, idx);
          addDestruct('crate', cx + 3.8, cz + 3.4, idx);
          addDestruct('chest', cx + 5.2, cz - 4.8, idx);
          encounterAnchors.push({ x: cx, z: cz + 2.5, chunkIdx: idx, count: 6 });
          break;
        }
        case 'smithy_mill': {
          props.push({ asset: 'town/windmill.glb', x: cx + 3.2, y: 0, z: cz - 2.6, rotY: -0.4, scale: 2.0, castShadow: true, chunkIdx: idx });
          addBox(cx + 3.2, cz - 2.6, 1.8, 1.8, idx);
          props.push({ asset: 'props/rpg/anvil.gltf', x: cx - 2.8, y: 0, z: cz + 0.8, rotY: 0.4, scale: 1.05, castShadow: true, chunkIdx: idx });
          props.push({ asset: 'props/rpg/grindstone.gltf', x: cx - 4.4, y: 0, z: cz + 1.8, rotY: -0.5, scale: 1.05, chunkIdx: idx });
          addBox(cx - 3.5, cz + 1.2, 1.4, 1.0, idx);
          torches.push({ x: cx - 2.8, y: 2.0, z: cz + 0.8, color: 0xff8232, intensity: 2.6 });
          addDestruct('barrel', cx - 1.2, cz + 4.4, idx);
          addDestruct('crate', cx + 4.8, cz + 3.2, idx);
          encounterAnchors.push({ x: cx - 1.0, z: cz - 2.0, chunkIdx: idx, count: 5 });
          break;
        }
        case 'forest_edge':
        case 'forest_glade':
        case 'roadside_stalls':
        case 'guard_camp': {
          props.push({ asset: 'forest/Tree_1_A_Color1.gltf', x: cx - 4.5, y: 0, z: cz - 3.5, rotY: 0.3, scale: 1.1, castShadow: true, chunkIdx: idx });
          props.push({ asset: 'forest/Tree_4_A_Color1.gltf', x: cx + 4.4, y: 0, z: cz + 3.2, rotY: 1.2, scale: 1.05, castShadow: true, chunkIdx: idx });
          addBox(cx - 4.5, cz - 3.5, 0.9, 0.9, idx);
          addBox(cx + 4.4, cz + 3.2, 0.9, 0.9, idx);
          props.push({ asset: 'forest/Rock_1_J_Color1.gltf', x: cx + 3.2, y: 0, z: cz - 3.6, rotY: 0.8, scale: 0.75, castShadow: true, chunkIdx: idx });
          addBox(cx + 3.2, cz - 3.6, 1.1, 1.0, idx);
          if (theme === 'roadside_stalls' || theme === 'guard_camp') {
            props.push({ asset: 'town/stallRed.glb', x: cx - 2.4, y: 0, z: cz + 2.6, rotY: 0.2, scale: 2.1, castShadow: true, chunkIdx: idx });
            addBox(cx - 2.4, cz + 2.6, 1.1, 1.1, idx);
          }
          addDestruct('barrel', cx - 1.8, cz - 1.6, idx);
          addDestruct('crate', cx + 1.8, cz + 1.6, idx);
          encounterAnchors.push({ x: cx, z: cz, chunkIdx: idx, count: 5 });
          break;
        }
        // --- ZONE 3: ROYAL CITADEL & WIZARD'S TOWER ---
        case 'citadel_spawn': {
          props.push({ asset: 'town/wallArch.glb', x: cx, y: 0, z: cz - 4.8, rotY: 0, scale: 3.0, castShadow: true, chunkIdx: idx });
          props.push({ asset: 'dungeon/banner_yellow.gltf', x: cx - 3.2, y: 0.2, z: cz - 4.4, rotY: 0, scale: 1.1, chunkIdx: idx });
          props.push({ asset: 'dungeon/banner_blue.gltf', x: cx + 3.2, y: 0.2, z: cz - 4.4, rotY: 0, scale: 1.1, chunkIdx: idx });
          torches.push({ x: cx, y: 2.8, z: cz - 3.5, color: 0xffcf6e, intensity: 2.6 });
          addDestruct('pot', cx + 4.2, cz + 2.2, idx);
          addDestruct('barrel', cx - 4.4, cz + 2.4, idx);
          break;
        }
        case 'wizard_tower': {
          // Genuine curved-wall conical-roof Wizard's Tower centerpiece (Kenney wallCurved + roofHighPoint!)
          for (let q = 0; q < 4; q++) {
            const ang = (q * Math.PI) / 2;
            const tx = cx + Math.cos(ang + Math.PI / 4) * 1.4;
            const tz = cz - 1.8 + Math.sin(ang + Math.PI / 4) * 1.4;
            props.push({ asset: 'town/wallCurved.glb', x: tx, y: 0, z: tz, rotY: ang, scale: 2.8, castShadow: true, chunkIdx: idx });
          }
          props.push({ asset: 'town/roofHighPoint.glb', x: cx, y: 2.8, z: cz - 1.8, rotY: 0, scale: 3.4, castShadow: true, chunkIdx: idx });
          addBox(cx, cz - 1.8, 2.2, 2.2, idx);
          props.push({ asset: 'props/legacy/bookcaseFilled.gltf.glb', x: cx - 4.6, y: 0, z: cz + 2.6, rotY: 0.6, scale: 1.2, castShadow: true, chunkIdx: idx });
          props.push({ asset: 'props/spooky/cauldron.glb', x: cx + 4.2, y: 0, z: cz + 2.4, rotY: 0, scale: 1.25, castShadow: true, chunkIdx: idx });
          torches.push({ x: cx, y: 3.0, z: cz + 1.0, color: 0xb970ff, intensity: 2.9 });
          addDestruct('chest', cx + 4.8, cz - 4.4, idx);
          addDestruct('pot', cx - 3.2, cz + 4.2, idx);
          encounterAnchors.push({ x: cx, z: cz + 3.4, chunkIdx: idx, count: 6, isElite: true });
          break;
        }
        case 'grand_hall':
        case 'courtyard_west':
        case 'garden_cloister': {
          props.push({ asset: 'dungeon/table_long.gltf', x: cx, y: 0, z: cz - 2.0, rotY: Math.PI / 2, scale: 1.1, castShadow: true, chunkIdx: idx });
          addBox(cx, cz - 2.0, 2.1, 1.0, idx);
          props.push({ asset: 'dungeon/coin_stack_large.gltf', x: cx + 3.8, y: 0, z: cz - 3.8, rotY: 0.2, scale: 1.25, chunkIdx: idx });
          props.push({ asset: 'town/pillarStone.glb', x: cx - 4.4, y: 0, z: cz + 3.4, rotY: 0, scale: 2.6, castShadow: true, chunkIdx: idx });
          props.push({ asset: 'town/pillarStone.glb', x: cx + 4.4, y: 0, z: cz + 3.4, rotY: 0, scale: 2.6, castShadow: true, chunkIdx: idx });
          addBox(cx - 4.4, cz + 3.4, 0.75, 0.75, idx);
          addBox(cx + 4.4, cz + 3.4, 0.75, 0.75, idx);
          addDestruct('pot', cx - 3.8, cz - 3.8, idx);
          addDestruct('barrel', cx + 4.6, cz + 0.6, idx);
          encounterAnchors.push({ x: cx, z: cz + 2.2, chunkIdx: idx, count: 6 });
          break;
        }
        // --- BOSS SANCTUM (Always spacious, dramatic, framed by pillars & banners!) ---
        case 'boss_sanctum':
        case 'boss_fort':
        case 'boss_cathedral': {
          for (const [px, pz] of [[-5.2, -4.6], [5.2, -4.6], [-5.2, 4.6], [5.2, 4.6]]) {
            props.push({ asset: 'dungeon/column.gltf', x: cx + px, y: 0, z: cz + pz, rotY: 0, scale: 1.35, castShadow: true, chunkIdx: idx });
            addBox(cx + px, cz + pz, 0.78, 0.78, idx);
          }
          props.push({ asset: 'dungeon/chest_gold.gltf', x: cx + 5.0, y: 0, z: cz - 5.6, rotY: -0.4, scale: 1.1, chunkIdx: idx });
          torches.push({ x: cx - 5.2, y: 2.6, z: cz - 4.6, color: 0xff5a38, intensity: 2.9 });
          torches.push({ x: cx + 5.2, y: 2.6, z: cz - 4.6, color: 0xff5a38, intensity: 2.9 });
          addDestruct('barrel', cx - 5.6, cz, idx);
          addDestruct('pot', cx + 5.6, cz, idx);
          break;
        }
      }
    }
  }

  const spawn = chunkCenter(0, 2);
  const boss = chunkCenter(2, 0);

  return {
    zoneId,
    chunks,
    spawnPoint: { x: spawn.cx, z: spawn.cz + 1.5 },
    bossPoint: { x: boss.cx, z: boss.cz - 0.5 },
    portalPoint: { x: boss.cx, z: boss.cz - 4.6 },
    colliders,
    props,
    destructibles,
    shrines,
    torches,
    encounterAnchors,
  };
}

/**
 * Pure circle-vs-AABB slide resolver using chunk-filtered colliders (O(1) per frame!).
 */
export function resolveWorldCollision(
  x: number,
  z: number,
  radius: number,
  layout: ZoneLayout,
): { x: number; z: number } {
  const limit = WORLD_HALF - 1.15 - radius;
  let rx = Math.max(-limit, Math.min(limit, x));
  let rz = Math.max(-limit, Math.min(limit, z));

  const { col, row } = pointToChunk(rx, rz);
  for (let i = 0; i < layout.colliders.length; i++) {
    const b = layout.colliders[i];
    const bCol = b.chunkIdx % GRID_COLS;
    const bRow = Math.floor(b.chunkIdx / GRID_COLS);
    if (Math.abs(bCol - col) > 1 || Math.abs(bRow - row) > 1) continue;

    const closestX = Math.max(b.minX, Math.min(rx, b.maxX));
    const closestZ = Math.max(b.minZ, Math.min(rz, b.maxZ));
    const dx = rx - closestX;
    const dz = rz - closestZ;
    const d2 = dx * dx + dz * dz;
    if (d2 < radius * radius) {
      if (d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const push = radius - d;
        rx += (dx / d) * push;
        rz += (dz / d) * push;
      } else {
        // Inside AABB: push out along nearest face
        const penL = Math.abs(rx - b.minX);
        const penR = Math.abs(b.maxX - rx);
        const penT = Math.abs(rz - b.minZ);
        const penB = Math.abs(b.maxZ - rz);
        const m = Math.min(penL, penR, penT, penB);
        if (m === penL) rx = b.minX - radius;
        else if (m === penR) rx = b.maxX + radius;
        else if (m === penT) rz = b.minZ - radius;
        else rz = b.maxZ + radius;
      }
    }
  }
  return { x: rx, z: rz };
}
