// The Teams tab (0394): the hive as the map last showed it, and teams drawn
// on it — a box dragged over cities, a click on one, or a split by distance.
// The searches keep each member's squads inside their team while the switch
// above the tabs is on. Teams are saved with the members.

import { useMemo, useState } from 'react';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { useT } from '../../lib/i18n';
import { useTableView } from '../../lib/useTableView';
import { TeamsMap, citiesOf } from './TeamsMap';
import { cp, points } from './format';
import type { Evaluation, Member } from './model';
import { type Box, autoTeams, inBox, paintTeams, pointOf } from './teams';

/** How many teams the pickers offer: every team in use, every one added with
 * the button since, the one chosen under "Put in", and always at least one.
 *
 * THERE USED TO BE NO BUTTON. The list offered the teams in use and one more,
 * so with Team 1 and Team 2 empty-handed it read as "two teams, fixed": Team 3
 * only appeared once somebody had been put in Team 2.
 *
 * THE CHOSEN TEAM STAYS. Move Team 2's last member out while Team 2 is chosen
 * and it would leave the list: the picker would read "No team" while a click
 * on the map still put cities in Team 2. */
export function teamsOffered(highest: number, added: number, chosen = 0): number {
  return Math.max(1, highest, added, chosen);
}

/** What the "Teams" box asks the split for: a whole number, at least one. An
 * emptied box is left empty while typing rather than snapping back to 1 — that
 * snap turned "3" typed over "2" into "13". */
export function countFrom(text: string): number {
  return Math.max(1, Math.floor(Number(text)) || 1);
}

/** A team's colour: the chart series, round again after ten. */
function colour(team: number | undefined): string {
  return team === undefined ? 'var(--fg-muted)' : `var(--chart-${((team - 1) % 10) + 1})`;
}

interface TeamRow {
  team: number;
  members: number;
  garrison: number;
  squads: number;
  spread: number;
  score: number;
}

interface CityRow {
  id: string;
  name: string;
  x: number | null;
  y: number | null;
  seen: string;
  team: number;
}

const CITY_SEARCH: readonly (keyof CityRow & string)[] = ['name'];
const NO_SEARCH: readonly (keyof TeamRow & string)[] = [];

export function TeamsView({
  members,
  evaluation,
  onTeams,
}: {
  members: Member[];
  evaluation: Evaluation;
  /** Member id → team, null to take one out of their team. */
  onTeams: (assign: ReadonlyMap<string, number | null>) => void;
}) {
  const t = useT();
  const placed = members.filter((m) => m.pos != null);
  const highest = Math.max(0, ...members.map((m) => m.team ?? 0));
  const [paint, setPaint] = useState(1);
  const [countText, setCountText] = useState(String(Math.max(1, Math.round(placed.length / 8))));
  const [added, setAdded] = useState(0);
  const offered = teamsOffered(highest, added, paint);
  const cities = useMemo(() => citiesOf(members), [members]);

  const teamRows = useMemo<TeamRow[]>(() => {
    const byTeam = new Map<number, Member[]>();
    for (const m of members) {
      if (m.team !== undefined) {
        byTeam.set(m.team, [...(byTeam.get(m.team) ?? []), m]);
      }
    }
    return [...byTeam.entries()].map(([team, list]) => {
      const where = list.flatMap((m) => (m.pos == null ? [] : [pointOf(m.pos)]));
      const cx = where.reduce((s, p) => s + p.x, 0) / Math.max(1, where.length);
      const cy = where.reduce((s, p) => s + p.y, 0) / Math.max(1, where.length);
      return {
        team,
        members: list.length,
        garrison: list.reduce((s, m) => s + (m.gFull ?? 0), 0),
        squads: list.reduce(
          (s, m) => s + m.squads.filter((q) => !q.home).reduce((a, q) => a + q.cp, 0),
          0,
        ),
        // Mean tiles from the team's middle: how far its squads walk.
        spread:
          where.length === 0
            ? 0
            : Math.round(
                (where.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / where.length) * 10,
              ) / 10,
        score: list.reduce((s, m) => s + (evaluation.members[m.id]?.total ?? 0), 0),
      };
    });
  }, [members, evaluation]);
  const teamsView = useTableView(teamRows, NO_SEARCH, { key: 'team', direction: 'asc' });

  const cityRows = useMemo<CityRow[]>(
    () =>
      members.map((m) => {
        const p = m.pos == null ? null : pointOf(m.pos);
        return {
          id: m.id,
          name: m.name,
          x: p?.x ?? null,
          y: p?.y ?? null,
          seen: m.posSeen ?? '',
          team: m.team ?? 0,
        };
      }),
    [members],
  );
  const citiesView = useTableView(cityRows, CITY_SEARCH, { key: 'team', direction: 'asc' });

  const assign = (ids: readonly string[]) => {
    if (ids.length > 0) {
      onTeams(paintTeams(members, ids, paint));
    }
  };
  // The cities the member search finds, ringed and named on the map.
  const found = useMemo(
    () => (citiesView.query.trim() === '' ? null : new Set(citiesView.view.map((r) => r.id))),
    [citiesView.query, citiesView.view],
  );
  const addTeam = () => {
    const next = offered + 1;
    setAdded(next);
    setPaint(next);
  };

  // The teams offered, and none.
  const teamChoices = [
    <option key={0} value={0}>
      {t('No team')}
    </option>,
    ...Array.from({ length: offered }, (_, i) => i + 1).map((n) => (
      <option key={n} value={n}>
        {t('Team {n}', { n })}
      </option>
    )),
  ];

  return (
    <div className="panel">
      <p className="note">
        {t(
          'Cities where the map last saw them, or the rally they were last worked out from. Drag a box over cities to put them in the team chosen, or click one.',
        )}
      </p>
      <div className="siege-toolbar">
        <label>
          {t('Put in')}
          <select
            aria-label={t('Team to put cities in')}
            onChange={(e) => setPaint(Number(e.target.value))}
            value={paint}
          >
            {teamChoices}
          </select>
        </label>
        <button onClick={addTeam} type="button">
          {t('Add a team')}
        </button>
        <label>
          {t('Teams')}
          <input
            className="siege-count"
            max={Math.max(1, placed.length)}
            min={1}
            onChange={(e) => setCountText(e.target.value)}
            type="number"
            value={countText}
          />
        </label>
        <button
          disabled={placed.length === 0}
          onClick={() => onTeams(autoTeams(members, countFrom(countText)))}
          type="button"
        >
          {t('Split by distance')}
        </button>
        <button
          disabled={highest === 0}
          onClick={() => {
            onTeams(new Map(members.map((m) => [m.id, null])));
            setAdded(0);
            setPaint(1);
          }}
          type="button"
        >
          {t('Clear teams')}
        </button>
        {placed.length < members.length && (
          <span className="note">
            {t('{count} without a city on record', { count: members.length - placed.length })}
          </span>
        )}
      </div>

      {/* Above the map, not under it: a name typed here rings that city on
          the map as well as filtering the table at the bottom. */}
      <TableSearch
        label={t('Search a member')}
        onChange={citiesView.setQuery}
        shown={citiesView.shown}
        total={citiesView.total}
        unit={t('members')}
        value={citiesView.query}
      />
      {cities.length > 0 && (
        <>
          <p className="note">
            {t(
              'Ctrl + wheel or a pinch zooms. Hold Ctrl, or switch to Move, to drag the map. A tap or a box over cities already in the team chosen takes them out.',
            )}
          </p>
          <TeamsMap
            cities={cities}
            colour={colour}
            found={found}
            onPick={(id) => assign([id])}
            onPickBox={(box: Box) => assign(inBox(members, box))}
          />
        </>
      )}

      {teamRows.length > 0 && (
        <div className="table-wrap">
          <table className="compact">
            <thead>
              <tr>
                <SortableTh
                  className="label"
                  onSort={teamsView.onSort}
                  sort={teamsView.sort}
                  sortKey="team"
                >
                  {t('Team')}
                </SortableTh>
                <SortableTh
                  numeric
                  onSort={teamsView.onSort}
                  sort={teamsView.sort}
                  sortKey="members"
                >
                  {t('Members')}
                </SortableTh>
                <SortableTh
                  numeric
                  onSort={teamsView.onSort}
                  sort={teamsView.sort}
                  sortKey="garrison"
                >
                  {t('Garrison CP')}
                </SortableTh>
                <SortableTh
                  numeric
                  onSort={teamsView.onSort}
                  sort={teamsView.sort}
                  sortKey="squads"
                >
                  {t('Squads CP')}
                </SortableTh>
                <SortableTh
                  numeric
                  onSort={teamsView.onSort}
                  sort={teamsView.sort}
                  sortKey="spread"
                >
                  {t('Tiles from the middle')}
                </SortableTh>
                <SortableTh numeric onSort={teamsView.onSort} sort={teamsView.sort} sortKey="score">
                  {t('Predicted score')}
                </SortableTh>
              </tr>
            </thead>
            <tbody>
              {teamsView.view.map((row) => (
                <tr key={row.team}>
                  <th className="label" scope="row">
                    <span
                      aria-hidden="true"
                      className="siege-swatch"
                      style={{ background: colour(row.team) }}
                    />
                    {t('Team {n}', { n: row.team })}
                  </th>
                  <td className="num">{row.members}</td>
                  <td className="num">{cp(row.garrison)}</td>
                  <td className="num">{cp(row.squads)}</td>
                  <td className="num">{row.spread}</td>
                  <td className="num">{points(row.score)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="table-wrap">
        <table className="compact">
          <thead>
            <tr>
              <SortableTh
                className="label"
                onSort={citiesView.onSort}
                sort={citiesView.sort}
                sortKey="name"
              >
                {t('Member')}
              </SortableTh>
              <SortableTh numeric onSort={citiesView.onSort} sort={citiesView.sort} sortKey="x">
                X
              </SortableTh>
              <SortableTh numeric onSort={citiesView.onSort} sort={citiesView.sort} sortKey="y">
                Y
              </SortableTh>
              <SortableTh onSort={citiesView.onSort} sort={citiesView.sort} sortKey="seen">
                {t('Seen on the map')}
              </SortableTh>
              <SortableTh onSort={citiesView.onSort} sort={citiesView.sort} sortKey="team">
                {t('Team')}
              </SortableTh>
            </tr>
          </thead>
          <tbody>
            {citiesView.view.map((row) => (
              <tr key={row.id}>
                <th className="label" scope="row">
                  {row.name}
                </th>
                <td className="num">{row.x ?? '—'}</td>
                <td className="num">{row.y ?? '—'}</td>
                <td>{row.seen || '—'}</td>
                <td>
                  <select
                    aria-label={t('Team for {name}', { name: row.name })}
                    onChange={(e) => {
                      const team = Number(e.target.value);
                      onTeams(new Map([[row.id, team === 0 ? null : team]]));
                    }}
                    value={row.team}
                  >
                    {teamChoices}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
