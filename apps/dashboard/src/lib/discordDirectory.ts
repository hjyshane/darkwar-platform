import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { supabase } from './supabase';
import { useActiveAlliance } from './useMyAlliances';

/** The alliance's Discord server as the bot last read it (0411): its roles
 *  and channels, so settings pick them by name, and which channel each webhook
 *  posts into.
 *
 *  THE DATABASE ASKS DISCORD. `refresh_discord_directory` sends the questions
 *  through pg_net and `discord_directory` settles whatever has come back, so a
 *  refresh is "ask, then read again a moment later". While anything is out
 *  the query polls; otherwise it does not.
 *
 *  WHICH SERVER is the one the alliance's own webhooks post into — never typed,
 *  so one alliance cannot read another's. An alliance with no webhook yet is
 *  told to paste one URL first. */

export interface DiscordRole {
  id: string;
  name: string;
  color: number;
  position: number;
  managed: boolean;
  mentionable: boolean;
}

/** 0 text, 4 category, 5 announcement: the only kinds the directory keeps. */
export interface DiscordChannel {
  id: string;
  name: string;
  type: number;
  parent_id: string | null;
  position: number;
}

export type DirectoryProblem =
  | 'no-bot'
  | 'no-webhook'
  | 'several-servers'
  | 'not-in-server'
  | 'error';

export interface DiscordCreate {
  channel: string;
  discord_channel: string;
  sent_at: string;
  done: boolean;
  error: string | null;
}

export interface DiscordDirectory {
  bot: boolean;
  guild: { id: string; name: string | null } | null;
  roles: DiscordRole[];
  channels: DiscordChannel[];
  /** Notification channel name → the Discord channel its webhook posts into. */
  webhooks: Record<string, string>;
  problem: DirectoryProblem | null;
  error: string | null;
  asked_at: string | null;
  read_at: string | null;
  pending: boolean;
  invite_url: string | null;
  creates: DiscordCreate[];
}

/** How long a read is good for before opening a picker asks again. Roles and
 *  channels change rarely; an hour keeps the bot from asking on every visit. */
export const DIRECTORY_FRESH_MS = 60 * 60 * 1000;

/** Whether opening a picker should ask Discord again. "No webhook" always
 *  asks: one may have been saved since, and with none the database asks
 *  Discord nothing. */
export function needsRefresh(directory: DiscordDirectory, now: number): boolean {
  if (!directory.bot || directory.pending) {
    return false;
  }
  if (directory.problem === 'no-webhook') {
    return true;
  }
  const asked = directory.asked_at === null ? null : Date.parse(directory.asked_at);
  return asked === null || now - asked > DIRECTORY_FRESH_MS;
}

/** The roles worth offering: everything but the roles integrations manage
 *  (a bot's own role), highest first as Discord lists them. */
export function pickableRoles(directory: DiscordDirectory | undefined): DiscordRole[] {
  return (directory?.roles ?? []).filter((role) => !role.managed);
}

/** The latest of these webhook requests, by when it was sent; null for none.
 *  The database lists them newest first, but nothing here relies on that. */
export function newestCreate(creates: DiscordCreate[]): DiscordCreate | null {
  let newest: DiscordCreate | null = null;
  for (const made of creates) {
    if (newest === null || Date.parse(made.sent_at) > Date.parse(newest.sent_at)) newest = made;
  }
  return newest;
}

/** Role id → name, for chips and previews. */
export function roleNames(directory: DiscordDirectory | undefined): Record<string, string> {
  return Object.fromEntries((directory?.roles ?? []).map((role) => [role.id, role.name]));
}

export interface ChannelGroup {
  /** The category's name, or null for channels outside any category. */
  category: string | null;
  channels: DiscordChannel[];
}

/** The channels a webhook can post into, under their categories in Discord's
 *  order; channels outside any category first, as Discord shows them. */
export function channelGroups(directory: DiscordDirectory | undefined): ChannelGroup[] {
  const all = directory?.channels ?? [];
  const byPosition = (a: DiscordChannel, b: DiscordChannel) =>
    a.position - b.position || a.name.localeCompare(b.name);
  const postable = all.filter((channel) => channel.type === 0 || channel.type === 5);
  const categories = all.filter((channel) => channel.type === 4).sort(byPosition);
  const known = new Set(categories.map((category) => category.id));
  const groups: ChannelGroup[] = [];
  const loose = postable.filter((c) => c.parent_id === null || !known.has(c.parent_id));
  if (loose.length > 0) {
    groups.push({ category: null, channels: [...loose].sort(byPosition) });
  }
  for (const category of categories) {
    const inside = postable.filter((c) => c.parent_id === category.id).sort(byPosition);
    if (inside.length > 0) {
      groups.push({ category: category.name, channels: inside });
    }
  }
  return groups;
}

/** A Discord channel's name, for "posts into #…". */
export function channelName(
  directory: DiscordDirectory | undefined,
  id: string | undefined,
): string | null {
  if (id === undefined) return null;
  return directory?.channels.find((channel) => channel.id === id)?.name ?? null;
}

/** A notification channel name suggested from a Discord channel's: the same
 *  words, lower case, dashes — what most admins typed by hand. */
export function suggestedName(discordName: string): string {
  return discordName
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function useAllianceId(): string | null {
  return useActiveAlliance().active?.alliance_id ?? null;
}

/** The directory, polling while answers are out. `enabled` false for a
 *  reader without the permission: the function would refuse. */
export function useDiscordDirectory(enabled = true) {
  const alliance = useAllianceId();
  return useQuery({
    queryKey: ['discord-directory', alliance],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('discord_directory');
      if (error) throw new Error(error.message);
      if (data === null || typeof data !== 'object') throw new Error('No directory came back.');
      return data as unknown as DiscordDirectory;
    },
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.pending || data?.creates.some((create) => !create.done) ? 1500 : false;
    },
    staleTime: 60_000,
  });
}

export function useRefreshDiscordDirectory() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('refresh_discord_directory');
      if (error) throw new Error(error.message);
      return data as string;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['discord-directory'] }),
  });
}

/** Ask Discord again once per alliance, when the last read is old or there
 *  was none. Switching alliance does not remount the screen, so the guard
 *  remembers which alliance it asked for. */
export function useDirectoryAutoRefresh(directory: DiscordDirectory | undefined): void {
  const refresh = useRefreshDiscordDirectory();
  const alliance = useAllianceId();
  const asked = useRef(new Set<string | null>());
  useEffect(() => {
    if (directory === undefined || asked.current.has(alliance)) return;
    if (needsRefresh(directory, Date.now())) {
      asked.current.add(alliance);
      refresh.mutate();
    }
  }, [alliance, directory, refresh]);
}

export function useCreateDiscordWebhook() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      name,
      discordChannel,
      language,
    }: { name: string; discordChannel: string; language?: string }) => {
      const { data, error } = await supabase.rpc('create_discord_webhook', {
        p_channel: name,
        p_discord_channel: discordChannel,
        ...(language === undefined ? {} : { p_language: language }),
      });
      if (error) throw new Error(error.message);
      return data as string;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['discord-directory'] }),
  });
}
