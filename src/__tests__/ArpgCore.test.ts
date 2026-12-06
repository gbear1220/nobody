import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateChunkSpec } from '@/arpg/ChunkedInfiniteWorld';
import {
  ARENA_BIOMES,
  ELITE_AFFIXES,
  getWavePhase,
  SURVIVAL_DURATION_SEC,
  SURVIVOR_PASSIVES,
  ULTIMATE_AWAKENINGS,
  WHIRLWIND_CORE_LEVELS,
} from '@/arpg/SurvivorsConfig';
import {
  buildCatacombMap,
  cellToWorld,
  isCellWalkable,
  MAP_COLS,
  MAP_ROWS,
  resolveMapCollision,
  worldToCell,
} from '@/arpg/DungeonMap';
import { STAGE_CATALOG } from '@/arpg/StageCatalog';
import { buildStageMap } from '@/arpg/WorldGenerator';
import { KAYKIT_PALETTES, swatchCellRect } from '@/arpg/PaletteRecolor';
import {
  DUO_RESONANCES,
  ENEMY_ARCHETYPES,
  ESSENCE_POOL,
  getWhirlwindStage,
  HERO_BASE_STATS,
  HERO_DUAL_AXE_LOADOUT,
  WHIRLWIND_STAGES,
} from '@/arpg/types';

const ARPG_ASSETS_ROOT = path.resolve(process.cwd(), 'public/assets/arpg');

describe('NOBODY — Pure Dual-Axe Whirlwind Evolution ARPG', () => {
  it('builds a balanced non-rectangular 100% 3D catacomb map with real floor tiles, walls, torches, destructibles, and 5 human adventurer parties', () => {
    const map = buildCatacombMap(2026);

    const totalCells = MAP_COLS * MAP_ROWS;
    expect(map.floors.length).toBeGreaterThan(80);
    expect(map.floors.length).toBeLessThan(totalCells - 80);

    const floorAssets = new Set(map.floors.map((f) => f.asset));
    expect(floorAssets.has('dungeon/floor_tile_large.gltf')).toBe(true);
    expect(floorAssets.has('dungeon/floor_tile_big_grate.gltf')).toBe(true);
    expect(floorAssets.has('dungeon/floor_wood_large_dark.gltf')).toBe(true);
    expect(floorAssets.has('dungeon/floor_dirt_large_rocky.gltf')).toBe(true);

    const resolvedSpawn = resolveMapCollision(map.spawnPoint.x, map.spawnPoint.z, 0.46, map);
    expect(Math.hypot(resolvedSpawn.x - map.spawnPoint.x, resolvedSpawn.z - map.spawnPoint.z)).toBeLessThan(0.15);

    const resolvedBoss = resolveMapCollision(map.bossPoint.x, map.bossPoint.z, 0.8, map);
    expect(Math.hypot(resolvedBoss.x - map.bossPoint.x, resolvedBoss.z - map.bossPoint.z)).toBeLessThan(0.2);

    for (const f of map.floors) {
      expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, f.asset)), `Missing floor GLTF: ${f.asset}`).toBe(true);
    }
    for (const p of map.props) {
      expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, p.asset)), `Missing prop GLTF: ${p.asset}`).toBe(true);
    }
    for (const d of map.destructibles) {
      expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, d.asset)), `Missing destructible GLTF: ${d.asset}`).toBe(true);
    }

    expect(map.parties).toHaveLength(5);
    const rolesPresent = new Set<string>();
    const familiesPresent = new Set<string>();
    for (const party of map.parties) {
      expect(party.aggroRadius).toBeGreaterThanOrEqual(8);
      expect(party.leashRadius).toBeGreaterThan(party.aggroRadius);
      for (const m of party.members) {
        const arch = ENEMY_ARCHETYPES[m.archetypeId];
        expect(arch, `Missing enemy archetype ${m.archetypeId}`).toBeDefined();
        rolesPresent.add(arch.role);
        familiesPresent.add(arch.dnaFamily);
      }
    }
    expect(rolesPresent.has('tank')).toBe(true);
    expect(rolesPresent.has('mage')).toBe(true);
    expect(rolesPresent.has('ranged')).toBe(true);
    expect(rolesPresent.has('healer')).toBe(true);
    expect(rolesPresent.has('boss')).toBe(true);
    expect(familiesPresent.has('melee')).toBe(true);
    expect(familiesPresent.has('ranged')).toBe(true);
    expect(familiesPresent.has('magic')).toBe(true);
  });

  it('prevents hero and enemies from walking off non-rectangular floor edges into the abyss', () => {
    const map = buildCatacombMap(2026);
    expect(isCellWalkable(map.grid, 0, 0)).toBe(false);
    expect(isCellWalkable(map.grid, 6, 14)).toBe(true);

    expect(isCellWalkable(map.grid, 6, 11)).toBe(false);
    const tileCenter = cellToWorld(6, 12);
    const pushed = resolveMapCollision(tileCenter.x, tileCenter.z - 1.95, 0.46, map);
    expect(pushed.z).toBeGreaterThan(tileCenter.z - 1.3);
  });

  it('defines progressive 5-stage Whirlwind evolution, 12 Essences (4 per DNA family), and 6 Duo Resonances', () => {
    expect(WHIRLWIND_STAGES).toHaveLength(5);
    expect(getWhirlwindStage(0).stage).toBe(0);
    expect(getWhirlwindStage(1).stage).toBe(1);
    expect(getWhirlwindStage(3).stage).toBe(2);
    expect(getWhirlwindStage(5).stage).toBe(3);
    expect(getWhirlwindStage(9).stage).toBe(4);

    const essences = Object.values(ESSENCE_POOL);
    expect(essences).toHaveLength(12);
    expect(essences.filter((e) => e.family === 'melee')).toHaveLength(4);
    expect(essences.filter((e) => e.family === 'ranged')).toHaveLength(4);
    expect(essences.filter((e) => e.family === 'magic')).toHaveLength(4);

    for (const e of essences) {
      expect(e.rankDesc).toHaveLength(3);
      const relIcon = e.iconUrl.replace(/^\/assets\/arpg\//, '');
      expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, relIcon)), `Missing essence icon ${e.iconUrl}`).toBe(true);
    }

    expect(DUO_RESONANCES).toHaveLength(6);
    for (const duo of DUO_RESONANCES) {
      expect(ESSENCE_POOL[duo.pair[0]]).toBeDefined();
      expect(ESSENCE_POOL[duo.pair[1]]).toBeDefined();
    }
  });

  it('equips permanent dual Skeleton Axes and has all KayKit palettes, UI borders, and CC0 SFX on disk', () => {
    expect(HERO_DUAL_AXE_LOADOUT.rightAsset).toBe('skel/Skeleton_Axe');
    expect(HERO_DUAL_AXE_LOADOUT.leftAsset).toBe('skel/Skeleton_Axe');
    expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, 'weapons', `${HERO_DUAL_AXE_LOADOUT.rightAsset}.gltf`))).toBe(true);

    expect(swatchCellRect(0, 0, 1024, 1024)).toEqual({ x: 0, y: 0, w: 128, h: 256 });
    for (const [paletteId, spec] of Object.entries(KAYKIT_PALETTES)) {
      if (paletteId.startsWith('skel_')) continue;
      for (const sw of spec.swatches) {
        expect(sw.col === 0 && sw.row === 0, `${paletteId} touched skin`).toBe(false);
        expect(sw.col === 2 && sw.row === 0, `${paletteId} touched eyes`).toBe(false);
      }
    }

    for (const uiFile of [
      'ui/hero-portrait.png',
      'ui/bone-dragon-orb.png',
      'ui/orb-border.png',
      'ui/slot-border.png',
      'ui/gothic-frame.svg',
      'ui/iron-plate.jpg',
      'ui/stone-surface.jpg',
      'ui/icon-lmb.png',
      'ui/icon-q.png',
      'ui/icon-w.png',
      'ui/icon-e.png',
      'ui/icon-r.png',
      'ui/icon-d.png',
      'ui/icon-f.png',
      'ui/icon-crest.png',
    ]) {
      expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, uiFile)), `Missing UI asset: ${uiFile}`).toBe(true);
    }
    for (const sfx of ['swish1.wav', 'swish_heavy.wav', 'hit_chop.ogg', 'armor_clang.wav', 'roll_cloth.wav', 'potion_heal.wav', 'colossus_roar.wav', 'dungeon_ambience.ogg']) {
      expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, 'sfx', sfx)), `Missing CC0 SFX: ${sfx}`).toBe(true);
    }
  });

  it('generates all 19 Diablo 2-style stages across multiple seeds with valid assets and full BFS connectivity', () => {
    expect(STAGE_CATALOG).toHaveLength(19);
    expect(STAGE_CATALOG.filter((s) => s.act === 'field')).toHaveLength(1);
    expect(STAGE_CATALOG.filter((s) => s.act === 'barracks')).toHaveLength(4);
    expect(STAGE_CATALOG.filter((s) => s.act === 'tower')).toHaveLength(10);
    expect(STAGE_CATALOG.filter((s) => s.act === 'castle_field')).toHaveLength(1);
    expect(STAGE_CATALOG.filter((s) => s.act === 'castle')).toHaveLength(3);

    const hasPath = (grid: string[][], sc: number, sr: number, tc: number, tr: number): boolean => {
      const rows = grid.length;
      const cols = grid[0].length;
      const seen = new Uint8Array(rows * cols);
      const q: number[] = [sr * cols + sc];
      seen[sr * cols + sc] = 1;
      let head = 0;
      while (head < q.length) {
        const idx = q[head++];
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        if (c === tc && r === tr) return true;
        for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nc = c + dc;
          const nr = r + dr;
          if (!isCellWalkable(grid as never, nc, nr)) continue;
          const ni = nr * cols + nc;
          if (!seen[ni]) {
            seen[ni] = 1;
            q.push(ni);
          }
        }
      }
      return false;
    };

    const seeds = [2026, 77777, 133742];
    const verifiedAssets = new Set<string>();
    for (const seed of seeds) {
      for (const stage of STAGE_CATALOG) {
        const map = buildStageMap(stage.id, seed);
        expect(map.cols).toBe(stage.cols);
        expect(map.rows).toBe(stage.rows);
        expect(map.floors.length).toBeGreaterThan(60);

        if (stage.id === 'castle_field' && seed === 2026) {
          expect(map.cols).toBe(36);
          expect(map.rows).toBe(36);
          expect(map.floors.length).toBeGreaterThanOrEqual(500);
        }

        const spawnSafe = resolveMapCollision(map.spawnPoint.x, map.spawnPoint.z, 0.46, map);
        expect(Math.hypot(spawnSafe.x - map.spawnPoint.x, spawnSafe.z - map.spawnPoint.z)).toBeLessThan(0.2);

        const spawnCell = worldToCell(map.spawnPoint.x, map.spawnPoint.z, map.cols, map.rows);
        expect(isCellWalkable(map.grid, spawnCell.col, spawnCell.row)).toBe(true);

        const bossCell = worldToCell(map.bossPoint.x, map.bossPoint.z, map.cols, map.rows);
        expect(hasPath(map.grid, spawnCell.col, spawnCell.row, bossCell.col, bossCell.row)).toBe(true);

        for (const p of map.portals) {
          const pCell = worldToCell(p.x, p.z, map.cols, map.rows);
          expect(hasPath(map.grid, spawnCell.col, spawnCell.row, pCell.col, pCell.row)).toBe(true);
        }

        for (const f of map.floors) {
          if (!verifiedAssets.has(f.asset)) {
            expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, f.asset)), `Missing floor GLTF: ${f.asset}`).toBe(true);
            verifiedAssets.add(f.asset);
          }
        }
        for (const pr of map.props) {
          if (!verifiedAssets.has(pr.asset)) {
            expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, pr.asset)), `Missing prop GLTF: ${pr.asset}`).toBe(true);
            verifiedAssets.add(pr.asset);
          }
        }
        for (const d of map.destructibles) {
          if (!verifiedAssets.has(d.asset)) {
            expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, d.asset)), `Missing destruct GLTF: ${d.asset}`).toBe(true);
            verifiedAssets.add(d.asset);
          }
        }
      }
    }
  });

  it('produces genuinely distinct procedural layouts for different Diablo 2 map seeds', () => {
    for (const id of ['field_01', 'barracks_01', 'tower_01', 'castle_field']) {
      const m1 = buildStageMap(id, 1001);
      const m2 = buildStageMap(id, 9009);
      const sig1 = m1.grid.map((r) => r.join('')).join('|');
      const sig2 = m2.grid.map((r) => r.join('')).join('|');
      expect(sig1, `${id} should differ between seeds`).not.toBe(sig2);
    }
  });

  it('defines Survivors 4 infinite arenas, 10-level Whirlwind curve, 3 Ultimates, 6 D2 Affixes & painful early balance', () => {
    expect(ARENA_BIOMES).toHaveLength(4);
    expect(SURVIVAL_DURATION_SEC).toBe(600);
    expect(WHIRLWIND_CORE_LEVELS).toHaveLength(10);
    expect(WHIRLWIND_CORE_LEVELS.filter((l) => l.breakthrough)).toHaveLength(4);

    for (let i = 1; i < WHIRLWIND_CORE_LEVELS.length; i++) {
      expect(WHIRLWIND_CORE_LEVELS[i].dmgMult).toBeGreaterThan(WHIRLWIND_CORE_LEVELS[i - 1].dmgMult);
      expect(WHIRLWIND_CORE_LEVELS[i].radius).toBeGreaterThan(WHIRLWIND_CORE_LEVELS[i - 1].radius);
      expect(WHIRLWIND_CORE_LEVELS[i].tickInterval).toBeLessThan(WHIRLWIND_CORE_LEVELS[i - 1].tickInterval);
    }

    expect(Object.keys(ULTIMATE_AWAKENINGS)).toHaveLength(3);
    expect(Object.keys(ELITE_AFFIXES)).toHaveLength(6);
    expect(Object.keys(SURVIVOR_PASSIVES)).toHaveLength(4);

    // Painful early game verification: Lv.1 enemy hit >= 15% of hero max HP (~220 HP -> >= 33 dmg)
    const earlyWave = getWavePhase(10, ARENA_BIOMES[0]);
    const earlyFootmanDmg = ENEMY_ARCHETYPES.footman.damage * earlyWave.dmgMult;
    expect(earlyFootmanDmg).toBeGreaterThanOrEqual(HERO_BASE_STATS.maxHp * 0.15);

    // Verify endless chunk generation across all 4 biomes & valid GLTF paths
    const coords = [
      [0, 0],
      [1, 0],
      [-2, 3],
      [5, -4],
    ] as const;
    const checked = new Set<string>();
    for (const biome of ARENA_BIOMES) {
      for (const [cx, cz] of coords) {
        const ch = generateChunkSpec(biome.id, 2026, cx, cz);
        expect(ch.floors).toHaveLength(100);
        for (const f of ch.floors) {
          if (!checked.has(f.asset)) {
            expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, f.asset)), `Missing chunk floor: ${f.asset}`).toBe(true);
            checked.add(f.asset);
          }
        }
        for (const pr of ch.props) {
          if (!checked.has(pr.asset)) {
            expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, pr.asset)), `Missing chunk prop: ${pr.asset}`).toBe(true);
            checked.add(pr.asset);
          }
        }
        for (const d of ch.destructibles) {
          if (!checked.has(d.asset)) {
            expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, d.asset)), `Missing chunk destructible: ${d.asset}`).toBe(true);
            checked.add(d.asset);
          }
        }
      }
    }
  });
});
