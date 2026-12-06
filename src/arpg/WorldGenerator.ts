import {
  cellToWorld,
  isCellWalkable,
  TILE_SIZE,
  type AdventurerPartySpec,
  type BoxCollider,
  type CatacombMap,
  type DestructibleSpec,
  type FloorTileSpec,
  type MapPortalSpec,
  type RoomCode,
  type StaticPropSpec,
  type TorchSpec,
} from './DungeonMap';
import { getStageDef, type StageDef } from './StageCatalog';

export function deriveStageSeed(worldSeed: number, stageIndex: number): number {
  let h = (worldSeed ^ Math.imul(stageIndex + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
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

interface BuildContext {
  stage: StageDef;
  rand: () => number;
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
  protectedZones: Array<{ x: number; z: number; r: number }>;
  nextDestructId: number;
  nextPartyId: number;
}

function createContext(stage: StageDef, seed: number): BuildContext {
  const cols = stage.cols;
  const rows = stage.rows;
  const grid: RoomCode[][] = Array.from({ length: rows }, () => Array<RoomCode>(cols).fill('.'));
  const areaNames: string[][] = Array.from({ length: rows }, () => Array<string>(cols).fill(stage.name));
  return {
    stage,
    rand: mulberry32(seed),
    cols,
    rows,
    grid,
    areaNames,
    floors: [],
    props: [],
    colliders: [],
    destructibles: [],
    torches: [],
    parties: [],
    portals: [],
    protectedZones: [],
    nextDestructId: 1,
    nextPartyId: 1,
  };
}

function worldPos(ctx: BuildContext, col: number, row: number): { x: number; z: number } {
  return cellToWorld(col, row, ctx.cols, ctx.rows);
}

function isProtected(ctx: BuildContext, x: number, z: number, pad = 0): boolean {
  for (let i = 0; i < ctx.protectedZones.length; i++) {
    const p = ctx.protectedZones[i];
    if (Math.hypot(x - p.x, z - p.z) < p.r + pad) return true;
  }
  return false;
}

function addCollider(ctx: BuildContext, cx: number, cz: number, hw: number, hd: number): boolean {
  if (isProtected(ctx, cx, cz, Math.max(hw, hd))) return false;
  ctx.colliders.push({ minX: cx - hw, maxX: cx + hw, minZ: cz - hd, maxZ: cz + hd });
  return true;
}

function addProp(ctx: BuildContext, spec: StaticPropSpec): void {
  ctx.props.push(spec);
}

function addDestructible(
  ctx: BuildContext,
  kind: DestructibleSpec['kind'],
  x: number,
  z: number,
  guaranteedLoot?: DestructibleSpec['guaranteedLoot'],
): boolean {
  if (isProtected(ctx, x, z, 0.7)) return false;
  const table: Record<
    DestructibleSpec['kind'],
    { name: string; asset: string; scale: number; r: number; hp: number; mat: DestructibleSpec['material'] }
  > = {
    barrel: { name: '오래된 나무통', asset: 'dungeon/barrel_large.gltf', scale: 0.92, r: 0.68, hp: 22, mat: 'wood' },
    crate: { name: '원정대 보급 상자', asset: 'dungeon/box_small.gltf', scale: 1.05, r: 0.66, hp: 24, mat: 'wood' },
    pot: {
      name: '묘역 도자기 항아리',
      asset: ctx.rand() < 0.5 ? 'props/legacy/potA.gltf.glb' : 'props/legacy/potB.gltf.glb',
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
  ctx.destructibles.push({
    id: ctx.nextDestructId++,
    name: cfg.name,
    kind,
    asset: cfg.asset,
    x,
    z,
    rotY: ctx.rand() * Math.PI * 2,
    scale: cfg.scale,
    radius: cfg.r,
    hp: cfg.hp,
    material: cfg.mat,
    guaranteedLoot,
  });
  return true;
}

function paintRect(
  ctx: BuildContext,
  c0: number,
  r0: number,
  w: number,
  h: number,
  code: RoomCode,
  areaLabel?: string,
): void {
  for (let r = r0; r < r0 + h; r++) {
    for (let c = c0; c < c0 + w; c++) {
      if (r <= 0 || r >= ctx.rows - 1 || c <= 0 || c >= ctx.cols - 1) continue;
      ctx.grid[r][c] = code;
      if (areaLabel) ctx.areaNames[r][c] = areaLabel;
    }
  }
}

function isPathConnected(
  grid: RoomCode[][],
  sc: number,
  sr: number,
  tc: number,
  tr: number,
): boolean {
  if (!isCellWalkable(grid, sc, sr) || !isCellWalkable(grid, tc, tr)) return false;
  const rows = grid.length;
  const cols = grid[0].length;
  const visited = new Uint8Array(rows * cols);
  const queue: number[] = [sr * cols + sc];
  visited[sr * cols + sc] = 1;
  let head = 0;
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  while (head < queue.length) {
    const idx = queue[head++];
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    if (c === tc && r === tr) return true;
    for (const [dc, dr] of dirs) {
      const nc = c + dc;
      const nr = r + dr;
      if (!isCellWalkable(grid, nc, nr)) continue;
      const nIdx = nr * cols + nc;
      if (!visited[nIdx]) {
        visited[nIdx] = 1;
        queue.push(nIdx);
      }
    }
  }
  return false;
}

function carvePathIfDisconnected(
  ctx: BuildContext,
  sc: number,
  sr: number,
  tc: number,
  tr: number,
): void {
  if (isPathConnected(ctx.grid, sc, sr, tc, tr)) return;
  let c = sc;
  let r = sr;
  const setWalk = (cc: number, rr: number) => {
    const cClamp = Math.max(1, Math.min(ctx.cols - 2, cc));
    const rClamp = Math.max(1, Math.min(ctx.rows - 2, rr));
    if (ctx.grid[rClamp][cClamp] === '.') ctx.grid[rClamp][cClamp] = 'H';
  };
  setWalk(c, r);
  while (c !== tc) {
    c += c < tc ? 1 : -1;
    setWalk(c, r);
  }
  while (r !== tr) {
    r += r < tr ? 1 : -1;
    setWalk(c, r);
  }
}

function pickFloorAsset(ctx: BuildContext, code: RoomCode, col: number, row: number): { asset: string; rotY: number } {
  const act = ctx.stage.act;
  const roll = ctx.rand();
  let asset = 'dungeon/floor_tile_large.gltf';

  if (act === 'field') {
    if (code === 'R') {
      asset = roll < 0.65 ? 'dungeon/floor_tile_large_rocks.gltf' : 'dungeon/floor_dirt_large_rocky.gltf';
    } else if (code === 'K' || code === 'A' || code === 'B') {
      asset = roll < 0.5 ? 'dungeon/floor_tile_large.gltf' : 'dungeon/floor_tile_large_rocks.gltf';
    } else {
      asset = roll < 0.56 ? 'dungeon/floor_dirt_large.gltf' : roll < 0.88 ? 'dungeon/floor_dirt_large_rocky.gltf' : 'dungeon/floor_tile_large_rocks.gltf';
    }
  } else if (act === 'castle_field') {
    if (code === 'R' || code === 'C' || code === 'B') {
      asset = roll < 0.78 ? 'dungeon/floor_tile_large.gltf' : 'dungeon/floor_tile_large_rocks.gltf';
    } else if (code === 'W') {
      asset = roll < 0.65 ? 'dungeon/floor_wood_large_dark.gltf' : 'dungeon/floor_wood_large.gltf';
    } else if (code === 'P') {
      asset = (col + row) % 2 === 0 ? 'dungeon/floor_tile_big_grate.gltf' : 'dungeon/floor_tile_large.gltf';
    } else {
      asset = roll < 0.5 ? 'dungeon/floor_tile_large_rocks.gltf' : roll < 0.8 ? 'dungeon/floor_dirt_large_rocky.gltf' : 'dungeon/floor_tile_large.gltf';
    }
  } else if (act === 'tower') {
    if (code === 'B') {
      asset = (col + row) % 2 === 0 && roll < 0.35 ? 'dungeon/floor_tile_big_grate.gltf' : 'dungeon/floor_tile_large.gltf';
    } else if (code === 'E' || code === 'W') {
      asset = roll < 0.68 ? 'dungeon/floor_wood_large_dark.gltf' : 'dungeon/floor_tile_large.gltf';
    } else if (code === 'P') {
      asset = (col + row) % 2 === 0 ? 'dungeon/floor_tile_big_spikes.gltf' : 'dungeon/floor_tile_big_grate.gltf';
    } else if (code === 'H') {
      asset = (col + row) % 2 === 0 && roll < 0.4 ? 'dungeon/floor_tile_big_grate.gltf' : 'dungeon/floor_tile_large.gltf';
    } else {
      asset = roll < 0.22 ? 'dungeon/floor_tile_large_rocks.gltf' : 'dungeon/floor_tile_large.gltf';
    }
  } else if (act === 'castle') {
    if (code === 'B') {
      asset = (col + row) % 3 === 0 ? 'dungeon/floor_tile_big_grate.gltf' : 'dungeon/floor_tile_large.gltf';
    } else if (code === 'W') {
      asset = roll < 0.72 ? 'dungeon/floor_wood_large.gltf' : 'dungeon/floor_wood_large_dark.gltf';
    } else if (code === 'H') {
      asset = (col + row) % 2 === 0 ? 'dungeon/floor_tile_big_grate.gltf' : 'dungeon/floor_tile_large.gltf';
    } else {
      asset = roll < 0.14 ? 'dungeon/floor_tile_large_rocks.gltf' : 'dungeon/floor_tile_large.gltf';
    }
  } else {
    // barracks
    if (code === 'W') {
      asset = roll < 0.7 ? 'dungeon/floor_wood_large_dark.gltf' : 'dungeon/floor_wood_large.gltf';
    } else if (code === 'E') {
      asset = roll < 0.55 ? 'dungeon/floor_dirt_large_rocky.gltf' : 'dungeon/floor_tile_large_rocks.gltf';
    } else if (code === 'P') {
      asset = roll < 0.65 ? 'dungeon/floor_tile_big_grate.gltf' : 'dungeon/floor_tile_big_spikes.gltf';
    } else if (code === 'H') {
      asset = (col + row) % 2 === 0 && roll < 0.45 ? 'dungeon/floor_tile_big_grate.gltf' : 'dungeon/floor_tile_large.gltf';
    } else {
      asset = roll < 0.2 ? 'dungeon/floor_tile_large_rocks.gltf' : 'dungeon/floor_tile_large.gltf';
    }
  }

  const keepAligned = asset.includes('grate') || asset.includes('wood') || asset.includes('spikes');
  const rotY = keepAligned ? 0 : Math.floor(ctx.rand() * 4) * (Math.PI / 2);
  return { asset, rotY };
}

function emitFloorsAndBorders(ctx: BuildContext): void {
  const act = ctx.stage.act;
  const torchColor = ctx.stage.lighting.torchColor;
  const isOutdoorWilderness = act === 'field';
  const isCastleOuter = act === 'castle_field';

  for (let row = 0; row < ctx.rows; row++) {
    for (let col = 0; col < ctx.cols; col++) {
      const code = ctx.grid[row][col];
      if (code === '.') continue;
      const { x, z } = worldPos(ctx, col, row);
      const picked = pickFloorAsset(ctx, code, col, row);
      ctx.floors.push({ col, row, x, z, room: code, asset: picked.asset, rotY: picked.rotY });

      const nVoid = !isCellWalkable(ctx.grid, col, row - 1);
      const wVoid = !isCellWalkable(ctx.grid, col - 1, row);
      const sVoid = !isCellWalkable(ctx.grid, col, row + 1);
      const eVoid = !isCellWalkable(ctx.grid, col + 1, row);

      if (isOutdoorWilderness) {
        if (nVoid) {
          const wallZ = z - TILE_SIZE * 0.5;
          addProp(ctx, {
            asset: (col + row) % 4 === 0 ? 'halloween/fence_broken.gltf' : 'halloween/fence.gltf',
            x,
            y: 0,
            z: wallZ,
            rotY: 0,
            scale: 1.0,
            castShadow: true,
          });
          const roll = ctx.rand();
          if (roll < 0.42) {
            const treeAsset =
              roll < 0.18
                ? 'halloween/tree_dead_large.gltf'
                : roll < 0.3
                  ? 'forest/Tree_Bare_1_A_Color1.gltf'
                  : 'forest/Tree_1_A_Color1.gltf';
            const scale = treeAsset.includes('Tree_Bare') ? 1.75 : treeAsset.includes('forest/') ? 1.2 : 1.15;
            addProp(ctx, {
              asset: treeAsset,
              x: x + (ctx.rand() - 0.5) * 1.1,
              y: 0,
              z: wallZ - 1.5,
              rotY: ctx.rand() * Math.PI * 2,
              scale,
              castShadow: true,
            });
          } else if (roll < 0.62) {
            addProp(ctx, {
              asset: 'forest/Rock_3_R_Color1.gltf',
              x,
              y: 0,
              z: wallZ - 1.6,
              rotY: ctx.rand() * Math.PI * 2,
              scale: 0.55,
              castShadow: true,
            });
          }
          if (col % 4 === 0) {
            addProp(ctx, { asset: 'halloween/lantern_standing.gltf', x, y: 0, z: wallZ + 0.55, rotY: 0, scale: 1.85 });
            ctx.torches.push({ x, y: 1.6, z: wallZ + 0.55, color: torchColor, intensity: 2.6, hasFlame: true });
          }
        }
        if (wVoid) {
          const wallX = x - TILE_SIZE * 0.5;
          addProp(ctx, {
            asset: (row + col) % 4 === 1 ? 'halloween/fence_broken.gltf' : 'halloween/fence.gltf',
            x: wallX,
            y: 0,
            z,
            rotY: Math.PI / 2,
            scale: 1.0,
            castShadow: true,
          });
          const roll = ctx.rand();
          if (roll < 0.4) {
            const treeAsset = roll < 0.2 ? 'halloween/tree_dead_large.gltf' : 'forest/Tree_2_A_Color1.gltf';
            addProp(ctx, {
              asset: treeAsset,
              x: wallX - 1.5,
              y: 0,
              z: z + (ctx.rand() - 0.5) * 1.1,
              rotY: ctx.rand() * Math.PI * 2,
              scale: 1.2,
              castShadow: true,
            });
          }
          if (row % 4 === 0) {
            addProp(ctx, { asset: 'halloween/lantern_standing.gltf', x: wallX + 0.55, y: 0, z, rotY: Math.PI / 2, scale: 1.85 });
            ctx.torches.push({ x: wallX + 0.55, y: 1.6, z, color: torchColor, intensity: 2.5, hasFlame: true });
          }
        }
        if (sVoid) {
          const edgeZ = z + TILE_SIZE * 0.5;
          addProp(ctx, {
            asset: col % 3 === 0 ? 'halloween/fence_broken.gltf' : 'forest/Bush_1_A_Color1.gltf',
            x,
            y: 0,
            z: edgeZ - 0.25,
            rotY: col % 3 === 0 ? 0 : ctx.rand() * Math.PI * 2,
            scale: col % 3 === 0 ? 0.85 : 4.5,
          });
        }
        if (eVoid) {
          const edgeX = x + TILE_SIZE * 0.5;
          addProp(ctx, {
            asset: row % 3 === 0 ? 'halloween/fence_broken.gltf' : 'forest/Bush_1_A_Color1.gltf',
            x: edgeX - 0.25,
            y: 0,
            z,
            rotY: row % 3 === 0 ? Math.PI / 2 : ctx.rand() * Math.PI * 2,
            scale: row % 3 === 0 ? 0.85 : 4.5,
          });
        }
        continue;
      }

      // Indoor Dungeon & Castle Outer Walls (KayKit 4u modules: Full walls on N/W, low barriers on S/E)
      if (nVoid) {
        const wallZ = z - TILE_SIZE * 0.5;
        let wallAsset = 'dungeon/wall.gltf';
        if (code === 'B' && (col + row) % 2 === 0) wallAsset = 'dungeon/wall_archedwindow_gated.gltf';
        else if (isCastleOuter && col % 3 === 0) wallAsset = 'dungeon/wall_pillar.gltf';
        else if ((col + row) % 3 === 0) wallAsset = 'dungeon/wall_arched.gltf';
        else if ((col + row) % 4 === 1) wallAsset = 'dungeon/wall_cracked.gltf';
        addProp(ctx, { asset: wallAsset, x, y: 0, z: wallZ, rotY: 0, scale: 1.0, castShadow: true });

        if (col % 2 === 0 && wallAsset !== 'dungeon/wall_archedwindow_gated.gltf') {
          addProp(ctx, { asset: 'dungeon/torch_mounted.gltf', x, y: 2.35, z: wallZ + 0.52, rotY: 0, scale: 1.15 });
          ctx.torches.push({
            x,
            y: 2.95,
            z: wallZ + 0.85,
            color: code === 'B' ? 0xffc15e : torchColor,
            intensity: code === 'B' ? 3.2 : 2.6,
            hasFlame: true,
          });
        } else if (col % 2 === 1 && (code === 'B' || code === 'C' || isCastleOuter || act === 'castle')) {
          const banner =
            act === 'tower'
              ? 'dungeon/banner_blue.gltf'
              : code === 'B'
                ? 'dungeon/banner_yellow.gltf'
                : 'dungeon/banner_shield_red.gltf';
          addProp(ctx, { asset: banner, x, y: 0.45, z: wallZ + 0.55, rotY: 0, scale: 1.0 });
        }
      }

      if (wVoid) {
        const wallX = x - TILE_SIZE * 0.5;
        let wallAsset = 'dungeon/wall.gltf';
        if (isCastleOuter && row % 3 === 0) wallAsset = 'dungeon/wall_pillar.gltf';
        else if (code === 'W' && row % 2 === 1) wallAsset = 'dungeon/wall_shelves.gltf';
        else if ((row + col) % 3 === 1) wallAsset = 'dungeon/wall_cracked.gltf';
        addProp(ctx, { asset: wallAsset, x: wallX, y: 0, z, rotY: Math.PI / 2, scale: 1.0, castShadow: true });

        if (row % 2 === 0) {
          addProp(ctx, { asset: 'dungeon/torch_mounted.gltf', x: wallX + 0.52, y: 2.35, z, rotY: Math.PI / 2, scale: 1.15 });
          ctx.torches.push({ x: wallX + 0.85, y: 2.95, z, color: torchColor, intensity: 2.5, hasFlame: true });
        }
      }

      if (sVoid) {
        const edgeZ = z + TILE_SIZE * 0.5;
        addProp(ctx, {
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
        addProp(ctx, {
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
}

function makeParty(
  ctx: BuildContext,
  name: string,
  roomName: string,
  homeX: number,
  homeZ: number,
  members: Array<{ archetypeId: string; offsetX: number; offsetZ: number; facing: number }>,
  aggroRadius = 9.2,
  leashRadius = 16.5,
): void {
  ctx.parties.push({
    id: `${ctx.stage.id}_party_${ctx.nextPartyId++}`,
    name,
    roomName,
    homeX,
    homeZ,
    aggroRadius,
    leashRadius,
    members,
  });
}

function pickPartyForAct(ctx: BuildContext, tier: 'scout' | 'vanguard' | 'casters' | 'elite' | 'boss', roomName: string, x: number, z: number): void {
  const act = ctx.stage.act;
  const rot = (ctx.rand() - 0.5) * Math.PI * 2;
  if (tier === 'boss') {
    makeParty(
      ctx,
      act === 'castle' ? '왕좌 수호 근위 본대' : act === 'tower' ? '대마법사 수호 결사' : '지휘관 정예 원정대',
      roomName,
      x,
      z,
      [
        { archetypeId: 'boss_paladin', offsetX: 0, offsetZ: -0.4, facing: Math.PI },
        { archetypeId: 'cleric_healer', offsetX: -2.4, offsetZ: -1.8, facing: Math.PI },
        { archetypeId: 'pyro_mage', offsetX: 2.4, offsetZ: -1.8, facing: Math.PI },
        ...(act === 'castle' ? [{ archetypeId: 'shield_knight', offsetX: 0, offsetZ: 1.8, facing: Math.PI }] : []),
      ],
      10.4,
      18.0,
    );
    return;
  }

  if (act === 'tower') {
    if (tier === 'casters') {
      makeParty(ctx, '비전 마도단', roomName, x, z, [
        { archetypeId: 'pyro_mage', offsetX: -1.1, offsetZ: -0.6, facing: rot },
        { archetypeId: 'pyro_mage', offsetX: 1.3, offsetZ: -0.8, facing: rot },
        { archetypeId: 'cleric_healer', offsetX: 0, offsetZ: 1.4, facing: rot },
      ]);
      return;
    }
    if (tier === 'elite') {
      makeParty(ctx, '첨탑 수호대', roomName, x, z, [
        { archetypeId: 'shield_knight', offsetX: -1.0, offsetZ: 0.8, facing: rot },
        { archetypeId: 'pyro_mage', offsetX: 1.2, offsetZ: -1.0, facing: rot },
        { archetypeId: 'crossbow_ranger', offsetX: -1.4, offsetZ: -1.2, facing: rot },
      ]);
      return;
    }
  }

  if (tier === 'scout') {
    makeParty(ctx, '전초 정찰조', roomName, x, z, [
      { archetypeId: 'footman', offsetX: -1.0, offsetZ: 0.5, facing: rot },
      { archetypeId: 'crossbow_ranger', offsetX: 1.3, offsetZ: -0.9, facing: rot },
    ]);
  } else if (tier === 'vanguard') {
    makeParty(ctx, '선봉 강습대', roomName, x, z, [
      { archetypeId: 'shield_knight', offsetX: -0.9, offsetZ: 0.9, facing: rot },
      { archetypeId: 'berserker', offsetX: 1.2, offsetZ: 0.5, facing: rot },
      { archetypeId: 'crossbow_ranger', offsetX: -0.2, offsetZ: -1.4, facing: rot },
    ]);
  } else if (tier === 'casters') {
    makeParty(ctx, '성직 정화조', roomName, x, z, [
      { archetypeId: 'pyro_mage', offsetX: -1.0, offsetZ: -0.7, facing: rot },
      { archetypeId: 'cleric_healer', offsetX: 1.2, offsetZ: 0.7, facing: rot },
      { archetypeId: 'footman', offsetX: -1.2, offsetZ: 1.1, facing: rot },
    ]);
  } else {
    makeParty(ctx, '왕국 토벌 정예조', roomName, x, z, [
      { archetypeId: 'shield_knight', offsetX: -1.1, offsetZ: 1.2, facing: rot },
      { archetypeId: 'berserker', offsetX: 1.2, offsetZ: 1.0, facing: rot },
      { archetypeId: 'pyro_mage', offsetX: -1.2, offsetZ: -1.2, facing: rot },
      { archetypeId: 'cleric_healer', offsetX: 1.1, offsetZ: -1.3, facing: rot },
    ]);
  }
}

function finalizeMap(
  ctx: BuildContext,
  spawnPoint: { x: number; z: number },
  returnPoint: { x: number; z: number },
  bossPoint: { x: number; z: number },
): CatacombMap {
  emitFloorsAndBorders(ctx);

  const stage = ctx.stage;
  return {
    stageId: stage.id,
    stageName: stage.name,
    act: stage.act,
    seed: 0,
    cols: ctx.cols,
    rows: ctx.rows,
    grid: ctx.grid,
    areaNames: ctx.areaNames,
    floors: ctx.floors,
    props: ctx.props,
    colliders: ctx.colliders,
    destructibles: ctx.destructibles,
    torches: ctx.torches,
    parties: ctx.parties,
    portals: ctx.portals,
    spawnPoint,
    returnPoint,
    bossPoint,
    lighting: stage.lighting,
  };
}

// =============================================================================
// GENERATOR A: Diablo 2 Wilderness DRLG (field_01 & 36x36 castle_field)
// =============================================================================
function rotateLocal(lc: number, lr: number, size: number, rot: number): [number, number] {
  if (rot === 1) return [size - 1 - lr, lc];
  if (rot === 2) return [size - 1 - lc, size - 1 - lr];
  if (rot === 3) return [lr, size - 1 - lc];
  return [lc, lr];
}

function generateWildernessMap(ctx: BuildContext): CatacombMap {
  const { cols, rows, stage } = ctx;
  const isCastleField = stage.act === 'castle_field';

  // 1. Irregular organic border mask (Bord1..4 reference)
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      const edgeDist = Math.min(c - 1, cols - 2 - c, r - 1, rows - 2 - r);
      const notch = edgeDist === 0 && ((c * 13 + r * 7) % 5 === 0) && ctx.rand() < 0.65;
      if (notch) continue;
      ctx.grid[r][c] = 'F';
      ctx.areaNames[r][c] = `${stage.name} · 외곽`;
    }
  }

  // 2. Fixed SW Entry Anchor & NE Exit Gatehouse Anchor
  const entryC = 3;
  const entryR = rows - 4;
  const exitC = cols - 4;
  const exitR = 3;

  const entryLabel = isCastleField ? `${stage.name} · 남서 외문` : `${stage.name} · 묘역 초입`;
  const exitLabel = isCastleField ? `${stage.name} · 왕성 정문` : `${stage.name} · 병영 관문`;

  paintRect(ctx, entryC - 1, entryR - 1, 3, 3, 'A', entryLabel);
  paintRect(ctx, exitC - 1, exitR - 1, 3, 3, 'B', exitLabel);

  const spawnPoint = worldPos(ctx, entryC, entryR);
  const exitCenter = worldPos(ctx, exitC, exitR);
  const returnPoint = worldPos(ctx, exitC - 1, exitR + 1);
  ctx.protectedZones.push(
    { x: spawnPoint.x, z: spawnPoint.z, r: 3.4 },
    { x: exitCenter.x, z: exitCenter.z, r: 3.4 },
    { x: returnPoint.x, z: returnPoint.z, r: 2.6 },
  );

  // Portals at wilderness anchors
  if (stage.prevStageId) {
    const prevStage = getStageDef(stage.prevStageId);
    const prevPos = worldPos(ctx, entryC - 1, entryR + 1);
    ctx.protectedZones.push({ x: prevPos.x, z: prevPos.z, r: 2.6 });
    addProp(ctx, { asset: 'dungeon/stairs.gltf', x: prevPos.x - 0.6, y: 0, z: prevPos.z + 0.6, rotY: Math.PI * 0.25, scale: 0.78, castShadow: true });
    ctx.portals.push({
      id: 'portal_prev',
      kind: 'prev',
      label: `${prevStage.shortName}(으)로`,
      targetStageId: prevStage.id,
      x: prevPos.x,
      z: prevPos.z,
      radius: 1.85,
      colorHex: 0x58c4ff,
    });
  }
  if (stage.nextStageId) {
    const nextStage = getStageDef(stage.nextStageId);
    const gateAsset = 'halloween/arch.gltf';
    addProp(ctx, { asset: gateAsset, x: exitCenter.x, y: 0, z: exitCenter.z - 1.6, rotY: 0, scale: isCastleField ? 1.38 : 1.25, castShadow: true });
    ctx.torches.push({ x: exitCenter.x - 1.6, y: 2.2, z: exitCenter.z - 1.3, color: 0xffb84d, intensity: 2.8, hasFlame: true });
    ctx.torches.push({ x: exitCenter.x + 1.6, y: 2.2, z: exitCenter.z - 1.3, color: 0xffb84d, intensity: 2.8, hasFlame: true });
    ctx.portals.push({
      id: 'portal_next',
      kind: 'next',
      label: `${nextStage.name} 진입`,
      targetStageId: nextStage.id,
      x: exitCenter.x,
      z: exitCenter.z,
      radius: 1.95,
      lockedByBoss: stage.bossGated,
      colorHex: stage.bossGated ? 0xff463c : 0xffbe52,
    });
  }

  // 3. Seeded winding road connecting Entry -> 2 waypoints -> Exit
  const w1c = Math.round(cols * (0.34 + ctx.rand() * 0.14));
  const w1r = Math.round(rows * (0.56 + ctx.rand() * 0.16));
  const w2c = Math.round(cols * (0.58 + ctx.rand() * 0.16));
  const w2r = Math.round(rows * (0.28 + ctx.rand() * 0.16));
  const waypoints = [
    [entryC, entryR],
    [w1c, w1r],
    [w2c, w2r],
    [exitC, exitR],
  ];
  const roadLabel = `${stage.name} · 옛 돌길`;
  let roadLanternStep = 0;
  for (let i = 0; i < waypoints.length - 1; i++) {
    let [c0, r0] = waypoints[i];
    const [c1, r1] = waypoints[i + 1];
    while (c0 !== c1 || r0 !== r1) {
      for (let dr = 0; dr < 2; dr++) {
        for (let dc = 0; dc < 2; dc++) {
          const rr = r0 + dr;
          const cc = c0 + dc;
          if (rr <= 0 || rr >= ctx.rows - 1 || cc <= 0 || cc >= ctx.cols - 1) continue;
          const cur = ctx.grid[rr][cc];
          if (cur === '.' || cur === 'F') {
            ctx.grid[rr][cc] = 'R';
            ctx.areaNames[rr][cc] = roadLabel;
          }
        }
      }
      roadLanternStep++;
      if (roadLanternStep % 6 === 0) {
        const lp = worldPos(ctx, c0 + 1, r0 - 1);
        if (!isProtected(ctx, lp.x, lp.z, 1.5)) {
          addProp(ctx, {
            asset: isCastleField ? 'town/lantern.glb' : 'halloween/lantern_standing.gltf',
            x: lp.x,
            y: 0,
            z: lp.z,
            rotY: 0,
            scale: isCastleField ? 2.2 : 1.85,
          });
          ctx.torches.push({ x: lp.x, y: isCastleField ? 2.6 : 1.6, z: lp.z, color: 0xffaa44, intensity: 2.3, hasFlame: true });
        }
      }
      if (Math.abs(c1 - c0) > Math.abs(r1 - r0)) c0 += c1 > c0 ? 1 : -1;
      else r0 += r1 > r0 ? 1 : -1;
    }
  }

  // 4. Deck-of-Cards Handcrafted 6x6 POI Chunks stamped in non-overlapping sectors
  const macroCols = Math.floor(cols / 6);
  const macroRows = Math.floor(rows / 6);
  const sectors: Array<{ mc: number; mr: number }> = [];
  for (let mr = 0; mr < macroRows; mr++) {
    for (let mc = 0; mc < macroCols; mc++) {
      // Skip SW entry sector & NE exit sector
      if (mc === 0 && mr === macroRows - 1) continue;
      if (mc === macroCols - 1 && mr === 0) continue;
      sectors.push({ mc, mr });
    }
  }
  // Shuffle sectors ("Deck of Cards")
  for (let i = sectors.length - 1; i > 0; i--) {
    const j = Math.floor(ctx.rand() * (i + 1));
    [sectors[i], sectors[j]] = [sectors[j], sectors[i]];
  }

  type PoiKind =
    | 'graveyard'
    | 'camp'
    | 'ruins'
    | 'grove'
    | 'shrine'
    | 'fountain_plaza'
    | 'siege_carts'
    | 'garrison_outpost'
    | 'courtyard_garden'
    | 'treasury_vault';

  const poiDeck: PoiKind[] = isCastleField
    ? [
        'fountain_plaza',
        'siege_carts',
        'garrison_outpost',
        'courtyard_garden',
        'treasury_vault',
        'camp',
        'shrine',
        'garrison_outpost',
        'courtyard_garden',
        'siege_carts',
      ]
    : ['graveyard', 'camp', 'ruins', 'grove', 'shrine', 'graveyard'];

  const poiCount = Math.min(sectors.length, isCastleField ? 10 : 5);
  for (let idx = 0; idx < poiCount; idx++) {
    const { mc, mr } = sectors[idx];
    const poi = poiDeck[idx % poiDeck.length];
    const baseC = mc * 6 + 1;
    const baseR = mr * 6 + 1;
    const rot = Math.floor(ctx.rand() * 4);
    const localWorld = (lc: number, lr: number) => {
      const [rc, rr] = rotateLocal(lc, lr, 4, rot);
      return worldPos(ctx, baseC + rc, baseR + rr);
    };
    const center = worldPos(ctx, mc * 6 + 3, mr * 6 + 3);
    const poiMeta: Record<PoiKind, { label: string; code: RoomCode; tier: 'scout' | 'vanguard' | 'casters' | 'elite' }> = {
      graveyard: { label: `${stage.name} · 버려진 묘지`, code: 'K', tier: 'casters' },
      camp: { label: `${stage.name} · 원정대 야영지`, code: 'W', tier: 'vanguard' },
      ruins: { label: `${stage.name} · 폐허 제단`, code: 'C', tier: 'casters' },
      grove: { label: `${stage.name} · 고목 숲 공터`, code: 'F', tier: 'scout' },
      shrine: { label: `${stage.name} · 고대 성소`, code: 'E', tier: 'elite' },
      fountain_plaza: { label: `${stage.name} · 중앙 분수 광장`, code: 'C', tier: 'elite' },
      siege_carts: { label: `${stage.name} · 공성 보급진`, code: 'W', tier: 'vanguard' },
      garrison_outpost: { label: `${stage.name} · 근위대 초소`, code: 'A', tier: 'elite' },
      courtyard_garden: { label: `${stage.name} · 석조 회랑 정원`, code: 'P', tier: 'casters' },
      treasury_vault: { label: `${stage.name} · 황금 보급고`, code: 'B', tier: 'vanguard' },
    };
    const meta = poiMeta[poi];
    paintRect(ctx, baseC, baseR, 4, 4, meta.code, meta.label);

    if (poi === 'graveyard') {
      const p0 = localWorld(1, 1);
      addProp(ctx, { asset: 'halloween/coffin_decorated.gltf', x: p0.x, y: 0, z: p0.z, rotY: 0.3, scale: 1.1, castShadow: true });
      addCollider(ctx, p0.x, p0.z, 1.05, 1.35);
      const p1 = localWorld(3, 0);
      addProp(ctx, { asset: 'halloween/gravestone.gltf', x: p1.x, y: 0, z: p1.z, rotY: 0.2, scale: 1.1, castShadow: true });
      addProp(ctx, { asset: 'halloween/grave_A.gltf', x: localWorld(0, 3).x, y: 0, z: localWorld(0, 3).z, rotY: 0.4, scale: 1.1 });
      addDestructible(ctx, 'pot', localWorld(2, 3).x, localWorld(2, 3).z);
      addDestructible(ctx, 'chest', localWorld(3, 3).x, localWorld(3, 3).z, 'magic');
    } else if (poi === 'camp') {
      const p0 = localWorld(1, 1);
      addProp(ctx, { asset: 'dungeon/table_long_decorated_A.gltf', x: p0.x, y: 0, z: p0.z, rotY: 0.2, scale: 1.0, castShadow: true });
      addCollider(ctx, p0.x, p0.z, 1.7, 0.8);
      const p1 = localWorld(3, 1);
      addProp(ctx, { asset: 'dungeon/torch_lit.gltf', x: p1.x, y: 0, z: p1.z, rotY: 0, scale: 1.1, castShadow: true });
      ctx.torches.push({ x: p1.x, y: 1.6, z: p1.z, color: 0xff8f38, intensity: 2.5, hasFlame: true });
      addDestructible(ctx, 'barrel', localWorld(0, 3).x, localWorld(0, 3).z);
      addDestructible(ctx, 'crate', localWorld(3, 3).x, localWorld(3, 3).z);
      addDestructible(ctx, 'chest', localWorld(2, 0).x, localWorld(2, 0).z, idx === 1 ? 'rare' : undefined);
    } else if (poi === 'ruins') {
      for (const [lc, lr] of [
        [0, 0],
        [3, 0],
        [0, 3],
        [3, 3],
      ]) {
        const pp = localWorld(lc, lr);
        addProp(ctx, { asset: 'dungeon/pillar.gltf', x: pp.x, y: 0, z: pp.z, rotY: 0, scale: 0.9, castShadow: true });
        addCollider(ctx, pp.x, pp.z, 0.72, 0.72);
      }
      addProp(ctx, { asset: 'dungeon/rubble_half.gltf', x: center.x, y: 0, z: center.z, rotY: rot, scale: 0.7 });
      addDestructible(ctx, 'pot', localWorld(2, 1).x, localWorld(2, 1).z);
    } else if (poi === 'grove') {
      const t0 = localWorld(0, 1);
      const t1 = localWorld(3, 2);
      addProp(ctx, { asset: 'forest/Tree_1_A_Color1.gltf', x: t0.x, y: 0, z: t0.z, rotY: 0.5, scale: 1.2, castShadow: true });
      addCollider(ctx, t0.x, t0.z, 0.85, 0.85);
      addProp(ctx, { asset: 'forest/Rock_3_R_Color1.gltf', x: t1.x, y: 0, z: t1.z, rotY: 1.1, scale: 0.55, castShadow: true });
      addCollider(ctx, t1.x, t1.z, 1.2, 1.0);
      addProp(ctx, { asset: 'forest/Bush_1_A_Color1.gltf', x: localWorld(2, 0).x, y: 0, z: localWorld(2, 0).z, rotY: 0, scale: 4.5 });
      addDestructible(ctx, 'barrel', localWorld(1, 3).x, localWorld(1, 3).z);
    } else if (poi === 'shrine') {
      addProp(ctx, { asset: 'halloween/shrine_candles.gltf', x: center.x, y: 0, z: center.z, rotY: 0, scale: 1.25, castShadow: true });
      addCollider(ctx, center.x, center.z, 0.75, 0.75);
      ctx.torches.push({ x: center.x, y: 1.75, z: center.z, color: 0xa66eff, intensity: 2.7, hasFlame: true });
      addDestructible(ctx, 'pot', localWorld(1, 3).x, localWorld(1, 3).z);
      addDestructible(ctx, 'chest', localWorld(3, 0).x, localWorld(3, 0).z, 'magic');
    } else if (poi === 'fountain_plaza') {
      addProp(ctx, { asset: 'town/fountainRoundDetail.glb', x: center.x, y: 0, z: center.z, rotY: 0, scale: 2.5, castShadow: true });
      addCollider(ctx, center.x, center.z, 2.1, 2.1);
      for (const [lc, lr] of [
        [0, 0],
        [3, 0],
        [0, 3],
        [3, 3],
      ]) {
        const lp = localWorld(lc, lr);
        addProp(ctx, { asset: 'town/lantern.glb', x: lp.x, y: 0, z: lp.z, rotY: 0, scale: 2.2 });
        ctx.torches.push({ x: lp.x, y: 2.6, z: lp.z, color: 0xffb347, intensity: 2.4, hasFlame: true });
      }
      addDestructible(ctx, 'crate', localWorld(2, 0).x, localWorld(2, 0).z);
    } else if (poi === 'siege_carts') {
      const c0 = localWorld(1, 1);
      addProp(ctx, { asset: 'town/cart.glb', x: c0.x, y: 0, z: c0.z, rotY: 0.4, scale: 2.3, castShadow: true });
      addCollider(ctx, c0.x, c0.z, 1.0, 1.45);
      const s0 = localWorld(3, 1);
      addProp(ctx, { asset: 'town/stallRed.glb', x: s0.x, y: 0, z: s0.z, rotY: -0.2, scale: 2.2, castShadow: true });
      addCollider(ctx, s0.x, s0.z, 1.05, 1.05);
      addDestructible(ctx, 'barrel', localWorld(0, 3).x, localWorld(0, 3).z);
      addDestructible(ctx, 'crate', localWorld(2, 3).x, localWorld(2, 3).z);
    } else if (poi === 'garrison_outpost') {
      const r0 = localWorld(1, 0);
      addProp(ctx, { asset: 'props/legacy/weaponRack.gltf.glb', x: r0.x, y: 0, z: r0.z, rotY: 0, scale: 1.35, castShadow: true });
      addCollider(ctx, r0.x, r0.z, 1.0, 0.65);
      const a0 = localWorld(3, 2);
      addProp(ctx, { asset: 'props/rpg/anvil.gltf', x: a0.x, y: 0, z: a0.z, rotY: 0.5, scale: 1.15, castShadow: true });
      addCollider(ctx, a0.x, a0.z, 0.72, 0.72);
      addProp(ctx, { asset: 'town/bannerRed.glb', x: localWorld(0, 2).x, y: 0, z: localWorld(0, 2).z, rotY: 0, scale: 3.0 });
      addDestructible(ctx, 'barrel', localWorld(2, 3).x, localWorld(2, 3).z);
      addDestructible(ctx, 'chest', localWorld(0, 3).x, localWorld(0, 3).z, 'rare');
    } else if (poi === 'courtyard_garden') {
      const h0 = localWorld(0, 1);
      const h1 = localWorld(3, 2);
      addProp(ctx, { asset: 'town/hedge.glb', x: h0.x, y: 0, z: h0.z, rotY: 0, scale: 3.4, castShadow: true });
      addProp(ctx, { asset: 'town/hedge.glb', x: h1.x, y: 0, z: h1.z, rotY: Math.PI / 2, scale: 3.4, castShadow: true });
      addProp(ctx, { asset: 'town/pillarStone.glb', x: center.x, y: 0, z: center.z, rotY: 0, scale: 3.6, castShadow: true });
      addCollider(ctx, center.x, center.z, 0.6, 0.6);
      addDestructible(ctx, 'pot', localWorld(1, 3).x, localWorld(1, 3).z);
    } else {
      addProp(ctx, { asset: 'dungeon/coin_stack_large.gltf', x: localWorld(1, 1).x, y: 0, z: localWorld(1, 1).z, rotY: 0.4, scale: 1.3 });
      addDestructible(ctx, 'chest', center.x, center.z, 'rare');
      addDestructible(ctx, 'barrel', localWorld(3, 3).x, localWorld(3, 3).z);
    }

    // Spawn patrol party cleanly away from hero start
    if (Math.hypot(center.x - spawnPoint.x, center.z - spawnPoint.z) > 12) {
      pickPartyForAct(ctx, meta.tier, meta.label, center.x + 1.2, center.z + 1.2);
    }
  }

  // Gatekeeper party near exit arch
  const bossPoint = worldPos(ctx, exitC - 2, exitR + 2);
  pickPartyForAct(ctx, isCastleField ? 'elite' : 'vanguard', exitLabel, bossPoint.x, bossPoint.z);

  carvePathIfDisconnected(ctx, entryC, entryR, exitC, exitR);
  return finalizeMap(ctx, spawnPoint, returnPoint, bossPoint);
}

// =============================================================================
// GENERATOR B: Diablo 2 Maze DRLG (Barracks 1-4, Tower 1-9, Castle 1-2)
// =============================================================================
const DIRS: Array<{ dc: number; dr: number; bit: number; opp: number }> = [
  { dc: 0, dr: -1, bit: 1, opp: 4 }, // 0 = N
  { dc: 1, dr: 0, bit: 2, opp: 8 }, // 1 = E
  { dc: 0, dr: 1, bit: 4, opp: 1 }, // 2 = S
  { dc: -1, dr: 0, bit: 8, opp: 2 }, // 3 = W
];

function generateMazeMap(ctx: BuildContext): CatacombMap {
  const { stage } = ctx;
  const mCols = stage.macroCols;
  const mRows = stage.macroRows;
  const active = Array.from({ length: mRows }, () => Array<boolean>(mCols).fill(false));
  const ports = Array.from({ length: mRows }, () => Array<number>(mCols).fill(0));

  // 1. Entrance on SW edge + Left-Hand Turn Biased Spanning Tree (Diablo 2 Tower/Barracks reference)
  const startMc = 0;
  const startMr = mRows - 1;
  active[startMr][startMc] = true;
  const activeList: Array<{ mc: number; mr: number; dir: number }> = [{ mc: startMc, mr: startMr, dir: 0 }];
  let activeCount = 1;
  const totalMacro = mCols * mRows;
  const targetRooms = Math.max(Math.min(totalMacro, 7), Math.round(totalMacro * (0.72 + ctx.rand() * 0.13)));

  while (activeCount < targetRooms && activeList.length > 0) {
    // Pick recent frontier 70% of the time for winding D2 passages, else branch
    const pickIdx = ctx.rand() < 0.72 ? activeList.length - 1 : Math.floor(ctx.rand() * activeList.length);
    const cur = activeList[pickIdx];

    // Weight unvisited neighbors with Left-Hand Turn Bias (ccw = (cur.dir + 3) % 4)
    const candidates: Array<{ dIdx: number; mc: number; mr: number; w: number }> = [];
    for (let dIdx = 0; dIdx < 4; dIdx++) {
      const nc = cur.mc + DIRS[dIdx].dc;
      const nr = cur.mr + DIRS[dIdx].dr;
      if (nc < 0 || nc >= mCols || nr < 0 || nr >= mRows || active[nr][nc]) continue;
      let w = 0.75;
      if (dIdx === (cur.dir + 3) % 4) w = 2.6; // Left-hand bias
      else if (dIdx === cur.dir) w = 1.35; // Straight
      else if (dIdx === (cur.dir + 1) % 4) w = 0.85; // Right
      candidates.push({ dIdx, mc: nc, mr: nr, w });
    }

    if (candidates.length === 0) {
      activeList.splice(pickIdx, 1);
      continue;
    }

    let totalW = 0;
    for (const c of candidates) totalW += c.w;
    let pick = ctx.rand() * totalW;
    let chosen = candidates[candidates.length - 1];
    for (const c of candidates) {
      pick -= c.w;
      if (pick <= 0) {
        chosen = c;
        break;
      }
    }

    ports[cur.mr][cur.mc] |= DIRS[chosen.dIdx].bit;
    ports[chosen.mr][chosen.mc] |= DIRS[chosen.dIdx].opp;
    active[chosen.mr][chosen.mc] = true;
    activeList.push({ mc: chosen.mc, mr: chosen.mr, dir: chosen.dIdx });
    activeCount++;
  }

  // Add 1-2 extra loops between adjacent active rooms
  let extraLoops = mCols >= 4 ? 2 : 1;
  for (let tries = 0; tries < 24 && extraLoops > 0; tries++) {
    const mc = Math.floor(ctx.rand() * mCols);
    const mr = Math.floor(ctx.rand() * mRows);
    if (!active[mr][mc]) continue;
    const dIdx = Math.floor(ctx.rand() * 4);
    const nc = mc + DIRS[dIdx].dc;
    const nr = mr + DIRS[dIdx].dr;
    if (nc < 0 || nc >= mCols || nr < 0 || nr >= mRows || !active[nr][nc]) continue;
    if ((ports[mr][mc] & DIRS[dIdx].bit) === 0) {
      ports[mr][mc] |= DIRS[dIdx].bit;
      ports[nr][nc] |= DIRS[dIdx].opp;
      extraLoops--;
    }
  }

  // 2. BFS Distance to place Exit/Boss Room at farthest left-biased node
  const dist = Array.from({ length: mRows }, () => Array<number>(mCols).fill(-1));
  const bfsQ: Array<{ mc: number; mr: number }> = [{ mc: startMc, mr: startMr }];
  dist[startMr][startMc] = 0;
  let farthest = { mc: startMc, mr: startMr, d: 0 };
  let qh = 0;
  while (qh < bfsQ.length) {
    const cur = bfsQ[qh++];
    const cd = dist[cur.mr][cur.mc];
    if (cd > farthest.d || (cd === farthest.d && cur.mc <= farthest.mc)) {
      farthest = { mc: cur.mc, mr: cur.mr, d: cd };
    }
    for (let dIdx = 0; dIdx < 4; dIdx++) {
      if ((ports[cur.mr][cur.mc] & DIRS[dIdx].bit) === 0) continue;
      const nc = cur.mc + DIRS[dIdx].dc;
      const nr = cur.mr + DIRS[dIdx].dr;
      if (dist[nr][nc] === -1) {
        dist[nr][nc] = cd + 1;
        bfsQ.push({ mc: nc, mr: nr });
      }
    }
  }
  const exitMc = farthest.mc;
  const exitMr = farthest.mr;

  // Reserve spawnPoint, exit/portal points BEFORE stamping interior obstacles
  const spawnCell = { col: startMc * 6 + 2, row: startMr * 6 + 3 };
  const spawnPoint = worldPos(ctx, spawnCell.col, spawnCell.row);
  const exitCell = { col: exitMc * 6 + 3, row: exitMr * 6 + 2 };
  const exitPos = worldPos(ctx, exitCell.col, exitCell.row);
  const returnPoint = worldPos(ctx, exitCell.col - 1, exitCell.row + 1);
  const prevPos = worldPos(ctx, startMc * 6 + 1, startMr * 6 + 4);

  ctx.protectedZones.push(
    { x: spawnPoint.x, z: spawnPoint.z, r: 3.0 },
    { x: prevPos.x, z: prevPos.z, r: 2.6 },
    { x: exitPos.x, z: exitPos.z, r: 3.2 },
    { x: returnPoint.x, z: returnPoint.z, r: 2.4 },
  );

  // 3. Carve rooms + 2-tile doorways + DS1 Preset Room Furnishing
  const deckByAct: Record<'barracks' | 'tower' | 'castle', Array<{ label: string; code: RoomCode; kind: string }>> = {
    barracks: [
      { label: '무기고', code: 'W', kind: 'armory' },
      { label: '지하 감옥', code: 'P', kind: 'jail' },
      { label: '연병장', code: 'C', kind: 'hall' },
      { label: '병사 식당', code: 'A', kind: 'mess' },
      { label: '보급 창고', code: 'E', kind: 'storage' },
    ],
    tower: [
      { label: '비전 서고', code: 'E', kind: 'library' },
      { label: '연금 실험실', code: 'W', kind: 'alchemy' },
      { label: '가시 함정실', code: 'P', kind: 'trap' },
      { label: '소환진 홀', code: 'C', kind: 'ritual' },
    ],
    castle: [
      { label: '근위대 홀', code: 'C', kind: 'hall' },
      { label: '왕실 연회장', code: 'W', kind: 'banquet' },
      { label: '황금 무기고', code: 'W', kind: 'armory' },
      { label: '성유물 회랑', code: 'E', kind: 'library' },
    ],
  };
  const actDeck = stage.act === 'tower' ? deckByAct.tower : stage.act === 'castle' ? deckByAct.castle : deckByAct.barracks;

  for (let mr = 0; mr < mRows; mr++) {
    for (let mc = 0; mc < mCols; mc++) {
      if (!active[mr][mc]) continue;
      const baseC = mc * 6 + 1;
      const baseR = mr * 6 + 1;
      const isStart = mc === startMc && mr === startMr;
      const isExit = mc === exitMc && mr === exitMr;
      const tpl = actDeck[(mc * 3 + mr * 5 + Math.floor(ctx.rand() * 3)) % actDeck.length];

      const subName = isStart ? '진입 회랑' : isExit ? (stage.bossGated ? '수호자의 대성소' : '계단실') : tpl.label;
      const roomLabel = `${stage.name} · ${subName}`;
      const roomCode: RoomCode = isStart ? 'A' : isExit ? 'B' : tpl.code;

      paintRect(ctx, baseC, baseR, 4, 4, roomCode, roomLabel);

      // Carve 2-tile-wide doorways on East and South connections to neighbor macro cells
      if ((ports[mr][mc] & 2) !== 0 && mc + 1 < mCols) {
        paintRect(ctx, mc * 6 + 5, mr * 6 + 2, 2, 2, 'H', roomLabel);
        const archP = worldPos(ctx, mc * 6 + 5, mr * 6 + 2);
        addProp(ctx, { asset: 'halloween/arch.gltf', x: archP.x + 2.0, y: 0, z: archP.z + 2.0, rotY: Math.PI / 2, scale: 1.25, castShadow: true });
      }
      if ((ports[mr][mc] & 4) !== 0 && mr + 1 < mRows) {
        paintRect(ctx, mc * 6 + 2, mr * 6 + 5, 2, 2, 'H', roomLabel);
        const archP = worldPos(ctx, mc * 6 + 2, mr * 6 + 5);
        addProp(ctx, { asset: 'halloween/arch.gltf', x: archP.x + 2.0, y: 0, z: archP.z + 2.0, rotY: 0, scale: 1.25, castShadow: true });
      }

      const center = worldPos(ctx, baseC + 1, baseR + 1);
      const rc = (lc: number, lr: number) => worldPos(ctx, baseC + lc, baseR + lr);

      if (isStart) {
        const coffin = rc(0, 0);
        addProp(ctx, { asset: 'dungeon/candle_triple.gltf', x: coffin.x + 0.8, y: 0, z: coffin.z - 0.5, rotY: 0, scale: 1.2 });
        ctx.torches.push({ x: coffin.x + 0.8, y: 1.4, z: coffin.z - 0.5, color: 0xffaa48, intensity: 2.2, hasFlame: true });
        addDestructible(ctx, 'barrel', rc(3, 0).x, rc(3, 0).z);
        addDestructible(ctx, 'pot', rc(3, 3).x, rc(3, 3).z);
        continue;
      }

      if (isExit) {
        for (const [pc, pr] of [
          [0, 0],
          [3, 0],
          [0, 3],
          [3, 3],
        ]) {
          const pp = rc(pc, pr);
          addProp(ctx, { asset: 'dungeon/column.gltf', x: pp.x, y: 0, z: pp.z, rotY: 0, scale: 0.95, castShadow: true });
          addProp(ctx, { asset: 'dungeon/torch_lit.gltf', x: pp.x, y: 2.4, z: pp.z, rotY: 0, scale: 1.1 });
          ctx.torches.push({ x: pp.x, y: 3.1, z: pp.z, color: 0xffb84d, intensity: 3.0, hasFlame: true });
          addCollider(ctx, pp.x, pp.z, 0.72, 0.72);
        }
        addDestructible(ctx, 'chest', rc(3, 1).x, rc(3, 1).z, stage.bossGated ? 'unique' : 'rare');
        pickPartyForAct(ctx, stage.bossGated ? 'boss' : 'elite', roomLabel, center.x + 1.5, center.z + 1.5);
        continue;
      }

      // Stamp DS1 Interior Theme Props & Parties
      const kind = tpl.kind;
      if (kind === 'armory') {
        const wr = rc(0, 0);
        addProp(ctx, { asset: 'props/legacy/weaponRack.gltf.glb', x: wr.x, y: 0, z: wr.z - 0.6, rotY: 0, scale: 1.35, castShadow: true });
        addCollider(ctx, wr.x, wr.z - 0.6, 1.0, 0.65);
        const av = rc(3, 0);
        addProp(ctx, { asset: 'props/rpg/anvil.gltf', x: av.x, y: 0, z: av.z, rotY: 0.4, scale: 1.15, castShadow: true });
        addCollider(ctx, av.x, av.z, 0.7, 0.7);
        addDestructible(ctx, 'chest', rc(0, 3).x, rc(0, 3).z, 'rare');
        addDestructible(ctx, 'barrel', rc(3, 3).x, rc(3, 3).z);
        pickPartyForAct(ctx, 'vanguard', roomLabel, center.x + 1.4, center.z + 1.4);
      } else if (kind === 'library' || kind === 'alchemy') {
        const bk = rc(1, 0);
        addProp(ctx, {
          asset: ctx.rand() < 0.35 ? 'props/legacy/bookcaseFilled_broken.gltf.glb' : 'props/legacy/bookcaseFilled.gltf.glb',
          x: bk.x,
          y: 0,
          z: bk.z - 0.7,
          rotY: 0,
          scale: 1.3,
          castShadow: true,
        });
        addCollider(ctx, bk.x, bk.z - 0.7, 1.25, 0.65);
        const ca = rc(3, 3);
        addProp(ctx, { asset: 'props/spooky/cauldron.glb', x: ca.x, y: 0, z: ca.z, rotY: 0, scale: 1.35, castShadow: true });
        addCollider(ctx, ca.x, ca.z, 0.8, 0.8);
        ctx.torches.push({ x: ca.x, y: 1.5, z: ca.z, color: 0xa05eff, intensity: 2.6, hasFlame: true });
        addProp(ctx, { asset: 'props/legacy/potionLarge_blue.gltf.glb', x: rc(0, 3).x, y: 0, z: rc(0, 3).z, rotY: 0, scale: 1.2 });
        addDestructible(ctx, 'pot', rc(2, 3).x, rc(2, 3).z);
        pickPartyForAct(ctx, 'casters', roomLabel, center.x + 1.4, center.z + 1.4);
      } else if (kind === 'hall' || kind === 'banquet' || kind === 'ritual') {
        for (const [pc, pr] of [
          [0, 0],
          [3, 0],
          [0, 3],
          [3, 3],
        ]) {
          const pp = rc(pc, pr);
          addProp(ctx, { asset: 'dungeon/pillar_decorated.gltf', x: pp.x, y: 0, z: pp.z, rotY: 0, scale: 0.9, castShadow: true });
          addCollider(ctx, pp.x, pp.z, 0.88, 0.88);
        }
        if (kind === 'banquet') {
          const tb = rc(1, 1);
          addProp(ctx, { asset: 'dungeon/table_long_decorated_A.gltf', x: tb.x + 1.8, y: 0, z: tb.z + 1.2, rotY: 0, scale: 1.0, castShadow: true });
          addCollider(ctx, tb.x + 1.8, tb.z + 1.2, 1.85, 0.85);
        }
        addDestructible(ctx, 'crate', rc(1, 0).x, rc(1, 0).z);
        addDestructible(ctx, 'barrel', rc(2, 3).x, rc(2, 3).z);
        pickPartyForAct(ctx, kind === 'ritual' ? 'casters' : 'elite', roomLabel, center.x + 1.4, center.z + 1.4);
      } else {
        // jail / mess / storage / trap
        const cr = rc(0, 0);
        addProp(ctx, { asset: 'dungeon/crates_stacked.gltf', x: cr.x, y: 0, z: cr.z, rotY: 0.25, scale: 0.92, castShadow: true });
        addCollider(ctx, cr.x, cr.z, 0.85, 0.85);
        addDestructible(ctx, 'barrel', rc(3, 0).x, rc(3, 0).z);
        addDestructible(ctx, 'crate', rc(3, 3).x, rc(3, 3).z);
        addDestructible(ctx, 'pot', rc(0, 3).x, rc(0, 3).z);
        pickPartyForAct(ctx, dist[mr][mc] >= 3 ? 'vanguard' : 'scout', roomLabel, center.x + 1.4, center.z + 1.4);
      }
    }
  }

  // 4. Add prev/next Portals with 3D stairs landmarks
  if (stage.prevStageId) {
    const prevStage = getStageDef(stage.prevStageId);
    addProp(ctx, { asset: 'dungeon/stairs.gltf', x: prevPos.x - 0.5, y: 0, z: prevPos.z + 0.5, rotY: Math.PI * 0.25, scale: 0.78, castShadow: true });
    ctx.portals.push({
      id: 'portal_prev',
      kind: 'prev',
      label: `${prevStage.shortName}(으)로`,
      targetStageId: prevStage.id,
      x: prevPos.x,
      z: prevPos.z,
      radius: 1.85,
      colorHex: 0x58c4ff,
    });
  }
  if (stage.nextStageId) {
    const nextStage = getStageDef(stage.nextStageId);
    addProp(ctx, { asset: 'dungeon/stairs_wide.gltf', x: exitPos.x, y: 0, z: exitPos.z - 1.2, rotY: 0, scale: 0.62, castShadow: true });
    ctx.portals.push({
      id: 'portal_next',
      kind: 'next',
      label: `${nextStage.name} 진입`,
      targetStageId: nextStage.id,
      x: exitPos.x,
      z: exitPos.z,
      radius: 1.9,
      lockedByBoss: stage.bossGated,
      colorHex: stage.bossGated ? 0xff463c : 0xffbe52,
    });
  }

  carvePathIfDisconnected(ctx, spawnCell.col, spawnCell.row, exitCell.col, exitCell.row);
  return finalizeMap(ctx, spawnPoint, returnPoint, exitPos);
}

// =============================================================================
// GENERATOR C: Fixed Diablo 2 Climax Presets (tower_10 & castle_03)
// =============================================================================
function generateClimaxPresetMap(ctx: BuildContext): CatacombMap {
  const { stage } = ctx;
  const isFinalCastle = stage.id === 'castle_03';

  if (!isFinalCastle) {
    // tower_10 (18x18): Countess Level 5 symmetrical reference
    paintRect(ctx, 7, 13, 4, 4, 'A', `${stage.name} · 첨탑 입구`);
    paintRect(ctx, 8, 9, 2, 4, 'H', `${stage.name} · 비전 회랑`);
    paintRect(ctx, 5, 6, 8, 4, 'C', `${stage.name} · 소환 대기실`);
    paintRect(ctx, 2, 7, 3, 3, 'W', `${stage.name} · 서쪽 시약고`);
    paintRect(ctx, 13, 7, 3, 3, 'E', `${stage.name} · 동쪽 비전고`);
    paintRect(ctx, 6, 1, 6, 5, 'B', `${stage.name} · 대마법사 성소`);

    const spawnPoint = worldPos(ctx, 9, 15);
    const prevPos = worldPos(ctx, 7, 15);
    const exitPos = worldPos(ctx, 9, 2);
    const returnPoint = worldPos(ctx, 9, 3);
    const bossPoint = worldPos(ctx, 9, 3);
    ctx.protectedZones.push(
      { x: spawnPoint.x, z: spawnPoint.z, r: 2.8 },
      { x: prevPos.x, z: prevPos.z, r: 2.6 },
      { x: exitPos.x, z: exitPos.z, r: 3.0 },
      { x: returnPoint.x, z: returnPoint.z, r: 2.4 },
    );

    for (const [pc, pr] of [
      [6, 6],
      [11, 6],
      [6, 9],
      [11, 9],
      [6, 2],
      [11, 2],
    ]) {
      const pp = worldPos(ctx, pc, pr);
      addProp(ctx, { asset: 'dungeon/pillar_decorated.gltf', x: pp.x, y: 0, z: pp.z, rotY: 0, scale: 0.92, castShadow: true });
      addCollider(ctx, pp.x, pp.z, 0.9, 0.9);
    }
    const cL = worldPos(ctx, 3, 8);
    const cR = worldPos(ctx, 14, 8);
    addProp(ctx, { asset: 'props/spooky/cauldron.glb', x: cL.x, y: 0, z: cL.z, rotY: 0, scale: 1.35, castShadow: true });
    addProp(ctx, { asset: 'props/legacy/bookcaseFilled.gltf.glb', x: cR.x, y: 0, z: cR.z - 1.0, rotY: 0, scale: 1.3, castShadow: true });
    ctx.torches.push({ x: cL.x, y: 1.6, z: cL.z, color: 0x9c64ff, intensity: 3.0, hasFlame: true });
    addDestructible(ctx, 'chest', worldPos(ctx, 2, 7).x, worldPos(ctx, 2, 7).z, 'rare');
    addDestructible(ctx, 'chest', worldPos(ctx, 15, 7).x, worldPos(ctx, 15, 7).z, 'magic');

    pickPartyForAct(ctx, 'casters', `${stage.name} · 소환 대기실`, worldPos(ctx, 9, 8).x, worldPos(ctx, 9, 8).z);
    pickPartyForAct(ctx, 'boss', `${stage.name} · 대마법사 성소`, bossPoint.x, bossPoint.z + 1.0);

    if (stage.prevStageId) {
      const prevStage = getStageDef(stage.prevStageId);
      addProp(ctx, { asset: 'dungeon/stairs.gltf', x: prevPos.x - 0.5, y: 0, z: prevPos.z + 0.5, rotY: Math.PI * 0.25, scale: 0.78, castShadow: true });
      ctx.portals.push({
        id: 'portal_prev',
        kind: 'prev',
        label: `${prevStage.shortName}(으)로`,
        targetStageId: prevStage.id,
        x: prevPos.x,
        z: prevPos.z,
        radius: 1.85,
        colorHex: 0x58c4ff,
      });
    }
    if (stage.nextStageId) {
      const nextStage = getStageDef(stage.nextStageId);
      addProp(ctx, { asset: 'halloween/arch.gltf', x: exitPos.x, y: 0, z: exitPos.z - 1.5, rotY: 0, scale: 1.3, castShadow: true });
      ctx.portals.push({
        id: 'portal_next',
        kind: 'next',
        label: `${nextStage.name} 진입`,
        targetStageId: nextStage.id,
        x: exitPos.x,
        z: exitPos.z,
        radius: 1.95,
        lockedByBoss: true,
        colorHex: 0xff463c,
      });
    }

    return finalizeMap(ctx, spawnPoint, returnPoint, bossPoint);
  }

  // castle_03 (24x24): Chaos Sanctuary Cross-Cathedral + Royal Throne Sanctum!
  paintRect(ctx, 10, 17, 4, 5, 'A', `${stage.name} · 대성당 진입로`);
  paintRect(ctx, 9, 9, 6, 8, 'C', `${stage.name} · 십자 대성당 홀`);
  paintRect(ctx, 2, 10, 7, 4, 'W', `${stage.name} · 서쪽 성유물 예배당`);
  paintRect(ctx, 15, 10, 7, 4, 'E', `${stage.name} · 동쪽 왕실 서고`);
  paintRect(ctx, 8, 2, 8, 7, 'B', `${stage.name} · 왕좌의 대성당`);

  const spawnPoint = worldPos(ctx, 12, 20);
  const prevPos = worldPos(ctx, 10, 20);
  const bossPoint = worldPos(ctx, 12, 4);
  const returnPoint = worldPos(ctx, 12, 6);
  ctx.protectedZones.push(
    { x: spawnPoint.x, z: spawnPoint.z, r: 3.0 },
    { x: prevPos.x, z: prevPos.z, r: 2.6 },
    { x: bossPoint.x, z: bossPoint.z, r: 2.4 },
  );

  for (const [pc, pr] of [
    [10, 10],
    [13, 10],
    [10, 15],
    [13, 15],
    [9, 3],
    [14, 3],
    [9, 7],
    [14, 7],
  ]) {
    const pp = worldPos(ctx, pc, pr);
    addProp(ctx, { asset: 'dungeon/pillar_decorated.gltf', x: pp.x, y: 0, z: pp.z, rotY: 0, scale: 0.95, castShadow: true });
    addProp(ctx, { asset: 'dungeon/torch_lit.gltf', x: pp.x, y: 2.5, z: pp.z, rotY: 0, scale: 1.15 });
    ctx.torches.push({ x: pp.x, y: 3.2, z: pp.z, color: 0xffc15e, intensity: 3.2, hasFlame: true });
    addCollider(ctx, pp.x, pp.z, 0.9, 0.9);
  }

  addProp(ctx, { asset: 'dungeon/coin_stack_large.gltf', x: worldPos(ctx, 11, 2).x, y: 0, z: worldPos(ctx, 11, 2).z - 0.8, rotY: 0.4, scale: 1.35 });
  addDestructible(ctx, 'chest', worldPos(ctx, 3, 10).x, worldPos(ctx, 3, 10).z, 'unique');
  addDestructible(ctx, 'chest', worldPos(ctx, 20, 10).x, worldPos(ctx, 20, 10).z, 'unique');
  addDestructible(ctx, 'barrel', worldPos(ctx, 10, 18).x, worldPos(ctx, 10, 18).z);
  addDestructible(ctx, 'crate', worldPos(ctx, 13, 18).x, worldPos(ctx, 13, 18).z);

  pickPartyForAct(ctx, 'elite', `${stage.name} · 십자 대성당 홀`, worldPos(ctx, 12, 12).x, worldPos(ctx, 12, 12).z);
  pickPartyForAct(ctx, 'vanguard', `${stage.name} · 서쪽 성유물 예배당`, worldPos(ctx, 5, 12).x, worldPos(ctx, 5, 12).z);
  pickPartyForAct(ctx, 'casters', `${stage.name} · 동쪽 왕실 서고`, worldPos(ctx, 18, 12).x, worldPos(ctx, 18, 12).z);
  pickPartyForAct(ctx, 'boss', `${stage.name} · 왕좌의 대성당`, bossPoint.x, bossPoint.z);

  if (stage.prevStageId) {
    const prevStage = getStageDef(stage.prevStageId);
    addProp(ctx, { asset: 'dungeon/stairs.gltf', x: prevPos.x - 0.5, y: 0, z: prevPos.z + 0.5, rotY: Math.PI * 0.25, scale: 0.78, castShadow: true });
    ctx.portals.push({
      id: 'portal_prev',
      kind: 'prev',
      label: `${prevStage.shortName}(으)로`,
      targetStageId: prevStage.id,
      x: prevPos.x,
      z: prevPos.z,
      radius: 1.85,
      colorHex: 0x58c4ff,
    });
  }

  return finalizeMap(ctx, spawnPoint, returnPoint, bossPoint);
}

// =============================================================================
// Public Entry: Deterministic Diablo 2 Seeded Stage Generator
// =============================================================================
export function buildStageMap(stageId: string, worldSeed = 2026): CatacombMap {
  const stage = getStageDef(stageId);
  const stageSeed = deriveStageSeed(worldSeed, stage.index);
  const ctx = createContext(stage, stageSeed);

  let map: CatacombMap;
  if (stage.drlgType === 'wilderness') {
    map = generateWildernessMap(ctx);
  } else if (stage.drlgType === 'preset') {
    map = generateClimaxPresetMap(ctx);
  } else {
    map = generateMazeMap(ctx);
  }
  map.seed = stageSeed;
  return map;
}
