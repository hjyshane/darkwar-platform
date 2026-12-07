import { supabase } from '../../lib/supabase';

/** One of your characters for the store's daily reward reader, as
 * `my_site_daily()` (0373) gives it. The key itself never comes back. */
export interface SiteDailyRow {
  game_uid: number;
  name: string;
  /** A saved Gift Center key that has not expired: one the reader can use. */
  usable: boolean;
  /** Opted in: read once a day while the officers have the reader on. */
  joined: boolean;
  /** Also claims what is ready after the reads (0375). Absent before 0375 is
   * pushed, which hides the choice. */
  claim?: boolean;
}

/** Under the Gift Center key query's own key, so linking or removing a key
 * there (which invalidates ['my-gift-keys']) refreshes this list too. */
export const SITE_DAILY_QUERY = ['my-gift-keys', 'site-daily'] as const;

/** Null before 0373 is pushed (PGRST202: no such function), so the account
 * page shows no section rather than an error. */
export async function fetchMySiteDaily(): Promise<SiteDailyRow[] | null> {
  const { data, error } = await supabase.rpc('my_site_daily');
  if (error?.code === 'PGRST202') {
    return null;
  }
  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as SiteDailyRow[];
}

/** Opt one of your own characters in or out. The database refuses a character
 * that is not linked to you, and opting in without a working key. */
export async function setMySiteDaily(gameUid: number, enabled: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_my_site_daily', {
    p_game_uid: gameUid,
    p_enabled: enabled,
  });
  if (error) {
    throw new Error(error.message);
  }
}

/** Turn claiming on or off for one of your own characters (0375). The
 * database refuses a character that is not linked to you, and turning it on
 * for one that is not opted in to the reads. */
export async function setMySiteDailyClaim(gameUid: number, claim: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_my_site_daily_claim', {
    p_game_uid: gameUid,
    p_claim: claim,
  });
  if (error) {
    throw new Error(error.message);
  }
}
