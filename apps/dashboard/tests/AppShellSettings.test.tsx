import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../src/components/shell/AppShell';
import type { Route } from '../src/lib/route';

// Settings is listed in the sidebar and nowhere else (2026-12-22), so whoever
// may open it has to find it there, on a phone as well.
const session = vi.hoisted(() => ({ role: 'admin' }));
vi.mock('../src/lib/useSession', async (original) => ({
  ...(await original<typeof import('../src/lib/useSession')>()),
  useSession: () => ({ data: { role: session.role } }),
}));

const view = (hash: string, route: Route) => (
  <AppShell allianceId={null} controls={null} hash={hash} route={route}>
    <p>Page</p>
  </AppShell>
);

function shell(hash: string, route: Route = 'admin') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const result = render(view(hash, route), { wrapper });
  return { ...result, go: (next: string) => result.rerender(view(next, route)) };
}

const phone = (matches: boolean) =>
  vi.stubGlobal('matchMedia', () => ({
    matches,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
const settings = () => screen.queryByRole('button', { name: 'Settings' });

afterEach(() => {
  cleanup();
  session.role = 'admin';
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('Settings in the sidebar', () => {
  it('lists a member what they may read once they are in it, and not elsewhere', () => {
    session.role = 'member';
    shell('#/home', 'home');
    expect(settings()).toBeNull();
    cleanup();
    shell('#/admin/access/departed');
    expect(settings()).not.toBeNull();
    expect(screen.getByRole('link', { name: 'Left the alliance' })).not.toBeNull();
    expect(screen.queryByRole('link', { name: 'Invitations' })).toBeNull();
  });

  it('unfolds in the drawer of a phone whatever the rail was left as', () => {
    phone(false);
    shell('#/admin/access/departed');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse the sidebar' }));
    expect(settings()).toBeNull();
    cleanup();
    phone(true);
    shell('#/admin/access/departed');
    expect(settings()?.getAttribute('aria-expanded')).toBe('true');
  });

  it('closes the drawer when another setting is chosen', () => {
    const { container, go } = shell('#/admin/access/departed');
    fireEvent.click(screen.getByRole('button', { name: 'Open the menu' }));
    expect(container.querySelector('.shell-drawer-open')).not.toBeNull();
    act(() => go('#/admin/access/join-codes'));
    expect(container.querySelector('.shell-drawer-open')).toBeNull();
  });
});
