import { ACT_LIGHTING, type StageLightingSpec } from './StageCatalog';

export type ArenaBiomeId = 'moor' | 'barracks' | 'arcane' | 'citadel';

export interface ArenaBiomeDef {
  id: ArenaBiomeId;
  name: string;
  shortName: string;
  stars: string;
  subtitle: string;
  bossName: string;
  difficultyMult: number;
  lighting: StageLightingSpec;
  floorPalette: string[];
  altFloor: string;
  accentFloor: string;
}

export const SURVIVAL_DURATION_SEC = 600; // 10:00 Stage Boss trigger

export const ARENA_BIOMES: ArenaBiomeDef[] = [
  {
    id: 'moor',
    name: '저주받은 황야',
    shortName: '황야',
    stars: '★☆☆',
    subtitle: '달빛 스민 폐허와 고대 묘지 · 기본 입문 전장',
    bossName: '황야의 성기사단장 알라릭',
    difficultyMult: 1.0,
    lighting: ACT_LIGHTING.field,
    floorPalette: ['dungeon/floor_dirt_large.gltf', 'dungeon/floor_dirt_large_rocky.gltf', 'dungeon/floor_tile_large_rocks.gltf'],
    altFloor: 'dungeon/floor_tile_large_rocks.gltf',
    accentFloor: 'dungeon/floor_tile_large.gltf',
  },
  {
    id: 'barracks',
    name: '폐허 병영',
    shortName: '병영',
    stars: '★★☆',
    subtitle: '끝없는 횃불 회랑과 철창 지대 · 원정대 주력 출몰',
    bossName: '철갑 사령관 보르가스',
    difficultyMult: 1.18,
    lighting: ACT_LIGHTING.barracks,
    floorPalette: ['dungeon/floor_tile_large.gltf', 'dungeon/floor_tile_large_rocks.gltf', 'dungeon/floor_tile_big_grate.gltf'],
    altFloor: 'dungeon/floor_wood_large_dark.gltf',
    accentFloor: 'dungeon/floor_tile_big_grate.gltf',
  },
  {
    id: 'arcane',
    name: '비전 마법 지대',
    shortName: '비전 탑',
    stars: '★★★',
    subtitle: '짙은 마력 안개와 마도 서고 · 원거리/마법사 밀집',
    bossName: '대마도사 말라코르',
    difficultyMult: 1.34,
    lighting: ACT_LIGHTING.tower,
    floorPalette: ['dungeon/floor_tile_large.gltf', 'dungeon/floor_wood_large_dark.gltf', 'dungeon/floor_tile_big_grate.gltf'],
    altFloor: 'dungeon/floor_tile_big_spikes.gltf',
    accentFloor: 'dungeon/floor_wood_large_dark.gltf',
  },
  {
    id: 'citadel',
    name: '왕성 공성 폐허',
    shortName: '왕성',
    stars: '★★★☆',
    subtitle: '무너진 대광장과 최정예 기사단 · 극한 생존 도전',
    bossName: '왕국 총사령관 바엘론',
    difficultyMult: 1.52,
    lighting: ACT_LIGHTING.castle_field,
    floorPalette: ['dungeon/floor_tile_large.gltf', 'dungeon/floor_tile_large_rocks.gltf', 'dungeon/floor_tile_big_grate.gltf'],
    altFloor: 'dungeon/floor_wood_large.gltf',
    accentFloor: 'dungeon/floor_tile_large.gltf',
  },
];

export const ARENA_BY_ID: Record<ArenaBiomeId, ArenaBiomeDef> = Object.fromEntries(
  ARENA_BIOMES.map((b) => [b.id, b]),
) as Record<ArenaBiomeId, ArenaBiomeDef>;

export function getArenaBiome(id: ArenaBiomeId): ArenaBiomeDef {
  return ARENA_BY_ID[id] ?? ARENA_BIOMES[0];
}

// =============================================================================
// 10-Level Core Whirlwind Progression + 3 Lv.10 Ultimate Awakenings
// =============================================================================
export interface WhirlwindCoreSpec {
  level: number;
  name: string;
  summary: string;
  radius: number;
  tickInterval: number;
  dmgMult: number;
  moveSpeedMult: number;
  spinRateMult: number;
  critBonus: number;
  projBlock: number;
  visualStage: number;
  breakthrough?: boolean;
}

export const WHIRLWIND_CORE_LEVELS: WhirlwindCoreSpec[] = [
  {
    level: 1,
    name: '원초적 회전',
    summary: '좁고 묵직한 초기 회전 (이속 74%)',
    radius: 2.05,
    tickInterval: 0.24,
    dmgMult: 0.72,
    moveSpeedMult: 0.74,
    spinRateMult: 0.9,
    critBonus: 0.0,
    projBlock: 0.0,
    visualStage: 0,
  },
  {
    level: 2,
    name: '칼날 연마',
    summary: '피해 +22% · 반경 2.20m · 회전속도 증가',
    radius: 2.2,
    tickInterval: 0.22,
    dmgMult: 0.88,
    moveSpeedMult: 0.78,
    spinRateMult: 1.0,
    critBonus: 0.02,
    projBlock: 0.0,
    visualStage: 0,
  },
  {
    level: 3,
    name: '풍압 각성',
    summary: '[돌파] 내부 풍압 기류 개방 · 경직/넉백 강화 · 반경 2.40m',
    radius: 2.4,
    tickInterval: 0.2,
    dmgMult: 1.05,
    moveSpeedMult: 0.82,
    spinRateMult: 1.12,
    critBonus: 0.04,
    projBlock: 0.0,
    visualStage: 1,
    breakthrough: true,
  },
  {
    level: 4,
    name: '가속 소용돌이',
    summary: '타격 주기 단축 · 피해 +18% · 이속 86%',
    radius: 2.55,
    tickInterval: 0.188,
    dmgMult: 1.24,
    moveSpeedMult: 0.86,
    spinRateMult: 1.24,
    critBonus: 0.06,
    projBlock: 0.0,
    visualStage: 1,
  },
  {
    level: 5,
    name: '참격 링 돌파',
    summary: '[돌파] 궤도 참격 링 출현 · 치명 +10% · 투사체 12% 상쇄',
    radius: 2.75,
    tickInterval: 0.172,
    dmgMult: 1.46,
    moveSpeedMult: 0.9,
    spinRateMult: 1.36,
    critBonus: 0.1,
    projBlock: 0.12,
    visualStage: 2,
    breakthrough: true,
  },
  {
    level: 6,
    name: '강철 광풍',
    summary: '반경 2.92m · 투사체 18% 상쇄 · 이속 93%',
    radius: 2.92,
    tickInterval: 0.16,
    dmgMult: 1.7,
    moveSpeedMult: 0.93,
    spinRateMult: 1.48,
    critBonus: 0.12,
    projBlock: 0.18,
    visualStage: 2,
  },
  {
    level: 7,
    name: '3D 토네이도 전개',
    summary: '[돌파] 입체 폭풍 깔때기 각성 · 투사체 35% 베어냄 · 반경 3.15m',
    radius: 3.15,
    tickInterval: 0.146,
    dmgMult: 1.98,
    moveSpeedMult: 0.97,
    spinRateMult: 1.62,
    critBonus: 0.15,
    projBlock: 0.35,
    visualStage: 3,
    breakthrough: true,
  },
  {
    level: 8,
    name: '폭풍 가속',
    summary: '이속 페널티 완전 해소(100%) · 치명 +18% · 반경 3.36m',
    radius: 3.36,
    tickInterval: 0.135,
    dmgMult: 2.3,
    moveSpeedMult: 1.0,
    spinRateMult: 1.76,
    critBonus: 0.18,
    projBlock: 0.44,
    visualStage: 3,
  },
  {
    level: 9,
    name: '재앙의 전조',
    summary: '반경 3.60m · 압도적 연타 · 치명 +22%',
    radius: 3.6,
    tickInterval: 0.124,
    dmgMult: 2.66,
    moveSpeedMult: 1.04,
    spinRateMult: 1.92,
    critBonus: 0.22,
    projBlock: 0.52,
    visualStage: 4,
  },
  {
    level: 10,
    name: '궁극 각성 · 폭풍의 군주',
    summary: '[완전체] 반경 3.88m · 초고속 회전 + 3대 궁극 각성 중 택1',
    radius: 3.88,
    tickInterval: 0.112,
    dmgMult: 3.1,
    moveSpeedMult: 1.08,
    spinRateMult: 2.1,
    critBonus: 0.26,
    projBlock: 0.6,
    visualStage: 4,
    breakthrough: true,
  },
];

export type UltimateAwakeningId = 'bloodstorm' | 'thundergod' | 'iron_cataclysm';

export interface UltimateAwakeningDef {
  id: UltimateAwakeningId;
  name: string;
  tag: string;
  desc: string;
  accentHex: string;
  iconUrl: string;
}

export const ULTIMATE_AWAKENINGS: Record<UltimateAwakeningId, UltimateAwakeningDef> = {
  bloodstorm: {
    id: 'bloodstorm',
    name: '혈폭풍의 학살자',
    tag: '흡혈 · 처형 특화',
    desc: '적중당 생명력 +4.5 흡수, 체력 22% 이하 일반/정예 적을 즉시 처형하며 붉은 혈폭풍으로 군림합니다.',
    accentHex: '#e83b4a',
    iconUrl: '/assets/arpg/ui/icon-d.png',
  },
  thundergod: {
    id: 'thundergod',
    name: '뇌신 폭풍',
    tag: '초고속 · 연쇄 낙뢰',
    desc: '0.34초마다 5연쇄 고압 낙뢰를 자동 방출하고 회전 속도가 +22% 폭증합니다.',
    accentHex: '#5ee4ff',
    iconUrl: '/assets/arpg/ui/icon-w.png',
  },
  iron_cataclysm: {
    id: 'iron_cataclysm',
    name: '강철 대태풍',
    tag: '초거대 반경 · 지진 충격파',
    desc: '휠윈드 반경 +26%, 4틱마다 거대 지진 충격파를 방출하고 적 투사체를 78% 확률로 베어냅니다.',
    accentHex: '#f0b248',
    iconUrl: '/assets/arpg/ui/icon-e.png',
  },
};

// =============================================================================
// Diablo 2 Elite Affix System
// =============================================================================
export type EliteAffixId =
  | 'lightning_enchanted'
  | 'cold_enchanted'
  | 'fire_enchanted'
  | 'stone_skin'
  | 'extra_fast'
  | 'fanaticism';

export interface EliteAffixDef {
  id: EliteAffixId;
  badge: string;
  name: string;
  colorHex: string;
  colorNum: number;
}

export const ELITE_AFFIXES: Record<EliteAffixId, EliteAffixDef> = {
  lightning_enchanted: {
    id: 'lightning_enchanted',
    badge: '⚡',
    name: '번개 강화',
    colorHex: '#63e6ff',
    colorNum: 0x63e6ff,
  },
  cold_enchanted: {
    id: 'cold_enchanted',
    badge: '❄',
    name: '냉기 강화',
    colorHex: '#82d8ff',
    colorNum: 0x82d8ff,
  },
  fire_enchanted: {
    id: 'fire_enchanted',
    badge: '🔥',
    name: '화염 강화',
    colorHex: '#ff7038',
    colorNum: 0xff7038,
  },
  stone_skin: {
    id: 'stone_skin',
    badge: '🛡',
    name: '돌가죽',
    colorHex: '#c8c4bc',
    colorNum: 0xc8c4bc,
  },
  extra_fast: {
    id: 'extra_fast',
    badge: '💨',
    name: '초고속',
    colorHex: '#7ef2a0',
    colorNum: 0x7ef2a0,
  },
  fanaticism: {
    id: 'fanaticism',
    badge: '👑',
    name: '광신 오라',
    colorHex: '#ff4842',
    colorNum: 0xff4842,
  },
};

// =============================================================================
// 4 Tactical Combat Passives (Survivors Core Stats)
// =============================================================================
export type PassiveId = 'vital_bones' | 'fleet_stride' | 'soul_magnet' | 'execution_edge';

export interface SurvivorPassiveDef {
  id: PassiveId;
  name: string;
  shortTag: string;
  descPerRank: string;
  accentHex: string;
  iconUrl: string;
  maxRank: number;
}

export const SURVIVOR_PASSIVES: Record<PassiveId, SurvivorPassiveDef> = {
  vital_bones: {
    id: 'vital_bones',
    name: '강철 해골 갑주',
    shortTag: '최대 HP +42',
    descPerRank: '최대 생명력이 +42 증가하고 즉시 +42 회복합니다.',
    accentHex: '#e65058',
    iconUrl: '/assets/arpg/ui/icon-d.png',
    maxRank: 5,
  },
  fleet_stride: {
    id: 'fleet_stride',
    name: '망자의 질주',
    shortTag: '이속 +11% · 구르기-10%',
    descPerRank: '이동 속도가 +11% 빨라지고 구르기(F) 재사용 대기시간이 10% 감소합니다.',
    accentHex: '#63e89c',
    iconUrl: '/assets/arpg/ui/icon-f.png',
    maxRank: 5,
  },
  soul_magnet: {
    id: 'soul_magnet',
    name: '영혼 인력',
    shortTag: '자석 +36% · 경험치 +12%',
    descPerRank: '경험치 보석 흡수 반경 +36%, 획득 경험치 +12% 증가합니다.',
    accentHex: '#68c8ff',
    iconUrl: '/assets/arpg/ui/icon-crest.png',
    maxRank: 5,
  },
  execution_edge: {
    id: 'execution_edge',
    name: '갈증의 도끼날',
    shortTag: '피해 +18% · 치명 +4%',
    descPerRank: '모든 휠윈드 및 파생 공격 피해 +18%, 치명타 확률 +4% 증가합니다.',
    accentHex: '#f0b84c',
    iconUrl: '/assets/arpg/ui/icon-lmb.png',
    maxRank: 5,
  },
};

// =============================================================================
// 10-Minute Tense Wave Director Curve
//   - Early 0:00..1:30: Tough, hard-hitting enemies (~2.2-2.8s TTK at Lv.1, 17-22% HP hits!)
//   - Escalates smoothly up to 10:00 Stage Boss + Endless Scaling!
// =============================================================================
export interface WavePhaseSpec {
  phaseName: string;
  targetCount: number;
  spawnInterval: number;
  hpMult: number;
  dmgMult: number;
  speedMult: number;
  pool: Array<{ archetypeId: string; weight: number }>;
}

export function getWavePhase(elapsedSec: number, biome: ArenaBiomeDef): WavePhaseSpec {
  const diff = biome.difficultyMult;
  if (elapsedSec < 90) {
    // 0:00 - 1:30: Painful, deliberate early survival (~17-21% Max HP per hit!)
    return {
      phaseName: '1단계 · 선봉 척후대',
      targetCount: elapsedSec < 30 ? 8 : 12,
      spawnInterval: 1.15,
      hpMult: 1.08 * diff,
      dmgMult: 2.85 * diff,
      speedMult: 0.92,
      pool: [
        { archetypeId: 'footman', weight: 6 },
        { archetypeId: 'crossbow_ranger', weight: 2 },
      ],
    };
  }
  if (elapsedSec < 210) {
    // 1:30 - 3:30: First horde tightening + Shield Knights & Pyromancers
    return {
      phaseName: '2단계 · 왕국 수색대',
      targetCount: 22,
      spawnInterval: 0.72,
      hpMult: 1.3 * diff,
      dmgMult: 2.95 * diff,
      speedMult: 0.98,
      pool: [
        { archetypeId: 'footman', weight: 5 },
        { archetypeId: 'crossbow_ranger', weight: 3 },
        { archetypeId: 'shield_knight', weight: 2 },
        { archetypeId: 'pyro_mage', weight: 1 },
      ],
    };
  }
  if (elapsedSec < 360) {
    // 3:30 - 6:00: Dense mid-game horde + Berserkers & Clerics
    return {
      phaseName: '3단계 · 토벌 대군 포위',
      targetCount: 38,
      spawnInterval: 0.45,
      hpMult: 1.62 * diff,
      dmgMult: 3.15 * diff,
      speedMult: 1.04,
      pool: [
        { archetypeId: 'footman', weight: 4 },
        { archetypeId: 'berserker', weight: 3 },
        { archetypeId: 'crossbow_ranger', weight: 2 },
        { archetypeId: 'shield_knight', weight: 2 },
        { archetypeId: 'pyro_mage', weight: 2 },
        { archetypeId: 'cleric_healer', weight: 1 },
      ],
    };
  }
  if (elapsedSec < 480) {
    // 6:00 - 8:00: Heavy vanguard swarm
    return {
      phaseName: '4단계 · 정예 기사단 돌격',
      targetCount: 56,
      spawnInterval: 0.3,
      hpMult: 2.05 * diff,
      dmgMult: 3.35 * diff,
      speedMult: 1.08,
      pool: [
        { archetypeId: 'berserker', weight: 4 },
        { archetypeId: 'shield_knight', weight: 3 },
        { archetypeId: 'footman', weight: 3 },
        { archetypeId: 'pyro_mage', weight: 2 },
        { archetypeId: 'crossbow_ranger', weight: 2 },
        { archetypeId: 'cleric_healer', weight: 1 },
      ],
    };
  }
  if (elapsedSec < SURVIVAL_DURATION_SEC) {
    // 8:00 - 10:00: Pre-boss frenzy!
    return {
      phaseName: '5단계 · 최후의 포위망',
      targetCount: 74,
      spawnInterval: 0.22,
      hpMult: 2.5 * diff,
      dmgMult: 3.6 * diff,
      speedMult: 1.12,
      pool: [
        { archetypeId: 'berserker', weight: 5 },
        { archetypeId: 'shield_knight', weight: 3 },
        { archetypeId: 'pyro_mage', weight: 3 },
        { archetypeId: 'crossbow_ranger', weight: 2 },
        { archetypeId: 'cleric_healer', weight: 1 },
      ],
    };
  }

  // 10:00+ Endless Escalation!
  const endlessMin = Math.floor((elapsedSec - SURVIVAL_DURATION_SEC) / 60);
  return {
    phaseName: `무한 격전 +${endlessMin}분`,
    targetCount: Math.min(92, 78 + endlessMin * 4),
    spawnInterval: 0.18,
    hpMult: (2.9 + endlessMin * 0.45) * diff,
    dmgMult: (3.9 + endlessMin * 0.35) * diff,
    speedMult: Math.min(1.3, 1.15 + endlessMin * 0.03),
    pool: [
      { archetypeId: 'berserker', weight: 5 },
      { archetypeId: 'shield_knight', weight: 3 },
      { archetypeId: 'pyro_mage', weight: 3 },
      { archetypeId: 'crossbow_ranger', weight: 2 },
      { archetypeId: 'cleric_healer', weight: 1 },
    ],
  };
}
