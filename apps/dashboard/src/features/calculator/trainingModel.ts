import { SKILL_STAGES, type Tier } from './petTrainingBands';

export const PETS = [
  { name: 'Sentinel', ko: '센티널', grade: 'C' },
  { name: 'Shining', ko: '섬령', grade: 'B' },
  { name: 'Zeus', ko: '제우스', grade: 'B' },
  { name: 'Specter', ko: '귀영', grade: 'A' },
  { name: 'Frost', ko: '프로스트', grade: 'A' },
  { name: 'Titan', ko: '타이탄', grade: 'S' },
  { name: 'Regulus', ko: '레굴루스', grade: 'S' },
] as const;
export type TrainingPet = (typeof PETS)[number];
export const PET_CAP = { C: 60, B: 70, A: 80, S: 100 } as const;

export function skillRows(grade: Tier, level: number) {
  return SKILL_STAGES[grade].map(([minLevel, ...limits], index) => ({
    stage: index + 1,
    minLevel,
    unlocked: level >= minLevel,
    limits,
  }));
}

export function percentText(units: number) {
  return `${(units / 100).toFixed(2)}%`;
}
