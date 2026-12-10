// The two season rankings, against a supabase stand-in that records the chain:
// each board must be read from captures taken on the viewed alliance's server,
// never from whichever account last opened it anywhere.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Op = [method: string, args: unknown[]];

// `vi.hoisted` because `vi.mock` is lifted above the imports.
const db = vi.hoisted(() => {
  const calls: Array<{ table: string; ops: Op[] }> = [];
  const state = { data: [] as unknown };
  function from(table: string) {
    const entry = { table, ops: [] as Op[] };
    calls.push(entry);
    const chain: object = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') {
            return (resolve: (v: unknown) => void) => resolve({ data: state.data, error: null });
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

const eqs = (table: string) =>
  db.calls
    .filter((call) => call.table === table)
    .flatMap((call) => call.ops)
    .filter(([method]) => method === 'eq')
    .map(([, args]) => args);

beforeEach(() => {
  db.calls.length = 0;
  db.state.data = [];
});

describe('season rankings are read from the viewed server', () => {
  it('asks for the Soul Stone board captured on that server', async () => {
    await fetchAllianceScoreBoard(629);
    expect(eqs('alliance_season_score_snapshots')).toContainEqual([
      'collected_from_server_id',
      629,
    ]);
  });

  it('asks for the influence board captured on that server', async () => {
    await fetchPlayerForceBoard(580);
    expect(eqs('player_season_force_snapshots')).toContainEqual(['collected_from_server_id', 580]);
  });

  it('still keeps only the newest capture of what that server sent', async () => {
    db.state.data = [
      player('new', 629, '2026-12-08T10:00:00+00:00'),
      player('old', 629, '2026-12-01T10:00:00+00:00'),
    ];
    const rows = await fetchPlayerForceBoard(629);
    expect(rows.map((row) => row.id)).toEqual(['new']);
  });

  it('passes over a capture labelled with the server but holding none of its subjects', async () => {
    // The label is the collector's guess at which server a connection logged
    // into, and it has been wrong: on 2026-11-28 a push labelled 580 came from
    // a 629 account. A 629 board under a 580 label names nobody on 580.
    db.state.data = [
      player('mislabelled', 629, '2026-12-08T10:00:00+00:00'),
      player('ours', 580, '2026-12-05T10:00:00+00:00'),
    ];
    const rows = await fetchPlayerForceBoard(580);
    expect(rows.map((row) => row.id)).toEqual(['ours']);
  });

  it('keeps a group board that names other servers as long as it names this one', async () => {
    // The alliance board is the whole season group: 580's capture lists 586
    // and 588 too, and that is the board, not a stray.
    db.state.data = [
      alliance('a-586', 586, '2026-12-08T10:00:00+00:00'),
      alliance('a-580', 580, '2026-12-08T10:00:00+00:00'),
      alliance('a-588', 588, '2026-12-08T10:00:00+00:00'),
    ];
    const rows = await fetchAllianceScoreBoard(580);
    expect(rows.map((row) => row.id)).toEqual(['a-586', 'a-580', 'a-588']);
  });

  it('returns nothing when no capture names the server, rather than the nearest one', async () => {
    db.state.data = [alliance('elsewhere', 629, '2026-12-08T10:00:00+00:00')];
    expect(await fetchAllianceScoreBoard(580)).toEqual([]);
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

function alliance(id: string, serverId: number, capturedAt: string) {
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
    captured_at: capturedAt,
  };
}
