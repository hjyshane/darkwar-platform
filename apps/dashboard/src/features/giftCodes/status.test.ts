import { describe, expect, test } from 'vitest';
import type { GiftCode, GiftFeed, GiftMember, GiftRunner, SiteDaily } from './data';
import {
  allSelected,
  byRank,
  canQueue,
  claimLabel,
  claimableSelection,
  expiredKeys,
  feedView,
  isLive,
  isUuid,
  parsePlayerLines,
  parseUids,
  pickableUids,
  playerClaim,
  rankGroups,
  rankLabel,
  runnerView,
  scannedLabel,
  siteDailyView,
  siteFeedView,
  summarise,
  toggleGroup,
} from './status';

function code(over: Partial<GiftCode> = {}): GiftCode {
  return {
    code_id: 'c1',
    code: 'MAPLE3',
    status: 'working',
    source: 'officer',
    first_seen_at: '2026-10-09T00:00:00Z',
    checked_at: null,
    members: 68,
    queued: 0,
    running: 0,
    done: 0,
    already: 0,
    failed: 0,
    other: 0,
    ...over,
  };
}

describe('claimLabel', () => {
  test('names each status the worker writes', () => {
    expect(claimLabel('queued')).toBe('waiting');
    expect(claimLabel('running')).toBe('sending');
    expect(claimLabel('done')).toBe('received');
    expect(claimLabel('already')).toBe('had it');
    expect(claimLabel('failed')).toBe('failed');
  });

  test('no claim at all is a dash', () => {
    expect(claimLabel(undefined)).toBe('—');
  });

  test('a status this page does not know is shown as it came, not hidden', () => {
    expect(claimLabel('rate_limited')).toBe('rate_limited');
  });
});

describe('isLive', () => {
  test('unverified and working codes can be claimed; dead ones cannot', () => {
    expect(isLive({ status: 'unverified' })).toBe(true);
    expect(isLive({ status: 'working' })).toBe(true);
    expect(isLive({ status: 'expired' })).toBe(false);
    expect(isLive({ status: 'invalid' })).toBe(false);
  });
});

describe('canQueue', () => {
  test('a code never asked for, failed or cancelled can be queued again', () => {
    expect(canQueue(undefined)).toBe(true);
    expect(canQueue('failed')).toBe(true);
    expect(canQueue('cancelled')).toBe(true);
  });

  test('one received, had already, or on its way cannot', () => {
    for (const status of ['queued', 'running', 'done', 'already', 'expired', 'invalid']) {
      expect(canQueue(status)).toBe(false);
    }
  });
});

describe('playerClaim', () => {
  const keyed = {
    has_key: true,
    key_expired: false,
    key_store: 'global',
    excluded: false,
  } as const;

  test('a player with a working key can be claimed for while a code is live', () => {
    const claim = playerClaim(keyed, 1);
    expect(claim.enabled).toBe(true);
    expect(claim.reason).toBe('Key saved. Pick the codes to claim for this player.');
  });

  test('says when the key came from the VN store, as the Key column did', () => {
    expect(playerClaim({ ...keyed, key_store: 'vn' }, 1).reason).toContain('VN store');
  });

  test('greyed out without a key, and says where the player links one', () => {
    const claim = playerClaim({ ...keyed, has_key: false, key_store: null }, 1);
    expect(claim.enabled).toBe(false);
    expect(claim.reason).toMatch(/^No key: .*Gift Center key\.$/);
  });

  test('greyed out with an expired key: the claim would only wait for a new one', () => {
    const claim = playerClaim({ ...keyed, key_expired: true }, 1);
    expect(claim.enabled).toBe(false);
    expect(claim.reason).toMatch(/^Key expired/);
  });

  test('greyed out for a player left out, key or not', () => {
    expect(playerClaim({ ...keyed, excluded: true }, 1)).toEqual({
      enabled: false,
      reason: 'Left out: codes are never claimed for this player.',
    });
  });

  test('greyed out when there is no live code to claim', () => {
    expect(playerClaim(keyed, 0)).toEqual({ enabled: false, reason: 'No live code to claim.' });
  });
});

describe('expiredKeys', () => {
  const person = (name: string, over: Partial<GiftMember> = {}) => ({
    name,
    has_key: true,
    key_expired: false,
    excluded: false,
    ...over,
  });

  test('nothing to say when every key works or there is none', () => {
    expect(expiredKeys([person('Fine'), person('No key', { has_key: false })])).toBeNull();
  });

  test('names those whose key expired, in the order given', () => {
    expect(
      expiredKeys([
        person('Ann', { key_expired: true }),
        person('Bob'),
        person('Cy', { key_expired: true }),
      ]),
    ).toEqual({ names: ['Ann', 'Cy'], more: 0, total: 2 });
  });

  test('leaves out players left out: nothing is claimed for them', () => {
    expect(expiredKeys([person('Gone', { key_expired: true, excluded: true })])).toBeNull();
    // A key that never worked is told apart from one that ran out.
    const refused = person('Ed', { key_expired: true, key_refused: true });
    expect(expiredKeys([refused])?.names).toEqual(['Ed (refused, never worked)']);
    expect(playerClaim({ ...refused, key_store: 'global' }, 1).reason).toContain('Key refused');
  });

  test('prints the first few and counts the rest', () => {
    const many = Array.from({ length: 11 }, (_, i) => person(`P${i}`, { key_expired: true }));
    expect(expiredKeys(many, 8)).toEqual({
      names: ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'],
      more: 3,
      total: 11,
    });
  });
});

describe('summarise', () => {
  test('received counts both a new reward and one they already had', () => {
    const s = summarise(code({ done: 50, already: 5, queued: 3, running: 1, failed: 2 }));
    expect(s.received).toBe(55);
    expect(s.waiting).toBe(4);
    expect(s.failed).toBe(2);
    expect(s.untouched).toBe(7);
  });

  test('a code nobody has been queued for has the whole roster untouched', () => {
    expect(summarise(code()).untouched).toBe(68);
  });

  test('cancelled and refused pairs are untouched again, not in flight', () => {
    expect(summarise(code({ done: 60, other: 8 })).untouched).toBe(8);
  });

  test('never goes below zero when the roster shrank under a finished code', () => {
    expect(summarise(code({ members: 60, done: 68 })).untouched).toBe(0);
  });
});

describe('claimableSelection', () => {
  const members: GiftMember[] = [
    {
      game_uid: 1,
      name: 'Alpha',
      excluded: false,
      claims: {},
      rank: 5,
      extra: false,
      has_key: false,
      key_expired: false,
      auto_claim: false,
      key_store: null,
    },
    {
      game_uid: 2,
      name: 'Bravo',
      excluded: true,
      claims: {},
      rank: 4,
      extra: false,
      has_key: false,
      key_expired: false,
      auto_claim: false,
      key_store: null,
    },
    {
      game_uid: 3,
      name: 'Charlie',
      excluded: false,
      claims: {},
      rank: 4,
      extra: false,
      has_key: false,
      key_expired: false,
      auto_claim: false,
      key_store: null,
    },
  ];

  test('picks the selected players who are not excluded', () => {
    expect(claimableSelection(members, new Set([1, 2]))).toEqual([1]);
  });

  test('an empty selection claims for nobody, not for everyone', () => {
    expect(claimableSelection(members, new Set())).toEqual([]);
  });
});

describe('feedView', () => {
  const now = new Date('2026-12-02T12:00:00Z');
  const base: GiftFeed = {
    auto_claim: false,
    feed_enabled: false,
    feed_ready: true,
    last_polled_at: null,
    last_ok_at: null,
    last_error: null,
    halted_reason: null,
    codes_found: 0,
  };

  test('says how to set it up before a channel and token are saved', () => {
    const view = feedView({ ...base, feed_ready: false }, now);
    expect(view.kind).toBe('off');
    expect(view.text).toContain('runbook');
  });

  test('reports when it last read the channel and what it found', () => {
    expect(
      feedView(
        { ...base, feed_enabled: true, last_ok_at: '2026-12-02T11:53:00Z', codes_found: 1 },
        now,
      ),
    ).toEqual({
      kind: 'on',
      text: 'On: reading the official code channel, last read 7 min ago; 1 code found so far.',
    });
  });

  test('puts a failed read first, while staying on', () => {
    const view = feedView(
      { ...base, feed_enabled: true, last_error: 'Discord answered HTTP 502' },
      now,
    );
    expect(view).toEqual({
      kind: 'paused',
      text: 'On, but the last read failed: Discord answered HTTP 502',
    });
  });

  test('a feed that stopped itself needs a person, one an officer turned off does not', () => {
    expect(
      feedView({ ...base, halted_reason: 'Discord refused the bot token (401).' }, now).kind,
    ).toBe('stopped');
    expect(feedView({ ...base, halted_reason: 'turned off by an officer' }, now).kind).toBe('off');
  });
});

describe('siteFeedView', () => {
  const now = new Date('2026-12-06T12:00:00Z');
  const base: GiftFeed = {
    auto_claim: false,
    feed_enabled: false,
    feed_ready: true,
    last_polled_at: null,
    last_ok_at: null,
    last_error: null,
    halted_reason: null,
    codes_found: 0,
    site_enabled: false,
    site_last_polled_at: null,
    site_last_ok_at: null,
    site_last_error: null,
    site_halted_reason: null,
    site_codes_found: 0,
  };

  test('shows nothing before 0370 is pushed, when the columns are absent', () => {
    const {
      site_enabled,
      site_last_polled_at,
      site_last_ok_at,
      site_last_error,
      site_halted_reason,
      site_codes_found,
      ...before
    } = base;
    expect(siteFeedView(before, now)).toBeNull();
  });

  test('off says what is not being read', () => {
    expect(siteFeedView(base, now)).toEqual({
      kind: 'off',
      text: "Off: the weekly code in the official site's news is not read.",
    });
  });

  test('reports when it last read the news and what it found', () => {
    expect(
      siteFeedView(
        {
          ...base,
          site_enabled: true,
          site_last_ok_at: '2026-12-06T11:30:00Z',
          site_codes_found: 2,
        },
        now,
      ),
    ).toEqual({
      kind: 'on',
      text: "On: reading the official site's news, last read 30 min ago; 2 codes found so far.",
    });
  });

  test('puts a failed read first, while staying on', () => {
    expect(
      siteFeedView(
        { ...base, site_enabled: true, site_last_error: 'the site answered HTTP 502' },
        now,
      ),
    ).toEqual({ kind: 'paused', text: 'On, but the last read failed: the site answered HTTP 502' });
  });

  test('a refusal is a stop that needs a person; an officer turning it off is not', () => {
    expect(
      siteFeedView({ ...base, site_halted_reason: 'The site refused us (HTTP 403).' }, now)?.kind,
    ).toBe('stopped');
    expect(
      siteFeedView({ ...base, site_halted_reason: 'turned off by an officer' }, now)?.kind,
    ).toBe('off');
  });
});

describe('runnerView', () => {
  const now = new Date('2026-10-09T12:00:00Z');
  const base: GiftRunner = {
    enabled: false,
    paused_until: null,
    halted_reason: null,
    last_sent_at: null,
  };

  test('off by default', () => {
    expect(runnerView(base, now).kind).toBe('off');
  });

  test('off by an officer is just off, not an alarm', () => {
    expect(runnerView({ ...base, halted_reason: 'turned off by an officer' }, now).kind).toBe(
      'off',
    );
  });

  test('a self-stop shows its reason', () => {
    const v = runnerView({ ...base, halted_reason: 'HTTP 429' }, now);
    expect(v.kind).toBe('stopped');
    expect(v.text).toContain('HTTP 429');
  });

  test('on, and on but waiting out a pause', () => {
    expect(runnerView({ ...base, enabled: true }, now).kind).toBe('on');
    const paused = runnerView(
      { ...base, enabled: true, paused_until: '2026-10-09T12:07:30Z' },
      now,
    );
    expect(paused.kind).toBe('paused');
    expect(paused.text).toContain('8 min');
  });

  test('a pause that has passed counts as on', () => {
    const v = runnerView({ ...base, enabled: true, paused_until: '2026-10-09T11:00:00Z' }, now);
    expect(v.kind).toBe('on');
  });
});

describe('picking by rank', () => {
  const member = (
    game_uid: number,
    name: string,
    rank: number | null,
    excluded = false,
    extra = false,
  ): GiftMember => ({
    game_uid,
    name,
    excluded,
    claims: {},
    rank,
    extra,
    has_key: false,
    key_expired: false,
    auto_claim: false,
    key_store: null,
  });
  const roster = [
    member(1, 'Ann', 5),
    member(2, 'Bob', 4),
    member(3, 'Cy', 4, true),
    member(4, 'Di', 4),
    member(5, 'Ed', 1),
    member(6, 'Flo', null),
  ];

  test('writes a rank as R and a number, and a dash when it is not known', () => {
    expect(rankLabel(3)).toBe('R3');
    expect(rankLabel(null)).toBe('—');
  });

  test('offers R5 down to R1 then those with no rank, and leaves out a group nobody can be picked from', () => {
    expect(rankGroups(roster).map((group) => group.label)).toEqual(['R5', 'R4', 'R1', 'No rank']);
    expect(rankGroups([member(1, 'Ann', 5, true)])).toEqual([]);
  });

  test('a group never includes a player who is left out, but counts them in its total', () => {
    const r4 = rankGroups(roster).find((group) => group.label === 'R4');

    expect(r4?.uids).toEqual([2, 4]);
    expect(r4?.total).toBe(3);
  });

  test('all is everybody but the players left out', () => {
    expect(pickableUids(roster)).toEqual([1, 2, 4, 5, 6]);
  });

  test('a press selects the group, and another press takes it out again', () => {
    const r4 = rankGroups(roster).find((group) => group.label === 'R4')?.uids ?? [];
    const once = toggleGroup(new Set<number>(), r4);

    expect([...once].sort()).toEqual([2, 4]);
    expect(allSelected(once, r4)).toBe(true);
    expect(toggleGroup(once, r4).size).toBe(0);
  });

  test('groups add up, and taking one out leaves the others', () => {
    const groups = rankGroups(roster);
    const r5 = groups.find((g) => g.label === 'R5')?.uids ?? [];
    const r4 = groups.find((g) => g.label === 'R4')?.uids ?? [];
    const both = toggleGroup(toggleGroup(new Set<number>(), r5), r4);

    expect([...both].sort()).toEqual([1, 2, 4]);
    expect([...toggleGroup(both, r4)]).toEqual([1]);
  });

  test('a group with only some of it selected is selected in full by the next press', () => {
    const r4 = rankGroups(roster).find((group) => group.label === 'R4')?.uids ?? [];
    const partial = new Set([2]);

    expect(allSelected(partial, r4)).toBe(false);
    expect([...toggleGroup(partial, r4)].sort()).toEqual([2, 4]);
  });

  test('an empty group is never "all selected"', () => {
    expect(allSelected(new Set([1]), [])).toBe(false);
  });

  test('orders highest rank first, then by name, with unknown ranks last', () => {
    expect(byRank(roster).map((m) => m.name)).toEqual(['Ann', 'Bob', 'Cy', 'Di', 'Ed', 'Flo']);
  });
});

describe('saved player IDs', () => {
  const member = (
    game_uid: number,
    name: string,
    rank: number | null,
    extra: boolean,
    excluded = false,
  ): GiftMember => ({
    game_uid,
    name,
    excluded,
    claims: {},
    rank,
    extra,
    has_key: false,
    key_expired: false,
    auto_claim: false,
    key_store: null,
  });
  const people = [
    member(1, 'Ann', 5, false),
    member(2, 'Bob', null, false),
    member(3, 'UID 3', null, true),
    member(4, 'Cousin', null, true, true),
  ];

  test('saved IDs get their own group, not "No rank"', () => {
    const groups = rankGroups(people);
    expect(groups.map((g) => g.label)).toEqual(['R5', 'No rank', 'Saved IDs']);
    const saved = groups.find((g) => g.label === 'Saved IDs');
    expect(saved?.uids).toEqual([3]);
    expect(saved?.total).toBe(2);
  });

  test('and sort after the whole roster', () => {
    expect(byRank(people).map((m) => m.name)).toEqual(['Ann', 'Bob', 'Cousin', 'UID 3']);
  });
});

describe('parsePlayerLines', () => {
  const sample = '3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b';
  const key = sample;

  test('a player ID followed by its key is one player with a key', () => {
    expect(parsePlayerLines(`1135062125000580 ${key}`).entries).toEqual([
      { uid: 1135062125000580, key },
    ]);
  });

  test('a lone ID is a player without a key; lines and commas both separate', () => {
    const r = parsePlayerLines(`1135062125000580, 1135062125000581 ${key}\n1135062125000582`);
    expect(r.entries).toEqual([
      { uid: 1135062125000580, key: null },
      { uid: 1135062125000581, key },
      { uid: 1135062125000582, key: null },
    ]);
    expect(r.rejected).toEqual([]);
  });

  test('keys are lower-cased and a repeated ID keeps the first key', () => {
    const r = parsePlayerLines(`1135062125000580 ${key.toUpperCase()} 1135062125000580`);
    expect(r.entries).toEqual([{ uid: 1135062125000580, key }]);
  });

  test('a key with no ID before it, or a second key, is rejected', () => {
    const other = '11111111-2222-4333-8444-555555555555';
    const r = parsePlayerLines(`${key} 1135062125000580 ${other} ${key}`);
    expect(r.entries).toEqual([{ uid: 1135062125000580, key: other }]);
    expect(r.rejected).toEqual([key, key]);
  });

  test('anything else is handed back', () => {
    expect(parsePlayerLines('abc 123').rejected).toEqual(['abc', '123']);
  });
});

describe('isUuid', () => {
  test('recognises a key and nothing looser', () => {
    expect(isUuid('3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b')).toBe(true);
    expect(isUuid(' 3f2b8c1e-5a47-4d9e-8b6a-0c1d2e3f4a5b ')).toBe(true);
    expect(isUuid('3f2b8c1e5a474d9e')).toBe(false);
    expect(isUuid('')).toBe(false);
  });
});

describe('parseUids', () => {
  test('takes IDs separated by spaces, commas and new lines, once each', () => {
    const r = parseUids('1135062125000580, 1135062125000581\n1135062125000580;1135062125000582');
    expect(r.uids).toEqual([1135062125000580, 1135062125000581, 1135062125000582]);
    expect(r.rejected).toEqual([]);
  });

  test('hands back what is not an ID instead of guessing', () => {
    const r = parseUids('12345 abc 1135062125000580 11350621250005801234567');
    expect(r.uids).toEqual([1135062125000580]);
    expect(r.rejected).toEqual(['12345', 'abc', '11350621250005801234567']);
  });

  test('refuses an ID too large to hold exactly', () => {
    expect(parseUids('9999999999999999').rejected).toEqual(['9999999999999999']);
  });

  test('empty text is nothing, not an error', () => {
    expect(parseUids('  \n ')).toEqual({ uids: [], rejected: [] });
  });
});

describe('scannedLabel', () => {
  test('saves a scanned account under its store name', () => {
    expect(scannedLabel('  WonderingDuck ')).toBe('WonderingDuck');
  });

  test('cuts a long name to the 40 characters a label allows, by character', () => {
    expect(scannedLabel('가'.repeat(45))).toBe('가'.repeat(40));
  });

  test('gives no label when the store gave no name', () => {
    expect(scannedLabel('   ')).toBeUndefined();
  });
});

describe('siteDailyView', () => {
  const now = new Date('2026-12-06T12:00:00Z');
  const base: SiteDaily = {
    enabled: false,
    last_run_day: null,
    last_ok_at: null,
    last_error: null,
    halted_reason: null,
    players: 0,
    last_run_at: null,
    last_run_done: 0,
    last_run_failed: 0,
    last_run_waiting: 0,
  };

  test('off says nothing is read, and how many opted in', () => {
    expect(siteDailyView({ ...base, players: 1 }, now)).toEqual({
      kind: 'off',
      text: "Off: the store's daily reward pages are not read (1 character opted in here).",
    });
  });

  test('on before any run says so, and that nothing is claimed', () => {
    const view = siteDailyView({ ...base, enabled: true, players: 3 }, now);
    expect(view.kind).toBe('on');
    expect(view.text).toContain('3 characters opted in here');
    expect(view.text).toContain('no run yet');
    expect(view.text).toContain('Nothing is claimed yet.');
  });

  test('on after a run counts how its reads ended, leaving out empty counts', () => {
    const view = siteDailyView(
      {
        ...base,
        enabled: true,
        players: 2,
        last_run_at: '2026-12-06T09:00:00Z',
        last_run_done: 12,
        last_run_failed: 1,
      },
      now,
    );
    expect(view.text).toContain('last run 3 h ago: 12 reads done, 1 failed');
    expect(view.text).not.toContain('waiting');
  });

  test('after 0375, on says how many also claim, and the run counts its claims', () => {
    const view = siteDailyView(
      {
        ...base,
        enabled: true,
        players: 3,
        claimers: 2,
        last_run_at: '2026-12-07T02:10:00Z',
        last_run_done: 27,
        last_run_claimed: 9,
        last_run_failed: 1,
      },
      new Date('2026-12-07T04:10:00Z'),
    );
    expect(view.text).toContain('claims what is ready for those who also chose that');
    expect(view.text).toContain('3 characters opted in here, 2 claiming');
    expect(view.text).toContain('last run 2 h ago: 27 reads done, 9 rewards claimed, 1 failed');
    expect(view.text).not.toContain('Nothing is claimed yet.');
  });

  test('a run that claimed nothing does not mention claims', () => {
    const view = siteDailyView(
      {
        ...base,
        enabled: true,
        players: 1,
        claimers: 0,
        last_run_at: '2026-12-06T09:00:00Z',
        last_run_done: 7,
        last_run_claimed: 0,
      },
      now,
    );
    expect(view.text).toContain('1 character opted in here, 0 claiming');
    expect(view.text).toContain('last run 3 h ago: 7 reads done.');
  });

  test('a failed last read shows as paused, with the error', () => {
    expect(siteDailyView({ ...base, enabled: true, last_error: 'HTTP 500' }, now)).toEqual({
      kind: 'paused',
      text: 'On, but the last read failed: HTTP 500',
    });
  });

  test('stopping itself needs a person; an officer turning it off does not', () => {
    expect(siteDailyView({ ...base, halted_reason: 'the store answered HTTP 403' }, now).kind).toBe(
      'stopped',
    );
    expect(siteDailyView({ ...base, halted_reason: 'turned off by an officer' }, now).kind).toBe(
      'off',
    );
  });
});
