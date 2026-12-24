import { describe, expect, it } from 'vitest';
import {
  type EnemyBase,
  fronts,
  type inView,
  parseKillDay,
  parseRadar,
  radarRows,
  shieldState,
} from './killDay';

const NOW = new Date('2026-12-26T03:00:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const sec = (minutes: number) => at(minutes).getTime() / 1000;

const target = (home: number, server: number, code = 'THR') => ({
  home_server_id: home,
  server_id: server,
  home_code: 'OUR',
  opponent_code: code,
  starts_at: '2026-12-26T02:00:00Z',
  ends_at: '2026-12-27T02:00:00Z',
  seen_at: '2026-12-26T02:58:00Z',
});

const base = (over: Partial<EnemyBase> = {}): EnemyBase => ({
  gameUid: '1',
  serverId: 566,
  at: { x: 1, y: 2 },
  name: 'Base',
  level: 25,
  code: 'THR',
  power: 10,
  seenAt: at(-2),
  shieldEnd: null,
  openSince: null,
  movedAt: null,
  from: null,
  marked: false,
  ...over,
});

describe('parseKillDay', () => {
  it('reads whom we face, and drops a target without its hours', () => {
    const day = parseKillDay({
      home_servers: [579, 580],
      targets: [target(580, 566), { ...target(579, 583), starts_at: null }],
    });
    expect(day?.homeServers).toEqual([579, 580]);
    expect(day?.targets.map((entry) => entry.serverId)).toEqual([566]);
    expect(day?.targets[0]?.seenAt?.toISOString()).toBe('2026-12-26T02:58:00.000Z');
  });

  it('is null for an account that is not answered', () => {
    expect(parseKillDay(null)).toBeNull();
  });
});

describe('fronts', () => {
  it('gives each of our servers a tab, the unknown opponent included', () => {
    const day = parseKillDay({ home_servers: [579, 580], targets: [target(580, 566)] });
    if (day === null) throw new Error('no day');
    expect(fronts(day).map((f) => [f.homeServerId, f.target?.serverId ?? null])).toEqual([
      [580, 566],
      [579, null],
    ]);
  });

  it('draws one map once, though two of our alliances face it', () => {
    const day = parseKillDay({
      home_servers: [580],
      targets: [target(580, 566), target(580, 566, 'TWO')],
    });
    if (day === null) throw new Error('no day');
    expect(fronts(day)).toHaveLength(1);
  });
});

describe('parseRadar', () => {
  // One more than a number holds: 9423000000000583 would come back as …584.
  const row = [
    '9423000000000583',
    566,
    10,
    20,
    'Kim',
    28,
    'THR',
    5e8,
    sec(-2),
    sec(30),
    null,
    sec(-3),
    566,
    11,
    21,
    true,
  ];

  it('reads a base, its last move and the mark', () => {
    expect(parseRadar([row])).toEqual([
      {
        gameUid: '9423000000000583',
        serverId: 566,
        at: { x: 10, y: 20 },
        name: 'Kim',
        level: 28,
        code: 'THR',
        power: 5e8,
        seenAt: at(-2),
        shieldEnd: at(30),
        openSince: null,
        movedAt: at(-3),
        from: { serverId: 566, at: { x: 11, y: 21 } },
        marked: true,
      },
    ]);
  });

  it('keeps a base with nulls, and drops one that has no place', () => {
    const bare = ['9', 566, 10, 20, null, null, null, null, sec(-2), null, null, null, null];
    expect(parseRadar([bare, ['9', 566, null, 20], 'x'])).toMatchObject([
      { name: null, level: null, from: null, marked: false },
    ]);
    expect(parseRadar(null)).toEqual([]);
  });
});

describe('shieldState', () => {
  it('tells a base seen open from one whose shield ran out since', () => {
    expect(shieldState(base(), NOW)).toBe('open');
    expect(shieldState(base({ shieldEnd: at(-60) }), NOW)).toBe('open');
    expect(shieldState(base({ seenAt: at(-60), shieldEnd: at(-5) }), NOW)).toBe('due');
    expect(shieldState(base({ shieldEnd: at(5) }), NOW)).toBe('shielded');
  });
});

describe('the list', () => {
  const bases = [
    base({ gameUid: '1', power: 1 }),
    base({ gameUid: '2', power: 9, shieldEnd: at(30), marked: true }),
    base({ gameUid: '3', power: 5, shieldEnd: at(300), level: 20 }),
    base({ gameUid: '4', power: null, seenAt: at(-60), shieldEnd: at(-5), movedAt: at(-60) }),
  ];
  const uids = (view: Parameters<typeof inView>[1], minLevel = 0) =>
    radarRows(bases, { view, minLevel, now: NOW }).map((row) => row.gameUid);

  it('filters by shield, move and mark, strongest first', () => {
    expect(uids('all')).toEqual(['2', '3', '1', '4']);
    expect(uids('open')).toEqual(['1', '4']);
    expect(uids('shielded')).toEqual(['2', '3']);
    expect(uids('soon')).toEqual(['2']);
    expect(uids('moved')).toEqual(['4']);
    expect(uids('marked')).toEqual(['2']);
    expect(uids('all', 25)).toEqual(['2', '1', '4']);
  });

  it('sorts the shield column by when a base opens, the open ones first', () => {
    const rows = radarRows(bases, { view: 'all', minLevel: 0, now: NOW });
    const order = [...rows].sort((a, b) => a.opensAt - b.opensAt).map((row) => row.gameUid);
    expect(order).toEqual(['1', '4', '2', '3']);
    expect(rows.find((row) => row.gameUid === '2')?.label).toBe('[THR] Base');
  });
});
