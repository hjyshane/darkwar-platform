import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { SITE_DAILY_QUERY, fetchMySiteDaily, setMySiteDaily } from './siteDaily';

/** Your own characters for the store's daily reward reader (0372, 0373).
 *
 * Off until you tick a character: the reader uses that character's Gift Center
 * key, which is a login token for the store, so reading its reward pages is
 * the member's choice and nobody else's. Officers only have the one switch for
 * the whole site. A whole section, heading included, so that before 0373 is
 * pushed the page shows nothing for it. */
export function SiteDailySetting() {
  const t = useT();
  const client = useQueryClient();
  const [problem, setProblem] = useState<string | null>(null);
  const rows = useQuery({ queryKey: SITE_DAILY_QUERY, queryFn: fetchMySiteDaily });

  const save = useMutation({
    mutationFn: (input: { gameUid: number; enabled: boolean }) =>
      setMySiteDaily(input.gameUid, input.enabled),
    onSuccess: async () => {
      setProblem(null);
      await client.invalidateQueries({ queryKey: SITE_DAILY_QUERY });
    },
    onError: (e: Error) => setProblem(e.message),
  });

  if (rows.data === null) return null;

  return (
    <section aria-labelledby="site-daily-heading">
      <h2 id="site-daily-heading">{t('Store daily rewards')}</h2>
      <p>
        {t(
          'Once a day, after the server reset, this site reads your reward pages on the official web store (attendance, missions, member center) with the Gift Center key linked above, while your officers have it turned on. For now it only reads them: nothing is claimed yet. Turn it off here at any time.',
        )}
      </p>
      {rows.isPending ? (
        <p className="muted">{t('Loading…')}</p>
      ) : rows.error ? (
        <p className="error">{rows.error.message}</p>
      ) : rows.data.length === 0 ? (
        <p className="empty">{t('No character is linked to this account yet.')}</p>
      ) : (
        <ul className="gift-key__list">
          {rows.data.map((row) => (
            <li key={row.game_uid}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={row.joined}
                  // Opting OUT stays possible with a key that stopped working.
                  disabled={save.isPending || (!row.usable && !row.joined)}
                  onChange={(e) =>
                    save.mutate({ gameUid: row.game_uid, enabled: e.target.checked })
                  }
                />{' '}
                <strong>{row.name}</strong>
              </label>
              {!row.usable && (
                <span className="muted"> {t('Needs a working Gift Center key (above).')}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {problem && <p className="error">{problem}</p>}
    </section>
  );
}
