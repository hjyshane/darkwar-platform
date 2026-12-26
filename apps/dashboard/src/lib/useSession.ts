import { useQuery } from '@tanstack/react-query';
import { effectiveRole, usePreviewRole } from './previewRole';
import { supabase } from './supabase';

export type AppRole = 'viewer' | 'community' | 'member' | 'officer' | 'admin';

/** What current_app_role() said, as a dashboard role. Anything not listed
 * reads as a viewer — which is how a community account (0282) was shown the
 * join-code screen until it was named here. */
export function sessionRole(role: unknown): AppRole {
  return role === 'community' || role === 'member' || role === 'officer' || role === 'admin'
    ? role
    : 'viewer';
}

export interface SessionState {
  email: string | null;
  role: AppRole;
  /** The auth uuid, for the few places that have to name the caller in a row
   * they are writing — recording activity (0114) is the first. Read from the
   * session that was already fetched here rather than by a second
   * `auth.getUser()` round trip at every call site. Null when signed out. */
  userId: string | null;
  /** The character this account is, or null when nobody has linked it.
   *
   * Only an admin can set this (0066: `approve_player_claim` is the one
   * writer), so it is a fact about the account rather than something the
   * client asserts. It rides along on the row this hook already reads,
   * because the alternative is every screen that wants to say "this one is
   * yours" doing its own lookup — and the hive board is the first screen
   * where that sentence is the point rather than a nicety.
   */
  playerId: string | null;
  /** The role current_app_role() really returned. Differs from `role` only
   * while an admin is previewing another role (previewRole.ts). */
  realRole?: AppRole;
  /** The account was made by signing in with the game (0365): its address is
   * a placeholder nobody reads, and it signs in only with the game. Set by the
   * game-login function in app_metadata, which only the service role writes. */
  madeByGame?: boolean;
  /** The character name such an account was made for, to call it by. */
  gameName?: string | null;
  /** Its character's game UID, as text: the code form starts from it. */
  gameUid?: string | null;
}

/** What to call the signed-in account: its address, or for an account the game
 * made, its character. */
export function accountLabel(
  session: Pick<SessionState, 'email' | 'madeByGame' | 'gameName'>,
): string {
  if (session.madeByGame && session.gameName) return session.gameName;
  return session.email ?? '';
}

/** Whether the game made this account, and its character's name (0365). */
export function gameAccount(
  user:
    | {
        app_metadata?: Record<string, unknown>;
        user_metadata?: Record<string, unknown>;
      }
    | null
    | undefined,
): { madeByGame: boolean; gameName: string | null; gameUid: string | null } {
  const madeByGame = user?.app_metadata?.made_by_game === true;
  const name = user?.user_metadata?.name;
  const uid = user?.app_metadata?.game_uid;
  return {
    madeByGame,
    gameName: madeByGame && typeof name === 'string' && name.trim() !== '' ? name.trim() : null,
    gameUid: madeByGame && typeof uid === 'string' && /^[0-9]{6,19}$/.test(uid) ? uid : null,
  };
}

/** Who the viewer is, as the database sees it.
 *
 * `role` comes from current_app_role(), not from anything the client asserts — the
 * same value RLS uses. It is here to EXPLAIN what is visible, never to
 * decide it: hiding a panel because the role looks low would be decoration,
 * since the rows are already filtered server-side either way.
 *
 * Signed out, and signed in without a role row, both read 'viewer', which
 * is what current_app_role() falls back to.
 */
export function useSession() {
  const preview = usePreviewRole();
  const query = useQuery({
    queryKey: ['session'],
    queryFn: async (): Promise<SessionState> => {
      const { data } = await supabase.auth.getSession();
      const email = data.session?.user.email ?? null;
      const userId = data.session?.user.id ?? null;
      if (email === null) {
        return { email: null, role: 'viewer', userId: null, playerId: null };
      }
      // A viewer's own row is readable via the self_read policy; no row at
      // all is the normal state for an account nobody has admitted yet.
      //
      // The role is asked of current_app_role() rather than read off the
      // row: since 0193 it is the role in the alliance being viewed, which
      // the row cannot know. Same function every policy calls.
      const [own, role] = await Promise.all([
        supabase
          .from('app_users')
          .select('player_id')
          .eq('user_id', data.session?.user.id ?? '')
          .limit(1),
        supabase.rpc('current_app_role'),
      ]);
      // A failed read is not an answer. Taking it for "no role" put a signed-in
      // member in front of the sign-in page and dropped whatever they were typing.
      if (own.error) throw new Error(`account query failed: ${own.error.message}`);
      if (role.error) throw new Error(`role query failed: ${role.error.message}`);
      const row = own.data?.[0];
      return {
        email,
        userId,
        playerId: row?.player_id ?? null,
        role: sessionRole(role.data),
        ...gameAccount(data.session?.user),
      };
    },
  });
  // "View as" (previewRole.ts): an admin sees the screens of another role.
  // Applied here so every screen that asks for the role gets the same answer.
  const data = query.data;
  if (data === undefined || effectiveRole(data.role, preview) === data.role) {
    return query;
  }
  return {
    ...query,
    data: { ...data, role: effectiveRole(data.role, preview), realRole: data.role },
  };
}
