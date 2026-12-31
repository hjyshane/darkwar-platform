import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LANGUAGES } from '../../lib/i18n';
import { supabase } from '../../lib/supabase';
import { type SortState, searchRows, sortRows } from '../../lib/tableControls';
import { useAllianceKey } from './discordMessages';

/** Where each Discord message goes, the webhooks it goes down, and what was
 *  sent: the data under Settings › Operations › Discord's three tabs.
 *
 * TWO STORES, and the split is the point. A webhook URL is a credential —
 * anybody holding it can post to that channel, as anyone — and `app_settings`
 * is readable by every member (0032 grants it, on purpose, because the
 * dashboard renders from it). So:
 *
 *   notification_channels   the URL. Admin-only, select included.
 *   alliance setting        which event goes to which channel NAME. No secret.
 *
 * An officer can therefore see where a message goes without being able to
 * post one. 44_discord_notifications_test proves both halves.
 *
 * NOTHING HERE POSTS ANYTHING. dw-notify (the collector's messages) and the
 * database (its own alerts) do the sending; this screen writes rows. "Send
 * test" enqueues one message, picked up on the next pass. A button that posted
 * from the browser would need the URL in the browser.
 */

export interface Channel {
  channel: string;
  webhook_url: string;
  enabled: boolean;
  /** Set on a language's own channel (0468); null on an ordinary one. */
  language: string | null;
  last_delivered_at: string | null;
  last_error: string | null;
}

export interface Route {
  channel: string;
  enabled: boolean;
  /** Only on an event that takes a server pick. Absent or empty: every server. */
  servers?: number[];
}

export interface Routing {
  [event: string]: Route | undefined;
}

export interface OutboxRow {
  notification_id: number;
  channel: string;
  event: string;
  /** The language of a copy (0468); null is the English message itself. */
  language: string | null;
  title: string;
  created_at: string;
  delivered_at: string | null;
  attempts: number;
  last_error: string | null;
}

/** The events the routing switch can send. Listed here rather than derived
 * from whatever happens to be in the settings row, so an event no sender
 * implements cannot be switched on.
 *
 * ADDING ONE a collector sends is three lines, in three files:
 *
 *   1. an entry here (and its label and note in `discordText.ts`), so it can be
 *      switched on and given a channel;
 *   2. a `*_message` in `notify/compose.py`, which decides the words and the
 *      idempotency key that stops it being said twice;
 *   3. a `*_candidates` method in `notify/worker.py` plus its line in the
 *      `sources` tuple in `run_once`.
 *
 * Nothing else changes: the outbox, the retries, the delivery and the
 * per-channel error reporting are event-agnostic. No migration either: the
 * routing is one jsonb setting and an absent key reads as off.
 */
export const DELIVERY_EVENTS: readonly string[] = [
  'rank_period',
  'departures',
  'guides',
  'notices',
  'player_claim',
  'schedule_reminder',
  'shield_alert',
  'member_attacked',
  'gift_key_expired',
  'gift_key_expired_officers',
  'new_signup',
  'sync_stalled',
  'disk_high',
  'job_failed',
  'sync_rejected',
  'automation_stopped',
  'collector_disk_low',
  'data_stalled',
  'phone_relay',
  'treasure_spots',
];

/** Events that take a pick of servers, saved as the route's `servers`. */
export const SERVER_PICK_EVENTS: ReadonlySet<string> = new Set(['treasure_spots']);

/** Events worded somewhere else: calendar reminders on their alarm boards. */
export const WORDED_ON_BOARDS: ReadonlySet<string> = new Set(['schedule_reminder']);

/** Events whose words are fixed in the sender, with no catalogue entry. */
export const FIXED_WORDING: ReadonlySet<string> = new Set(['phone_relay']);

/** Events a language channel also gets, translated (0468): the database's
 *  `internal.discord_language_events`. Calendar reminders too, but those are
 *  worded, and previewed, on their boards. */
export const LANGUAGE_EVENTS: ReadonlySet<string> = new Set([
  'rank_period',
  'departures',
  'treasure_spots',
  'member_attacked',
  'shield_alert',
  'gift_key_expired',
  'schedule_reminder',
  'notices',
  'guides',
]);

/** A language's own name, as the site's picker writes it. */
export function languageName(code: string | null): string {
  return LANGUAGES.find((language) => language.code === (code ?? 'en'))?.name ?? String(code);
}

const NO_ROUTE: Route = { channel: '', enabled: false };

export function routeOf(routing: Routing | undefined, event: string): Route {
  return routing?.[event] ?? NO_ROUTE;
}

/** Whether a message goes anywhere: switched on, with a channel. */
export function isSent(route: Route): boolean {
  return route.enabled && route.channel !== '';
}

/** Why a row sends nothing when that is not plain at a glance: on with no
 *  channel, or a channel kept while switched off. Null otherwise. */
export function routeProblem(route: Route): 'no-channel' | 'off' | null {
  if (route.enabled && route.channel === '') return 'no-channel';
  if (!route.enabled && route.channel !== '') return 'off';
  return null;
}

/** `servers` with one server ticked or unticked, ascending. */
export function toggleServer(servers: readonly number[] | undefined, id: number): number[] {
  const current = servers ?? [];
  return current.includes(id)
    ? current.filter((s) => s !== id)
    : [...current, id].sort((a, b) => a - b);
}

/** The routing with one event's route changed. Picking a channel is asking
 *  for the message to go there, so it switches the event on; clearing the
 *  channel leaves the switch alone. A server pick survives a new channel. */
export function withChannel(routing: Routing, event: string, channel: string): Routing {
  const current = routeOf(routing, event);
  return {
    ...routing,
    [event]: { ...current, channel, enabled: channel === '' ? current.enabled : true },
  };
}

export function withEnabled(routing: Routing, event: string, enabled: boolean): Routing {
  return { ...routing, [event]: { ...routeOf(routing, event), enabled } };
}

export function withServers(routing: Routing, event: string, servers: number[]): Routing {
  return { ...routing, [event]: { ...routeOf(routing, event), servers } };
}

/** The events that post into a channel, switched on or not, in list order. */
export function usedBy(routing: Routing | undefined, channel: string): string[] {
  return DELIVERY_EVENTS.filter((event) => routeOf(routing, event).channel === channel);
}

/** When each event was last queued, from the log rows on hand. */
export function lastQueued(rows: readonly OutboxRow[]): Map<string, string> {
  const last = new Map<string, string>();
  for (const row of rows) {
    const seen = last.get(row.event);
    if (seen === undefined || row.created_at > seen) last.set(row.event, row.created_at);
  }
  return last;
}

// ------------------------------------------------------------------ the log

export type LogStatus = 'sent' | 'waiting' | 'failed';

/** Sent once delivered; failed once a try came back with an error and it is
 *  still not delivered; waiting otherwise. */
export function logStatus(row: OutboxRow): LogStatus {
  if (row.delivered_at !== null) return 'sent';
  return row.last_error === null ? 'waiting' : 'failed';
}

export interface LogFilter {
  query: string;
  event: string;
  channel: string;
  /** A language code; 'en' is the message itself. */
  language: string;
  status: LogStatus | '';
}

export const NO_LOG_FILTER: LogFilter = {
  query: '',
  event: '',
  channel: '',
  language: '',
  status: '',
};

/** The log as the table shows it: narrowed by the chips and the search box,
 *  then sorted. Newest first until a header is clicked. */
export function logRows(
  rows: readonly OutboxRow[],
  filter: LogFilter,
  sort: readonly SortState[],
): OutboxRow[] {
  const narrowed = rows.filter(
    (row) =>
      (filter.event === '' || row.event === filter.event) &&
      (filter.channel === '' || row.channel === filter.channel) &&
      (filter.language === '' || (row.language ?? 'en') === filter.language) &&
      (filter.status === '' || logStatus(row) === filter.status),
  );
  const found = searchRows(narrowed, filter.query, ['title', 'event', 'channel', 'last_error']);
  return sortRows(found, sort.length === 0 ? [{ key: 'created_at', direction: 'desc' }] : sort);
}

/** How many log rows the tab reads: enough to filter usefully, well under
 *  PostgREST's 1,000-row cap, which would cut the list without saying so. One
 *  message is up to nine rows with a channel per language (0468). */
export const LOG_ROWS = 900;

// ------------------------------------------------------------- the address

export type DiscordTab = 'messages' | 'channels' | 'log';

const DISCORD_HASH = '#/admin/operations/discord';

/** `#/admin/operations/discord?tab=log&m=shield_alert` → which tab, and which
 *  message the Messages tab has open. Everything after `?` is this screen's
 *  own; the route reads only the part before it. */
export function discordStateFromHash(hash: string): { tab: DiscordTab; message: string | null } {
  const at = hash.indexOf('?');
  const params = new URLSearchParams(at === -1 ? '' : hash.slice(at + 1));
  const tab = params.get('tab');
  return {
    tab: tab === 'channels' || tab === 'log' ? tab : 'messages',
    message: params.get('m') || null,
  };
}

export function discordHash(tab: DiscordTab, message: string | null = null): string {
  const params = new URLSearchParams();
  if (tab !== 'messages') params.set('tab', tab);
  if (tab === 'messages' && message !== null) params.set('m', message);
  const query = params.toString();
  return query === '' ? DISCORD_HASH : `${DISCORD_HASH}?${query}`;
}

// ------------------------------------------------------------------- reads

export function useDiscordRouting() {
  const alliance = useAllianceKey();
  return useQuery({
    queryKey: ['discord-routing', alliance],
    queryFn: async (): Promise<Routing> => {
      // The alliance being viewed (0199): its own routing, which for any
      // alliance but the primary starts empty rather than inheriting the
      // primary's rooms.
      const { data, error } = await supabase.rpc('alliance_setting', {
        p_key: 'discord_notifications',
      });
      if (error) throw new Error(`routing query failed: ${error.message}`);
      return (data ?? {}) as Routing;
    },
  });
}

/** The webhooks. Admins only: `enabled` false for anyone else, whom the
 *  policy would answer with no rows. */
export function useNotificationChannels(enabled: boolean) {
  const alliance = useAllianceKey();
  return useQuery({
    queryKey: ['discord-channels', alliance],
    enabled,
    queryFn: async (): Promise<Channel[]> => {
      const { data, error } = await supabase
        .from('notification_channels')
        .select('channel, webhook_url, enabled, language, last_delivered_at, last_error')
        .order('channel');
      if (error) throw new Error(`channel query failed: ${error.message}`);
      return (data ?? []) as Channel[];
    },
  });
}

/** The newest queued messages. Admins only, as the outbox's policy is. */
export function useOutbox(enabled: boolean) {
  const alliance = useAllianceKey();
  return useQuery({
    queryKey: ['discord-outbox', alliance],
    enabled,
    queryFn: async (): Promise<OutboxRow[]> => {
      const { data, error } = await supabase
        .from('notification_outbox')
        .select(
          'notification_id, channel, event, language, title, created_at, delivered_at, attempts, last_error',
        )
        .order('created_at', { ascending: false })
        .limit(LOG_ROWS);
      if (error) throw new Error(`outbox query failed: ${error.message}`);
      return (data ?? []) as OutboxRow[];
    },
  });
}

// ------------------------------------------------------------------ writes

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => {
    for (const key of [
      'discord-routing',
      'discord-channels',
      'discord-outbox',
      'notification-channel-names',
    ]) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
}

export function useSaveRouting() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (next: Routing) => {
      // Per alliance since 0199: the primary's lands in app_settings, anybody
      // else's in their own row — the database decides which.
      const { error } = await supabase.rpc('save_alliance_setting', {
        p_key: 'discord_notifications',
        p_value: next as unknown as never,
      });
      if (error) throw new Error(error.message);
    },
    onSettled: invalidate,
  });
}

export function useSaveWebhook() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async ({ name, url }: { name: string; url: string }) => {
      const trimmed = url.trim();
      // Checked here as well as by the sender, because the failure otherwise
      // happens minutes later in a log nobody is reading.
      if (!trimmed.startsWith('https://discord.com/api/webhooks/')) {
        throw new Error('not-a-webhook');
      }
      const { error } = await supabase
        .from('notification_channels')
        .upsert({ channel: name.trim(), webhook_url: trimmed, enabled: true });
      if (error) throw new Error(error.message);
    },
    onSettled: invalidate,
  });
}

/** A pasted webhook as a language's channel (0468). Inserted, never upserted:
 *  a name in use would turn that channel into a language's. */
export function useAddLanguageWebhook() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async ({
      name,
      url,
      language,
    }: { name: string; url: string; language: string }) => {
      const trimmed = url.trim();
      if (!trimmed.startsWith('https://discord.com/api/webhooks/')) {
        throw new Error('not-a-webhook');
      }
      const { error } = await supabase
        .from('notification_channels')
        .insert({ channel: name.trim(), webhook_url: trimmed, enabled: true, language });
      if (error) throw new Error(error.code === '23505' ? 'taken' : error.message);
    },
    onSettled: invalidate,
  });
}

/** A made-up alert in the language, posted at once and marked as a test (0468). */
export function useSendLanguageTest() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (language: string) => {
      const { data, error } = await supabase.rpc('send_language_channel_test', {
        p_language: language,
      });
      if (error) throw new Error(error.message);
      return data as 'sent' | 'wait' | 'off';
    },
    onSettled: invalidate,
  });
}

export function useToggleChannel() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (row: Channel) => {
      const { error } = await supabase
        .from('notification_channels')
        .update({ enabled: !row.enabled })
        .eq('channel', row.channel);
      if (error) throw new Error(error.message);
    },
    onSettled: invalidate,
  });
}

export function useRemoveChannel() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (channel: string) => {
      const { error } = await supabase
        .from('notification_channels')
        .delete()
        .eq('channel', channel);
      if (error) throw new Error(error.message);
    },
    onSettled: invalidate,
  });
}

/** Enqueue, not post: `dw-notify` holds the URL and does the sending. */
export function useSendChannelTest() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (channel: string) => {
      const { error } = await supabase.from('notification_outbox').insert({
        channel,
        event: 'test',
        // A ten-minute window: pressing this twice must post once, or somebody
        // unsure whether it worked fills the channel finding out. It used to
        // carry no window at all, which let a channel be tested exactly once,
        // ever — the key outlives delivery, and nobody can delete an outbox row
        // from the site (only insert, 0076) (2026-12-04).
        idempotency_key: `test:${channel}:${Math.floor(Date.now() / 600_000)}`,
        title: 'Dark War dashboard',
        body: `Notifications for **${channel}** are wired up.`,
      });
      if (error) throw new Error(error.code === '23505' ? 'test-queued' : error.message);
    },
    onSettled: invalidate,
  });
}
