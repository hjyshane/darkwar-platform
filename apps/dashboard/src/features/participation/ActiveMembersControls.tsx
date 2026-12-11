// The controls above who to count on (ActiveMembers.tsx): filter chips, the
// sort as a phone can use it, and the Soul Stone war start the war-hours
// column is judged at. Moved out of ActiveMembers.tsx on 2026-12-11 when the
// war start was added, to keep that file to the table.

import { Select } from '../../components/ui/Select';
import { useT } from '../../lib/i18n';
import type { SortState } from '../../lib/tableControls';
import { startLabel } from './warStarts';

/** One filter group: toggle buttons, any number pressed, none pressed = all.
 * A chip whose count fell to 0 under the other filters is disabled rather than
 * hidden, so the row does not jump about — unless it is pressed, which must
 * stay reachable to un-press. */
export function ChipGroup<T extends string>({
  label,
  options,
  chosen,
  counts,
  name,
  onToggle,
}: {
  label: string;
  options: readonly T[];
  chosen: readonly T[];
  counts: Partial<Record<T, number>>;
  name: (value: T) => string;
  onToggle: (value: T) => void;
}) {
  return (
    <fieldset className="activity-filter">
      <legend className="activity-filter-label">{label}</legend>
      {options.map((value) => {
        const pressed = chosen.includes(value);
        const count = counts[value] ?? 0;
        return (
          <button
            aria-pressed={pressed}
            className="server-link"
            disabled={count === 0 && !pressed}
            key={value}
            onClick={() => onToggle(value)}
            type="button"
          >
            {name(value)} {count}
          </button>
        );
      })}
    </fieldset>
  );
}

/** The sort, as controls a phone can use: shift-click on a header is the same
 * thing for a mouse, and both edit the one state. */
export function SortControls<K extends string>({
  keys,
  label,
  sort,
  onChange,
}: {
  keys: readonly K[];
  label: (key: K) => string;
  sort: readonly SortState[];
  onChange: (next: SortState[]) => void;
}) {
  const t = useT();
  const [first, second] = sort;
  const flip = (entry: SortState): SortState => ({
    key: entry.key,
    direction: entry.direction === 'desc' ? 'asc' : 'desc',
  });
  const arrow = (entry: SortState) => (entry.direction === 'desc' ? '▼' : '▲');
  return (
    <div className="row activity-sort">
      <label>
        {t('Sort by')}{' '}
        <Select
          onChange={(key) => {
            const kept = second !== undefined && second.key !== key ? [second] : [];
            onChange([{ key, direction: 'desc' }, ...kept]);
          }}
          value={first?.key ?? ''}
        >
          {keys.map((key) => (
            <option key={key} value={key}>
              {label(key)}
            </option>
          ))}
        </Select>
      </label>
      {first !== undefined && (
        <button
          aria-label={t('Reverse the order')}
          onClick={() => onChange([flip(first), ...(second ? [second] : [])])}
          title={t('Reverse the order')}
          type="button"
        >
          {arrow(first)}
        </button>
      )}
      <label>
        {t('Then by')}{' '}
        <Select
          onChange={(key) =>
            onChange(
              first === undefined ? [] : key === '' ? [first] : [first, { key, direction: 'desc' }],
            )
          }
          value={second?.key ?? ''}
        >
          <option value="">{t('None')}</option>
          {keys
            .filter((key) => key !== first?.key)
            .map((key) => (
              <option key={key} value={key}>
                {label(key)}
              </option>
            ))}
        </Select>
      </label>
      {first !== undefined && second !== undefined && (
        <button
          aria-label={t('Reverse the order')}
          onClick={() => onChange([first, flip(second)])}
          title={t('Reverse the order')}
          type="button"
        >
          {arrow(second)}
        </button>
      )}
    </div>
  );
}

/** The Soul Stone war start the war-hours column is judged at, one button per
 * start seen lately, each with how many members are often online around it:
 * the starts side by side, which is the question when choosing one to avoid. */
export function WarStartPicker({
  starts,
  last,
  chosen,
  often,
  onChoose,
}: {
  starts: readonly number[];
  last: number | null;
  chosen: number;
  often: ReadonlyMap<number, number>;
  onChoose: (start: number) => void;
}) {
  const t = useT();
  return (
    <fieldset className="activity-filter">
      <legend className="activity-filter-label">{t('Soul Stone war start (UTC)')}</legend>
      {starts.map((start) => (
        <button
          aria-pressed={start === chosen}
          className="server-link"
          key={start}
          onClick={() => onChoose(start)}
          title={t('{count} members often online around a war at {start} UTC.', {
            count: often.get(start) ?? 0,
            start: startLabel(start),
          })}
          type="button"
        >
          {start === last
            ? t('{start} (last war) · {count} often', {
                start: startLabel(start),
                count: often.get(start) ?? 0,
              })
            : t('{start} · {count} often', {
                start: startLabel(start),
                count: often.get(start) ?? 0,
              })}
        </button>
      ))}
    </fieldset>
  );
}
