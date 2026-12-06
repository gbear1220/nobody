import * as THREE from 'three';

/**
 * Surgical 8x4 swatch-grid palette recolorer for KayKit 1024x1024 character atlases.
 * Every modern KayKit Adventurer & Skeleton texture is an exact 8-column x 4-row
 * vertical-gradient swatch grid (128x256px per cell):
 *   c0r0 = Human skin (NEVER touched unless explicitly specified!)
 *   c1r0 = Human hair/beard
 *   c2r0 = Human eyes / black
 *   c0r1 / c1r1 / c2r1 / c2r2 = Cloth, tunic, cape, hat, accent cells
 *   c3r0 / c4r0 / c7r0 = Armor plate metal
 *   Skeletons: c1r1 = Bone ivory, c2r2 = Cloak/hat/hood cloth
 */
export interface SwatchOverride {
  col: number; // 0..7
  row: number; // 0..3
  topHex: number;
  bottomHex: number;
}

export interface PaletteRecipe {
  id: string;
  swatches: SwatchOverride[];
}

export const KAYKIT_PALETTES: Record<string, PaletteRecipe> = {
  // Rogue variants (c0r1 = tunic, c1r1 = cape/accent)
  rogue_bandit: {
    id: 'rogue_bandit',
    swatches: [
      { col: 0, row: 1, topHex: 0xc94238, bottomHex: 0x5c1414 },
      { col: 1, row: 1, topHex: 0xe66248, bottomHex: 0x731d19 },
    ],
  },
  rogue_assassin: {
    id: 'rogue_assassin',
    swatches: [
      { col: 0, row: 1, topHex: 0x4b3b68, bottomHex: 0x1b132b },
      { col: 1, row: 1, topHex: 0x9c38c7, bottomHex: 0x3b1252 },
    ],
  },

  // Ranger variants (c0r1 = cape/tunic/quiver)
  ranger_scout: {
    id: 'ranger_scout',
    swatches: [
      { col: 0, row: 1, topHex: 0x4ca662, bottomHex: 0x1b4d2a },
    ],
  },
  ranger_royal: {
    id: 'ranger_royal',
    swatches: [
      { col: 0, row: 1, topHex: 0x3b7be8, bottomHex: 0x143375 },
    ],
  },

  // Barbarian variants (c7r0 = bear fur/chest, c2r1 = trim, c6r0 = leather)
  barbarian_miner: {
    id: 'barbarian_miner',
    swatches: [
      { col: 2, row: 1, topHex: 0xd99638, bottomHex: 0x6e4312 },
      { col: 6, row: 0, topHex: 0x7a5c44, bottomHex: 0x3b2a1e },
    ],
  },
  barbarian_crimson: {
    id: 'barbarian_crimson',
    swatches: [
      { col: 7, row: 0, topHex: 0x992626, bottomHex: 0x420d0d },
      { col: 2, row: 1, topHex: 0xf0a83a, bottomHex: 0x80470f },
    ],
  },

  // Mage variants (c0r1 = robe, c1r1 = hat, c2r1 = cape)
  mage_pyro: {
    id: 'mage_pyro',
    swatches: [
      { col: 0, row: 1, topHex: 0xd94b24, bottomHex: 0x61170a },
      { col: 1, row: 1, topHex: 0xe86c2c, bottomHex: 0x70230e },
      { col: 2, row: 1, topHex: 0xffb838, bottomHex: 0x8c4d0d },
    ],
  },
  mage_solar: {
    id: 'mage_solar',
    swatches: [
      { col: 0, row: 1, topHex: 0xf0c248, bottomHex: 0x8c5612 },
      { col: 1, row: 1, topHex: 0xfff0c2, bottomHex: 0xb59b62 },
      { col: 2, row: 1, topHex: 0xe64833, bottomHex: 0x6b1414 },
    ],
  },

  // Knight variants (c0r1 = cape/tabard, c1r1 = trim, c3r0/c7r0 = plate armor)
  knight_guard: {
    id: 'knight_guard',
    swatches: [
      { col: 0, row: 1, topHex: 0x3a74d9, bottomHex: 0x16336e },
    ],
  },
  knight_paladin: {
    id: 'knight_paladin',
    swatches: [
      { col: 0, row: 1, topHex: 0xe83b3b, bottomHex: 0x6e1218 },
      { col: 3, row: 0, topHex: 0xffdf75, bottomHex: 0x9e711d },
      { col: 7, row: 0, topHex: 0xffe68a, bottomHex: 0xa67720 },
    ],
  },
  knight_darkgold: {
    id: 'knight_darkgold',
    swatches: [
      { col: 0, row: 1, topHex: 0xb81d38, bottomHex: 0x450814 },
      { col: 3, row: 0, topHex: 0x474254, bottomHex: 0x191722 },
      { col: 7, row: 0, topHex: 0xffd252, bottomHex: 0x916014 },
      { col: 2, row: 1, topHex: 0x3b3648, bottomHex: 0x171420 },
    ],
  },

  // Skeleton hero palettes (c1r1 = bone ivory, c2r2 = cloak/hat/hood cloth)
  skel_warrior: {
    id: 'skel_warrior',
    swatches: [
      { col: 2, row: 2, topHex: 0xc23446, bottomHex: 0x54111b },
    ],
  },
  skel_mage: {
    id: 'skel_mage',
    swatches: [
      { col: 2, row: 2, topHex: 0x823ae0, bottomHex: 0x311166 },
    ],
  },
  skel_archer: {
    id: 'skel_archer',
    swatches: [
      { col: 2, row: 2, topHex: 0x34a85a, bottomHex: 0x124524 },
    ],
  },
  skel_minion: {
    id: 'skel_minion',
    swatches: [
      { col: 1, row: 1, topHex: 0xd4f0ff, bottomHex: 0x688ba6 },
      { col: 2, row: 2, topHex: 0x3d6b99, bottomHex: 0x162b45 },
    ],
  },
};

/** Pure pixel-rect helper (unit-testable without DOM). */
export function swatchCellRect(col: number, row: number, atlasW = 1024, atlasH = 1024) {
  const cellW = Math.floor(atlasW / 8);
  const cellH = Math.floor(atlasH / 4);
  return {
    x: col * cellW,
    y: row * cellH,
    w: cellW,
    h: cellH,
  };
}

function hexToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

/**
 * Generates a recolored CanvasTexture from a KayKit 8x4 swatch texture by repainting
 * ONLY the targeted (col, row) cells — preserving human skin, hair, eyes, and wood untouched!
 */
export function buildRecoloredKayKitTexture(
  sourceTexture: THREE.Texture,
  recipe: PaletteRecipe,
): THREE.CanvasTexture | null {
  const img = sourceTexture.image as HTMLImageElement | HTMLCanvasElement | ImageBitmap | undefined;
  if (!img || typeof document === 'undefined') return null;

  const w = (img as HTMLImageElement).naturalWidth || img.width || 1024;
  const h = (img as HTMLImageElement).naturalHeight || img.height || 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(img as CanvasImageSource, 0, 0, w, h);

  for (const s of recipe.swatches) {
    const { x, y, w: cw, h: ch } = swatchCellRect(s.col, s.row, w, h);
    const grad = ctx.createLinearGradient(x, y, x, y + ch);
    grad.addColorStop(0, hexToCss(s.topHex));
    grad.addColorStop(1, hexToCss(s.bottomHex));
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, cw, ch);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = sourceTexture.flipY;
  tex.wrapS = sourceTexture.wrapS;
  tex.wrapT = sourceTexture.wrapT;
  tex.needsUpdate = true;
  return tex;
}
