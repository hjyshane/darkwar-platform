import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchWarStarts, startLabel, utcHour, warStartsFrom } from './warStarts';

const { rpc, from, select, gte } = vi.hoisted(() => {
  const gte = vi.fn();
  const select = vi.fn(() => ({ gte }));
  const from = vi.fn(() => ({ select }));
  return { rpc: vi.fn(), from, select, gte };
});
vi.mock('../../lib/supabase', () => ({ supabase: { rpc, from } }));

const at = (iso: string) => ({ started_at: iso });

describe('warStartsFrom', () => {
  it("offers every start seen lately and opens on this alliance's last war", () => {
    // CBFW's two wars, newest first, and the season group's 12-08 battles.
    const ours = [at('2026-12-08T04:00:00+00:00'), at('2026-12-01T13:00:00+00:00')];
    const lately = [
      at('2026-12-08T22:00:00Z'),
      at('2026-12-08T13:00:00Z'),
      at('2026-12-08T13:00:00Z'),
      at('2026-12-08T04:00:00Z'),
    ];
    expect(warStartsFrom(ours, lately)).toEqual({ starts: [4, 13, 22], last: 4 });
  });

  it("adds this alliance's last start when it is older than the rest", () => {
    expect(warStartsFrom([at('2026-10-06T09:00:00Z')], [at('2026-12-08T13:00:00Z')])).toEqual({
      starts: [9, 13],
      last: 9,
    });
  });

  it('has no last war when none of ours is recorded, and no starts with nothing at all', () => {
    expect(warStartsFrom([], [at('2026-12-08T22:00:00Z')])).toEqual({ starts: [22], last: null });
    expect(warStartsFrom([], [])).toEqual({ starts: [], last: null });
  });

  it('reads the hour in UTC whatever the offset written', () => {
    expect(utcHour('2026-12-08T13:00:00+09:00')).toBe(4);
    expect(utcHour('2026-12-08T23:30:00-01:00')).toBe(0);
  });

  it('writes a start as a clock time', () => {
    expect([startLabel(4), startLabel(13), startLabel(0)]).toEqual(['04:00', '13:00', '00:00']);
  });
});

describe('fetchWarStarts', () => {
  beforeEach(() => {
    rpc.mockReset();
    gte.mockReset();
    from.mockClear();
    select.mockClear();
  });

  it('reads our wars and every war of the last four weeks', async () => {
    rpc.mockResolvedValue({ data: [at('2026-12-08T04:00:00Z')], error: null });
    gte.mockResolvedValue({ data: [at('2026-12-08T13:00:00Z')], error: null });
    await expect(fetchWarStarts(new Date('2026-12-11T02:00:00Z'))).resolves.toEqual({
      starts: [4, 13],
      last: 4,
    });
    expect(rpc).toHaveBeenCalledWith('furnace_fury_war_history');
    expect(from).toHaveBeenCalledWith('furnace_fury_wars');
    expect(select).toHaveBeenCalledWith('started_at');
    expect(gte).toHaveBeenCalledWith('started_at', '2026-11-12T02:00:00.000Z');
  });

  it('throws what the database said', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'no such function' } });
    gte.mockResolvedValue({ data: [], error: null });
    await expect(fetchWarStarts(new Date())).rejects.toThrow(
      'war history query failed: no such function',
    );
    rpc.mockResolvedValue({ data: [], error: null });
    gte.mockResolvedValue({ data: null, error: { message: 'denied' } });
    await expect(fetchWarStarts(new Date())).rejects.toThrow('war times query failed: denied');
  });
});
