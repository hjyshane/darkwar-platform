import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { TERMS } from '../../lib/terms';
import { useActiveAlliance, useMyAlliances } from '../../lib/useMyAlliances';
import { type Arrival, AtlasPage } from './AtlasPage';
import { MapLoadError } from './MapLoadError';
import { defaultMapServer, useScannedServers } from './mapLocations';

/** The map, one server at a time: where every swept base is, coloured by
 * alliance, with the trucks and plunder missions worth a march on top.
 *
 * The server list is what has been SWEPT, not what exists — a server nobody has
 * visited has no answer and should not offer an empty map that looks like
 * "nobody is there".
 */
export function MapPage({ serverId }: { serverId: number | null }) {
  const t = useT();
  const { data: servers, isPending, error, refetch } = useScannedServers();
  // Settled either way: `isPending` is true again while a failed read is asked
  // again, which took the map away and mounted it anew every time.
  const { isFetched: alliancesAsked } = useMyAlliances();
  const { active: viewing } = useActiveAlliance();
  const [chosen, setChosen] = useState<number | null>(serverId);
  // A base picked from the every-map search: the map it is on opens on it.
  const [arrival, setArrival] = useState<Arrival | null>(null);

  // The address wins on first paint; after that the tabs do. With neither,
  // the viewed alliance's server (defaultMapServer), so switching alliance in
  // the header moves the map with it.
  const active = chosen ?? serverId ?? defaultMapServer(servers ?? [], viewing?.server_id ?? null);

  // Without an address, wait for the alliance: opening the newest sweep first
  // and then jumping would ask for a map nobody wanted.
  if (isPending || (chosen === null && serverId === null && !alliancesAsked)) {
    return <p className="empty loading">{t('Loading…')}</p>;
  }
  if (error) {
    return <MapLoadError error={error} onRetry={() => void refetch()} />;
  }
  if (!servers || servers.length === 0 || active === null) {
    return (
      <section aria-labelledby="map-heading">
        <h2 id="map-heading">{TERMS.map}</h2>
        <p className="empty">
          {t(
            'No server has been swept yet. A position exists only where the collector has been pointed, so a server has to be visited before anyone on it has one.',
          )}
        </p>
      </section>
    );
  }

  // The dropdown reads in number order; the default above stays the newest sweep.
  const ordered = [...servers].sort((a, b) => a.serverId - b.serverId);

  return (
    <section aria-labelledby="map-heading" className="map-screen">
      <h2 className="visually-hidden" id="map-heading">
        {TERMS.map}
      </h2>
      <AtlasPage
        arrival={arrival?.serverId === active ? arrival : null}
        key={active}
        onElsewhere={(found) => {
          setArrival(found);
          setChosen(found.serverId);
        }}
        onServer={(id) => {
          setArrival(null);
          setChosen(id);
        }}
        serverId={active}
        servers={ordered}
      />
    </section>
  );
}
