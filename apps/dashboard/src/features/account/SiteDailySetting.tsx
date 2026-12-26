import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import {
  SITE_DAILY_QUERY,
  type SiteDailyRow,
  fetchMySiteDaily,
  setMySiteDaily,
  setMySiteDailyClaim,
} from './siteDaily';

/** Your own characters for the store's daily reward reader (0372-0375).
 *
 * Off until you tick a character: the reader uses that character's Gift Center
 * key, which is a login token for the store, so reading its reward pages is
 * the member's choice and nobody else's. Claiming what is ready is a second
 * choice per character (0375), offered once the character is opted in: it acts
 * on the member's account, so the opt-in to reading does not imply it.
 * Officers only have the one switch for the whole site. A whole section,
 * heading included, so that before 0373 is pushed the page shows nothing for
 * it; before 0375, no claim choice. */
export function SiteDailySetting() {
  const t = useT();
  const client = useQueryClient();
  const [problem, setProblem] = useState<string | null>(null);
  const rows = useQuery({ queryKey: SITE_DAILY_QUERY, queryFn: fetchMySiteDaily });

  const done = {
    onSuccess: async () => {
      setProblem(null);
      await client.invalidateQueries({ queryKey: SITE_DAILY_QUERY });
    },
    onError: (e: Error) => setProblem(e.message),
  };
  const save = useMutation({
    mutationFn: (input: { gameUid: number; enabled: boolean }) =>
      setMySiteDaily(input.gameUid, input.enabled),
    ...done,
  });
  const saveClaim = useMutation({
    mutationFn: (input: { gameUid: number; claim: boolean }) =>
      setMySiteDailyClaim(input.gameUid, input.claim),
    ...done,
  });
  const busy = save.isPending || saveClaim.isPending;

  if (rows.data === null) return null;
  const claims = rows.data?.some((row) => row.claim !== undefined) ?? false;

  return (
    <section aria-labelledby="site-daily-heading">
      <h2 id="site-daily-heading">{t('Store daily rewards')}</h2>
      <p>
        {claims
          ? t(
              'Once a day, after the server reset, this site reads your reward pages on the official web store (attendance, missions, member center) with the Gift Center key linked above, while your officers have it turned on. Tick "Also claim" for a character to have it claim what is ready there too: the check-in, finished missions, the member center packages and weekly gold, and the free rewards of the Value Pass. It never buys anything or spends points. Turn either off here at any time.',
            )
          : t(
              'Once a day, after the server reset, this site reads your reward pages on the official web store (attendance, missions, member center) with the Gift Center key linked above, while your officers have it turned on. For now it only reads them: nothing is claimed yet. Turn it off here at any time.',
            )}
      </p>
      {rows.isPending ? (
        <p className="muted">{t('Loading…')}</p>
      ) : rows.error ? (
        <p className="error" role="alert">
          {rows.error.message}
        </p>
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
                  disabled={busy || (!row.usable && !row.joined)}
                  onChange={(e) =>
                    save.mutate({ gameUid: row.game_uid, enabled: e.target.checked })
                  }
                />{' '}
                <strong>{row.name}</strong>
              </label>
              {!row.usable && (
                <span className="muted"> {t('Needs a working Gift Center key (above).')}</span>
              )}
              {row.joined && row.claim !== undefined && (
                <ClaimChoice
                  row={row}
                  busy={busy}
                  label={t('Also claim')}
                  onChange={(claim) => saveClaim.mutate({ gameUid: row.game_uid, claim })}
                />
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
    </section>
  );
}

interface ClaimChoiceProps {
  row: SiteDailyRow;
  busy: boolean;
  label: string;
  onChange: (claim: boolean) => void;
}

/** The second box, under an opted-in character. Its accessible name carries the
 * character's name, so two characters' boxes are told apart. */
function ClaimChoice({ row, busy, label, onChange }: ClaimChoiceProps) {
  return (
    <label className="check site-daily__claim">
      <input
        type="checkbox"
        checked={row.claim === true}
        // Turning it OFF stays possible with a key that stopped working.
        disabled={busy || (!row.usable && row.claim !== true)}
        aria-label={`${label}: ${row.name}`}
        onChange={(e) => onChange(e.target.checked)}
      />{' '}
      {label}
    </label>
  );
}
