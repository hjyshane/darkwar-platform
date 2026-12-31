// What My account draws for each kind of account. A community account is never
// asked to link a character (owner, 2026-12-31), so one without a character is
// not shown the parts that only work with one.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ role: 'member', playerId: null as string | null }));

vi.mock('../../lib/supabase', () => ({ supabase: {} }));
vi.mock('../../lib/useSession', () => ({
  useSession: () => ({
    data: { role: mock.role, email: null, userId: 'u', playerId: mock.playerId },
  }),
}));
vi.mock('../auth/LeaveAllianceForm', () => ({ LeaveAllianceForm: () => null }));
vi.mock('../overview/FavouritesBlock', () => ({ FavouritesBlock: () => null }));
vi.mock('../planner/SavedPlans', () => ({
  SavedPlans: () => null,
  useSavedPlans: () => ({ data: [] }),
}));
vi.mock('../player/PlayerPage', () => ({ PlayerPage: () => null }));
vi.mock('./AddCharacter', () => ({ AddCharacter: () => null }));
vi.mock('./GameSignInSetting', () => ({ GameSignInSetting: () => null }));
vi.mock('./GiftKeyForm', () => ({ GiftKeyForm: () => null }));
vi.mock('./PushAlertSetting', () => ({ PushAlertSetting: () => <p>push alerts</p> }));
vi.mock('./ShieldAlertSetting', () => ({ ShieldAlertSetting: () => null }));
vi.mock('./SignInForms', () => ({ SignInForms: () => <p>sign-in forms</p> }));
vi.mock('./SiteDailySetting', () => ({ SiteDailySetting: () => <p>store daily</p> }));

import { AccountPage } from './AccountPage';

function show(role: string, playerId: string | null) {
  mock.role = role;
  mock.playerId = playerId;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AccountPage />
    </QueryClientProvider>,
  );
}

const drawn = () => ({
  character: screen.queryByRole('button', { name: 'My character' }) !== null,
  gameSignIn: screen.queryByRole('heading', { name: 'Sign in with the game' }) !== null,
  giftKey: screen.queryByRole('heading', { name: 'Gift Center key' }) !== null,
  storeDaily: screen.queryByText('store daily') !== null,
});

beforeEach(() => {
  window.location.hash = '#/account/sign-in';
  // The page scrolls to the section; jsdom has no layout to scroll.
  Element.prototype.scrollIntoView = vi.fn();
});

describe('AccountPage', () => {
  it('leaves out what needs a character for a community account without one', () => {
    show('community', null);
    expect(drawn()).toEqual({
      character: false,
      gameSignIn: false,
      giftKey: false,
      storeDaily: false,
    });
    expect(screen.getByText('sign-in forms')).toBeTruthy();
    expect(screen.getByText('push alerts')).toBeTruthy();
  });

  it.each([
    ['a community account the game made', 'community', 'p1'],
    ['a member with nothing linked', 'member', null],
  ])('keeps them for %s', (_who, role, playerId) => {
    show(role, playerId);
    expect(drawn()).toEqual({
      character: true,
      gameSignIn: true,
      giftKey: true,
      storeDaily: true,
    });
  });
});
