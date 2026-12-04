import { useQuery } from '@tanstack/react-query';
import { allianceHash, playerHash } from '../../lib/route';
import { supabase } from '../../lib/supabase';
import { useDebounced } from '../../lib/useDebounced';

/** A player or an alliance that Ctrl K found (0366). */
export interface Found {
  kind: 'player' | 'alliance';
  id: string;
  serverId: number;
  name: string | null;
  /** An alliance's tag; for a player, their LAST KNOWN alliance's tag. */
  code: string | null;
  /** The past name that matched, when the current one did not. */
  matched: string | null;
  power: number | null;
  href: string;
}

/** The shortest query worth sending. The database answers alliances from two
 * characters and players from three, or two outside ASCII (0366 says why); one
 * is never sent. */
export const SHORTEST = 2;
export const SHORTEST_PLAYER = 3;

/** How long typing has to pause before the box asks. */
const PAUSE_MS = 200;

interface Row {
  kind: string;
  id: string;
  server_id: number;
  name: string | null;
  code: string | null;
  matched: string | null;
  power: number | null;
}

export async function findPeople(query: string): Promise<Found[]> {
  const { data, error } = await supabase.rpc('find_players_and_alliances', { p_query: query });
  if (error) {
    throw new Error(`search failed: ${error.message}`);
  }
  // The generated types call every column non-null; a past name, a tag and a
  // power are often absent, so the rows are read as what the SQL returns.
  return ((data ?? []) as Row[]).flatMap((row): Found[] => {
    if (row.kind !== 'player' && row.kind !== 'alliance') return [];
    return [
      {
        kind: row.kind,
        id: row.id,
        serverId: row.server_id,
        name: row.name ?? null,
        code: row.code ?? null,
        matched: row.matched ?? null,
        power: row.power ?? null,
        href: row.kind === 'player' ? playerHash(row.id) : allianceHash(row.id),
      },
    ];
  });
}

/** The query as the box will send it, or null while it is too short. */
export function askable(query: string): string | null {
  const trimmed = query.trim();
  return trimmed.length >= SHORTEST ? trimmed : null;
}

/** Players and alliances for what has been typed, once typing pauses.
 *
 * `asked` is what the results are FOR: while it trails the box the list says
 * it is searching rather than showing the answer to an earlier query, which
 * Enter would otherwise open. */
export function useFindPeople(query: string, enabled: boolean) {
  const asked = useDebounced(askable(query), PAUSE_MS);
  const current = askable(query);
  const result = useQuery({
    queryKey: ['find-people', asked],
    queryFn: () => findPeople(asked ?? ''),
    enabled: enabled && asked !== null,
    // A name does not move in a minute, and going back to an earlier query
    // while typing should not ask again.
    staleTime: 60_000,
  });
  const settled = asked === current;
  return {
    found: enabled && settled && current !== null ? (result.data ?? []) : [],
    searching: enabled && current !== null && (!settled || result.isPending),
    failed: enabled && settled && current !== null && result.isError,
  };
}
