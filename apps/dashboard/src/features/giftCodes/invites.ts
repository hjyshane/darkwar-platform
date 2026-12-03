// The member's side of an invite link (0363): signed out, the link's secret is
// all there is. What the invite opens, submitting a scan, and asking how the
// store's check of it went.

import { giftInviteHash } from '../../lib/route';
import { supabase } from '../../lib/supabase';
import type { ScannedLogin } from '../account/GiftKeyQr';

export interface GiftInviteInfo {
  alliance_name: string;
  label: string | null;
  expires_at: string;
  usable: boolean;
}

export interface GiftInviteScan {
  status: 'pending' | 'verifying' | 'saved' | 'refused';
  error: string | null;
  name: string | null;
}

/** The full address of an invite, to paste into Discord. */
export function inviteUrl(secret: string, origin: string): string {
  return `${origin}/${giftInviteHash(secret)}`;
}

/** What an invite opens, or null when the secret opens nothing. */
export async function fetchInviteInfo(secret: string): Promise<GiftInviteInfo | null> {
  const { data, error } = await supabase.rpc('gift_invite_info', { p_secret: secret });
  if (error) {
    throw new Error(error.message);
  }
  return ((data ?? [])[0] as GiftInviteInfo | undefined) ?? null;
}

/** Hand a finished scan to the database, which checks it with the store before
 * saving anything. Returns the id to ask about. */
export async function submitInviteScan(secret: string, login: ScannedLogin): Promise<string> {
  const { data, error } = await supabase.rpc('submit_gift_invite_scan', {
    p_secret: secret,
    p_game_uid: login.uid,
    p_uuid: login.key,
    p_store: login.store,
    p_name: login.name,
  });
  if (error) {
    throw new Error(error.message);
  }
  return data;
}

export async function fetchInviteScan(
  secret: string,
  linkId: string,
): Promise<GiftInviteScan | null> {
  const { data, error } = await supabase.rpc('gift_invite_scan_status', {
    p_secret: secret,
    p_link_id: linkId,
  });
  if (error) {
    throw new Error(error.message);
  }
  return ((data ?? [])[0] as GiftInviteScan | undefined) ?? null;
}

/** Settled: the store said yes or no. Until then the page keeps asking. */
export function scanSettled(scan: GiftInviteScan | null | undefined): boolean {
  return scan?.status === 'saved' || scan?.status === 'refused';
}
