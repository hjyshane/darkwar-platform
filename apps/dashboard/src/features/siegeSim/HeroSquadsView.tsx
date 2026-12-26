// "Squads from heroes" on the My best tab: the squads worked out from the
// heroes a member has, not only where the squads they use should stand
// (heroSquads.ts has the model and the search).

import { useMemo, useState } from 'react';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { type HeroCatalogue, heroName } from '../../lib/heroes';
import { useT } from '../../lib/i18n';
import { type SortState, nextSort, searchRows, sortRows } from '../../lib/tableControls';
import { TROOP_CLASSES, troopClassName } from '../../lib/troops';
import type { GameMember } from './data';
import { cp, percent, points } from './format';
import {
  type HeroEdits,
  type HeroSearch,
  SQUAD_SIZE,
  bestFromHeroes,
  heroPool,
  lineupCount,
  referenceOf,
} from './heroSquads';
import { type HeroRow, heroRows, loadEdits, parsePower, storeEdits, withEdit } from './heroTable';
import {
  type Member,
  type Params,
  type Phase,
  type Plan,
  type Squad,
  keeperOf,
  sentSet,
} from './model';

/** Under this gain the answer is that today's squads are fine: it is far
 * inside what a squad's calculated CP can be off by. */
const WORTH_CHANGING = 0.01;

const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Everything a result was searched with: change any and it is out of date. */
interface Inputs {
  members: readonly Member[];
  plan: Plan;
  params: Params;
  teams: ReadonlyMap<string, number> | undefined;
  pool: ReturnType<typeof heroPool>;
}

export function HeroSquadsView({
  member,
  row,
  members,
  plan,
  params,
  teams,
  catalogue,
  onUse,
}: {
  member: Member;
  /** What the game has shown of them. */
  row: GameMember;
  members: Member[];
  plan: Plan;
  params: Params;
  teams: ReadonlyMap<string, number> | undefined;
  catalogue: HeroCatalogue | undefined;
  /** Save these as the member's own squads and place them; null when this
   * account is not that character. False when they chose not to. */
  onUse: ((member: Member, plan: Plan) => Promise<boolean>) | null;
}) {
  const t = useT();
  const [edits, setEdits] = useState<HeroEdits>(() => loadEdits(row.gameUid));
  const [found, setFound] = useState<{ search: HeroSearch; inputs: Inputs } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const pool = useMemo(() => heroPool(row, catalogue, edits), [row, catalogue, edits]);
  const reference = useMemo(() => referenceOf(member, pool, params), [member, pool, params]);
  const count = lineupCount(member, pool, reference);
  // Two lineups at the least, or one beside a deck that stays as it is.
  const enough = count >= (reference.fixedDeck ? 1 : 2);
  const result =
    found !== null &&
    found.inputs.members === members &&
    found.inputs.plan === plan &&
    found.inputs.params === params &&
    found.inputs.teams === teams &&
    found.inputs.pool === pool
      ? found.search
      : null;

  const change = (next: HeroEdits) => {
    setEdits(next);
    storeEdits(row.gameUid, next);
    setMessage(null);
  };

  const find = async () => {
    setBusy(0);
    setMessage(null);
    const inputs: Inputs = { members, plan, params, teams, pool };
    let lastYield = Date.now();
    try {
      await yieldToBrowser();
      const search = await bestFromHeroes(members, plan, params, member.id, pool, {
        teams,
        onStep: async (done, of) => {
          if (Date.now() - lastYield >= 50) {
            setBusy(of > 0 ? done / of : 0);
            await yieldToBrowser();
            lastYield = Date.now();
          }
        },
      });
      setFound({ search, inputs });
    } finally {
      setBusy(null);
    }
  };

  const use = async (next: Member, nextPlan: Plan) => {
    if (onUse === null) {
      return;
    }
    setBusy(1);
    try {
      if (await onUse(next, nextPlan)) {
        setMessage(t('Your squads are saved: plans now use them for you.'));
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const best = result?.best ?? null;
  const today = result?.today ?? null;
  const gain = best !== null && today !== null ? best.total / today.total - 1 : null;
  const same = gain !== null && gain < WORTH_CHANGING;

  return (
    <div className="panel">
      <h3>{t('Squads from heroes')}</h3>
      <p className="note">
        {t(
          'Builds the squads from the heroes the game has shown in rally lineups and the arena deck, and picks who defends the city. Everybody else stays as the plan has them, and the burn guard still asks for what the city holds today.',
        )}
      </p>
      {pool.unknown.length > 0 && (
        <p className="note">
          {t(
            'The power of {heroes} is not known, so the arena deck stays as the garrison. Type their power below to let them move too.',
            { heroes: pool.unknown.join(', ') },
          )}
        </p>
      )}
      {!enough && (
        <p className="note">
          {t('{count} heroes known: not enough for a garrison and a squad. Add more below.', {
            count: pool.heroes.length,
          })}
        </p>
      )}
      <div className="siege-toolbar">
        <button disabled={busy !== null || !enough} onClick={() => void find()} type="button">
          {t('Find the best squads')}
        </button>
        {busy !== null && (
          <span className="note">{t('Working… {pct}', { pct: percent(busy) })}</span>
        )}
        {message && <span className="note">{message}</span>}
      </div>
      {result !== null && best === null && (
        <p className="note">
          {t('Nothing found that keeps the burn guard. Lower it, or add heroes.')}
        </p>
      )}
      {best !== null && (
        <>
          <p>
            {same
              ? t("Today's squads are already about the best these heroes can do: {best}.", {
                  best: points(best.total),
                })
              : today === null
                ? member.squads.length === 0
                  ? t('The best found scores {best}. No squads of today to compare it with.', {
                      best: points(best.total),
                    })
                  : t(
                      "The best found scores {best}. Today's squads cannot be compared: a hero in them has no known power.",
                      { best: points(best.total) },
                    )
                : t(
                    "Today's squads, placed as well as they can be, score {today}. The best found scores {best}, {gain} more.",
                    {
                      today: points(today.total),
                      best: points(best.total),
                      gain: `${((gain ?? 0) * 100).toFixed(1)}%`,
                    },
                  )}{' '}
            {!same && onUse !== null && (
              <button
                className="primary"
                disabled={busy !== null}
                onClick={() => void use(best.member, best.plan)}
                type="button"
              >
                {t('Use as my siege squads')}
              </button>
            )}
          </p>
          {!same && <Lineups members={members} member={best.member} plan={best.plan} />}
          {!same && onUse === null && (
            <p className="note">
              {t("Only {name}'s own account can save these as their squads.", {
                name: member.name,
              })}
            </p>
          )}
          <p className="note">
            {pool.readings > 0
              ? t(
                  'Squad CP is worked out from hero power and {count} of their own lineups: usually within about 15% of the real one.',
                  { count: pool.readings },
                )
              : t(
                  "Squad CP is worked out from hero power at an average player's level: none of their own lineups has been seen.",
                )}
          </p>
        </>
      )}
      <HeroList catalogue={catalogue} edits={edits} onChange={change} row={row} />
    </div>
  );
}

/** The lineups found: who is in each, and where it stands. */
function Lineups({ member, members, plan }: { member: Member; members: Member[]; plan: Plan }) {
  const t = useT();
  // Whoever stays home is not always who defends: with the garrison lineup
  // out, the strongest squad left at home does.
  const keepers = {
    A: keeperOf(member, sentSet(member, plan, 'A')),
    B: keeperOf(member, sentSet(member, plan, 'B')),
  };
  const where = (squad: Squad, phase: Phase) => {
    const id = plan[squad.id]?.[phase] ?? null;
    if (id !== null) {
      return members.find((m) => m.id === id)?.name ?? id;
    }
    return keepers[phase] === squad ? t('Defends the city') : t('Stay home');
  };
  const hasHome = member.squads.some((q) => q.home);
  return (
    <ul className="siege-lineups">
      {!hasHome && member.garrisonHeroes && member.garrisonHeroes.length > 0 && (
        <li>
          <strong>{t('Garrison')}</strong> <span className="muted">{cp(member.gFull)}</span>
          <div className="siege-heroes">{member.garrisonHeroes.join(' · ')}</div>
        </li>
      )}
      {member.squads.map((q, index) => {
        const entry = plan[q.id];
        const recall = entry?.recall ?? null;
        const out = entry !== undefined && (entry.A !== null || entry.B !== null);
        return (
          <li key={q.id}>
            <strong>
              {q.home ? t('Garrison') : t('Squad {n}', { n: hasHome ? index : index + 1 })}
            </strong>{' '}
            <span className="muted">{cp(q.cp)}</span>
            <div className="siege-heroes">{q.heroes.join(' · ')}</div>
            <div className="siege-walk">
              {t('Waves 1–20')}: {where(q, 'A')} · {t('Waves 21–25')}: {where(q, 'B')}
              {out && (
                <>
                  {' · '}
                  {t('Comes home')}:{' '}
                  {recall === null
                    ? t('When beaten')
                    : t('Called back below {pct}', { pct: percent(recall) })}
                </>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const CLASSES = Object.keys(TROOP_CLASSES).map(Number);

/** The heroes the search works with: correct a power, leave one out, add one. */
function HeroList({
  row,
  catalogue,
  edits,
  onChange,
}: {
  row: GameMember;
  catalogue: HeroCatalogue | undefined;
  edits: HeroEdits;
  onChange: (edits: HeroEdits) => void;
}) {
  const t = useT();
  const [sort, setSort] = useState<SortState | null>({ key: 'power', direction: 'desc' });
  const [query, setQuery] = useState('');
  const [only, setOnly] = useState<number | null>(null);
  const [adding, setAdding] = useState('');
  const [addPower, setAddPower] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const rows = useMemo(() => heroRows(row, catalogue, edits), [row, catalogue, edits]);
  const shown = useMemo(
    () =>
      sortRows(
        searchRows(
          rows.filter((r) => only === null || r.troopClass === only),
          query,
          ['name'],
        ),
        sort,
      ),
    [rows, only, query, sort],
  );
  const onSort = (key: string) => setSort((current) => nextSort(current, key));
  const known = new Set(rows.map((r) => r.id));
  const missing = [...(catalogue?.values() ?? [])]
    .filter((h) => !known.has(h.hero_id))
    .map((h) => ({ id: h.hero_id, name: heroName(catalogue, h.hero_id) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const type = (id: number, text: string) => {
    if (text.trim() === '') {
      setProblem(null);
      onChange(withEdit(edits, id, undefined));
      return;
    }
    const power = parsePower(text);
    if (power === null) {
      setProblem(t('"{text}" is not a hero power: write 6,103,600 or 6.1M.', { text }));
      return;
    }
    setProblem(null);
    onChange(withEdit(edits, id, power));
  };
  const toggle = (hero: HeroRow) => {
    if (hero.used) {
      // A hero only ever typed in goes away; one the game showed is kept out.
      const seen = heroRows(row, catalogue, {}).some((r) => r.id === hero.id && r.power !== null);
      onChange(withEdit(edits, hero.id, seen ? null : undefined));
    } else {
      onChange(withEdit(edits, hero.id, undefined));
    }
  };

  return (
    <details className="siege-pool" open={rows.length < SQUAD_SIZE * 2}>
      <summary>
        {t('Heroes to build from: {count}', { count: rows.filter((r) => r.used).length })}
      </summary>
      <p className="note">
        {t(
          'Each at the power last seen. Correct one, leave one out, or add a hero the game has not shown yet. Kept in this browser.',
        )}
      </p>
      <TableSearch
        filtered={only !== null}
        label={t('Search heroes')}
        onChange={setQuery}
        shown={shown.length}
        total={rows.length}
        unit={t('[unit] heroes')}
        value={query}
      >
        {[null, ...CLASSES].map((value) => (
          <button
            aria-pressed={only === value}
            className="filter-chip"
            key={value ?? 'all'}
            onClick={() => setOnly(value)}
            type="button"
          >
            {value === null ? t('All classes') : troopClassName(value)}
          </button>
        ))}
      </TableSearch>
      <div className="table-wrap">
        <table className="compact">
          <thead>
            <tr>
              <SortableTh className="label" onSort={onSort} sort={sort} sortKey="name">
                {t('Hero')}
              </SortableTh>
              <SortableTh onSort={onSort} sort={sort} sortKey="troopClass">
                {t('Class')}
              </SortableTh>
              <SortableTh numeric onSort={onSort} sort={sort} sortKey="power">
                {t('Power')}
              </SortableTh>
              <SortableTh onSort={onSort} sort={sort} sortKey="seen">
                {t('Seen')}
              </SortableTh>
              <SortableTh onSort={onSort} sort={sort} sortKey="used">
                {t('Use')}
              </SortableTh>
            </tr>
          </thead>
          <tbody>
            {shown.map((hero) => (
              <tr key={hero.id}>
                <th className="label" scope="row">
                  {hero.name}
                </th>
                <td>{hero.troopClass === null ? '—' : troopClassName(hero.troopClass)}</td>
                <td className="num">
                  <PowerInput
                    disabled={!hero.used && hero.power !== null}
                    label={t('Power of {hero}', { hero: hero.name })}
                    onCommit={(text) => type(hero.id, text)}
                    value={hero.power}
                  />
                </td>
                <td>
                  {hero.source === 'manual'
                    ? t('Typed')
                    : `${hero.source === 'arena' ? t('Arena deck') : t('Rally')} ${hero.seen?.slice(5) ?? ''}`}
                </td>
                <td>
                  <input
                    aria-label={t('Use {hero}', { hero: hero.name })}
                    checked={hero.used}
                    disabled={hero.power === null}
                    onChange={() => toggle(hero)}
                    type="checkbox"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      {missing.length > 0 && (
        <form
          className="siege-toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            const id = Number(adding);
            if (adding === '' || addPower.trim() === '') {
              return;
            }
            type(id, addPower);
            if (parsePower(addPower) !== null) {
              setAdding('');
              setAddPower('');
            }
          }}
        >
          <label>
            {t('Add hero')}
            <select onChange={(e) => setAdding(e.target.value)} value={adding}>
              <option value="">—</option>
              {missing.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('Power')}
            <input
              onChange={(e) => setAddPower(e.target.value)}
              placeholder="6.1M"
              size={10}
              value={addPower}
            />
          </label>
          <button disabled={adding === '' || addPower.trim() === ''} type="submit">
            {t('Add')}
          </button>
        </form>
      )}
    </details>
  );
}

/** A power that is read when the field is left, not on every key. */
function PowerInput({
  value,
  label,
  disabled,
  onCommit,
}: {
  value: number | null;
  label: string;
  disabled: boolean;
  onCommit: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      aria-label={label}
      className="siege-power"
      disabled={disabled}
      onBlur={() => {
        if (draft !== null) {
          onCommit(draft);
          setDraft(null);
        }
      }}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        }
      }}
      size={10}
      value={draft ?? value?.toLocaleString('en-US') ?? ''}
    />
  );
}
