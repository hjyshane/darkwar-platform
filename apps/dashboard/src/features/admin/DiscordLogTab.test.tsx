// Settings › Operations › Discord, Log tab: what was queued, filtered by
// status, message and channel, searched and sorted here.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ outbox: [] as Record<string, unknown>[] }));

vi.mock('../../lib/supabase', () => {
  const from = (table: string) => {
    const rows = table === 'notification_outbox' ? mock.outbox : [];
    const query = Promise.resolve({ data: rows, error: null }) as Promise<unknown> &
      Record<string, unknown>;
    query.select = () => query;
    query.order = () => query;
    query.limit = () => query;
    return query;
  };
  return { supabase: { from, rpc: () => Promise.resolve({ data: null, error: null }) } };
});
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({ active: { alliance_id: 'a1' }, alliances: [], switchTo: () => {} }),
}));

import { DiscordLogTab } from './DiscordLogTab';

const row = (id: number, over: Record<string, unknown>) => ({
  notification_id: id,
  event: 'departures',
  channel: 'reports',
  language: null,
  title: `Message ${id}`,
  created_at: `2026-12-2${id}T10:00:00Z`,
  delivered_at: `2026-12-2${id}T10:01:00Z`,
  attempts: 1,
  last_error: null,
  ...over,
});

function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DiscordLogTab />
    </QueryClientProvider>,
  );
}

const titles = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((tr) => tr.querySelector('td')?.firstChild?.textContent);

beforeEach(() => {
  mock.outbox = [
    row(1, {}),
    row(2, {
      event: 'notices',
      channel: 'news',
      delivered_at: null,
      attempts: 3,
      last_error: 'HTTP 404',
    }),
    row(3, { delivered_at: null, attempts: 0 }),
  ];
});

describe('the Log tab', () => {
  it('lists the newest first', async () => {
    draw();
    await screen.findByText('Message 1');
    expect(titles()).toEqual(['Message 3', 'Message 2', 'Message 1']);
  });

  it('filters by status: failed is undelivered with an error, waiting is undelivered without', async () => {
    draw();
    await screen.findByText('Message 1');
    fireEvent.click(screen.getByRole('button', { name: 'Failed' }));
    expect(titles()).toEqual(['Message 2']);
    fireEvent.click(screen.getByRole('button', { name: 'Failed' }));
    fireEvent.click(screen.getByRole('button', { name: 'Waiting' }));
    expect(titles()).toEqual(['Message 3']);
  });

  it('filters by channel and searches the errors', async () => {
    draw();
    await screen.findByText('Message 1');
    fireEvent.click(screen.getByLabelText('Channel'));
    fireEvent.click(screen.getByRole('option', { name: 'news' }));
    expect(titles()).toEqual(['Message 2']);
    fireEvent.click(screen.getByLabelText('Channel'));
    fireEvent.click(screen.getByRole('option', { name: 'Every channel' }));
    fireEvent.change(screen.getByPlaceholderText('Search the log'), { target: { value: '404' } });
    expect(titles()).toEqual(['Message 2']);
  });

  it('says each copy’s language, and filters by it (0468)', async () => {
    mock.outbox = [row(1, {}), row(2, { language: 'ko', channel: 'alerts-ko' })];
    draw();
    await screen.findByText('Message 1');
    expect(screen.getAllByRole('row')[1]?.textContent).toContain('한국어');
    fireEvent.click(screen.getByLabelText('Language'));
    fireEvent.click(screen.getByRole('option', { name: 'English' }));
    expect(titles()).toEqual(['Message 1']);
    fireEvent.click(screen.getByLabelText('Language'));
    fireEvent.click(screen.getByRole('option', { name: '한국어' }));
    expect(titles()).toEqual(['Message 2']);
  });

  it('sorts by a column', async () => {
    draw();
    await screen.findByText('Message 1');
    // A number column starts with the largest, as every table here does.
    fireEvent.click(screen.getByRole('button', { name: /^Tries/ }));
    expect(titles()).toEqual(['Message 2', 'Message 1', 'Message 3']);
    fireEvent.click(screen.getByRole('button', { name: /^Tries/ }));
    expect(titles()).toEqual(['Message 3', 'Message 1', 'Message 2']);
  });
});
