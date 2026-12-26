import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Season } from '../../lib/seasons';
import { StaleSaveError } from '../hive/hiveSafety';
import { type CapturePlan, copyPlan, defaultSeason } from './data';
import type { Draft } from './draft';

const db = vi.hoisted(() => ({
  insert: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: () => ({
      insert: (row: unknown) => ({ select: () => ({ single: () => db.insert(row) }) }),
    }),
    rpc: db.rpc,
  },
}));

const NOW = new Date('2027-02-01T12:00:00Z');

function season(id: number, startsAt: string | null, endsAt: string | null = null): Season {
  return { id, name: `Season ${id}`, startsAt, endsAt, buildings: [] };
}

function plan(seasonId: number, deletedAt: string | null = null): CapturePlan {
  return {
    planId: `p${seasonId}`,
    name: 'A plan',
    seasonId,
    camp: 1,
    isLive: false,
    version: 1,
    editedAt: '2027-01-01T00:00:00Z',
    editedByName: null,
    deletedAt,
  };
}

describe('defaultSeason', () => {
  const running = season(4, '2027-01-04T02:00:00Z');
  const next = season(5, '2027-04-05T02:00:00Z');
  const later = season(6, '2027-07-05T02:00:00Z');

  it('offers the running season when a kept plan belongs to it', () => {
    expect(defaultSeason([running, next], [plan(4)], NOW)?.id).toBe(4);
  });

  it('offers the nearest coming season when the running one has no plan', () => {
    expect(defaultSeason([later, running, next], [plan(5)], NOW)?.id).toBe(5);
  });

  it('does not count a deleted plan', () => {
    expect(defaultSeason([running, next], [plan(4, '2027-01-20T00:00:00Z')], NOW)?.id).toBe(5);
  });

  it('does not offer a season that has ended as the running one', () => {
    const ended = season(4, '2027-01-04T02:00:00Z', '2027-01-25T02:00:00Z');
    expect(defaultSeason([ended, next], [plan(4)], NOW)?.id).toBe(5);
  });

  it('is null with neither, even though a season is running', () => {
    expect(defaultSeason([running, season(5, null)], [], NOW)).toBeNull();
  });
});

describe('copyPlan', () => {
  const source: Draft = {
    name: 'Old name',
    seasonId: 5,
    camp: 3,
    steps: [{ siteId: 7, day: 1, takenBy: 'us', groups: ['A'], people: ['p1'] }],
    groupOf: new Map([['p1', 'B']]),
  };

  beforeEach(() => {
    db.insert.mockReset().mockResolvedValue({ data: { plan_id: 'new' }, error: null });
    db.rpc.mockReset().mockResolvedValue({ data: { version: 2 }, error: null });
  });

  it('creates a plan, then saves the source into it at version 1', async () => {
    await expect(copyPlan(source, 'Copy')).resolves.toBe('new');
    expect(db.insert).toHaveBeenCalledWith({ name: 'Copy', season_id: 5, camp: 3 });
    expect(db.rpc).toHaveBeenCalledWith('save_capture_plan', {
      p_plan_id: 'new',
      p_version: 1,
      p_name: 'Copy',
      p_season_id: 5,
      p_camp: 3,
      p_steps: [{ day: 1, site_id: 7, taken_by: 'us', groups: ['A'], people: ['p1'] }],
      p_members: [{ player_id: 'p1', group: 'B' }],
    });
  });

  it('deletes the new plan and reports the save error when the save fails', async () => {
    db.rpc
      .mockResolvedValueOnce({ data: null, error: { code: 'PT409', message: 'moved on' } })
      .mockResolvedValueOnce({ error: null });
    await expect(copyPlan(source, 'Copy')).rejects.toBeInstanceOf(StaleSaveError);
    expect(db.rpc).toHaveBeenLastCalledWith('delete_capture_plan', { p_plan_id: 'new' });
  });

  it('still reports the save error when the cleanup fails too', async () => {
    db.rpc
      .mockResolvedValueOnce({ data: null, error: { message: 'the save failed' } })
      .mockResolvedValueOnce({ error: { message: 'the cleanup failed' } });
    await expect(copyPlan(source, 'Copy')).rejects.toThrow('the save failed');
    expect(db.rpc).toHaveBeenCalledTimes(2);
  });
});
