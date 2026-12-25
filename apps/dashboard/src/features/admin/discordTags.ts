import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { searchRows } from '../../lib/tableControls';
import { useActiveAlliance } from '../../lib/useMyAlliances';

/** Which Discord user the bot mentions for each account (0437).
 *
 *  A tag, not a sign-in: it decides whom an alert's @mention names and gives
 *  no access. An account that signed in with Discord, or connected it, already
 *  has one Discord proved; that wins, and is shown but not editable. */

export interface TagAccount {
  user_id: string;
  name: string | null;
  email: string | null;
  /** Main character first. */
  characters: string[];
  discord_id: string | null;
  /** As the server shows them; null when the member list does not hold them. */
  discord_name: string | null;
  source: 'own' | 'admin' | null;
}

export interface DiscordMember {
  id: string;
  name: string;
  username: string | null;
}

export interface TagBoard {
  accounts: TagAccount[];
  members: DiscordMember[];
  read_at: string | null;
  error: string | null;
  /** A read of the member list is still out. */
  pending: boolean;
}

export interface TagRow {
  userId: string;
  name: string;
  email: string | null;
  characters: string;
  discordId: string | null;
  /** What the Discord column reads, sorts and searches by; null = not linked. */
  discord: string | null;
  source: 'own' | 'admin' | null;
}

export function tagRows(accounts: readonly TagAccount[]): TagRow[] {
  return accounts.map((account) => ({
    userId: account.user_id,
    name: account.name ?? account.email ?? account.user_id.slice(0, 8),
    email: account.email,
    characters: account.characters.join(', '),
    discordId: account.discord_id,
    discord: account.discord_name ?? account.discord_id,
    source: account.source,
  }));
}

export function filterTags(
  rows: readonly TagRow[],
  query: string,
  unlinkedOnly: boolean,
): TagRow[] {
  return searchRows(rows, query, ['name', 'email', 'characters', 'discord']).filter(
    (row) => !unlinkedOnly || row.discordId === null,
  );
}

/** "Ann (@ann.b)": nicknames repeat in a server, usernames do not. */
export function memberLabel(member: DiscordMember): string {
  return member.username === null || member.username === member.name
    ? member.name
    : `${member.name} (@${member.username})`;
}

/** What each answer of the two functions means; null when it needs no words. */
export function tagAnswer(answer: string): { text: string; failed: boolean } | null {
  switch (answer) {
    case 'linked':
      return { text: 'Linked. Alerts mention them from now on.', failed: false };
    case 'cleared':
      return { text: 'Link removed.', failed: false };
    case 'taken':
      return { text: 'That Discord user is already linked to another account.', failed: true };
    case 'own':
      return {
        text: 'This account connected its own Discord, which is used instead.',
        failed: true,
      };
    case 'no-bot':
      return { text: 'No Discord bot is set up, so members cannot be listed.', failed: true };
    case 'no-server':
      return {
        text: 'The bot does not know this alliance’s Discord server yet. Open Operations › Discord once, then try again.',
        failed: true,
      };
    default:
      return null;
  }
}

export function useDiscordTags() {
  const alliance = useActiveAlliance().active?.alliance_id ?? null;
  return useQuery({
    queryKey: ['discord-tags', alliance],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('discord_tag_board');
      if (error) throw new Error(error.message);
      if (data === null || typeof data !== 'object') throw new Error('No list came back.');
      return data as unknown as TagBoard;
    },
    // The read goes out through the database and settles when it is asked again.
    refetchInterval: (query) => (query.state.data?.pending ? 1500 : false),
  });
}

export function useReadDiscordMembers() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('refresh_discord_members');
      if (error) throw new Error(error.message);
      return data as string;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['discord-tags'] }),
  });
}

export function useSetDiscordTag() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, discordId }: { userId: string; discordId: string }) => {
      // Blank takes the link back.
      const { data, error } = await supabase.rpc('set_discord_tag', {
        p_user: userId,
        p_discord_user_id: discordId,
      });
      if (error) throw new Error(error.message);
      return data as string;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['discord-tags'] }),
  });
}
