export type ActId = 'field' | 'barracks' | 'tower' | 'castle_field' | 'castle';

export type DrlgType = 'wilderness' | 'maze' | 'preset';

export interface StageLightingSpec {
  bgHex: number;
  fogHex: number;
  fogNear: number;
  fogFar: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sunColor: number;
  sunIntensity: number;
  heroLightColor: number;
  heroLightIntensity: number;
  torchColor: number;
  mistColor: number;
  mistOpacity: number;
}

export interface StageDef {
  id: string;
  index: number;
  act: ActId;
  actLabel: string;
  name: string;
  shortName: string;
  subtitle: string;
  drlgType: DrlgType;
  cols: number;
  rows: number;
  macroCols: number;
  macroRows: number;
  nextStageId: string | null;
  prevStageId: string | null;
  bossGated: boolean;
  enemyHpScale: number;
  enemyDmgScale: number;
  xpScale: number;
  lighting: StageLightingSpec;
}

export const ACT_LIGHTING: Record<ActId, StageLightingSpec> = {
  field: {
    bgHex: 0x060912,
    fogHex: 0x080c18,
    fogNear: 32.0,
    fogFar: 54.0,
    hemiSky: 0x4a628a,
    hemiGround: 0x0d0f18,
    hemiIntensity: 0.34,
    sunColor: 0x8ca8d8,
    sunIntensity: 0.48,
    heroLightColor: 0xffac58,
    heroLightIntensity: 10.8,
    torchColor: 0xff9a3c,
    mistColor: 0x7a96ba,
    mistOpacity: 0.28,
  },
  barracks: {
    bgHex: 0x040407,
    fogHex: 0x05050a,
    fogNear: 30.0,
    fogFar: 48.0,
    hemiSky: 0x3a4a68,
    hemiGround: 0x09070c,
    hemiIntensity: 0.25,
    sunColor: 0x7c95c2,
    sunIntensity: 0.36,
    heroLightColor: 0xffa64d,
    heroLightIntensity: 10.5,
    torchColor: 0xff8430,
    mistColor: 0x7b90b2,
    mistOpacity: 0.3,
  },
  tower: {
    bgHex: 0x06040f,
    fogHex: 0x09061a,
    fogNear: 29.0,
    fogFar: 47.0,
    hemiSky: 0x524486,
    hemiGround: 0x0c0714,
    hemiIntensity: 0.3,
    sunColor: 0x8876d4,
    sunIntensity: 0.38,
    heroLightColor: 0xffb36b,
    heroLightIntensity: 10.4,
    torchColor: 0x9c64ff,
    mistColor: 0x8b72cf,
    mistOpacity: 0.32,
  },
  castle_field: {
    bgHex: 0x09050b,
    fogHex: 0x0d0710,
    fogNear: 34.0,
    fogFar: 58.0,
    hemiSky: 0x6a5068,
    hemiGround: 0x130a0e,
    hemiIntensity: 0.35,
    sunColor: 0xc29288,
    sunIntensity: 0.48,
    heroLightColor: 0xffae5c,
    heroLightIntensity: 11.2,
    torchColor: 0xffa842,
    mistColor: 0x9c7f8c,
    mistOpacity: 0.26,
  },
  castle: {
    bgHex: 0x060407,
    fogHex: 0x08050a,
    fogNear: 31.0,
    fogFar: 50.0,
    hemiSky: 0x564860,
    hemiGround: 0x10080d,
    hemiIntensity: 0.28,
    sunColor: 0xba9e78,
    sunIntensity: 0.42,
    heroLightColor: 0xffb866,
    heroLightIntensity: 10.8,
    torchColor: 0xffb448,
    mistColor: 0xa48e78,
    mistOpacity: 0.28,
  },
};

interface StageSeedSpec {
  id: string;
  act: ActId;
  actLabel: string;
  name: string;
  shortName: string;
  subtitle: string;
  drlgType: DrlgType;
  cols: number;
  rows: number;
  macroCols: number;
  macroRows: number;
  bossGated: boolean;
}

const RAW_STAGES: StageSeedSpec[] = [
  {
    id: 'field_01',
    act: 'field',
    actLabel: '제1막 · 외곽 필드',
    name: '저주받은 황야',
    shortName: '황야 필드',
    subtitle: '버려진 묘지와 폐허를 돌파하여 병영 관문으로 진격하라',
    drlgType: 'wilderness',
    cols: 24,
    rows: 24,
    macroCols: 4,
    macroRows: 4,
    bossGated: false,
  },
  {
    id: 'barracks_01',
    act: 'barracks',
    actLabel: '제2막 · 병영 (1~4층)',
    name: '병영 1층',
    shortName: '병영 1F',
    subtitle: '원정대 외곽 주둔지 · 무기고와 순찰대를 뚫어라',
    drlgType: 'maze',
    cols: 24,
    rows: 24,
    macroCols: 4,
    macroRows: 4,
    bossGated: false,
  },
  {
    id: 'barracks_02',
    act: 'barracks',
    actLabel: '제2막 · 병영 (1~4층)',
    name: '병영 2층',
    shortName: '병영 2F',
    subtitle: '철창 감옥과 구 막사 회랑',
    drlgType: 'maze',
    cols: 24,
    rows: 24,
    macroCols: 4,
    macroRows: 4,
    bossGated: false,
  },
  {
    id: 'barracks_03',
    act: 'barracks',
    actLabel: '제2막 · 병영 (1~4층)',
    name: '병영 3층',
    shortName: '병영 3F',
    subtitle: '지하 연병장과 중장갑 수비대',
    drlgType: 'maze',
    cols: 24,
    rows: 24,
    macroCols: 4,
    macroRows: 4,
    bossGated: false,
  },
  {
    id: 'barracks_04',
    act: 'barracks',
    actLabel: '제2막 · 병영 (1~4층)',
    name: '병영 4층',
    shortName: '병영 4F',
    subtitle: '병영 최심부 · 선봉 사령관을 쓰러뜨리고 탑으로 오르라',
    drlgType: 'maze',
    cols: 24,
    rows: 24,
    macroCols: 4,
    macroRows: 4,
    bossGated: true,
  },
  {
    id: 'tower_01',
    act: 'tower',
    actLabel: '제3막 · 마법사의 탑 (1~10층)',
    name: '마법사의 탑 1층',
    shortName: '탑 1F',
    subtitle: '고대 비전의 기운이 스며든 탑 하층부',
    drlgType: 'maze',
    cols: 18,
    rows: 18,
    macroCols: 3,
    macroRows: 3,
    bossGated: false,
  },
  {
    id: 'tower_02',
    act: 'tower',
    actLabel: '제3막 · 마법사의 탑 (1~10층)',
    name: '마법사의 탑 2층',
    shortName: '탑 2F',
    subtitle: '연금술사의 시약실과 뒤틀린 회랑',
    drlgType: 'maze',
    cols: 18,
    rows: 18,
    macroCols: 3,
    macroRows: 3,
    bossGated: false,
  },
  {
    id: 'tower_03',
    act: 'tower',
    actLabel: '제3막 · 마법사의 탑 (1~10층)',
    name: '마법사의 탑 3층',
    shortName: '탑 3F',
    subtitle: '금서 보관소와 비전 수호자들',
    drlgType: 'maze',
    cols: 18,
    rows: 18,
    macroCols: 3,
    macroRows: 3,
    bossGated: false,
  },
  {
    id: 'tower_04',
    act: 'tower',
    actLabel: '제3막 · 마법사의 탑 (1~10층)',
    name: '마법사의 탑 4층',
    shortName: '탑 4F',
    subtitle: '속성 실험실 · 짙어지는 마력 안개',
    drlgType: 'maze',
    cols: 18,
    rows: 18,
    macroCols: 3,
    macroRows: 3,
    bossGated: false,
  },
  {
    id: 'tower_05',
    act: 'tower',
    actLabel: '제3막 · 마법사의 탑 (1~10층)',
    name: '마법사의 탑 5층',
    shortName: '탑 5F',
    subtitle: '중층 대강당 · 수석 마도사를 격파하라',
    drlgType: 'maze',
    cols: 24,
    rows: 24,
    macroCols: 4,
    macroRows: 4,
    bossGated: true,
  },
  {
    id: 'tower_06',
    act: 'tower',
    actLabel: '제3막 · 마법사의 탑 (1~10층)',
    name: '마법사의 탑 6층',
    shortName: '탑 6F',
    subtitle: '소환진 회랑과 고위 마법사단',
    drlgType: 'maze',
    cols: 24,
    rows: 24,
    macroCols: 4,
    macroRows: 4,
    bossGated: false,
  },
  {
    id: 'tower_07',
    act: 'tower',
    actLabel: '제3막 · 마법사의 탑 (1~10층)',
    name: '마법사의 탑 7층',
    shortName: '탑 7F',
    subtitle: '뇌전과 혹한이 교차하는 고층 서고',
    drlgType: 'maze',
    cols: 24,
    rows: 24,
    macroCols: 4,
    macroRows: 4,
    bossGated: false,
  },
  {
    id: 'tower_08',
    act: 'tower',
    actLabel: '제3막 · 마법사의 탑 (1~10층)',
    name: '마법사의 탑 8층',
    shortName: '탑 8F',
    subtitle: '별의 천문실과 정예 수호 기사단',
    drlgType: 'maze',
    cols: 24,
    rows: 24,
    macroCols: 4,
    macroRows: 4,
    bossGated: false,
  },
  {
    id: 'tower_09',
    act: 'tower',
    actLabel: '제3막 · 마법사의 탑 (1~10층)',
    name: '마법사의 탑 9층',
    shortName: '탑 9F',
    subtitle: '대마법사 침소 직전, 최후의 마력 봉인층',
    drlgType: 'maze',
    cols: 24,
    rows: 24,
    macroCols: 4,
    macroRows: 4,
    bossGated: false,
  },
  {
    id: 'tower_10',
    act: 'tower',
    actLabel: '제3막 · 마법사의 탑 (1~10층)',
    name: '마법사의 탑 10층',
    shortName: '탑 10F',
    subtitle: '대마법사 첨탑 · 탑의 지배자를 쓰러뜨려라',
    drlgType: 'preset',
    cols: 18,
    rows: 18,
    macroCols: 3,
    macroRows: 3,
    bossGated: true,
  },
  {
    id: 'castle_field',
    act: 'castle_field',
    actLabel: '제4막 · 왕성 외곽 전장',
    name: '왕성 외곽 전장',
    shortName: '왕성 외곽',
    subtitle: '광활한 성곽 대광장과 포위선을 돌파해 왕성 정문으로 돌입하라',
    drlgType: 'wilderness',
    cols: 36,
    rows: 36,
    macroCols: 6,
    macroRows: 6,
    bossGated: false,
  },
  {
    id: 'castle_01',
    act: 'castle',
    actLabel: '제4막 · 왕성 내부 (1~3층)',
    name: '왕성 내부 1층',
    shortName: '왕성 1F',
    subtitle: '왕실 근위대 대홀과 석조 회랑',
    drlgType: 'maze',
    cols: 24,
    rows: 24,
    macroCols: 4,
    macroRows: 4,
    bossGated: false,
  },
  {
    id: 'castle_02',
    act: 'castle',
    actLabel: '제4막 · 왕성 내부 (1~3층)',
    name: '왕성 내부 2층',
    shortName: '왕성 2F',
    subtitle: '황금 무기고와 성기사단 내성',
    drlgType: 'maze',
    cols: 24,
    rows: 24,
    macroCols: 4,
    macroRows: 4,
    bossGated: false,
  },
  {
    id: 'castle_03',
    act: 'castle',
    actLabel: '제4막 · 왕성 내부 (1~3층)',
    name: '왕성 내부 3층',
    shortName: '왕성 3F',
    subtitle: '왕좌의 대성당 · 원정대 총사령관과 최후의 결전',
    drlgType: 'preset',
    cols: 24,
    rows: 24,
    macroCols: 4,
    macroRows: 4,
    bossGated: true,
  },
];

export const STAGE_CATALOG: StageDef[] = RAW_STAGES.map((spec, index) => ({
  ...spec,
  index,
  nextStageId: index + 1 < RAW_STAGES.length ? RAW_STAGES[index + 1].id : null,
  prevStageId: index > 0 ? RAW_STAGES[index - 1].id : null,
  enemyHpScale: Number((1.0 + index * 0.14).toFixed(2)),
  enemyDmgScale: Number((1.0 + index * 0.08).toFixed(2)),
  xpScale: Number((1.0 + index * 0.18).toFixed(2)),
  lighting: ACT_LIGHTING[spec.act],
}));

export const STAGE_BY_ID: Record<string, StageDef> = Object.fromEntries(
  STAGE_CATALOG.map((s) => [s.id, s]),
);

export function getStageDef(stageId: string): StageDef {
  return STAGE_BY_ID[stageId] ?? STAGE_CATALOG[0];
}
