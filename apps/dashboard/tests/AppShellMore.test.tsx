import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../src/components/shell/AppShell';

// The ⋯ panel the phone-width bar puts the controls behind (2026-12-04). jsdom
// applies no stylesheet, so what is checked is the state the CSS keys on —
// aria-expanded and the open class — not what is drawn; the layout itself was
// measured at 375px in a browser.

function view(hash: string) {
  return (
    <AppShell
      allianceId={null}
      controls={
        <>
          <button type="button">Refresh</button>
          <a href="#/account">My account</a>
          <button className="theme-toggle" type="button">
            Theme
          </button>
          <select aria-label="Language">
            <option>English</option>
          </select>
        </>
      }
      hash={hash}
      route="home"
      status={<span data-testid="sync">Real-time sync</span>}
    >
      <p>Page</p>
    </AppShell>
  );
}

/** A wrapper rather than renderWithQuery: `rerender` keeps a wrapper, so the
 * address can change under the same shell. */
function shell(hash = '#/home') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const result = render(view(hash), { wrapper });
  return { go: (next: string) => result.rerender(view(next)) };
}

const more = () => screen.getByRole('button', { name: 'More' });
const panel = () => document.getElementById('shell-controls') as HTMLElement;
const isOpen = () => more().getAttribute('aria-expanded') === 'true';

afterEach(cleanup);

describe('the bar on a phone', () => {
  it('keeps the sync status out of the panel and the controls in it', () => {
    shell();
    expect(panel().contains(screen.getByTestId('sync'))).toBe(false);
    expect(panel().contains(screen.getByRole('button', { name: 'Refresh' }))).toBe(true);
    expect(more().getAttribute('aria-controls')).toBe('shell-controls');
  });

  it('opens and closes from the ⋯ button', () => {
    shell();
    expect(isOpen()).toBe(false);
    expect(panel().classList.contains('shell-controls-open')).toBe(false);

    fireEvent.click(more());
    expect(isOpen()).toBe(true);
    expect(panel().classList.contains('shell-controls-open')).toBe(true);

    fireEvent.click(more());
    expect(isOpen()).toBe(false);
  });

  it('closes once a button or link in it has been pressed, but not for the theme toggle', () => {
    shell();
    fireEvent.click(more());
    fireEvent.click(screen.getByRole('button', { name: 'Theme' }));
    expect(isOpen()).toBe(true);

    fireEvent.click(screen.getByRole('combobox', { name: 'Language' }));
    expect(isOpen()).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(isOpen()).toBe(false);

    fireEvent.click(more());
    // The sidebar's footer has a My account link of its own.
    fireEvent.click(within(panel()).getByRole('link', { name: 'My account' }));
    expect(isOpen()).toBe(false);
  });

  it('closes on a press outside it, and not on one inside it', () => {
    shell();
    fireEvent.click(more());
    fireEvent.pointerDown(screen.getByRole('combobox', { name: 'Language' }));
    expect(isOpen()).toBe(true);

    fireEvent.pointerDown(screen.getByText('Page'));
    expect(isOpen()).toBe(false);
  });

  it('closes on Escape and hands focus back to the ⋯ button', () => {
    shell();
    fireEvent.click(more());
    screen.getByRole('button', { name: 'Refresh' }).focus();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(more());
  });

  it('closes when the address changes', () => {
    const { go } = shell('#/home');
    fireEvent.click(more());
    expect(isOpen()).toBe(true);

    act(() => go('#/map'));
    expect(isOpen()).toBe(false);
  });
});

describe('the page and its menu', () => {
  it('keeps the scroll position on calculator edits and resets it for a different tab', () => {
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    try {
      const { go } = shell('#/calculator');
      scroll.mockClear();
      go('#/calculator?kind=building&from=28&to=30&cost=12');
      go('#/calculator?kind=building&from=28&to=30&cost=12.5');
      expect(scroll).not.toHaveBeenCalled();
      go('#/calculator/t11');
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scroll).toHaveBeenCalledWith(0, 0);
    } finally {
      scroll.mockRestore();
    }
  });

  it('names the tab after the screen, and only the site once the shell is gone', () => {
    shell('#/home');
    expect(document.title).toMatch(/^Home · .*Dark War dashboard$/);
    cleanup();
    expect(document.title).toBe('Dark War dashboard');
  });

  it('takes the focus into the menu and back to its button', () => {
    shell();
    const button = screen.getByRole('button', { name: 'Open the menu' });
    fireEvent.click(button);
    expect(document.querySelector('.shell-sidebar')?.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(document.activeElement).toBe(button);
  });

  it('gives the search button a name where its text is hidden', () => {
    shell();
    expect(document.querySelector('.shell-find')?.getAttribute('aria-label')).toBe(
      'Go to a screen',
    );
  });
});
