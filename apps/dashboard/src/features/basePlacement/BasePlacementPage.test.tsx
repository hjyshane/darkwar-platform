// What the page says about a layout. The rules are pinned in placement.test.ts;
// this is that the buttons and the verdict are wired to them.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BasePlacementPage, parseState } from './BasePlacementPage';

// The group comes from the database; the page is tested on the fallback list.
vi.mock('../../lib/trackedServers', () => ({
  useTrackedServers: () => Array.from({ length: 24 }, (_, i) => 565 + i),
}));

// The roster the name boxes offer, as the hive plan reads it.
vi.mock('../hive/hiveFormations', () => ({
  useAssignableMembers: () => ({
    data: [
      { playerId: 'p1', name: 'Kim', power: 48_000_000, hqLevel: 30, memberRank: 4 },
      { playerId: 'p2', name: 'Lee', power: 512_000, hqLevel: 20, memberRank: 1 },
      { playerId: 'p3', name: null, power: null, hqLevel: null, memberRank: null },
    ],
  }),
}));

function addTyped(x: string, y: string) {
  const [xBox, yBox] = screen.getAllByRole('textbox').slice(0, 2) as [
    HTMLInputElement,
    HTMLInputElement,
  ];
  fireEvent.change(xBox, { target: { value: x } });
  fireEvent.change(yBox, { target: { value: y } });
  fireEvent.click(screen.getByRole('button', { name: 'Add base' }));
}

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe('BasePlacementPage', () => {
  it('starts with the Trade Shop, no bases, and a territory with room', () => {
    render(<BasePlacementPage />);
    expect(screen.getByText(/Not sealed/)).toBeTruthy();
    expect(screen.getByText('0 bases placed')).toBeTruthy();
  });

  it('is sealed after the ring is placed, and says eight bases', () => {
    render(<BasePlacementPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Place the sealing ring' }));
    expect(screen.getByText(/Sealed: no other base fits/)).toBeTruthy();
    expect(screen.getByText('8 bases placed')).toBeTruthy();
  });

  it('refuses a typed base on the building and one on another base', () => {
    render(<BasePlacementPage />);
    const [x, y] = screen.getAllByRole('textbox').slice(0, 2) as [
      HTMLInputElement,
      HTMLInputElement,
    ];
    fireEvent.change(x, { target: { value: '377' } });
    fireEvent.change(y, { target: { value: '436' } });
    expect(screen.getByText(/cannot stand on its footprint/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Add base' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(x, { target: { value: '372' } });
    fireEvent.change(y, { target: { value: '431' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add base' }));
    expect(screen.getByText('1 base placed')).toBeTruthy();
    fireEvent.change(x, { target: { value: '373' } });
    fireEvent.change(y, { target: { value: '431' } });
    expect(screen.getByText(/Overlaps another base/)).toBeTruthy();
  });

  // What gets pasted into game chat: the server in front is what makes each
  // line a tappable place, so the list is written that way on screen too.
  it('lists each base as #server[X: Y:], for the server picked', () => {
    const { container } = render(<BasePlacementPage />);
    const [x, y] = screen.getAllByRole('textbox').slice(0, 2) as [
      HTMLInputElement,
      HTMLInputElement,
    ];
    fireEvent.change(x, { target: { value: '372' } });
    fireEvent.change(y, { target: { value: '431' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add base' }));
    expect(container.querySelector('.bp-list')?.textContent).toBe('#580[X:372 Y:431]');
    fireEvent.change(screen.getByLabelText('Server'), { target: { value: '583' } });
    expect(container.querySelector('.bp-list')?.textContent).toBe('#583[X:372 Y:431]');
  });

  it('forgets nothing on a reload', () => {
    const first = render(<BasePlacementPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Place the sealing ring' }));
    first.unmount();
    render(<BasePlacementPage />);
    expect(screen.getByText('8 bases placed')).toBeTruthy();
  });

  // Like the hive plan: pick who the base is for, then place it. The name is
  // spent on that one base, is written on the tile, and follows the
  // coordinate into the copied list.
  it('gives the next base the name picked for it, once', () => {
    const { container } = render(<BasePlacementPage />);
    fireEvent.change(screen.getByLabelText('Next base is for'), { target: { value: 'Kim' } });
    addTyped('372', '431');
    expect(container.querySelector('.bp-caption')?.textContent).toBe('Kim');
    expect(container.querySelector('.bp-list')?.textContent).toBe('#580[X:372 Y:431] Kim');
    expect((screen.getByLabelText('Next base is for') as HTMLInputElement).value).toBe('');
    addTyped('372', '441');
    expect(container.querySelector('.bp-list')?.textContent).toBe(
      '#580[X:372 Y:431] Kim\n#580[X:372 Y:441]',
    );
    // The unnamed base is numbered in reading order, second here.
    const captions = [...container.querySelectorAll('.bp-caption')].map((t) => t.textContent);
    expect(captions).toEqual(['Kim', '2']);
  });

  it('renames a placed base from its row, and offers only the unplaced members', () => {
    const { container } = render(<BasePlacementPage />);
    addTyped('372', '431');
    const offered = () =>
      [...container.querySelectorAll('datalist option')].map((o) => (o as HTMLOptionElement).value);
    expect(offered()).toEqual(['Kim', 'Lee']);
    fireEvent.change(screen.getByLabelText('Name of base 1'), { target: { value: 'Lee' } });
    expect(container.querySelector('.bp-caption')?.textContent).toBe('Lee');
    expect(offered()).toEqual(['Kim']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove base 1' }));
    expect(screen.getByText('0 bases placed')).toBeTruthy();
  });

  it('keeps the names of bases the sealing ring lands on', () => {
    const { container } = render(<BasePlacementPage />);
    fireEvent.change(screen.getByLabelText('Next base is for'), { target: { value: 'Kim' } });
    addTyped('372', '431');
    fireEvent.click(screen.getByRole('button', { name: 'Place the sealing ring' }));
    expect(screen.getByText('8 bases placed')).toBeTruthy();
    expect(container.querySelector('.bp-list')?.textContent).toContain('#580[X:372 Y:431] Kim');
  });
});

describe('parseState', () => {
  it('falls back to the default for damaged storage', () => {
    for (const raw of [
      null,
      '',
      '{',
      '{"structures":1,"bases":[]}',
      '{"structures":[{"id":1}],"bases":[]}',
    ]) {
      expect(parseState(raw).structures).toHaveLength(1);
      expect(parseState(raw).bases).toEqual([]);
    }
  });
  it('keeps a layout saved before the server was asked for, on the default server', () => {
    const raw = JSON.stringify({ structures: [], bases: [{ x: 372, y: 431 }] });
    expect(parseState(raw)).toMatchObject({ server: 580, bases: [{ x: 372, y: 431 }] });
    expect(parseState(JSON.stringify({ server: 583, structures: [], bases: [] })).server).toBe(583);
    expect(parseState(JSON.stringify({ server: 'x', structures: [], bases: [] })).server).toBe(580);
  });
  it('reads a base saved before names as unnamed, and drops a label that is not text', () => {
    const raw = JSON.stringify({
      structures: [],
      bases: [
        { x: 1, y: 1 },
        { x: 5, y: 1, label: 'Kim' },
        { x: 9, y: 1, label: 7 },
      ],
    });
    expect(parseState(raw).bases).toEqual([
      { x: 1, y: 1, label: '' },
      { x: 5, y: 1, label: 'Kim' },
      { x: 9, y: 1, label: '' },
    ]);
  });
  it('refuses an even footprint', () => {
    const raw = JSON.stringify({
      structures: [{ id: 'a', name: 'x', x: 1, y: 1, footprint: 4, area: null }],
      bases: [],
    });
    expect(parseState(raw).structures[0]?.footprint).toBe(5);
  });
});
