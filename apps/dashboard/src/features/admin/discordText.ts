import type { Translate } from '../../lib/i18n/core';

/** What Settings › Operations › Discord calls each message, and what it says
 *  about when one is sent. Functions over `t` rather than a table of keys,
 *  so the translation check finds every string. */

export function eventLabel(t: Translate, event: string): string {
  const labels: Record<string, string> = {
    notices: t('Notices'),
    guides: t('Guides'),
    schedule_reminder: t('Calendar reminders'),
    rank_period: t('Rank period'),
    departures: t('Departures'),
    treasure_spots: t('Treasure spots'),
    member_attacked: t('Under attack'),
    shield_alert: t('Shield alerts'),
    gift_key_expired: t('Gift key expired'),
    gift_key_expired_officers: t('Gift keys expired (officers)'),
    player_claim: t('Character claims'),
    new_signup: t('New sign-ups'),
    data_stalled: t('Collection stopped'),
    sync_stalled: t('Collector offline'),
    phone_relay: t('Phone tunnel address'),
    disk_high: t('Database disk'),
    job_failed: t('Database job failed'),
    sync_rejected: t('Refused rows'),
    automation_stopped: t('Automation stopped'),
    collector_disk_low: t('Collector disk nearly full'),
    test: t('Channel test'),
    message_test: t('Message test'),
  };
  return labels[event] ?? event;
}

export function groupLabel(t: Translate, id: string): string {
  const labels: Record<string, string> = {
    posts: t('Posts'),
    reports: t('Reports'),
    members: t('Member alerts'),
    officers: t('Officer alerts'),
    system: t('Collector and database'),
  };
  return labels[id] ?? t('Other');
}

/** When a message is sent, and what keeps it from being sent twice. */
export function deliveryNote(t: Translate, event: string): string | null {
  switch (event) {
    case 'rank_period':
      return t(
        'Tier counts, why anybody is ungraded, and who changed rank. Once per period per scoring version.',
      );
    case 'departures':
      return t(
        'One message per departure. Only when a complete roster capture confirms it, and only after six hours — a capture still in progress looks exactly like half the alliance leaving.',
      );
    case 'guides':
      return t(
        'The title, kind and body of a guide, when somebody publishes it. Editing a published guide does not post again; unpublishing and publishing does.',
      );
    case 'notices':
      return t(
        'A notice, once it is live — one with a start date next Saturday waits until then. Fixing a typo does not post again; moving the start date does. Switching this on reaches back one week only, so it cannot empty months of standing notices into the channel.',
      );
    case 'player_claim':
      return t(
        'One message per member waiting to be linked to a player. No time window: an old claim is the most overdue one, not the least. Deciding it is what stops it being pending.',
      );
    case 'schedule_reminder':
      return t(
        'Reminders on schedule entries, at the times each entry asks for. The channel picked here is only the fallback — an entry follows its category’s channel, so one board can announce in its own place. A reminder missed while the collector was off is discarded, not sent late: it would announce something that already happened.',
      );
    case 'shield_alert':
      return t(
        'A member who turned it on for their own character, on their account page, is mentioned here an hour and ten minutes before that base’s shield ends (their choice of times). Only while a roster of this alliance holds the character, and only for an account with Discord linked. The shield is as the map last saw it, so a base shielded again since gets an alert it no longer needs; the message says how old the reading is. On the kill day it also mentions them when their base, seen with a shield, is seen twice without it — once per shield, at most every ten minutes. Sent by the database, like calendar reminders.',
      );
    case 'member_attacked':
      return t(
        'On the kill day only (Saturday 02:00 to Sunday 02:00 UTC): when enemies hit a member’s base, the member is named here and mentioned if their account has Discord linked. A rally on them is told at once, with when it sets off; attacks at most every ten minutes per member, with a count and who hit them. Attacks land seconds after they show on the map, so this says “being hit”, not “coming”. Only what the collector’s map view sees: keep the hive on its screen. Sent by the database, like calendar reminders.',
      );
    case 'gift_key_expired':
      return t(
        'When the Gift Center refuses a member’s key, that member is mentioned here with a link to scan the QR again — their codes wait until they do. Only a character linked to an account with Discord linked, only while this alliance still sends it codes (not Left out), and once per expiry. Keys are found expired only when a code is sent with them, so these come in a burst as a new code goes out. Sent by the database, like calendar reminders.',
      );
    case 'gift_key_expired_officers':
      return t(
        'Every expired key nobody was mentioned for — no site account (an invite-link key), no Discord linked, or the Gift key expired alert switched off — as one list, with the reason beside each name, so an officer can send a new invite link. Waits for 15 quiet minutes after the newest expiry so one code going out makes one message; an expiry an hour old goes out regardless. Only expiries from the last day: switching this on does not post old ones.',
      );
    case 'new_signup':
      return t(
        'A Discord sign-in that redeemed no join code, so it can see nothing and no table records it. One message per account, ever — signing in again does not repeat it, and redeeming a code ends it. Carries no name or email: they have not proved they belong here yet.',
      );
    case 'sync_stalled':
      return t(
        'Ten minutes of silence from a collector, as one message per outage, not one per check. Sent by the database, so it still goes out when the collector’s PC is down.',
      );
    case 'disk_high':
      return t(
        'The database passed 7.5 GB of its 8 GB disk. Checked once a day, after the retention pass, and repeated each day while it stays over. Deleting rows does not lower the size until the tables are rewritten — see the retention runbook.',
      );
    case 'job_failed':
      return t(
        'A scheduled job in the database, or one alert detector, whose latest run failed. Checked every ten minutes, one message a day for each. Without this a job can fail for weeks with nothing on the site to show it.',
      );
    case 'sync_rejected':
      return t(
        'Rows a collector sent that the database refused after every retry. They stay on the collector’s PC and are not sent again by themselves. One message a day for each collector while any are held.',
      );
    case 'automation_stopped':
      return t(
        'The automation on a collector’s PC has not reached its game window for half an hour, so nothing it does by itself is being done. Usually the BlueStacks window is closed. One message a day for each collector while it lasts.',
      );
    case 'collector_disk_low':
      return t(
        'A collector’s PC has less than 20 GB free on the disk it writes to. When the disk is full, nothing more is collected there. One message a day for each collector while it lasts.',
      );
    case 'data_stalled':
      return t(
        'The process is alive and reporting, but two hours have passed without a packet. This is the failure the board cannot show you: the figures simply stop moving while everything on screen still says healthy.',
      );
    case 'phone_relay':
      return t(
        'The game server moved to an address the phone’s WireGuard tunnel does not carry. The game keeps working, but nothing is collected from the phone until the new address is added; the message says what to enter. Checked every few minutes, one message per new address.',
      );
    case 'treasure_spots':
      return t(
        'Every Large Treasure Spot the sweep can see — the lanterns still hiding one and the spots already open — as a list of the game’s own coordinates (#580[X:456 Y:261]), one message per server, at most twice around each Miasma Burst: in the half hour before it, and from half an hour after it once the sweep has seen the new spots. Tick servers to hear about only those; none ticked means every server the sweep covers. Only while Season 4 is the current season; off-season it sends nothing even when switched on.',
      );
    default:
      return null;
  }
}
