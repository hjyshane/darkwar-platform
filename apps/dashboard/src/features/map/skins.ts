// What a base wears on the world map (0428): the skin's name, beside its picture
// in game_icons (kind 'skin'). Both are the client's, read with the reader's session.

import { useQuery } from '@tanstack/react-query';
import { useLanguage } from '../../lib/i18n';
import { supabase } from '../../lib/supabase';

export interface SkinName {
  name: string | null;
  nameKo: string | null;
}

export async function fetchSkinNames(): Promise<Map<number, SkinName>> {
  const { data, error } = await supabase
    .from('game_base_skins')
    .select('skin_id, name, name_ko')
    .limit(1000);
  if (error) throw new Error(`skin names failed: ${error.message}`);
  return new Map(
    (data ?? []).map((row) => [row.skin_id, { name: row.name, nameKo: row.name_ko }] as const),
  );
}

/** The skin's name in the reader's language: Korean where the client has it, else English. */
export function skinName(
  names: ReadonlyMap<number, SkinName> | undefined,
  skin: number | null,
  language: string,
): string | null {
  const known = skin === null ? undefined : names?.get(skin);
  if (known === undefined) return null;
  return language === 'ko' ? (known.nameKo ?? known.name) : (known.name ?? known.nameKo);
}

/** Looks a skin up by id; null while the names are not in, or for one the client has not named. */
export function useSkinName(): (skin: number | null) => string | null {
  const { language } = useLanguage();
  const names = useQuery({
    queryKey: ['map', 'skin-names'],
    queryFn: fetchSkinNames,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 60 * 60_000,
  }).data;
  return (skin) => skinName(names, skin, language);
}
