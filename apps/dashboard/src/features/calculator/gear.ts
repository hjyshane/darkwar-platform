import { type Translate, english } from '../../lib/i18n/core';
import {
  GEAR_MAX_LEVEL,
  GEAR_PROMOTE_AT_MAX_LEVEL,
  WEAPON_LEVELS_PER_STEP,
  gearRank,
} from '../../lib/troops';
import { WEAPON_GLYPH_END, WEAPON_STAR_END, weaponSegments } from '../planner/RankGlyphs';
import type { Subject } from '../planner/data';
import { CHIP_SUBSTEPS } from './chips';
import { PET_INTERVAL } from './petSkills';
import type { CalculatorKind } from './url';

export const PROMOTE = 'promote';
export const AWAKENING_ZERO = GEAR_PROMOTE_AT_MAX_LEVEL;
export const STEPS_PER_RANK = WEAPON_LEVELS_PER_STEP;

export function isPromotion(kind: CalculatorKind, subject: string | null): boolean {
  return kind === 'hero_gear' && subject === PROMOTE;
}

export function gearTrackName(t: Translate = english): string {
  return t('Lv. 100 · Promotion & awakening');
}

/** The stage before the first red piece and awakening zero are distinct paid
 * steps, even though both have five empty pentagons. */
export function gearStageText(stage: number, t: Translate = english): string {
  if (stage === 0) return t('Before promotion');
  if (stage < AWAKENING_ZERO) return t('Promotion {stage}', { stage });
  const rank = gearRank(GEAR_MAX_LEVEL, stage);
  if (!rank) return String(stage);
  const name = t('Awakening {rank}', { rank: rank.awakening });
  return rank.step ? `${name} · ${rank.step}/${STEPS_PER_RANK}` : name;
}

// The catalogue continues beyond the five pentagons. Name those costs by
// level without implying another awakening rank or losing a paid step.
export function weaponStageText(level: number, t: Translate = english): string {
  if (level > WEAPON_GLYPH_END) return `Lv. ${level}`;
  const { stars, awakening } = weaponSegments(level);
  const segments = awakening > 0 ? awakening : stars;
  const rank = Math.floor(segments / STEPS_PER_RANK);
  const step = segments % STEPS_PER_RANK;
  const name = awakening > 0 ? t('Awakening {rank}', { rank }) : `${rank}★`;
  return step ? `${name} · ${step}/${STEPS_PER_RANK}` : name;
}

/** The first complete pentagon is a useful starting range. Opening an old
 * link bypasses this default and uses the exact stages in its address. */
export function initialRange(kind: CalculatorKind, item: Subject, floor: number) {
  if (isPromotion(kind, item.subject) && item.maxLevel > AWAKENING_ZERO) {
    return { from: AWAKENING_ZERO, to: Math.min(AWAKENING_ZERO + STEPS_PER_RANK, item.maxLevel) };
  }
  if (kind === 'chip') return { from: 0, to: Math.min(item.maxLevel, CHIP_SUBSTEPS) };
  if (kind === 'pet') return { from: floor, to: Math.min(item.maxLevel, PET_INTERVAL) };
  // Start new weapon plans at the end of the stars. Later levels can
  // depend on the season. A shared URL always retains the chosen range.
  return {
    from: floor,
    to: kind === 'exclusive' ? Math.min(item.maxLevel, WEAPON_STAR_END) : item.maxLevel,
  };
}
