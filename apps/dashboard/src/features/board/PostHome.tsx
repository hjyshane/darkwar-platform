// Which alliance a post that has no row yet belongs to.
import { useQueryClient } from '@tanstack/react-query';
import { useState, useSyncExternalStore } from 'react';
import {
  getActiveAlliance,
  setActiveAlliance,
  subscribeActiveAlliance,
} from '../../lib/activeAlliance';
import { useT } from '../../lib/i18n';
import { useMyAlliances } from '../../lib/useMyAlliances';

export interface PostHome {
  /** Where a new post is saved. Null leaves it to the database (0194): no
   * alliance has been chosen, or not one this account may view. */
  allianceId: string | null;
  /** The alliance on screen, when it is not the one the post was started in:
   * the post is not saved until the writer says where it goes. */
  viewing: string | null;
  /** Make it a post of the alliance on screen. */
  moveHere: () => void;
}

/** A new post stays with the alliance it was started in. Its category and its
 * Discord rooms are that alliance's, and the header may move on while the words
 * stay. One with nothing typed yet follows the header; one that has a row is
 * held by row-level security instead. */
export function usePostHome(isNew: boolean, dirty: boolean): PostHome {
  const viewed = useSyncExternalStore(subscribeActiveAlliance, getActiveAlliance, () => null);
  const [home, setHome] = useState(viewed);
  // From none to one is the choice loading, not a switch.
  if (viewed !== null && viewed !== home && (home === null || !isNew || !dirty)) {
    setHome(viewed);
  }
  // A host pinned to one alliance names it for every account, and the database
  // goes by the account's own instead (0193): a row naming it would be refused.
  const { data: alliances } = useMyAlliances();
  const mine = alliances?.some((a) => a.alliance_id === home) ?? false;
  return {
    allianceId: mine ? home : null,
    viewing: isNew && dirty && home !== null && viewed !== home ? viewed : null,
    moveHere: () => setHome(viewed),
  };
}

/** Over the editor of a new post whose alliance is not the one on screen. */
export function PostHomeNotice({ home, onMove }: { home: PostHome; onMove: () => void }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { data: alliances } = useMyAlliances();
  if (home.viewing === null) return null;

  const codeOf = (id: string | null) => {
    const found = alliances?.find((a) => a.alliance_id === id);
    return found && (found.code || found.name);
  };
  // Not on the list: an alliance this account can no longer view.
  const started = codeOf(home.allianceId);
  const viewing = codeOf(home.viewing) ?? t('another alliance');
  return (
    <div className="hive-conflict" role="alert">
      <p>
        {t(
          'You started this post in {home}, but you are now viewing {alliance}. Choose where it goes before you save it; your text is still here.',
          { home: started ?? t('another alliance'), alliance: viewing },
        )}
      </p>
      <p>{t('Moving it clears its category and Discord channels.')}</p>
      <p>
        {started !== undefined && (
          <button
            onClick={() => {
              // As the switch in the header, less its question: nothing is lost.
              setActiveAlliance(home.allianceId);
              void queryClient.invalidateQueries();
            }}
            type="button"
          >
            {t('Go back to {alliance}', { alliance: started })}
          </button>
        )}{' '}
        <button onClick={onMove} type="button">
          {t('Move it to {alliance}', { alliance: viewing })}
        </button>
      </p>
    </div>
  );
}
