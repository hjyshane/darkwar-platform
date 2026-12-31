import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useActiveAlliance } from '../../lib/useMyAlliances';

/** Settings › Operations › Discord, Messages tab (0410): how each Discord message
 *  of the alliance on screen reads, which roles it mentions, its colour and
 *  the name it posts under.
 *
 *  THE DATABASE RENDERS. `preview_discord_message` is the function both
 *  senders post with, run on a sample under the settings on screen, so the
 *  preview cannot drift from the channel. Nothing here fills a template.
 */

export interface CatalogEntry {
  event: string;
  sender: 'collector' | 'database';
  placeholders: string[];
  sample_title: string;
  sample_body: string;
  sort_order: number;
}

export interface SavedSettings {
  event: string;
  title_template: string | null;
  body_template: string | null;
  mention_roles: string[];
  mention_everyone: boolean;
  color: number | null;
  username: string | null;
  avatar_url: string | null;
  updated_at: string;
}

/** What the editor holds: strings, as the fields do. Blank is "as the sender
 *  wrote it", which is also what the database stores as null. */
export interface Draft {
  title: string;
  body: string;
  roles: string[];
  everyone: boolean;
  color: string | null;
  username: string;
  avatar: string;
}

export const EMPTY_DRAFT: Draft = {
  title: '',
  body: '',
  roles: [],
  everyone: false,
  color: null,
  username: '',
  avatar: '',
};

export function draftFrom(saved: SavedSettings | undefined): Draft {
  if (saved === undefined) return EMPTY_DRAFT;
  return {
    title: saved.title_template ?? '',
    body: saved.body_template ?? '',
    roles: [...saved.mention_roles],
    everyone: saved.mention_everyone,
    color: saved.color === null ? null : colourToHex(saved.color),
    username: saved.username ?? '',
    avatar: saved.avatar_url ?? '',
  };
}

export function isDefault(draft: Draft): boolean {
  return (
    draft.title === '' &&
    draft.body === '' &&
    draft.roles.length === 0 &&
    !draft.everyone &&
    draft.color === null &&
    draft.username.trim() === '' &&
    draft.avatar.trim() === ''
  );
}

export function sameDraft(a: Draft, b: Draft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** `#e74c3c` → 15158332, as Discord's embed colour is an integer. */
export function hexToColour(hex: string): number | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  return match === null ? null : Number.parseInt(match[1] as string, 16);
}

export function colourToHex(colour: number): string {
  return `#${colour.toString(16).padStart(6, '0')}`;
}

/** Role IDs out of whatever was pasted: `<@&123…>` as Discord copies a role,
 *  bare IDs, separated by spaces, commas or lines. Anything else is returned
 *  as `rejected` so the field can say what it did not take. */
export function parseRoles(text: string): { roles: string[]; rejected: string[] } {
  const roles: string[] = [];
  const rejected: string[] = [];
  for (const piece of text.split(/[\s,]+/)) {
    if (piece === '') continue;
    const match = /^(?:<@&)?(\d{17,20})>?$/.exec(piece);
    if (match === null) {
      rejected.push(piece);
    } else if (!roles.includes(match[1] as string)) {
      roles.push(match[1] as string);
    }
  }
  return { roles, rejected };
}

/** The RPC arguments for a draft, shared by save and preview. */
export function rpcArgs(event: string, draft: Draft) {
  return {
    p_event: event,
    p_title_template: draft.title,
    p_body_template: draft.body,
    p_mention_roles: draft.roles,
    p_mention_everyone: draft.everyone,
    // The generated types say number; null is what the function takes for
    // "no colour", and PostgREST passes it through.
    p_color: (draft.color === null ? null : hexToColour(draft.color)) as number,
    p_username: draft.username,
    p_avatar_url: draft.avatar,
  };
}

export function useAllianceKey(): string | null {
  return useActiveAlliance().active?.alliance_id ?? null;
}

/** `enabled` false for a reader without `discord.messages`, whom the
 *  function would refuse. */
export function useDiscordCatalog(enabled = true) {
  const alliance = useAllianceKey();
  return useQuery({
    queryKey: ['discord-message-catalog', alliance],
    enabled,
    queryFn: async (): Promise<CatalogEntry[]> => {
      const { data, error } = await supabase.rpc('discord_message_catalog');
      if (error) throw error;
      return (data ?? []) as CatalogEntry[];
    },
  });
}

export function useDiscordMessageSettings(enabled = true) {
  const alliance = useAllianceKey();
  return useQuery({
    queryKey: ['discord-message-settings', alliance],
    enabled,
    queryFn: async (): Promise<SavedSettings[]> => {
      const { data, error } = await supabase
        .from('discord_message_settings')
        .select(
          'event,title_template,body_template,mention_roles,mention_everyone,color,username,avatar_url,updated_at',
        );
      if (error) throw error;
      return (data ?? []) as SavedSettings[];
    },
  });
}

export function useSaveDiscordMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ event, draft }: { event: string; draft: Draft }) => {
      const { error } = await supabase.rpc('save_discord_message', rpcArgs(event, draft));
      if (error) throw error;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['discord-message-settings'] });
    },
  });
}

/** What `send_discord_message_test` answers. */
export type TestResult = 'sent' | 'wait' | 'off' | 'no-webhook';

export function useSendDiscordTest() {
  return useMutation({
    mutationFn: async (event: string): Promise<TestResult> => {
      const { data, error } = await supabase.rpc('send_discord_message_test', { p_event: event });
      if (error) throw error;
      return data as TestResult;
    },
  });
}

/** The value after it has stopped changing for `ms`: one preview per pause in
 *  typing rather than one per key. */
export function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** The webhook JSON the sample would post under the draft. */
export interface DiscordPayload {
  content?: string;
  username?: string;
  avatar_url?: string;
  embeds?: { title?: string; description?: string; color?: number }[];
  allowed_mentions?: { parse?: string[]; roles?: string[]; users?: string[] };
}

/** `language` null is the English message; another is that language's copy (0468). */
export function useDiscordPreview(event: string, draft: Draft, language: string | null = null) {
  const alliance = useAllianceKey();
  const settled = useSettled(draft, 300);
  return useQuery({
    queryKey: ['discord-message-preview', alliance, event, settled, language],
    queryFn: async (): Promise<DiscordPayload> => {
      const { data, error } = await supabase.rpc('preview_discord_message', {
        ...rpcArgs(event, settled),
        ...(language === null ? {} : { p_language: language }),
      });
      if (error) throw error;
      return data as DiscordPayload;
    },
    // The last good picture stays up while the next one loads, or while a
    // half-typed field is refused.
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** How the list groups the messages. Every message lands in one; a type the
 *  screen does not know yet goes under Other rather than vanishing. */
export const MESSAGE_GROUPS: readonly { id: string; events: readonly string[] }[] = [
  { id: 'posts', events: ['notices', 'guides', 'schedule_reminder'] },
  { id: 'reports', events: ['rank_period', 'departures', 'treasure_spots'] },
  {
    id: 'members',
    events: ['member_attacked', 'shield_alert', 'gift_key_expired'],
  },
  { id: 'officers', events: ['gift_key_expired_officers', 'player_claim', 'new_signup'] },
  {
    id: 'system',
    events: [
      'data_stalled',
      'sync_stalled',
      'sync_rejected',
      'automation_stopped',
      'collector_disk_low',
      'phone_relay',
      'disk_high',
      'job_failed',
    ],
  },
];

/** One line of the Messages list: its wording (null when it is worded
 *  elsewhere, or the reader may not word it) and whether it has a route. */
export interface MessageItem {
  event: string;
  entry: CatalogEntry | null;
  routable: boolean;
}

/** The Messages list: the catalogue's messages (wording) and the routable
 *  ones (delivery) together, grouped. A reader who may not word messages has
 *  no catalogue, and still gets every routable message. */
export function messageList(
  catalog: readonly CatalogEntry[] | undefined,
  routable: readonly string[],
): { id: string; items: MessageItem[] }[] {
  const entries = new Map((catalog ?? []).map((entry) => [entry.event, entry]));
  const routes = new Set(routable);
  const item = (event: string): MessageItem | null =>
    entries.has(event) || routes.has(event)
      ? { event, entry: entries.get(event) ?? null, routable: routes.has(event) }
      : null;
  const known = new Set(MESSAGE_GROUPS.flatMap((group) => group.events));
  const groups = MESSAGE_GROUPS.map((group) => ({
    id: group.id,
    items: group.events.map(item).filter((found): found is MessageItem => found !== null),
  }));
  const other = [...new Set([...entries.keys(), ...routable])]
    .filter((event) => !known.has(event))
    .map(item)
    .filter((found): found is MessageItem => found !== null);
  if (other.length > 0) groups.push({ id: 'other', items: other });
  return groups.filter((group) => group.items.length > 0);
}
