import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EVENTS_STRIP_GUIDE,
  NOTHING_SEEN,
  PAGE_GUIDES,
  SHELL_GUIDE,
  markDone,
  readSeen,
  resetSeenMemory,
  writeSeen,
} from '../../lib/tour';
import { Tour } from './Tour';

// jsdom lays nothing out: every box is 0×0, which the guide reads as "not on
// screen". Give the anchors a box so the guide has something to point at.
function placed(anchor: string, box = { left: 10, top: 10, width: 200, height: 40 }) {
  const element = document.createElement('div');
  element.setAttribute('data-tour', anchor);
  element.getBoundingClientRect = () =>
    ({ ...box, right: box.left + box.width, bottom: box.top + box.height, x: 0, y: 0 }) as DOMRect;
  document.body.append(element);
  return element;
}

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  resetSeenMemory();
});
afterEach(() => {
  cleanup();
  for (const element of document.querySelectorAll('[data-tour]')) element.remove();
  vi.useRealTimers();
});

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(6000);
  });
}

describe('Tour', () => {
  it('points the language step at the ⋯ button when the picker is behind it', async () => {
    // A phone: the language picker is in the closed ⋯ panel, so only ⋯ is drawn.
    placed('more');
    render(<Tour replay={0} route="home" />);
    await settle();

    expect(screen.getByRole('dialog').textContent).toContain('Your language');
  });

  it("walks the frame's guide over what is on screen and remembers it", async () => {
    // Only two of the frame's anchors are drawn; the rest are left out.
    placed('find');
    placed('status');
    render(<Tour replay={0} route="home" />);
    await settle();

    expect(screen.getByRole('dialog').textContent).toContain('Jump to any screen');
    expect(screen.getByText('1 of 2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('dialog').textContent).toContain('Game time at a glance');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(readSeen().done[SHELL_GUIDE.id]).toBe(SHELL_GUIDE.version);
  });

  it("follows the frame's guide with the screen's, strip and page as one walk", async () => {
    placed('find');
    placed('events-strip');
    placed('board-by-member');
    render(<Tour replay={0} route="frankie" />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await settle();

    // The strip's step and the page's, counted together; the page's step that
    // has nothing on screen (By event) is left out.
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toContain("The alliance's events");
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('dialog').textContent).toContain('By member');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    const done = readSeen().done;
    expect(done[EVENTS_STRIP_GUIDE.id]).toBe(EVENTS_STRIP_GUIDE.version);
    expect(done[PAGE_GUIDES.frankie?.id ?? '']).toBe(1);
  });

  it('leaves a guide with nothing on screen due, beside one that showed', async () => {
    writeSeen(markDone(NOTHING_SEEN, SHELL_GUIDE));
    placed('events-strip');
    render(<Tour replay={0} route="frankie" />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    const done = readSeen().done;
    expect(done[EVENTS_STRIP_GUIDE.id]).toBe(EVENTS_STRIP_GUIDE.version);
    expect(done.frankie).toBeUndefined();
  });

  it('stays due when nothing it points at was drawn', async () => {
    render(<Tour replay={0} route="home" />);
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(readSeen()).toEqual(NOTHING_SEEN);
  });

  it("keeps the page's own shortcuts from firing underneath it", async () => {
    // AppShell opens the palette on Ctrl K from a window listener; under the
    // guide it would open out of sight and take the typing.
    const shortcut = vi.fn();
    window.addEventListener('keydown', shortcut);
    try {
      placed('find');
      render(<Tour replay={0} route="home" />);
      await settle();
      fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
      expect(shortcut).not.toHaveBeenCalled();

      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
      expect(shortcut).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', shortcut);
    }
  });

  it('closes on Escape, and stops opening by itself when told to', async () => {
    placed('find');
    const { rerender } = render(<Tour replay={0} route="home" />);
    await settle();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(readSeen().off).toBe(false);

    // Asked for again from the button: no "stop showing" offered there.
    rerender(<Tour replay={1} route="home" />);
    await settle();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Stop showing these guides' })).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });

    window.localStorage.clear();
    resetSeenMemory();
    cleanup();
    render(<Tour replay={0} route="home" />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Stop showing these guides' }));
    expect(readSeen().off).toBe(true);
  });
});
