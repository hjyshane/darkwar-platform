import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Route } from '../../lib/route';
import { NOTHING_SEEN, resetSeenMemory, turnOff, writeSeen } from '../../lib/tour';
import { PushIntro } from './PushIntro';

const api = vi.hoisted(() => ({
  pushSupport: vi.fn(),
  fetchPushStatus: vi.fn(),
  enablePush: vi.fn(),
  testPush: vi.fn(),
}));
vi.mock('./push', async (actual) => ({ ...(await actual<typeof import('./push')>()), ...api }));
vi.mock('../../lib/useSession', () => ({ useSession: () => ({ data: { userId: 'u1' } }) }));

const OFF = { on: false, last_error: null, characters: [{ name: 'Main', on_roster: true }] };
const HEADING = 'Get base alerts on your phone';

function show(route: Route = 'home') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PushIntro route={route} />
    </QueryClientProvider>,
  );
}

/** Long enough for a card that is coming to have come. */
async function expectNoCard() {
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(screen.queryByText(HEADING)).toBeNull();
}

function agent(userAgent: string) {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent);
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetSeenMemory();
  writeSeen(turnOff(NOTHING_SEEN));
  vi.stubGlobal('Notification', { permission: 'default' });
  api.pushSupport.mockReturnValue('ready');
  api.fetchPushStatus.mockResolvedValue(OFF);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  api.fetchPushStatus.mockReset();
});

describe('PushIntro', () => {
  it('closed as it comes, it does not return', async () => {
    show();
    await screen.findByText(HEADING);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText(HEADING)).toBeNull();
    cleanup();
    window.sessionStorage.clear();
    show();
    await expectNoCard();
  });

  it('unticked, it returns at the next sign-in but not before', async () => {
    show();
    await screen.findByText(HEADING);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    cleanup();
    show();
    await expectNoCard();
    cleanup();
    window.sessionStorage.clear();
    show();
    await screen.findByText(HEADING);
  });

  it.each([
    ['alerts are on here', { ...OFF, on: true }],
    ['no base would be watched', { ...OFF, characters: [{ name: 'Away', on_roster: false }] }],
    ['0418 is not there', null],
  ])('stays away when %s', async (_why, status) => {
    api.fetchPushStatus.mockResolvedValue(status);
    show();
    await expectNoCard();
  });

  it('stays away from a browser that cannot, one that refused, and the account page', async () => {
    api.pushSupport.mockReturnValue('none');
    show();
    await expectNoCard();
    api.pushSupport.mockReturnValue('ready');
    vi.stubGlobal('Notification', { permission: 'denied' });
    show();
    await expectNoCard();
    vi.stubGlobal('Notification', { permission: 'default' });
    show('account');
    await expectNoCard();
  });

  it('waits while a dropped subscription is being renewed', async () => {
    window.localStorage.setItem('dw-push-owner', 'u1');
    show();
    await expectNoCard();
  });

  it('waits for the first-visit guide', async () => {
    resetSeenMemory();
    window.localStorage.removeItem('dw-guides');
    show();
    await expectNoCard();
  });

  it('turns alerts on from the card and offers a test', async () => {
    api.enablePush.mockResolvedValue('on');
    api.testPush.mockResolvedValue('queued');
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Get alerts on this device' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Send a test' }));
    await screen.findByText(/Test sent/);
  });

  it('says so when the browser refuses', async () => {
    api.enablePush.mockResolvedValue('denied');
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Get alerts on this device' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/blocked/));
  });

  it('on a PC, shows either phone', async () => {
    show();
    await screen.findByText('When the phone asks, tap Allow.');
    fireEvent.click(screen.getByRole('button', { name: 'iPhone' }));
    expect(screen.getByText(/Tap Share in your browser/)).toBeTruthy();
  });

  it('on an iPhone in Safari, only the install steps and no button', async () => {
    agent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    api.pushSupport.mockReturnValue('ios-install');
    show();
    await screen.findByText(/Tap Share in your browser/);
    expect(screen.queryByRole('button', { name: 'Android' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Get alerts on this device' })).toBeNull();
  });

  it('in the iPhone app, the button and no install steps', async () => {
    agent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    show();
    await screen.findByRole('button', { name: 'Get alerts on this device' });
    expect(screen.queryByText(/Tap Share/)).toBeNull();
  });
});
