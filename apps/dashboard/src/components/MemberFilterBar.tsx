import type { ReactNode } from 'react';
import { useT } from '../lib/i18n';
import {
  type MemberFilter,
  NO_MEMBER_FILTER,
  RANK_CHOICES,
  type RankChoice,
  hasLevelBound,
  isFiltering,
  parseLevel,
  rankLabel,
  toggleRank,
} from '../lib/memberFilter';

interface MemberFilterBarProps {
  filter: MemberFilter;
  onChange: (next: MemberFilter) => void;
  /** Rows per rank, over the whole table: a chip nobody holds is not drawn. */
  counts: ReadonlyMap<RankChoice, number>;
  /** False when no tower level could be read: the level boxes are switched off
   * rather than left to empty the table for a reason nobody can see. */
  levelsAvailable: boolean;
  shown: number;
  total: number;
  /** Rows of a chosen rank left out only because their level is not known. */
  unknownLevel: number;
  /** The export button, which takes what this bar kept. */
  children?: ReactNode;
}

/** Rank chips and a tower-level range over a member table, with the count of
 * what survived. The count is what makes a short table honest: "12 of 84" and
 * "there are 12" are different answers (TableSearch says the same). */
export function MemberFilterBar({
  filter,
  onChange,
  counts,
  levelsAvailable,
  shown,
  total,
  unknownLevel,
  children,
}: MemberFilterBarProps) {
  const t = useT();
  const unit = t('members');
  const chips = RANK_CHOICES.filter(
    (rank) => (counts.get(rank) ?? 0) > 0 || filter.ranks.includes(rank),
  );
  const levelTitle = levelsAvailable ? undefined : t('Tower levels could not be loaded.');
  return (
    <div className="toolbar member-filter" data-tour="member-filter">
      <fieldset aria-label={t('Filter by rank')} className="member-filter-ranks">
        {chips.map((rank) => (
          <button
            aria-pressed={filter.ranks.includes(rank)}
            className="filter-chip"
            key={rank ?? 'unknown'}
            onClick={() => onChange(toggleRank(filter, rank))}
            title={rank === null ? t('Rank not known') : undefined}
            type="button"
          >
            {rankLabel(rank)} · {counts.get(rank) ?? 0}
          </button>
        ))}
      </fieldset>
      <span className="member-filter-levels" title={levelTitle}>
        {t('Tower level')}{' '}
        <input
          aria-label={t('Lowest tower level')}
          disabled={!levelsAvailable}
          inputMode="numeric"
          min={1}
          onChange={(event) => onChange({ ...filter, minLevel: parseLevel(event.target.value) })}
          type="number"
          value={filter.minLevel ?? ''}
        />
        –
        <input
          aria-label={t('Highest tower level')}
          disabled={!levelsAvailable}
          inputMode="numeric"
          min={1}
          onChange={(event) => onChange({ ...filter, maxLevel: parseLevel(event.target.value) })}
          type="number"
          value={filter.maxLevel ?? ''}
        />
      </span>
      <output className="count">
        {isFiltering(filter)
          ? t('{shown} of {total} {unit}', { shown, total, unit })
          : t('{total} {unit}', { total, unit })}
      </output>
      {hasLevelBound(filter) && unknownLevel > 0 && (
        <span className="subtle">
          {t('{count} with no tower level on record are left out.', { count: unknownLevel })}
        </span>
      )}
      {isFiltering(filter) && (
        <button onClick={() => onChange(NO_MEMBER_FILTER)} type="button">
          {t('Clear')}
        </button>
      )}
      {children}
    </div>
  );
}
