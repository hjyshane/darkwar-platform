import { describe, expect, it } from 'vitest';
import {
  type ShieldAlertRow,
  discordName,
  rowProblems,
  shieldLine,
  testMessage,
} from './shieldAlerts';

const NOW = new Date('2026-12-05T12:00:00Z');

function row(over: Partial<ShieldAlertRow> = {}): ShieldAlertRow {
  return {
    player_id: 'p1',
    game_uid: 936600000001,
    name: 'Shieldy',
    enabled: true,
    shield_end_at: '2026-12-05T15:00:00Z',
    seen_at: '2026-12-05T09:00:00Z',
    alliance_code: 'CBFW',
    channel_ready: true,
    discord_linked: true,
    last_queued_at: null,
    last_delivered_at: null,
    last_error: null,
    ...over,
  };
}

describe('shieldLine', () => {
  it('says it was shielded when seen, and how old that is, never when it ends', () => {
    expect(shieldLine(row(), NOW)).toBe('Shielded · seen 3h ago');
    // The end the map carries has passed: still only what the sighting showed.
    expect(shieldLine(row({ shield_end_at: '2026-12-05T11:00:00Z' }), NOW)).toBe(
      'Shielded · seen 3h ago',
    );
  });

  it('says there was no shield when the end had passed before the sighting', () => {
    for (const shield_end_at of ['2026-12-05T08:00:00Z', null]) {
      expect(shieldLine(row({ shield_end_at }), NOW)).toBe('No shield · seen 3h ago');
    }
  });

  it('says when the base was never seen, rather than "no shield"', () => {
    expect(shieldLine(row({ seen_at: null, shield_end_at: null }), NOW)).toBe(
      'Not seen on the map yet',
    );
  });
});

describe('rowProblems', () => {
  it('is empty when an alert can go out', () => {
    expect(rowProblems(row())).toEqual([]);
  });

  it('says the roster first: no channel matters until a roster holds the character', () => {
    expect(rowProblems(row({ alliance_code: null, channel_ready: false }))).toEqual([
      'Not on our alliance roster: no alert can go out.',
    ]);
  });

  it('then the channel', () => {
    expect(rowProblems(row({ channel_ready: false }))).toEqual([
      'Your alliance has not picked a Discord channel for these yet.',
    ]);
  });
});

describe('testMessage', () => {
  it('has a sentence for every answer the database gives', () => {
    const answers = [
      'queued',
      'too_soon',
      'no_discord',
      'not_on_roster',
      'no_channel',
      'not_yours',
    ];
    const sentences = answers.map((answer) => testMessage(answer));
    expect(new Set(sentences).size).toBe(answers.length);
    expect(testMessage('queued')).toMatch(/^Test queued/);
  });
});

describe('discordName', () => {
  it('prefers the display name Discord shows', () => {
    expect(discordName({ global_name: 'Mina', full_name: 'mina_0', name: 'mina_0' })).toBe('Mina');
  });

  it('falls back through the fields Supabase fills', () => {
    expect(discordName({ full_name: 'mina_0' })).toBe('mina_0');
    expect(discordName({ custom_claims: { global_name: 'Mina' } })).toBe('Mina');
  });

  it('is null when there is nothing to show', () => {
    expect(discordName(undefined)).toBeNull();
    expect(discordName({ global_name: '  ' })).toBeNull();
  });
});
