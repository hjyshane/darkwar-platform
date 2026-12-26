// Switching the alliance in the header asks first while an editor holds unsaved
// edits, with the question that leaving the page asks.
//
// The switch changes no address, so nothing the leave guard listened to fired.
// The capture plan editor was unmounted with its draft; the guide and notice
// editors kept the words on screen, but as edits to a post the new alliance
// does not have. The pages are the real ones, behind the real header buttons,
// so a page that stops using the shared guard fails here.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AllianceSwitcher } from '../src/components/AllianceSwitcher';
import { CapturePlanPage } from '../src/features/capturePlan/CapturePlanPage';
import { GuideEditPage } from '../src/features/guides/GuideEditPage';
import { NoticeEditPage } from '../src/features/notices/NoticeEditPage';
import { getActiveAlliance, setActiveAlliance } from '../src/lib/activeAlliance';
import { useLeaveGuard } from '../src/lib/useLeaveGuard';
import { useActiveAlliance } from '../src/lib/useMyAlliances';

const HOME = '00000000-0000-4000-8000-00000000c001';
const OTHER = '00000000-0000-4000-8000-00000000a001';
const POST = '00000000-0000-4000-8000-00000000e001';
const QUESTION = 'Leave without saving? What you changed here will be lost.';

const alliance = (id: string, code: string) => ({
  alliance_id: id,
  name: `Alliance ${code}`,
  code,
  server_id: 580,
  role: 'admin',
});
const ALLIANCES = [alliance(HOME, 'HOME'), alliance(OTHER, 'OTHER')];

vi.mock('../src/lib/supabase', async () => {
  const { getActiveAlliance: viewed } = await import('../src/lib/activeAlliance');
  const post = {
    guide_id: '00000000-0000-4000-8000-00000000e001',
    announcement_id: '00000000-0000-4000-8000-00000000e001',
    title: 'Stored title',
    body: 'Stored body',
    category_id: null,
    pinned: false,
    starts_at: null,
    ends_at: null,
    visibility: 'member',
    published_at: '2026-12-01T00:00:00Z',
    channels: null,
  };
  const chain = () => {
    const self: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'order', 'in', 'is', 'or', 'range', 'limit']) {
      self[name] = () => self;
    }
    // Scoped as 0194 scopes it: the other alliance has no such post.
    self.maybeSingle = async () => ({
      data: viewed() === '00000000-0000-4000-8000-00000000c001' ? post : null,
      error: null,
    });
    // biome-ignore lint/suspicious/noThenProperty: a query builder is a thenable.
    self.then = (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(ok, bad);
    return self;
  };
  return { supabase: { from: chain, rpc: async () => ({ data: ALLIANCES, error: null }) } };
});
vi.mock('../src/lib/useSession', () => ({
  useSession: () => ({ data: { userId: 'u-1', role: 'admin', email: null, playerId: null } }),
}));
vi.mock('../src/lib/permissions', async (original) => ({
  ...(await original<typeof import('../src/lib/permissions')>()),
  usePermissions: () => ({ data: { capabilities: [], grants: [] } }),
  isAllowed: () => true,
}));
vi.mock('../src/lib/seasons', async (original) => ({
  ...(await original<typeof import('../src/lib/seasons')>()),
  useSeasons: () => ({ data: [], isPending: false, error: null }),
}));
vi.mock('../src/features/hive/hiveFormations', () => ({
  useAssignableMembers: () => ({ data: [], error: null }),
}));
vi.mock('../src/features/capturePlan/data', async (original) => {
  const plan = {
    planId: 'one',
    name: 'Stored title',
    seasonId: 5,
    camp: 1,
    isLive: true,
    version: 1,
    editedAt: '2026-12-20T00:00:00Z',
    editedByName: null,
    deletedAt: null,
  };
  const detail = {
    version: 1,
    draft: { name: 'Stored title', seasonId: 5, camp: 1, steps: [], groupOf: new Map() },
    names: new Map(),
  };
  return {
    ...(await original<typeof import('../src/features/capturePlan/data')>()),
    usePlans: (allianceId: string | null) => ({
      data: allianceId === '00000000-0000-4000-8000-00000000c001' ? [plan] : [],
      isPending: false,
      error: null,
    }),
    usePlanDetail: (planId: string | null) => ({
      data: planId === null ? undefined : detail,
      isPending: false,
      error: null,
    }),
  };
});

function Header() {
  const { alliances, active, switchTo } = useActiveAlliance();
  return (
    <AllianceSwitcher
      alliances={alliances}
      activeId={active?.alliance_id ?? null}
      onSwitch={switchTo}
    />
  );
}

function open(page: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['my-alliances', 'u-1'], ALLIANCES);
  const refetch = vi.spyOn(client, 'invalidateQueries');
  const view = (shown: ReactNode) => (
    <QueryClientProvider client={client}>
      <Header />
      {shown}
    </QueryClientProvider>
  );
  const { rerender } = render(view(page));
  return { refetch, show: (shown: ReactNode) => rerender(view(shown)) };
}

const pressed = (code: string) =>
  screen.getByRole('button', { name: code }).getAttribute('aria-pressed');
/** Click it, and let whatever the switch refetches land. */
const switchTo = (code: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name: code }));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

beforeEach(() => {
  setActiveAlliance(HOME);
  window.history.replaceState(null, '', '#/editor');
});
afterEach(() => {
  cleanup();
  setActiveAlliance(null);
  vi.restoreAllMocks();
});

/** An editor with nothing of its own about alliances. */
function Editor() {
  const [text, setText] = useState('');
  useLeaveGuard(text !== '', QUESTION);
  return <input aria-label="Text" onChange={(e) => setText(e.target.value)} value={text} />;
}
const type = (value: string) =>
  fireEvent.change(screen.getByLabelText('Text'), { target: { value } });

describe('switching the alliance over an editor', () => {
  test('no: the alliance, the page and the edits stay', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { refetch } = open(<Editor />);
    type('Half a post');
    await switchTo('OTHER');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(QUESTION);
    expect(getActiveAlliance()).toBe(HOME);
    expect(pressed('HOME')).toBe('true');
    expect(window.location.hash).toBe('#/editor');
    expect(screen.getByDisplayValue('Half a post')).toBeTruthy();
    expect(refetch).not.toHaveBeenCalled();
  });

  test('yes: it switches, asked once', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { refetch } = open(<Editor />);
    type('Half a post');
    await switchTo('OTHER');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(getActiveAlliance()).toBe(OTHER);
    expect(pressed('OTHER')).toBe('true');
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  test('a yes covers one switch: edits still there are asked about again', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    open(<Editor />);
    type('Half a post');
    await switchTo('OTHER');
    confirm.mockReturnValue(false);
    await switchTo('HOME');
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(getActiveAlliance()).toBe(OTHER);
  });

  test('nothing unsaved: it switches without a question', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    open(<Editor />);
    type('Half a post');
    type('');
    await switchTo('OTHER');
    expect(confirm).not.toHaveBeenCalled();
    expect(getActiveAlliance()).toBe(OTHER);
  });

  test('the alliance already on screen is no switch, so no question', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    open(<Editor />);
    type('Half a post');
    await switchTo('HOME');
    expect(confirm).not.toHaveBeenCalled();
  });

  test('an editor that has closed asks nothing', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { show } = open(<Editor />);
    type('Half a post');
    show(null);
    await switchTo('OTHER');
    expect(confirm).not.toHaveBeenCalled();
    expect(getActiveAlliance()).toBe(OTHER);
  });
});

describe.each([
  ['guide', () => <GuideEditPage guideId={POST} />],
  ['notice', () => <NoticeEditPage noticeId={POST} />],
  ['capture plan', () => <CapturePlanPage />],
])('the %s editor', (_, page) => {
  test('asks before the switch, and a no keeps the edits', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    open(page());
    fireEvent.change(await screen.findByDisplayValue('Stored title'), {
      target: { value: 'Edited title' },
    });
    await switchTo('OTHER');
    expect(screen.queryByDisplayValue('Edited title')).not.toBeNull();
    expect(getActiveAlliance()).toBe(HOME);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(QUESTION);
  });

  test('switches without a question when nothing was edited', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    open(page());
    await screen.findByDisplayValue('Stored title');
    await switchTo('OTHER');
    expect(confirm).not.toHaveBeenCalled();
    expect(getActiveAlliance()).toBe(OTHER);
  });
});
