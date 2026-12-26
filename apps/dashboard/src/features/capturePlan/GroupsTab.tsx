// The Groups tab: who is in group A, B, C, D or none, what each group adds up
// to, and how many of the plan's steps each member goes to.

import { useState } from 'react';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { compactNumber } from '../../lib/compactNumber';
import type { AssignableMember } from '../../lib/hiveFormation';
import { type Translate, useT } from '../../lib/i18n';
import { type SortState, nextSortKeys, searchRows, sortRows } from '../../lib/tableControls';
import type { Group } from './checks';
import { type Draft, stepsFor } from './draft';

const GROUPS: readonly Group[] = ['A', 'B', 'C', 'D'];
type Chip = Group | 'none';
const compact = compactNumber(1);

const groupLabel = (group: Group | null, t: Translate) =>
  group === null ? t('No group') : t('Group {group}', { group });

export function GroupsTab({
  draft,
  members,
  readOnly,
  onSetGroup,
}: {
  draft: Draft;
  members: readonly AssignableMember[];
  readOnly: boolean;
  onSetGroup: (playerId: string, group: Group | null) => void;
}) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [chips, setChips] = useState<readonly Chip[]>([]);
  const [sort, setSort] = useState<readonly SortState[]>([{ key: 'power', direction: 'desc' }]);
  const onSort = (key: string, additive: boolean) =>
    setSort((current) => nextSortKeys(current, key, additive));

  const all = members.map((member) => ({
    playerId: member.playerId,
    name: member.name ?? t('unnamed'),
    rank: member.memberRank,
    hq: member.hqLevel,
    power: member.power,
    group: draft.groupOf.get(member.playerId) ?? null,
    steps: stepsFor(draft, member.playerId).length,
  }));
  const rows = sortRows(
    searchRows(all, query, ['name']).filter(
      (row) => chips.length === 0 || chips.includes(row.group ?? 'none'),
    ),
    sort,
  );
  const totals = GROUPS.map((group) => {
    const inGroup = all.filter((row) => row.group === group);
    return {
      group,
      people: inGroup.length,
      power: inGroup.reduce((sum, row) => sum + (row.power ?? 0), 0),
    };
  });
  const toggle = (chip: Chip) =>
    setChips((current) =>
      current.includes(chip) ? current.filter((c) => c !== chip) : [...current, chip],
    );

  return (
    <>
      <ul aria-label={t('Group totals')} className="capture-totals">
        {totals.map(({ group, people, power }) => (
          <li key={group}>
            <strong>{groupLabel(group, t)}</strong>
            <span>{t('People: {people} · {power}', { people, power: compact.format(power) })}</span>
          </li>
        ))}
      </ul>
      <TableSearch
        filtered={chips.length > 0}
        label={t('Find a member')}
        onChange={setQuery}
        shown={rows.length}
        total={all.length}
        unit={t('members')}
        value={query}
      >
        <fieldset aria-label={t('Filter by group')} className="member-filter-ranks">
          {([...GROUPS, 'none'] as const).map((chip) => (
            <button
              aria-pressed={chips.includes(chip)}
              className="filter-chip"
              key={chip}
              onClick={() => toggle(chip)}
              type="button"
            >
              {groupLabel(chip === 'none' ? null : chip, t)}
            </button>
          ))}
        </fieldset>
      </TableSearch>
      {rows.length === 0 && all.length > 0 && (
        <p className="empty">{t('No member matches these filters.')}</p>
      )}
      <div className="table-wrap">
        <table className="compact capture-members">
          <thead>
            <tr>
              <SortableTh className="label" onSort={onSort} sort={sort} sortKey="name">
                {t('Member')}
              </SortableTh>
              <SortableTh numeric onSort={onSort} sort={sort} sortKey="rank">
                {t('[activity] Rank')}
              </SortableTh>
              <SortableTh numeric onSort={onSort} sort={sort} sortKey="hq">
                {t('HQ')}
              </SortableTh>
              <SortableTh numeric onSort={onSort} sort={sort} sortKey="power">
                {t('Power')}
              </SortableTh>
              <SortableTh onSort={onSort} sort={sort} sortKey="group">
                {t('Group')}
              </SortableTh>
              <SortableTh numeric onSort={onSort} sort={sort} sortKey="steps">
                {t('Steps')}
              </SortableTh>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.playerId}>
                <th className="label" scope="row">
                  {row.name}
                </th>
                <td className="num">{row.rank === null ? '—' : `R${row.rank}`}</td>
                <td className="num">{row.hq ?? '—'}</td>
                <td className="num">{row.power === null ? '—' : compact.format(row.power)}</td>
                <td>
                  {readOnly ? (
                    groupLabel(row.group, t)
                  ) : (
                    <select
                      aria-label={t('Group of {name}', { name: row.name })}
                      onChange={(event) =>
                        onSetGroup(
                          row.playerId,
                          GROUPS.find((g) => g === event.target.value) ?? null,
                        )
                      }
                      value={row.group ?? ''}
                    >
                      <option value="">{t('No group')}</option>
                      {GROUPS.map((group) => (
                        <option key={group} value={group}>
                          {groupLabel(group, t)}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
                <td className="num">{row.steps}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
