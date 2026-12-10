import { PING_ROLE_ID, pingRole } from './alarmLogic';

/** Whom an alarm pings (0380), with no database in sight.
 *
 * A BOARD pings a role (`ping_role_id`), @everyone (`ping_everyone`), or
 * nobody. An ENTRY follows its board unless it says otherwise in
 * `schedule_events.ping`: null follows, 'none' pings nobody, 'everyone' pings
 * @everyone, digits ping that role. The view 0380 rewrites resolves exactly
 * this, and `effectivePing` restates it so the tab says what Discord will see.
 *
 * @everyone is a SETTING. Typed into a message it stays text: the payload
 * opens it only for an alarm whose board or entry says so.
 */

export type PingMode = 'none' | 'everyone' | 'role';
/** An entry's choice: its board's ping, or one of its own. */
export type EntryPingMode = 'board' | PingMode;

export interface PingChoice<M extends string = PingMode> {
  mode: M;
  /** The role ID typed; kept while another mode is picked, used only for 'role'. */
  role: string;
}

/** Whom an alarm actually pings. */
export interface Ping {
  everyone: boolean;
  role: string | null;
}

export const NO_PING: Ping = { everyone: false, role: null };

/** A board's ping as the picker shows it. A board with both set (only the
 *  database allows that) reads as @everyone, and keeps its role typed in. */
export function boardChoice(board: {
  pingRoleId: string | null;
  pingEveryone: boolean;
}): PingChoice {
  const role = board.pingRoleId ?? '';
  if (board.pingEveryone) {
    return { mode: 'everyone', role };
  }
  return { mode: role === '' ? 'none' : 'role', role };
}

/** The board columns for a choice. Throws on a role that is not a role ID. */
export function boardColumns(choice: PingChoice): {
  pingRoleId: string | null;
  pingEveryone: boolean;
} {
  if (choice.mode === 'role') {
    const role = pingRole(choice.role);
    if (role === null) {
      throw new Error('Type the role ID to ping, or pick another ping.');
    }
    return { pingRoleId: role, pingEveryone: false };
  }
  return { pingRoleId: null, pingEveryone: choice.mode === 'everyone' };
}

/** An entry's stored `ping` as the picker shows it. */
export function entryChoice(ping: string | null): PingChoice<EntryPingMode> {
  if (ping === null) {
    return { mode: 'board', role: '' };
  }
  if (ping === 'none' || ping === 'everyone') {
    return { mode: ping, role: '' };
  }
  return { mode: 'role', role: ping };
}

/** The `schedule_events.ping` value for a choice. Throws on a bad role ID. */
export function entryColumn(choice: PingChoice<EntryPingMode>): string | null {
  switch (choice.mode) {
    case 'board':
      return null;
    case 'none':
    case 'everyone':
      return choice.mode;
    case 'role': {
      const role = pingRole(choice.role);
      if (role === null) {
        throw new Error('Type the role ID to ping, or pick another ping.');
      }
      return role;
    }
  }
}

/** Whom an entry's alarms ping: 0380's view, restated. No board pings nobody. */
export function effectivePing(
  entryPing: string | null,
  board: { pingRoleId: string | null; pingEveryone: boolean } | undefined,
): Ping {
  if (entryPing === null) {
    return board === undefined ? NO_PING : { everyone: board.pingEveryone, role: board.pingRoleId };
  }
  if (entryPing === 'everyone') {
    return { everyone: true, role: null };
  }
  return PING_ROLE_ID.test(entryPing) ? { everyone: false, role: entryPing } : NO_PING;
}

/** `@everyone`, `role 1234…`, both, or `no ping`. */
export function pingText(ping: Ping): string {
  const parts = [
    ...(ping.everyone ? ['@everyone'] : []),
    ...(ping.role === null ? [] : [`role ${ping.role}`]),
  ];
  return parts.length === 0 ? 'no ping' : `pings ${parts.join(' and ')}`;
}

/** Whether the picker's role box holds something the database would refuse. */
export function roleIsBad(choice: PingChoice<string>): boolean {
  return choice.mode === 'role' && !PING_ROLE_ID.test(choice.role.trim());
}
