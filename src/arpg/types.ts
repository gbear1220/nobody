export type HeroClassId = 'warrior' | 'mage' | 'archer';
export type ItemRarity = 'common' | 'magic' | 'rare' | 'unique';
export type ZoneId = 'crypt' | 'outpost' | 'citadel';
export type EliteAffix = 'flame' | 'aura' | 'swift' | 'shielded';

export type CharacterModelId =
  | 'Skeleton_Warrior'
  | 'Skeleton_Mage'
  | 'Skeleton_Rogue'
  | 'Skeleton_Minion'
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

export interface WeaponItem {
  id: string;
  name: string;
  rarity: ItemRarity;
  heroClass: HeroClassId;
  rightAsset: WeaponAssetId;
  leftAsset?: WeaponAssetId;
  damage: number;
  attackRate: number; // attacks per second multiplier (1.0 = base)
  critChance: number; // 0..0.6
  rangeBonus: number; // additive meters
  element?: 'fire' | 'frost' | 'lightning' | 'poison' | 'arcane';
  uniqueEffect?: string;
  uniqueDesc?: string;
}

export interface HeroClassDef {
  id: HeroClassId;
  name: string;
  subtitle: string;
  model: CharacterModelId;
  eyeColor: number;
  clothColor: number;
  accentHex: string;
  maxHp: number;
  moveSpeed: number;
  attackRange: number;
  attackCooldown: number;
  dashCooldown: number;
  ultCooldown: number;
  dashName: string;
  ultName: string;
  starterWeapon: WeaponItem;
}

export interface EnemyArchetype {
  id: string;
  name: string;
  model: CharacterModelId;
  paletteId: string;
  rightWeapon: WeaponAssetId;
  leftWeapon?: WeaponAssetId;
  hideParts?: string[];
  role: 'melee' | 'ranged' | 'caster' | 'bruiser' | 'boss';
  scale: number;
  maxHp: number;
  speed: number;
  damage: number;
  attackRange: number;
  attackCooldown: number;
  radius: number;
  goldValue: number;
  soulValue: number;
  isBoss?: boolean;
  bossTitle?: string;
}

export interface SkillUpgradeDef {
  id: string;
  name: string;
  desc: string;
  tag: string;
  accent: string;
  heroClass?: HeroClassId; // undefined = universal
  maxRank: number;
}

export const RARITY_COLORS: Record<ItemRarity, { hex: string; num: number; label: string }> = {
  common: { hex: '#e8edf5', num: 0xe8edf5, label: '일반' },
  magic: { hex: '#5da9ff', num: 0x5da9ff, label: '마법' },
  rare: { hex: '#ffe14d', num: 0xffe14d, label: '희귀' },
  unique: { hex: '#ff9638', num: 0xff9638, label: '유니크' },
};

export const HERO_CLASSES: Record<HeroClassId, HeroClassDef> = {
  warrior: {
    id: 'warrior',
    name: '해골 검사',
    subtitle: '근접 회전 참격 · 방패 돌진',
    model: 'Skeleton_Warrior',
    eyeColor: 0x55ffe0,
    clothColor: 0x9b2634,
    accentHex: '#ff6b4a',
    maxHp: 145,
    moveSpeed: 5.5,
    attackRange: 3.1,
    attackCooldown: 0.56,
    dashCooldown: 2.2,
    ultCooldown: 11.0,
    dashName: '방패 돌진',
    ultName: '해골 휠윈드',
    starterWeapon: {
      id: 'starter_blade',
      name: '녹슨 묘지기의 검',
      rarity: 'common',
      heroClass: 'warrior',
      rightAsset: 'skel/Skeleton_Blade',
      leftAsset: 'skel/Skeleton_Shield_Small_A',
      damage: 24,
      attackRate: 1.0,
      critChance: 0.12,
      rangeBonus: 0,
    },
  },
  mage: {
    id: 'mage',
    name: '해골 마법사',
    subtitle: '유도 영혼탄 · 번개·서리·폭발',
    model: 'Skeleton_Mage',
    eyeColor: 0xc070ff,
    clothColor: 0x6226a8,
    accentHex: '#b47aff',
    maxHp: 110,
    moveSpeed: 5.35,
    attackRange: 8.6,
    attackCooldown: 0.52,
    dashCooldown: 2.5,
    ultCooldown: 12.0,
    dashName: '유령 점멸',
    ultName: '영혼 유성우',
    starterWeapon: {
      id: 'starter_staff',
      name: '부서진 리치 지팡이',
      rarity: 'common',
      heroClass: 'mage',
      rightAsset: 'skel/Skeleton_Staff',
      leftAsset: 'adv/spellbook_open',
      damage: 21,
      attackRate: 1.0,
      critChance: 0.14,
      rangeBonus: 0,
      element: 'arcane',
    },
  },
  archer: {
    id: 'archer',
    name: '해골 궁수',
    subtitle: '관통 멀티샷 · 뒤구르기 사격',
    model: 'Skeleton_Rogue',
    eyeColor: 0x98ff42,
    clothColor: 0x2a7a42,
    accentHex: '#6be85a',
    maxHp: 120,
    moveSpeed: 5.85,
    attackRange: 9.2,
    attackCooldown: 0.44,
    dashCooldown: 2.0,
    ultCooldown: 10.5,
    dashName: '구르기 사격',
    ultName: '화살 폭풍',
    starterWeapon: {
      id: 'starter_bow',
      name: '낡은 뼈 장궁',
      rarity: 'common',
      heroClass: 'archer',
      rightAsset: 'adv/bow_withString',
      damage: 19,
      attackRate: 1.0,
      critChance: 0.18,
      rangeBonus: 0,
    },
  },
};

export const WEAPON_LOOT_POOL: WeaponItem[] = [
  // Warrior weapons
  {
    id: 'w_iron_broad',
    name: '근위대의 강철검',
    rarity: 'magic',
    heroClass: 'warrior',
    rightAsset: 'adv/sword_1handed',
    leftAsset: 'adv/shield_round',
    damage: 31,
    attackRate: 1.08,
    critChance: 0.15,
    rangeBonus: 0.25,
  },
  {
    id: 'w_cleaver',
    name: '약탈자의 쌍날 도끼',
    rarity: 'magic',
    heroClass: 'warrior',
    rightAsset: 'skel/Skeleton_Axe',
    leftAsset: 'skel/Skeleton_Shield_Large_A',
    damage: 36,
    attackRate: 0.96,
    critChance: 0.18,
    rangeBonus: 0.35,
  },
  {
    id: 'w_greatsword',
    name: '서리 서약 대검',
    rarity: 'rare',
    heroClass: 'warrior',
    rightAsset: 'adv/sword_2handed',
    damage: 46,
    attackRate: 1.04,
    critChance: 0.22,
    rangeBonus: 0.65,
    element: 'frost',
    uniqueDesc: '넓은 참격 + 적 감속',
  },
  {
    id: 'w_halberd',
    name: '왕국 처형인의 미늘창',
    rarity: 'rare',
    heroClass: 'warrior',
    rightAsset: 'bits/halberd',
    damage: 48,
    attackRate: 1.02,
    critChance: 0.24,
    rangeBonus: 0.85,
    element: 'lightning',
    uniqueDesc: '긴 사거리 + 연쇄 번개',
  },
  {
    id: 'w_cinderreaver',
    name: '잿빛 약탈자 · 신더리버',
    rarity: 'unique',
    heroClass: 'warrior',
    rightAsset: 'bits/sword_E',
    leftAsset: 'adv/shield_spikes',
    damage: 62,
    attackRate: 1.18,
    critChance: 0.28,
    rangeBonus: 0.75,
    element: 'fire',
    uniqueEffect: 'fire_nova',
    uniqueDesc: '3타마다 화염 충격파 폭발',
  },
  {
    id: 'w_doomhammer',
    name: '파쇄왕의 전쟁망치',
    rarity: 'unique',
    heroClass: 'warrior',
    rightAsset: 'bits/hammer_B',
    leftAsset: 'bits/shield_C',
    damage: 70,
    attackRate: 1.06,
    critChance: 0.32,
    rangeBonus: 0.6,
    element: 'lightning',
    uniqueEffect: 'shock_slam',
    uniqueDesc: '강타 시 3갈래 번개 파동',
  },

  // Mage weapons
  {
    id: 'm_wand',
    name: '학도의 수정 마법봉',
    rarity: 'magic',
    heroClass: 'mage',
    rightAsset: 'adv/wand',
    leftAsset: 'adv/spellbook_open',
    damage: 27,
    attackRate: 1.15,
    critChance: 0.16,
    rangeBonus: 0.6,
    element: 'frost',
  },
  {
    id: 'm_staff',
    name: '성채 대마법사의 지팡이',
    rarity: 'rare',
    heroClass: 'mage',
    rightAsset: 'adv/staff',
    leftAsset: 'adv/spellbook_open',
    damage: 39,
    attackRate: 1.12,
    critChance: 0.22,
    rangeBonus: 1.1,
    element: 'lightning',
    uniqueDesc: '탄환이 연쇄 번개 방출',
  },
  {
    id: 'm_lich_grasp',
    name: '리치의 손아귀 · 영혼봉',
    rarity: 'unique',
    heroClass: 'mage',
    rightAsset: 'bits/staff_B',
    leftAsset: 'adv/spellbook_open',
    damage: 54,
    attackRate: 1.24,
    critChance: 0.28,
    rangeBonus: 1.4,
    element: 'fire',
    uniqueEffect: 'triple_orb',
    uniqueDesc: '화염 영혼탄 3발 동시 발사',
  },

  // Archer weapons
  {
    id: 'a_crossbow',
    name: '길드 명사수의 석궁',
    rarity: 'magic',
    heroClass: 'archer',
    rightAsset: 'skel/Skeleton_Crossbow',
    damage: 27,
    attackRate: 1.08,
    critChance: 0.22,
    rangeBonus: 0.7,
    element: 'poison',
  },
  {
    id: 'a_heavy_xbow',
    name: '왕국 수비대의 중석궁',
    rarity: 'rare',
    heroClass: 'archer',
    rightAsset: 'adv/crossbow_2handed',
    damage: 38,
    attackRate: 1.12,
    critChance: 0.26,
    rangeBonus: 1.2,
    element: 'frost',
    uniqueDesc: '빙결 관통 화살',
  },
  {
    id: 'a_stormpiercer',
    name: '폭풍 관통자 · 스톰피어서',
    rarity: 'unique',
    heroClass: 'archer',
    rightAsset: 'bits/bow_B_withString',
    damage: 50,
    attackRate: 1.26,
    critChance: 0.34,
    rangeBonus: 1.5,
    element: 'lightning',
    uniqueEffect: 'storm_arrows',
    uniqueDesc: '치명타 시 연쇄 번개 + 3발 부채꼴',
  },
];

export const SKILL_UPGRADES: SkillUpgradeDef[] = [
  {
    id: 'swift_strike',
    name: '광란의 가속',
    desc: '자동공격 속도 +22%, 이동속도 +6%',
    tag: '공속',
    accent: '#ffd84d',
    maxRank: 5,
  },
  {
    id: 'brutal_crit',
    name: '처형자의 일격',
    desc: '치명타 확률 +10%, 치명타 피해 +35%',
    tag: '치명',
    accent: '#ff5d6e',
    maxRank: 5,
  },
  {
    id: 'chain_volt',
    name: '연쇄 번개 각인',
    desc: '공격 시 주변 적에게 튕기는 번개 +2회',
    tag: '번개',
    accent: '#5ce1ff',
    maxRank: 4,
  },
  {
    id: 'frost_nova',
    name: '서리 폭발',
    desc: '적 처치 시 주변을 얼리는 서리 충격파',
    tag: '빙결',
    accent: '#7cd4ff',
    maxRank: 4,
  },
  {
    id: 'corpse_blast',
    name: '시체 폭발',
    desc: '쓰러진 인간이 붉은 영혼 폭발을 일으킴',
    tag: '폭발',
    accent: '#ff7a2e',
    maxRank: 4,
  },
  {
    id: 'bone_leech',
    name: '영혼 흡수',
    desc: '최대 체력 +30, 적 처치 시 체력 회복',
    tag: '생존',
    accent: '#78f062',
    maxRank: 4,
  },
  {
    id: 'warrior_cleave',
    name: '거대 검기',
    desc: '참격 범위 +28%, 3타마다 원형 회전 베기',
    tag: '검사',
    accent: '#ff6b4a',
    heroClass: 'warrior',
    maxRank: 4,
  },
  {
    id: 'mage_split',
    name: '다중 영혼탄',
    desc: '자동 시전 탄환 +1발, 폭발 반경 증가',
    tag: '마법사',
    accent: '#c070ff',
    heroClass: 'mage',
    maxRank: 4,
  },
  {
    id: 'archer_volley',
    name: '부채꼴 멀티샷',
    desc: '동시 발사 화살 +1발, 관통 +1회',
    tag: '궁수',
    accent: '#82f556',
    heroClass: 'archer',
    maxRank: 4,
  },
];

export const ENEMY_ARCHETYPES: Record<string, EnemyArchetype> = {
  // Zone 1: Crypt & Burial Grounds — Tomb Robbers & Militia
  tomb_robber: {
    id: 'tomb_robber',
    name: '도굴꾼',
    model: 'Rogue',
    paletteId: 'rogue_bandit',
    rightWeapon: 'adv/dagger',
    hideParts: ['Rogue_Cape'],
    role: 'melee',
    scale: 0.92,
    maxHp: 44,
    speed: 3.4,
    damage: 9,
    attackRange: 1.55,
    attackCooldown: 1.05,
    radius: 0.52,
    goldValue: 6,
    soulValue: 10,
  },
  lantern_scout: {
    id: 'lantern_scout',
    name: '인간 정찰병',
    model: 'Ranger',
    paletteId: 'ranger_scout',
    rightWeapon: 'adv/bow_withString',
    hideParts: ['Ranger_Cape'],
    role: 'ranged',
    scale: 0.96,
    maxHp: 40,
    speed: 2.8,
    damage: 11,
    attackRange: 7.4,
    attackCooldown: 1.85,
    radius: 0.52,
    goldValue: 8,
    soulValue: 12,
  },
  miner_brute: {
    id: 'miner_brute',
    name: '횃불 광부',
    model: 'Barbarian',
    paletteId: 'barbarian_miner',
    rightWeapon: 'adv/axe_1handed',
    hideParts: ['Barbarian_BearHat'],
    role: 'bruiser',
    scale: 1.05,
    maxHp: 78,
    speed: 2.6,
    damage: 14,
    attackRange: 1.85,
    attackCooldown: 1.35,
    radius: 0.62,
    goldValue: 11,
    soulValue: 15,
  },
  apprentice_mage: {
    id: 'apprentice_mage',
    name: '견습 화염술사',
    model: 'Mage',
    paletteId: 'mage_pyro',
    rightWeapon: 'adv/wand',
    hideParts: ['Mage_Cape'],
    role: 'caster',
    scale: 0.95,
    maxHp: 46,
    speed: 2.4,
    damage: 13,
    attackRange: 7.8,
    attackCooldown: 2.1,
    radius: 0.52,
    goldValue: 10,
    soulValue: 15,
  },
  watchman: {
    id: 'watchman',
    name: '경비병',
    model: 'Knight',
    paletteId: 'knight_guard',
    rightWeapon: 'adv/sword_1handed',
    leftWeapon: 'adv/shield_round',
    hideParts: ['Knight_Cape'],
    role: 'melee',
    scale: 1.04,
    maxHp: 88,
    speed: 2.55,
    damage: 13,
    attackRange: 1.85,
    attackCooldown: 1.25,
    radius: 0.60,
    goldValue: 12,
    soulValue: 16,
  },

  // Zone 2: Human Outpost — Guild Veterans
  shadow_cutthroat: {
    id: 'shadow_cutthroat',
    name: '길드 암살자',
    model: 'Rogue_Hooded',
    paletteId: 'rogue_assassin',
    rightWeapon: 'adv/dagger',
    leftWeapon: 'adv/dagger',
    role: 'melee',
    scale: 1.0,
    maxHp: 78,
    speed: 4.1,
    damage: 15,
    attackRange: 1.6,
    attackCooldown: 0.9,
    radius: 0.55,
    goldValue: 14,
    soulValue: 18,
  },
  guild_marksman: {
    id: 'guild_marksman',
    name: '석궁 명사수',
    model: 'Ranger',
    paletteId: 'ranger_royal',
    rightWeapon: 'adv/crossbow_2handed',
    role: 'ranged',
    scale: 1.02,
    maxHp: 74,
    speed: 2.95,
    damage: 16,
    attackRange: 8.2,
    attackCooldown: 1.65,
    radius: 0.56,
    goldValue: 15,
    soulValue: 20,
  },
  berserker: {
    id: 'berserker',
    name: '광전사 대장',
    model: 'Barbarian',
    paletteId: 'barbarian_crimson',
    rightWeapon: 'adv/axe_2handed',
    role: 'bruiser',
    scale: 1.22,
    maxHp: 145,
    speed: 3.15,
    damage: 21,
    attackRange: 2.15,
    attackCooldown: 1.25,
    radius: 0.72,
    goldValue: 22,
    soulValue: 26,
  },

  // Zone 3: Citadel & Wizard Tower — Royal Crusaders
  solar_archmage: {
    id: 'solar_archmage',
    name: '태양 대마법사',
    model: 'Mage',
    paletteId: 'mage_solar',
    rightWeapon: 'adv/staff',
    leftWeapon: 'adv/spellbook_open',
    role: 'caster',
    scale: 1.08,
    maxHp: 118,
    speed: 2.6,
    damage: 22,
    attackRange: 8.6,
    attackCooldown: 1.75,
    radius: 0.60,
    goldValue: 24,
    soulValue: 28,
  },
  royal_paladin: {
    id: 'royal_paladin',
    name: '왕국 성기사',
    model: 'Knight',
    paletteId: 'knight_paladin',
    rightWeapon: 'adv/sword_2handed',
    leftWeapon: 'adv/shield_badge',
    role: 'bruiser',
    scale: 1.24,
    maxHp: 190,
    speed: 2.85,
    damage: 24,
    attackRange: 2.25,
    attackCooldown: 1.2,
    radius: 0.74,
    goldValue: 28,
    soulValue: 32,
  },

  // Named Human Hero Bosses (Skul-inspired escalation!)
  boss_cedric: {
    id: 'boss_cedric',
    name: '황금 신참 기사 · 세드릭',
    bossTitle: '1구역 수호 영웅',
    model: 'Knight',
    paletteId: 'knight_paladin',
    rightWeapon: 'bits/sword_E',
    leftWeapon: 'adv/shield_badge',
    role: 'boss',
    scale: 1.95,
    maxHp: 680,
    speed: 3.1,
    damage: 26,
    attackRange: 3.2,
    attackCooldown: 1.5,
    radius: 1.15,
    goldValue: 120,
    soulValue: 120,
    isBoss: true,
  },
  boss_kael: {
    id: 'boss_kael',
    name: '야영지 대장 · 카엘',
    bossTitle: '2구역 강철 광전사',
    model: 'Barbarian',
    paletteId: 'barbarian_crimson',
    rightWeapon: 'bits/axe_C',
    role: 'boss',
    scale: 2.05,
    maxHp: 1050,
    speed: 3.45,
    damage: 32,
    attackRange: 3.4,
    attackCooldown: 1.35,
    radius: 1.22,
    goldValue: 180,
    soulValue: 160,
    isBoss: true,
  },
  boss_aurelius: {
    id: 'boss_aurelius',
    name: '대십자군 총사령관 · 아우렐리우스',
    bossTitle: '왕국 성채 최종 영웅',
    model: 'Knight',
    paletteId: 'knight_darkgold',
    rightWeapon: 'bits/halberd',
    leftWeapon: 'bits/shield_C',
    role: 'boss',
    scale: 2.35,
    maxHp: 1680,
    speed: 3.35,
    damage: 38,
    attackRange: 3.8,
    attackCooldown: 1.25,
    radius: 1.35,
    goldValue: 320,
    soulValue: 240,
    isBoss: true,
  },
};

export interface ZoneDef {
  id: ZoneId;
  name: string;
  subtitle: string;
  fogHex: number;
  ambientHex: number;
  sunHex: number;
  groundHex: number;
  enemyPool: string[];
  bossId: string;
  targetKills: number;
}

export const ZONES: Record<ZoneId, ZoneDef> = {
  crypt: {
    id: 'crypt',
    name: '1구역 · 지하묘역과 공동묘지',
    subtitle: '잠든 해골이 깨어난 석조 묘역',
    fogHex: 0x161c28,
    ambientHex: 0x5c729c,
    sunHex: 0xc2d8ff,
    groundHex: 0x262c38,
    enemyPool: ['tomb_robber', 'lantern_scout', 'miner_brute', 'apprentice_mage', 'watchman'],
    bossId: 'boss_cedric',
    targetKills: 26,
  },
  outpost: {
    id: 'outpost',
    name: '2구역 · 인간 변경 마을과 병영',
    subtitle: '숲 가장자리의 인간 원정대 전초기지',
    fogHex: 0x2a332a,
    ambientHex: 0x8ca684,
    sunHex: 0xffe4b8,
    groundHex: 0x3b4d34,
    enemyPool: ['shadow_cutthroat', 'guild_marksman', 'watchman', 'berserker', 'apprentice_mage'],
    bossId: 'boss_kael',
    targetKills: 34,
  },
  citadel: {
    id: 'citadel',
    name: '3구역 · 왕국 성채와 마법사의 탑',
    subtitle: '황금 십자군과 대마법사가 지키는 요새',
    fogHex: 0x241c2c,
    ambientHex: 0x9b86b8,
    sunHex: 0xffd6a6,
    groundHex: 0x342f3e,
    enemyPool: ['royal_paladin', 'solar_archmage', 'shadow_cutthroat', 'guild_marksman', 'berserker'],
    bossId: 'boss_aurelius',
    targetKills: 42,
  },
};
