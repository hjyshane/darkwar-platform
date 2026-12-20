import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Select } from '../../components/ui/Select';
import { supabase } from '../../lib/supabase';

/**
 * Merge a game-made account into the person's other account (0404).
 *
 * Somebody who signed in with the game before 0403 got a second account,
 * made by the scan, beside the email, Google or Discord one they already had.
 * This moves everything the game-made account owns — sign-in with the game,
 * characters, claim, memberships (the higher role wins), favourites, plans,
 * alerts, comments — into the account they keep, and closes the game-made
 * one. merge_game_account() refuses anyone but an admin and any source the
 * game did not make; this screen only offers what it would accept.
 */
interface AccountRow {
  user_id: string;
  email: string | null;
  display_name: string | null;
  role: string | null;
  made_by_game: boolean;
  main_player_name: string | null;
  main_server_id: number | null;
}

const MOVED_LABELS: Record<string, string> = {
  characters: 'character',
  game_sign_ins: 'game sign-in',
  favourites: 'favourite',
  planner_plans: 'plan',
  shield_alerts: 'shield alert',
  comments: 'comment',
};

async function fetchAccounts(): Promise<AccountRow[]> {
  const { data, error } = await supabase.rpc('accounts_for_merge');
  if (error) {
    throw new Error(error.message);
  }
  return (data ?? []) as AccountRow[];
}

function accountLabel(row: AccountRow): string {
  const name = row.display_name ?? row.email ?? row.user_id.slice(0, 8);
  const character =
    row.main_player_name === null
      ? 'no character'
      : `${row.main_player_name}${row.main_server_id === null ? '' : ` #${row.main_server_id}`}`;
  const parts = [name, character, row.role ?? 'waiting to join'];
  if (!row.made_by_game && row.email !== null && row.email !== name) {
    parts.push(row.email);
  }
  return parts.join(' · ');
}

/** "1 character, 2 favourites" from what the function says it moved. */
export function describeMoved(moved: unknown): string {
  if (moved === null || typeof moved !== 'object') {
    return 'nothing';
  }
  const parts = Object.entries(moved as Record<string, unknown>)
    .filter(([key, value]) => key in MOVED_LABELS && typeof value === 'number' && value > 0)
    .map(([key, value]) => `${value} ${MOVED_LABELS[key]}${value === 1 ? '' : 's'}`);
  return parts.length === 0 ? 'nothing besides the account itself' : parts.join(', ');
}

export function MergeAccountsSetting() {
  const queryClient = useQueryClient();
  const { data, error, isPending } = useQuery({
    queryKey: ['accounts-for-merge'],
    queryFn: fetchAccounts,
  });
  const [from, setFrom] = useState('');
  const [into, setInto] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const rows = data ?? [];
  const sources = rows.filter((row) => row.made_by_game);
  const targets = rows.filter((row) => row.user_id !== from);
  const fromRow = rows.find((row) => row.user_id === from);
  const intoRow = rows.find((row) => row.user_id === into);

  const merge = useMutation({
    mutationFn: async () => {
      const { data: moved, error: rpcError } = await supabase.rpc('merge_game_account', {
        p_from: from,
        p_into: into,
      });
      if (rpcError) {
        throw new Error(rpcError.message);
      }
      return moved;
    },
    onSuccess: (moved) => {
      setDone(
        `Merged ${fromRow === undefined ? 'the game account' : accountLabel(fromRow)} into ${
          intoRow === undefined ? 'the account' : accountLabel(intoRow)
        }. Moved ${describeMoved(moved)}.`,
      );
      setFrom('');
      setInto('');
      setConfirming(false);
      for (const key of [
        'accounts-for-merge',
        'members-admin',
        'waiting-to-join',
        'player-claims',
        'member-history',
      ]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
    onError: (mergeError: Error) => {
      setFailure(mergeError.message);
      setConfirming(false);
    },
  });

  if (isPending) {
    return <p className="empty loading">Loading…</p>;
  }
  if (error) {
    return <p className="error">Could not load accounts: {error.message}</p>;
  }

  return (
    <>
      <p className="subtle">
        For somebody who signed in with the game and also has an email, Google or Discord account.
        Everything the game-made account has moves to the one they keep: sign-in with the game,
        characters, claim, alliance memberships (the higher role wins), favourites, plans, shield
        alerts and comments. The game-made account is then closed. It cannot be undone.
      </p>
      {sources.length === 0 ? (
        <p className="empty">No open account was made by signing in with the game.</p>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setFailure(null);
            setDone(null);
            setConfirming(true);
          }}
        >
          <label>
            Game-made account
            <Select
              onChange={(chosen) => {
                setFrom(String(chosen));
                setConfirming(false);
                if (String(chosen) === into) {
                  setInto('');
                }
              }}
              value={from}
            >
              <option value="">Choose…</option>
              {sources.map((row) => (
                <option key={row.user_id} value={row.user_id}>
                  {accountLabel(row)}
                </option>
              ))}
            </Select>
          </label>
          <label>
            Merge into
            <Select
              onChange={(chosen) => {
                setInto(String(chosen));
                setConfirming(false);
              }}
              value={into}
            >
              <option value="">Choose…</option>
              {targets.map((row) => (
                <option key={row.user_id} value={row.user_id}>
                  {accountLabel(row)}
                </option>
              ))}
            </Select>
          </label>
          {!confirming && (
            <button disabled={from === '' || into === ''} type="submit">
              Merge…
            </button>
          )}
        </form>
      )}

      {confirming && fromRow !== undefined && intoRow !== undefined && (
        <div className="confirm">
          <p>
            Merge <strong>{accountLabel(fromRow)}</strong> into{' '}
            <strong>{accountLabel(intoRow)}</strong>? The game-made account is closed for good.
          </p>
          <button disabled={merge.isPending} onClick={() => merge.mutate()} type="button">
            {merge.isPending ? 'Merging…' : 'Yes, merge'}
          </button>{' '}
          <button disabled={merge.isPending} onClick={() => setConfirming(false)} type="button">
            Cancel
          </button>
        </div>
      )}

      {done !== null && <p className="issued">{done}</p>}
      {failure !== null && <p className="error">{failure}</p>}
    </>
  );
}
