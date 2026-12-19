import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageFileError, PageSlot, crashLine, lazyPage } from './lazyPage';

const CONNECTION = 'The connection dropped, or the site was updated while this tab was open.';

beforeEach(() => {
  // React reports every error a boundary catches to the console; keep the run quiet.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe('PageSlot', () => {
  it('blames the connection when the screen file would not download', async () => {
    // As if the tab had just reloaded for this, so it does not reload again.
    window.sessionStorage.setItem('dw:chunk-reload-at', String(Date.now()));
    const Missing = lazyPage<() => null>(() =>
      Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
    );
    render(
      <PageSlot route="missing">
        <Missing />
      </PageSlot>,
    );
    expect(await screen.findByRole('heading', { name: 'This page did not load' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain(CONNECTION);
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });

  it('says a screen that broke while drawing broke, and shows the error', async () => {
    function Broken(): null {
      throw new TypeError("Cannot read properties of undefined (reading 'name')");
    }
    const Loaded = lazyPage(() => Promise.resolve(Broken));
    render(
      <PageSlot route="broken">
        <Loaded />
      </PageSlot>,
    );
    expect(await screen.findByRole('heading', { name: 'This page hit an error' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).not.toContain(CONNECTION);
    expect(
      screen.getByText("TypeError: Cannot read properties of undefined (reading 'name')"),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
  });

  it('treats a crash in a screen that was never lazy the same way', () => {
    function Broken(): null {
      throw new Error('boom');
    }
    render(
      <PageSlot route="eager">
        <Broken />
      </PageSlot>,
    );
    expect(screen.getByRole('heading', { name: 'This page hit an error' })).toBeTruthy();
    expect(screen.getByText('Error: boom')).toBeTruthy();
  });
});

describe('crashLine', () => {
  it('names the error and its message', () => {
    expect(crashLine(new RangeError('bad index'))).toBe('RangeError: bad index');
  });

  it('falls back to the name when there is no message', () => {
    expect(crashLine(new Error())).toBe('Error');
  });

  it('prints whatever else was thrown', () => {
    expect(crashLine('plain string')).toBe('plain string');
    expect(crashLine(undefined)).toBe('undefined');
  });

  it('keeps the original message on a download failure', () => {
    expect(new PageFileError(new TypeError('offline')).message).toBe('offline');
    expect(new PageFileError('offline').name).toBe('PageFileError');
  });
});
