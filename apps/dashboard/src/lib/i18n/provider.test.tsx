import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguagePicker } from '../../components/LanguagePicker';
import { LanguageProvider, useLanguage, useT } from './index';

// The site's default comes from the settings registry; here it is never set.
vi.mock('../settings/useSiteSetting', () => ({
  useSiteSetting: (setting: { defaultValue: unknown }) => setting.defaultValue,
}));

const readFrench = vi.hoisted(() => vi.fn());
vi.mock('./catalogs/fr', () => ({
  get fr() {
    return readFrench();
  },
}));

function Probe() {
  const t = useT();
  const { setLanguage } = useLanguage();
  return (
    <>
      <LanguagePicker />
      <p>{t('Sign out')}</p>
      <button onClick={() => setLanguage('de')} type="button">
        de
      </button>
    </>
  );
}

function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <LanguageProvider>
        <Probe />
      </LanguageProvider>
    </QueryClientProvider>,
  );
}

// Compiling a catalogue the first time can outlast findBy's one second when
// the whole suite is running; the wait under test is React's, not Vite's.
beforeAll(async () => {
  await Promise.all([import('./catalogs/ko'), import('./catalogs/de')]);
}, 30_000);

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US']);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LanguageProvider', () => {
  it('speaks English to an English browser with no choice made', async () => {
    show();
    expect(await screen.findByText('Sign out')).toBeTruthy();
    expect(document.documentElement.lang).toBe('en');
  });

  it("follows the reader's stored choice over the browser", async () => {
    window.localStorage.setItem('dw-language', 'ko');
    show();
    expect(await screen.findByText('로그아웃')).toBeTruthy();
    expect(document.documentElement.lang).toBe('ko');
  });

  it('shows the fallback everywhere, then retries the same preference without reloading', async () => {
    window.localStorage.setItem('dw-language', 'fr');
    readFrench
      .mockImplementationOnce(() => {
        throw Error('offline');
      })
      .mockReturnValue({ 'Sign out': 'Déconnexion' });
    show();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Français');
    const picker = screen.getByRole<HTMLSelectElement>('combobox');
    expect(picker.value).toBe('en');
    expect(screen.getByText('Sign out')).toBeTruthy();
    expect(document.documentElement.lang).toBe('en');
    expect(window.localStorage.getItem('dw-language')).toBe('fr');
    await act(async () => screen.getByRole('button', { name: 'Try again' }).click());
    expect(await screen.findByText('Déconnexion')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.documentElement.lang).toBe('fr');
    expect(picker.value).toBe('fr');
  });

  it('switches when the reader picks, and remembers the pick', async () => {
    show();
    await act(async () => screen.getByRole('button', { name: 'de' }).click());
    expect(await screen.findByText('Abmelden')).toBeTruthy();
    expect(window.localStorage.getItem('dw-language')).toBe('de');
  });
});
