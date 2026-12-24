import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NavChild, NavGroup, NavItem } from '../../lib/shellNav';
import { Sidebar } from './Sidebar';

vi.mock('../../lib/i18n', () => ({ useT: () => (text: string) => text }));
vi.mock('./MenuEdit', () => ({
  MenuEditControls: () => null,
  ResetMenuButton: () => null,
  editKeys: () => [],
}));

afterEach(cleanup);

const child = (key: string, current = false, fold?: NavChild[]): NavChild => ({
  key,
  href: `#/${key}`,
  label: key,
  current,
  fold,
});
const folder = (key: string, children: NavChild[]): NavItem => ({
  key,
  href: `#/${key}`,
  label: key,
  icon: 'settings',
  current: children.some((entry) => entry.current),
  children,
});

/** Two folders in different groups, and Settings with two folds at the foot. */
function menu(current: string) {
  const groups: NavGroup[] = [
    { id: 'watch', label: 'Watch', items: [folder('Guides', [child('g1', current === 'g1')])] },
    { id: 'boards', label: 'Boards', items: [folder('Ranks', [child('r1', current === 'r1')])] },
  ];
  const footer = [
    folder('Settings', [
      child('Access', false, [child('a1')]),
      child('Data', false, [child('d1')]),
    ]),
  ];
  return <Sidebar collapsed={false} footer={footer} groups={groups} onCollapse={() => {}} />;
}

const line = (name: string) => screen.getByRole('button', { name });
const opened = () =>
  screen.queryAllByRole('button', { expanded: true }).map((button) => button.textContent);

describe('Sidebar', () => {
  it('starts with the list of the screen shown open', () => {
    render(menu('g1'));
    expect(opened()).toEqual(['Guides']);
  });

  it('closes the open list when another opens, across groups and the footer', () => {
    render(menu('g1'));
    fireEvent.click(line('Ranks'));
    expect(opened()).toEqual(['Ranks']);
    fireEvent.click(line('Settings'));
    expect(opened()).toEqual(['Settings']);
  });

  it('closes the open list on a click of its own line', () => {
    render(menu('g1'));
    fireEvent.click(line('Guides'));
    expect(opened()).toEqual([]);
  });

  it('keeps one third-level list open inside its folder', () => {
    render(menu('g1'));
    fireEvent.click(line('Settings'));
    fireEvent.click(line('Access'));
    expect(opened()).toEqual(['Settings', 'Access']);
    fireEvent.click(line('Data'));
    expect(opened()).toEqual(['Settings', 'Data']);
  });

  it('returns to the list of the screen shown when that changes', () => {
    const { rerender } = render(menu('g1'));
    fireEvent.click(line('Settings'));
    rerender(menu('r1'));
    expect(opened()).toEqual(['Ranks']);
  });
});
