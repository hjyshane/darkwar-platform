import { describe, expect, it } from 'vitest';
import { filterByServer, resolveServer, serverCounts } from '../src/lib/serverFilter';

describe('server filter', () => {
  const rows = [{ server_id: 586 }, { server_id: 577 }, { server_id: 586 }];
  it('lists every server present, numerically, with counts', () => {
    expect(serverCounts(rows)).toEqual([
      { id: 577, count: 1 },
      { id: 586, count: 2 },
    ]);
  });
  it('falls back to all when the chosen server is not shown', () => {
    const servers = serverCounts(rows);
    expect(resolveServer(servers, 586)).toBe(586);
    expect(resolveServer(servers, 999)).toBeNull();
    expect(filterByServer(rows, 586)).toHaveLength(2);
    expect(filterByServer(rows, null)).toHaveLength(3);
  });
});
