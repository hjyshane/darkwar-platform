import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PingChoice } from './ping';

const mock = vi.hoisted(() => ({ directory: null as Record<string, unknown> | null }));
vi.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: (name: string) =>
      Promise.resolve({ data: name === 'discord_directory' ? mock.directory : null, error: null }),
  },
}));
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({ active: { alliance_id: 'a1' }, alliances: [], switchTo: () => {} }),
}));

import { PingPicker } from './PingPicker';

let last: PingChoice | null = null;

function Harness() {
  const [value, setValue] = useState<PingChoice>({ mode: 'role', role: '' });
  last = value;
  return <PingPicker onChange={setValue} value={value} />;
}

function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  last = null;
  mock.directory = {
    bot: true,
    guild: { id: '411000000000000100', name: 'CBFW Discord' },
    roles: [{ id: '411000000000000301', name: 'R4', color: 0, position: 3, managed: false }],
    channels: [],
    webhooks: {},
    problem: null,
    error: null,
    asked_at: new Date().toISOString(),
    read_at: new Date().toISOString(),
    pending: false,
    invite_url: null,
    creates: [],
  };
});

describe('PingPicker', () => {
  it('offers the server’s roles by name, and stores the ID', async () => {
    draw();
    fireEvent.click(await screen.findByLabelText('Role'));
    fireEvent.click(screen.getByRole('option', { name: '@R4' }));
    expect(last).toEqual({ mode: 'role', role: '411000000000000301' });
  });

  it('keeps the ID box for a role the bot cannot list', async () => {
    draw();
    fireEvent.click(await screen.findByRole('button', { name: 'Type a role ID instead' }));
    expect(screen.getByLabelText('Role ID')).toBeTruthy();
  });

  it('without a read server, is the ID box it always was', async () => {
    mock.directory = null;
    draw();
    expect(await screen.findByLabelText('Role ID')).toBeTruthy();
  });
});
