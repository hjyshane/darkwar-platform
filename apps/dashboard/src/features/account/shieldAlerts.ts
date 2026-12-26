import { formatAge } from '../../lib/freshness';
import { type Translate, english } from '../../lib/i18n/core';

/** One character of the signed-in account, as `my_shield_alerts()` (0367) gives it. */
export interface ShieldAlertRow {
  player_id: string;
  game_uid: number;
  name: string | null;
  enabled: boolean;
  shield_end_at: string | null;
  seen_at: string | null;
  /** The alliance of ours whose roster holds the character; null when none does. */
  alliance_code: string | null;
  channel_ready: boolean;
  discord_linked: boolean;
  last_queued_at: string | null;
  last_delivered_at: string | null;
  last_error: string | null;
}

/** How the base looked the last time the map saw it, and how long ago that was.
 * When a shield ends cannot be known (0443). */
export function shieldLine(row: ShieldAlertRow, now: Date, t: Translate = english): string {
  if (row.seen_at === null) {
    return t('Not seen on the map yet');
  }
  const up = row.shield_end_at !== null && new Date(row.shield_end_at) > new Date(row.seen_at);
  const seen = t('seen {age}', { age: formatAge(row.seen_at, now, t) });
  return `${up ? t('Shielded') : t('No shield')} · ${seen}`;
}

/** What stops this character's alerts, beyond the account's Discord link
 * (said once, above the list). Only what a reader can act on or report. */
export function rowProblems(row: ShieldAlertRow, t: Translate = english): string[] {
  if (row.alliance_code === null) {
    return [t('Not on our alliance roster: no alert can go out.')];
  }
  if (!row.channel_ready) {
    return [t('Your alliance has not picked a Discord channel for these yet.')];
  }
  return [];
}

/** The answer of `send_shield_alert_test`, as a sentence. */
export function testMessage(status: string, t: Translate = english): string {
  switch (status) {
    case 'queued':
      return t('Test queued: it should appear in Discord within a minute.');
    case 'too_soon':
      return t('A test went out in the last ten minutes. Try again later.');
    case 'no_discord':
      return t('Not connected to Discord. Alerts mention you by your Discord account.');
    case 'not_on_roster':
      return t('Not on our alliance roster: no alert can go out.');
    case 'no_channel':
      return t('Your alliance has not picked a Discord channel for these yet.');
    default:
      return t('That character is not linked to your account.');
  }
}

/** The name Discord gave for a linked identity, for "Discord: …". */
export function discordName(identityData: Record<string, unknown> | undefined): string | null {
  if (identityData === undefined) {
    return null;
  }
  for (const key of ['global_name', 'full_name', 'name', 'user_name']) {
    const value = identityData[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return value;
    }
  }
  // The custom_claims Supabase keeps for Discord carry the display name too.
  const claims = identityData.custom_claims;
  if (claims !== null && typeof claims === 'object') {
    const global = (claims as Record<string, unknown>).global_name;
    if (typeof global === 'string' && global.trim() !== '') {
      return global;
    }
  }
  return null;
}
