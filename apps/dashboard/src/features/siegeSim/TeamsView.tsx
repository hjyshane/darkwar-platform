// The Teams tab (0394): the hive as the map last showed it, and teams drawn
// on it — a box dragged over cities, a click on one, or a split by distance.
// The searches keep each member's squads inside their team while the switch
// above the tabs is on. Teams are saved with the members.

import { type PointerEvent, useMemo, useState } from 'react';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { useT } from '../../lib/i18n';
import { useTableView } from '../../lib/useTableView';
import { cp, points } from './format';
import type { Evaluation, Member } from './model';
import { type Box, type Point, autoTeams, inBox, pointOf } from './teams';

const PAD = 2;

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
  const [count, setCount] = useState(Math.max(1, Math.round(placed.length / 8)));
  const [drag, setDrag] = useState<Box | null>(null);

  const bounds = useMemo(() => {
    const points = placed.map((m) => pointOf(m.pos as number));
    if (points.length === 0) {
      return null;
    }
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    return {
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minY: Math.min(...ys),
      maxY: Math.max(...ys),
    };
  }, [placed]);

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

  // The map counts y upward, the screen downward: a tile's row on screen is
  // maxY - y, and the flip is undone here and nowhere else.
  const tileAt = (e: PointerEvent<SVGSVGElement>): Point | null => {
    const svg = e.currentTarget;
    const matrix = svg.getScreenCTM?.();
    if (!matrix || bounds === null) {
      return null;
    }
    const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
    return { x: Math.floor(at.x), y: bounds.maxY - Math.floor(at.y) };
  };
  const assign = (box: Box) => {
    const ids = inBox(members, box);
    if (ids.length > 0) {
      onTeams(new Map(ids.map((id) => [id, paint === 0 ? null : paint])));
    }
  };

  // The teams there are, one more to start, and none.
  const teamChoices = [
    <option key={0} value={0}>
      {t('No team')}
    </option>,
    ...Array.from({ length: highest + 1 }, (_, i) => i + 1).map((n) => (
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
        <label>
          {t('Teams')}
          <input
            className="siege-count"
            max={Math.max(1, placed.length)}
            min={1}
            onChange={(e) => setCount(Math.max(1, Number(e.target.value) || 1))}
            type="number"
            value={count}
          />
        </label>
        <button
          disabled={placed.length === 0}
          onClick={() => onTeams(autoTeams(members, count))}
          type="button"
        >
          {t('Split by distance')}
        </button>
        <button
          disabled={highest === 0}
          onClick={() => onTeams(new Map(members.map((m) => [m.id, null])))}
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

      {bounds !== null && (
        <svg
          aria-label={t('Member cities')}
          className="siege-map"
          onPointerDown={(e) => {
            const at = tileAt(e);
            if (at !== null) {
              e.currentTarget.setPointerCapture?.(e.pointerId);
              setDrag({ x0: at.x, y0: at.y, x1: at.x, y1: at.y });
            }
          }}
          onPointerMove={(e) => {
            const at = tileAt(e);
            if (drag !== null && at !== null) {
              setDrag({ ...drag, x1: at.x, y1: at.y });
            }
          }}
          onPointerUp={() => {
            if (drag !== null) {
              assign(drag);
            }
            setDrag(null);
          }}
          role="img"
          viewBox={`${bounds.minX - PAD} ${-PAD} ${bounds.maxX - bounds.minX + 1 + PAD * 2} ${
            bounds.maxY - bounds.minY + 1 + PAD * 2
          }`}
        >
          {placed.map((m) => {
            const p = pointOf(m.pos as number);
            return (
              <circle
                cx={p.x + 0.5}
                cy={bounds.maxY - p.y + 0.5}
                fill={colour(m.team)}
                key={m.id}
                r={0.6}
              >
                <title>
                  {m.team === undefined
                    ? `${m.name} (${p.x}, ${p.y})`
                    : `${m.name} (${p.x}, ${p.y}) · ${t('Team {n}', { n: m.team })}`}
                </title>
              </circle>
            );
          })}
          {drag !== null && (
            <rect
              className="siege-map-box"
              height={Math.abs(drag.y1 - drag.y0) + 1}
              width={Math.abs(drag.x1 - drag.x0) + 1}
              x={Math.min(drag.x0, drag.x1)}
              y={bounds.maxY - Math.max(drag.y0, drag.y1)}
            />
          )}
        </svg>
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

      <TableSearch
        label={t('Search a member')}
        onChange={citiesView.setQuery}
        shown={citiesView.shown}
        total={citiesView.total}
        unit={t('members')}
        value={citiesView.query}
      />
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
