import { useT } from '../../lib/i18n';
import {
  type Mission,
  type Truck,
  isWorthPlundering,
  isWorthTaking,
  sortMissions,
  useMissions,
  useStations,
  useTrucks,
  withRoute,
} from './hunt';
import { type TreasureSite, siteIsStanding, useTreasureSites } from './sites';

export interface HuntData {
  /** Trucks worth a march, every server's, each with its road as far as the route gives it. */
  worth: Truck[];
  /** Missions on this server worth plundering now: paying books, finished,
   * still standing, steals left, seen in the last MISSION_FRESH_HOURS.
   * Freshest sighting first. */
  open: Mission[];
  /** Large Treasure Spots on this server: lanterns still hiding one, and spots
   * already open (0315). */
  treasure: TreasureSite[];
  loading: boolean;
  trucksLoaded: boolean;
  missionsLoaded: boolean;
  treasureLoaded: boolean;
  errors: string[];
}

/** The two queries behind the trucks and plunder layers, reduced to what is
 * worth a march right now. The rules live in hunt.ts; this only runs them on
 * what was fetched. */
export function useHuntData(serverId: number): HuntData {
  const t = useT();
  const trucks = useTrucks();
  const stations = useStations();
  const missions = useMissions(serverId);
  const sites = useTreasureSites(serverId);
  const now = new Date();
  const known = stations.data ?? new Map();
  return {
    worth: (trucks.data ?? [])
      .map((truck) => withRoute(truck, known))
      .filter((truck) => isWorthTaking(truck, now)),
    open: sortMissions((missions.data ?? []).filter((mission) => isWorthPlundering(mission, now))),
    treasure: (sites.data ?? []).filter((site) => siteIsStanding(site, now)),
    loading: trucks.isPending || missions.isPending,
    trucksLoaded: trucks.data !== undefined,
    missionsLoaded: missions.data !== undefined,
    treasureLoaded: sites.data !== undefined,
    errors: [
      trucks.error
        ? t('Could not load trucks: {message}', { message: (trucks.error as Error).message })
        : null,
      missions.error
        ? t('Could not load missions: {message}', { message: (missions.error as Error).message })
        : null,
      sites.error
        ? t('Could not load treasure spots: {message}', { message: (sites.error as Error).message })
        : null,
    ].filter((message): message is string => message !== null),
  };
}
