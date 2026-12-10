import { describe, expect, test } from 'vitest';
import {
  boardChoice,
  boardColumns,
  effectivePing,
  entryChoice,
  entryColumn,
  pingText,
  roleIsBad,
} from './ping';

const ROLE = '123456789012345678';

describe('a board', () => {
  test('reads back as the picker shows it', () => {
    expect(boardChoice({ pingRoleId: null, pingEveryone: false })).toEqual({
      mode: 'none',
      role: '',
    });
    expect(boardChoice({ pingRoleId: ROLE, pingEveryone: false })).toEqual({
      mode: 'role',
      role: ROLE,
    });
    // Both set (only the database allows it): @everyone, the role kept typed in.
    expect(boardChoice({ pingRoleId: ROLE, pingEveryone: true })).toEqual({
      mode: 'everyone',
      role: ROLE,
    });
  });

  test('writes one ping: @everyone clears the role, a role clears @everyone', () => {
    expect(boardColumns({ mode: 'everyone', role: ROLE })).toEqual({
      pingRoleId: null,
      pingEveryone: true,
    });
    expect(boardColumns({ mode: 'role', role: ` ${ROLE} ` })).toEqual({
      pingRoleId: ROLE,
      pingEveryone: false,
    });
    expect(boardColumns({ mode: 'none', role: ROLE })).toEqual({
      pingRoleId: null,
      pingEveryone: false,
    });
  });

  test('refuses "a role" with no role, or one that is not an ID', () => {
    expect(() => boardColumns({ mode: 'role', role: '' })).toThrow(/role ID/);
    expect(() => boardColumns({ mode: 'role', role: '@Officers' })).toThrow(/17 to 20 digits/);
    expect(roleIsBad({ mode: 'role', role: '12' })).toBe(true);
    expect(roleIsBad({ mode: 'everyone', role: '12' })).toBe(false);
  });
});

describe('an entry', () => {
  test('null follows the board; the rest round-trip', () => {
    for (const stored of [null, 'none', 'everyone', ROLE]) {
      expect(entryColumn(entryChoice(stored))).toBe(stored);
    }
    expect(entryChoice(null).mode).toBe('board');
  });

  test("pings what 0380's view resolves", () => {
    const board = { pingRoleId: ROLE, pingEveryone: false };
    expect(effectivePing(null, board)).toEqual({ everyone: false, role: ROLE });
    expect(effectivePing('none', board)).toEqual({ everyone: false, role: null });
    expect(effectivePing('everyone', board)).toEqual({ everyone: true, role: null });
    expect(effectivePing('876543210987654321', { pingRoleId: null, pingEveryone: true })).toEqual({
      everyone: false,
      role: '876543210987654321',
    });
    // No board: nobody, unless the entry says otherwise.
    expect(effectivePing(null, undefined)).toEqual({ everyone: false, role: null });
    expect(effectivePing('everyone', undefined)).toEqual({ everyone: true, role: null });
  });

  test('says whom it pings', () => {
    expect(pingText({ everyone: false, role: null })).toBe('no ping');
    expect(pingText({ everyone: true, role: null })).toBe('pings @everyone');
    expect(pingText({ everyone: true, role: ROLE })).toBe(`pings @everyone and role ${ROLE}`);
  });
});
