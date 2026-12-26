// The tab members land on, mostly on phones: which sites I go to, on which day,
// at what time and with whom.

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { type Translate, useT } from '../../lib/i18n';
import { SERVER_ZONE, hasOwnClock, readZone, zonedDayKey, zonedTime } from '../../lib/timezone';
import { useSession } from '../../lib/useSession';
import { useAssignableMembers } from '../hive/hiveFormations';
import { type MyPlayer, fetchMyPlayers } from '../siegeSim/data';
import type { PlanDetail } from './data';
import { LAUNCH_WINDOW_MS, launchAt } from './days';
import { type Draft, stepsFor } from './draft';
import { dayTitle, goingTo, placeLabel, siteAt } from './labels';
import { SITES, type Site, type SiteMap } from './sites';

interface Person {
  playerId: string;
  name: string;
}

/** The tab with what it reads for itself: the reader's characters, and for a
 * planner the roster to view as. */
export function MySteps({
  detail,
  startsAt,
  mayPlan,
  unsaved,
}: {
  detail: PlanDetail;
  startsAt: string | null;
  mayPlan: boolean;
  unsaved: boolean;
}) {
  const t = useT();
  const { data: session } = useSession();
  const userId = session?.userId ?? null;
  const mine = useQuery({
    // The Trade Shop's key: the same read.
    queryKey: ['tradeWar', 'mine', userId],
    enabled: userId !== null,
    queryFn: () => fetchMyPlayers(userId ?? ''),
  });
  const roster = useAssignableMembers();
  const failed = mine.error && (
    <p className="error">
      {t('Could not load your characters: {error}', { error: mine.error.message })}
    </p>
  );
  if (!mine.data) return failed ?? <p className="empty loading">{t('Loading…')}</p>;
  return (
    <>
      {failed}
      {mayPlan && unsaved && (
        <p className="subtle">{t('Your unsaved changes are not shown here.')}</p>
      )}
      <MyStepsTab
        draft={detail.draft}
        everyone={
          mayPlan
            ? (roster.data?.map(({ playerId, name }) => ({
                playerId,
                name: name ?? t('unnamed'),
              })) ?? null)
            : null
        }
        nameOf={(playerId) =>
          roster.data?.find((member) => member.playerId === playerId)?.name ??
          detail.names.get(playerId) ??
          '?'
        }
        players={mine.data}
        sites={SITES}
        startsAt={startsAt}
        zone={readZone()}
      />
    </>
  );
}

export function MyStepsTab({
  draft,
  startsAt,
  players,
  sites,
  zone,
  everyone,
  nameOf,
}: {
  draft: Draft;
  startsAt: string | null;
  players: readonly MyPlayer[];
  sites: SiteMap;
  zone: string;
  /** The roster for "View as"; null for a reader who may not plan. */
  everyone: readonly Person[] | null;
  nameOf: (playerId: string) => string;
}) {
  const t = useT();
  // Empty is the reader's own characters.
  const [viewing, setViewing] = useState('');
  const viewed = everyone === null ? '' : viewing;
  const shown: readonly Person[] = viewed ? [{ playerId: viewed, name: nameOf(viewed) }] : players;
  const going = shown
    .map((person) => ({ ...person, steps: new Set(stepsFor(draft, person.playerId)) }))
    .filter((person) => person.steps.size > 0);
  const days = [...new Set(draft.steps.map((step) => step.day))]
    .map((day) => ({
      day,
      // Places count all our steps of the day, as the capture order does.
      lines: draft.steps
        .filter((step) => step.day === day && step.takenBy === 'us')
        .flatMap((step, at) =>
          going
            .filter((person) => person.steps.has(step))
            .map((person) => ({ step, place: at + 1, person })),
        ),
    }))
    .filter((group) => group.lines.length > 0);
  const now = Date.now();
  // A day is still the next one while its launch is open.
  const next = days.find(({ day }) => {
    const launch = launchAt(startsAt, day);
    return launch !== null && launch.getTime() + LAUNCH_WINDOW_MS > now;
  })?.day;

  const nothing = () => {
    if (viewed)
      return (
        <p className="empty">{t('{name} has no steps in this plan.', { name: nameOf(viewed) })}</p>
      );
    if (players.length === 0)
      return (
        <p className="empty">
          {t('Link your account to a character to see your steps.')}{' '}
          <a href="#/account">{t('My account')}</a>
        </p>
      );
    return <p className="empty">{t('You have no steps in this plan.')}</p>;
  };

  return (
    <div className="capture-mine">
      {everyone !== null && (
        <div className="hive-picker">
          <label>
            <span>{t('[capture] View as')}</span>
            <select onChange={(event) => setViewing(event.target.value)} value={viewed}>
              <option value="">{t('Myself')}</option>
              {everyone.map((member) => (
                <option key={member.playerId} value={member.playerId}>
                  {member.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {days.length === 0 && nothing()}
      {days.map(({ day, lines }) => (
        <section key={day}>
          <h3 className="capture-day">
            {dayTitle(startsAt, day, t)}{' '}
            {day === next && <span className="capture-tag">{t('[capture] Next')}</span>}
          </h3>
          <ol className="capture-list">
            {lines.map(({ step, place, person }) => (
              <li key={`${step.siteId} ${person.playerId}`}>
                <StepLine
                  character={shown.length > 1 ? person.name || t('unnamed') : null}
                  launch={launchAt(startsAt, day)}
                  // Their own name is not somebody else going.
                  others={goingTo(
                    { ...step, people: step.people.filter((id) => id !== person.playerId) },
                    nameOf,
                    t,
                  )}
                  place={place}
                  site={sites.get(step.siteId)}
                  zone={zone}
                />
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

const OTHER_DATE = { weekday: 'short', month: 'short', day: 'numeric' } as const;

/** The launch in the reader's zone, with its date when that is not the day the
 * heading names. */
function ownTime(iso: string, zone: string, t: Translate): string {
  const clock = zonedTime(iso, zone);
  if (zonedDayKey(iso, zone) === zonedDayKey(iso, SERVER_ZONE))
    return t('{time} your time', { time: clock });
  const date = new Intl.DateTimeFormat('en-US', { ...OTHER_DATE, timeZone: zone });
  return t('{time} your time', { time: `${date.format(new Date(iso))} ${clock}` });
}

function StepLine({
  place,
  site,
  character,
  others,
  launch,
  zone,
}: {
  place: number;
  site: Site | undefined;
  /** Named only when lines of more than one character are on screen. */
  character: string | null;
  others: readonly string[];
  launch: Date | null;
  zone: string;
}) {
  const t = useT();
  const iso = launch?.toISOString();
  return (
    <div className="capture-mine__step">
      <span className="capture-step__number">{place}</span>
      <div>
        <div className="capture-mine__site">
          <strong>{placeLabel(site, t)}</strong>
          {character !== null && <span className="capture-tag">{character}</span>}
          {site && <CopyAt text={siteAt(site)} />}
        </div>
        {others.length > 0 && <p>{t('With {names}', { names: others.join(', ') })}</p>}
        <p className="subtle">
          <span>
            {iso ? t('{time} server', { time: zonedTime(iso, SERVER_ZONE) }) : t('12:00 server')}
          </span>
          {iso && hasOwnClock(zone, iso) && <span>{ownTime(iso, zone, t)}</span>}
        </p>
      </div>
    </div>
  );
}

function CopyAt({ text }: { text: string }) {
  const t = useT();
  const [said, setSaid] = useState<string | null>(null);
  return (
    <>
      <button
        // Which one, for somebody who hears a list of the same buttons.
        aria-label={`${t('Copy coordinates')} ${text}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setSaid(t('Copied'));
          } catch {
            setSaid(t('Could not copy'));
          }
        }}
        type="button"
      >
        {t('Copy coordinates')}
      </button>
      <output className="subtle">{said}</output>
    </>
  );
}
