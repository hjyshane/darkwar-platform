// Upper limits per attribute, in hundredths of a percentage point.
// The two attributes in each pair have the same ceiling.
export type Tier = 'C' | 'B' | 'A' | 'S';
export type SkillStage = readonly [
  minLevel: number,
  attackAndDefense: number,
  hpAndDamage: number,
  petSpecific: number,
];

export const SKILL_STAGES: Record<Tier, readonly SkillStage[]> = {
  C: [
    [20, 64, 21, 102],
    [20, 136, 45, 218],
    [20, 262, 87, 419],
    [40, 510, 170, 816],
    [60, 825, 275, 1320],
  ],
  B: [
    [20, 106, 35, 170],
    [20, 235, 78, 376],
    [20, 460, 153, 736],
    [40, 840, 280, 1344],
    [60, 1260, 420, 2016],
  ],
  A: [
    [20, 140, 47, 280],
    [20, 330, 110, 660],
    [20, 600, 200, 1200],
    [40, 1140, 380, 2280],
    [60, 1800, 600, 3600],
  ],
  S: [
    [20, 270, 90, 540],
    [20, 630, 210, 1260],
    [20, 1170, 390, 2340],
    [40, 2250, 750, 4500],
    [60, 3690, 1230, 7380],
    [100, 4800, 1600, 9600],
    [100, 6000, 2000, 12000],
    [100, 7290, 2430, 14580],
    [100, 8670, 2890, 17340],
    [100, 10200, 3400, 20400],
  ],
};
