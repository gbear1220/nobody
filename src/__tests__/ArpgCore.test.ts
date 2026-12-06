import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { KAYKIT_PALETTES, swatchCellRect } from '@/arpg/PaletteRecolor';
import {
  ENEMY_ARCHETYPES,
  HERO_CLASSES,
  SKILL_UPGRADES,
  WEAPON_LOOT_POOL,
  ZONES,
  type HeroClassId,
  type ZoneId,
} from '@/arpg/types';
import {
  generateZoneLayout,
  GRID_COLS,
  GRID_ROWS,
  resolveWorldCollision,
  WORLD_HALF,
} from '@/arpg/ZoneLayout';

const ARPG_ASSETS_ROOT = path.resolve(process.cwd(), 'public/assets/arpg');

describe('NOBODY Reverse-ARPG Core Systems', () => {
  it('generates 3 distinct 3x3 Diablo-style modular zones with valid spawn, boss, props, destructibles, shrines, and lights', () => {
    const zoneIds: ZoneId[] = ['crypt', 'outpost', 'citadel'];

    for (const zoneId of zoneIds) {
      const layout = generateZoneLayout(zoneId, 4242);
      expect(layout.zoneId).toBe(zoneId);
      expect(layout.chunks).toHaveLength(GRID_COLS * GRID_ROWS);

      const spawnChunk = layout.chunks.find((c) => c.isSpawn);
      const bossChunk = layout.chunks.find((c) => c.isBoss);
      expect(spawnChunk).toBeDefined();
      expect(bossChunk).toBeDefined();

      // Spawn & Boss coordinates should not be embedded inside static colliders
      const resolvedSpawn = resolveWorldCollision(layout.spawnPoint.x, layout.spawnPoint.z, 0.45, layout);
      expect(Math.hypot(resolvedSpawn.x - layout.spawnPoint.x, resolvedSpawn.z - layout.spawnPoint.z)).toBeLessThan(0.2);

      const resolvedBoss = resolveWorldCollision(layout.bossPoint.x, layout.bossPoint.z, 0.7, layout);
      expect(Math.hypot(resolvedBoss.x - layout.bossPoint.x, resolvedBoss.z - layout.bossPoint.z)).toBeLessThan(0.25);

      expect(layout.props.length).toBeGreaterThanOrEqual(40);
      expect(layout.destructibles.length).toBeGreaterThanOrEqual(12);
      expect(layout.shrines.length).toBeGreaterThanOrEqual(1);
      expect(layout.torches.length).toBeGreaterThanOrEqual(4);
      expect(layout.encounterAnchors.length).toBeGreaterThanOrEqual(5);

      // Every prop/destructible asset path must exist on disk!
      for (const p of layout.props) {
        const full = path.join(ARPG_ASSETS_ROOT, p.asset.replace(/^\//, ''));
        expect(fs.existsSync(full), `Missing world prop asset in ${zoneId}: ${p.asset}`).toBe(true);
      }
      for (const d of layout.destructibles) {
        const full = path.join(ARPG_ASSETS_ROOT, d.asset.replace(/^\//, ''));
        expect(fs.existsSync(full), `Missing destructible asset in ${zoneId}: ${d.asset}`).toBe(true);
      }
    }
  });

  it('clamps entities inside world perimeter and pushes them smoothly out of building/pillar colliders', () => {
    const layout = generateZoneLayout('outpost', 1337);
    const clamped = resolveWorldCollision(999, -999, 0.5, layout);
    expect(clamped.x).toBeLessThanOrEqual(WORLD_HALF - 0.5);
    expect(clamped.z).toBeGreaterThanOrEqual(-(WORLD_HALF - 0.5));

    // Pick any BoxCollider and verify pushing out of its interior resolves outside it
    const box = layout.colliders[0];
    expect(box).toBeDefined();
    const cx = (box.minX + box.maxX) * 0.5;
    const cz = (box.minZ + box.maxZ) * 0.5;
    const pushed = resolveWorldCollision(cx + 0.05, cz + 0.02, 0.5, layout);
    const outsideX = pushed.x <= box.minX - 0.49 || pushed.x >= box.maxX + 0.49;
    const outsideZ = pushed.z <= box.minZ - 0.49 || pushed.z >= box.maxZ + 0.49;
    expect(outsideX || outsideZ).toBe(true);
  });

  it('surgically recolors KayKit 8x4 swatch grid without corrupting human skin or eyes', () => {
    // Verify exact 128x256 cell geometry on 1024x1024 KayKit atlas
    expect(swatchCellRect(0, 0, 1024, 1024)).toEqual({ x: 0, y: 0, w: 128, h: 256 });
    expect(swatchCellRect(7, 3, 1024, 1024)).toEqual({ x: 896, y: 768, w: 128, h: 256 });

    // Every non-skeleton palette must NOT overwrite human skin (col 0, row 0) or eyes (col 2, row 0)
    for (const [paletteId, spec] of Object.entries(KAYKIT_PALETTES)) {
      if (paletteId.startsWith('skel_')) continue;
      for (const op of spec.swatches) {
        const touchesSkin = op.col === 0 && op.row === 0;
        const touchesEyes = op.col === 2 && op.row === 0;
        expect(touchesSkin, `Palette ${paletteId} must not recolor human skin cell (0,0)`).toBe(false);
        expect(touchesEyes, `Palette ${paletteId} must not recolor human eye cell (2,0)`).toBe(false);
      }
    }
  });

  it('has complete 3-class hero weapons, D2 loot tiers, enemy archetypes, and all GLTF/GLB files present on disk', () => {
    const classes: HeroClassId[] = ['warrior', 'mage', 'archer'];
    for (const cls of classes) {
      const def = HERO_CLASSES[cls];
      const pool = WEAPON_LOOT_POOL.filter((w) => w.heroClass === cls);
      expect(pool.some((w) => w.rarity === 'magic')).toBe(true);
      expect(pool.some((w) => w.rarity === 'rare')).toBe(true);
      expect(pool.some((w) => w.rarity === 'unique')).toBe(true);

      const charPath = path.join(ARPG_ASSETS_ROOT, 'characters', `${def.model}.glb`);
      expect(fs.existsSync(charPath), `Missing hero GLB: ${charPath}`).toBe(true);
      for (const w of [def.starterWeapon, ...pool]) {
        const rightPath = path.join(ARPG_ASSETS_ROOT, 'weapons', `${w.rightAsset}.gltf`);
        expect(fs.existsSync(rightPath), `Missing weapon GLTF: ${w.rightAsset}`).toBe(true);
        if (w.leftAsset) {
          const leftPath = path.join(ARPG_ASSETS_ROOT, 'weapons', `${w.leftAsset}.gltf`);
          expect(fs.existsSync(leftPath), `Missing offhand GLTF: ${w.leftAsset}`).toBe(true);
        }
      }
    }

    // Check enemy models & weapons & palettes
    for (const e of Object.values(ENEMY_ARCHETYPES)) {
      const charPath = path.join(ARPG_ASSETS_ROOT, 'characters', `${e.model}.glb`);
      expect(fs.existsSync(charPath), `Missing enemy GLB: ${charPath}`).toBe(true);
      expect(KAYKIT_PALETTES[e.paletteId], `Missing palette ${e.paletteId}`).toBeDefined();
      const rightPath = path.join(ARPG_ASSETS_ROOT, 'weapons', `${e.rightWeapon}.gltf`);
      expect(fs.existsSync(rightPath), `Missing enemy weapon GLTF: ${e.rightWeapon}`).toBe(true);
      if (e.leftWeapon) {
        const leftPath = path.join(ARPG_ASSETS_ROOT, 'weapons', `${e.leftWeapon}.gltf`);
        expect(fs.existsSync(leftPath), `Missing enemy offhand GLTF: ${e.leftWeapon}`).toBe(true);
      }
    }

    // Check zone definitions & zero "Lv." wording in upgrades
    for (const z of Object.values(ZONES)) {
      expect(ENEMY_ARCHETYPES[z.bossId]?.isBoss).toBe(true);
      for (const id of z.enemyPool) {
        expect(ENEMY_ARCHETYPES[id]).toBeDefined();
      }
    }
    for (const sk of SKILL_UPGRADES) {
      expect(sk.name).not.toMatch(/Lv\.?/i);
      expect(sk.desc).not.toMatch(/Lv\.?/i);
    }

    // Check VFX atlas exists
    expect(fs.existsSync(path.join(ARPG_ASSETS_ROOT, 'vfx-atlas.png'))).toBe(true);
  });
});
