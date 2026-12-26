import { describe, expect, test } from 'vitest';
import { WATCHTOWER, tiersFrom } from '../planner/levels';
import { towerBadge } from './towerBadge';

const TIERS = tiersFrom([
  { subject_id: WATCHTOWER, level: 35, tier: 1 },
  { subject_id: WATCHTOWER, level: 65, tier: 7 },
  { subject_id: WATCHTOWER, level: 80, tier: 10 },
]);

describe('the tower badge on a hive tile', () => {
  test('a plain level is its number', () => {
    expect(towerBadge(TIERS, 29)).toEqual({ text: '29', full: '29', industry: false });
  });

  test('an industry tier is marked i1 to i10, with the level in the title', () => {
    expect(towerBadge(TIERS, 35)).toEqual({ text: 'i1', full: 'i1 · 35', industry: true });
    expect(towerBadge(TIERS, 65)).toMatchObject({ text: 'i7', industry: true });
    expect(towerBadge(TIERS, 80)).toMatchObject({ text: 'i10', industry: true });
  });

  test('is the plain level while the tiers are not loaded', () => {
    expect(towerBadge(new Map(), 65)).toEqual({ text: '65', full: '65', industry: false });
  });

  test('is absent when the level is not known', () => {
    expect(towerBadge(TIERS, null)).toBeUndefined();
    expect(towerBadge(TIERS, undefined)).toBeUndefined();
    expect(towerBadge(TIERS, 0)).toBeUndefined();
  });
});
