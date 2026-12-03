// The rank table a Rank Rebuild posts as a notice draft (2026-12-02). Pinned:
// the title's dates, the order, what each cell says, and that the body is a
// table the notice markup actually draws.
import { describe, expect, test } from 'vitest';
import type { ReportRow } from '../src/features/admin/RankReportTable';
import { rankNotice } from '../src/features/admin/rankNotice';
import { type Inline, parse } from '../src/lib/richText';

const reportRow = (over: Partial<ReportRow>): ReportRow => ({
  player_id: 'p0000000-x',
  name: 'P',
  donation_total: null,
  duel_total: null,
  power_growth: null,
  activity_score: null,
  offline_hours: null,
  tier: null,
  tier_reason: null,
  below_minimum: null,
  minimum_missed: null,
  lab_level: null,
  lab_adjustment: null,
  duel_scoring: 'points',
  duel_days_met: null,
  duel_days_read: null,
  measured_share: null,
  computed_at: '2026-11-30T03:00:00Z',
  previous_tier: null,
  tier_order: null,
  previous_tier_order: null,
  score_change: null,
  why: 'score',
  ...over,
});

const PERIOD = {
  start: new Date('2026-11-16T02:00:00Z'),
  end: new Date('2026-11-30T02:00:00Z'),
};

const ROWS: ReportRow[] = [
  reportRow({
    player_id: 'kova',
    name: 'Kova',
    tier: 'R1',
    tier_order: 1,
    activity_score: 22.4,
    previous_tier: 'R2',
    previous_tier_order: 2,
    score_change: -30.9,
    below_minimum: true,
    why: 'under weekly donation',
  }),
  reportRow({
    player_id: 'mira',
    name: 'Mira',
    tier: 'R3',
    tier_order: 3,
    activity_score: 81,
    previous_tier: 'R2',
    previous_tier_order: 2,
    score_change: 12.34,
    donation_total: 900_000,
    duel_total: 12_000_000,
    power_growth: 3,
  }),
  reportRow({
    player_id: 'ava',
    name: 'Ava',
    tier: 'R3',
    tier_order: 3,
    activity_score: 90.1,
    previous_tier: 'R3',
    previous_tier_order: 3,
    score_change: 0.01,
  }),
  reportRow({ player_id: 'dex', name: 'Dex|Two', why: 'officer — measured, not ranked' }),
];

function text(inline: Inline[] | undefined): string {
  return (inline ?? []).map((node) => ('text' in node ? node.text : '')).join('');
}

function table() {
  const block = parse(rankNotice(PERIOD, ROWS).body).find((b) => b.kind === 'table');
  if (block?.kind !== 'table') throw new Error('no table in the body');
  return block;
}

describe('rankNotice', () => {
  test('the title names the period by its last game day, not its boundary', () => {
    expect(rankNotice(PERIOD, ROWS).title).toBe('Rank period 2026-11-16 — 2026-11-29');
  });

  test('the summary line counts each tier and the ungraded', () => {
    expect(rankNotice(PERIOD, ROWS).body.split('\n')[0]).toBe(
      'Worked out 2026-11-30 03:00Z · R3 2 · R2 0 · R1 1 · not ranked 1',
    );
  });

  test('the body is one table the notice markup draws, a row per member', () => {
    const block = table();
    expect(block.head.map(text)).toEqual([
      'Rank',
      'Member',
      'Score',
      '±',
      'Donation',
      'Duel',
      'Power',
      'Why',
    ]);
    expect(block.rows).toHaveLength(4);
    expect(block.align.slice(2, 7)).toEqual(['right', 'right', 'right', 'right', 'right']);
  });

  test('highest tier first, best score first inside it, the ungraded last', () => {
    expect(table().rows.map((row) => text(row[1]))).toEqual(['Ava', 'Mira', 'Kova', 'Dex|Two']);
  });

  test('a rank change is coloured by direction; an unchanged rank is plain', () => {
    const rows = table().rows;
    expect(rows[0]?.[0]).toEqual([{ kind: 'text', text: 'R3' }]);
    expect(rows[1]?.[0]?.[0]).toEqual({ kind: 'colour', text: 'R2 → R3', colour: 'green' });
    expect(rows[2]?.[0]?.[0]).toEqual({ kind: 'colour', text: 'R2 → R1', colour: 'red' });
  });

  test('figures are compact, the change is signed, a near-zero change is blank', () => {
    const [ava, mira] = table().rows;
    expect([3, 4, 5, 6].map((index) => text(mira?.[index]))).toEqual([
      '+12.3',
      '900K',
      '12M',
      '+3.0%',
    ]);
    expect(text(ava?.[3])).toBe('');
  });

  test('a reason under a weekly minimum stands out', () => {
    expect(table().rows[2]?.[7]?.[0]).toEqual({
      kind: 'colour',
      text: 'under weekly donation',
      colour: 'orange',
    });
  });

  test('unknown figures are dashes, never zero', () => {
    const dex = table().rows[3];
    expect([0, 2, 4, 5, 6].map((index) => text(dex?.[index]))).toEqual(['—', '—', '—', '—', '—']);
  });

  test('under days scoring the duel cell is the day count', () => {
    const notice = rankNotice(PERIOD, [
      reportRow({
        tier: 'R2',
        tier_order: 2,
        duel_scoring: 'days',
        duel_days_met: 4,
        duel_days_read: 5,
      }),
    ]);
    expect(notice.body).toContain('| 4/5 days |');
  });
});
