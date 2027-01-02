import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NavItem } from '../../lib/shellNav';
import { CommandPalette } from './CommandPalette';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../lib/supabase', () => ({
  supabase: { rpc: (...args: unknown[]) => rpc(...args) },
}));

const ITEMS = [
  { key: 'home', href: '#/home', label: 'Home', icon: 'overview', current: false },
  { key: 'rankings', href: '#/rankings', label: 'Rankings', icon: 'rankings', current: false },
] as NavItem[];

const MIRA = {
  kind: 'player',
  id: '11111111-1111-4111-8111-111111111101',
  server_id: 580,
  name: 'Mira',
  code: 'CBFW',
  matched: null,
  power: 1_234_000,
  rank: 0,
};
const SHANE = {
  kind: 'player',
  id: '11111111-1111-4111-8111-111111111103',
  server_id: 581,
  name: 'Shane',
  code: null,
  matched: 'Mirage',
  power: null,
  rank: 3,
};
const MIRADOR = {
  kind: 'alliance',
  id: '22222222-2222-4222-8222-222222222209',
  server_id: 582,
  name: 'Mirador',
  code: 'MRD',
  matched: null,
  power: 4_100_000_000,
  rank: 1,
};

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function open(findsPeople: boolean) {
  const onClose = vi.fn();
  render(<CommandPalette findsPeople={findsPeople} items={ITEMS} onClose={onClose} open />, {
    wrapper,
  });
  return { onClose, box: screen.getByRole('textbox') };
}

/** Longer than the box waits for typing to stop. */
const pause = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 300)));

beforeEach(() => {
  rpc.mockReset();
  window.location.hash = '';
});
afterEach(cleanup);

describe('calculator shortcuts in Ctrl K', () => {
  const cost: NavItem = {
    key: 'calc > cost',
    href: '#/calculator',
    label: 'Calculator › Upgrade cost',
    icon: 'calculator',
    current: false,
  };

  it.each([
    ['칩', 'kind=chip'],
    ['  펫 스킬 ', 'kind=pet&training=1'],
    ['Pet Skill', 'kind=pet&training=1'],
    ['전용무기', 'kind=exclusive'],
    ['exclusive weapon', 'kind=exclusive'],
    ['차량 장비', 'kind=vehicle_part'],
    ['Pet breakthrough', 'kind=pet&skill=1'],
  ])('opens the exact tool for %s', (query, params) => {
    render(<CommandPalette items={[cost]} onClose={vi.fn()} open />, { wrapper });
    expect(screen.getAllByRole('link')).toHaveLength(1);
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: query } });
    const href = `#/calculator?${params}`;
    expect(screen.getByRole('link').getAttribute('href')).toBe(href);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(window.location.hash).toBe(href);
  });

  it('does not expose shortcuts when another tab is visible but Upgrade cost is hidden', () => {
    const time = { ...cost, href: '#/calculator/wait', key: 'wait', label: 'Resource wait time' };
    render(<CommandPalette items={[time]} onClose={vi.fn()} open />, { wrapper });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '칩' } });
    expect(screen.queryByRole('link')).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('planning tools in screen search', () => {
  it.each([
    ['VS', '#/event-guide', '#/event-guide?vs=1'],
    ['결투', '#/event-guide', '#/event-guide?vs=1'],
    ['VS 자원 최적화', '#/event-guide', '#/event-guide?vs=1'],
    ['자원 플래너', '#/planner', '#/planner?timeline=1'],
    ['자원 준비 일정', '#/planner', '#/planner?timeline=1'],
    ['단조', '#/calculator/t11', '#/calculator/t11'],
  ])(
    'only offers %s for the visible parent and consumes Enter once',
    (query, parent, destination) => {
      const item: NavItem = {
        label: 'Tools',
        icon: 'calculator',
        current: false,
        href: parent,
        key: parent,
      };
      const onClose = vi.fn();
      const panel = (hidden: boolean) => (
        <CommandPalette items={[{ ...item, hidden }]} onClose={onClose} open />
      );
      const { rerender } = render(panel(true), { wrapper });
      const box = screen.getByRole('textbox');
      fireEvent.change(box, { target: { value: query } });
      expect(screen.queryByRole('link')).toBeNull();
      rerender(panel(false));
      expect(screen.getByRole('link').getAttribute('href')).toBe(destination);
      expect(fireEvent.keyDown(box, { key: 'Enter', isComposing: true })).toBe(true);
      expect(onClose).not.toHaveBeenCalled();
      expect(fireEvent.keyDown(box, { key: 'Enter' })).toBe(false);
      expect(window.location.hash).toBe(destination);
      expect(onClose).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps the keyboard selection in view while typing stays in the input', () => {
    const { box } = open(false);
    const links = screen.getAllByRole('link');
    const reveal = vi.fn();
    for (const link of links) link.scrollIntoView = reveal;
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(reveal).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    expect(links[1]?.getAttribute('aria-current')).toBe('true');
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    expect(reveal).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(box);
  });
});

describe('Ctrl K for a community account', () => {
  it('says screens, finds screens, and never asks for people', async () => {
    const { box } = open(false);
    expect(box.getAttribute('placeholder')).toBe('Go to a screen');
    fireEvent.change(box, { target: { value: 'mira' } });
    expect(await screen.findByText('No screen by that name.')).toBeTruthy();
    await pause();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('Ctrl K for a member', () => {
  it('finds players and alliances under their own headings', async () => {
    rpc.mockResolvedValue({ data: [MIRA, SHANE, MIRADOR], error: null });
    const { box } = open(true);
    expect(box.getAttribute('placeholder')).toBe('Find a screen, player or alliance');
    fireEvent.change(box, { target: { value: ' mira ' } });

    expect(await screen.findByText('Players')).toBeTruthy();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('find_players_and_alliances', { p_query: 'mira' });
    expect(screen.getByText('Alliances')).toBeTruthy();

    const mira = screen.getByRole('link', { name: /Mira\s*#580/ });
    expect(mira.getAttribute('href')).toBe(`#/player/${MIRA.id}`);
    // The last known alliance's tag and the power, the way the game writes it.
    expect(mira.textContent).toContain('#580 · [CBFW] · 1.2M');
    // Found by a past name: it says which.
    expect(screen.getByRole('link', { name: /Shane/ }).textContent).toContain('formerly Mirage');
    const alliance = screen.getByRole('link', { name: /\[MRD\] Mirador/ });
    expect(alliance.getAttribute('href')).toBe(`#/alliance/${MIRADOR.id}`);
    expect(alliance.textContent).toContain('#582 · 4.1G');
  });

  it('walks screens, then players, then alliances with the arrow keys', async () => {
    rpc.mockResolvedValue({ data: [MIRADOR, MIRA], error: null });
    const { box, onClose } = open(true);
    fireEvent.change(box, { target: { value: 'mira' } });
    await screen.findByText('Players');
    // No screen matches "mira": the player comes first though it was sent last.
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(window.location.hash).toBe(`#/alliance/${MIRADOR.id}`);
    expect(onClose).toHaveBeenCalled();
  });

  it('still selects the first answer when an arrow was pressed before any arrived', async () => {
    let answer: (value: unknown) => void = () => {};
    rpc.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { box } = open(true);
    fireEvent.change(box, { target: { value: 'mira' } });
    // Nothing on the list yet: no screen matches and the players are not back.
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    await pause();
    await act(async () => answer({ data: [MIRA, MIRADOR], error: null }));
    await screen.findByText('Players');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(window.location.hash).toBe(`#/player/${MIRA.id}`);
  });

  it('leaves Enter to an input method that is still composing', async () => {
    rpc.mockResolvedValue({ data: [MIRA], error: null });
    const { box, onClose } = open(true);
    fireEvent.change(box, { target: { value: '미라' } });
    await screen.findByText('Players');
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(window.location.hash).toBe(`#/player/${MIRA.id}`);
  });

  it('says that two letters find no player, but not for two Hangul characters', async () => {
    rpc.mockResolvedValue({ data: [MIRADOR], error: null });
    const { box } = open(true);
    fireEvent.change(box, { target: { value: 'mr' } });
    expect(await screen.findByText('Type three letters to find a player.')).toBeTruthy();
    fireEvent.change(box, { target: { value: '미라' } });
    await screen.findByText('Alliances');
    await pause();
    expect(screen.queryByText('Type three letters to find a player.')).toBeNull();
  });

  it('asks nothing for one character', async () => {
    const { box } = open(true);
    fireEvent.change(box, { target: { value: 'm' } });
    await pause();
    expect(rpc).not.toHaveBeenCalled();
    expect(screen.queryByText('Searching…')).toBeNull();
  });

  it('says so quietly when the search fails, and still offers the screens', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    const { box } = open(true);
    fireEvent.change(box, { target: { value: 'rank' } });
    expect(await screen.findByText('Players and alliances could not be searched.')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Rankings/ })).toBeTruthy();
  });

  it('says nothing was found when nothing was', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    const { box } = open(true);
    fireEvent.change(box, { target: { value: 'zzzz' } });
    expect(await screen.findByText('Nothing by that name.')).toBeTruthy();
  });
});

describe('the keyboard in Ctrl K', () => {
  it('stays inside, says which row is chosen, and closes from any row', () => {
    const { onClose, box } = open(false);
    const rankings = screen.getByRole('link', { name: 'Rankings' });
    expect(screen.getByRole('dialog').getAttribute('aria-modal')).toBe('true');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(box.getAttribute('aria-activedescendant')).toBe(rankings.id);

    // Round at both ends.
    fireEvent.keyDown(box, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(rankings);
    fireEvent.keyDown(rankings, { key: 'Tab' });
    expect(document.activeElement).toBe(box);

    rankings.focus();
    fireEvent.keyDown(rankings, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('gives the focus back to what opened it', () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    open(false);
    expect(document.activeElement).not.toBe(opener);
    cleanup();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});
