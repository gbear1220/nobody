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
  ENEMY_ARCHETYPES,
  HERO_STARTER_WEAPON,
  SKILL_SPECS,
  WEAPON_LOOT_POOL,
} from '@/arpg/types';

const ARPG_ASSETS_ROOT = path.resolve(process.cwd(), 'public/assets/arpg');

describe('NOBODY — Single-Class Melee Warrior Vertical Slice', () => {
  it('builds a balanced non-rectangular 100% 3D catacomb map with real floor tiles, walls, torches, destructibles, and 5 human adventurer parties', () => {
    const map = buildCatacombMap(2026);

    // Non-rectangular: must have both walkable tiles and void tiles!
    const totalCells = MAP_COLS * MAP_ROWS;
    expect(map.floors.length).toBeGreaterThan(80);
    expect(map.floors.length).toBeLessThan(totalCells - 80);

    // Must use real 3D KayKit floor tile assets (stone, grate, wood, dirt)
    const floorAssets = new Set(map.floors.map((f) => f.asset));
    expect(floorAssets.has('dungeon/floor_tile_large.gltf')).toBe(true);
    expect(floorAssets.has('dungeon/floor_tile_big_grate.gltf')).toBe(true);
    expect(floorAssets.has('dungeon/floor_wood_large_dark.gltf')).toBe(true);
    expect(floorAssets.has('dungeon/floor_dirt_large_rocky.gltf')).toBe(true);

    // Spawn & Boss points must be cleanly walkable & unobstructed
    const resolvedSpawn = resolveMapCollision(map.spawnPoint.x, map.spawnPoint.z, 0.46, map);
    expect(Math.hypot(resolvedSpawn.x - map.spawnPoint.x, resolvedSpawn.z - map.spawnPoint.z)).toBeLessThan(0.15);

    const resolvedBoss = resolveMapCollision(map.bossPoint.x, map.bossPoint.z, 0.8, map);
    expect(Math.hypot(resolvedBoss.x - map.bossPoint.x, resolvedBoss.z - map.bossPoint.z)).toBeLessThan(0.2);

    // Every 3D floor tile, wall, prop, and destructible GLTF/GLB must exist on disk!
    for (const f of map.floors) {
      expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, f.asset)), `Missing floor GLTF: ${f.asset}`).toBe(true);
    }
    for (const p of map.props) {
      expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, p.asset)), `Missing prop GLTF: ${p.asset}`).toBe(true);
    }
    for (const d of map.destructibles) {
      expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, d.asset)), `Missing destructible GLTF: ${d.asset}`).toBe(true);
    }

    // 5 Handcrafted Human Adventurer Parties including Tank, Mage, Ranger, Healer, and Boss!
    expect(map.parties).toHaveLength(5);
    const rolesPresent = new Set<string>();
    for (const party of map.parties) {
      expect(party.aggroRadius).toBeGreaterThanOrEqual(8);
      expect(party.leashRadius).toBeGreaterThan(party.aggroRadius);
      for (const m of party.members) {
        const arch = ENEMY_ARCHETYPES[m.archetypeId];
        expect(arch, `Missing enemy archetype ${m.archetypeId}`).toBeDefined();
        rolesPresent.add(arch.role);
      }
    }
    expect(rolesPresent.has('tank')).toBe(true);
    expect(rolesPresent.has('mage')).toBe(true);
    expect(rolesPresent.has('ranged')).toBe(true);
    expect(rolesPresent.has('healer')).toBe(true);
    expect(rolesPresent.has('boss')).toBe(true);
  });

  it('prevents hero and enemies from walking off non-rectangular floor edges into the abyss', () => {
    const map = buildCatacombMap(2026);
    // Row 0 Col 0 is void ('.'); cell (6, 14) is walkable ('A')
    expect(isCellWalkable(map.grid, 0, 0)).toBe(false);
    expect(isCellWalkable(map.grid, 6, 14)).toBe(true);

    // Pushing right against the north wall of Awakening Crypt (row 12 col 6 -> row 11 col 6 is void!)
    expect(isCellWalkable(map.grid, 6, 11)).toBe(false);
    const tileCenter = cellToWorld(6, 12);
    const pushed = resolveMapCollision(tileCenter.x, tileCenter.z - 1.95, 0.46, map);
    expect(pushed.z).toBeGreaterThan(tileCenter.z - 1.3);
  });

  it('defines exact QWER/D/F skill specs (Q channeling 0 CD, W pull, E charge, R colossus, D heal, F roll)', () => {
    expect(SKILL_SPECS.Q.channeling).toBe(true);
    expect(SKILL_SPECS.Q.cooldown).toBe(0);
    expect(SKILL_SPECS.W.cooldown).toBeGreaterThan(0);
    expect(SKILL_SPECS.E.cooldown).toBeGreaterThan(0);
    expect(SKILL_SPECS.R.cooldown).toBeGreaterThan(15);
    expect(SKILL_SPECS.D.cooldown).toBeGreaterThan(0);
    expect(SKILL_SPECS.F.cooldown).toBeGreaterThan(0);
  });

  it('preserves human skin/eye cells in KayKit recolors and has all CC0 SFX, UI borders, weapons & characters on disk', () => {
    expect(swatchCellRect(0, 0, 1024, 1024)).toEqual({ x: 0, y: 0, w: 128, h: 256 });
    for (const [paletteId, spec] of Object.entries(KAYKIT_PALETTES)) {
      if (paletteId.startsWith('skel_')) continue;
      for (const sw of spec.swatches) {
        expect(sw.col === 0 && sw.row === 0, `${paletteId} touched skin`).toBe(false);
        expect(sw.col === 2 && sw.row === 0, `${paletteId} touched eyes`).toBe(false);
      }
    }

    // Verify starter & loot weapons exist
    for (const w of [HERO_STARTER_WEAPON, ...WEAPON_LOOT_POOL]) {
      expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, 'weapons', `${w.rightAsset}.gltf`))).toBe(true);
      if (w.leftAsset) {
        expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, 'weapons', `${w.leftAsset}.gltf`))).toBe(true);
      }
    }

    // Verify CC0 & Painted Gothic UI assets & real CC0 audio assets exist
    for (const uiFile of [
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
