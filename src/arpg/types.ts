export type ItemRarity = 'common' | 'magic' | 'rare' | 'unique';

export type CharacterModelId =
  | 'Skeleton_Warrior'
  | 'Knight'
  | 'Ranger'
  | 'Mage'
  | 'Rogue'
  | 'Rogue_Hooded'
  | 'Barbarian';

export type WeaponAssetId =
  | 'adv/sword_1handed'
  | 'adv/sword_2handed'
  | 'adv/axe_1handed'
  | 'adv/axe_2handed'
  | 'adv/dagger'
  | 'adv/bow_withString'
  | 'adv/crossbow_2handed'
  | 'adv/staff'
  | 'adv/wand'
  | 'adv/spellbook_open'
  | 'adv/shield_badge'
  | 'adv/shield_round'
  | 'adv/shield_spikes'
  | 'skel/Skeleton_Blade'
  | 'skel/Skeleton_Axe'
  | 'skel/Skeleton_Crossbow'
  | 'skel/Skeleton_Staff'
  | 'skel/Skeleton_Shield_Large_A'
  | 'skel/Skeleton_Shield_Small_A'
  | 'bits/sword_B'
  | 'bits/sword_E'
  | 'bits/axe_C'
  | 'bits/hammer_B'
  | 'bits/halberd'
  | 'bits/spear_A'
  | 'bits/staff_B'
  | 'bits/bow_B_withString'
  | 'bits/shield_C';

export type SkillSlotKey = 'Q' | 'W' | 'E' | 'R' | 'D' | 'F';

export interface WeaponItem {
  id: string;
  name: string;
  rarity: ItemRarity;
  rightAsset: WeaponAssetId;
  leftAsset?: WeaponAssetId;
  damage: number;
  attackInterval: number; // Deliberate early Diablo 2 cadence (~0.78s starter)
  critChance: number;
  range: number;
  element?: 'physical' | 'fire' | 'frost' | 'lightning';
  flavor: string;
}

export interface SkillSpec {
  key: SkillSlotKey;
  name: string;
  subtitle: string;
  cooldown: number; // 0 for channeling Q
  channeling?: boolean;
  maxRank: number;
  accentHex: string;
}

export type PartyRole = 'tank' | 'melee' | 'ranged' | 'mage' | 'healer' | 'boss';

export interface EnemyArchetype {
  id: string;
  name: string;
  roleLabel: string;
  role: PartyRole;
  model: CharacterModelId;
  paletteId: string;
  rightWeapon: WeaponAssetId;
  leftWeapon?: WeaponAssetId;
  hideParts?: string[];
  scale: number;
  radius: number;
  maxHp: number;
  damage: number;
  speed: number;
  attackRange: number;
  attackCooldown: number;
  goldValue: number;
  xpValue: number;
  isBoss?: boolean;
  frontalBlock?: number; // 0..0.45 damage reduction when hit from front
}

export const RARITY_COLORS: Record<ItemRarity, { hex: string; num: number; label: string }> = {
  common: { hex: '#d8d2c6', num: 0xd8d2c6, label: '일반' },
  magic: { hex: '#5f94ff', num: 0x5f94ff, label: '마법' },
  rare: { hex: '#f2c744', num: 0xf2c744, label: '희귀' },
  unique: { hex: '#e8833a', num: 0xe8833a, label: '고유' },
};

export const HERO_STARTER_WEAPON: WeaponItem = {
  id: 'w_starter_blade',
  name: '녹슨 묘지기의 검',
  rarity: 'common',
  rightAsset: 'skel/Skeleton_Blade',
  leftAsset: 'skel/Skeleton_Shield_Small_A',
  damage: 24,
  attackInterval: 0.78,
  critChance: 0.12,
  range: 2.35,
  element: 'physical',
  flavor: '오랜 세월 묻혀 있던 무명 해골의 검과 방패',
};

export const WEAPON_LOOT_POOL: WeaponItem[] = [
  {
    id: 'w_iron_cleaver',
    name: '피묻은 도살자 도끼',
    rarity: 'magic',
    rightAsset: 'skel/Skeleton_Axe',
    leftAsset: 'skel/Skeleton_Shield_Large_A',
    damage: 32,
    attackInterval: 0.76,
    critChance: 0.16,
    range: 2.5,
    element: 'physical',
    flavor: '모험가의 갑옷을 쪼개는 묵직한 해골 전투도끼',
  },
  {
    id: 'w_knight_steel',
    name: '강철 십자군 장검',
    rarity: 'magic',
    rightAsset: 'adv/sword_1handed',
    leftAsset: 'adv/shield_badge',
    damage: 35,
    attackInterval: 0.72,
    critChance: 0.18,
    range: 2.55,
    element: 'physical',
    flavor: '쓰러뜨린 기사에게서 빼앗은 날카로운 제식 검',
  },
  {
    id: 'w_frost_greatsword',
    name: '서리 서약 대검',
    rarity: 'rare',
    rightAsset: 'bits/sword_E',
    leftAsset: 'bits/shield_C',
    damage: 44,
    attackInterval: 0.74,
    critChance: 0.22,
    range: 2.75,
    element: 'frost',
    flavor: '타격 시 차가운 한기로 모험가의 발을 묶음',
  },
  {
    id: 'w_storm_hammer',
    name: '천둥 파쇄 전투망치',
    rarity: 'rare',
    rightAsset: 'bits/hammer_B',
    leftAsset: 'adv/shield_spikes',
    damage: 49,
    attackInterval: 0.78,
    critChance: 0.24,
    range: 2.7,
    element: 'lightning',
    flavor: '충격마다 번개 불꽃이 튀는 중량 파쇄망치',
  },
  {
    id: 'w_cinder_halberd',
    name: '잿빛 군주의 미늘창',
    rarity: 'unique',
    rightAsset: 'bits/halberd',
    damage: 62,
    attackInterval: 0.74,
    critChance: 0.28,
    range: 3.15,
    element: 'fire',
    flavor: '고유: 넓은 사거리와 화염 폭풍 참격을 일으킴',
  },
];

export const HERO_BASE_STATS = {
  name: '무명 해골 전사',
  title: '잊혀진 지하묘역의 고유 개체',
  maxHp: 230,
  moveSpeed: 4.45, // Deliberate early Diablo 2 movement speed!
  radius: 0.46,
};

export const SKILL_SPECS: Record<SkillSlotKey, SkillSpec> = {
  Q: {
    key: 'Q',
    name: '뼈 휠윈드',
    subtitle: '채널링(우클릭 가능) · 지속 회전 참격',
    cooldown: 0,
    channeling: true,
    maxRank: 5,
    accentHex: '#d96b38',
  },
  W: {
    key: 'W',
    name: '망자의 손아귀',
    subtitle: '주변 모험가 끌어당기기 · 둔화',
    cooldown: 7.5,
    maxRank: 5,
    accentHex: '#9c6bff',
  },
  E: {
    key: 'E',
    name: '해골 돌진 강타',
    subtitle: '전방 돌진 충돌 · 기절 충격파',
    cooldown: 6.5,
    maxRank: 5,
    accentHex: '#e6a83a',
  },
  R: {
    key: 'R',
    name: '거신화',
    subtitle: '거대화 · 변색 · 번개 방출 · 전 능력치 폭증',
    cooldown: 26,
    maxRank: 3,
    accentHex: '#63d8ff',
  },
  D: {
    key: 'D',
    name: '영혼 회복',
    subtitle: '즉시 체력 회복',
    cooldown: 13,
    maxRank: 1,
    accentHex: '#52c97a',
  },
  F: {
    key: 'F',
    name: '구르기',
    subtitle: '360° 회피 구르기 · 무적 판정',
    cooldown: 2.3,
    maxRank: 1,
    accentHex: '#b8c4d4',
  },
};

export const ENEMY_ARCHETYPES: Record<string, EnemyArchetype> = {
  footman: {
    id: 'footman',
    name: '원정대 검병',
    roleLabel: '전사',
    role: 'melee',
    model: 'Rogue',
    paletteId: 'rogue_bandit',
    rightWeapon: 'adv/sword_1handed',
    leftWeapon: 'adv/shield_round',
    hideParts: ['Rogue_Cape'],
    scale: 0.96,
    radius: 0.46,
    maxHp: 92,
    damage: 13,
    speed: 3.1,
    attackRange: 1.95,
    attackCooldown: 1.45,
    goldValue: 12,
    xpValue: 26,
  },
  shield_knight: {
    id: 'shield_knight',
    name: '철갑 방패기사',
    roleLabel: '탱커',
    role: 'tank',
    model: 'Knight',
    paletteId: 'knight_iron',
    rightWeapon: 'adv/sword_1handed',
    leftWeapon: 'adv/shield_badge',
    scale: 1.08,
    radius: 0.56,
    maxHp: 175,
    damage: 18,
    speed: 2.55,
    attackRange: 2.25,
    attackCooldown: 2.1,
    goldValue: 22,
    xpValue: 45,
    frontalBlock: 0.32,
  },
  crossbow_ranger: {
    id: 'crossbow_ranger',
    name: '정찰대 석궁수',
    roleLabel: '궁수',
    role: 'ranged',
    model: 'Ranger',
    paletteId: 'ranger_royal',
    rightWeapon: 'adv/crossbow_2handed',
    scale: 0.96,
    radius: 0.44,
    maxHp: 74,
    damage: 16,
    speed: 2.85,
    attackRange: 9.2,
    attackCooldown: 2.45,
    goldValue: 16,
    xpValue: 32,
  },
  pyro_mage: {
    id: 'pyro_mage',
    name: '화염 마도사',
    roleLabel: '마법사',
    role: 'mage',
    model: 'Mage',
    paletteId: 'mage_pyro',
    rightWeapon: 'adv/staff',
    leftWeapon: 'adv/spellbook_open',
    scale: 0.98,
    radius: 0.45,
    maxHp: 78,
    damage: 24,
    speed: 2.5,
    attackRange: 8.8,
    attackCooldown: 3.1,
    goldValue: 20,
    xpValue: 40,
  },
  cleric_healer: {
    id: 'cleric_healer',
    name: '성당 치유사',
    roleLabel: '힐러',
    role: 'healer',
    model: 'Mage',
    paletteId: 'mage_solar',
    rightWeapon: 'bits/staff_B',
    leftWeapon: 'adv/spellbook_open',
    scale: 0.98,
    radius: 0.45,
    maxHp: 88,
    damage: 14,
    speed: 2.6,
    attackRange: 8.4,
    attackCooldown: 3.4,
    goldValue: 24,
    xpValue: 48,
  },
  berserker: {
    id: 'berserker',
    name: '광전사 약탈자',
    roleLabel: '돌격병',
    role: 'melee',
    model: 'Barbarian',
    paletteId: 'barbarian_crimson',
    rightWeapon: 'adv/axe_2handed',
    scale: 1.14,
    radius: 0.58,
    maxHp: 165,
    damage: 25,
    speed: 3.15,
    attackRange: 2.45,
    attackCooldown: 2.25,
    goldValue: 26,
    xpValue: 52,
  },
  boss_paladin: {
    id: 'boss_paladin',
    name: '성기사단장 알라릭',
    roleLabel: '원정대장',
    role: 'boss',
    model: 'Knight',
    paletteId: 'knight_gold',
    rightWeapon: 'bits/halberd',
    leftWeapon: 'bits/shield_C',
    scale: 1.48,
    radius: 0.82,
    maxHp: 680,
    damage: 32,
    speed: 2.75,
    attackRange: 3.2,
    attackCooldown: 2.35,
    goldValue: 140,
    xpValue: 180,
    isBoss: true,
    frontalBlock: 0.22,
  },
};
