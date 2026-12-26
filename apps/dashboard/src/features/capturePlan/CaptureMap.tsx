// The season map of a capture plan: every site as a mark that says who takes it,
// on which day and what is wrong with that. It only draws and reports taps.

import type { Coordinate } from '@dw/ui';
import { useState } from 'react';
import { type Translate, useT } from '../../lib/i18n';
import { PannableMap } from '../map/PannableMap';
import { type Step, type Verdict, passOpen } from './checks';
import { siteAt, siteLabel, verdictText } from './labels';
import { CAMPS, type Camp, GUILDS, type Site, type SiteMap, baseArea, isPlannable } from './sites';

/** The drawing is one square, as wide in units as the season map is in tiles. */
const SIZE = 1000;
/** Close enough to fill the window with one camp's base. */
const BASE_ZOOM = 2.5;
/** How far in from an edge the camp numbers sit: between the two outer rows. */
const CAMP_INSET = 50;

const flip = (y: number) => SIZE - y;
const locate = ({ x, y }: Coordinate) => ({ fx: x / SIZE, fy: flip(y) / SIZE });

function baseCentre(sites: SiteMap, camp: Camp): Coordinate {
  const area = baseArea(sites, camp);
  const base = [...sites.values()].filter((site) => site.area === area);
  const middle = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2;
  return { x: middle(base.map((site) => site.x)), y: middle(base.map((site) => site.y)) };
}

interface CaptureMapProps {
  sites: SiteMap;
  camp: Camp;
  day: number;
  steps: readonly Step[];
  verdicts: ReadonlyMap<number, Verdict>;
  attackable: ReadonlySet<number>;
  selected: number | null;
  onTap: (siteId: number) => void;
}

export function CaptureMap(props: CaptureMapProps) {
  const { sites, camp, day, steps, verdicts, attackable, selected, onTap } = props;
  const t = useT();
  const [focus, setFocus] = useState<{ at: Coordinate | null; nonce: number } | null>(null);
  const send = (at: Coordinate | null) => setFocus((was) => ({ at, nonce: (was?.nonce ?? 0) + 1 }));
  const planned = new Map(steps.map((step) => [step.siteId, step]));
  const all = [...sites.values()];

  return (
    <div className="capture-map">
      <div className="row">
        <button className="filter-chip" onClick={() => send(baseCentre(sites, camp))} type="button">
          {t('Our base')}
        </button>
        <button className="filter-chip" onClick={() => send(null)} type="button">
          {t('Whole map')}
        </button>
      </div>
      <PannableMap focus={focus} focusZoom={BASE_ZOOM} locate={locate}>
        <svg
          aria-label={t('Season map')}
          // biome-ignore lint/a11y/useSemanticElements: an SVG group cannot be a <fieldset>
          role="group"
          viewBox={`0 0 ${SIZE} ${SIZE}`}
        >
          <rect className="capture-map__ground" height={SIZE} width={SIZE} />
          {GUILDS.map((guild) => (
            <circle
              className="capture-map__guild"
              cx={guild.x}
              cy={flip(guild.y)}
              key={`${guild.x}:${guild.y}`}
              r={5}
            />
          ))}
          {all.map((site) => {
            if (isPlannable(site)) {
              const step = planned.get(site.id);
              return (
                <SiteMark
                  attackable={attackable.has(site.id)}
                  day={day}
                  key={site.id}
                  onTap={onTap}
                  problem={verdicts.get(site.id)?.level === 'problem'}
                  selected={selected === site.id}
                  site={site}
                  step={step}
                  title={siteTitle(
                    site,
                    step,
                    verdicts.get(site.id),
                    attackable.has(site.id),
                    sites,
                    t,
                  )}
                />
              );
            }
            return site.kind === 'pass' ? (
              <PassMark key={site.id} open={passOpen(site, camp, day)} site={site} />
            ) : (
              <circle
                className="capture-temple"
                cx={site.x}
                cy={flip(site.y)}
                data-site={site.id}
                key={site.id}
                r={site.level === 7 ? 22 : 13}
              />
            );
          })}
          <CampNumbers ours={camp} sites={all} />
        </svg>
      </PannableMap>
    </div>
  );
}

/** A site button's name: what and where, then its day, taker and verdict, and
 * whether it can be attacked. */
function siteTitle(
  site: Site,
  step: Step | undefined,
  verdict: Verdict | undefined,
  attackable: boolean,
  sites: SiteMap,
  t: Translate,
): string {
  const parts = [`${siteLabel(site, t)} ${siteAt(site)}`];
  if (step) {
    parts.push(t('Day {day}', { day: step.day }));
    if (step.takenBy === 'ally') parts.push(t('Ally takes it'));
    const sentence = verdict ? verdictText(verdict, sites, t) : null;
    if (sentence) parts.push(sentence);
  }
  if (attackable) parts.push(t('Can attack this day'));
  return parts.join(', ');
}

interface SiteMarkProps {
  site: Site;
  step: Step | undefined;
  day: number;
  title: string;
  problem: boolean;
  attackable: boolean;
  selected: boolean;
  onTap: (siteId: number) => void;
}

/** Outposts are squares, Fortresses and Altars diamonds. */
function SiteMark(props: SiteMarkProps) {
  const { site, step, day, title, problem, attackable, selected, onTap } = props;
  const y = flip(site.y);
  const half = site.kind === 'outpost' ? 15 : site.kind === 'fortress' ? 11 : 14;
  const turn = site.kind === 'outpost' ? undefined : `rotate(45 ${site.x} ${y})`;
  const square = (by: number) => ({
    height: by * 2,
    width: by * 2,
    x: site.x - by,
    y: y - by,
    transform: turn,
  });
  const names = [
    'capture-site',
    `capture-site--${site.kind}`,
    step && `capture-site--${step.takenBy}`,
    step && step.day > day && 'capture-site--later',
    attackable && 'capture-site--attackable',
    problem && 'capture-site--problem',
    selected && 'capture-site--selected',
  ];
  return (
    <g
      aria-label={title}
      className={names.filter(Boolean).join(' ')}
      data-site={site.id}
      onClick={() => onTap(site.id)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        // A held key repeats, and each tap would add or remove the site again.
        if (!event.repeat) onTap(site.id);
      }}
      // biome-ignore lint/a11y/useSemanticElements: an SVG mark cannot be a <button>
      role="button"
      tabIndex={0}
    >
      {/* What a later day fades; the problem mark stays outside it. */}
      <g className="capture-site__body">
        <rect className="capture-site__shape" rx={3} {...square(half)} />
        {/* Allied land is told apart by more than its colour. */}
        {step?.takenBy === 'ally' && (
          <rect className="capture-site__ally" {...square(half - 3.5)} />
        )}
        <text className="capture-site__number" x={site.x} y={y}>
          {step ? step.day : site.kind === 'altar' ? '' : site.level}
        </text>
      </g>
      {problem && (
        <g className="capture-site__problem">
          <circle cx={site.x + half} cy={y - half} r={8} />
          <text x={site.x + half} y={y - half}>
            !
          </text>
        </g>
      )}
    </g>
  );
}

/** A shut pass is a whole bar, an open one a bar with a way through it. */
function PassMark({ site, open }: { site: Site; open: boolean }) {
  const across = site.x % 50 >= 20 && site.x % 50 <= 30;
  const y = flip(site.y);
  const bar = (from: number, length: number) => (
    <rect
      height={across ? 8 : length}
      rx={2}
      width={across ? length : 8}
      x={across ? site.x + from : site.x - 4}
      y={across ? y - 4 : y + from}
    />
  );
  return (
    <g className={open ? 'capture-pass capture-pass--open' : 'capture-pass'} data-site={site.id}>
      {open ? (
        <>
          {bar(-14, 9)}
          {bar(5, 9)}
        </>
      ) : (
        bar(-14, 28)
      )}
    </g>
  );
}

/** Each camp's number at the edge its base lies on. */
function CampNumbers({ sites, ours }: { sites: readonly Site[]; ours: Camp }) {
  const t = useT();
  return CAMPS.map((camp) => {
    const base = sites.filter((s) => s.camp === camp && s.kind === 'outpost' && s.level === 1);
    if (base.length === 0) return null;
    const x = base.reduce((sum, s) => sum + s.x, 0) / base.length;
    const y = flip(base.reduce((sum, s) => sum + s.y, 0) / base.length);
    const [atX, atY, turn] =
      x < 60
        ? [CAMP_INSET, y, -90]
        : x > SIZE - 60
          ? [SIZE - CAMP_INSET, y, 90]
          : [x, y < 60 ? CAMP_INSET : SIZE - CAMP_INSET, 0];
    return (
      <text
        className={camp === ours ? 'capture-camp capture-camp--ours' : 'capture-camp'}
        key={camp}
        transform={`rotate(${turn} ${atX} ${atY})`}
        x={atX}
        y={atY}
      >
        {camp === ours ? t('Camp {camp} (us)', { camp }) : t('Camp {camp}', { camp })}
      </text>
    );
  });
}
