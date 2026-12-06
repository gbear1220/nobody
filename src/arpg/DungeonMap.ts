import { ACT_LIGHTING, type ActId, type StageLightingSpec } from './StageCatalog';

export const TILE_SIZE = 4; // Exact KayKit Dungeon 1.1 large floor & wall module width (4.0u)
export const MAP_COLS = 16;
export const MAP_ROWS = 16;

export type RoomCode = '.' | 'A' | 'H' | 'C' | 'W' | 'E' | 'B' | 'F' | 'P' | 'R' | 'K';

export interface FloorTileSpec {
  col: number;
  row: number;
  x: number;
  z: number;
  room: Exclude<RoomCode, '.'>;
  asset: string;
  rotY: number;
}

export interface StaticPropSpec {
  asset: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
  scale: number;
  castShadow?: boolean;
}

export interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface DestructibleSpec {
  id: number;
  name: string;
  kind: 'barrel' | 'crate' | 'pot' | 'chest';
  asset: string;
  x: number;
  z: number;
  rotY: number;
  scale: number;
  radius: number;
  hp: number;
  material: 'wood' | 'pottery' | 'gold';
  guaranteedLoot?: 'magic' | 'rare' | 'unique';
}

export interface TorchSpec {
  x: number;
  y: number;
  z: number;
  color: number;
  intensity: number;
  hasFlame: boolean;
}

export interface AdventurerPartySpec {
  id: string;
  name: string;
  roomName: string;
  homeX: number;
  homeZ: number;
  aggroRadius: number;
  leashRadius: number;
  members: Array<{ archetypeId: string; offsetX: number; offsetZ: number; facing: number }>;
}

export interface MapPortalSpec {
  id: string;
  kind: 'next' | 'prev';
  label: string;
  targetStageId: string;
  x: number;
  z: number;
  radius: number;
  lockedByBoss?: boolean;
  colorHex: number;
}

export interface CatacombMap {
  stageId: string;
  stageName: string;
  act: ActId;
  seed: number;
  cols: number;
  rows: number;
  grid: RoomCode[][];
  areaNames: string[][];
  floors: FloorTileSpec[];
  props: StaticPropSpec[];
  colliders: BoxCollider[];
  destructibles: DestructibleSpec[];
  torches: TorchSpec[];
  parties: AdventurerPartySpec[];
  portals: MapPortalSpec[];
  spawnPoint: { x: number; z: number };
  returnPoint: { x: number; z: number };
  bossPoint: { x: number; z: number };
  lighting: StageLightingSpec;
}

/**
 * Handcrafted non-rectangular Diablo-style Catacomb footprint (16x16 tiles, 4u each = 64x64u):
 *   A = Awakening Crypt (SW) — Lone Skeleton wakes up; destructibles + scouting duo
 *   H = Arched Stone Corridors / Bridges connecting chambers
 *   C = Central Pillared Nave — Iron grates, pillars, full 4-man Adventurer Raid Party (Tank+Mage+Ranger+Healer)
 *   W = West Armory Wing — Wood plank floor, weapon racks, Vanguard Party + Gold Weapon Chest
 *   E = East Ossuary Library — Rocky dirt floor, bookcases, cauldron, Cleric+Pyromancer Ambush Party
 *   B = High Sanctum Boss Arena (NE) — Paladin Commander Alaric + Royal Cleric + Archmage!
 */
const LAYOUT_ROWS: string[] = [
  '..........BBBBB.',
  '..........BBBBB.',
  '..........BBBBB.',
  '..........BBBBB.',
  '..WWWW......HH..',
  '..WWWW..CCCCCC..',
  '..WWWWHHCCCCCC..',
  '..WWWWHHCCCCCC..',
  '........CCCCCCEE',
  '........CCCCCCEE',
  '.........HH..EEE',
  '.........HH..EEE',
  '.....AAAAAA.....',
  '.....AAAAAA.....',
  '.....AAAAAA.....',
  '.....AAAAAA.....',
];

export function cellToWorld(
  col: number,
  row: number,
  cols = MAP_COLS,
  rows = MAP_ROWS,
): { x: number; z: number } {
  return {
    x: (col - cols * 0.5 + 0.5) * TILE_SIZE,
    z: (row - rows * 0.5 + 0.5) * TILE_SIZE,
  };
}

export function worldToCell(
  x: number,
  z: number,
  cols = MAP_COLS,
  rows = MAP_ROWS,
): { col: number; row: number } {
  return {
    col: Math.floor(x / TILE_SIZE + cols * 0.5),
    row: Math.floor(z / TILE_SIZE + rows * 0.5),
  };
}

export function isCellWalkable(grid: RoomCode[][], col: number, row: number): boolean {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  if (row < 0 || row >= rows || col < 0 || col >= cols) return false;
  return grid[row][col] !== '.';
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

export function buildCatacombMap(seed = 2026): CatacombMap {
  const rand = mulberry32(seed);
  const grid: RoomCode[][] = LAYOUT_ROWS.map((line) => line.split('') as RoomCode[]);
  const floors: FloorTileSpec[] = [];
  const props: StaticPropSpec[] = [];
  const colliders: BoxCollider[] = [];
  const destructibles: DestructibleSpec[] = [];
  const torches: TorchSpec[] = [];

  let nextDestructId = 1;

  const addBox = (cx: number, cz: number, hw: number, hd: number) => {
    colliders.push({ minX: cx - hw, maxX: cx + hw, minZ: cz - hd, maxZ: cz + hd });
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
      barrel: { name: '오래된 나무통', asset: 'dungeon/barrel_large.gltf', scale: 0.92, r: 0.68, hp: 22, mat: 'wood' },
      crate: { name: '원정대 보급 상자', asset: 'dungeon/box_small.gltf', scale: 1.05, r: 0.66, hp: 24, mat: 'wood' },
      pot: {
        name: '묘역 도자기 항아리',
        asset: rand() < 0.5 ? 'props/legacy/potA.gltf.glb' : 'props/legacy/potB.gltf.glb',
        scale: 1.18,
        r: 0.54,
        hp: 16,
        mat: 'pottery',
      },
      chest: {
        name: guaranteedLoot ? '황금 보물 상자' : '잠긴 보물 상자',
        asset: guaranteedLoot ? 'dungeon/chest_gold.gltf' : 'dungeon/chest.gltf',
        scale: 1.02,
        r: 0.78,
        hp: 34,
        mat: 'gold',
      },
    };
    const cfg = table[kind];
    destructibles.push({
      id: nextDestructId++,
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

  // 1. Build 100% 3D KayKit Dungeon Floor Tiles + Organic Perimeter Walls!
  for (let row = 0; row < MAP_ROWS; row++) {
    for (let col = 0; col < MAP_COLS; col++) {
      const code = grid[row][col];
      if (code === '.') continue;
      const { x, z } = cellToWorld(col, row);

      // Select room-authentic 3D floor tile asset
      let floorAsset = 'dungeon/floor_tile_large.gltf';
      const roll = rand();
      if (code === 'W') {
        floorAsset = roll < 0.72 ? 'dungeon/floor_wood_large_dark.gltf' : 'dungeon/floor_wood_large.gltf';
      } else if (code === 'E') {
        floorAsset = roll < 0.55 ? 'dungeon/floor_dirt_large_rocky.gltf' : roll < 0.8 ? 'dungeon/floor_dirt_large.gltf' : 'dungeon/floor_tile_large_rocks.gltf';
      } else if (code === 'C') {
        // Central Nave gets dramatic iron grates along the central axis!
        if ((col === 10 || col === 11) && (row === 7 || row === 8)) {
          floorAsset = 'dungeon/floor_tile_big_grate.gltf';
        } else if (roll < 0.16) {
          floorAsset = 'dungeon/floor_tile_large_rocks.gltf';
        }
      } else if (code === 'B') {
        if (col === 12 && (row === 1 || row === 2)) {
          floorAsset = 'dungeon/floor_tile_big_grate.gltf';
        } else if (roll < 0.14) {
          floorAsset = 'dungeon/floor_tile_large_rocks.gltf';
        }
      } else if (code === 'A') {
        if (roll < 0.24) floorAsset = 'dungeon/floor_tile_large_rocks.gltf';
      } else if (code === 'H') {
        if ((col + row) % 2 === 0 && roll < 0.45) floorAsset = 'dungeon/floor_tile_big_grate.gltf';
      }

      const rotY = floorAsset.includes('grate') || floorAsset.includes('wood') ? 0 : Math.floor(rand() * 4) * (Math.PI / 2);
      floors.push({ col, row, x, z, room: code, asset: floorAsset, rotY });

      // Check 4 cardinal neighbors for perimeter walls:
      // Camera sits at (+X, +Y, +Z) looking toward (-X, 0, -Z) ->
      //   North (row-1, -Z) & West (col-1, -X) are BACK walls -> Full height walls + Torches + Banners!
      //   South (row+1, +Z) & East (col+1, +X) are FRONT walls -> Low parapets/barriers so camera NEVER clips!
      const nVoid = !isCellWalkable(grid, col, row - 1);
      const wVoid = !isCellWalkable(grid, col - 1, row);
      const sVoid = !isCellWalkable(grid, col, row + 1);
      const eVoid = !isCellWalkable(grid, col + 1, row);

      if (nVoid) {
        const wallZ = z - TILE_SIZE * 0.5;
        let wallAsset = 'dungeon/wall.gltf';
        if (code === 'B' && col === 12) wallAsset = 'dungeon/wall_archedwindow_gated.gltf';
        else if ((col + row) % 3 === 0) wallAsset = 'dungeon/wall_arched.gltf';
        else if ((col + row) % 4 === 1) wallAsset = 'dungeon/wall_cracked.gltf';
        props.push({ asset: wallAsset, x, y: 0, z: wallZ, rotY: 0, scale: 1.0, castShadow: true });

        // Mounted burning wall torches + banners on back North walls!
        if ((col % 2 === 0) && wallAsset !== 'dungeon/wall_archedwindow_gated.gltf') {
          props.push({ asset: 'dungeon/torch_mounted.gltf', x, y: 2.35, z: wallZ + 0.52, rotY: 0, scale: 1.15 });
          torches.push({
            x,
            y: 2.95,
            z: wallZ + 0.85,
            color: code === 'B' ? 0xffb347 : 0xff8c36,
            intensity: code === 'B' ? 3.2 : 2.6,
            hasFlame: true,
          });
        } else if (col % 2 === 1 && (code === 'B' || code === 'C' || code === 'A')) {
          const banner = code === 'B' ? 'dungeon/banner_yellow.gltf' : code === 'C' ? 'dungeon/banner_shield_red.gltf' : 'dungeon/banner_red.gltf';
          props.push({ asset: banner, x, y: 0.45, z: wallZ + 0.55, rotY: 0, scale: 1.0 });
        }
      }

      if (wVoid) {
        const wallX = x - TILE_SIZE * 0.5;
        let wallAsset = 'dungeon/wall.gltf';
        if ((row + col) % 3 === 1) wallAsset = 'dungeon/wall_cracked.gltf';
        else if (code === 'W' && row === 5) wallAsset = 'dungeon/wall_shelves.gltf';
        props.push({ asset: wallAsset, x: wallX, y: 0, z, rotY: Math.PI / 2, scale: 1.0, castShadow: true });

        if (row % 2 === 0) {
          props.push({ asset: 'dungeon/torch_mounted.gltf', x: wallX + 0.52, y: 2.35, z, rotY: Math.PI / 2, scale: 1.15 });
          torches.push({
            x: wallX + 0.85,
            y: 2.95,
            z,
            color: 0xff8a36,
            intensity: 2.5,
            hasFlame: true,
          });
        }
      }

      // Low foreground stone barriers on South & East borders so isometric camera sees cleanly into every room!
      if (sVoid) {
        const edgeZ = z + TILE_SIZE * 0.5;
        props.push({
          asset: col % 2 === 0 ? 'dungeon/barrier.gltf' : 'dungeon/barrier_column.gltf',
          x,
          y: 0,
          z: edgeZ - 0.15,
          rotY: 0,
          scale: 1.0,
          castShadow: true,
        });
      }
      if (eVoid) {
        const edgeX = x + TILE_SIZE * 0.5;
        props.push({
          asset: row % 2 === 0 ? 'dungeon/barrier.gltf' : 'dungeon/barrier_column.gltf',
          x: edgeX - 0.15,
          y: 0,
          z,
          rotY: Math.PI / 2,
          scale: 1.0,
          castShadow: true,
        });
      }
    }
  }

  // 2. Handcrafted Room Architecture, Story Props, Archways & Destructibles!

  // === CHAMBER A: Awakening Crypt (cols 5..10, rows 12..15) ===
  const spawnCell = cellToWorld(6, 14);
  const spawnPoint = { x: spawnCell.x, z: spawnCell.z };

  // Hero's cracked stone sarcophagus & grave candles right next to spawn
  const coffinPos = cellToWorld(5, 13);
  props.push({ asset: 'halloween/coffin_decorated.gltf', x: coffinPos.x + 0.4, y: 0, z: coffinPos.z, rotY: 0.25, scale: 1.15, castShadow: true });
  addBox(coffinPos.x + 0.4, coffinPos.z, 1.15, 1.5, );
  props.push({ asset: 'dungeon/candle_triple.gltf', x: coffinPos.x + 1.8, y: 0, z: coffinPos.z - 1.1, rotY: 0, scale: 1.25 });
  torches.push({ x: coffinPos.x + 1.8, y: 1.4, z: coffinPos.z - 1.1, color: 0xffad52, intensity: 2.2, hasFlame: true });
  props.push({ asset: 'halloween/gravestone.gltf', x: cellToWorld(5, 15).x + 0.3, y: 0, z: cellToWorld(5, 15).z - 0.2, rotY: 0.4, scale: 1.1, castShadow: true });
  props.push({ asset: 'dungeon/rubble_half.gltf', x: cellToWorld(8, 15).x, y: 0, z: cellToWorld(8, 15).z + 0.6, rotY: 0.2, scale: 0.65 });

  // Destructibles in Awakening Crypt (immediately clickable with LMB!)
  const dA1 = cellToWorld(7, 13);
  addDestruct('barrel', dA1.x - 0.5, dA1.z - 0.6);
  addDestruct('crate', dA1.x + 0.8, dA1.z - 0.9);
  addDestruct('pot', spawnPoint.x + 2.4, spawnPoint.z + 1.6);
  addDestruct('pot', spawnPoint.x + 3.4, spawnPoint.z + 1.1);
  const dA2 = cellToWorld(10, 14);
  addDestruct('barrel', dA2.x + 0.4, dA2.z - 0.5);
  addDestruct('crate', dA2.x - 0.3, dA2.z + 0.8);

  // Stone Archway framing the North exit from Awakening Crypt -> Corridor
  const archAC = cellToWorld(9, 12);
  props.push({ asset: 'halloween/arch.gltf', x: archAC.x + 2.0, y: 0, z: archAC.z - 2.0, rotY: 0, scale: 1.25, castShadow: true });

  // === CHAMBER C: Central Pillared Nave (cols 8..13, rows 5..9) ===
  const navePillars: Array<[number, number]> = [
    [9, 6],
    [12, 6],
    [9, 8],
    [12, 8],
  ];
  for (const [pc, pr] of navePillars) {
    const p = cellToWorld(pc, pr);
    props.push({ asset: 'dungeon/pillar_decorated.gltf', x: p.x, y: 0, z: p.z, rotY: 0, scale: 0.92, castShadow: true });
    addBox(p.x, p.z, 0.95, 0.95);
  }
  // Banquet table & stacked crates along northern nave edge
  const naveTable = cellToWorld(10, 5);
  props.push({ asset: 'dungeon/table_long_decorated_A.gltf', x: naveTable.x + 1.8, y: 0, z: naveTable.z - 0.7, rotY: 0, scale: 1.0, castShadow: true });
  addBox(naveTable.x + 1.8, naveTable.z - 0.7, 2.0, 0.85);
  const naveCrate = cellToWorld(8, 5);
  props.push({ asset: 'dungeon/crates_stacked.gltf', x: naveCrate.x - 0.7, y: 0, z: naveCrate.z - 0.6, rotY: 0.3, scale: 0.95, castShadow: true });
  addBox(naveCrate.x - 0.7, naveCrate.z - 0.6, 0.95, 0.95);

  addDestruct('barrel', cellToWorld(8, 9).x - 0.6, cellToWorld(8, 9).z + 0.4);
  addDestruct('crate', cellToWorld(13, 5).x + 0.5, cellToWorld(13, 5).z - 0.4);
  addDestruct('pot', cellToWorld(13, 7).x + 0.6, cellToWorld(13, 7).z + 0.3);

  // === CHAMBER W: West Armory Wing (cols 2..5, rows 4..7) ===
  const armoryArch = cellToWorld(6, 6);
  props.push({ asset: 'halloween/arch.gltf', x: armoryArch.x - 1.8, y: 0, z: armoryArch.z + 2.0, rotY: Math.PI / 2, scale: 1.25, castShadow: true });

  const rackPos = cellToWorld(3, 4);
  props.push({ asset: 'props/legacy/weaponRack.gltf.glb', x: rackPos.x, y: 0, z: rackPos.z - 1.0, rotY: 0, scale: 1.35, castShadow: true });
  addBox(rackPos.x, rackPos.z - 1.0, 1.1, 0.65);
  props.push({ asset: 'props/rpg/anvil.gltf', x: cellToWorld(2, 5).x - 0.4, y: 0, z: cellToWorld(2, 5).z, rotY: 0.5, scale: 1.15, castShadow: true });
  addBox(cellToWorld(2, 5).x - 0.4, cellToWorld(2, 5).z, 0.75, 0.75);
  props.push({ asset: 'dungeon/keg_decorated.gltf', x: cellToWorld(2, 7).x - 0.5, y: 0, z: cellToWorld(2, 7).z + 0.5, rotY: 0.8, scale: 1.05, castShadow: true });
  addBox(cellToWorld(2, 7).x - 0.5, cellToWorld(2, 7).z + 0.5, 0.85, 0.85);
  props.push({ asset: 'dungeon/sword_shield_gold.gltf', x: cellToWorld(4, 4).x, y: 2.0, z: cellToWorld(4, 4).z - 1.55, rotY: 0, scale: 1.2 });

  // Gold Weapon Chest in Armory (guarantees a Rare weapon drop!)
  const armoryChest = cellToWorld(2, 4);
  addDestruct('chest', armoryChest.x - 0.2, armoryChest.z - 0.3, 'rare');
  addDestruct('barrel', cellToWorld(4, 7).x, cellToWorld(4, 7).z + 0.6);
  addDestruct('crate', cellToWorld(5, 4).x + 0.4, cellToWorld(5, 4).z - 0.6);

  // === CHAMBER E: East Ossuary Library (cols 13..15, rows 8..11) ===
  const libPos = cellToWorld(14, 8);
  props.push({ asset: 'props/legacy/bookcaseFilled.gltf.glb', x: libPos.x, y: 0, z: libPos.z - 1.1, rotY: 0, scale: 1.3, castShadow: true });
  addBox(libPos.x, libPos.z - 1.1, 1.35, 0.7);
  props.push({ asset: 'props/spooky/cauldron.glb', x: cellToWorld(15, 10).x + 0.2, y: 0, z: cellToWorld(15, 10).z, rotY: 0, scale: 1.35, castShadow: true });
  addBox(cellToWorld(15, 10).x + 0.2, cellToWorld(15, 10).z, 0.85, 0.85);
  torches.push({ x: cellToWorld(15, 10).x + 0.2, y: 1.6, z: cellToWorld(15, 10).z, color: 0xa05eff, intensity: 2.6, hasFlame: true });
  props.push({ asset: 'props/legacy/potionLarge_red.gltf.glb', x: cellToWorld(14, 11).x - 0.8, y: 0, z: cellToWorld(14, 11).z + 0.6, rotY: 0, scale: 1.25 });
  props.push({ asset: 'props/legacy/potionLarge_blue.gltf.glb', x: cellToWorld(15, 11).x + 0.3, y: 0, z: cellToWorld(15, 11).z + 0.5, rotY: 0, scale: 1.25 });
  addDestruct('chest', cellToWorld(15, 8).x + 0.3, cellToWorld(15, 8).z - 0.5, 'magic');
  addDestruct('pot', cellToWorld(13, 11).x - 0.4, cellToWorld(13, 11).z + 0.5);
  addDestruct('pot', cellToWorld(13, 10).x - 0.4, cellToWorld(13, 10).z - 0.4);

  // === CHAMBER B: High Sanctum Boss Arena (cols 10..14, rows 0..3) ===
  const bossArch = cellToWorld(12, 4);
  props.push({ asset: 'halloween/arch.gltf', x: bossArch.x + 2.0, y: 0, z: bossArch.z - 2.0, rotY: 0, scale: 1.35, castShadow: true });

  const bossCenter = cellToWorld(12, 1);
  const bossPoint = { x: bossCenter.x, z: bossCenter.z + 1.0 };

  const bossCornerTorches: Array<[number, number]> = [
    [10, 0],
    [14, 0],
    [10, 3],
    [14, 3],
  ];
  for (const [tc, tr] of bossCornerTorches) {
    const p = cellToWorld(tc, tr);
    props.push({ asset: 'dungeon/column.gltf', x: p.x, y: 0, z: p.z, rotY: 0, scale: 1.0, castShadow: true });
    props.push({ asset: 'dungeon/torch_lit.gltf', x: p.x, y: 2.6, z: p.z, rotY: 0, scale: 1.15 });
    torches.push({ x: p.x, y: 3.3, z: p.z, color: 0xffb84d, intensity: 3.1, hasFlame: true });
    addBox(p.x, p.z, 0.78, 0.78);
  }
  props.push({ asset: 'dungeon/coin_stack_large.gltf', x: cellToWorld(11, 0).x, y: 0, z: cellToWorld(11, 0).z - 0.8, rotY: 0.4, scale: 1.3 });
  addDestruct('chest', cellToWorld(13, 0).x + 0.5, cellToWorld(13, 0).z - 0.8, 'unique');

  // 3. Handcrafted Human Adventurer Parties with Strict Territorial Aggro & Leash!
  //    (You are the lone Unique Skeleton Monster; they are organized Human Adventurer Parties!)
  const p1 = cellToWorld(9, 13);
  const p2 = cellToWorld(10, 7);
  const p3 = cellToWorld(4, 6);
  const p4 = cellToWorld(14, 9);

  const parties: AdventurerPartySpec[] = [
    {
      id: 'party_scouts',
      name: '선발 정찰조',
      roomName: '지하묘역 초입',
      homeX: p1.x,
      homeZ: p1.z,
      aggroRadius: 8.8,
      leashRadius: 15.5,
      members: [
        { archetypeId: 'footman', offsetX: -1.2, offsetZ: 0.6, facing: -Math.PI * 0.65 },
        { archetypeId: 'crossbow_ranger', offsetX: 1.6, offsetZ: -1.1, facing: -Math.PI * 0.75 },
      ],
    },
    {
      id: 'party_nave_raid',
      name: '왕국 4인 토벌 파티',
      roomName: '중앙 대성당 홀',
      homeX: p2.x + 1.0,
      homeZ: p2.z,
      aggroRadius: 9.8,
      leashRadius: 17.0,
      members: [
        { archetypeId: 'shield_knight', offsetX: -0.6, offsetZ: 2.0, facing: Math.PI },
        { archetypeId: 'footman', offsetX: 1.8, offsetZ: 1.4, facing: Math.PI },
        { archetypeId: 'pyro_mage', offsetX: -1.8, offsetZ: -1.2, facing: Math.PI },
        { archetypeId: 'cleric_healer', offsetX: 1.6, offsetZ: -1.8, facing: Math.PI },
      ],
    },
    {
      id: 'party_armory_vanguard',
      name: '무기고 중장갑 분대',
      roomName: '서쪽 무기고',
      homeX: p3.x,
      homeZ: p3.z,
      aggroRadius: 9.2,
      leashRadius: 16.0,
      members: [
        { archetypeId: 'berserker', offsetX: 0.8, offsetZ: 0.6, facing: Math.PI * 0.5 },
        { archetypeId: 'shield_knight', offsetX: -1.0, offsetZ: -1.2, facing: Math.PI * 0.5 },
        { archetypeId: 'crossbow_ranger', offsetX: -2.4, offsetZ: 1.0, facing: Math.PI * 0.5 },
      ],
    },
    {
      id: 'party_library_cult',
      name: '마도서고 정화조',
      roomName: '동쪽 마도서고',
      homeX: p4.x,
      homeZ: p4.z,
      aggroRadius: 9.0,
      leashRadius: 15.5,
      members: [
        { archetypeId: 'pyro_mage', offsetX: -0.8, offsetZ: -0.6, facing: -Math.PI * 0.5 },
        { archetypeId: 'cleric_healer', offsetX: 1.4, offsetZ: 0.8, facing: -Math.PI * 0.5 },
        { archetypeId: 'footman', offsetX: -1.4, offsetZ: 1.4, facing: -Math.PI * 0.5 },
      ],
    },
    {
      id: 'party_boss_crusade',
      name: '성기사단장 원정 본대',
      roomName: '북동쪽 대성소',
      homeX: bossPoint.x,
      homeZ: bossPoint.z,
      aggroRadius: 10.5,
      leashRadius: 18.0,
      members: [
        { archetypeId: 'boss_paladin', offsetX: 0, offsetZ: -0.6, facing: Math.PI },
        { archetypeId: 'cleric_healer', offsetX: -3.0, offsetZ: -2.2, facing: Math.PI },
        { archetypeId: 'pyro_mage', offsetX: 3.0, offsetZ: -2.0, facing: Math.PI },
      ],
    },
  ];

  const areaNames: string[][] = grid.map((line) =>
    line.map((c) =>
      c === 'A'
        ? '지하묘역 초입'
        : c === 'C'
          ? '중앙 대성당 홀'
          : c === 'W'
            ? '서쪽 무기고'
            : c === 'E'
              ? '동쪽 마도서고'
              : c === 'B'
                ? '북동쪽 대성소'
                : '연결 회랑',
    ),
  );

  return {
    stageId: 'legacy_catacomb',
    stageName: '잊혀진 지하묘역',
    act: 'barracks',
    seed,
    cols: MAP_COLS,
    rows: MAP_ROWS,
    grid,
    areaNames,
    floors,
    props,
    colliders,
    destructibles,
    torches,
    parties,
    portals: [],
    spawnPoint,
    returnPoint: { x: bossPoint.x, z: bossPoint.z + 2.0 },
    bossPoint,
    lighting: ACT_LIGHTING.barracks,
  };
}

/**
 * Exact non-rectangular dungeon walkability & static obstacle collision resolver.
 * Keeps hero and enemies strictly on walkable 3D floor tiles (never falling into void)
 * and smoothly slides along walls, pillars, and furniture.
 */
export function resolveMapCollision(
  x: number,
  z: number,
  radius: number,
  map: CatacombMap,
): { x: number; z: number } {
  let rx = x;
  let rz = z;

  // 1. Push out of any adjacent non-walkable void tile (treats each '.' tile as a 4x4 solid wall box!)
  const cols = map.cols || map.grid[0]?.length || MAP_COLS;
  const rows = map.rows || map.grid.length || MAP_ROWS;
  const { col: baseCol, row: baseRow } = worldToCell(rx, rz, cols, rows);
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const nc = baseCol + dc;
      const nr = baseRow + dr;
      if (isCellWalkable(map.grid, nc, nr)) continue;
      const c = cellToWorld(nc, nr, cols, rows);
      const half = TILE_SIZE * 0.5;
      const minX = c.x - half;
      const maxX = c.x + half;
      const minZ = c.z - half;
      const maxZ = c.z + half;
      const closestX = Math.max(minX, Math.min(rx, maxX));
      const closestZ = Math.max(minZ, Math.min(rz, maxZ));
      const dx = rx - closestX;
      const dz = rz - closestZ;
      const d2 = dx * dx + dz * dz;
      const pad = radius + 0.36; // Keep cleanly inside wall thickness!
      if (d2 < pad * pad) {
        if (d2 > 1e-6) {
          const d = Math.sqrt(d2);
          rx += (dx / d) * (pad - d);
          rz += (dz / d) * (pad - d);
        } else {
          // Deep inside void cell -> snap toward nearest walkable neighbor center
          const curCenter = cellToWorld(baseCol, baseRow, cols, rows);
          rx = curCenter.x;
          rz = curCenter.z;
        }
      }
    }
  }

  // 2. Push out of static interior colliders (pillars, coffins, tables, racks)
  for (let i = 0; i < map.colliders.length; i++) {
    const b = map.colliders[i];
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

  return { x: rx, z: rz };
}
