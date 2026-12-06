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

export type DnaFamily = 'melee' | 'ranged' | 'magic';

export type EssenceId =
  // 근접 DNA (강철/선봉)
  | 'crush_shockwave'
  | 'iron_bulwark'
  | 'blood_funnel'
  | 'shatter_vortex'
  // 원거리 DNA (질풍/사냥꾼)
  | 'colossal_tempest'
  | 'gale_overdrive'
  | 'windstrider'
  | 'blade_hail'
  // 마법·성직 DNA (비전/폭풍)
  | 'thunder_arc'
  | 'inferno_wake'
  | 'rime_gale'
  | 'void_pull';

export interface EssenceDef {
  id: EssenceId;
  family: DnaFamily;
  name: string;
  shortTag: string;
  desc: string;
  rankDesc: [string, string, string];
  iconUrl: string;
  accentHex: string;
  maxRank: number;
}

export interface DuoResonanceDef {
  id: string;
  name: string;
  pair: [EssenceId, EssenceId];
  desc: string;
  accentHex: string;
}

export interface WeaponItem {
  id: string;
  baseId: string;
  name: string;
  rarity: ItemRarity;
  iconUrl: string;
  rightAsset: WeaponAssetId;
  leftAsset?: WeaponAssetId;
  damage: number;
  attackInterval: number;
  critChance: number;
  range: number;
  element?: 'physical' | 'fire' | 'frost' | 'lightning';
  passiveName: string;
  passiveDesc: string;
}

export type PartyRole = 'tank' | 'melee' | 'ranged' | 'mage' | 'healer' | 'boss';

export interface EnemyArchetype {
  id: string;
  name: string;
  roleLabel: string;
  role: PartyRole;
  dnaFamily: DnaFamily;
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
  frontalBlock?: number;
}

export const RARITY_COLORS: Record<ItemRarity, { hex: string; num: number; label: string }> = {
  common: { hex: '#d8d2c6', num: 0xd8d2c6, label: '일반' },
  magic: { hex: '#5f94ff', num: 0x5f94ff, label: '마법' },
  rare: { hex: '#f2c744', num: 0xf2c744, label: '희귀' },
  unique: { hex: '#f08238', num: 0xf08238, label: '고유' },
};

export const DNA_FAMILY_META: Record<DnaFamily, { label: string; colorHex: string; colorNum: number }> = {
  melee: { label: '근접 · 강철 정수', colorHex: '#e85848', colorNum: 0xe85848 },
  ranged: { label: '원거리 · 질풍 정수', colorHex: '#52e090', colorNum: 0x52e090 },
  magic: { label: '마법 · 폭풍 정수', colorHex: '#8d72ff', colorNum: 0x8d72ff },
};

export const HERO_BASE_STATS = {
  name: '무명 해골 전사',
  title: '지하묘역의 잊혀진 고유 개체',
  maxHp: 230,
  moveSpeed: 4.5,
  radius: 0.46,
  potionCooldown: 13.0,
  rollCooldown: 2.2,
};

export const HERO_STARTER_WEAPON: WeaponItem = {
  id: 'w_starter_blade',
  baseId: 'w_starter_blade',
  name: '녹슨 묘지기의 검',
  rarity: 'common',
  iconUrl: '/assets/arpg/ui/weapons/w_starter_blade.png',
  rightAsset: 'skel/Skeleton_Blade',
  leftAsset: 'skel/Skeleton_Shield_Small_A',
  damage: 24,
  attackInterval: 0.78,
  critChance: 0.12,
  range: 2.35,
  element: 'physical',
  passiveName: '오래된 강철',
  passiveDesc: '기본 3연타 검격과 휠윈드의 균형 잡힌 시작 무장',
};

export const WEAPON_LOOT_POOL: WeaponItem[] = [
  {
    id: 'w_iron_cleaver',
    baseId: 'w_iron_cleaver',
    name: '피묻은 도살자 도끼',
    rarity: 'magic',
    iconUrl: '/assets/arpg/ui/weapons/w_iron_cleaver.png',
    rightAsset: 'skel/Skeleton_Axe',
    leftAsset: 'skel/Skeleton_Shield_Large_A',
    damage: 33,
    attackInterval: 0.75,
    critChance: 0.16,
    range: 2.5,
    element: 'physical',
    passiveName: '갑옷 쪼개기',
    passiveDesc: '방패 기사 정면 피해 경감 50% 무시',
  },
  {
    id: 'w_knight_steel',
    baseId: 'w_knight_steel',
    name: '강철 십자군 장검',
    rarity: 'magic',
    iconUrl: '/assets/arpg/ui/weapons/w_knight_steel.png',
    rightAsset: 'adv/sword_1handed',
    leftAsset: 'adv/shield_badge',
    damage: 36,
    attackInterval: 0.7,
    critChance: 0.2,
    range: 2.55,
    element: 'physical',
    passiveName: '예리한 검날',
    passiveDesc: '휠윈드 치명타 확률 +8% 추가 증가',
  },
  {
    id: 'w_frost_greatsword',
    baseId: 'w_frost_greatsword',
    name: '서리 서약 대검',
    rarity: 'rare',
    iconUrl: '/assets/arpg/ui/weapons/w_frost_greatsword.png',
    rightAsset: 'bits/sword_E',
    leftAsset: 'bits/shield_C',
    damage: 45,
    attackInterval: 0.72,
    critChance: 0.22,
    range: 2.75,
    element: 'frost',
    passiveName: '혹한의 서약',
    passiveDesc: '적중 시 2초간 한기 둔화 · 휠윈드 반경 +12%',
  },
  {
    id: 'w_storm_hammer',
    baseId: 'w_storm_hammer',
    name: '천둥 파쇄 전투망치',
    rarity: 'rare',
    iconUrl: '/assets/arpg/ui/weapons/w_storm_hammer.png',
    rightAsset: 'bits/hammer_B',
    leftAsset: 'adv/shield_spikes',
    damage: 50,
    attackInterval: 0.76,
    critChance: 0.25,
    range: 2.7,
    element: 'lightning',
    passiveName: '뇌격 파쇄',
    passiveDesc: '치명타 적중 시 주변 적에게 연쇄 번개 방출',
  },
  {
    id: 'w_cinder_halberd',
    baseId: 'w_cinder_halberd',
    name: '잿빛 군주의 미늘창',
    rarity: 'unique',
    iconUrl: '/assets/arpg/ui/weapons/w_cinder_halberd.png',
    rightAsset: 'bits/halberd',
    damage: 64,
    attackInterval: 0.72,
    critChance: 0.3,
    range: 3.15,
    element: 'fire',
    passiveName: '고유 · 군주의 폭풍',
    passiveDesc: '휠윈드 피해 +25% · 회전 반경 +20% · 화염 폭발 유발',
  },
];

/**
 * 12 Class-Typed Whirlwind Essences (3 Enemy DNA Families × 4)
 * Inspired by Path of Exile Support Gems, Last Epoch Warpath, Diablo 3/4 Runes & Hades Boons!
 */
export const ESSENCE_POOL: Record<EssenceId, EssenceDef> = {
  // === 근접 DNA (강철/선봉) ===
  crush_shockwave: {
    id: 'crush_shockwave',
    family: 'melee',
    name: '분쇄 강타',
    shortTag: '공격력·충격파',
    desc: '휠윈드 공격력이 크게 상승하고 주기적으로 강철 충격파를 방출합니다.',
    rankDesc: ['휠윈드 피해 +22% · 6틱마다 충격파', '휠윈드 피해 +40% · 5틱마다 충격파', '휠윈드 피해 +62% · 4틱마다 충격파'],
    iconUrl: '/assets/arpg/ui/icon-e.png',
    accentHex: '#e85848',
    maxRank: 3,
  },
  iron_bulwark: {
    id: 'iron_bulwark',
    family: 'melee',
    name: '철벽 회전',
    shortTag: '피해감소·가시',
    desc: '휠윈드 회전 중 철갑 방패가 둘러져 받는 피해가 줄고 피격 시 반격합니다.',
    rankDesc: ['회전 중 피해감소 20% · 가시 반사', '회전 중 피해감소 32% · 강한 가시 반사', '회전 중 피해감소 44% · 폭발 가시 반사'],
    iconUrl: '/assets/arpg/ui/icon-crest.png',
    accentHex: '#d97a48',
    maxRank: 3,
  },
  blood_funnel: {
    id: 'blood_funnel',
    family: 'melee',
    name: '선혈 회오리',
    shortTag: '적중 흡혈',
    desc: '휠윈드가 적을 베어낼 때마다 생명력을 흡수해 전투 지속력이 급상승합니다.',
    rankDesc: ['휠윈드 적중 시 HP +2 회복(치명 2배)', '휠윈드 적중 시 HP +3.5 회복(치명 2배)', '휠윈드 적중 시 HP +5 회복(치명 2배)'],
    iconUrl: '/assets/arpg/ui/icon-d.png',
    accentHex: '#d62b3c',
    maxRank: 3,
  },
  shatter_vortex: {
    id: 'shatter_vortex',
    family: 'melee',
    name: '파괴의 소용돌이',
    shortTag: '방패관통·처형',
    desc: '적의 방패 막기를 완전 관통하고 빈사 상태의 일반 모험가를 즉사 처형합니다.',
    rankDesc: ['방패 관통 100% · 피해 +14% · 15% 처형', '방패 관통 100% · 피해 +26% · 20% 처형', '방패 관통 100% · 피해 +38% · 25% 처형'],
    iconUrl: '/assets/arpg/ui/icon-lmb.png',
    accentHex: '#f08c42',
    maxRank: 3,
  },

  // === 원거리 DNA (질풍/사냥꾼) ===
  colossal_tempest: {
    id: 'colossal_tempest',
    family: 'ranged',
    name: '거대 폭풍',
    shortTag: '반경 대폭 확장',
    desc: '3D 회오리 자체가 거대해지며 휠윈드 타격 범위가 압도적으로 넓어집니다.',
    rankDesc: ['휠윈드 반경 +28%', '휠윈드 반경 +52%', '휠윈드 반경 +78%'],
    iconUrl: '/assets/arpg/ui/icon-q.png',
    accentHex: '#52e090',
    maxRank: 3,
  },
  gale_overdrive: {
    id: 'gale_overdrive',
    family: 'ranged',
    name: '질풍 가속',
    shortTag: '공속·치명 가속',
    desc: '회오리의 회전 속도와 타격 빈도가 폭주하며 치명타 확률이 올라갑니다.',
    rankDesc: ['회전·타격속도 +28% · 치명 +6%', '회전·타격속도 +50% · 치명 +12%', '회전·타격속도 +75% · 치명 +18%'],
    iconUrl: '/assets/arpg/ui/icon-f.png',
    accentHex: '#63f0b8',
    maxRank: 3,
  },
  windstrider: {
    id: 'windstrider',
    family: 'ranged',
    name: '바람 걸음',
    shortTag: '회전 이속·회피',
    desc: '휠윈드 중 이동 속도가 폭발적으로 빨라지고 원거리 투사체를 회피합니다.',
    rankDesc: ['회전 중 이속 +25% · 투사체 회피 20%', '회전 중 이속 +42% · 투사체 회피 32%', '회전 중 이속 +60% · 투사체 회피 45%'],
    iconUrl: '/assets/arpg/ui/icon-f.png',
    accentHex: '#7ef288',
    maxRank: 3,
  },
  blade_hail: {
    id: 'blade_hail',
    family: 'ranged',
    name: '칼날 비',
    shortTag: '360° 뼈 단검',
    desc: '회오리 외곽에 뼈 단검이 회전하며 주기적으로 사방으로 관통 단검을 사출합니다.',
    rankDesc: ['0.65초마다 뼈 단검 4발 사출', '0.50초마다 뼈 단검 6발 사출', '0.38초마다 뼈 단검 8발 사출'],
    iconUrl: '/assets/arpg/ui/icon-lmb.png',
    accentHex: '#a4f5a8',
    maxRank: 3,
  },

  // === 마법·성직 DNA (비전/폭풍) ===
  thunder_arc: {
    id: 'thunder_arc',
    family: 'magic',
    name: '뇌전 폭풍',
    shortTag: '연쇄 번개 방전',
    desc: '회오리에 번개가 휘감기며 주변 모험가들에게 3D 연쇄 번개를 쏟아냅니다.',
    rankDesc: ['0.58초마다 2연쇄 번개(무기 65%)', '0.44초마다 3연쇄 번개(무기 90%)', '0.32초마다 4연쇄 번개(무기 120%)'],
    iconUrl: '/assets/arpg/ui/icon-r.png',
    accentHex: '#5ce4ff',
    maxRank: 3,
  },
  inferno_wake: {
    id: 'inferno_wake',
    family: 'magic',
    name: '지옥불 회오리',
    shortTag: '화염 지대 흔적',
    desc: '회오리가 화염으로 타오르며 지나간 바닥마다 불타는 마그마 지대를 남깁니다.',
    rankDesc: ['화염 흔적 생성(틱당 무기 42%)', '강화 화염 흔적(틱당 무기 60%)', '지옥 화염 흔적(틱당 무기 82%)'],
    iconUrl: '/assets/arpg/ui/icon-q.png',
    accentHex: '#ff6e30',
    maxRank: 3,
  },
  rime_gale: {
    id: 'rime_gale',
    family: 'magic',
    name: '서리 폭풍',
    shortTag: '한기 둔화·빙결',
    desc: '회오리 주변에 얼음 안개가 퍼져 적을 크게 둔화시키고 빙결 추가 피해를 줍니다.',
    rankDesc: ['한기 둔화 35% · 빙결 적 피해 +20%', '한기 둔화 48% · 빙결 적 피해 +32%', '한기 둔화 60% · 빙결 적 피해 +45%'],
    iconUrl: '/assets/arpg/ui/icon-r.png',
    accentHex: '#7ad8ff',
    maxRank: 3,
  },
  void_pull: {
    id: 'void_pull',
    family: 'magic',
    name: '공허 흡인',
    shortTag: '주변 적 끌어당김',
    desc: '회오리가 역회전 중력장을 형성해 주변 원거리·치유사 모험가를 중심으로 빨아들입니다.',
    rankDesc: ['반경 5.5m 적 지속 흡인', '반경 6.8m 강한 적 지속 흡인', '반경 8.0m 압도적 흡인 · 피해 +18%'],
    iconUrl: '/assets/arpg/ui/icon-w.png',
    accentHex: '#a575ff',
    maxRank: 3,
  },
};

export const DUO_RESONANCES: DuoResonanceDef[] = [
  {
    id: 'duo_bloodstorm',
    name: '혈뢰 폭풍',
    pair: ['crush_shockwave', 'thunder_arc'],
    desc: '연쇄 번개 확정 치명타 + 연쇄 +1회',
    accentHex: '#78eeff',
  },
  {
    id: 'duo_blazing_blades',
    name: '화염 칼날 태풍',
    pair: ['blade_hail', 'inferno_wake'],
    desc: '사출되는 뼈 단검이 화염 폭발 유발',
    accentHex: '#ff8a3d',
  },
  {
    id: 'duo_cryo_singularity',
    name: '절대영도 특이점',
    pair: ['void_pull', 'rime_gale'],
    desc: '흡인된 한기 적에게 주기적 서리 파쇄 폭발',
    accentHex: '#92f0ff',
  },
  {
    id: 'duo_skybreaker',
    name: '천둥 거신 폭풍',
    pair: ['colossal_tempest', 'thunder_arc'],
    desc: '번개 사거리 +40% · 번개 피해 +35%',
    accentHex: '#6ae8ff',
  },
  {
    id: 'duo_crimson_hurricane',
    name: '선혈 질풍',
    pair: ['blood_funnel', 'gale_overdrive'],
    desc: '흡혈량 +40% · 회전 중 치명타 피해 +30%',
    accentHex: '#ff5266',
  },
  {
    id: 'duo_iron_shatter',
    name: '파쇄 철벽',
    pair: ['iron_bulwark', 'shatter_vortex'],
    desc: '반사 가시 피해 2배 · 회전 중 피해 +20%',
    accentHex: '#f2b85c',
  },
];

export const ENEMY_ARCHETYPES: Record<string, EnemyArchetype> = {
  footman: {
    id: 'footman',
    name: '원정대 검병',
    roleLabel: '근접 전사',
    role: 'melee',
    dnaFamily: 'melee',
    model: 'Rogue',
    paletteId: 'rogue_bandit',
    rightWeapon: 'adv/sword_1handed',
    leftWeapon: 'adv/shield_round',
    hideParts: ['Rogue_Cape'],
    scale: 0.96,
    radius: 0.46,
    maxHp: 88,
    damage: 13,
    speed: 3.1,
    attackRange: 1.95,
    attackCooldown: 1.45,
    goldValue: 12,
    xpValue: 35,
  },
  shield_knight: {
    id: 'shield_knight',
    name: '철갑 방패기사',
    roleLabel: '근접 탱커',
    role: 'tank',
    dnaFamily: 'melee',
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
    xpValue: 55,
    frontalBlock: 0.34,
  },
  crossbow_ranger: {
    id: 'crossbow_ranger',
    name: '정찰대 석궁수',
    roleLabel: '원거리 궁수',
    role: 'ranged',
    dnaFamily: 'ranged',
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
    xpValue: 38,
  },
  pyro_mage: {
    id: 'pyro_mage',
    name: '화염 마도사',
    roleLabel: '화염 마법사',
    role: 'mage',
    dnaFamily: 'magic',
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
    xpValue: 48,
  },
  cleric_healer: {
    id: 'cleric_healer',
    name: '성당 치유사',
    roleLabel: '성직 힐러',
    role: 'healer',
    dnaFamily: 'magic',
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
    xpValue: 52,
  },
  berserker: {
    id: 'berserker',
    name: '광전사 약탈자',
    roleLabel: '근접 돌격병',
    role: 'melee',
    dnaFamily: 'melee',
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
    xpValue: 60,
  },
  boss_paladin: {
    id: 'boss_paladin',
    name: '성기사단장 알라릭',
    roleLabel: '원정대장',
    role: 'boss',
    dnaFamily: 'melee',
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
    xpValue: 200,
    isBoss: true,
    frontalBlock: 0.22,
  },
};
