// Which Settings sections a viewer may open, for the one that answers to two
// policies (Discord, 2026-12-21), and the addresses of the sections it
// replaced.
import { describe, expect, it } from 'vitest';
import {
  ADMIN_SECTIONS,
  describe as describeRequirement,
  movedSectionHash,
  sectionSlug,
  usableSectionsIn,
} from './adminAccess';

const WORDING = { capability: 'discord.messages', allowed: true };
const slugs = (role: string, grants: { role: string; capability: string; allowed: boolean }[]) =>
  usableSectionsIn('operations', role as never, grants).map(sectionSlug);

describe('the Discord section', () => {
  it('opens for an admin, with or without the wording permission', () => {
    expect(slugs('admin', [{ role: 'admin', ...WORDING }])).toContain('discord');
    expect(slugs('admin', [])).toContain('discord');
  });

  it('opens for an officer who may word messages, and not for one who may not', () => {
    expect(slugs('officer', [{ role: 'officer', ...WORDING }])).toContain('discord');
    expect(slugs('officer', [])).not.toContain('discord');
    expect(slugs('officer', [{ role: 'officer', ...WORDING, allowed: false }])).not.toContain(
      'discord',
    );
  });

  it('is one section, and says either will do when neither is held', () => {
    const discord = ADMIN_SECTIONS.filter((section) => section.group === 'operations').filter(
      (section) => /discord|notifications/.test(section.id),
    );
    expect(discord.map((section) => section.id)).toEqual(['discord-heading']);
    const requirement = discord[0]?.requires;
    expect(requirement).not.toBeNull();
    expect(describeRequirement(requirement as never, [])).toMatch(/ or the admin role$/);
  });
});

describe('movedSectionHash', () => {
  it('sends the two old Discord addresses to their tab', () => {
    expect(movedSectionHash('operations', 'notifications')).toBe(
      '#/admin/operations/discord?tab=channels',
    );
    expect(movedSectionHash('operations', 'discord-messages')).toBe(
      '#/admin/operations/discord?tab=messages',
    );
  });

  it('leaves every other address alone', () => {
    expect(movedSectionHash('operations', 'discord')).toBeNull();
    expect(movedSectionHash('operations', null)).toBeNull();
    expect(movedSectionHash('access', 'notifications')).toBeNull();
  });
});
