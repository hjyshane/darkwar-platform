import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PushAlertSetting } from './PushAlertSetting';

const api = vi.hoisted(() => ({
  pushSupport: vi.fn(),
  fetchPushStatus: vi.fn(),
  enablePush: vi.fn(),
  disablePush: vi.fn(),
  testPush: vi.fn(),
}));
vi.mock('./push', async (actual) => ({ ...(await actual<typeof import('./push')>()), ...api }));
vi.mock('../../lib/useSession', () => ({ useSession: () => ({ data: { userId: 'u1' } }) }));

const OFF = {
  on: false,
  last_error: null,
  characters: [
    { name: 'Main', on_roster: true },
    { name: 'Away', on_roster: false },
  ],
};

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PushAlertSetting />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.pushSupport.mockReturnValue('ready');
  api.fetchPushStatus.mockResolvedValue(OFF);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('PushAlertSetting', () => {
  it('shows nothing before 0418 is pushed', async () => {
    api.fetchPushStatus.mockResolvedValue(null);
    const { container } = show();
    await waitFor(() => expect(container.innerHTML).toBe(''));
  });

  it('turns on, then offers a test and off', async () => {
    api.enablePush.mockResolvedValue('on');
    api.testPush.mockResolvedValue('queued');
    show();
    const button = await screen.findByRole('button', {
      name: 'Get alerts on this device',
    });
    expect(screen.getByText('Watching: Main')).toBeTruthy();
    expect(screen.getByText(/not watched: Away/)).toBeTruthy();
    api.fetchPushStatus.mockResolvedValue({ ...OFF, on: true });
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole('button', { name: 'Send a test' }));
    expect(await screen.findByText(/Test sent/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeTruthy();
  });

  it('says what to do when notifications are blocked', async () => {
    api.enablePush.mockResolvedValue('denied');
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Get alerts/ }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/blocked/);
  });

  it('gives an iPhone tab the steps, not a button that cannot work', async () => {
    api.pushSupport.mockReturnValue('ios-install');
    show();
    expect(await screen.findByText(/Tap Share in your browser/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
