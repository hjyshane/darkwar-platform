import { useId } from 'react';
import { readAmount } from '../../lib/gameAmount';
import { GameIcon } from '../../lib/gameIcons';
import { useT } from '../../lib/i18n';
import { exact } from '../planner/format';
import { CHIP_EXP } from './chips';
import { type ExpCard, chipCards, materialKey } from './model';

export interface StockProps {
  stock: ReadonlyMap<string, string>;
  stockKey: string;
  onStock: (key: string, text: string) => void;
  onClearStock: () => void;
}

interface MaterialLine {
  id: string;
  name: string;
  icon?: string | undefined;
  needed: number;
}

export function StockComparison({
  lines,
  chip,
  expCards,
  stock,
  stockKey,
  onStock,
  onClearStock,
}: StockProps & { lines: MaterialLine[]; chip: boolean; expCards: readonly ExpCard[] }) {
  const t = useT();
  const id = useId();
  const rows = lines.map((line) => {
    const key = stockKey + line.id;
    const raw = stock.get(key) ?? '';
    const have = readAmount(raw);
    const shortfall = have === null ? null : Math.max(0, line.needed - have);
    return { ...line, key, raw, have, shortfall, invalid: have === null && raw.trim() !== '' };
  });
  const covered = rows.filter((row) => row.shortfall === 0).length;
  const invalid = rows.some((row) => row.invalid);

  return (
    <details className="calc-card calc-stock" open>
      <summary>
        {t('Stock and shortfalls')}
        <span className="calc-badge">
          {t('Covered')} {covered} / {rows.length}
        </span>
      </summary>
      <p className="calc-hint" id={id}>
        {t('Enter what you have. Blank amounts stay unknown. Try 1,000 or 1.5M.')}
        {chip && <> {t('Enter chip EXP in points and duplicates in chips.')}</>}
      </p>
      {invalid && (
        <p className="calc-hint error" role="alert" id={`${id}-error`}>
          {t('Enter a non-negative whole amount.')}
        </p>
      )}
      <div className="calc-materials">
        {rows.map((row) => {
          const inputId = id + row.id;
          const extra =
            chip &&
            row.id === materialKey({ type: 'counter', id: CHIP_EXP }) &&
            row.shortfall !== null
              ? chipCards(row.shortfall, expCards)
              : null;
          return (
            <div className="calc-material" key={row.key}>
              <div className="calc-material-name">
                <GameIcon src={row.icon} size={18} />
                <strong>{row.name}</strong>
              </div>
              <div className="calc-figures">
                <div>
                  <span>{t('Needed')}</span>
                  <strong>{exact(row.needed)}</strong>
                </div>
                <div>
                  <label htmlFor={inputId}>{t('Have')}</label>
                  <input
                    id={inputId}
                    value={row.raw}
                    onChange={(event) => onStock(row.key, event.target.value)}
                    aria-label={`${row.name} · ${t('Have')}`}
                    aria-describedby={row.invalid ? `${id}-error` : id}
                    aria-invalid={row.invalid || undefined}
                    autoComplete="off"
                    maxLength={64}
                    placeholder="—"
                    type="text"
                  />
                </div>
                <div aria-live="polite" aria-atomic="true">
                  <span>{t('Shortfall')}</span>
                  <strong className={row.shortfall === 0 ? 'calc-covered' : undefined}>
                    {row.shortfall === null ? '—' : exact(row.shortfall)}
                  </strong>
                </div>
              </div>
              {extra && (
                <output className="calc-extra-cards" htmlFor={inputId} aria-atomic="true">
                  <strong className={extra.count === 0 ? 'calc-covered' : undefined}>
                    {t('Additional cards needed · {count}', { count: exact(extra.count) })}
                  </strong>
                  {extra.count > 0 && (
                    <span>
                      {extra.card.name} · {exact(extra.card.amount)} EXP
                      {extra.surplus > 0 &&
                        ` · ${t('{amount} extra EXP', { amount: exact(extra.surplus) })}`}
                    </span>
                  )}
                </output>
              )}
              {row.have !== null && (
                <div className="calc-meter">
                  <progress
                    data-covered={row.shortfall === 0 ? true : undefined}
                    max={row.needed}
                    value={Math.min(row.needed, row.have)}
                    aria-label={`${row.name} · ${t('Covered')}`}
                  />
                  <span>{Math.min(100, Math.floor((100 * row.have) / row.needed))}%</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="calc-stock-foot">
        <p className="calc-hint">
          {t(
            'Stock and edited prerequisite levels stay on this page and are left out of shared links.',
          )}
        </p>
        <button
          type="button"
          className="calc-clear"
          disabled={!rows.some((row) => row.raw !== '')}
          onClick={onClearStock}
        >
          {t('Clear stock')}
        </button>
      </div>
    </details>
  );
}
