// The siege calculator: type a garrison, squads and reinforcements, and see
// which round they hold to and what is missing for the round aimed at. It reads
// no alliance data, so it is the same page for everybody (calculator.ts).

import { useRef, useState } from 'react';
import { Explain } from '../../components/Explain';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { Tabs } from '../../components/ui/Tabs';
import { compactNumber } from '../../lib/compactNumber';
import { useT } from '../../lib/i18n';
import { type SortState, nextSort, searchRows, sortRows } from '../../lib/tableControls';
import { PlanBar } from '../personalPlans/PlanBar';
import { PowerInput } from '../personalPlans/PowerInput';
import { writePower } from '../personalPlans/typedPower';
import {
  type Defence,
  type SiegeInput,
  defenceOf,
  extraFor,
  holdsTo,
  powerFor,
  roundRows,
  wavesOf,
} from './calculator';
import { percent, points } from './format';
import { MAX_HELPERS, MAX_NAME, MAX_SQUADS, siegeFromJson, siegeToJson } from './siegePlan';
import { ROUNDS, SIEGE_DIFFICULTIES } from './siegeWaves';
import './siegeCalculator.css';

const compact = compactNumber(2);
const staysOpen = (hash: string) => /^#\/siege-sim(\?|$)/.test(hash);
const clean = (stored: unknown) => siegeToJson(siegeFromJson(stored));
/** The tab for a difficulty we have no numbers for. */
const OTHER = 0;

export function SiegeCalculator() {
  const t = useT();
  const [input, setInput] = useState<SiegeInput>(() => siegeFromJson(null));
  // Another plan is another set of boxes, half-typed text included.
  const [round, setRound] = useState(0);
  const change = (patch: Partial<SiegeInput>) => setInput((now) => ({ ...now, ...patch }));
  const defence = defenceOf(input);

  return (
    <section aria-labelledby="siege-calculator-heading" className="participation-screen">
      <div className="entity">
        <header className="entity-head">
          <span aria-hidden="true" className="entity-mark">
            ZS
          </span>
          <div>
            <h2 id="siege-calculator-heading">{t('Siege calculator')}</h2>
            <p className="entity-meta">
              <span>{t('Type your own numbers: which round your base holds to')}</span>
            </p>
          </div>
        </header>
      </div>

      <div className="panel">
        <PlanBar
          body={siegeToJson(input)}
          clean={clean}
          kind="siege"
          onOpen={(stored) => {
            setInput(siegeFromJson(stored));
            setRound((n) => n + 1);
          }}
          placeholder={t('e.g. Difficulty 6, no squads out')}
          staysOpen={staysOpen}
        />
      </div>

      <Inputs change={change} input={input} key={`inputs-${round}`} />
      <Verdict change={change} defence={defence} input={input} />
      <RoundTable change={change} defence={defence.total} input={input} key={`table-${round}`} />
    </section>
  );
}

type Change = (patch: Partial<SiegeInput>) => void;

function Inputs({ input, change }: { input: SiegeInput; change: Change }) {
  const t = useT();
  const next = useRef(1000);
  const newId = () => `n${next.current++}`;
  const anyOut = input.squads.some((s) => s.out);
  return (
    <div className="panel">
      <h3>{t('Your defense')}</h3>
      <div className="typed-fields">
        <div className="typed-field">
          <span>{t('Garrison power, all squads at home')}</span>
          <PowerInput
            label={t('Garrison power, all squads at home')}
            live
            onChange={(garrison) => change({ garrison })}
            placeholder="1.2G"
            value={input.garrison}
          />
        </div>
        <div className="typed-field">
          <span>{t('Garrison power, all squads out')}</span>
          <PowerInput
            label={t('Garrison power, all squads out')}
            live
            onChange={(garrisonOut) => change({ garrisonOut })}
            placeholder={t('optional')}
            value={input.garrisonOut}
          />
        </div>
      </div>
      {input.garrison !== null &&
        input.garrisonOut !== null &&
        input.garrisonOut > input.garrison && (
          <p className="error" role="alert">
            {t('With squads out the garrison cannot be stronger than with all of them at home.')}
          </p>
        )}

      <h4>{t('Your squads')}</h4>
      <p className="note">
        {t(
          'Needed only if you send some away to reinforce others. List every squad, also the ones that stay: what leaves depends on them all.',
        )}
      </p>
      <ul className="typed-rows">
        {input.squads.map((squad, i) => {
          const set = (patch: Partial<typeof squad>) =>
            change({
              squads: input.squads.map((s) => (s.id === squad.id ? { ...s, ...patch } : s)),
            });
          const called = squad.name.trim() || t('Squad {n}', { n: i + 1 });
          return (
            <li key={squad.id}>
              <input
                aria-label={t('Squad {n}: name', { n: i + 1 })}
                maxLength={MAX_NAME}
                onChange={(event) => set({ name: event.target.value })}
                placeholder={t('Squad {n}', { n: i + 1 })}
                value={squad.name}
              />
              <PowerInput
                label={t('{name}: power', { name: called })}
                live
                onChange={(power) => set({ power })}
                placeholder="180M"
                value={squad.power}
              />
              <label className="check">
                <input
                  checked={squad.out}
                  onChange={(event) => set({ out: event.target.checked })}
                  type="checkbox"
                />
                {t('Sent away')}
              </label>
              <button
                aria-label={t('Remove {name}', { name: called })}
                onClick={() => change({ squads: input.squads.filter((s) => s.id !== squad.id) })}
                type="button"
              >
                ×
              </button>
            </li>
          );
        })}
      </ul>
      <button
        disabled={input.squads.length >= MAX_SQUADS}
        onClick={() =>
          change({ squads: [...input.squads, { id: newId(), name: '', power: null, out: false }] })
        }
        type="button"
      >
        {t('Add a squad')}
      </button>
      {anyOut && input.garrisonOut === null && (
        <p className="note">
          {t(
            'What the garrison keeps with squads out is estimated at {pct} of full, a middle value from one siege. Type the number the game shows you for a better answer.',
            { pct: '65%' },
          )}
        </p>
      )}

      <h4>{t('Reinforcements in your base')}</h4>
      <ul className="typed-rows">
        {input.helpers.map((helper, i) => {
          const set = (patch: Partial<typeof helper>) =>
            change({
              helpers: input.helpers.map((h) => (h.id === helper.id ? { ...h, ...patch } : h)),
            });
          const called = helper.name.trim() || t('Reinforcement {n}', { n: i + 1 });
          return (
            <li key={helper.id}>
              <input
                aria-label={t('Reinforcement {n}: name', { n: i + 1 })}
                maxLength={MAX_NAME}
                onChange={(event) => set({ name: event.target.value })}
                placeholder={t('Reinforcement {n}', { n: i + 1 })}
                value={helper.name}
              />
              <PowerInput
                label={t('{name}: power', { name: called })}
                live
                onChange={(power) => set({ power })}
                placeholder="180M"
                value={helper.power}
              />
              <button
                aria-label={t('Remove {name}', { name: called })}
                onClick={() => change({ helpers: input.helpers.filter((h) => h.id !== helper.id) })}
                type="button"
              >
                ×
              </button>
            </li>
          );
        })}
      </ul>
      <button
        disabled={input.helpers.length >= MAX_HELPERS}
        onClick={() =>
          change({ helpers: [...input.helpers, { id: newId(), name: '', power: null }] })
        }
        type="button"
      >
        {t('Add a reinforcement')}
      </button>
      {input.helpers.length > 0 && (
        <p className="note">
          {t(
            'Counted at full power in every round. In the game reinforcements lose troops as they fight, so the late rounds are harder than this.',
          )}
        </p>
      )}
    </div>
  );
}

function Verdict({
  input,
  defence,
  change,
}: {
  input: SiegeInput;
  defence: Defence;
  change: Change;
}) {
  const t = useT();
  const { total } = defence;
  const waves = wavesOf(input);
  const hold = total === null ? null : holdsTo(total, waves);
  const extra = total === null ? null : extraFor(input.goal, total, waves);
  const needed = powerFor(input.goal, waves);

  const holdText =
    hold === null
      ? '—'
      : hold.round === 0
        ? hold.stop === 'unknown'
          ? t('Unknown')
          : t('No round')
        : hold.stop === 'unknown'
          ? t('Round {n} or later', { n: hold.round })
          : t('Round {n}', { n: hold.round });

  return (
    <div className="panel siege-verdict-panel">
      <Tabs
        className="siege-difficulties"
        items={[
          ...SIEGE_DIFFICULTIES.map((d) => ({
            id: d.difficulty,
            label: (
              <>
                <strong>{t('Difficulty {n}', { n: d.difficulty })}</strong>
                <small>
                  {total === null
                    ? t('round 25: {power}', { power: compact.format(d.power[ROUNDS - 1] ?? 0) })
                    : t('holds to {n}', { n: holdsTo(total, d.power).round })}
                </small>
              </>
            ),
          })),
          {
            id: OTHER,
            label: (
              <>
                <strong>{t('Another')}</strong>
                <small>{t('type its rounds')}</small>
              </>
            ),
          },
        ]}
        label={t('Siege difficulty')}
        onChange={(id) => change({ difficulty: id === OTHER ? null : id })}
        value={input.difficulty ?? OTHER}
      />

      {defence.missing === 'garrison' && (
        <p className="empty">{t('Type your garrison power to see how far it holds.')}</p>
      )}
      {defence.missing === 'squad-power' && (
        <p className="error" role="alert">
          {t(
            'Type the power of every squad: one is sent away, and what leaves with it depends on them all.',
          )}
        </p>
      )}
      <dl aria-live="polite" className="siege-verdict">
        <div>
          <dt>{t('Defense power')}</dt>
          <dd>{total === null ? '—' : compact.format(total)}</dd>
          {total !== null && defence.garrison !== null && (
            <dd className="note">
              {t('{garrison} garrison + {helpers} reinforcements', {
                garrison: compact.format(defence.garrison),
                helpers: compact.format(defence.helpers),
              })}
              {defence.estimated ? ` · ${t('estimate')}` : ''}
            </dd>
          )}
        </div>
        <div className="hero">
          <dt>{t('Holds to')}</dt>
          <dd>{holdText}</dd>
          {hold?.stop === 'end' && <dd className="note">{t('every round of this siege')}</dd>}
        </div>
        <div>
          <dt>
            <label>
              {t('To hold round')}{' '}
              <select
                onChange={(event) => change({ goal: Number(event.target.value) })}
                value={input.goal}
              >
                {Array.from({ length: ROUNDS }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </dt>
          <dd className={extra === null ? undefined : extra > 0 ? 'short' : 'held'}>
            {needed === null
              ? t('Unknown')
              : extra === null
                ? writePower(needed)
                : extra > 0
                  ? t('{power} more', { power: compact.format(extra) })
                  : t('Enough')}
          </dd>
          {needed !== null && (
            <dd className="note">
              {extra !== null && extra > 0
                ? t('exactly {power} more', { power: points(extra) })
                : t('{power} in all', { power: writePower(needed) })}
            </dd>
          )}
          {needed === null && (
            <dd className="note">{t('A round up to this one has no power typed.')}</dd>
          )}
        </div>
      </dl>
    </div>
  );
}

function RoundTable({
  input,
  defence,
  change,
}: {
  input: SiegeInput;
  defence: number | null;
  change: Change;
}) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [sort, setSort] = useState<SortState | null>(null);
  const onSort = (key: string) => setSort(nextSort(sort, key));
  const all = roundRows(input, defence);
  const typed = input.difficulty === null;
  const notHeld = open ? all.filter((row) => row.margin === null || row.margin < 0) : all;
  const rows = sortRows(searchRows(notHeld, query, ['round']), sort);
  return (
    <div className="panel">
      <h3>
        {typed
          ? t('Defense power needed, round by round')
          : t('Defense power needed at difficulty {n}', { n: input.difficulty ?? '' })}
      </h3>
      {typed && (
        <p className="note">
          {t(
            'We have no numbers for this difficulty. Type the power of each round as the game shows it; a round left empty is unknown.',
          )}
        </p>
      )}
      <TableSearch
        filtered={open}
        label={t('Find a round')}
        onChange={setQuery}
        shown={rows.length}
        total={all.length}
        unit={t('rounds')}
        value={query}
      >
        <label className="siege-only">
          <input
            checked={open}
            onChange={(event) => setOpen(event.target.checked)}
            type="checkbox"
          />{' '}
          {t('Only rounds not held')}
        </label>
      </TableSearch>
      <div className="table-wrap">
        <table className="compact">
          <thead>
            <tr>
              <SortableTh className="label" onSort={onSort} sort={sort} sortKey="round">
                {t('Round')}
              </SortableTh>
              <SortableTh numeric onSort={onSort} sort={sort} sortKey="power">
                {t('Power needed')}
              </SortableTh>
              <SortableTh numeric onSort={onSort} sort={sort} sortKey="margin">
                {t('You against it')}
              </SortableTh>
              <SortableTh numeric onSort={onSort} sort={sort} sortKey="chance">
                {t('Clear chance (estimate)')}
              </SortableTh>
              <SortableTh numeric onSort={onSort} sort={sort} sortKey="zombies">
                {t('Zombies')}
              </SortableTh>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.round}>
                <th className="label" scope="row">
                  {row.round}
                </th>
                <td className="num" title={row.power === null ? undefined : points(row.power)}>
                  {typed ? (
                    <PowerInput
                      label={t('Round {n}: power', { n: row.round })}
                      onChange={(power) =>
                        change({
                          waves: input.waves.map((w, i) => (i === row.round - 1 ? power : w)),
                        })
                      }
                      placeholder={t('unknown')}
                      value={row.power}
                    />
                  ) : row.power === null ? (
                    '—'
                  ) : (
                    // To the last digit: rounded down, a power typed to
                    // match it would fall short of the round.
                    writePower(row.power)
                  )}
                </td>
                <td
                  className={
                    row.margin === null
                      ? 'num'
                      : row.margin < 0
                        ? 'num siege-short'
                        : 'num siege-held'
                  }
                >
                  {row.margin === null
                    ? '—'
                    : row.margin < 0
                      ? `−${compact.format(-row.margin)}`
                      : `+${compact.format(row.margin)}`}
                </td>
                <td className="num">{row.chance === null ? '—' : percent(row.chance)}</td>
                <td className="num">{points(row.zombies)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Explain>
        <p className="note">
          {t(
            'Held means your defense at least matches the round’s full power, and every round before it too. That is the safe line, not the lowest one that ever worked.',
          )}
        </p>
        <p className="note">
          {t(
            'The clear chance is an estimate fitted to one siege, on 2026-12-10 at difficulty 5. Bases below the full power sometimes held.',
          )}
        </p>
        <p className="note">
          {t(
            'Round powers are the game’s own numbers, from its data files. Difficulty 5 was checked against a siege on screen; the others have not been.',
          )}
        </p>
      </Explain>
    </div>
  );
}
