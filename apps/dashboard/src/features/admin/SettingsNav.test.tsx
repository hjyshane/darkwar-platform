import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { type AdminSection, sectionsIn } from '../../lib/adminAccess';
import type { AdminGroup } from '../../lib/route';
import { SettingsNav } from './SettingsNav';

const all = (group: AdminGroup): readonly AdminSection[] => sectionsIn(group);

describe('the settings list', () => {
  it('opens the group on screen, marks the setting, and says where you are', () => {
    render(<SettingsNav group="access" openSlug="departed" sectionsOf={all} />);
    expect(
      screen.getByRole('link', { name: 'Left the alliance' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(screen.getByRole('button', { name: 'Access › Left the alliance' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Heroes' })).toBeNull();
  });

  it('unfolds one group at a time', () => {
    render(<SettingsNav group="access" openSlug="members" sectionsOf={all} />);
    fireEvent.click(screen.getByRole('button', { name: 'Shared' }));
    expect(screen.getByRole('link', { name: 'Heroes' }).getAttribute('href')).toBe(
      '#/admin/catalogue/heroes',
    );
    expect(screen.queryByRole('link', { name: 'Members' })).toBeNull();
  });

  it('puts the phone list away once a setting is picked', () => {
    const { rerender } = render(<SettingsNav group="access" openSlug="members" sectionsOf={all} />);
    const here = screen.getByRole('button', { name: 'Access › Members' });
    fireEvent.click(here);
    expect(here.getAttribute('aria-expanded')).toBe('true');
    rerender(<SettingsNav group="catalogue" openSlug="heroes" sectionsOf={all} />);
    expect(
      screen.getByRole('button', { name: 'Shared › Heroes' }).getAttribute('aria-expanded'),
    ).toBe('false');
  });

  it('keeps a group with nothing for this reader as a link to the page that says why', () => {
    render(<SettingsNav group="access" openSlug="" sectionsOf={() => []} />);
    expect(screen.getByRole('link', { name: 'Display' }).getAttribute('href')).toBe(
      '#/admin/display',
    );
  });
});
