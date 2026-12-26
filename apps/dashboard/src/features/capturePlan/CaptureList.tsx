// The selected day's steps in capture order: who goes and what is wrong. A
// planner opens one to change it.

import { useState } from 'react';
import type { AssignableMember } from '../../lib/hiveFormation';
import { useT } from '../../lib/i18n';
import { StepControls } from './StepControls';
import { OUTPOSTS_PER_DAY, type Step, type Verdict, dayCounts } from './checks';
import type { Draft } from './draft';
import { chatText, dayTitle, goingTo, placeLabel, verdictText } from './labels';
import { SITES } from './sites';

export function CaptureList({
  draft,
  day,
  startsAt,
  verdicts,
  open,
  readOnly,
  members,
  nameOf,
  onOpen,
  onChange,
  onShift,
}: {
  draft: Draft;
  day: number;
  startsAt: string | null;
  verdicts: ReadonlyMap<number, Verdict>;
  open: number | null;
  readOnly: boolean;
  members: readonly AssignableMember[];
  nameOf: (playerId: string) => string;
  onOpen: (siteId: number | null) => void;
  onChange: (next: (draft: Draft) => Draft) => void;
  onShift: (siteId: number, by: -1 | 1) => void;
}) {
  const t = useT();
  const steps = draft.steps.filter((step) => step.day === day);
  const ours = steps.filter((step) => step.takenBy === 'us');
  const counts = dayCounts({ sites: SITES, camp: draft.camp, startsAt, steps }, day);
  const order = t('Capture order');

  return (
    <div className="capture-panel">
      <div className="row">
        <strong>{order}</strong>
        <CopyDay day={day} key={day} text={chatText(draft, day, SITES, startsAt, nameOf, t)} />
      </div>
      <h3 className="capture-day">{dayTitle(startsAt, day, t)}</h3>
      <p className="subtle">
        {[
          t('Outposts {count}/{limit}', { count: counts.outposts, limit: OUTPOSTS_PER_DAY }),
          t('Fortresses {count}', { count: counts.fortresses }),
        ].join(' · ')}
      </p>
      {steps.length === 0 && <p className="empty">{t('Nothing planned on this day yet.')}</p>}
      <ol aria-label={order} className="capture-list">
        {steps.map((step, at) => (
          <li key={step.siteId}>
            <StepRow
              nameOf={nameOf}
              number={ours.indexOf(step) + 1}
              onClick={() => onOpen(open === step.siteId ? null : step.siteId)}
              open={open === step.siteId}
              step={step}
              verdict={verdicts.get(step.siteId)}
            />
            {!readOnly && open === step.siteId && (
              <StepControls
                first={at === 0}
                last={at === steps.length - 1}
                members={members}
                nameOf={nameOf}
                onChange={onChange}
                onShift={(by) => onShift(step.siteId, by)}
                step={step}
              />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function StepRow({
  step,
  number,
  verdict,
  open,
  nameOf,
  onClick,
}: {
  step: Step;
  /** Its place among our steps; 0 for an ally's, which is not numbered. */
  number: number;
  verdict: Verdict | undefined;
  open: boolean;
  nameOf: (playerId: string) => string;
  onClick: () => void;
}) {
  const t = useT();
  const site = SITES.get(step.siteId);
  const going = goingTo(step, nameOf, t);
  // A site off the map is named so already.
  const said = verdict && site ? verdictText(verdict, SITES, t) : null;
  const tags =
    step.takenBy === 'ally' ? [t('Ally')] : going.length === 0 ? [t('Nobody yet')] : going;
  return (
    <button
      aria-expanded={open}
      className={`capture-step capture-step--${verdict?.level ?? 'ok'}`}
      onClick={onClick}
      type="button"
    >
      <span className="capture-step__number">{number || '·'}</span>
      <span>{placeLabel(site, t)}</span>
      <span className="capture-step__tags">
        {tags.map((tag, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two people can share a name, and a tag holds no state
          <span className="capture-tag" key={at}>
            {tag}
          </span>
        ))}
      </span>
      {said && <small>{said}</small>}
    </button>
  );
}

function CopyDay({ day, text }: { day: number; text: string }) {
  const t = useT();
  const [said, setSaid] = useState<string | null>(null);
  return (
    <>
      <button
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
        {t('Copy Day {day} for chat', { day })}
      </button>
      <output className="subtle">{said}</output>
    </>
  );
}
