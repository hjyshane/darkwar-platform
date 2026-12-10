// The two season rankings, against a supabase stand-in that records the chain:
// each board must be the viewed alliance's own, never whichever account last
// opened a board anywhere. ACE is on 579, CBFW on 580.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Op = [method: string, args: unknown[]];

// `vi.hoisted` because `vi.mock` is lifted above the imports.
const db = vi.hoisted(() => {
  const calls: Array<{ table: string; ops: Op[] }> = [];
  // One answer per query, in order; `data` answers once the queue is empty.
  const state = { data: [] as unknown, queue: [] as unknown[] };
  function from(table: string) {
    const entry = { table, ops: [] as Op[] };
    calls.push(entry);
    const chain: object = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') {
            const data = state.queue.length > 0 ? state.queue.shift() : state.data;
            return (resolve: (v: unknown) => void) => resolve({ data, error: null });
          }
          return (...args: unknown[]) => {
            entry.ops.push([String(prop), args]);
            return chain;
          };
        },
      },
    );
    return chain;
  }
  return { calls, state, from };
});

vi.mock('../../lib/supabase', () => ({ supabase: { from: db.from } }));

import { fetchAllianceScoreBoard, fetchPlayerForceBoard } from './boards';

const opsOf = (table: string) =>
  db.calls.filter((call) => call.table === table).map((call) => call.ops);
const eqs = (table: string) =>
  opsOf(table)
    .flat()
    .filter(([method]) => method === 'eq')
    .map(([, args]) => args);

beforeEach(() => {
  db.calls.length = 0;
  db.state.data = [];
  db.state.queue = [];
});

describe('the Soul Stone board', () => {
  // A group board: one capture ranks every alliance in the season group, so
  // any account in the group can take it. Which group it is shows in the rows.

  it('finds the newest capture that ranks an alliance on the viewed server', async () => {
    db.state.queue = [[{ observation_id: 'obs-1' }], []];
    await fetchAllianceScoreBoard(579);
    const [find] = opsOf('alliance_season_score_snapshots');
    expect(find).toContainEqual(['eq', ['server_id', 579]]);
    expect(find).toContainEqual(['order', ['captured_at', { ascending: false }]]);
    expect(find).toContainEqual(['limit', [1]]);
  });

  it("then reads that whole capture, whichever server's account took it", async () => {
    db.state.queue = [
      [{ observation_id: 'obs-1' }],
      [alliance('a-584', 584), alliance('a-579', 579), alliance('a-586', 586)],
    ];
    const rows = await fetchAllianceScoreBoard(579);
    const [, read] = opsOf('alliance_season_score_snapshots');
    expect(read).toContainEqual(['eq', ['observation_id', 'obs-1']]);
    // Other servers' alliances are the rest of the group, not strays.
    expect(rows.map((row) => row.id)).toEqual(['a-584', 'a-579', 'a-586']);
  });

  it('never scopes by the collector label, which has been wrong', async () => {
    // On 2026-11-28 a push from another server's account arrived labelled 580.
    // The rows say which group a board is; the label only guesses.
    db.state.queue = [[{ observation_id: 'obs-1' }], [alliance('a-579', 579)]];
    await fetchAllianceScoreBoard(579);
    expect(eqs('alliance_season_score_snapshots').map(([column]) => column)).not.toContain(
      'collected_from_server_id',
    );
  });

  it('returns nothing when no capture ranks the server, rather than the nearest one', async () => {
    db.state.queue = [[]];
    expect(await fetchAllianceScoreBoard(579)).toEqual([]);
    expect(opsOf('alliance_season_score_snapshots')).toHaveLength(1);
  });
});

describe('the influence board', () => {
  // A server-local board, but its server_id is decoded from each uid, so a
  // player who migrated in still decodes to the server they came from. Naming
  // the server is not enough on its own here: the capture must also be one
  // taken on that server.

  it('asks for captures taken on the viewed server', async () => {
    await fetchPlayerForceBoard(579);
    expect(eqs('player_season_force_snapshots')).toContainEqual(['collected_from_server_id', 579]);
  });

  it('keeps only the newest capture of what that server sent', async () => {
    db.state.data = [
      player('new', 579, '2026-12-08T10:00:00+00:00'),
      player('old', 579, '2026-12-01T10:00:00+00:00'),
    ];
    const rows = await fetchPlayerForceBoard(579);
    expect(rows.map((row) => row.id)).toEqual(['new']);
  });

  it('passes over a capture labelled with the server but holding none of its players', async () => {
    // Another server's board under a 580 label names nobody on 580.
    db.state.data = [
      player('mislabelled', 581, '2026-12-08T10:00:00+00:00'),
      player('ours', 580, '2026-12-05T10:00:00+00:00'),
    ];
    const rows = await fetchPlayerForceBoard(580);
    expect(rows.map((row) => row.id)).toEqual(['ours']);
  });
});

function player(id: string, serverId: number, capturedAt: string) {
  return {
    snapshot_id: id,
    player_id: null,
    name: 'Mira',
    game_uid: 1,
    server_id: serverId,
    alliance_name: 'Ace',
    alliance_abbr: 'ACE',
    force: 9,
    rank: 1,
    captured_at: capturedAt,
  };
}

function alliance(id: string, serverId: number) {
  return {
    snapshot_id: id,
    alliance_id: null,
    alliance_external_id: id,
    alliance_name: 'Ace',
    alliance_abbr: 'ACE',
    server_id: serverId,
    score: 1,
    power: null,
    rank: 1,
    previous_rank: null,
    captured_at: '2026-12-08T10:00:00+00:00',
  };
}
