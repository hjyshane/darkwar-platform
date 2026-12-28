// The Merchant builder with typed people: names, powers and who may lead in;
// teams, spots and coordinates out. It reads no roster and none of the
// alliance's plans, so it is the same page for everybody (typedPeople.ts).

import { useMemo, useRef, useState } from 'react';
import { Explain } from '../../components/Explain';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { Tabs } from '../../components/ui/Tabs';
import { useT } from '../../lib/i18n';
import { OUR_SERVER } from '../../lib/serverClash';
import { type SortState, nextSort, searchRows, sortRows } from '../../lib/tableControls';
import { SERVER_ZONE, zonedDayKey } from '../../lib/timezone';
import { PlanBar } from '../personalPlans/PlanBar';
import { PowerInput } from '../personalPlans/PowerInput';
import { CopyButton, TeamEditor, TeamTabs, levelLabel, teamText, teamTitle } from './teamViews';
import {
  type Draft,
  LEVELS,
  type Level,
  type Tier,
  addTeam,
  moveSeat,
  problemsOf,
  teamTotals,
  upcomingWars,
  usualTeams,
} from './tradeShop';
import {
  MAX_NAME,
  MAX_PEOPLE,
  MAX_TEAMS,
  type TypedPerson,
  type TypedPlan,
  boundedDraft,
  buildTeams,
  candidateOf,
  planFromJson,
  planToJson,
  withLevel,
  withoutPerson,
} from './typedPeople';

const staysOpen = (hash: string) => /^#\/(merchant-builder|trade-shop)(\?|$)/.test(hash);
const NO_TIERS: ReadonlyMap<string, Tier> = new Map();

function blankDefaults(): { level: Level; homeServer: number } {
  const today = zonedDayKey(new Date().toISOString(), SERVER_ZONE);
  return { level: upcomingWars(today, 1)[0]?.level ?? 1, homeServer: OUR_SERVER };
}

export function ManualMerchant() {
  const t = useT();
  // Fixed for the visit: a plan opened after midnight must not look edited.
  const [defaults] = useState(blankDefaults);
  const clean = (stored: unknown) => planToJson(planFromJson(stored, defaults));
  const [plan, setPlan] = useState<TypedPlan>(() => planFromJson(null, defaults));
  // Another plan is another set of boxes, half-typed text included.
  const [round, setRound] = useState(0);
  const [picked, setPicked] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const { people, draft, level, homeServer } = plan;
  const setDraft = (next: Draft) => setPlan((now) => ({ ...now, draft: next }));

  const byId = useMemo(() => new Map(people.map((p) => [p.id, candidateOf(p)])), [people]);
  const nameOf = (id: string) => byId.get(id)?.name.trim() || t('No name');
  const shown = Math.min(picked, Math.max(0, draft.teams.length - 1));
  const team = draft.teams[shown];
  const totals = teamTotals(draft, byId);
  const problems = problemsOf(draft);
  const leaders = people.filter((p) => p.leader).length;
  const unplaced = people.length - draft.seats.length;

  const build = () => {
    const teams = draft.teams.length > 0 ? draft.teams : usualTeams(level, homeServer);
    const next = { ...plan, draft: { teams, seats: [] } };
    setDraft({ teams, seats: buildTeams(next) });
    setPicked(0);
    setConfirming(false);
  };

  return (
    <>
      <div className="panel">
        <PlanBar
          body={planToJson(plan)}
          clean={clean}
          kind="merchant"
          onOpen={(stored) => {
            setPlan(planFromJson(stored, defaults));
            setPicked(0);
            setConfirming(false);
            setRound((n) => n + 1);
          }}
          placeholder={t('e.g. Friday, two teams')}
          staysOpen={staysOpen}
        />
      </div>

      <People
        key={`people-${round}`}
        nameOf={nameOf}
        onChange={setPlan}
        plan={plan}
        unplaced={unplaced}
      />

      <div className="panel">
        <h3>{t('Teams')}</h3>
        <Tabs
          items={LEVELS.map((l) => ({ id: l, label: levelLabel(l, t) }))}
          label={t('Shop level')}
          onChange={(next) => setPlan((now) => withLevel(now, next))}
          value={level}
        />
        <div className="tw-toolbar">
          <label>
            {t('Your server')}
            <input
              className="tw-server"
              inputMode="numeric"
              onChange={(event) =>
                setPlan((now) => ({
                  ...now,
                  homeServer: Math.min(99_999, Number(event.target.value.replace(/\D/g, ''))),
                }))
              }
              value={homeServer || ''}
            />
          </label>
          {draft.teams.length === 0 && (
            <button
              disabled={homeServer === 0}
              onClick={() => {
                setDraft({ ...draft, teams: usualTeams(level, homeServer) });
                setPicked(0);
              }}
              type="button"
            >
              {t('Use the usual teams')}
            </button>
          )}
          <button
            disabled={homeServer === 0 || draft.teams.length >= MAX_TEAMS}
            onClick={() => {
              setDraft(
                addTeam(draft, { serverId: homeServer, label: '', shopX: null, shopY: null }),
              );
              setPicked(draft.teams.length);
            }}
            type="button"
          >
            {t('Add a team')}
          </button>
          {confirming ? (
            <>
              <span>{t('Replace everyone placed?')}</span>
              <button onClick={build} type="button">
                {t('Yes, build again')}
              </button>
              <button onClick={() => setConfirming(false)} type="button">
                {t('Cancel')}
              </button>
            </>
          ) : (
            <button
              className="primary"
              disabled={people.length === 0 || homeServer === 0}
              onClick={() => (draft.seats.length > 0 ? setConfirming(true) : build())}
              type="button"
            >
              {t('Auto-build')}
            </button>
          )}
          {draft.teams.length > 0 && (
            <CopyButton
              label={t('Copy all coordinates')}
              text={draft.teams.map((_, i) => teamText(level, draft, i, nameOf, t)).join('\n\n')}
            />
          )}
        </div>

        {problems.includes('half-shop') && (
          <p className="error" role="alert">
            {t('A shop needs both X and Y, or neither.')}
          </p>
        )}
        {problems.includes('no-server') && (
          <p className="error" role="alert">
            {t('Every team needs a server number.')}
          </p>
        )}
        {people.length > 0 && draft.teams.length > leaders && (
          <p className="note">
            {t('{teams} teams, but only {leaders} people marked May lead.', {
              teams: draft.teams.length,
              leaders,
            })}
          </p>
        )}

        {team === undefined ? (
          <p className="empty">
            {people.length === 0
              ? t('Add people first, then auto-build the teams.')
              : t('No teams yet. Use the usual teams, add one, or auto-build.')}
          </p>
        ) : (
          <>
            <TeamTabs
              draft={draft}
              nameOf={nameOf}
              onChange={setPicked}
              powerOf={(id) => byId.get(id)?.arenaPower ?? null}
              value={shown}
            />
            <TeamEditor
              byId={byId}
              draft={draft}
              index={shown}
              // A fresh search and sort for each team.
              key={`${round}-${shown}`}
              level={level}
              nameOf={nameOf}
              onChange={(next) => setDraft(boundedDraft(next))}
              team={team}
              tiers={NO_TIERS}
              totals={totals[shown] ?? { people: 0, spots: 0, arena: 0 }}
              typed
            />
          </>
        )}
        <Explain>
          <p className="note">
            {t(
              'Each team holds one shop. Inner spots are the eight bases that seal the shop’s territory; outer spots are a second ring ten tiles out, so the other side cannot land a base closer than thirteen tiles.',
            )}
          </p>
          <p className="note">
            {t(
              'Auto-build gives each team one of your leaders, sends the strongest to teams on another server, and fills the inner ring before the outer one.',
            )}
          </p>
          <p className="note">
            {t('Names here are only text: they are not linked to any player or account.')}
          </p>
        </Explain>
      </div>
    </>
  );
}

function People({
  plan,
  onChange,
  nameOf,
  unplaced,
}: {
  plan: TypedPlan;
  onChange: (update: (now: TypedPlan) => TypedPlan) => void;
  nameOf: (id: string) => string;
  unplaced: number;
}) {
  const t = useT();
  const { people, draft } = plan;
  const next = useRef(1000);
  const nameBox = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [power, setPower] = useState<number | null>(null);
  const [leader, setLeader] = useState(false);
  // Another box after each person added: PowerInput keeps its own text.
  const [added, setAdded] = useState(0);
  const [query, setQuery] = useState('');
  const [onlyUnplaced, setOnlyUnplaced] = useState(false);
  const [sort, setSort] = useState<SortState | null>(null);
  const onSort = (key: string) => setSort(nextSort(sort, key));
  const seatOf = new Map(draft.seats.map((s) => [s.playerId, s]));
  const all = people.map((p) => ({ ...p, team: seatOf.get(p.id)?.team ?? null }));
  const rows = sortRows(
    searchRows(onlyUnplaced ? all.filter((p) => p.team === null) : all, query, ['name']),
    sort,
  );
  const full = people.length >= MAX_PEOPLE;
  const set = (id: string, patch: Partial<TypedPerson>) =>
    onChange((now) => ({
      ...now,
      people: now.people.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));

  return (
    <div className="panel">
      <h3>{t('People')}</h3>
      <form
        className="typed-fields"
        onSubmit={(event) => {
          event.preventDefault();
          if (name.trim() === '' || full) return;
          const person = { id: `n${next.current++}`, name: name.trim(), power, leader };
          onChange((now) => ({ ...now, people: [...now.people, person] }));
          setName('');
          setPower(null);
          setLeader(false);
          setAdded((n) => n + 1);
          nameBox.current?.focus();
        }}
      >
        <label>
          {t('Name')}
          <input
            autoComplete="off"
            maxLength={MAX_NAME}
            onChange={(event) => setName(event.target.value)}
            ref={nameBox}
            value={name}
          />
        </label>
        <div className="typed-field">
          <span>{t('Squad 1 power')}</span>
          <PowerInput
            key={added}
            label={t('Squad 1 power')}
            live
            onChange={setPower}
            placeholder="180M"
            value={power}
          />
        </div>
        <label className="check">
          <input
            checked={leader}
            onChange={(event) => setLeader(event.target.checked)}
            type="checkbox"
          />
          {t('May lead')}
        </label>
        <button className="primary" disabled={name.trim() === '' || full} type="submit">
          {t('Add')}
        </button>
      </form>
      {full && <p className="note">{t('A plan holds {count} people.', { count: MAX_PEOPLE })}</p>}

      {people.length === 0 ? (
        <p className="empty">{t('Nobody yet. Type a name and press Enter to add it.')}</p>
      ) : (
        <>
          <TableSearch
            filtered={onlyUnplaced}
            label={t('Find a person')}
            onChange={setQuery}
            shown={rows.length}
            total={people.length}
            unit={t('people')}
            value={query}
          >
            <label className="typed-only">
              <input
                checked={onlyUnplaced}
                onChange={(event) => setOnlyUnplaced(event.target.checked)}
                type="checkbox"
              />{' '}
              {t('Not in a team')} · {unplaced}
            </label>
          </TableSearch>
          <div className="table-wrap">
            <table className="compact typed-people">
              <thead>
                <tr>
                  <SortableTh className="label" onSort={onSort} sort={sort} sortKey="name">
                    {t('Name')}
                  </SortableTh>
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="power">
                    {t('Squad 1 power')}
                  </SortableTh>
                  <SortableTh onSort={onSort} sort={sort} sortKey="leader">
                    {t('May lead')}
                  </SortableTh>
                  <SortableTh onSort={onSort} sort={sort} sortKey="team">
                    {t('Team')}
                  </SortableTh>
                  <th scope="col">
                    <span className="visually-hidden">{t('Remove')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <th className="label" scope="row">
                      <NameInput
                        label={t('Name')}
                        onChange={(value) => set(p.id, { name: value })}
                        value={p.name}
                      />
                    </th>
                    <td className="num">
                      <PowerInput
                        label={t('{name}: power', { name: nameOf(p.id) })}
                        onChange={(value) => set(p.id, { power: value })}
                        value={p.power}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={t('{name} may lead', { name: nameOf(p.id) })}
                        checked={p.leader}
                        onChange={(event) => set(p.id, { leader: event.target.checked })}
                        type="checkbox"
                      />
                    </td>
                    <td>
                      <select
                        aria-label={t('Team')}
                        onChange={(event) => {
                          const { value } = event.target;
                          onChange((now) => ({
                            ...now,
                            draft: moveSeat(now.draft, p.id, value === '' ? null : Number(value)),
                          }));
                        }}
                        value={p.team === null ? '' : String(p.team)}
                      >
                        <option value="">—</option>
                        {draft.teams.map((team, i) => (
                          // biome-ignore lint/suspicious/noArrayIndexKey: a team is its index; seats point at it by index
                          <option key={i} value={i}>
                            {teamTitle(team, i, t)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <button
                        aria-label={t('Remove {name}', { name: nameOf(p.id) })}
                        onClick={() => onChange((now) => withoutPerson(now, p.id))}
                        type="button"
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

/** A name in a sorted table: handed over on leaving the box, so the row does
 * not move while it is being typed. An emptied name goes back to what it was. */
function NameInput({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const text = draft?.trim() ?? '';
    if (text !== '' && text !== value) onChange(text);
    setDraft(null);
  };
  return (
    <input
      aria-label={label}
      maxLength={MAX_NAME}
      onBlur={commit}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
      }}
      value={draft ?? value}
    />
  );
}
