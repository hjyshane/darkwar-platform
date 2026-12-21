import { expect, describe as group, test } from 'vitest';
import {
  ADMIN_SECTIONS,
  canWriteAnything,
  describe as describeRequirement,
  holds,
  mayOpenSettings,
  missingIn,
  sectionsIn,
  usableSectionsIn,
} from '../src/lib/adminAccess';
import type { RolePermission } from '../src/lib/permissions';
import { ADMIN_GROUPS } from '../src/lib/route';

/** The seed 0045 installed: everything admin-only except reading notices. */
const SEEDED: RolePermission[] = [
  { role: 'admin', capability: 'members.manage', allowed: true },
  { role: 'admin', capability: 'settings.write', allowed: true },
  { role: 'admin', capability: 'catalogue.write', allowed: true },
  { role: 'admin', capability: 'data.enter', allowed: true },
  { role: 'officer', capability: 'members.manage', allowed: false },
  { role: 'officer', capability: 'settings.write', allowed: false },
  { role: 'officer', capability: 'catalogue.write', allowed: false },
  { role: 'officer', capability: 'data.enter', allowed: true },
  // 0078 seeded the board's capabilities in the same grid: officers write and
  // edit, only admins delete.
  { role: 'admin', capability: 'guide.write', allowed: true },
  { role: 'admin', capability: 'guide.edit', allowed: true },
  { role: 'admin', capability: 'guide.delete', allowed: true },
  { role: 'officer', capability: 'guide.write', allowed: true },
  { role: 'officer', capability: 'guide.edit', allowed: true },
  { role: 'officer', capability: 'guide.delete', allowed: false },
  // 0410: officers and admins word the Discord messages.
  { role: 'admin', capability: 'discord.messages', allowed: true },
  { role: 'officer', capability: 'discord.messages', allowed: true },
];

/** The grant that motivated all of this: officers approve player claims, so
 *  somebody ticks this box, and the page then has to stop calling them a
 *  non-admin who may not save anything. */
const OFFICER_MANAGES_MEMBERS: RolePermission[] = SEEDED.map((grant) =>
  grant.role === 'officer' && grant.capability === 'members.manage'
    ? { ...grant, allowed: true }
    : grant,
);

group('the section map', () => {
  test('every group has at least one section', () => {
    for (const entry of ADMIN_GROUPS) {
      expect(sectionsIn(entry.group).length, entry.group).toBeGreaterThan(0);
    }
  });

  test('no section belongs to a group that does not exist', () => {
    const known = new Set(ADMIN_GROUPS.map((entry) => entry.group));
    for (const section of ADMIN_SECTIONS) {
      expect(known.has(section.group), section.id).toBe(true);
    }
  });

  test('capabilities named here are ones the schema actually checks', () => {
    // A capability with no policy behind it reads as "denied" and looks
    // exactly like working correctly, so a typo here would silently tell
    // an admin they lack a permission nobody can hold. These four are the
    // set 0045 registered; adding one means adding the policy first.
    const known = new Set([
      'members.manage',
      'settings.write',
      'catalogue.write',
      'announcement.read',
      'announcement.write',
      'announcement.edit',
      'announcement.delete',
      'guide.write',
      'guide.edit',
      'guide.delete',
      'data.enter',
      // 0410: discord_message_settings' read policy and its four RPCs.
      'discord.messages',
    ]);
    for (const section of ADMIN_SECTIONS) {
      if (section.requires?.kind === 'capability') {
        expect(known.has(section.requires.capability), section.id).toBe(true);
      }
    }
  });

  test('game rank is never a requirement', () => {
    // 0045 keeps R1-R5 a label on purpose: a promotion in the game must not
    // hand out write access here. This fails if somebody wires it up.
    const asJson = JSON.stringify(ADMIN_SECTIONS);
    for (const rank of ['R1', 'R2', 'R3', 'R4', 'R5', 'game_rank']) {
      expect(asJson).not.toContain(rank);
    }
  });
});

group('holds', () => {
  test('an admin satisfies both shapes of requirement', () => {
    expect(holds({ kind: 'role', role: 'admin' }, 'admin', SEEDED)).toBe(true);
    expect(holds({ kind: 'capability', capability: 'settings.write' }, 'admin', SEEDED)).toBe(true);
  });

  test('a granted capability is not the admin role', () => {
    // The distinction the old page could not make. join_codes still keys on
    // the role itself, so members.manage does not open Invitations.
    const officer = OFFICER_MANAGES_MEMBERS;
    expect(holds({ kind: 'capability', capability: 'members.manage' }, 'officer', officer)).toBe(
      true,
    );
    expect(holds({ kind: 'role', role: 'admin' }, 'officer', officer)).toBe(false);
  });

  test('a missing grant row denies, the same as a revoked one', () => {
    expect(holds({ kind: 'capability', capability: 'settings.write' }, 'member', [])).toBe(false);
    expect(holds({ kind: 'capability', capability: 'settings.write' }, undefined, SEEDED)).toBe(
      false,
    );
  });

  test('a read-only section needs nothing', () => {
    expect(holds(null, undefined, undefined)).toBe(true);
  });
});

group('what a group tells you', () => {
  test('an admin is told nothing is missing anywhere', () => {
    for (const entry of ADMIN_GROUPS) {
      expect(missingIn(entry.group, 'admin', SEEDED), entry.group).toEqual([]);
    }
  });

  test('a member is short of every requirement the group has', () => {
    expect(missingIn('access', 'member', SEEDED)).toEqual([
      { kind: 'capability', capability: 'members.manage' },
      { kind: 'role', role: 'admin' },
    ]);
    expect(canWriteAnything('access', 'member', SEEDED)).toBe(false);
  });

  test('one requirement is named once however many sections ask for it', () => {
    // Access asks for members.manage twice. Saying so twice in one sentence
    // reads as a fault in the page.
    const missing = missingIn('access', 'member', SEEDED);
    const capabilities = missing.filter((entry) => entry.kind === 'capability');
    expect(capabilities).toHaveLength(1);
  });

  test('an officer with members.manage is short only of the admin role', () => {
    const officer = OFFICER_MANAGES_MEMBERS;
    expect(missingIn('access', 'officer', officer)).toEqual([{ kind: 'role', role: 'admin' }]);
    // And is told the group is partly theirs rather than closed.
    expect(canWriteAnything('access', 'officer', officer)).toBe(true);
  });

  test('a group with no writable section at all still reports honestly', () => {
    // An officer the grid denies the board's capabilities too: with guide.write
    // they CAN write one thing in the shared group (the event guides).
    const officer = OFFICER_MANAGES_MEMBERS.map((grant) =>
      grant.capability.startsWith('guide.') ? { ...grant, allowed: false } : grant,
    );
    expect(canWriteAnything('catalogue', 'officer', officer)).toBe(false);
    // Shared (id `catalogue`): the catalogue, the event guides, and the pin
    // list an admin keeps.
    expect(missingIn('catalogue', 'officer', officer)).toEqual([
      // Site values (2026-11-24) is the group's first section, and an admin's.
      { kind: 'role', role: 'admin' },
      { kind: 'capability', capability: 'catalogue.write' },
      { kind: 'capability', capability: 'guide.write' },
    ]);
  });

  test('an officer with guide.write can write in the shared group, and is not told otherwise', () => {
    expect(canWriteAnything('catalogue', 'officer', OFFICER_MANAGES_MEMBERS)).toBe(true);
  });

  test('sections that only read are never listed as missing', () => {
    // Shared holds two read-only screens beside the ones that need a grant.
    expect(missingIn('catalogue', 'member', SEEDED)).toEqual([
      // Site values (2026-11-24) is the group's first section, and an admin's.
      { kind: 'role', role: 'admin' },
      { kind: 'capability', capability: 'catalogue.write' },
      { kind: 'capability', capability: 'guide.write' },
    ]);
  });
});

group('describe', () => {
  test('a capability uses the label the database gave it', () => {
    const wording = describeRequirement({ kind: 'capability', capability: 'members.manage' }, [
      { capability: 'members.manage', label: 'Manage members', description: '', sort_order: 10 },
    ]);
    expect(wording).toBe('"Manage members"');
  });

  test('an unlabelled capability falls back to its name rather than nothing', () => {
    const wording = describeRequirement({ kind: 'capability', capability: 'members.manage' }, []);
    expect(wording).toBe('"members.manage"');
  });

  test('a role requirement says so plainly', () => {
    expect(describeRequirement({ kind: 'role', role: 'admin' }, [])).toBe('the admin role');
  });
});

group('who may open settings at all', () => {
  test('member and above', () => {
    expect(mayOpenSettings('member')).toBe(true);
    expect(mayOpenSettings('officer')).toBe(true);
    expect(mayOpenSettings('admin')).toBe(true);
  });

  // The case that prompted this: an account signed in with no role saw five
  // groups of alliance settings and read it as "I am nearly in".
  test('a viewer and a session that has not answered do not', () => {
    expect(mayOpenSettings('viewer')).toBe(false);
    expect(mayOpenSettings(undefined)).toBe(false);
    expect(mayOpenSettings(null)).toBe(false);
  });
});

group('the sections a reader may use', () => {
  test('an admin gets every section of a group', () => {
    for (const { group: name } of ADMIN_GROUPS) {
      expect(usableSectionsIn(name, 'admin', SEEDED)).toHaveLength(sectionsIn(name).length);
    }
  });

  // The distinction this function exists for: a form nobody may submit is not
  // drawn, while the read-only screens in the same group still are.
  test('a member keeps the read-only screens and loses the forms', () => {
    const usable = usableSectionsIn('display', 'member', SEEDED);
    expect(usable.length).toBeGreaterThan(0);
    expect(usable.length).toBeLessThan(sectionsIn('display').length);
    expect(usable.every((section) => section.requires === null)).toBe(true);
  });

  test('an officer who manages members gets those sections and not the rest', () => {
    const usable = usableSectionsIn('access', 'officer', OFFICER_MANAGES_MEMBERS);
    const ids = usable.map((section) => section.id);
    expect(ids).toContain('members-heading' as string);
    // Invitations are admin-only, so that one stays out even for this officer —
    // holding members.manage is not the same as holding the role.
    expect(ids).not.toContain('join-codes-heading' as string);
    expect(usable.some((section) => section.requires?.kind === 'role')).toBe(false);
  });

  test('a group with nothing usable comes back empty rather than partly drawn', () => {
    // Operations is Discord alone since 0200, and Discord is an admin's.
    expect(usableSectionsIn('operations', 'member', SEEDED)).toHaveLength(0);
  });

  test('Event guides is offered to whoever holds guide.write, not to a member without it', () => {
    expect(usableSectionsIn('catalogue', 'officer', SEEDED).map((s) => s.heading)).toContain(
      'Event guides',
    );
    expect(usableSectionsIn('catalogue', 'member', SEEDED).map((s) => s.heading)).not.toContain(
      'Event guides',
    );
  });

  test('the shared screens that only read stay open to a member', () => {
    expect(usableSectionsIn('catalogue', 'member', SEEDED).map((s) => s.heading)).toEqual([
      'Collector health',
      'Unrecognized commands',
    ]);
  });
});
