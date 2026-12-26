import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { supabase } from '../../lib/supabase';

export interface GameSignInRow {
  game_uid: number;
  name: string | null;
  enabled: boolean;
  made_account: boolean;
}

async function fetchGameSignIns(): Promise<GameSignInRow[]> {
  const { data, error } = await supabase.rpc('my_game_sign_ins');
  if (error) throw new Error(error.message);
  return (data ?? []) as GameSignInRow[];
}

/** Which of your characters may sign in to this account with the game (0365).
 *
 * Off until you turn it on, except the main character (0403): a character
 * linked here is not proof that whoever plays it is you (a shared farm, an
 * account sitter), and turning it on hands them this whole account. The main
 * character turns on by itself once more than the member's own pick says it is
 * theirs (0438), and off holds across scans; for officers and admins it too is
 * off until turned on (0435). An account the
 * game made has no other way in, so its own character cannot be turned off. */
export function GameSignInSetting() {
  const t = useT();
  const client = useQueryClient();
  const [problem, setProblem] = useState<string | null>(null);
  const { data, error, isPending } = useQuery({
    queryKey: ['my-game-sign-ins'],
    queryFn: fetchGameSignIns,
  });

  const toggle = useMutation({
    mutationFn: async ({ uid, on }: { uid: number; on: boolean }) => {
      const { error: rpcError } = await supabase.rpc('set_game_sign_in', {
        p_game_uid: uid,
        p_enabled: on,
      });
      if (rpcError?.code === '55000') {
        throw new Error(
          t(
            "This can be turned on once the character's Gift Center key has claimed a code, or an officer has approved the character.",
          ),
        );
      }
      if (rpcError) throw new Error(rpcError.message);
    },
    onSuccess: async () => {
      setProblem(null);
      await client.invalidateQueries({ queryKey: ['my-game-sign-ins'] });
    },
    onError: (e: Error) => setProblem(e.message),
  });

  if (isPending) return <p className="muted">{t('Loading…')}</p>;
  if (error)
    return (
      <p className="error" role="alert">
        {error.message}
      </p>
    );

  return (
    <>
      <p>
        {t(
          'Lets a character sign in to this account by scanning a QR in Dark War, with no password. Turn it on only for a character nobody else plays: whoever can open it in the game can then open this account.',
        )}
      </p>
      <p className="muted">
        {t(
          'Your main character turns on by itself once its Gift Center key has claimed a code, or an officer has approved it. Any other character can be turned on here after the same. Turned off, it stays off.',
        )}{' '}
        {t(
          'For officers and admins every character is off, the main one too, until you turn it on here.',
        )}
      </p>
      {data.length === 0 ? (
        <p className="empty">{t('No character is linked to this account yet.')}</p>
      ) : (
        <ul className="gift-key__list">
          {data.map((row) => (
            <li key={row.game_uid}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={row.enabled}
                  disabled={toggle.isPending || row.made_account}
                  onChange={(e) => toggle.mutate({ uid: row.game_uid, on: e.target.checked })}
                />{' '}
                <strong>{row.name ?? row.game_uid}</strong>
              </label>
              {row.made_account && (
                <span className="muted">
                  {' '}
                  {t('Made with the game: it signs in with the game, always.')}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}
