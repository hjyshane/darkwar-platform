/** Community snapshots, not a live feed of the current server's game rules. */
export const T11_DATA_METADATA = {
  version: '2026-12-31',
  repairEvidence: 'Community repair chart, cross-checked with a firsthand repair report.',
  forgeEvidence: 'Community calculator probabilities; not independently verified official rates.',
  buildingEvidence:
    'Community whole-industry-level costs. i9/i10 and some earlier prices lack full in-game verification.',
  sources: [
    {
      id: 'repair-chart',
      url: 'https://gall.dcinside.com/mini/board/view/?id=darkwar&no=24543',
    },
    {
      id: 'repair-verification',
      url: 'https://dws-kouryaku.com/t11-unlock-power-verification-en/',
    },
    {
      id: 'forge-probabilities',
      url: 'https://dws-kouryaku.com/t11-hammer-calculator-en/',
    },
    { id: 'building-costs', url: 'https://dw.zilo-project.com/tools/precision_parts' },
    { id: 'building-prerequisites', url: 'https://dark-war.com/calculators/precision-parts' },
  ],
} as const;

export const ARMOR_PIECE_IDS = ['helmet', 'chest', 'gloves', 'legs', 'boots', 'core'] as const;
export type ArmorPieceId = (typeof ARMOR_PIECE_IDS)[number];

export interface RepairStageCost {
  readonly hammers: number;
  readonly medals: number;
  readonly coins: number;
}

export interface ArmorPiece {
  readonly id: ArmorPieceId;
  readonly labelKo: string;
  readonly labelEn: string;
  /** Additional costs for stages 1 to 5, in order; not cumulative totals. */
  readonly stages: readonly RepairStageCost[];
}

const BODY_REPAIR_STAGES: readonly RepairStageCost[] = [
  { hammers: 5, medals: 500, coins: 10_000_000 },
  { hammers: 10, medals: 500, coins: 10_000_000 },
  { hammers: 15, medals: 800, coins: 16_000_000 },
  { hammers: 25, medals: 800, coins: 16_000_000 },
  { hammers: 40, medals: 1_500, coins: 30_000_000 },
];

/** Basic unlock only. Refinement stars, research and troop promotion are separate. */
export const ARMOR_PIECES: readonly ArmorPiece[] = [
  {
    id: 'helmet',
    labelKo: '헬멧',
    labelEn: 'Helmet',
    stages: [{ hammers: 1, medals: 0, coins: 0 }, ...BODY_REPAIR_STAGES.slice(1)],
  },
  { id: 'chest', labelKo: '흉갑', labelEn: 'Chestplate', stages: BODY_REPAIR_STAGES },
  { id: 'gloves', labelKo: '장갑', labelEn: 'Gloves', stages: BODY_REPAIR_STAGES },
  { id: 'legs', labelKo: '하의', labelEn: 'Leg armor', stages: BODY_REPAIR_STAGES },
  { id: 'boots', labelKo: '전투화', labelEn: 'Boots', stages: BODY_REPAIR_STAGES },
  {
    id: 'core',
    labelKo: '코어',
    labelEn: 'Core',
    stages: [
      { hammers: 30, medals: 2_000, coins: 40_000_000 },
      { hammers: 40, medals: 2_000, coins: 40_000_000 },
      { hammers: 50, medals: 3_000, coins: 60_000_000 },
      { hammers: 75, medals: 3_000, coins: 60_000_000 },
      { hammers: 100, medals: 5_000, coins: 100_000_000 },
    ],
  },
];

export type ForgeHeatId = 1 | 2 | 3 | 4;
export interface ForgeHeat {
  readonly id: ForgeHeatId;
  readonly parts: number;
  readonly coils: number;
  readonly drops: readonly { readonly hammers: number; readonly probability: number }[];
}

/** Probabilities are fractions (0 to 1). Quotas/research are separate policy inputs. */
export const FORGE_HEATS: readonly ForgeHeat[] = [
  {
    id: 1,
    parts: 20,
    coils: 0,
    drops: [
      { hammers: 1, probability: 0.65 },
      { hammers: 2, probability: 0.25 },
      { hammers: 3, probability: 0.1 },
    ],
  },
  {
    id: 2,
    parts: 40,
    coils: 0,
    drops: [
      { hammers: 2, probability: 0.85 },
      { hammers: 3, probability: 0.125 },
      { hammers: 4, probability: 0.025 },
    ],
  },
  {
    id: 3,
    parts: 80,
    coils: 0,
    drops: [
      { hammers: 3, probability: 0.85 },
      { hammers: 4, probability: 0.125 },
      { hammers: 5, probability: 0.025 },
    ],
  },
  {
    id: 4,
    parts: 100,
    coils: 1,
    drops: [
      { hammers: 5, probability: 0.6 },
      { hammers: 6, probability: 0.16 },
      { hammers: 7, probability: 0.1 },
      { hammers: 8, probability: 0.08 },
      { hammers: 9, probability: 0.035 },
      { hammers: 10, probability: 0.025 },
    ],
  },
];

export const BUILDING_IDS = [
  'watchtower',
  'guild',
  'fighter',
  'shooter',
  'rider',
  'military_center',
] as const;
export type BuildingId = (typeof BUILDING_IDS)[number];
export type MainTroop = 'fighter' | 'shooter' | 'rider';
export type IndustryLevel = 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
export type CostedIndustryLevel = Exclude<IndustryLevel, 3>;

export const BUILDING_LABELS: Readonly<Record<BuildingId, string>> = {
  watchtower: '타워',
  guild: '연맹센터',
  fighter: '파이터 캠프',
  shooter: '슈터 캠프',
  rider: '라이더 캠프',
  military_center: '군사센터',
};

export const BUILDING_LABELS_EN: Readonly<Record<BuildingId, string>> = {
  watchtower: 'Watchtower',
  guild: 'Alliance Center',
  fighter: 'Fighter Camp',
  shooter: 'Shooter Camp',
  rider: 'Rider Camp',
  military_center: 'Military Center',
};

type BuildingCostKind = 'watchtower' | 'guild' | 'camp' | 'military_center';

/** Whole five-substep cost to finish the named industry level. No equal split is assumed. */
export const INDUSTRY_PARTS: Readonly<
  Record<CostedIndustryLevel, Readonly<Record<BuildingCostKind, number>>>
> = {
  4: { watchtower: 1_550, guild: 350, camp: 650, military_center: 2_200 },
  5: { watchtower: 1_850, guild: 450, camp: 800, military_center: 2_600 },
  6: { watchtower: 1_500, guild: 350, camp: 600, military_center: 2_000 },
  7: { watchtower: 1_600, guild: 400, camp: 700, military_center: 2_200 },
  8: { watchtower: 1_750, guild: 500, camp: 800, military_center: 2_400 },
  9: { watchtower: 2_000, guild: 600, camp: 1_100, military_center: 2_900 },
  10: { watchtower: 2_250, guild: 750, camp: 1_500, military_center: 3_500 },
};

/** All earlier watchtower gates must also be satisfied, not only the final row. */
export const WATCHTOWER_REQUIREMENTS: Readonly<
  Record<CostedIndustryLevel, Readonly<Partial<Record<BuildingId, IndustryLevel>>>>
> = {
  4: { guild: 3, fighter: 3 },
  5: { guild: 4, shooter: 4 },
  6: { guild: 5, rider: 5 },
  7: { guild: 6, fighter: 6 },
  8: { guild: 7, shooter: 7 },
  9: { guild: 8, rider: 8 },
  10: { guild: 9, fighter: 9 },
};
