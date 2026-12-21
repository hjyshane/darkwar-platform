import { describe, expect, it } from 'vitest';
import {
  DIRECTORY_FRESH_MS,
  type DiscordDirectory,
  channelGroups,
  channelName,
  needsRefresh,
  newestCreate,
  pickableRoles,
  roleNames,
  suggestedName,
} from './discordDirectory';

const NOW = Date.parse('2026-12-21T12:00:00Z');

function directory(patch: Partial<DiscordDirectory> = {}): DiscordDirectory {
  return {
    bot: true,
    guild: { id: '411000000000000100', name: 'CBFW Discord' },
    roles: [
      { id: 'r4', name: 'R4', color: 0, position: 3, managed: false, mentionable: true },
      { id: 'bot', name: 'darkwar', color: 0, position: 2, managed: true, mentionable: false },
      { id: 'mem', name: 'Member', color: 0, position: 1, managed: false, mentionable: false },
    ],
    channels: [
      { id: 'cat-b', name: 'WAR', type: 4, parent_id: null, position: 2 },
      { id: 'cat-a', name: 'ALERTS', type: 4, parent_id: null, position: 1 },
      { id: 'news', name: 'news', type: 5, parent_id: null, position: 0 },
      { id: 'kd', name: 'kill-day', type: 0, parent_id: 'cat-a', position: 4 },
      { id: 'sh', name: 'shields', type: 0, parent_id: 'cat-a', position: 3 },
      { id: 'empty-cat-child', name: 'lost', type: 0, parent_id: 'gone', position: 9 },
    ],
    webhooks: { reports: 'kd' },
    problem: null,
    error: null,
    asked_at: new Date(NOW - 60_000).toISOString(),
    read_at: new Date(NOW - 60_000).toISOString(),
    pending: false,
    invite_url: null,
    creates: [],
    ...patch,
  };
}

describe('needsRefresh', () => {
  it('asks again when never asked or the last ask is over an hour old', () => {
    expect(needsRefresh(directory({ asked_at: null }), NOW)).toBe(true);
    expect(
      needsRefresh(
        directory({ asked_at: new Date(NOW - DIRECTORY_FRESH_MS - 1).toISOString() }),
        NOW,
      ),
    ).toBe(true);
    expect(needsRefresh(directory(), NOW)).toBe(false);
  });

  it('does not ask with no bot or while answers are out', () => {
    expect(needsRefresh(directory({ asked_at: null, bot: false }), NOW)).toBe(false);
    expect(needsRefresh(directory({ asked_at: null, pending: true }), NOW)).toBe(false);
  });

  it('asks again with no webhook, however recent the last ask: one may have been saved since', () => {
    expect(needsRefresh(directory({ problem: 'no-webhook' }), NOW)).toBe(true);
  });
});

describe('newestCreate', () => {
  const made = (sent_at: string, error: string | null) => ({
    channel: 'kill-day',
    discord_channel: '411000000000000201',
    sent_at,
    done: true,
    error,
  });

  it('is the latest by when it was sent, whatever the order', () => {
    const failed = made('2026-12-21T12:00:00Z', '403');
    const worked = made('2026-12-21T12:05:00Z', null);
    expect(newestCreate([worked, failed])).toBe(worked);
    expect(newestCreate([failed, worked])).toBe(worked);
    expect(newestCreate([])).toBeNull();
  });
});

describe('roles', () => {
  it('offers every role but the ones an integration manages, and names them', () => {
    expect(pickableRoles(directory()).map((role) => role.name)).toEqual(['R4', 'Member']);
    expect(roleNames(directory())).toEqual({ r4: 'R4', bot: 'darkwar', mem: 'Member' });
    expect(pickableRoles(undefined)).toEqual([]);
  });
});

describe('channels', () => {
  it('lists postable channels under their categories in Discord’s order, loose ones first', () => {
    expect(
      channelGroups(directory()).map((group) => [
        group.category,
        group.channels.map((channel) => channel.name),
      ]),
    ).toEqual([
      [null, ['news', 'lost']],
      ['ALERTS', ['shields', 'kill-day']],
    ]);
  });

  it('names a webhook’s channel, or nothing', () => {
    expect(channelName(directory(), 'kd')).toBe('kill-day');
    expect(channelName(directory(), undefined)).toBeNull();
    expect(channelName(directory(), 'nope')).toBeNull();
  });

  it('suggests a channel name the way admins have typed them', () => {
    expect(suggestedName('🔥 Kill Day ALERTS')).toBe('kill-day-alerts');
    expect(suggestedName('공지-채널')).toBe('공지-채널');
  });
});
