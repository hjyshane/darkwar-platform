import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ChartFlow } from '../../components/ChartFlow';
import { FavouriteButton } from '../../components/FavouriteButton';
import { FreshnessBadge } from '../../components/FreshnessBadge';
import { StatTile } from '../../components/StatTile';
import { isViewedAlliance } from '../../lib/activeAlliance';
import { useRecordActivity } from '../../lib/activity';
import { leagueText } from '../../lib/arenaLeague';
import { rich, useT } from '../../lib/i18n';
import { supabase } from '../../lib/supabase';
import { TERMS } from '../../lib/terms';
import { useFavourites } from '../../lib/useFavourites';
import { useSession } from '../../lib/useSession';
import { LineupCell } from '../arena/LineupCell';
import { LineupLegend } from '../arena/LineupLegend';
import { fetchLineups } from '../arena/lineups';
import { MemberPeriodPicker } from '../roster/MemberPeriodPicker';
import { periodFailureNote, useMemberRankPeriod } from '../roster/periodRanks';
import { PetsSummary, SquadsSummary, VehicleSummary, useAccountState } from './AccountSummary';
import { ComponentTrend } from './ComponentTrend';
import { LoadFailure } from './LoadFailure';
import { MemberHistory } from './MemberHistory';
import {
  PlayerLocationMap,
  PlayerLocationNote,
  useMapDisclosure,
  usePlayerHasLocation,
} from './PlayerLocationTile';
import { PlayerTrend } from './PlayerTrend';
import { ProfileHeader } from './ProfileHeader';
import { ServerHistory } from './ServerHistory';
import type { BoardRow } from './composition';
import {
  type PlayerArenaEntry,
  growthNote,
  growthTone,
  newestPerLeague,
  percent,
} from './playerArena';
import { fetchServerMoves, serverPath } from './serverPath';
import { type HeaderSource, useProfileHeader } from './useProfileHeader';

/** One player, gathered from every table that knows something about them.
 *
 * Small separate queries rather than one embedded select. They sit behind
 * different boundaries — players, component power and the arena board are
 * world-readable; contribution, presence, rank and growth are member-only —
 * and a single embed would fail the whole page for a logged-out reader
 * instead of returning the public part. That is the same reason RosterPanel
 * splits its three.
 *
 * Two different "you cannot see this" are in play and must not be confused:
 *
 *   - **RLS** decides whether a READER may see a member-only figure. A
 *     logged-out reader gets nothing and the block says so.
 *   - **is_own** decides whether the figure APPLIES to this player at all.
 *     Donation and duel scores are our alliance's; for someone in another
 *     alliance they do not exist, and offering to sign in would promise
 *     something signing in cannot deliver.
 *
 * So the alliance blocks are gated on is_own, and the sign-in hint lives
 * inside them.
 *
 * Past names come from player_names, which is the reason that table exists:
 * a name is not an identity here, and someone looking for a player who
 * renamed has nothing else to go on.
 */
interface PlayerDetail {
  /** What they are paying for — null for every reader below officer, because the
   * row was filtered away rather than the query refused (0092). Null means "not
   * for you"; the fields inside it mean "we looked". */
  subscription: {
    month_card_expires_at: string | null;
    vip_level: number | null;
    vip_expires_at: string | null;
    svip_level: number | null;
  } | null;
  playerId: string;
  gameUid: number;
  name: string | null;
  serverId: number;
  allianceId: string | null;
  allianceName: string | null;
  allianceCode: string | null;
  /** Whether this player is in OUR alliance, which decides whether the
   * alliance-internal blocks are on this page at all. Not a permission —
   * RLS decides that — but the difference between "you cannot see this"
   * and "this does not apply to them". */
  isOwnAlliance: boolean;
  hqLevel: number | null;
  power: number | null;
  kills: number | null;
  lastSeenAt: string | null;
  onlineState: string | null;
  offlineSince: string | null;
  observedAt: string | null;
  contributions: Record<string, number | null> | null;
  rank: { assigned: string | null; computed: string | null; score: number | null } | null;
  growth: {
    growth1d: number | null;
    growth7d: number | null;
    power1dAt: string | null;
    power7dAt: string | null;
  } | null;
  /** Growth against the previous reading, whatever interval that was.
   *
   * The 1d/7d figures above are measured from a fixed 02:05 UTC baseline
   * (0055), which suits our own members because they are captured on a
   * schedule. Anyone else is seen only when somebody opens their profile, so
   * both of those are null and the page showed dashes for a player we have
   * two readings of. */
  recentGrowth: {
    growthSinceLast: number | null;
    powerPrev: number | null;
    powerPrevAt: string | null;
    powerAt: string | null;
  } | null;
  componentPower: { metric: string; power: number | null; rank: number | null }[];
  /** Every component reading, newest first: the header's composition takes
   * its value from the newest row and its rank from the newest RANKED row,
   * which the one-per-metric list above has already thrown away. */
  boardRows: BoardRow[];
  arena: PlayerArenaEntry[];
  pastNames: { name: string; lastSeenAt: string }[];
  /** Why each part could not be read; null for a part that was, or that this
   * reader is simply not let into. Without it a failed read is
   * indistinguishable from an answer: "no alliance", "never seen online". */
  failures: Record<PagePart, string | null>;
}

type PagePart =
  | 'alliance'
  | 'presence'
  | 'contributions'
  | 'component'
  | 'names'
  | 'rank'
  | 'growth'
  | 'recent'
  | 'subscription';

/** What a query's error says about the page: the message, or null when there is
 * nothing to report. 42501 is the gate turning a reader away, not a failure:
 * the member-only blocks already have their own words for that. */
function failureOf({ error }: { error: { message: string; code?: string } | null }): string | null {
  return error === null || error.code === '42501' ? null : error.message || 'unknown error';
}

async function fetchPlayerArena(playerId: string): Promise<PlayerArenaEntry[]> {
  const { data: entries, error } = await supabase
    .from('arena_entries')
    .select('snapshot_id, arena_snapshot_id, rank, score, defense_power')
    .eq('player_id', playerId)
    .order('captured_at', { ascending: false })
    .limit(50);
  if (error) {
    throw new Error(`arena entry query failed: ${error.message}`);
  }
  if (entries.length === 0) {
    return [];
  }

  // Two queries and a client-side reduction rather than an embed: the page's
  // whole shape is "several small queries behind different boundaries", and
  // an embed on arena_entries -> arena_snapshots would be one more place for
  // PGRST201 to appear the day a second relationship is added.
  const { data: boards, error: boardError } = await supabase
    .from('arena_snapshots')
    .select('snapshot_id, league, week_start, captured_at')
    .in('snapshot_id', [...new Set(entries.map((entry) => entry.arena_snapshot_id))]);
  if (boardError) {
    throw new Error(`arena board query failed: ${boardError.message}`);
  }

  const chosen = newestPerLeague(entries, boards);
  const lineups = await fetchLineups(chosen.map((entry) => entry.entryId));
  return chosen.map((entry) => ({ ...entry, lineup: lineups.get(entry.entryId) ?? [] }));
}

async function fetchPlayer(playerId: string): Promise<PlayerDetail | null> {
  const { data: player, error } = await supabase
    .from('players')
    .select(
      'player_id, game_uid, current_name, server_id, current_alliance_id, hq_level, power, kills, last_seen_at',
    )
    .eq('player_id', playerId)
    .maybeSingle();
  if (error) {
    throw new Error(`player query failed: ${error.message}`);
  }
  if (player === null) {
    return null;
  }

  const [
    alliance,
    presence,
    contributions,
    component,
    names,
    rank,
    growth,
    recent,
    subscription,
    arena,
  ] = await Promise.all([
    player.current_alliance_id
      ? supabase
          .from('alliances')
          .select('alliance_id, current_name, current_code, is_own')
          .eq('alliance_id', player.current_alliance_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    supabase
      .from('player_presence')
      .select('online_state, offline_since, observed_at')
      .eq('player_id', playerId)
      .maybeSingle(),
    supabase
      .from('player_contributions')
      .select(
        'daily_donation_score, weekly_donation_score, duel_daily_score, duel_weekly_score, duel_round_score',
      )
      .eq('player_id', playerId)
      .maybeSingle(),
    supabase
      .from('player_component_power_snapshots')
      .select('metric, power, rank, captured_at')
      .eq('player_id', playerId)
      .order('captured_at', { ascending: false }),
    supabase
      .from('player_names')
      .select('name, last_seen_at')
      .eq('player_id', playerId)
      .order('last_seen_at', { ascending: false }),
    // Member-only, and a logged-out reader must still get the rest of the
    // page. The roster treats 42501 the same way, for the same reason.
    supabase
      .from('player_current_rank')
      .select('assigned_rank, computed_tier, rank_score')
      .eq('player_id', playerId)
      .maybeSingle(),
    supabase
      .from('player_power_growth')
      .select('growth_1d, growth_7d, power_1d_at, power_7d_at')
      .eq('player_id', playerId)
      .maybeSingle(),
    // The fallback the fixed baselines cannot provide (0069). Fetched for
    // everyone rather than only when the others are null: it is one row,
    // and branching the query on the result of another query would make
    // this page two round trips deep for no benefit.
    supabase
      .from('player_growth_recent')
      .select('growth_since_last, power_prev, power_prev_at, power_at')
      .eq('player_id', playerId)
      .maybeSingle(),
    // Officer and above. A member's request comes back with no row rather than
    // an error (0092), so this needs no special handling — `subscription.data`
    // is simply null for them and the tiles below never render.
    supabase
      .from('player_subscriptions')
      .select('month_card_expires_at, vip_level, vip_expires_at, svip_level')
      .eq('player_id', playerId)
      .maybeSingle(),
    fetchPlayerArena(playerId),
  ]);

  // One row per board, newest first — keep the first sighting of each.
  const seen = new Set<string>();
  const componentPower = (component.data ?? [])
    .filter((row) => (seen.has(row.metric) ? false : seen.add(row.metric)))
    .map((row) => ({ metric: row.metric, power: row.power, rank: row.rank }));

  return {
    // Null for every reader below officer, because the row was filtered away
    // rather than the query refused (0092). The tiles are absent rather than
    // dashed: a dash would say "no pass", which is a different claim.
    subscription: subscription.data ?? null,
    playerId: player.player_id,
    gameUid: player.game_uid,
    name: player.current_name,
    serverId: player.server_id,
    allianceId: alliance.data?.alliance_id ?? null,
    allianceName: alliance.data?.current_name ?? null,
    allianceCode: alliance.data?.current_code ?? null,
    isOwnAlliance: isViewedAlliance(alliance.data?.alliance_id, alliance.data?.is_own ?? false),
    hqLevel: player.hq_level,
    power: player.power,
    kills: player.kills,
    lastSeenAt: player.last_seen_at,
    onlineState: presence.data?.online_state ?? null,
    offlineSince: presence.data?.offline_since ?? null,
    observedAt: presence.data?.observed_at ?? null,
    contributions: contributions.data ?? null,
    rank: rank.data
      ? {
          assigned: rank.data.assigned_rank,
          computed: rank.data.computed_tier,
          score: rank.data.rank_score,
        }
      : null,
    growth: growth.data
      ? {
          growth1d: growth.data.growth_1d,
          growth7d: growth.data.growth_7d,
          power1dAt: growth.data.power_1d_at,
          power7dAt: growth.data.power_7d_at,
        }
      : null,
    recentGrowth: recent.data
      ? {
          growthSinceLast: recent.data.growth_since_last,
          powerPrev: recent.data.power_prev,
          powerPrevAt: recent.data.power_prev_at,
          powerAt: recent.data.power_at,
        }
      : null,
    componentPower,
    boardRows: (component.data ?? []).map((row) => ({
      metric: row.metric,
      power: row.power,
      rank: row.rank,
      captured_at: row.captured_at,
    })),
    arena,
    pastNames: (names.data ?? [])
      .filter((row) => row.name !== player.current_name)
      .map((row) => ({ name: row.name, lastSeenAt: row.last_seen_at })),
    failures: {
      alliance: failureOf(alliance),
      presence: failureOf(presence),
      contributions: failureOf(contributions),
      component: failureOf(component),
      names: failureOf(names),
      rank: failureOf(rank),
      growth: failureOf(growth),
      recent: failureOf(recent),
      subscription: failureOf(subscription),
    },
  };
}

/** What the header reads off the player row.
 *
 * `powerAt` is when the newest power reading was taken, which is what the
 * data light dates. `player_growth_recent` knows it; without a row there the
 * player's own last-seen time stands in, and only when a power exists to date. */
function headerSource(data: PlayerDetail): HeaderSource {
  return {
    serverId: data.serverId,
    hqLevel: data.hqLevel,
    power: data.power,
    kills: data.kills,
    isOwnAlliance: data.isOwnAlliance,
    onlineState: data.onlineState,
    offlineSince: data.offlineSince,
    observedAt: data.observedAt,
    presenceError: data.failures.presence,
    powerAt: data.recentGrowth?.powerAt ?? (data.power === null ? null : data.lastSeenAt),
    allianceId: data.allianceId,
    boardRows: data.boardRows,
    arena: data.arena,
  };
}

const plain = new Intl.NumberFormat('ko-KR');

function num(value: number | null | undefined): string | null {
  return value === null || value === undefined ? null : plain.format(value);
}

// FR-UI-008 again: `?? 0` inside a formatter is the easy way to turn "never
// observed" into a confident zero, and it reads as harmless every time.
//
// Exact, not compact. The overview compacts because it is showing a total
// across a hundred members and the magnitude is the message; here the number
// IS the subject, and 1,009,489,473 rendered as "1G" throws away the part
// someone came to this page to read.

const CONTRIBUTION_LABELS: [string, string][] = [
  ['daily_donation_score', TERMS.dailyDonation],
  ['weekly_donation_score', TERMS.weeklyDonation],
  ['duel_daily_score', TERMS.duelDaily],
  ['duel_weekly_score', TERMS.duelWeekly],
  ['duel_round_score', TERMS.duelRound],
];

/** The hero and pet boards by their stored names, as this page writes them.
 * English keys: a metric that is not here shows its own name. */
export const BOARD_LABELS: readonly string[] = [
  'hero power total',
  'pet power total',
  'hero power best',
  'pet power best',
  'migrate power',
  'building power',
  'science power',
  'army power',
  'mod car power',
];

type View =
  | 'growth'
  | 'heroes'
  | 'arena'
  | 'alliance'
  | 'names'
  | 'servers'
  | 'squads'
  | 'vehicle'
  | 'pets';

export function PlayerPage({ playerId, now }: { playerId: string; now?: Date }) {
  const t = useT();
  const [chosen, setChosen] = useState<View>('growth');
  // The player board, for the activity score (0114). Once a day regardless of
  // how many players are opened — the point is that somebody looked at the
  // roster's detail today, not how far they browsed.
  useRecordActivity('rank_player');
  const { signedIn, isFavourite, toggle } = useFavourites();
  const { data, error, isPending } = useQuery({
    queryKey: ['player', playerId],
    queryFn: () => fetchPlayer(playerId),
  });
  // Above the early returns because hooks cannot be conditional, and keyed on
  // the prop rather than on `data` for the same reason. The toggle is only
  // handed to the tile when there is somewhere to show, so the coordinate
  // does not become a button that opens an empty map.
  const map = useMapDisclosure();
  const hasLocation = usePlayerHasLocation(playerId, now);
  // The character's own login (owner or admin only, 0205): squads, vehicle
  // and pets. Nobody else gets a row, and so no tabs.
  const account = useAccountState(playerId, signedIn);
  // The header's own facts (rank with neighbours, the retention window, the
  // roster tenure). Above the early returns for the same reason as the rest.
  const header = useProfileHeader(playerId, data ? headerSource(data) : null, now);
  // Every server they have stood on (0320). Its own query so a failure here
  // costs the Servers tab, not the page.
  const moves = useQuery({
    queryKey: ['player', playerId, 'server-moves'],
    queryFn: () => fetchServerMoves(playerId),
  });
  // Which rank period the Standing tiles show: the newest FINISHED one unless
  // picked (2026-12-02). `player_current_rank` above follows the newest BUILT
  // period (0281), which is the running one as soon as anybody presses Rank
  // Rebuild; it stays as the fallback for a reader who cannot pick. Shares
  // its queries with the Members tab, so one of the two pages pays for them.
  const { data: session } = useSession();
  const [rankChoice, setRankChoice] = useState<string | null>(null);
  const rankPeriod = useMemberRankPeriod(
    rankChoice,
    session === undefined ? undefined : session.role !== 'viewer',
  );

  if (isPending) {
    return (
      <main>
        <p className="empty loading">{t('Loading…')}</p>
      </main>
    );
  }
  if (error) {
    return (
      <main>
        <p className="error">{t('Could not load the player: {error}', { error: error.message })}</p>
      </main>
    );
  }
  if (data === null || data === undefined || header === null) {
    // Not "no data yet": the address named a player we have never observed,
    // which is a different thing and a plain 404 rather than a hint to go
    // and capture something.
    return (
      <main>
        <p className="empty">{t('No player with that id. It may never have been observed.')}</p>
      </main>
    );
  }

  const label = data.name ?? `UID ${data.gameUid}`;
  // The chosen period's answer for this member, once it is in hand; until
  // then (or for a reader who cannot pick) the newest-built one from the page.
  const periodRank =
    rankPeriod.unavailable || rankPeriod.ranks === undefined
      ? null
      : (rankPeriod.ranks.find((row) => row.player_id === data.playerId) ?? {
          tier: null,
          activity_score: null,
        });
  const shownTier = periodRank === null ? (data.rank?.computed ?? null) : periodRank.tier;
  const shownScore = periodRank === null ? (data.rank?.score ?? null) : periodRank.activity_score;
  const { failures } = data;
  // An officer's section, so an officer's failure: anybody else has no such
  // section to be missing.
  const subscriptionError =
    session?.role === 'officer' || session?.role === 'admin' ? failures.subscription : null;
  // The fallback tile stands in only when neither fixed baseline answered.
  const needsRecent = data.growth?.growth1d == null && data.growth?.growth7d == null;
  const standingErrors = [failures.rank, failures.growth, needsRecent ? failures.recent : null];
  const path = serverPath(moves.data ?? [], data.serverId);
  // One tab per block, so the page is the header and one thing rather than
  // a scroll through all of them (user 2026-10-05). A tab with nothing to
  // show is not offered; one that could not be read is, and says so.
  const views: { view: View; label: string }[] = [
    { view: 'growth', label: t('Growth') },
    ...(account.data
      ? [
          { view: 'squads' as const, label: t('Squads') },
          { view: 'vehicle' as const, label: t('Vehicle') },
          { view: 'pets' as const, label: t('Pets') },
        ]
      : []),
    ...(data.componentPower.length > 0 || failures.component !== null
      ? [{ view: 'heroes' as const, label: t('Heroes and pets') }]
      : []),
    ...(data.arena.length > 0 ? [{ view: 'arena' as const, label: t(TERMS.arena) }] : []),
    ...(data.isOwnAlliance ? [{ view: 'alliance' as const, label: t('In the alliance') }] : []),
    ...(data.pastNames.length > 0 || failures.names !== null
      ? [{ view: 'names' as const, label: t('Also known as') }]
      : []),
    // Only for somebody who has moved: everyone else's single server is in the header.
    ...(path.moved ? [{ view: 'servers' as const, label: t('Servers') }] : []),
  ];
  const view = views.some((entry) => entry.view === chosen) ? chosen : 'growth';
  return (
    <main className="player-screen">
      <ProfileHeader
        alliance={
          data.allianceId
            ? { id: data.allianceId, code: data.allianceCode, name: data.allianceName }
            : null
        }
        failures={{
          alliance: failures.alliance,
          presence: failures.presence,
          composition: failures.component,
        }}
        favourite={
          signedIn && (
            <FavouriteButton
              id={data.playerId}
              isFavourite={isFavourite('player', data.playerId)}
              kind="player"
              label={label}
              onToggle={toggle}
            />
          )
        }
        gameUid={data.gameUid}
        homeServerId={path.moved ? path.homeServerId : undefined}
        hqLevel={data.hqLevel}
        lastSeenAt={data.lastSeenAt}
        mapOpen={map.open}
        mapSlot={
          map.open && (
            <>
              <PlayerLocationNote now={now} playerId={data.playerId} />
              <PlayerLocationMap now={now} playerId={data.playerId} />
            </>
          )
        }
        model={header}
        name={label}
        now={now}
        onShowArena={data.arena.length > 0 ? () => setChosen('arena') : undefined}
        // Only when there is somewhere to show, so the coordinate does not
        // become a button that opens an empty map.
        onShowServers={path.moved ? () => setChosen('servers') : undefined}
        onToggleMap={hasLocation ? map.toggle : undefined}
        serverId={data.serverId}
      />

      {/* Alliance-internal blocks, and only for our own members.
       *
       * RLS is what stops an outsider READING these; this decides whether
       * they belong on the page at all. Rendering "sign in to see donation"
       * on a player from another alliance promises something signing in
       * would not deliver — those figures do not exist for them, and never
       * will. */}
      <nav aria-label={t('Player views')} className="tabs subtabs" data-tour="player-views">
        {views.map((entry) => (
          <button
            aria-current={entry.view === view ? 'page' : undefined}
            className="tab"
            key={entry.view}
            onClick={() => setChosen(entry.view)}
            type="button"
          >
            {entry.label}
          </button>
        ))}
      </nav>

      {view === 'alliance' && data.isOwnAlliance && (
        <>
          <section aria-labelledby="player-contribution">
            <h2 id="player-contribution">{t('Contribution')}</h2>
            {failures.contributions !== null ? (
              <LoadFailure errors={[failures.contributions]} />
            ) : data.contributions === null ? (
              <p className="empty">
                {rich(t('Donation and duel figures are alliance-only. {signin} to see them.'), {
                  signin: <a href="#/login">{t('Sign in')}</a>,
                })}
              </p>
            ) : (
              <div className="stats">
                {CONTRIBUTION_LABELS.map(([key, text]) => (
                  <StatTile key={key} label={t(text)} value={num(data.contributions?.[key])} />
                ))}
              </div>
            )}
          </section>

          <section aria-labelledby="player-history">
            <h2 id="player-history">{t('Roster history')}</h2>
            {/* Own-or-officer (0066), which is narrower than everything else
                on this page. The component says which of the three empty
                cases applies rather than leaving a bare table. */}
            <MemberHistory now={now} playerId={data.playerId} />
          </section>

          {subscriptionError !== null && (
            <section aria-labelledby="player-subscriptions">
              <h2 id="player-subscriptions">{t('Subscriptions')}</h2>
              <LoadFailure errors={[subscriptionError]} />
            </section>
          )}

          {data.subscription !== null && (
            <section aria-labelledby="player-subscriptions">
              <h2 id="player-subscriptions">{t('Subscriptions')}</h2>
              {/* Officers and admins only, and the section is simply not here for
                  anybody else — the query returned them no row. The game reports
                  the monthly pass and the VIP ladder and nothing else about
                  spending; there is no weekly card or battle pass field to show. */}
              <div className="stats">
                <StatTile
                  label={t('Monthly pass')}
                  note={
                    data.subscription.month_card_expires_at === null
                      ? undefined
                      : t('until {time}', {
                          time: data.subscription.month_card_expires_at.slice(0, 10),
                        })
                  }
                  value={data.subscription.month_card_expires_at === null ? t('None') : t('Active')}
                />
                <StatTile
                  label="VIP"
                  note={
                    data.subscription.vip_expires_at === null
                      ? undefined
                      : t('until {time}', { time: data.subscription.vip_expires_at.slice(0, 10) })
                  }
                  value={
                    data.subscription.vip_level === null ? null : `${data.subscription.vip_level}`
                  }
                />
                {/* Only when they have one. A separate ladder, so an absent SVIP
                    is not an SVIP of 0. */}
                {data.subscription.svip_level ? (
                  <StatTile label="SVIP" value={`${data.subscription.svip_level}`} />
                ) : null}
              </div>
            </section>
          )}

          {(data.rank !== null ||
            data.growth !== null ||
            failures.rank !== null ||
            failures.growth !== null) && (
            <section aria-labelledby="player-standing">
              <h2 id="player-standing">{t('[player] Standing')}</h2>
              <LoadFailure errors={standingErrors} />
              <div className="stats">
                {/* A dash is "never observed", so a tile whose query failed is
                    left out: the line above speaks for it. */}
                {failures.rank === null && (
                  <>
                    <StatTile label={t(TERMS.rank)} value={data.rank?.assigned ?? null} />
                    <StatTile
                      label={t('Computed tier')}
                      note={
                        shownScore === null
                          ? undefined
                          : t('score {score}', { score: shownScore.toFixed(1) })
                      }
                      value={shownTier}
                    />
                  </>
                )}
                {/* Coloured, unlike the level tiles above them. A delta has a
                    direction and these three are the only tiles here that do;
                    the sign is still in the text, so the hue is reinforcement
                    rather than the message. */}
                {failures.growth === null && (
                  <>
                    <StatTile
                      label={t('Power 1d')}
                      note={growthNote(data.growth?.power1dAt ?? null, t)}
                      tone={growthTone(data.growth?.growth1d)}
                      value={percent(data.growth?.growth1d)}
                    />
                    <StatTile
                      label={t('Power 7d')}
                      note={growthNote(data.growth?.power7dAt ?? null, t)}
                      tone={growthTone(data.growth?.growth7d)}
                      value={percent(data.growth?.growth7d)}
                    />
                  </>
                )}
                {/* Only when neither fixed baseline could answer. Showing all
                    three would put "grew 2% since some unspecified moment"
                    next to "grew 2% in a day" and invite reading them as the
                    same claim — the interval one is strictly better when it
                    exists, so this fills a gap rather than adding a column.
                    The gap is everyone outside our own alliance, who is
                    captured when somebody opens their profile and never on a
                    schedule. */}
                {needsRecent && failures.recent === null && (
                  <StatTile
                    label={t('Since last reading')}
                    note={growthNote(data.recentGrowth?.powerPrevAt ?? null, t)}
                    tone={growthTone(data.recentGrowth?.growthSinceLast)}
                    value={percent(data.recentGrowth?.growthSinceLast)}
                  />
                )}
              </div>
              {/* Only for somebody a period has ever graded: a member of the
                  alliance with no rank anywhere has nothing to pick between. */}
              {data.rank !== null && !rankPeriod.unavailable && rankPeriod.start !== null && (
                <>
                  <MemberPeriodPicker
                    newestFinished={rankPeriod.newestFinished}
                    onChange={setRankChoice}
                    options={rankPeriod.options}
                    status={rankPeriod.status}
                    value={rankPeriod.start}
                  />
                  {/* The tile falls back to the newest period worked out when
                      the chosen one cannot be read. Said out loud, as the
                      Members tab does, so it is not taken for the period the
                      picker names. */}
                  {rankPeriod.error && (
                    <p className="error">
                      {periodFailureNote(
                        rankPeriod.error,
                        rankPeriod.ranks !== undefined,
                        t('The computed tier above is the newest period worked out instead.'),
                        t,
                      )}
                    </p>
                  )}
                </>
              )}
            </section>
          )}
        </>
      )}

      {/* OUTSIDE the isOwnAlliance block above, which is the point of it. The
          contribution, roster-history and standing sections are alliance-internal
          and do not exist for anybody else; this one is built on the ranking
          boards, which list every player on the server. Somebody browsing a
          rival's profile gets a growth trend here and nothing else on the page. */}
      {account.data && view !== 'growth' && ['squads', 'vehicle', 'pets'].includes(view) && (
        <section aria-labelledby="player-account">
          <h2 id="player-account">
            {view === 'squads' ? t('Squads') : view === 'vehicle' ? t('Vehicle') : t('Pets')}{' '}
            <span className="subtle">
              {rich(t('as of the last login {age}'), {
                age: <FreshnessBadge capturedAt={account.data.capturedAt} now={now} />,
              })}
            </span>
          </h2>
          {view === 'squads' && <SquadsSummary state={account.data} />}
          {view === 'vehicle' && <VehicleSummary state={account.data} />}
          {view === 'pets' && <PetsSummary state={account.data} />}
        </section>
      )}

      {view === 'growth' && (
        <section aria-labelledby="player-trend" data-tour="player-growth">
          <h2 id="player-trend">{t('Growth')}</h2>
          <ChartFlow>
            <PlayerTrend playerId={data.playerId} />
          </ChartFlow>
          {/* The hero and pet lines sit under the total, on the screen people
              open first: "are they still building" is the question after "how
              strong". It was one tab away; the chart is the same one, moved.
              Also when the page could not read the boards: the chart asks for
              itself, and says so itself when it cannot. */}
          {(data.componentPower.length > 0 || failures.component !== null) && (
            <>
              <h3 id="player-component-trend">{t('Heroes and pets over time')}</h3>
              <ChartFlow>
                <ComponentTrend playerId={data.playerId} />
              </ChartFlow>
            </>
          )}
        </section>
      )}

      {view === 'heroes' && (
        <section aria-labelledby="player-component">
          {/* Not "Power breakdown". These four are hero and pet boards, and their
              sum is nothing like the player's total power — a reader who took the
              old heading literally would look for the rest of the breakdown and
              find it missing. What splits total power into gear, troops, research
              and buildings is not captured; these are separate boards. */}
          <h2 id="player-component">{t('Heroes and pets')}</h2>
          <LoadFailure errors={[failures.component]} />
          <div className="stats">
            {data.componentPower.map((row) => (
              <StatTile
                key={row.metric}
                label={t(row.metric.replaceAll('_', ' '))}
                note={row.rank === null ? undefined : t('rank {rank}', { rank: row.rank })}
                value={num(row.power)}
              />
            ))}
          </div>
          {/* The shape of these lines is on the Growth tab, under total power. */}
        </section>
      )}

      {view === 'arena' && data.arena.length > 0 && (
        <section aria-labelledby="player-arena">
          <h2 id="player-arena">{t(TERMS.arena)}</h2>
          {data.arena.map((entry) => (
            <div key={entry.entryId}>
              <h3>
                {leagueText(entry.league, t)}{' '}
                <span className="subtle">
                  {t('Week {date}', {
                    date: new Date(entry.weekStart).toISOString().slice(0, 10),
                  })}
                </span>{' '}
                {/* The board is captured weekly, so it is stale by design for
                    most of the week. It says when rather than hiding — the
                    lineup from four days ago is still the lineup. */}
                <FreshnessBadge capturedAt={entry.capturedAt} now={now} />
              </h3>
              <div className="stats">
                <StatTile label={t(TERMS.rank)} value={num(entry.rank)} />
                <StatTile label={t(TERMS.score)} value={num(entry.score)} />
                <StatTile label={t(TERMS.defensePower)} value={num(entry.defensePower)} />
              </div>
              {entry.lineup.length === 0 ? (
                // An entry with no `army` is not an entry with an empty
                // defence — the payload simply carried no lineup.
                <p className="empty">{t('No lineup was captured with this entry.')}</p>
              ) : (
                <>
                  <LineupLegend />
                  {/* Open on arrival. This page shows at most three entries
                      and the reader navigated here for them; the disclosure
                      also expanded below the fold with nothing scrolling to
                      follow it, so the content appeared not to be there. */}
                  <LineupCell defaultOpen heroes={entry.lineup} />
                </>
              )}
            </div>
          ))}
        </section>
      )}

      {view === 'servers' && path.moved && (
        <section aria-labelledby="player-servers">
          <h2 id="player-servers">{t('Servers')}</h2>
          <ServerHistory path={path} />
        </section>
      )}

      {view === 'names' && (
        <section aria-labelledby="player-names">
          <h2 id="player-names">{t('Also known as')}</h2>
          <LoadFailure errors={[failures.names]} />
          {/* The reason player_names exists: a name is not an identity, and
              someone looking for a player who renamed has nothing else. */}
          <p>
            {data.pastNames.map((row) => (
              <span className="badge" key={row.name}>
                {row.name}
              </span>
            ))}
          </p>
        </section>
      )}
    </main>
  );
}
