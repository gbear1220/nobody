import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildCatacombMap,
  cellToWorld,
  isCellWalkable,
  MAP_COLS,
  MAP_ROWS,
  resolveMapCollision,
} from '@/arpg/DungeonMap';
import { KAYKIT_PALETTES, swatchCellRect } from '@/arpg/PaletteRecolor';
import {
  DUO_RESONANCES,
  ENEMY_ARCHETYPES,
  ESSENCE_POOL,
  getWhirlwindStage,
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
});
