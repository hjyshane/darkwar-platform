import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import type { Store } from './storeQr';

/** One of your characters and its Gift Center key, from `my_gift_keys` (0273,
 * 0357, 0361). The key itself never comes back - only whether there is one. */
export interface MyKey {
  game_uid: number;
  name: string;
  has_key: boolean;
  updated_at: string | null;
  /** When the Gift Center refused the key as expired (0357); null while it works. */
  expired_at: string | null;
  /** The web store the key came from (0361); null without a key. */
  store: Store | null;
}

export async function fetchMyKeys(): Promise<MyKey[]> {
  const { data, error } = await supabase.rpc('my_gift_keys');
  if (error) {
    throw new Error(`could not load your Gift Center keys: ${error.message}`);
  }
  return (data ?? []) as MyKey[];
}

/** The same query the account page's Gift Center key section reads, so a key
 * linked there clears the expiry banner (GiftKeyAlert) with no second fetch.
 * Off while signed out: there is nobody to ask about. */
export function useMyGiftKeys(enabled = true) {
  return useQuery({ queryKey: ['my-gift-keys'], queryFn: fetchMyKeys, enabled });
}

/** Your characters whose key the Gift Center has refused as expired: their
 * codes wait until they link again (0357). A character with no key at all is
 * not here - it never had one to run out. */
export function expiredKeys(rows: readonly MyKey[]): MyKey[] {
  return rows.filter((row) => row.has_key && row.expired_at !== null);
}

/** What a "Later" press set aside: these characters' keys, expired at these
 * times. A key that runs out afterwards - another character's, or this one's
 * again after a new link - is news and shows the banner again. */
export function expirySignature(expired: readonly MyKey[]): string {
  return expired
    .map((row) => `${row.game_uid}:${row.expired_at}`)
    .sort()
    .join(',');
}
