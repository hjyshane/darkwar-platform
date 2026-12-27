import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useT } from '../../lib/i18n';
import { StoreQr } from './GiftKeyQr';
import { type AddedCharacter, addSource } from './addSource';

/** Put another of your characters on this account by scanning the login QR with
 * it (0458). The list in PlayerClaimForm stays closed after the first one
 * (owner, 2026-09-29) because picking a name proves nothing; a scan does. */
export function AddCharacter() {
  const t = useT();
  const client = useQueryClient();
  const source = useMemo(() => addSource(t), [t]);
  const [added, setAdded] = useState<AddedCharacter | null>(null);

  function done(character: AddedCharacter) {
    setAdded(character);
    // Everything on this page lists the account's characters.
    void client.invalidateQueries();
  }

  return (
    <>
      <StoreQr
        source={source}
        onDone={done}
        startLabel={t('Show the login QR')}
        purpose="add"
        intro={
          <p>
            {t(
              'Scan the QR in Dark War with another character of yours and it joins this account: its Gift Center key, daily rewards and alerts are then all here. It has to be on the roster of one of our alliances.',
            )}
          </p>
        }
      />
      {added && (
        <output className="note">
          {added.already
            ? t('{name} is already on this account.', { name: added.name })
            : t('Added {name} to this account.', { name: added.name })}
        </output>
      )}
    </>
  );
}
