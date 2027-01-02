// Upgrade costs come from the planner. Manual amounts are compared against
// these totals without changing the step table or the shared link.

import type { ReactNode } from 'react';
import { Cell, CellGrid } from '../../components/console/Cell';
import { type StepColumn, StepTable } from '../../components/console/StepTable';
import { Select } from '../../components/ui/Select';
import { GameIcon, useIcons, useItemIcons } from '../../lib/gameIcons';
import { useT } from '../../lib/i18n';
import { type Translate, english } from '../../lib/i18n/core';
import type { Names } from '../planner/data';
import { exact, short } from '../planner/format';
import type { Tiers } from '../planner/levels';
import { type MaterialTotal, type Totals, duration } from '../planner/plan';
import { StockComparison, type StockProps } from './StockComparison';
import { counterName } from './chips';
import { isPromotion } from './gear';
import { type ExpCard, type StepRow, type StepTableModel, levelName, materialKey } from './model';
import type { CalculatorState } from './url';

/** Rows past this hide behind "Show all N" (left to the builder by the spec;
 * twenty fits a laptop screen under the totals). */
const FOLD_AT = 20;

export interface CalculatorResultProps extends StockProps {
  base: Totals | null;
  complete: boolean;
  expCards: readonly ExpCard[];
  state: CalculatorState;
  /** Everything priced: the totals at the top, and the columns of the tables. */
  table: StepTableModel;
  /** The range's own steps; `table` itself when nothing is needed first. */
  own?: StepTableModel;
  /** The buildings and research needed first, one row each. */
  needed?: StepTableModel | null;
  /** The reader says where one of the needed-first rows really stands. */
  onHave?: (kind: 'building' | 'research', subject: string, level: number) => void;
  notes: ReadonlyArray<string>;
  names: Names | undefined;
  tiers: Tiers;
}

function materialName(
  material: MaterialTotal,
  names: Names | undefined,
  kind: CalculatorState['kind'],
  t: Translate = english,
): string {
  if (material.type === 'counter') return counterName(material.id, t);
  // One entry prices every weapon; the fragments are whichever weapon's.
  if (kind === 'exclusive' && material.type === 'item') return t('Weapon fragments');
  if (material.type === 'item') {
    return names?.items.get(material.id) ?? t('Item {id}', { id: material.id });
  }
  return names?.resources.get(material.id) ?? t('Resource {id}', { id: material.id });
}

function Amount({ value, showZero }: { value: number | undefined; showZero: boolean }) {
  // Early vehicle parts and some gear stages only charge a subset of materials.
  // Make the other cost explicit. Missing levels have their own gap alert.
  if (value === undefined || value === 0) {
    return <span className="calc-none">{showZero ? '0' : '—'}</span>;
  }
  return <span title={exact(value)}>{short(value)}</span>;
}

/** What a buff did, for the line under a figure; nothing when it did nothing. */
function buffContext(percent: number, sign: '+' | '−', what: string): string | undefined {
  return percent > 0 ? `${sign}${percent}% ${what}` : undefined;
}

function savings(base: number | undefined, cost: number, t: Translate) {
  return base !== undefined && base > cost
    ? t('Saved {amount}', { amount: exact(base - cost) })
    : undefined;
}

export function CalculatorResult({
  state,
  base,
  complete,
  expCards,
  stock,
  stockKey,
  onStock,
  onClearStock,
  table,
  own = table,
  needed = null,
  onHave,
  notes,
  names,
  tiers,
}: CalculatorResultProps) {
  const t = useT();
  const itemIcons = useItemIcons(table.materials.filter((m) => m.type === 'item').map((m) => m.id));
  const resourceIcons = useIcons('resource');
  // Icons are the game's art and members-only (0232): a viewer who may not
  // read them gets an empty map, and the cell is the figure alone.
  const icon = (m: MaterialTotal) => {
    // The stand-in weapon's fragment art would name one weapon.
    if (state.kind === 'exclusive') return undefined;
    if (m.type === 'item') return itemIcons.data?.get(m.id);
    return m.type === 'resource' ? resourceIcons.data?.get(m.id) : undefined;
  };

  const timeSaved = base ? base.buildSeconds + base.researchSeconds - table.total.seconds : 0;
  const baseAmounts = new Map(base?.materials.map((m) => [materialKey(m), m.amount]));
  const lines = table.materials.map((m) => ({
    id: materialKey(m),
    name: materialName(m, names, state.kind, t),
    icon: icon(m),
    needed: m.amount,
  }));

  const stepLabel = (row: StepRow, total: string): ReactNode => {
    if (row.level === null) return total;
    if (row.kind === 'pet_break') return t('Breakthrough at {level}', { level: row.level });
    if (row.climb !== undefined) {
      // A building or research needed first: its own kind's level names.
      const { climb } = row;
      const kind = row.kind === 'research' ? 'research' : 'building';
      const name = (level: number) => levelName(kind, row.subject, level, tiers, t);
      if (onHave === undefined) return `${climb.name} · ${name(climb.from)} → ${name(climb.to)}`;
      // Where it stands is the reader's to say: from the least the range's
      // from level allows, up to the level needed (which costs nothing).
      const levels = Array.from({ length: climb.to - climb.floor + 1 }, (_, i) => climb.floor + i);
      return (
        <span className="calc-have">
          {climb.name}
          <Select
            aria-label={t('{name}: level now', { name: climb.name })}
            onChange={(v) => onHave(kind, row.subject, Number(v))}
            value={climb.from}
          >
            {levels.map((level) => (
              <option key={level} value={level}>
                {name(level)}
              </option>
            ))}
          </Select>
          → {name(climb.to)}
        </span>
      );
    }
    const name = (level: number) => levelName(state.kind, row.subject, level, tiers, t);
    return `${name(row.level - 1)} → ${name(row.level)}`;
  };

  const costColumns: StepColumn<StepRow>[] = [
    ...table.materials.map(
      (material): StepColumn<StepRow> => ({
        key: materialKey(material),
        // The same art as the totals cell above, so a column is found by
        // sight; the name stays for whoever may not read the icons.
        header: (
          <span className="calc-amount">
            <GameIcon size={16} src={icon(material)} />
            {materialName(material, names, state.kind, t)}
          </span>
        ),
        numeric: true,
        cell: (row) => (
          <Amount
            value={row.amounts.get(materialKey(material))}
            showZero={
              row.kind === 'vehicle_part' ||
              row.kind === 'chip' ||
              isPromotion(state.kind, state.subject)
            }
          />
        ),
      }),
    ),
    ...(table.total.seconds > 0
      ? [
          {
            key: 'time',
            header: t('Time'),
            numeric: true,
            cell: (row: StepRow) =>
              row.seconds > 0 ? duration(row.seconds, t) : <span className="calc-none">—</span>,
          },
        ]
      : []),
  ];
  const columnsFor = (header: string, total: string): StepColumn<StepRow>[] => [
    {
      key: 'step',
      header,
      cell: (row) => <span className="calc-step">{stepLabel(row, total)}</span>,
    },
    ...costColumns,
  ];

  return (
    <>
      <div>
        <fieldset className="calc-totals">
          <legend className="calc-heading">{t('Totals')}</legend>
          <CellGrid columns={2}>
            {table.total.seconds > 0 && (
              <Cell
                context={buffContext(state.speed, '+', t('speed'))}
                note={
                  timeSaved > 0
                    ? t('Saved {amount}', { amount: duration(timeSaved, t) })
                    : undefined
                }
                hero
                label={t('Time')}
                value={duration(table.total.seconds, t)}
              />
            )}
            {table.materials.map((material) => (
              <Cell
                context={
                  state.kind === 'building' && material.type === 'resource'
                    ? buffContext(state.cost, '−', t('cost'))
                    : undefined
                }
                key={materialKey(material)}
                note={savings(baseAmounts.get(materialKey(material)), material.amount, t)}
                label={materialName(material, names, state.kind, t)}
                value={
                  <span className="calc-amount" title={exact(material.amount)}>
                    <GameIcon size={18} src={icon(material)} />
                    {short(material.amount)}
                  </span>
                }
              />
            ))}
            <Cell label={t('Steps')} value={table.rows.length} />
          </CellGrid>
        </fieldset>
        {notes.length > 0 && state.kind !== 'chip' && (
          <ul className="calc-notes">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </div>

      {complete && lines.some((line) => line.needed > 0) && (
        <StockComparison
          lines={lines.filter((line) => line.needed > 0)}
          chip={state.kind === 'chip'}
          expCards={expCards}
          stock={stock}
          stockKey={stockKey}
          onStock={onStock}
          onClearStock={onClearStock}
        />
      )}
      {complete && state.kind === 'chip' && notes.length > 0 && (
        <div className="calc-chip-total">
          <strong>{t('Full cost')}</strong>
          {notes.map((note) => (
            <div key={note}>{note}</div>
          ))}
        </div>
      )}
      {needed !== null && (
        <details className="calc-card calc-breakdown" open>
          <summary>{t('Needed first')}</summary>
          <StepTable
            caption={t('Needed first')}
            columns={columnsFor(t('Upgrade'), t('Needed first'))}
            foldAt={FOLD_AT}
            rowKey={(row) => row.key}
            rows={needed.rows}
            total={needed.total}
          />
        </details>
      )}
      <details className="calc-card calc-breakdown" open>
        <summary>{t('Step by step')}</summary>
        <StepTable
          caption={t('Step by step')}
          columns={columnsFor(t('Step'), needed === null ? t('Total') : t('This range alone'))}
          foldAt={FOLD_AT}
          rowKey={(row) => row.key}
          rows={own.rows}
          total={own.total}
        />
      </details>
    </>
  );
}
