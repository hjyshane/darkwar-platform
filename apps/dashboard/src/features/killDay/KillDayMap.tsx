import { useMemo } from 'react';
import { useT } from '../../lib/i18n';
import { AtlasMap } from '../map/AtlasMap';
import { PannableMap } from '../map/PannableMap';
import { type RadarRow, radarAtlas } from './killDay';

/** The rows the filters left, on the opponent's map: the server map's own drawing,
 * with the alliance we face in the colour ours has there. */
export function KillDayMap({
  rows,
  serverId,
  picked,
  shieldMode,
  onPick,
}: {
  rows: readonly RadarRow[];
  serverId: number;
  picked: string | null;
  /** A shield filter is on: how long ago each was seen shielded shows from further out, as there. */
  shieldMode: boolean;
  onPick: (gameUid: string) => void;
}) {
  const t = useT();
  // One that jumped to us has no place on this map.
  const here = useMemo(
    () => rows.filter((row) => row.base.serverId === serverId),
    [rows, serverId],
  );
  const { atlas, rival } = useMemo(() => radarAtlas(here), [here]);
  const at = here.findIndex((row) => row.gameUid === picked);
  const away = rows.length - here.length;
  return (
    <div className="kill-day__map">
      <PannableMap focus={null}>
        <AtlasMap
          atlas={atlas}
          lit={null}
          onSelect={(base) => {
            const row = here[base.gameUid];
            if (row) onPick(row.gameUid);
          }}
          oursIndex={rival}
          selectedUid={at < 0 ? null : at}
          shieldMode={shieldMode}
        />
      </PannableMap>
      <p className="subtle">
        {t('Tap a base to see it below the map.')}
        {rival >= 0 && (
          <>
            {' · '}
            <span aria-hidden="true" className="kill-day__key" /> {t('Duel opponent')}
          </>
        )}
        {away > 0 &&
          ` · ${t('{count} have jumped to another map and are only in the list.', { count: away })}`}
      </p>
    </div>
  );
}
