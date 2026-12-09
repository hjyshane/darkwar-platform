// 0378: the weekly minimum's rule, as the settings screen reads it and as the
// rank report explains a floor that was missed without costing a step.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/supabase', () => ({ supabase: {} }));

import { type RankRow, whyLabel } from './RankReportSetting';
import { minimumRule } from './RankTiersSetting';

const row = (over: Partial<RankRow>): RankRow => ({
  player_id: 'p1',
  name: 'Member',
  donation_total: 80_000,
  duel_total: 30_000_000,
  power_growth: 5,
  activity_score: 60,
  offline_hours: 3,
  tier: 'R2',
  tier_reason: 'score',
  below_minimum: false,
  minimum_missed: null,
  lab_level: null,
  lab_adjustment: 0,
  duel_scoring: 'points',
  duel_days_met: null,
  duel_days_read: null,
  measured_share: 1,
  computed_at: '2026-12-09T00:00:00Z',
  ...over,
});

describe('minimumRule', () => {
  it('is both only when the setting says exactly that', () => {
    expect(minimumRule('both')).toBe('both');
  });

  it('is any for a setting saved before 0378, or a typo — what the scorer does', () => {
    expect(minimumRule(undefined)).toBe('any');
    expect(minimumRule('any')).toBe('any');
    expect(minimumRule('bothh')).toBe('any');
  });
});

describe('whyLabel and the minimums', () => {
  it('names the floor when it cost the step', () => {
    expect(
      whyLabel(
        row({
          tier: 'R1',
          tier_reason: 'below minimum: donation',
          below_minimum: true,
          minimum_missed: 'donation',
        }),
      ),
    ).toBe('under weekly donation');
  });

  it('still names a floor missed alone, under the both rule, without calling it a demotion', () => {
    expect(whyLabel(row({ below_minimum: false, minimum_missed: 'donation' }))).toBe(
      'score, under weekly donation only',
    );
  });

  it('says nothing about floors when none was missed', () => {
    expect(whyLabel(row({}))).toBe('score');
  });

  it('keeps the season building and the share around the floor note', () => {
    expect(whyLabel(row({ lab_adjustment: 5, minimum_missed: 'duel', measured_share: 0.5 }))).toBe(
      'score, season building +5, under weekly duel only, 50% of period',
    );
  });
});
