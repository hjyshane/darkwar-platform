// What a planner changes on the open step: who goes, and when.

import type { AssignableMember } from '../../lib/hiveFormation';
import { useT } from '../../lib/i18n';
import type { Group, Step } from './checks';
import { PLAN_DAYS } from './days';
import { type Draft, addPerson, moveStep, removePerson, removeStep, toggleGroup } from './draft';

const GROUPS: readonly Group[] = ['A', 'B', 'C', 'D'];

export function StepControls({
  step,
  first,
  last,
  members,
  nameOf,
  onChange,
  onShift,
}: {
  step: Step;
  /** First or last of its day. */
  first: boolean;
  last: boolean;
  members: readonly AssignableMember[];
  nameOf: (playerId: string) => string;
  onChange: (next: (draft: Draft) => Draft) => void;
  onShift: (by: -1 | 1) => void;
}) {
  const t = useT();
  const { siteId } = step;
  return (
    <div className="capture-edit">
      {step.takenBy === 'us' && (
        <>
          <div className="row">
            {GROUPS.map((group) => (
              <button
                aria-pressed={step.groups.includes(group)}
                className="filter-chip"
                key={group}
                onClick={() => onChange((d) => toggleGroup(d, siteId, group))}
                type="button"
              >
                {t('Group {group}', { group })}
              </button>
            ))}
          </div>
          <div className="row">
            {step.people.map((playerId) => (
              <button
                aria-label={t('Remove {name}', { name: nameOf(playerId) })}
                className="filter-chip"
                key={playerId}
                onClick={() => onChange((d) => removePerson(d, siteId, playerId))}
                type="button"
              >
                {nameOf(playerId)} ×
              </button>
            ))}
            <select
              aria-label={t('Add a member')}
              onChange={(event) => {
                const playerId = event.target.value;
                if (playerId) onChange((d) => addPerson(d, siteId, playerId));
              }}
              value=""
            >
              <option value="">{t('Add a member')}</option>
              {members
                .filter((member) => !step.people.includes(member.playerId))
                .map((member) => (
                  <option key={member.playerId} value={member.playerId}>
                    {member.name ?? t('unnamed')}
                  </option>
                ))}
            </select>
          </div>
        </>
      )}
      <div className="row">
        <button
          disabled={first}
          onClick={() => onChange((d) => moveStep(d, siteId, -1))}
          type="button"
        >
          {t('Move up')}
        </button>
        <button
          disabled={last}
          onClick={() => onChange((d) => moveStep(d, siteId, 1))}
          type="button"
        >
          {t('Move down')}
        </button>
        <button disabled={step.day === 1} onClick={() => onShift(-1)} type="button">
          {t('Move a day earlier')}
        </button>
        <button disabled={step.day === PLAN_DAYS} onClick={() => onShift(1)} type="button">
          {t('Move a day later')}
        </button>
        <button onClick={() => onChange((d) => removeStep(d, siteId))} type="button">
          {t('Remove')}
        </button>
      </div>
    </div>
  );
}
