import { supabase } from '../../lib/supabase';

/** Messages between accounts, kept 30 days and pushed to phones (0419). */

export type Audience = 'alliance' | 'ranks' | 'players' | 'site';

export const TITLE_MAX = 80;
export const TEXT_MAX = 300;

/** How many accounts a message is for, and how many phones will say so. */
export interface Reach {
  posts: number;
  alliance: number;
  alliance_alerts: number;
  /** Null for anybody but an admin. */
  site: number | null;
  site_alerts: number | null;
}

export interface Recipient {
  player_id: string;
  name: string;
  member_rank: number | null;
  has_account: boolean;
  alerts: boolean;
}

export interface Message {
  message_id: string;
  title: string;
  body: string;
  link: string | null;
  sender_name: string;
  /** 'sign_in': written by the database when the game opens the account (0449). */
  audience: Audience | 'reply' | 'sign_in';
  ranks: number[] | null;
  to_names: string[] | null;
  sent_at: string;
  read_at: string | null;
  may_reply: boolean;
  /** Sent messages only. */
  people: number | null;
  people_read: number | null;
}

export interface Sent {
  people: number;
  alerts: number;
}

export const REACH_QUERY = ['push-reach'] as const;
export const ROSTER_QUERY = ['push-roster'] as const;
export const boxQuery = (box: 'in' | 'out') => ['messages', box] as const;
export const UNREAD_QUERY = ['messages', 'unread'] as const;

/** 0419 is not applied yet: no such function. Its controls stay away. */
const missing = (error: { code?: string } | null) => error?.code === 'PGRST202';

export async function fetchReach(): Promise<Reach | null> {
  const { data, error } = await supabase.rpc('push_reach');
  if (missing(error)) return null;
  if (error) throw new Error(error.message);
  return data as unknown as Reach;
}

export async function fetchRecipients(): Promise<Recipient[]> {
  const { data, error } = await supabase.rpc('push_roster');
  if (error) throw new Error(error.message);
  return data as Recipient[];
}

export async function fetchBox(box: 'in' | 'out'): Promise<Message[]> {
  const { data, error } = await supabase.rpc('my_messages', { p_box: box });
  if (error) throw new Error(error.message);
  return data as unknown as Message[];
}

/** Null before 0419: no Messages link in the header. */
export async function fetchUnread(): Promise<number | null> {
  const { data, error } = await supabase.rpc('my_unread_messages');
  if (missing(error)) return null;
  if (error) throw new Error(error.message);
  return data;
}

export async function markRead(ids: readonly string[]): Promise<void> {
  const { error } = await supabase.rpc('read_messages', { p_message_ids: [...ids] });
  if (error) throw new Error(error.message);
}

export interface Draft {
  to: Audience;
  title: string;
  text: string;
  link: string;
  ranks: readonly number[];
  players: readonly string[];
}

export async function sendMessage(draft: Draft): Promise<Sent> {
  const link = pageLink(draft.link);
  const { data, error } = await supabase.rpc('send_message', {
    p_to: draft.to,
    p_title: draft.title,
    p_body: draft.text,
    ...(link === '' ? {} : { p_link: link }),
    ...(draft.to === 'ranks' ? { p_ranks: [...draft.ranks] } : {}),
    ...(draft.to === 'players' ? { p_players: [...draft.players] } : {}),
  });
  if (error) throw new Error(error.message);
  return data as unknown as Sent;
}

export async function replyTo(messageId: string, text: string): Promise<void> {
  const { error } = await supabase.rpc('reply_message', {
    p_message_id: messageId,
    p_body: text,
  });
  if (error) throw new Error(error.message);
}

/** Push a post that is up. Each account gets a post once, however often. */
export async function pushPost(board: 'notices' | 'guides', id: string): Promise<void> {
  const { error } = await supabase.rpc('push_post', { p_board: board, p_id: id });
  if (error) throw new Error(error.message);
}

/** The page part of an address pasted from the browser. Anything that is not a
 * page of this site is left as typed, and the form refuses it. */
export function pageLink(typed: string, origin = window.location.origin): string {
  const text = typed.trim();
  for (const site of [origin, 'https://cbfw.us']) {
    if (text.startsWith(`${site}/#/`)) return text.slice(site.length + 1);
  }
  return text;
}

/** What the database takes. */
export function isPageLink(link: string): boolean {
  return link === '' || /^#\/[A-Za-z0-9/_?=&.-]{0,200}$/.test(link);
}

/** Whom a draft is for, as far as the page knows. Someone with two characters
 * on the roster counts twice here and gets it once. */
export function reachOf(
  draft: Pick<Draft, 'to' | 'ranks' | 'players'>,
  reach: Reach,
  roster: readonly Recipient[],
): Sent {
  if (draft.to === 'alliance') return { people: reach.alliance, alerts: reach.alliance_alerts };
  if (draft.to === 'site') return { people: reach.site ?? 0, alerts: reach.site_alerts ?? 0 };
  const chosen = roster.filter(
    (m) =>
      m.has_account &&
      (draft.to === 'ranks'
        ? m.member_rank !== null && draft.ranks.includes(m.member_rank)
        : draft.players.includes(m.player_id)),
  );
  return { people: chosen.length, alerts: chosen.filter((m) => m.alerts).length };
}

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();

/** What to offer under the box as a name is typed: not the ones already chosen,
 * names that start with it first. Accents do not have to be typed. */
export function suggest(
  roster: readonly Recipient[],
  typed: string,
  chosen: readonly string[],
  limit = 8,
): Recipient[] {
  const needle = fold(typed.trim());
  if (needle === '') return [];
  return roster
    .filter((m) => !chosen.includes(m.player_id) && fold(m.name).includes(needle))
    .sort(
      (a, b) =>
        Number(fold(b.name).startsWith(needle)) - Number(fold(a.name).startsWith(needle)) ||
        a.name.localeCompare(b.name),
    )
    .slice(0, limit);
}
