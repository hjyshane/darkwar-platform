// The alliance's saved in-game texts (0416). Written straight to the table:
// RLS decides who may (`text.snippets`), and keys the rows to the alliance
// being viewed, so every query here is keyed by it too.

import { useQuery } from '@tanstack/react-query';
import { supabase } from '../../lib/supabase';

export interface Snippet {
  snippetId: string;
  name: string;
  body: string;
  updatedAt: string;
}

/** The longest text the shelf takes (0416's check), in characters. */
export const SNIPPET_MAX = 4000;

export const SNIPPETS_KEY = ['textSnippets'] as const;

export function snippetsKey(allianceId: string | null) {
  return [...SNIPPETS_KEY, allianceId] as const;
}

export function useSnippets(allianceId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: snippetsKey(allianceId),
    enabled,
    staleTime: 60_000,
    queryFn: async (): Promise<Snippet[]> => {
      const { data, error } = await supabase
        .from('game_text_snippets')
        .select('snippet_id, name, body, updated_at')
        .order('name')
        .limit(500);
      if (error) throw new Error(`saved texts query failed: ${error.message}`);
      return (data ?? []).map((row) => ({
        snippetId: row.snippet_id,
        name: row.name,
        body: row.body,
        updatedAt: row.updated_at,
      }));
    },
  });
}

/** The database's refusals, in words an officer can act on. */
function sayWhy(error: { code?: string; message: string }, name: string): Error {
  if (error.code === '23505') {
    return new Error(`There is already a saved text called "${name.trim()}".`);
  }
  return new Error(error.message);
}

export async function saveNewSnippet(name: string, body: string): Promise<string> {
  const { data, error } = await supabase
    .from('game_text_snippets')
    .insert({ name: name.trim(), body })
    .select('snippet_id')
    .single();
  if (error) throw sayWhy(error, name);
  return data.snippet_id;
}

export async function updateSnippet(snippetId: string, name: string, body: string) {
  const { data, error } = await supabase
    .from('game_text_snippets')
    .update({ name: name.trim(), body })
    .eq('snippet_id', snippetId)
    .select('snippet_id');
  if (error) throw sayWhy(error, name);
  // RLS answers a row it will not touch with no row, not an error: deleted by
  // another officer, or not this alliance's. Nothing was saved; say so.
  if ((data ?? []).length === 0) {
    throw new Error('That saved text is not there any more. Save it as new to keep it.');
  }
}

export async function deleteSnippet(snippetId: string) {
  const { error } = await supabase.from('game_text_snippets').delete().eq('snippet_id', snippetId);
  if (error) throw new Error(error.message);
}
