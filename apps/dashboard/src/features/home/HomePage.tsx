import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { QueryProblem } from '../../components/QueryProblem';
import { useNow } from '../../components/shell/useShellNav';
import { COMMUNITY_SERVER, useIsCommunity } from '../../lib/communityAccess';
import { rich, useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/core';
import { FALLBACK_SEASONS, useSeasons } from '../../lib/seasons';
import { shareCoordinate } from '../../lib/shareCoordinate';
import { SERVER_ZONE, browserZone, hasOwnClock, zonedDayKey, zonedTime } from '../../lib/timezone';
import { useSession } from '../../lib/useSession';
import { useCalendarConfig } from '../calendar/categories';
import { fetchCalendar, serverDay } from '../calendar/data';
import { useCapturedTimes, useEventGuide } from '../eventGuide/data';
import { runningNow } from '../eventGuide/extras';
import { SURVIVAL, WEEKDAYS, serverNow, themesOf, weekGrid } from '../eventGuide/guide';
import { HiveSnapshot } from '../hive/HiveSnapshot';
import { useBoard, useFormations } from '../hive/hiveFormations';
import { AnnouncementsBlock } from '../overview/AnnouncementsBlock';
import { GuidesBlock } from '../overview/GuidesBlock';
import { type DayEvent, dayEvents, twoDays } from './dayEvents';
import { useMyBlackGold, useMyPlayer, useOniKingTimes, useWarTimes } from './homeData';
import { blackGoldLine, nextBlackGold, todaysDuel } from './homeModel';

/** Where every signed-in member lands (owner, 2026-11-18): this week on one
 * screen. Design: docs/superpowers/specs/2026-11-18-member-home-design.md.
 *
 * Three cards, the one a member needs right now first: where my base goes, what
 * is on today and tomorrow, what the officers pinned. No gift-code card (owner). The
 * Upgrades card (calculator links) came out on 2026-11-24 (owner): the
 * calculator is one sidebar entry away and the card held nothing else.
 *
 * A community account (0282) has today and tomorrow only: the notices, the hive,
 * the officers' picks and the Black Gold team are the alliance's. */
export function HomePage() {
  const t = useT();
  const { data: session } = useSession();
  const playerId = session?.playerId ?? null;
  const me = useMyPlayer(playerId);
  const isCommunity = useIsCommunity();

  return (
    <section aria-labelledby="home-heading" className="home">
      <header className="home-head" data-tour="home-head">
        {/* Who and where only: the clock is in the row above every screen. */}
        <h2 id="home-heading">{me.data?.name ?? t('Home')}</h2>
        {me.data ? (
          <span className="home-server">{t('Server {server}', { server: me.data.serverId })}</span>
        ) : playerId === null && !isCommunity ? (
          <span className="subtle">{t('No character linked')}</span>
        ) : null}
      </header>
      {/* Never asked of a community account: it links no character (owner,
          2026-12-31). */}
      {playerId === null && !isCommunity && (
        <p className="empty">
          {rich(
            t(
              'Link your account to your character on {account} to see your tile and your Black Gold team here.',
            ),
            { account: <a href="#/account">{t('My account')}</a> },
          )}
        </p>
      )}
      {/* Pinned notices first, as tight one-line rows (owner, 2026-11-19): what
          the officers want read comes before anything else, without pushing
          the tile below the fold. The block draws nothing when none is pinned. */}
      {!isCommunity && (
        <div className="home-notices">
          <AnnouncementsBlock />
        </div>
      )}
      {!isCommunity && <HiveCard playerId={playerId} />}
      <DaysCard
        ours={!isCommunity}
        playerId={playerId}
        serverId={me.data?.serverId ?? (isCommunity ? COMMUNITY_SERVER : null)}
      />
      {!isCommunity && (
        <div className="panel home-card" data-tour="home-officers">
          <h3 className="home-label">{t('From your officers')}</h3>
          <GuidesBlock />
        </div>
      )}
    </section>
  );
}

function HiveCard({ playerId }: { playerId: string | null }) {
  const t = useT();
  const plans = useFormations(null);
  const live = (plans.data ?? []).find((p) => p.isActive && p.deletedAt === null) ?? null;
  const board = useBoard(live?.formationId ?? null);
  const [copied, setCopied] = useState(false);
  // A failed read is said, not hidden: with no card a member assumes there is
  // no plan, and turns up at the wrong tile.
  if (plans.isError || board.isError) {
    return (
      <div className="panel home-card home-hive" data-tour="home-hive">
        <p className="home-label">{t('Hive move')}</p>
        <QueryProblem
          // Only what failed is asked again.
          onRetry={() => {
            if (plans.isError) void plans.refetch();
            if (board.isError) void board.refetch();
          }}
          retrying={plans.isFetching || board.isFetching}
          what={t('the hive plan')}
        />
      </div>
    );
  }
  if (plans.isPending || live === null) {
    return null;
  }
  const mine =
    playerId === null ? undefined : (board.data ?? []).find((s) => s.playerId === playerId);
  const coordinate = mine ? shareCoordinate(live.serverId, { x: mine.x, y: mine.y }) : null;
  return (
    <div className="panel home-card home-hive" data-tour="home-hive">
      <p className="home-label">
        {t('Hive move')} · {live.name} <span className="badge badge-fresh">{t('Plan live')}</span>
      </p>
      {coordinate ? (
        <p className="home-coordinate">
          <code>{coordinate}</code>
          {mine?.label ? <span className="subtle"> {mine.label}</span> : null}
        </p>
      ) : (
        <p className="empty">{t('You have no tile in this plan.')}</p>
      )}
      {/* The coordinate says where to teleport; the picture says where that is
          in the shape, which is what somebody checks before they spend the
          item (owner, 2026-11-19). */}
      {mine && <HiveSnapshot board={board.data ?? []} ownPlayerId={playerId} />}
      <p className="subtle">
        {t('Changed {time} by {name}', {
          time: zonedTime(live.editedAt, SERVER_ZONE),
          name: live.editedByName ?? t('someone'),
        })}
      </p>
      <p className="hive-actions">
        {coordinate && (
          <button
            onClick={() => {
              void navigator.clipboard?.writeText(coordinate);
              setCopied(true);
            }}
            type="button"
          >
            {copied ? t('Copied') : t('Copy coordinates')}
          </button>
        )}
        <a className="filter-chip" href="#/hive">
          {t('See the plan')}
        </a>
      </p>
    </div>
  );
}

/** What is on today and tomorrow, on the game's clock (owner, 2026-12-22). It
 * was "This week" with one line for Black Gold, which went on naming the battle
 * after it had been fought, because nothing said there was no next one. */
function DaysCard({
  playerId,
  serverId,
  ours,
}: {
  playerId: string | null;
  serverId: number | null;
  /** Whether the reader is in the alliance: the times it picked and its Black
   * Gold teams are asked for only then. */
  ours: boolean;
}) {
  const t = useT();
  const guide = useEventGuide();
  const times = useCapturedTimes(ours);
  const bg = useMyBlackGold(ours ? playerId : null);
  const war = useWarTimes(ours);
  const oniKing = useOniKingTimes(ours ? serverId : null);
  const seasons = useSeasons();
  const config = useCalendarConfig();
  const calendar = useQuery({
    queryKey: ['event-calendar'],
    queryFn: fetchCalendar,
    staleTime: 60 * 60 * 1000,
  });
  const now = useNow(60_000);
  const localZone = browserZone();
  const row = bg.data?.row ?? null;
  const team = row?.state === 1 || row?.state === 2 ? (row.team_index ?? null) : null;
  const sources = {
    captured: times.data ?? [],
    war: war.data ?? null,
    oniKing: oniKing.data ?? null,
    calendar: calendar.data ?? [],
    serverId,
    config,
    seasons: seasons.data ?? FALLBACK_SEASONS,
    team,
  };
  const [today, tomorrow] = twoDays(now);
  const days = [
    { day: today, label: t('Today') },
    { day: tomorrow, label: t('Tomorrow') },
  ].map((entry) => ({
    ...entry,
    // Noon of that server day: any instant inside it names its theme.
    duel: todaysDuel(guide.data?.themes ?? [], new Date(`${entry.day}T12:00:00-02:00`)),
    events: dayEvents(entry.day, sources, now),
  }));
  // The one theme running at this hour, as the game guide names it.
  const prep = guide.data
    ? runningNow(
        weekGrid(guide.data.calendar, SURVIVAL),
        themesOf(guide.data.themes, SURVIVAL),
        serverNow(now),
      )
    : null;
  const next = nextBlackGold(times.data ?? [], team, now);
  // Further off than tomorrow, it still gets its line: a team is signed up for
  // days ahead. With no next one there is no line at all.
  const later = next !== null && serverDay(next.startsAt) > tomorrow ? next : null;
  const when = (iso: string, zone: string) => `${weekdayIn(iso, zone, t)} ${zonedTime(iso, zone)}`;
  const myTeam = (
    <span className="subtle home-day__note">
      {playerId === null
        ? t('Link your character to see your team.')
        : bg.isPending
          ? '…'
          : blackGoldLine(row, bg.data?.readAt ?? null, t)}
      {bg.data?.objective &&
        ` ${t('Your objective: {objective}.', {
          objective: `${bg.data.objective.label}${bg.data.objective.role ? ` — ${bg.data.objective.role}` : ''}`,
        })}`}
    </span>
  );
  // The seasons too: without them the season's own events are simply missing.
  const reads = [guide, times, bg, calendar, seasons, war, oniKing];
  return (
    <div className="panel home-card" data-tour="home-week">
      <h3 className="home-label">{t('Today and tomorrow')}</h3>
      {/* Without this, a read that failed would look like a quiet day. */}
      {reads.some((read) => read.isError) && (
        <QueryProblem
          onRetry={() => {
            for (const read of reads) if (read.isError) void read.refetch();
          }}
          retrying={reads.some((read) => read.isError && read.isFetching)}
          what={t("this week's events")}
        />
      )}
      {days.map(({ day, label, duel, events }) => (
        <section className="home-day" key={day}>
          <h4>
            {label}{' '}
            <span className="subtle">
              {when(`${day}T12:00:00-02:00`, SERVER_ZONE).split(' ')[0]}
            </span>
          </h4>
          <ul>
            {duel && (
              <li>
                <span className="home-day__time subtle">{t('All day')}</span>
                <span>
                  <strong>Alliance Duel</strong> · {duel.name}
                </span>
              </li>
            )}
            {day === today && prep && (
              <li>
                <span className="home-day__time subtle">{t('Now')}</span>
                <span>
                  <strong>Survival Preparedness</strong> · {prep.name}{' '}
                  <span className="subtle">{t('until {time}', { time: prep.until })}</span>
                </span>
              </li>
            )}
            {events.map((event) => (
              <li key={event.key}>
                <EventTimes event={event} localZone={localZone} />
                <span>
                  <strong>{event.title}</strong>
                  {event.endsAt !== null && (
                    <span className="subtle">
                      {' '}
                      {t('until {time}', {
                        time: endClock(event.endsAt),
                      })}
                    </span>
                  )}
                  {event.blackGold && myTeam}
                </span>
              </li>
            ))}
          </ul>
          {!duel && events.length === 0 && <p className="empty">{t('Nothing on the calendar.')}</p>}
        </section>
      ))}
      {later && (
        <section className="home-day">
          <h4>
            {when(later.startsAt, SERVER_ZONE)}{' '}
            {hasOwnClock(localZone, later.startsAt) && (
              <span className="subtle">
                {t('{time} your time', { time: when(later.startsAt, localZone) })}
              </span>
            )}
          </h4>
          <p>
            <strong>{later.title}</strong>
            {myTeam}
          </p>
        </section>
      )}
      <p>
        <a href="#/calendar">{t('Game calendar')}</a> ·{' '}
        <a href="#/event-guide">{t('Game guide')}</a>
        {ours && (
          <>
            {' '}
            · <a href="#/black-gold">Black Gold</a>
          </>
        )}
      </p>
    </div>
  );
}

/** The weekday of the zone's own date: 23:00 server time on Saturday is already
 * Sunday morning in Seoul, and each clock has to name its own day. */
function weekdayIn(iso: string, zone: string, t: Translate): string {
  const day = new Date(`${zonedDayKey(iso, zone)}T00:00:00Z`);
  return t(WEEKDAYS[(day.getUTCDay() + 6) % 7] ?? '');
}

/** Midnight at the end of a day is that day's 24:00, not the next one's 00:00. */
function endClock(iso: string): string {
  const clock = zonedTime(iso, SERVER_ZONE);
  return clock === '00:00' ? '24:00' : clock;
}

/** Server times, and the reader's own under them where the two differ. */
function EventTimes({ event, localZone }: { event: DayEvent; localZone: string }) {
  const t = useT();
  if (event.times.length === 0) {
    return (
      <span className="home-day__time subtle">
        {event.timeUnset ? t('Time not set yet') : t('All day')}
      </span>
    );
  }
  const clocks = (zone: string) =>
    event.times
      .map((iso) => {
        // Under a server day's heading, a time on another day of the reader's
        // own has to say which.
        const sameDay = zonedDayKey(iso, zone) === zonedDayKey(iso, SERVER_ZONE);
        return sameDay
          ? zonedTime(iso, zone)
          : `${weekdayIn(iso, zone, t)} ${zonedTime(iso, zone)}`;
      })
      .join(' · ');
  return (
    <span className="home-day__time">
      {clocks(SERVER_ZONE)}
      {event.times.some((iso) => hasOwnClock(localZone, iso)) && (
        <span className="home-week__local">
          {t('{time} your time', { time: clocks(localZone) })}
        </span>
      )}
    </span>
  );
}
