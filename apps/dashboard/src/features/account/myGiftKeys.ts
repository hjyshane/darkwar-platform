import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import type { Store } from './storeQr';

/** One of your characters and its Gift Center key, from `my_gift_keys` (0273,
 * 0357, 0361, 0368). The key itself never comes back - only whether there is
 * one, read from the alliance that sends that character's codes. */
export interface MyKey {
  game_uid: number;
  name: string;
  has_key: boolean;
  updated_at: string | null;
  /** When the Gift Center refused the key (0357); null while it works. Soon after
   * `updated_at` it never worked, rather than ran out: `refusedWhenNew`. */
  expired_at: string | null;
  /** The web store the key came from (0361); null without a key. */
  store: Store | null;
  /** The alliance whose gift codes use this key (0368): the one of ours whose
   * roster holds the character, else the one on screen. Its tag, else its name;
   * null with no alliance of ours at all. */
  alliance_code: string | null;
  /** Whether that alliance is the one on screen. An alt in our other alliance
   * is saved there, so the page says where. */
  alliance_on_screen: boolean | null;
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

/** Your characters whose key the Gift Center has refused: their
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
