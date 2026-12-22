// Tools › Text studio: the buttons put codes around the selection, the
// preview draws them, problems are listed and fixed, and the saved texts are
// only there for text.snippets holders.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  mayKeep: true as boolean | undefined,
  snippets: [] as Record<string, unknown>[],
  inserted: [] as Record<string, unknown>[],
}));

vi.mock('../../lib/supabase', () => {
  const from = (table: string) => {
    const rows = table === 'game_text_snippets' ? mock.snippets : [];
    const query = Promise.resolve({ data: rows, error: null }) as Promise<unknown> &
      Record<string, unknown>;
    query.select = () => query;
    query.order = () => query;
    query.limit = () => query;
    query.eq = () => query;
    query.single = () => Promise.resolve({ data: { snippet_id: 'new-1' }, error: null });
    query.insert = (row: Record<string, unknown>) => {
      mock.inserted.push(row);
      return query;
    };
    return query;
  };
  return { supabase: { from } };
});
vi.mock('../../lib/useMyAlliances', () => ({
  useActiveAlliance: () => ({ active: { alliance_id: 'a1' }, alliances: [], switchTo: () => {} }),
}));
vi.mock('../../lib/useMayView', () => ({ useMayView: () => mock.mayKeep }));

import { TextStudioPage } from './TextStudioPage';

function draw() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TextStudioPage />
    </QueryClientProvider>,
  );
  return screen.getByRole('textbox', { name: 'Code' }) as HTMLTextAreaElement;
}

function type(box: HTMLTextAreaElement, text: string) {
  fireEvent.change(box, { target: { value: text } });
}

function select(box: HTMLTextAreaElement, start: number, end: number) {
  box.setSelectionRange(start, end);
}

describe('Text studio', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mock.mayKeep = true;
    mock.snippets = [];
    mock.inserted = [];
  });
  afterEach(cleanup);

  it('wraps the selection in the code the button names', () => {
    const box = draw();
    type(box, 'Welcome CBFW');
    select(box, 8, 12);
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    expect(box.value).toBe('Welcome <b>CBFW</b>');
    select(box, 0, 7);
    fireEvent.click(screen.getByRole('button', { name: 'Colour: Game orange' }));
    expect(box.value).toBe('<color=#ff7e30>Welcome</color> <b>CBFW</b>');
  });

  it('sets a size from the box and centres', () => {
    const box = draw();
    type(box, 'Title');
    select(box, 0, 5);
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set size' }));
    expect(box.value).toBe('<size=40>Title</size>');
    select(box, 0, box.value.length);
    fireEvent.click(screen.getByRole('button', { name: 'Centre' }));
    expect(box.value).toBe('<align=center><size=40>Title</size></align>');
  });

  it('draws the preview and counts what is shown', () => {
    const box = draw();
    type(box, '<color=red>Hi</color>\\nthere');
    expect(screen.getByText('Hi').getAttribute('style')).toContain('color: rgb(255, 0, 0)');
    expect(screen.getByText('there')).toBeTruthy();
    expect(screen.getByText(/characters with the codes · 8 shown/)).toBeTruthy();
  });

  it('lists what is off in a pasted code and fixes it on request', () => {
    const box = draw();
    type(box, '</b><b>open');
    expect(screen.getByText('</b> closes nothing that is open. The game hides it.')).toBeTruthy();
    expect(screen.getByText('<b> is never closed: it runs to the end of the text.')).toBeTruthy();
    fireEvent.click(
      screen.getByRole('button', { name: 'Close the open tags and drop the stray ones' }),
    );
    expect(box.value).toBe('<b>open</b>');
    expect(screen.queryByText(/is never closed/)).toBeNull();
  });

  it('keeps the draft over a reload', () => {
    const box = draw();
    type(box, '<b>kept</b>');
    cleanup();
    expect(draw().value).toBe('<b>kept</b>');
  });

  it('offers no saved texts to somebody without text.snippets', () => {
    mock.mayKeep = false;
    draw();
    expect(screen.queryByRole('heading', { name: 'Saved texts' })).toBeNull();
  });

  it('loads a saved text into the box, and saves a new one', async () => {
    mock.snippets = [
      { snippet_id: 's1', name: 'Recruiting', body: '<b>Join us</b>', updated_at: '2026-12-21' },
    ];
    const box = draw();
    const saved = await screen.findByRole('region', { name: 'Saved texts' });
    fireEvent.click(await within(saved).findByRole('button', { name: 'Recruiting' }));
    expect(box.value).toBe('<b>Join us</b>');

    type(box, '<i>Rules</i>');
    fireEvent.change(within(saved).getByRole('textbox', { name: 'Name' }), {
      target: { value: ' Rules ' },
    });
    await act(async () => {
      fireEvent.click(within(saved).getByRole('button', { name: 'Save as new' }));
    });
    expect(mock.inserted).toEqual([{ name: 'Rules', body: '<i>Rules</i>' }]);
  });
});
