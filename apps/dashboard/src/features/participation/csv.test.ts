import { describe, expect, it } from 'vitest';
import { CSV_BOM, toCsv } from '../../lib/csv';
import { participationCsv } from './csv';
import { type EventKind, NO_BARS, type ParticipationRow } from './data';

function row(name: string, over: Partial<ParticipationRow> = {}): ParticipationRow {
  return {
    player_id: `id-${name}`,
    current_name: name,
    game_uid: 101,
    member_rank: 4,
    duel_days_read: 10,
    duel_days_on_board: 10,
    duel_days_scored: 8,
    duel_weeks_read: 2,
    duel_weeks_on_board: 2,
    duel_weeks_scored: 2,
    duel_total: 1000,
    donation_days_read: 10,
    donation_days_on_board: 9,
    donation_days_scored: 9,
    donation_weeks_read: 2,
    donation_weeks_on_board: 2,
    donation_weeks_scored: 2,
    donation_total: null,
    black_gold_listed: 3,
    black_gold_played: 2,
    black_gold_starter_missed: 0,
    black_gold_substitute_missed: 1,
    season_levels_gained: 3,
    watchtower_level: 30,
    watchtower_gained: 1,
    typed_events: {},
    duel_days_over: 6,
    donation_days_over: null,
    ...over,
  };
}

function kind(key: string, label: string): EventKind {
  return { kind: key, label, sort_order: 1, captured: false, board: 'event', archived: false };
}

const levelOf = (id: string) => (id === 'id-Alpha' ? 32 : null);

function headers(columns: ReturnType<typeof participationCsv>): string[] {
  return columns.map((column) => column.header);
}

function lines(rows: ParticipationRow[], kinds: EventKind[] = []): string[] {
  return toCsv(rows, participationCsv(rows, kinds, NO_BARS, levelOf))
    .slice(CSV_BOM.length)
    .split('\r\n');
}

describe('participationCsv', () => {
  it('leads with who the member is: name, UID, rank and current tower level', () => {
    const columns = participationCsv([row('Alpha')], [], NO_BARS, levelOf);
    expect(headers(columns).slice(0, 4)).toEqual([
      'Member',
      'Game UID',
      'Game rank (R1-R5)',
      'Tower level (now)',
    ]);
    expect(
      lines([row('Alpha')])[1]
        ?.split(',')
        .slice(0, 4),
    ).toEqual(['Alpha', '101', '4', '32']);
  });

  it('leaves a missing total and an unknown level empty, never 0', () => {
    const cells = lines([row('Bravo')])[1]?.split(',') ?? [];
    const header = lines([row('Bravo')])[0]?.split(',') ?? [];
    expect(cells[header.indexOf('Tower level (now)')]).toBe('');
    expect(cells[header.indexOf('Donation total')]).toBe('');
  });

  it('adds a bar column only when a bar is set', () => {
    expect(headers(participationCsv([row('Alpha')], [], NO_BARS, levelOf))).not.toContain(
      'Duel days >= 5000',
    );
    const withBar = participationCsv([row('Alpha')], [], { duel: 5000, donation: null }, levelOf);
    expect(headers(withBar)).toContain('Duel days >= 5000');
    expect(headers(withBar)).not.toContain('Donation days >= 5000');
  });

  it('counts Black Gold as expected battles, not listings', () => {
    const header = lines([row('Alpha')])[0]?.split(',') ?? [];
    const cells = lines([row('Alpha')])[1]?.split(',') ?? [];
    expect(cells[header.indexOf('Black Gold expected')]).toBe('2');
  });

  it('preserves all three attendance outcomes and skips empty score columns', () => {
    const rows = [
      row('Alpha', { typed_events: { frankie: { held: 4, attended: 3, missed: 0, score: 230 } } }),
      row('Bravo', { typed_events: { cc: { held: 2, attended: 1, missed: 0, score: 900 } } }),
    ];
    const kinds = [kind('frankie', 'Frankie'), kind('cc', 'Capital Clash')];
    const columns = participationCsv(rows, kinds, NO_BARS, levelOf);
    expect(headers(columns)).toContain('Frankie absent');
    expect(headers(columns)).not.toContain('Frankie damage');
    expect(headers(columns)).toContain('Capital Clash score');

    const [header, alpha, bravo] = lines(rows, kinds).map((line) => line.split(','));
    const at = (name: string) => header?.indexOf(name) ?? -1;
    // Alpha in the pgTAP fixture for migration 0377.
    expect(alpha?.[at('Frankie held')]).toBe('4');
    expect(alpha?.[at('Frankie present')]).toBe('3');
    expect(alpha?.[at('Frankie absent')]).toBe('0');
    expect(alpha?.[at('Frankie not recorded')]).toBe('1');
    // Capital Clash: a blank stays "not recorded".
    expect(bravo?.[at('Capital Clash not recorded')]).toBe('1');
    expect(bravo?.[at('Capital Clash score')]).toBe('900');
    // No tally at all is empty, not zero.
    expect(alpha?.[at('Capital Clash held')]).toBe('');
  });
});
