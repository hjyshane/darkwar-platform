// The list after a Rank Rebuild sorts by any column (2026-12-02). What is
// pinned: the order it opens in, that a click re-sorts, and that a member with
// no figure stays last both ways rather than reading as zero.
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { RankReportTable, type ReportRow } from '../src/features/admin/RankReportTable';

const reportRow = (over: Partial<ReportRow>): ReportRow => ({
  player_id: 'p',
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
  duel_scoring: null,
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

const ROWS: ReportRow[] = [
  reportRow({
    player_id: 'a',
    name: 'Avery',
    activity_score: 90,
    donation_total: 100,
    tier: 'R3',
    tier_order: 3,
  }),
  reportRow({
    player_id: 'b',
    name: 'Blake',
    activity_score: 40,
    donation_total: 900,
    tier: 'R1',
    tier_order: 1,
  }),
  // Never measured: no donation figure, no score.
  reportRow({ player_id: 'c', name: 'Casey' }),
];

function names(): string[] {
  const body = screen.getAllByRole('rowgroup')[1] as HTMLElement;
  return within(body)
    .getAllByRole('row')
    .map((tr) => (tr.querySelector('td')?.textContent ?? '').trim());
}

function renderTable() {
  render(
    <RankReportTable
      initialSort={{ key: 'activity_score', direction: 'desc' }}
      rows={ROWS}
      showsDuelDays={false}
      showsLab={false}
    />,
  );
}

test('opens in the order it was given, and says so in the header', () => {
  renderTable();
  expect(names()).toEqual(['Avery', 'Blake', 'Casey']);
  expect(screen.getByRole('columnheader', { name: /Score/ }).getAttribute('aria-sort')).toBe(
    'descending',
  );
});

test('a header click re-sorts, and an unknown figure stays last both ways', () => {
  renderTable();
  const donation = within(screen.getByRole('columnheader', { name: /Donation/ })).getByRole(
    'button',
  );
  fireEvent.click(donation);
  expect(names()).toEqual(['Blake', 'Avery', 'Casey']);
  fireEvent.click(donation);
  expect(names()).toEqual(['Avery', 'Blake', 'Casey']);
});

test('sorts by name', () => {
  renderTable();
  const member = within(screen.getByRole('columnheader', { name: /Member/ })).getByRole('button');
  fireEvent.click(member); // descending first, like every column
  expect(names()).toEqual(['Casey', 'Blake', 'Avery']);
});
