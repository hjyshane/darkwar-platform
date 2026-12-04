import { describe, expect, it } from 'vitest';
import {
  STEP_CHOICES,
  type ShieldAlertRow,
  discordName,
  rowProblems,
  shieldLine,
  testMessage,
  toggleStep,
} from './shieldAlerts';

const NOW = new Date('2026-12-05T12:00:00Z');

function row(over: Partial<ShieldAlertRow> = {}): ShieldAlertRow {
  return {
    player_id: 'p1',
    game_uid: 936600000001,
    name: 'Shieldy',
    enabled: true,
    steps: [60, 10],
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

describe('toggleStep', () => {
  it('adds a step in the order the database keeps, latest first', () => {
    expect(toggleStep([60, 10], 180)).toEqual([180, 60, 10]);
    expect(toggleStep([60, 10], 0)).toEqual([60, 10, 0]);
    expect(toggleStep([60, 10], 30)).toEqual([60, 30, 10]);
  });

  it('removes a step', () => {
    expect(toggleStep([60, 10], 60)).toEqual([10]);
  });

  it('keeps the last step: an alert with no time is what the checkbox is for', () => {
    expect(toggleStep([10], 10)).toEqual([10]);
  });

  it('offers no more than the database takes', () => {
    expect(STEP_CHOICES.length).toBeLessThanOrEqual(5);
    expect(STEP_CHOICES.every((step) => step >= 0 && step <= 1440)).toBe(true);
  });
});

describe('shieldLine', () => {
  it('gives the end in the reader’s zone and how old the reading is', () => {
    expect(shieldLine(row(), NOW, 'UTC')).toBe('Shield until 15:00 · Last seen 3h ago');
  });

  it('keeps the end of a shield that was up when seen and has run out since', () => {
    expect(shieldLine(row({ shield_end_at: '2026-12-05T11:00:00Z' }), NOW, 'UTC')).toBe(
      'Shield ended 11:00 · Last seen 3h ago',
    );
  });

  it('says there was no shield when the end had passed before the sighting', () => {
    expect(shieldLine(row({ shield_end_at: '2026-12-05T08:00:00Z' }), NOW, 'UTC')).toBe(
      'No shield when last seen · Last seen 3h ago',
    );
    expect(shieldLine(row({ shield_end_at: null }), NOW, 'UTC')).toBe(
      'No shield when last seen · Last seen 3h ago',
    );
  });

  it('says when the base was never seen, rather than "no shield"', () => {
    expect(shieldLine(row({ seen_at: null, shield_end_at: null }), NOW, 'UTC')).toBe(
      'Not seen on the map yet',
    );
  });

  it('dates an end on another day', () => {
    expect(shieldLine(row({ shield_end_at: '2026-12-07T01:00:00Z' }), NOW, 'UTC')).toBe(
      'Shield until 7 Dec 01:00 · Last seen 3h ago',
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
