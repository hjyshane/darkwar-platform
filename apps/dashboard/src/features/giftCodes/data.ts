import { supabase } from '../../lib/supabase';
import { refusedWhenNew } from '../account/giftKey';

// WHICH ALLIANCE THE GIFT CALLS ARE ABOUT. Null: the alliance on screen, as
// every other page. An admin's Gift codes page has a tab per own alliance (ACE,
// CBFW) and sets this to the tab's alliance, so each call names it in its own
// `x-alliance-id` header without switching the whole site (fetchWithAlliance
// leaves a header a request already carries). The database decides whether the
// caller may act for that alliance (0193 active_alliance: admins may, anyone
// else only for one they belong to), so a wrong value shows less, never more.
// A module variable for the same reason as activeAlliance.ts: the calls run
// outside React.
let giftAlliance: string | null = null;

/** The alliance gift calls are made for; null for the alliance on screen. */
export function setGiftAlliance(allianceId: string | null): void {
  giftAlliance = allianceId;
}

export function getGiftAlliance(): string | null {
  return giftAlliance;
}

function scoped<B extends { setHeader(name: string, value: string): B }>(
  builder: B,
  alliance: string | null = giftAlliance,
): B {
  return alliance === null ? builder : builder.setHeader('x-alliance-id', alliance);
}

/** One code with its counts for the alliance on screen, from `gift_code_progress` (0251). */
export interface GiftCode {
  code_id: string;
  code: string;
  status: 'unverified' | 'working' | 'expired' | 'invalid';
  /** `discord`: read from the followed official Discord channel (0358). */
  source: 'officer' | 'scan' | 'discord';
  first_seen_at: string;
  checked_at: string | null;
  /** Roster members who are not excluded: what "everyone" means right now. */
  members: number;
  queued: number;
  running: number;
  done: number;
  already: number;
  failed: number;
  other: number;
}

/** One roster member, from `gift_member_status`: a row per PERSON, with a map
 * from code id to the status of that pair. */
export interface GiftMember {
  game_uid: number;
  name: string;
  excluded: boolean;
  claims: Record<string, string>;
  /** A player ID saved by an officer (0255), not on the alliance roster. */
  extra: boolean;
  /** Whether the player's Gift Center key is saved (0272). The key is never read back. */
  has_key: boolean;
  /** The key was refused as expired (0357): their claims wait until a new one is saved. */
  key_expired: boolean;
  /** That refusal came within a day of saving the key: it never worked, rather
   * than ran out. Not set when the dates could not be read. */
  key_refused?: boolean;
  /** Ticked "Auto" (0360): new codes are queued for them while they have a key. */
  auto_claim: boolean;
  /** The web store the key came from (0361): global, vn, or null without a key. */
  key_store: 'global' | 'vn' | null;
  /** The rank the game shows for them, 1 to 5 (R1 to R5), from the newest roster
   * capture. Null when it is not known: a rank is not guessed. */
  rank: number | null;
}

/** The database-side sender (0252), from `gift_runner_status`. */
export interface GiftRunner {
  enabled: boolean;
  /** Set while it is waiting out a run of non-answers. */
  paused_until: string | null;
  /** Why it last turned itself (or an officer) off. */
  halted_reason: string | null;
  last_sent_at: string | null;
}

/** Auto-claim for the alliance on screen, and the Discord code feed (0358), from
 * `gift_feed_status`. The bot token is never part of it. */
export interface GiftFeed {
  auto_claim: boolean;
  feed_enabled: boolean;
  /** A channel and a bot token have been saved (by SQL, see the runbook). */
  feed_ready: boolean;
  last_polled_at: string | null;
  last_ok_at: string | null;
  last_error: string | null;
  halted_reason: string | null;
  codes_found: number;
  /** The official site's news reader (0370). Absent until 0370 is pushed, so
   * the page shows no line for it rather than a wrong one. */
  site_enabled?: boolean;
  site_last_polled_at?: string | null;
  site_last_ok_at?: string | null;
  site_last_error?: string | null;
  site_halted_reason?: string | null;
  site_codes_found?: number;
}

// The generated types call every returned column non-null, which is what the
// CLI emits for `returns table` and not what the functions return - hence the
// casts to the hand-written shapes above.

export async function fetchGiftCodes(): Promise<GiftCode[]> {
  const { data, error } = await scoped(supabase.rpc('gift_code_progress'));
  if (error) {
    throw new Error(`gift codes query failed: ${error.message}`);
  }
  return (data ?? []) as GiftCode[];
}

/** One row per roster member, so PostgREST's 1,000-row cap cannot drop anyone.
 *
 * The rank is not in `gift_member_status`; it is read from the roster view by
 * game id and put on each row here. If that read fails the list still comes back,
 * with no ranks: choosing by rank is a convenience, claiming is the job. */
export async function fetchGiftMembers(): Promise<GiftMember[]> {
  const { data, error } = await scoped(supabase.rpc('gift_member_status'));
  if (error) {
    throw new Error(`gift members query failed: ${error.message}`);
  }
  const rows = (data ?? []) as Omit<GiftMember, 'rank'>[];
  const [ranks, refused] = await Promise.all([
    fetchRanks(rows.map((row) => row.game_uid)),
    rows.some((row) => row.key_expired) ? fetchRefusedWhenNew() : new Set<number>(),
  ]);
  return rows.map((row) => ({
    ...row,
    rank: ranks.get(row.game_uid) ?? null,
    key_refused: row.key_expired && refused.has(row.game_uid),
  }));
}

/** Whose key the Gift Center turned down within a day of its being saved. Only
 * the dates are read; the key itself is not readable (0272). Like the ranks, a
 * failed read leaves the list as it is: those keys are then called expired. */
async function fetchRefusedWhenNew(): Promise<Set<number>> {
  const { data, error } = await scoped(
    supabase
      .from('gift_player_keys')
      .select('game_uid, updated_at, expired_at')
      .not('expired_at', 'is', null),
  );
  if (error) return new Set();
  return new Set(
    (data ?? [])
      .filter((row) => refusedWhenNew(row.updated_at, row.expired_at))
      .map((row) => row.game_uid),
  );
}

async function fetchRanks(uids: number[]): Promise<Map<number, number>> {
  const ranks = new Map<number, number>();
  if (uids.length === 0) return ranks;
  const { data, error } = await scoped(
    supabase
      .from('alliance_roster_latest')
      .select('game_uid, member_rank, captured_at')
      .in('game_uid', uids)
      .order('captured_at', { ascending: true }),
  );
  if (error) return ranks;
  // Ascending, so the newest capture of a player who appears twice wins.
  for (const row of data ?? []) {
    if (row.game_uid !== null && row.member_rank !== null) ranks.set(row.game_uid, row.member_rank);
  }
  return ranks;
}

export async function addGiftCode(code: string): Promise<void> {
  const { error } = await scoped(supabase.rpc('add_gift_code', { p_code: code }));
  if (error) {
    throw new Error(error.message);
  }
}

export async function setGiftCodeStatus(codeId: string, status: GiftCode['status']): Promise<void> {
  const { error } = await scoped(
    supabase.rpc('set_gift_code_status', {
      p_code_id: codeId,
      p_status: status,
    }),
  );
  if (error) {
    throw new Error(error.message);
  }
}

/** Delete a code from the list: this alliance's claims for it, and the code
 * itself once no alliance has a claim on it. Returns the claims removed. */
export async function deleteGiftCode(codeId: string): Promise<number> {
  const { data, error } = await scoped(supabase.rpc('delete_gift_code', { p_code_id: codeId }));
  if (error) {
    throw new Error(error.message);
  }
  return data ?? 0;
}

/** Save player IDs to claim for besides the roster (0255). IDs already saved or
 * already on the roster are skipped; returns how many were newly saved. A label
 * is kept only when exactly one ID is given. */
export async function addGiftExtraPlayers(
  uids: number[],
  label?: string,
  alliance: string | null = giftAlliance,
): Promise<number> {
  const { data, error } = await scoped(
    supabase.rpc('add_gift_extra_players', {
      p_uids: uids,
      ...(label ? { p_label: label } : {}),
    }),
    alliance,
  );
  if (error) {
    throw new Error(error.message);
  }
  return data ?? 0;
}

export async function removeGiftExtraPlayer(gameUid: number): Promise<void> {
  const { error } = await scoped(supabase.rpc('remove_gift_extra_player', { p_game_uid: gameUid }));
  if (error) {
    throw new Error(error.message);
  }
}

/** Save (or, with a null key, clear) players' Gift Center keys (0272). A key is a
 * credential for that player's Gift Center login: write-only from here.
 * `stores` names each key's web store (0361); left out, every key is global. */
export async function setGiftPlayerKeys(
  uids: number[],
  keys: (string | null)[],
  stores?: ('global' | 'vn')[],
  alliance: string | null = giftAlliance,
): Promise<number> {
  const { data, error } = await scoped(
    supabase.rpc('set_gift_player_keys', {
      p_uids: uids,
      p_uuids: keys as string[],
      ...(stores ? { p_stores: stores } : {}),
    }),
    alliance,
  );
  if (error) {
    throw new Error(error.message);
  }
  return data ?? 0;
}

export async function setGiftExclusion(gameUid: number, excluded: boolean): Promise<void> {
  const { error } = await scoped(
    supabase.rpc('set_gift_exclusion', {
      p_game_uid: gameUid,
      p_excluded: excluded,
    }),
  );
  if (error) {
    throw new Error(error.message);
  }
}

/** Leave many players out at once, or take them back in (0362). Returns how
 * many changed. */
export async function setGiftExclusions(uids: number[], excluded: boolean): Promise<number> {
  const { data, error } = await scoped(
    supabase.rpc('set_gift_exclusions', {
      p_uids: uids,
      p_excluded: excluded,
    }),
  );
  if (error) {
    throw new Error(error.message);
  }
  return data ?? 0;
}

/** Tick or untick many players for auto-claim at once (0362). Ticking queues
 * the codes live now for those with a key; the number queued comes back. */
export async function setGiftAutoClaimPlayers(uids: number[], enabled: boolean): Promise<number> {
  const { data, error } = await scoped(
    supabase.rpc('set_gift_auto_claim_players', {
      p_uids: uids,
      p_enabled: enabled,
    }),
  );
  if (error) {
    throw new Error(error.message);
  }
  return data ?? 0;
}

/** Queue the codes for the whole roster (`gameUids` omitted) or the players
 * named. Returns how many pairs were queued; excluded players never are. */
export async function enqueueGiftClaims(codeIds: string[], gameUids?: number[]): Promise<number> {
  const { data, error } = await scoped(
    supabase.rpc('enqueue_gift_claims', {
      p_code_ids: codeIds,
      ...(gameUids === undefined ? {} : { p_game_uids: gameUids }),
    }),
  );
  if (error) {
    throw new Error(error.message);
  }
  return data ?? 0;
}

export async function cancelGiftClaims(codeId: string): Promise<number> {
  const { data, error } = await scoped(supabase.rpc('cancel_gift_claims', { p_code_id: codeId }));
  if (error) {
    throw new Error(error.message);
  }
  return data ?? 0;
}

export async function fetchGiftRunner(): Promise<GiftRunner | null> {
  const { data, error } = await scoped(supabase.rpc('gift_runner_status'));
  if (error) {
    throw new Error(`gift sender query failed: ${error.message}`);
  }
  return ((data ?? [])[0] as GiftRunner | undefined) ?? null;
}

export async function setGiftRunner(enabled: boolean): Promise<void> {
  const { error } = await scoped(supabase.rpc('set_gift_runner_enabled', { p_enabled: enabled }));
  if (error) {
    throw new Error(error.message);
  }
}

export async function fetchGiftFeed(): Promise<GiftFeed | null> {
  const { data, error } = await scoped(supabase.rpc('gift_feed_status'));
  if (error) {
    throw new Error(`gift feed query failed: ${error.message}`);
  }
  return ((data ?? [])[0] as GiftFeed | undefined) ?? null;
}

/** Turn auto-claim on or off for the alliance on screen. Turning it on queues
 * every live code for everyone with a key; the number queued comes back. */
export async function setGiftAutoClaim(enabled: boolean): Promise<number> {
  const { data, error } = await scoped(supabase.rpc('set_gift_auto_claim', { p_enabled: enabled }));
  if (error) {
    throw new Error(error.message);
  }
  return data ?? 0;
}

/** Tick or untick one player for auto-claim (0360). Ticking queues the codes
 * live now for them; the number queued comes back. */
export async function setGiftAutoClaimPlayer(gameUid: number, enabled: boolean): Promise<number> {
  const { data, error } = await scoped(
    supabase.rpc('set_gift_auto_claim_player', {
      p_game_uid: gameUid,
      p_enabled: enabled,
    }),
  );
  if (error) {
    throw new Error(error.message);
  }
  return data ?? 0;
}

export async function setGiftDiscordFeed(enabled: boolean): Promise<void> {
  const { error } = await scoped(
    supabase.rpc('set_gift_discord_feed_enabled', { p_enabled: enabled }),
  );
  if (error) {
    throw new Error(error.message);
  }
}

/** Turn the official site's news reader (0370) on or off. */
export async function setGiftSiteFeed(enabled: boolean): Promise<void> {
  const { error } = await scoped(
    supabase.rpc('set_gift_site_feed_enabled', { p_enabled: enabled }),
  );
  if (error) {
    throw new Error(error.message);
  }
}

/** The alliance whose officers hold the switches every alliance shares (0453). */
export async function fetchPrimaryAlliance(): Promise<string | null> {
  const { data, error } = await supabase.rpc('primary_own_alliance');
  if (error) {
    throw new Error(error.message);
  }
  return data ?? null;
}

/** The store's daily reward reader (0372-0375), from `site_daily_status`. One
 * switch for the whole site; `players` counts the opted-in characters of the
 * alliance on screen, the last run's counts are every alliance's together.
 * Never anyone's answers: those stay in the database for the owner. */
export interface SiteDaily {
  enabled: boolean;
  last_run_day: string | null;
  last_ok_at: string | null;
  last_error: string | null;
  halted_reason: string | null;
  players: number;
  /** Of `players`, how many also claim. Absent before 0375 is pushed. */
  claimers?: number;
  last_run_at: string | null;
  /** Reads that came back. */
  last_run_done: number;
  /** Claims the store accepted. Absent before 0375 is pushed. */
  last_run_claimed?: number;
  /** Reads that failed and claims the store refused. */
  last_run_failed: number;
  last_run_waiting: number;
}

/** Null before 0373 is pushed (PGRST202: no such function), so the page shows
 * no line for the reader rather than an error on every refresh. */
export async function fetchSiteDaily(): Promise<SiteDaily | null> {
  const { data, error } = await scoped(supabase.rpc('site_daily_status'));
  if (error?.code === 'PGRST202') {
    return null;
  }
  if (error) {
    throw new Error(`store reward reader query failed: ${error.message}`);
  }
  return ((data ?? [])[0] as SiteDaily | undefined) ?? null;
}

export async function setSiteDaily(enabled: boolean): Promise<void> {
  const { error } = await scoped(supabase.rpc('set_site_daily_enabled', { p_enabled: enabled }));
  if (error) {
    throw new Error(error.message);
  }
}

/** An invite link (0363), as officers see it: never its secret. */
export interface GiftInvite {
  invite_id: string;
  label: string | null;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  max_uses: number | null;
  uses: number;
}

export async function fetchGiftInvites(): Promise<GiftInvite[]> {
  const { data, error } = await scoped(
    supabase
      .from('gift_invites')
      .select('invite_id, label, created_at, expires_at, revoked_at, max_uses, uses')
      .order('created_at', { ascending: false })
      .limit(50),
  );
  if (error) {
    throw new Error(`invite links query failed: ${error.message}`);
  }
  return (data ?? []) as GiftInvite[];
}

/** Make an invite link for the alliance; its secret comes back this once. */
export async function createGiftInvite(label: string, days: number): Promise<string> {
  const { data, error } = await scoped(
    supabase.rpc('create_gift_invite', {
      p_days: days,
      ...(label.trim() === '' ? {} : { p_label: label.trim() }),
    }),
  );
  if (error) {
    throw new Error(error.message);
  }
  return data;
}

export async function revokeGiftInvite(inviteId: string): Promise<void> {
  const { error } = await scoped(supabase.rpc('revoke_gift_invite', { p_invite_id: inviteId }));
  if (error) {
    throw new Error(error.message);
  }
}
