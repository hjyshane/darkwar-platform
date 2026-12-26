import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';
import { searchRows } from '../../lib/tableControls';
import { useActiveAlliance } from '../../lib/useMyAlliances';

/** Which Discord user the bot mentions for each account (0437), and for each
 *  of the alliance's characters that no account has (0440).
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

/** A character on the roster with no website account. */
export interface TagCharacter {
  player_id: string;
  name: string;
  discord_id: string | null;
  discord_name: string | null;
}

export interface DiscordMember {
  id: string;
  name: string;
  username: string | null;
}

export interface TagBoard {
  accounts: TagAccount[];
  /** Missing until migration 0440 is applied. */
  characters?: TagCharacter[];
  members: DiscordMember[];
  read_at: string | null;
  error: string | null;
  /** A read of the member list is still out. */
  pending: boolean;
}

export interface TagRow {
  /** Whose tag it is: an account's, or a character's that has none. */
  kind: 'account' | 'character';
  /** The account's user id, or the character's player id. */
  id: string;
  name: string;
  email: string | null;
  characters: string;
  discordId: string | null;
  /** What the Discord column reads, sorts and searches by; null = not linked. */
  discord: string | null;
  source: 'own' | 'admin' | null;
}

export function tagRows(
  accounts: readonly TagAccount[],
  characters: readonly TagCharacter[],
): TagRow[] {
  const withAccount = accounts.map<TagRow>((account) => ({
    kind: 'account',
    id: account.user_id,
    name: account.name ?? account.email ?? account.user_id.slice(0, 8),
    email: account.email,
    characters: account.characters.join(', '),
    discordId: account.discord_id,
    discord: account.discord_name ?? account.discord_id,
    source: account.source,
  }));
  const without = characters.map<TagRow>((character) => ({
    kind: 'character',
    id: character.player_id,
    name: character.name,
    email: null,
    characters: '',
    discordId: character.discord_id,
    discord: character.discord_name ?? character.discord_id,
    source: character.discord_id === null ? null : 'admin',
  }));
  return [...withAccount, ...without];
}

export function filterTags(
  rows: readonly TagRow[],
  query: string,
  only: { unlinked: boolean; noAccount: boolean },
): TagRow[] {
  return searchRows(rows, query, ['name', 'email', 'characters', 'discord']).filter(
    (row) =>
      (!only.unlinked || row.discordId === null) && (!only.noAccount || row.kind === 'character'),
  );
}

/** "Ann (@ann.b)": nicknames repeat in a server, usernames do not. */
export function memberLabel(member: DiscordMember): string {
  return member.username === null || member.username === member.name
    ? member.name
    : `${member.name} (@${member.username})`;
}

/** What each answer of the functions means; null when it needs no words. */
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
    case 'account':
      return {
        text: 'This character has a website account now. Tag the account instead.',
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
    mutationFn: async ({ row, discordId }: { row: TagRow; discordId: string }) => {
      // Blank takes the link back.
      const { data, error } =
        row.kind === 'account'
          ? await supabase.rpc('set_discord_tag', {
              p_user: row.id,
              p_discord_user_id: discordId,
            })
          : await supabase.rpc('set_discord_character_tag', {
              p_player: row.id,
              p_discord_user_id: discordId,
            });
      if (error) throw new Error(error.message);
      return data as string;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['discord-tags'] }),
  });
}
