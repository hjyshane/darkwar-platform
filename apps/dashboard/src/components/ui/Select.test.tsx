import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Select } from './Select';
import {
  edgeIndex,
  matchingIndices,
  moveActive,
  moveWithin,
  optionsFromChildren,
  typeaheadIndex,
} from './selectLogic';

const opts = optionsFromChildren(
  <>
    <option value="a">Alpha</option>
    <option value="b" disabled>
      Beta
    </option>
    <option value="c">Gamma</option>
    <option value="d">Delta</option>
  </>,
);

describe('selectLogic', () => {
  it('reads option children, value defaulting to the text', () => {
    expect(opts.map((o) => o.value)).toEqual(['a', 'b', 'c', 'd']);
    expect(optionsFromChildren(<option>Plain</option>)[0]?.value).toBe('Plain');
    expect(optionsFromChildren([<option key="1">x{1}</option>])[0]?.text).toBe('x1');
  });
  it('skips disabled options when moving and stops at the ends', () => {
    expect(moveActive(opts, 0, 1)).toBe(2);
    expect(moveActive(opts, 2, -1)).toBe(0);
    expect(moveActive(opts, 0, -1)).toBe(0);
    expect(moveActive(opts, 3, 1)).toBe(3);
  });
  it('finds the first and last enabled option', () => {
    expect(edgeIndex(opts, 'first')).toBe(0);
    expect(edgeIndex(opts, 'last')).toBe(3);
    expect(edgeIndex([], 'first')).toBe(-1);
  });
  it('typeahead matches by prefix, skips disabled, and cycles a repeated letter', () => {
    expect(typeaheadIndex(opts, 0, 'g')).toBe(2);
    expect(typeaheadIndex(opts, 0, 'b')).toBe(-1);
    expect(typeaheadIndex(opts, 0, 'zz')).toBe(-1);
    const twin = optionsFromChildren(
      <>
        <option>Sun</option>
        <option>Sat</option>
        <option>Mon</option>
      </>,
    );
    expect(typeaheadIndex(twin, 0, 's')).toBe(1);
    expect(typeaheadIndex(twin, 1, 'ss')).toBe(0);
    expect(typeaheadIndex(twin, 0, 'sa')).toBe(1);
  });
  it('search keeps the options whose text contains the query, case and accents aside', () => {
    const names = optionsFromChildren(
      <>
        <option value="">— empty —</option>
        <option value="1">R4 · Zoë Kim · 120M</option>
        <option value="2">R3 · zoey · 90M</option>
        <option value="3">R5 · Bram · 200M</option>
      </>,
    );
    expect(matchingIndices(names, '')).toEqual([0, 1, 2, 3]);
    expect(matchingIndices(names, '  ZOE ')).toEqual([1, 2]);
    expect(matchingIndices(names, 'r5')).toEqual([3]);
    expect(matchingIndices(names, 'nobody')).toEqual([]);
  });
  it('moves through only what the search left, skipping disabled ones', () => {
    // visible: Alpha(0), Beta(1, disabled), Delta(3)
    expect(moveWithin(opts, [0, 1, 3], 0, 1)).toBe(3);
    expect(moveWithin(opts, [0, 1, 3], 3, -1)).toBe(0);
    expect(moveWithin(opts, [0, 1, 3], 3, 1)).toBe(3);
    // From an option the search hid: the first (or last) visible one.
    expect(moveWithin(opts, [0, 3], 2, 1)).toBe(0);
    expect(moveWithin(opts, [0, 3], 2, -1)).toBe(3);
    expect(moveWithin(opts, [], 2, 1)).toBe(2);
  });
});

function setup(onChange = vi.fn()) {
  render(
    <Select aria-label="Server" onChange={onChange} value="a">
      <option value="a">Alpha</option>
      <option value="c">Gamma</option>
      <option value="d">Delta</option>
    </Select>,
  );
  return { onChange, trigger: screen.getByRole('combobox', { name: 'Server' }) };
}

describe('Select', () => {
  afterEach(cleanup);

  it('shows the selected label and opens a listbox on click', () => {
    const { trigger } = setup();
    expect(trigger.textContent).toBe('Alpha');
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });
  it('chooses with the keyboard and reports the value', () => {
    const { trigger, onChange } = setup();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('c');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
  it('chooses by clicking an option, and not when it is already selected', () => {
    const { trigger, onChange } = setup();
    fireEvent.click(trigger);
    fireEvent.click(screen.getAllByRole('option')[0] as HTMLElement);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    fireEvent.click(screen.getAllByRole('option')[2] as HTMLElement);
    expect(onChange).toHaveBeenCalledWith('d');
  });
  it('closes on Escape without choosing', () => {
    const { trigger, onChange } = setup();
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
  it('closes when the window is resized, without throwing', () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.queryByRole('listbox')).toBeNull();
  });
  it('closes on a press outside', () => {
    const { trigger } = setup();
    fireEvent.click(trigger);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

function setupSearch(onChange = vi.fn()) {
  render(
    <Select
      aria-label="Member"
      onChange={onChange}
      search={{ label: 'Find a member', empty: (q) => `Nobody matches ${q}` }}
      value=""
    >
      <option value="">— empty —</option>
      <option value="p1">R4 · Ana · 10M</option>
      <option value="p2">R3 · Bram · 20M</option>
      <option value="p3">R5 · Anouk · 30M</option>
    </Select>,
  );
  return { onChange, trigger: screen.getByRole('combobox', { name: 'Member' }) };
}

describe('Select with a search box', () => {
  afterEach(cleanup);

  it('opens with the box focused and filters as it is typed in', () => {
    const { trigger } = setupSearch();
    fireEvent.click(trigger);
    const box = screen.getByRole('searchbox', { name: 'Find a member' });
    expect(document.activeElement).toBe(box);
    expect(screen.getAllByRole('option')).toHaveLength(4);
    fireEvent.change(box, { target: { value: 'an' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'R4 · Ana · 10M',
      'R5 · Anouk · 30M',
    ]);
  });
  it('chooses the highlighted match with the arrows and Enter from the box', () => {
    const { trigger, onChange } = setupSearch();
    fireEvent.click(trigger);
    const box = screen.getByRole('searchbox', { name: 'Find a member' });
    fireEvent.change(box, { target: { value: 'an' } });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('p3');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
  it('leaves Enter and the arrows to an IME that is composing a name', () => {
    const { trigger, onChange } = setupSearch();
    fireEvent.click(trigger);
    const box = screen.getByRole('searchbox', { name: 'Find a member' });
    fireEvent.change(box, { target: { value: 'an' } });
    // The IME confirms a candidate with Enter: not a choice from the list.
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(box, { key: 'ArrowDown', isComposing: true });
    fireEvent.keyDown(box, { key: 'Enter', keyCode: 229 });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('listbox')).toBeTruthy();
    // Composition over, Enter chooses the first match, not the second.
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('p1');
  });
  it('a letter on the closed control opens it with that letter searched', () => {
    const { trigger, onChange } = setupSearch();
    fireEvent.keyDown(trigger, { key: 'b' });
    const box = screen.getByRole('searchbox', { name: 'Find a member' }) as HTMLInputElement;
    expect(box.value).toBe('b');
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['R3 · Bram · 20M']);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('p2');
  });
  it('says so when nothing matches, and Enter then chooses nothing', () => {
    const { trigger, onChange } = setupSearch();
    fireEvent.click(trigger);
    const box = screen.getByRole('searchbox', { name: 'Find a member' });
    fireEvent.change(box, { target: { value: 'zz' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('Nobody matches zz')).toBeTruthy();
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
  });
  it('starts empty each time it opens, and Escape closes it', () => {
    const { trigger } = setupSearch();
    fireEvent.click(trigger);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bram' } });
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(trigger);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
    expect(screen.getAllByRole('option')).toHaveLength(4);
  });
  it('a resize while typing in the box (a phone keyboard) leaves it open', () => {
    const { trigger } = setupSearch();
    fireEvent.click(trigger);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.getByRole('listbox')).toBeTruthy();
  });
});
