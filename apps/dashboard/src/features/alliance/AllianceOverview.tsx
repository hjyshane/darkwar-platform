import { useQuery } from '@tanstack/react-query';
import { StatTile } from '../../components/StatTile';
import { Led } from '../../components/console/Led';
import { compactNumber } from '../../lib/compactNumber';
import { type Translate, useT } from '../../lib/i18n';
import { SERVER_ZONE, zonedDayKey } from '../../lib/timezone';
import { type Battle, fetchBattles, outcome, teamLabel } from '../blackGold/data';
import { fetchAllEventKinds } from '../participation/data';
import { type SiegeSummary, fetchSiegeDay, siegeDayKey, summariseSiege } from '../siege/data';
import {
  type EventSummary,
  eventHref,
  fetchDuelDays,
  fetchVerdicts,
  foldVerdicts,
  kindLabel,
  latestPerKind,
  latestPerTeam,
  overviewWindow,
  summariseDuel,
} from './overview';
import './alliance.css';
import {
  ALLIANCE_OVERVIEW_ALWAYS_LISTED,
  ALLIANCE_OVERVIEW_DAYS,
} from '../../lib/settings/registry';
import { useSiteSetting } from '../../lib/settings/useSiteSetting';

const compact = compactNumber(1);
const plain = new Intl.NumberFormat('ko-KR');

/** Our alliance's Overview (owner, 2026-11-19): the duel, then every alliance
 * event of the last fortnight as one line each. Replaces the intro, the newest
 * moves and the strongest-members list that stood here.
 *
 * Offered on OUR page only: every source is scoped to the alliance being
 * viewed, so on somebody else's page it would put our events under their name. */
export function AllianceOverview({ allianceId, now }: { allianceId: string; now?: Date }) {
  const days = useSiteSetting(ALLIANCE_OVERVIEW_DAYS);
  const window = overviewWindow(now ?? new Date(), days);
  return (
    <div className="alliance-stack">
      <DuelPanel allianceId={allianceId} fromDay={window.fromDay} />
      <EventsPanel
        allianceId={allianceId}
        from={window.from}
        fromDay={window.fromDay}
        to={window.to}
      />
    </div>
  );
}

function DuelPanel({ allianceId, fromDay }: { allianceId: string; fromDay: string }) {
  const overviewDays = useSiteSetting(ALLIANCE_OVERVIEW_DAYS);
  const { data, error, isPending } = useQuery({
    queryKey: ['alliance-overview', 'duel', allianceId, fromDay],
    queryFn: () => fetchDuelDays(allianceId, fromDay),
  });
  const t = useT();
  const duel = summariseDuel(data ?? []);
  return (
    <section aria-label="Alliance Duel" className="alliance-panel">
      <h2>{t('Alliance Duel · last {days} days', { days: overviewDays })}</h2>
      {isPending ? (
        <p className="empty loading">{t('Loading…')}</p>
      ) : error ? (
        <p className="error" role="alert">
          {t('Could not load the duel: {error}', { error: error.message })}
        </p>
      ) : duel.days === 0 ? (
        <p className="empty">
          {t('No duel board has been read in the last {days} days.', { days: overviewDays })}
        </p>
      ) : (
        <div className="stats overview-stats">
          <StatTile
            hero
            label={t('Our duel points')}
            note={
              duel.days === 1
                ? t('over {count} day read', { count: duel.days })
                : t('over {count} days read', { count: duel.days })
            }
            value={compact.format(duel.total)}
          />
          <StatTile
            label={t('Latest day')}
            note={duel.latest?.day}
            value={duel.latest === null ? null : compact.format(duel.latest.total)}
          />
          <StatTile
            label={t('Best day')}
            note={duel.best?.day}
            value={duel.best === null ? null : compact.format(duel.best.total)}
          />
        </div>
      )}
      {/* Said rather than left blank: the heading promises a duel and a reader
          looks for the result first. */}
      <p className="alliance-panel-foot">
        {t(
          "Win or loss is not shown: nothing we read from the game says who the duel was against or who won it, only our own members' points.",
        )}
      </p>
    </section>
  );
}

function blackGoldResult(battle: Battle, t: Translate) {
  const result = outcome(battle);
  const enemy = `${battle.enemy_abbr ? `[${battle.enemy_abbr}] ` : ''}${battle.enemy_name ?? t('unknown alliance')}`;
  return (
    <>
      <Led tone={result === 'win' ? 'ok' : result === 'loss' ? 'bad' : 'neutral'}>
        {result === 'win' ? t('Win') : result === 'loss' ? t('Loss') : t('Not known')}
      </Led>{' '}
      {t('vs {enemy}', { enemy })}
    </>
  );
}

function verdictFigures(event: EventSummary, t: Translate): string {
  const parts = [
    event.totalScore === null
      ? null
      : t('{amount} score', { amount: compact.format(event.totalScore) }),
    event.totalDamage === null
      ? null
      : t('{amount} damage', { amount: compact.format(event.totalDamage) }),
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? '—' : parts.join(' · ');
}

function EventRow({
  event,
  labels,
}: {
  event: EventSummary;
  labels: Readonly<Record<string, string>>;
}) {
  const t = useT();
  return (
    <tr>
      <td className="label">
        <a href={eventHref(event.kind)}>
          {kindLabel(event.kind, labels)}
          {event.round > 1 ? ` · ${t('round {round}', { round: event.round })}` : ''}
        </a>
      </td>
      <td>{event.day}</td>
      {/* Only Black Gold has a result we read. */}
      <td>—</td>
      <td title={t('Not known is not absent: nobody recorded them either way.')}>
        {t('{count} of {total}', {
          count: event.present,
          total: event.present + event.absent + event.unknown,
        })}
        {event.unknown > 0 ? ` · ${t('{count} not known', { count: event.unknown })}` : ''}
      </td>
      <td>{verdictFigures(event, t)}</td>
    </tr>
  );
}

/** The latest Zombie Siege (0383): who is on its board and their total. No
 * result: the alliance board (type 18) is not stored. */
function SiegeRow({ summary }: { summary: SiegeSummary | null }) {
  const t = useT();
  return (
    <tr>
      <td className="label">
        <a href="#/zombie-siege">{t('Zombie Siege')}</a>
      </td>
      {summary === null ? (
        <td className="subtle" colSpan={4}>
          {t('no siege board read yet')}
        </td>
      ) : (
        <>
          <td>{summary.heldOn}</td>
          <td>—</td>
          <td title={t('Members with a score on the siege board.')}>
            {t('{count} of {total}', { count: summary.scored, total: summary.members })}
          </td>
          <td>
            {summary.total === null
              ? '—'
              : t('{amount} score', { amount: compact.format(summary.total) })}
          </td>
        </>
      )}
    </tr>
  );
}

function EventsPanel({
  allianceId,
  from,
  to,
  fromDay,
}: {
  allianceId: string;
  from: string;
  to: string;
  fromDay: string;
}) {
  const alwaysListed = useSiteSetting(ALLIANCE_OVERVIEW_ALWAYS_LISTED);
  const overviewDays = useSiteSetting(ALLIANCE_OVERVIEW_DAYS);
  const t = useT();
  const verdicts = useQuery({
    queryKey: ['alliance-overview', 'events', from],
    queryFn: () => fetchVerdicts(from, to),
  });
  // The Black Gold page's own read and the settings' event list, under their
  // keys: one answer in the cache, whichever screen asked first.
  const battles = useQuery({ queryKey: ['blackGold', 'battles'], queryFn: fetchBattles });
  const kinds = useQuery({ queryKey: ['attendance-kinds-all'], queryFn: fetchAllEventKinds });
  // The Zombie Siege tab's own read of the latest siege, under its key.
  const siege = useQuery({
    queryKey: siegeDayKey(allianceId, null),
    queryFn: () => fetchSiegeDay(null),
  });

  const labels: Record<string, string> = Object.fromEntries(
    (kinds.data ?? []).map((entry) => [entry.kind, entry.label]),
  );
  // The newest of each event only, and of each Black Gold team (owner,
  // 2026-12-11): a fortnight of Frankie was a column of near-identical rows.
  const events = latestPerKind(foldVerdicts(verdicts.data ?? []));
  const recentBattles = latestPerTeam(
    (battles.data ?? []).filter(
      (battle) => zonedDayKey(battle.battle_ended_at, SERVER_ZONE) >= fromDay,
    ),
  );
  // The latest siege whatever its age: sieges come about once a month, so a
  // fortnight's window would leave the row empty most of the time. A siege
  // that failed to load drops its row rather than the whole table.
  const latestSiege = siege.data === undefined ? null : summariseSiege(siege.data);
  const siegeDay = latestSiege?.heldOn ?? '';
  // Named even when not held, so a blank is an answer rather than a gap.
  const notHeld = alwaysListed.filter((kind) => !events.some((event) => event.kind === kind));
  const loading = verdicts.isPending || battles.isPending;
  const failure = verdicts.error ?? battles.error;

  return (
    <section aria-label={t('Alliance events')} className="alliance-panel">
      <h2>{t('Alliance events · last {days} days', { days: overviewDays })}</h2>
      {loading ? (
        <p className="empty loading">{t('Loading…')}</p>
      ) : failure ? (
        <p className="error" role="alert">
          {t('Could not load the events: {error}', { error: failure.message })}
        </p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="label" scope="col">
                  {t('Event')}
                </th>
                <th scope="col">{t('Day')}</th>
                <th scope="col">{t('Result')}</th>
                <th scope="col">{t('Took part')}</th>
                <th scope="col">{t('Figures')}</th>
              </tr>
            </thead>
            <tbody>
              {recentBattles.map((battle) => (
                <tr key={`bg:${battle.battle_ended_at}:${battle.team_index}`}>
                  <td className="label">
                    <a href="#/black-gold">Black Gold · {teamLabel(battle.team_index, t)}</a>
                  </td>
                  <td>{zonedDayKey(battle.battle_ended_at, SERVER_ZONE)}</td>
                  <td>{blackGoldResult(battle, t)}</td>
                  <td>
                    {battle.user_num ?? '—'}
                    {battle.max_user_num === null
                      ? ''
                      : ` ${t('of {total}', { total: battle.max_user_num })}`}
                  </td>
                  <td>
                    {battle.score === null ? '—' : plain.format(battle.score)}
                    {' : '}
                    {battle.enemy_score === null ? '—' : plain.format(battle.enemy_score)}
                  </td>
                </tr>
              ))}
              {recentBattles.length === 0 && (
                <tr>
                  <td className="label">
                    <a href="#/black-gold">Black Gold</a>
                  </td>
                  <td className="subtle" colSpan={4}>
                    {t('none in the last {days} days', { days: overviewDays })}
                  </td>
                </tr>
              )}
              {/* The siege sits among the others by its date; with none read,
                  after them. */}
              {events
                .filter((event) => event.day >= siegeDay)
                .map((event) => (
                  <EventRow event={event} key={`${event.kind}:${event.day}`} labels={labels} />
                ))}
              {siege.data !== undefined && <SiegeRow summary={latestSiege} />}
              {events
                .filter((event) => event.day < siegeDay)
                .map((event) => (
                  <EventRow event={event} key={`${event.kind}:${event.day}`} labels={labels} />
                ))}
              {notHeld.map((kind) => (
                <tr key={`none:${kind}`}>
                  <td className="label">
                    <a href={eventHref(kind)}>{kindLabel(kind, labels)}</a>
                  </td>
                  <td className="subtle" colSpan={4}>
                    {t('none in the last {days} days', { days: overviewDays })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="alliance-panel-foot">
        {t(
          "Black Gold is read from the game with its result. The others count who took part, from the game's boards where one is captured and from what officers record on Participation.",
        )}
      </p>
    </section>
  );
}
