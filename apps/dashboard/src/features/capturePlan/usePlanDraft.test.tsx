// What the draft hook promises its readers that no screen shows: stable arrays
// for the memoised checks, and edits that never write over a landed save.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlanDetail } from './data';
import type { Draft } from './draft';
import { usePlanDraft } from './usePlanDraft';

const mocks = vi.hoisted(() => ({ savePlan: vi.fn() }));
vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  savePlan: mocks.savePlan,
}));

afterEach(cleanup);

const detailWith = (people: string[]): PlanDetail => ({
  version: 1,
  draft: {
    name: 'Opening',
    seasonId: 5,
    camp: 1,
    steps: [{ siteId: 1046, day: 1, takenBy: 'us', groups: [], people }],
    groupOf: new Map(),
  },
  names: new Map(),
});

const rename = (name: string) => (draft: Draft) => ({ ...draft, name });

function hook(detail: PlanDetail) {
  const client = new QueryClient();
  const rosterIds = new Set(['p1']);
  return renderHook(() => usePlanDraft({ planId: 'one', detail, rosterIds, readOnly: false }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

describe('usePlanDraft', () => {
  it.each([
    ['nobody has left', ['p1']],
    ['somebody has left', ['p1', 'gone']],
  ])('keeps the same steps and groups through name edits when %s', (_, people) => {
    const { result } = hook(detailWith(people));
    const { steps, groupOf } = result.current.draft as Draft;
    for (const name of ['O', 'Op', 'Ope', 'Open']) {
      act(() => result.current.change(rename(name)));
      expect(result.current.draft?.name).toBe(name);
      expect(result.current.draft?.steps).toBe(steps);
      expect(result.current.draft?.groupOf).toBe(groupOf);
    }
  });

  it.each(['change', 'undo'] as const)(
    'does not put the old version back on a %s made before the screen caught up',
    async (action) => {
      let land: (version: number) => void = () => {};
      mocks.savePlan.mockReturnValue(
        new Promise((resolve) => {
          land = resolve;
        }),
      );
      const { result } = hook(detailWith([]));
      act(() => result.current.change(rename('Sent')));
      await act(async () => {
        result.current.save.mutate({ version: 1, draft: result.current.draft as Draft });
      });
      // A handler from before the save landed, as an event ahead of the next render has.
      const before = result.current;
      await act(async () => land(2));
      await act(async () => {
        if (action === 'change') before.change(rename('Later'));
        else before.undo();
      });
      expect(result.current.version).toBe(2);
      expect(result.current.conflict).toBe(false);
    },
  );
});
