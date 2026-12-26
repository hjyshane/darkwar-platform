import type { GiftCode, GiftFeed, GiftMember, GiftRunner, SiteDaily } from './data';

/** What one (code, player) pair is, in words. Unknown statuses are shown as
 * they come: a status this page does not know yet is the worker's news, not
 * something to hide behind a dash. */
export function claimLabel(status: string | undefined): string {
  switch (status) {
    case undefined:
      return '—';
    case 'queued':
      return 'waiting';
    case 'running':
      return 'sending';
    case 'done':
      return 'received';
    case 'already':
      return 'had it';
    case 'expired':
      return 'expired';
    case 'invalid':
      return 'not a code';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    default:
      return status;
  }
}

/** Whether a code may still be claimed. Expired and invalid ones may not. */
export function isLive(code: Pick<GiftCode, 'status'>): boolean {
  return code.status === 'unverified' || code.status === 'working';
}

/** Whether a code can be queued for a player whose claim on it is `status`:
 * never asked, or asked and it failed or was cancelled. Those are the only
 * ones the database queues again (enqueue_gift_claims, 0255); anything else is
 * received, or already on its way. */
export function canQueue(status: string | undefined): boolean {
  return status === undefined || status === 'failed' || status === 'cancelled';
}

export interface PlayerClaim {
  enabled: boolean;
  /** Why, in words: the button's tooltip. It also carries what the Key column
   * used to show (which store, expired), since that column is gone. */
  reason: string;
}

const LINK_AT = 'My account › Manage account › Gift Center key';

/** One player's own Claim button: pressable only with a key the Gift Center
 * still takes. Without one a claim would only fail ("no key saved") or wait
 * for a new key, so the button is greyed out and says why. */
export function playerClaim(
  member: Pick<GiftMember, 'has_key' | 'key_expired' | 'key_refused' | 'key_store' | 'excluded'>,
  liveCodes: number,
): PlayerClaim {
  if (member.excluded) {
    return { enabled: false, reason: 'Left out: codes are never claimed for this player.' };
  }
  if (!member.has_key) {
    return { enabled: false, reason: `No key: the player links one at ${LINK_AT}.` };
  }
  if (member.key_expired && member.key_refused) {
    return {
      enabled: false,
      reason: `Key refused by the Gift Center: the player links again with the QR at ${LINK_AT}.`,
    };
  }
  if (member.key_expired) {
    return { enabled: false, reason: `Key expired: the player links again at ${LINK_AT}.` };
  }
  if (liveCodes === 0) {
    return { enabled: false, reason: 'No live code to claim.' };
  }
  const store = member.key_store === 'vn' ? ' (VN store)' : '';
  return { enabled: true, reason: `Key saved${store}. Pick the codes to claim for this player.` };
}

export interface CodeSummary {
  /** Players who have the reward, newly or already. */
  received: number;
  /** Players still to be sent a request for. */
  waiting: number;
  failed: number;
  /** Players without the reward and with nothing in flight: never queued, or
   * cancelled, or the code was refused. What a "claim" press would pick up. */
  untouched: number;
}

/** "55 of 68", from the counts one `gift_code_progress` row carries. */
export function summarise(code: GiftCode): CodeSummary {
  const received = code.done + code.already;
  const waiting = code.queued + code.running;
  return {
    received,
    waiting,
    failed: code.failed,
    untouched: Math.max(0, code.members - received - waiting - code.failed),
  };
}

/** The members a "claim for the selected" press would queue: selected, and not
 * excluded. The database applies the same rule; this is so the button can say
 * how many it will be, before it is pressed. */
export function claimableSelection(
  members: ReadonlyArray<GiftMember>,
  selected: ReadonlySet<number>,
): number[] {
  return members.filter((m) => selected.has(m.game_uid) && !m.excluded).map((m) => m.game_uid);
}

export type RunnerView =
  | { kind: 'on'; text: string }
  | { kind: 'paused'; text: string }
  | { kind: 'stopped'; text: string }
  | { kind: 'off'; text: string };

export interface ExpiredKeys {
  /** Names to print, the first few in table order, a key that never worked
   * marked so. */
  names: string[];
  /** How many more there are beyond `names`. */
  more: number;
  total: number;
}

/** Who on the list has a key the Gift Center refused (0357): their
 * codes wait in the queue until they link again. Players left out are not
 * counted - nothing is claimed for them, so their key does not matter. Null
 * when there is nobody, so the page shows nothing rather than "0 expired". */
export function expiredKeys(
  members: ReadonlyArray<
    Pick<GiftMember, 'name' | 'has_key' | 'key_expired' | 'key_refused' | 'excluded'>
  >,
  shown = 8,
): ExpiredKeys | null {
  const expired = members.filter((m) => m.has_key && m.key_expired && !m.excluded);
  if (expired.length === 0) return null;
  const names = expired
    .slice(0, shown)
    .map((m) => (m.key_refused ? `${m.name} (refused, never worked)` : m.name));
  return { names, more: expired.length - names.length, total: expired.length };
}

/** What the sender is doing, in words, from `gift_runner_status`.
 *
 * "Off with a reason" is the sender stopping ITSELF (a block, a challenge, an
 * answer nobody recognises) and is shown as stopped, because that is the case
 * that needs a person to look before turning it back on. */
export function runnerView(runner: GiftRunner, now: Date): RunnerView {
  if (runner.enabled) {
    const until = runner.paused_until ? new Date(runner.paused_until) : null;
    if (until && until.getTime() > now.getTime()) {
      const minutes = Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60_000));
      return {
        kind: 'paused',
        text: `Waiting ${minutes} min: the Gift Center is not answering normally.`,
      };
    }
    return {
      kind: 'on',
      text: 'On: waiting claims are sent one at a time, even with every PC off.',
    };
  }
  if (runner.halted_reason && runner.halted_reason !== 'turned off by an officer') {
    return { kind: 'stopped', text: `Stopped itself: ${runner.halted_reason}` };
  }
  return { kind: 'off', text: 'Off: claims you queue wait until you turn this on.' };
}

function ago(iso: string, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 120) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}

/** What the Discord code feed is doing, in words, from `gift_feed_status` (0358).
 * Like the sender: off with a reason of its own is "stopped" and needs a person. */
export function feedView(feed: GiftFeed, now: Date): RunnerView {
  if (!feed.feed_ready) {
    return {
      kind: 'off',
      text: 'Not set up: follow the official code channel into our server and save it (runbook: gift-codes).',
    };
  }
  if (feed.feed_enabled) {
    const found = `${feed.codes_found} ${feed.codes_found === 1 ? 'code' : 'codes'} found so far`;
    if (feed.last_error) {
      return { kind: 'paused', text: `On, but the last read failed: ${feed.last_error}` };
    }
    const read = feed.last_ok_at ? `last read ${ago(feed.last_ok_at, now)}` : 'not read yet';
    return { kind: 'on', text: `On: reading the official code channel, ${read}; ${found}.` };
  }
  if (feed.halted_reason && feed.halted_reason !== 'turned off by an officer') {
    return { kind: 'stopped', text: `Stopped itself: ${feed.halted_reason}` };
  }
  return { kind: 'off', text: 'Off: codes posted on Discord are not read.' };
}

/** What the official site's news reader is doing (0370), from the site_* columns
 * of `gift_feed_status`. Null before 0370 is pushed, when they are absent. */
export function siteFeedView(feed: GiftFeed, now: Date): RunnerView | null {
  if (feed.site_enabled === undefined) return null;
  if (feed.site_enabled) {
    const count = feed.site_codes_found ?? 0;
    const found = `${count} ${count === 1 ? 'code' : 'codes'} found so far`;
    if (feed.site_last_error) {
      return { kind: 'paused', text: `On, but the last read failed: ${feed.site_last_error}` };
    }
    const read = feed.site_last_ok_at
      ? `last read ${ago(feed.site_last_ok_at, now)}`
      : 'not read yet';
    return { kind: 'on', text: `On: reading the official site's news, ${read}; ${found}.` };
  }
  if (feed.site_halted_reason && feed.site_halted_reason !== 'turned off by an officer') {
    return { kind: 'stopped', text: `Stopped itself: ${feed.site_halted_reason}` };
  }
  return {
    kind: 'off',
    text: "Off: the weekly code in the official site's news is not read.",
  };
}

/** What the store's daily reward reader is doing (0372-0375), in words. It
 * reads the reward pages of every opted-in character and claims only for those
 * whose owners also chose that, so the line counts both rather than letting
 * "On" sound like everyone's rewards are being collected. */
export function siteDailyView(daily: SiteDaily, now: Date): RunnerView {
  const who = `${daily.players} ${daily.players === 1 ? 'character' : 'characters'} opted in here`;
  if (daily.enabled) {
    if (daily.last_error) {
      return { kind: 'paused', text: `On, but the last read failed: ${daily.last_error}` };
    }
    if (daily.claimers === undefined) {
      return {
        kind: 'on',
        text: `On: once a day after the reset, reads the store's reward pages of members who opted in on their account page (${who}); ${lastRun(daily, now)}. Nothing is claimed yet.`,
      };
    }
    return {
      kind: 'on',
      text: `On: once a day after the reset, reads the store's reward pages of members who opted in on their account page, and claims what is ready for those who also chose that (${who}, ${daily.claimers} claiming); ${lastRun(daily, now)}.`,
    };
  }
  if (daily.halted_reason && daily.halted_reason !== 'turned off by an officer') {
    return { kind: 'stopped', text: `Stopped itself: ${daily.halted_reason}` };
  }
  return { kind: 'off', text: `Off: the store's daily reward pages are not read (${who}).` };
}

function lastRun(daily: SiteDaily, now: Date): string {
  if (!daily.last_run_at) return 'no run yet';
  const parts = [`${daily.last_run_done} ${daily.last_run_done === 1 ? 'read' : 'reads'} done`];
  const claimed = daily.last_run_claimed ?? 0;
  if (claimed > 0) parts.push(`${claimed} ${claimed === 1 ? 'reward' : 'rewards'} claimed`);
  if (daily.last_run_failed > 0) parts.push(`${daily.last_run_failed} failed`);
  if (daily.last_run_waiting > 0) parts.push(`${daily.last_run_waiting} waiting`);
  return `last run ${ago(daily.last_run_at, now)}: ${parts.join(', ')}`;
}

/** The label a scanned account is saved under: its store name, cut to the 40
 * characters a saved ID's label allows (0255); none when the store gave none. */
export function scannedLabel(name: string): string | undefined {
  const trimmed = name.trim();
  return trimmed === '' ? undefined : Array.from(trimmed).slice(0, 40).join('');
}

/** `R4`, or a dash where the rank is not known. */
export function rankLabel(rank: number | null): string {
  return rank === null ? '\u2014' : `R${rank}`;
}

/** The roster in the order the picker reads: highest rank first, then by name,
 * with those whose rank is not known last. */
export function byRank<T extends Pick<GiftMember, 'rank' | 'name' | 'extra'>>(
  members: readonly T[],
): T[] {
  return [...members].sort((a, b) => {
    // Saved IDs come after the roster, whatever the ranks.
    if (a.extra !== b.extra) return a.extra ? 1 : -1;
    if (a.rank === null && b.rank !== null) return 1;
    if (a.rank !== null && b.rank === null) return -1;
    return (b.rank ?? 0) - (a.rank ?? 0) || a.name.localeCompare(b.name);
  });
}

export interface RankGroup {
  /** `R5`..`R1`, or `No rank`. */
  label: string;
  rank: number | null;
  /** Everybody in the group who can be picked: left-out players cannot. */
  uids: number[];
  /** How many are in the group, left-out ones included. */
  total: number;
}

/** The groups the picker offers, R5 down to R1 and then those with no rank
 * known. A group nobody in it can be picked from is left out, so there is no
 * button that does nothing. */
export function rankGroups(members: ReadonlyArray<GiftMember>): RankGroup[] {
  const groups: RankGroup[] = [];
  const roster = members.filter((m) => !m.extra);
  for (const rank of [5, 4, 3, 2, 1, null] as const) {
    const inGroup = roster.filter((m) => (rank === null ? m.rank === null : m.rank === rank));
    const uids = inGroup.filter((m) => !m.excluded).map((m) => m.game_uid);
    if (uids.length > 0) {
      groups.push({
        label: rank === null ? 'No rank' : `R${rank}`,
        rank,
        uids,
        total: inGroup.length,
      });
    }
  }
  const saved = members.filter((m) => m.extra);
  const savedUids = saved.filter((m) => !m.excluded).map((m) => m.game_uid);
  if (savedUids.length > 0) {
    groups.push({ label: 'Saved IDs', rank: null, uids: savedUids, total: saved.length });
  }
  return groups;
}

/** Everybody who can be picked: the whole roster but the players left out. */
export function pickableUids(members: ReadonlyArray<GiftMember>): number[] {
  return members.filter((m) => !m.excluded).map((m) => m.game_uid);
}

/** Whether every one of `uids` is already selected (and there is something to be). */
export function allSelected(selected: ReadonlySet<number>, uids: readonly number[]): boolean {
  return uids.length > 0 && uids.every((uid) => selected.has(uid));
}

/** A press on a group: select them all, or, when they all are already, take them
 * out again. The rest of the selection is left as it was, so groups add up. */
export function toggleGroup(selected: ReadonlySet<number>, uids: readonly number[]): Set<number> {
  const next = new Set(selected);
  if (allSelected(selected, uids)) {
    for (const uid of uids) next.delete(uid);
  } else {
    for (const uid of uids) next.add(uid);
  }
  return next;
}

export interface ParsedUids {
  uids: number[];
  /** What was typed that is not a usable player ID, as typed. */
  rejected: string[];
}

/** Player IDs out of pasted text: separated by spaces, commas, semicolons or new
 * lines. An ID is 10 to 18 digits; anything else is handed back as rejected
 * rather than guessed at. Repeats are collapsed, order is kept. */
export function parseUids(text: string): ParsedUids {
  const seen = new Set<number>();
  const rejected: string[] = [];
  for (const token of text.split(/[\s,;]+/)) {
    if (token === '') continue;
    const value = /^[0-9]{10,18}$/.test(token) ? Number(token) : Number.NaN;
    if (!Number.isSafeInteger(value)) {
      rejected.push(token);
    } else {
      seen.add(value);
    }
  }
  return { uids: [...seen], rejected };
}

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether `text` is a UUID, which is what a player's Gift Center key looks like. */
export function isUuid(text: string): boolean {
  return UUID_SHAPE.test(text.trim());
}

export interface PlayerEntry {
  uid: number;
  /** The player's Gift Center key, when one was given with the ID. */
  key: string | null;
}

export interface ParsedPlayers {
  entries: PlayerEntry[];
  /** What was typed that is neither a usable player ID nor a key that follows one. */
  rejected: string[];
}

/** Players out of pasted text: a player ID, optionally followed by that
 * player's key (a UUID). Spaces, commas, semicolons and new lines all separate.
 * `1135062125000580 3f2b8c1e-...` is one player with a key; a lone ID is a player
 * without one. A key with no ID before it is handed back as rejected. */
export function parsePlayerLines(text: string): ParsedPlayers {
  const byUid = new Map<number, PlayerEntry>();
  const rejected: string[] = [];
  let last: PlayerEntry | null = null;
  for (const token of text.split(/[\s,;]+/)) {
    if (token === '') continue;
    if (isUuid(token)) {
      if (last !== null && last.key === null) {
        last.key = token.toLowerCase();
      } else {
        rejected.push(token);
      }
      continue;
    }
    const value = /^[0-9]{10,18}$/.test(token) ? Number(token) : Number.NaN;
    if (!Number.isSafeInteger(value)) {
      rejected.push(token);
      last = null;
      continue;
    }
    let entry = byUid.get(value);
    if (entry === undefined) {
      entry = { uid: value, key: null };
      byUid.set(value, entry);
    }
    last = entry;
  }
  return { entries: [...byUid.values()], rejected };
}
