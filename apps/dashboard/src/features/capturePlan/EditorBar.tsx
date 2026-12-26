// The draft's name, season and camp, Undo and Save, and what it adds up to.

import { useT } from '../../lib/i18n';
import type { Season } from '../../lib/seasons';
import { type Verdict, dayCounts } from './checks';
import { openSeasons } from './data';
import type { Draft } from './draft';
import { campLabel } from './labels';
import { CAMPS, type Camp, SITES } from './sites';

/** Our planned sites over every day of the plan. */
function planned(draft: Draft): { outposts: number; fortresses: number } {
  const input = { sites: SITES, camp: draft.camp, startsAt: null, steps: draft.steps };
  return [...new Set(draft.steps.map((step) => step.day))]
    .map((day) => dayCounts(input, day))
    .reduce(
      (sum, counts) => ({
        outposts: sum.outposts + counts.outposts,
        fortresses: sum.fortresses + counts.fortresses,
      }),
      { outposts: 0, fortresses: 0 },
    );
}

export function EditorBar({
  draft,
  savedSeasonId,
  seasons,
  verdicts,
  readOnly,
  canUndo,
  canSave,
  saving,
  onChange,
  onUndo,
  onSave,
  onTypingEnd,
}: {
  draft: Draft;
  savedSeasonId: number | null;
  seasons: readonly Season[];
  verdicts: ReadonlyMap<number, Verdict>;
  readOnly: boolean;
  canUndo: boolean;
  canSave: boolean;
  saving: boolean;
  /** `typing` joins the change to the typing before it, as one undo step. */
  onChange: (next: (draft: Draft) => Draft, typing?: boolean) => void;
  onTypingEnd: () => void;
  onUndo: () => void;
  onSave: () => void;
}) {
  const t = useT();
  const open = new Set(openSeasons(seasons, new Date()).map((s) => s.id));
  // The plan's own season, picked or saved, is listed though it is over.
  const choices = seasons.filter(
    (s) => open.has(s.id) || s.id === draft.seasonId || s.id === savedSeasonId,
  );
  const toFix = [...verdicts.values()].filter((v) => v.level === 'problem').length;

  return (
    <>
      {!readOnly && (
        <div className="hive-picker">
          <label>
            <span>{t('Plan name')}</span>
            <input
              onBlur={onTypingEnd}
              onChange={(event) => {
                const name = event.target.value;
                onChange((d) => ({ ...d, name }), true);
              }}
              value={draft.name}
            />
          </label>
          <label>
            <span>{t('Season')}</span>
            <select
              onChange={(event) => {
                const seasonId = Number(event.target.value);
                onChange((d) => ({ ...d, seasonId }));
              }}
              value={draft.seasonId}
            >
              {choices.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t('Our camp')}</span>
            <select
              onChange={(event) => {
                const camp = Number(event.target.value) as Camp;
                onChange((d) => ({ ...d, camp }));
              }}
              value={draft.camp}
            >
              {CAMPS.map((camp) => (
                <option key={camp} value={camp}>
                  {campLabel(camp, t)}
                </option>
              ))}
            </select>
          </label>
          <button disabled={!canUndo} onClick={onUndo} type="button">
            {t('Undo')}
          </button>
          <button disabled={!canSave} onClick={onSave} type="button">
            {saving ? t('Saving…') : t('Save')}
          </button>
        </div>
      )}
      <p className="capture-summary">
        {t('{outposts} outposts, {fortresses} fortresses planned · {count} to fix', {
          ...planned(draft),
          count: toFix,
        })}
      </p>
    </>
  );
}
