import { useQuery } from '@tanstack/react-query';
import { FavouriteButton } from '../../components/FavouriteButton';
import { StatTile } from '../../components/StatTile';
import { useT } from '../../lib/i18n';
import { supabase } from '../../lib/supabase';
import { TERMS } from '../../lib/terms';
import { useFavourites } from '../../lib/useFavourites';
import { latestBatch } from '../crossRankings/latestBatch';
import { type AllianceRankingRow, AllianceRankingTable } from '../rankings/AllianceRankingTable';
import { type ServerPlayerRow, ServerPlayerTable } from './ServerPlayerTable';
import { serverStrip } from './strip';

interface ServerData {
  alliances: AllianceRankingRow[];
  players: ServerPlayerRow[];
}

/** One server's alliances and players.
 *
 * Both queries filter on `server_id`, which is the SUBJECT's server, not
 * the collector's — a server.rank response observed from 580 carries
 * players from all eight, and this page is about who belongs to a server
 * rather than where we happened to be standing when we saw them.
 */
async function fetchServer(serverId: number): Promise<ServerData> {
  const [alliances, players] = await Promise.all([
    // The same view the ranking uses (0035). Deduping in the browser meant
    // the answer depended on how many snapshots came back, which is a
    // strange thing for "which alliances are on this server" to depend on.
    supabase
      .from('alliance_latest')
      .select(
        'snapshot_id, alliance_id, external_id, server_id, rank, name, code, power, member_count, captured_at',
      )
      .eq('server_id', serverId)
      .order('power', { ascending: false, nullsFirst: false }),
    supabase
      .from('player_snapshots')
      .select('snapshot_id, player_id, rank, name, game_uid, server_id, power, kills, captured_at')
      .eq('server_id', serverId)
      .order('captured_at', { ascending: false })
      .order('rank', { ascending: true, nullsFirst: false })
      .limit(300),
  ]);
  if (alliances.error) {
    throw new Error(`server alliances query failed: ${alliances.error.message}`);
  }
  if (players.error) {
    throw new Error(`server players query failed: ${players.error.message}`);
  }
  // Postgres cannot promise a view's columns are non-null, so the generated
  // type widens every one. The underlying columns are the snapshot table's
  // and their nullability has not changed — the same cast RankingsPanel makes.
  return {
    alliances: alliances.data as AllianceRankingRow[],
    // One capture produces many rows sharing a captured_at; the board as
    // last seen is the newest of those batches.
    players: latestBatch(players.data),
  };
}

export function ServerPage({ serverId }: { serverId: number }) {
  const t = useT();
  const { data, error, isPending } = useQuery({
    queryKey: ['server', serverId],
    queryFn: () => fetchServer(serverId),
  });
  const { signedIn, isFavourite, toggle } = useFavourites();

  return (
    <main className="server-screen">
      <section aria-labelledby="server-heading" className="entity">
        <header className="entity-head">
          <span aria-hidden="true" className="entity-mark">
            {serverId}
          </span>
          <div>
            <h2 id="server-heading">
              {signedIn && (
                <FavouriteButton
                  id={serverId}
                  isFavourite={isFavourite('server', serverId)}
                  kind="server"
                  label={t('server {server}', { server: serverId })}
                  onToggle={toggle}
                />
              )}
              {t('Server {server}', { server: serverId })}
            </h2>
            <p className="entity-meta">
              <a href="#/cross-server">← {t(TERMS.crossServerRanking)}</a>
            </p>
          </div>
        </header>
        {data && (
          <div className="strip">
            {serverStrip(data.alliances, data.players, t).map((cell, index) => (
              <StatTile
                hero={index === 0}
                key={cell.label}
                label={cell.label}
                note={cell.note}
                value={cell.value}
              />
            ))}
          </div>
        )}
        {isPending && <p className="empty loading">{t('Loading…')}</p>}
        {error && (
          <p className="error" role="alert">
            {t('Could not load server {server}: {error}', {
              server: serverId,
              error: error.message,
            })}
          </p>
        )}
      </section>

      {data && (
        <>
          <section aria-labelledby="server-alliances-heading">
            <h2 id="server-alliances-heading">{t(TERMS.allianceRanking)}</h2>
            {data.alliances.length === 0 ? (
              <p className="empty">
                {t('No alliance seen on server {server} yet.', { server: serverId })}
              </p>
            ) : (
              <AllianceRankingTable rows={data.alliances} />
            )}
          </section>
          <section aria-labelledby="server-players-heading">
            <h2 id="server-players-heading">{t(TERMS.members)}</h2>
            <ServerPlayerTable rows={data.players} serverId={serverId} />
          </section>
        </>
      )}
    </main>
  );
}
