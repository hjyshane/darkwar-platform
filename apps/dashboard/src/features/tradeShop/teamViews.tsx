// The pieces a merchant plan is drawn with: the team cards, the map of spots,
// one team's editor, and the lines to paste into game chat. The alliance's
// plans (TradeShopPage) and a typed one (ManualMerchant) both use them.

import { useState } from 'react';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { Tabs } from '../../components/ui/Tabs';
import { compactNumber } from '../../lib/compactNumber';
import { type Translate, useT } from '../../lib/i18n';
import { shareCoordinate } from '../../lib/shareCoordinate';
import { type SortState, nextSort, searchRows, sortRows } from '../../lib/tableControls';
import { TILE_H, TILE_W } from '../../lib/tileShape';
import { SPOTS, type Spot, spotAt, spotCoordinate } from './geometry';
import { tierScore } from './memberTable';
import { SHOPS, shopNumberAt } from './shops';
import {
  type Candidate,
  type Draft,
  type Level,
  type Seat,
  type TeamDraft,
  type Tier,
  isI5,
  moveSeat,
  removeTeam,
  seatsOf,
  setLeader,
  setSpot,
  updateTeam,
} from './tradeShop';

const compact = compactNumber(1);

export function levelLabel(level: Level, t: Translate): string {
  if (level === 1) return t('Level 1 · Monday');
  if (level === 2) return t('Level 2 · Wednesday');
  return t('Level 3 · Friday');
}

export function tierLabel(tier: Tier, t: Translate): string {
  switch (tier) {
    case 'always':
      return t('◎ Almost always');
    case 'often':
      return t('○ Often');
    case 'sometimes':
      return t('△ Sometimes');
    case 'new':
      return t('New member');
    case 'unknown':
      return t('Unknown');
    default:
      return t('× Rarely');
  }
}

export function spotLabel(spot: Spot | null, t: Translate): string {
  if (spot === null) return t('Standing by');
  return spot.ring === 'inner'
    ? t('Inner {number}', { number: spot.number })
    : t('Outer {number}', { number: spot.number });
}

export function teamTitle(team: TeamDraft, index: number, t: Translate): string {
  const base = t('Team {number} · #{server}', { number: index + 1, server: team.serverId });
  return team.label.trim() === '' ? base : `${base} · ${team.label.trim()}`;
}

/** Leader first, then by spot in fill order, standing by last. */
export function ordered(seats: readonly Seat[]): Seat[] {
  const at = (s: Seat) => {
    const i = SPOTS.findIndex((p) => p.x === s.dx && p.y === s.dy);
    return i === -1 ? SPOTS.length : i;
  };
  return [...seats].sort((a, b) => Number(b.isLeader) - Number(a.isLeader) || at(a) - at(b));
}

/** The team's shop as the game would take it, with our number for it when it
 * is one of this level's: "Shop 2 · #570[X:537 Y:750]". */
export function shopText(level: Level, team: TeamDraft, t: Translate): string {
  if (team.shopX === null || team.shopY === null) return t('shop not set');
  const at = shareCoordinate(team.serverId, { x: team.shopX, y: team.shopY });
  const number = shopNumberAt(level, team.shopX, team.shopY);
  return number === null ? at : `${t('Shop {number}', { number })} · ${at}`;
}

/** A team as lines to paste into game chat: the shop, then one tappable
 * coordinate per base, then who stands by. */
export function teamText(
  level: Level,
  draft: Draft,
  index: number,
  nameOf: (id: string) => string,
  t: Translate,
): string {
  const team = draft.teams[index];
  if (!team) return '';
  const shop = shopText(level, team, t);
  const seats = ordered(seatsOf(draft, index));
  const placed = seats
    .filter((s) => s.dx !== null)
    .map((s) => {
      const at = spotCoordinate(team, s.dx, s.dy) ?? spotLabel(spotAt(s.dx, s.dy), t);
      return `${at} ${nameOf(s.playerId)}${s.isLeader ? ` (${t('Leader')})` : ''}`;
    });
  const standing = seats.filter((s) => s.dx === null).map((s) => nameOf(s.playerId));
  return [
    `${teamTitle(team, index, t)} — ${shop}`,
    ...placed,
    ...(standing.length > 0 ? [`${t('Standing by')}: ${standing.join(', ')}`] : []),
  ].join('\n');
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  const t = useT();
  const [said, setSaid] = useState<string | null>(null);
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setSaid(t('Copied'));
        } catch {
          setSaid(t('Could not copy'));
        }
        setTimeout(() => setSaid(null), 2000);
      }}
      type="button"
    >
      {said ?? label}
    </button>
  );
}

/** The shop, its territory, and the 24 spots: who stands where. */
export function TeamMap({
  seats,
  nameOf,
  highlight,
}: {
  seats: readonly Seat[];
  nameOf: (id: string) => string;
  highlight: ReadonlySet<string>;
}) {
  const t = useT();
  const reach = 12;
  const side = reach * 2 + 1;
  const holder = (spot: Spot) => seats.find((s) => s.dx === spot.x && s.dy === spot.y);
  return (
    <svg
      aria-label={t('Where each base stands round the shop')}
      className="tw-map"
      role="img"
      style={{ aspectRatio: `${side * TILE_W} / ${side * TILE_H}` }}
      viewBox={`${-reach * TILE_W} ${-reach * TILE_H} ${side * TILE_W} ${side * TILE_H}`}
    >
      <g transform={`scale(${TILE_W} ${TILE_H})`}>
        <rect className="territory" height={17} width={17} x={-8} y={-8} />
        <rect className="shop" height={5} width={5} x={-2} y={-2} />
        {SPOTS.map((spot) => {
          const seat = holder(spot);
          const classes = [
            'spot',
            seat ? 'taken' : '',
            seat?.isLeader ? 'leader' : '',
            seat && highlight.has(seat.playerId) ? 'mine' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <rect
              className={classes}
              height={3}
              key={`${spot.x},${spot.y}`}
              width={3}
              x={spot.x - 1}
              y={spot.y - 1}
            >
              <title>
                {spotLabel(spot, t)}
                {seat ? ` — ${nameOf(seat.playerId)}` : ''}
              </title>
            </rect>
          );
        })}
      </g>
      {SPOTS.map((spot) => {
        const seat = holder(spot);
        if (!seat) return null;
        return (
          <text
            className={seat.isLeader ? 'leader' : undefined}
            dominantBaseline="central"
            fontSize={TILE_H * 0.9}
            key={`${spot.x},${spot.y}`}
            textAnchor="middle"
            x={(spot.x + 0.5) * TILE_W}
            y={(spot.y + 0.5) * TILE_H}
          >
            {nameOf(seat.playerId).slice(0, 6)}
          </text>
        );
      })}
    </svg>
  );
}
/** One small card per team — its leader, head count and power — that picks
 * which team the big card below shows. One team at a time keeps a seven-team
 * Monday from filling the page (owner, 2026-12-11). */
export function TeamTabs({
  draft,
  value,
  onChange,
  nameOf,
  powerOf,
  mine,
}: {
  draft: Draft;
  value: number;
  onChange: (index: number) => void;
  nameOf: (id: string) => string;
  powerOf?: (id: string) => number | null;
  mine?: ReadonlySet<number>;
}) {
  const t = useT();
  return (
    <Tabs
      className="tw-team-tabs"
      items={draft.teams.map((team, index) => {
        const seats = seatsOf(draft, index);
        const leader = seats.find((s) => s.isLeader);
        const power = powerOf ? seats.reduce((sum, s) => sum + (powerOf(s.playerId) ?? 0), 0) : 0;
        return {
          id: index,
          className: mine?.has(index) ? 'mine' : undefined,
          label: (
            <>
              <strong>{teamTitle(team, index, t)}</strong>
              <small>{leader ? nameOf(leader.playerId) : t('No leader yet')}</small>
              <small>
                {t('{count} people', { count: seats.length })}
                {power > 0 ? ` · ${compact.format(power)}` : ''}
              </small>
            </>
          ),
        };
      })}
      label={t('Teams')}
      onChange={onChange}
      value={value}
    />
  );
}
function numberOrNull(value: string): number | null {
  if (value.trim() === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
}

export function TeamEditor({
  level,
  draft,
  index,
  team,
  totals,
  nameOf,
  tiers,
  byId,
  onChange,
  typed = false,
}: {
  level: Level;
  draft: Draft;
  index: number;
  team: TeamDraft;
  totals: { people: number; spots: number; arena: number };
  nameOf: (id: string) => string;
  tiers: ReadonlyMap<string, Tier>;
  byId: ReadonlyMap<string, Candidate>;
  onChange: (draft: Draft) => void;
  /** People typed in by hand: nobody has watched when they are online, and who
   * may lead was ticked rather than read off a headquarters. */
  typed?: boolean;
}) {
  const t = useT();
  const seats = ordered(seatsOf(draft, index));
  const holder = (spot: Spot) => seats.find((s) => s.dx === spot.x && s.dy === spot.y);
  // The seats open in ring order (null sort); any column re-sorts them.
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState | null>(null);
  const onSort = (key: string) => setSort(nextSort(sort, key));
  const seatRows = seats.map((s) => {
    const spot = SPOTS.findIndex((p) => p.x === s.dx && p.y === s.dy);
    const tier = tiers.get(s.playerId) ?? 'unknown';
    return {
      seat: s,
      name: nameOf(s.playerId),
      spot: spot === -1 ? null : spot,
      tierScore: tierScore(tier),
      arena: byId.get(s.playerId)?.arenaPower ?? null,
      leader: s.isLeader,
    };
  });
  const shownSeats = sortRows(searchRows(seatRows, query, ['name']), sort);
  const shopNumber = shopNumberAt(level, team.shopX, team.shopY);
  // Which team on the same server already holds one of this level's shops.
  const takenBy = (x: number, y: number) =>
    draft.teams.findIndex(
      (other, i) =>
        i !== index && other.serverId === team.serverId && other.shopX === x && other.shopY === y,
    );
  const shopChoice =
    team.shopX === null && team.shopY === null
      ? ''
      : shopNumber === null
        ? 'typed'
        : String(shopNumber);
  return (
    <article className="tw-team">
      <header>
        <strong>{teamTitle(team, index, t)}</strong>
        <span>
          {t('{people} people · {spots} on spots · {power}', {
            people: totals.people,
            spots: totals.spots,
            power: compact.format(totals.arena),
          })}
        </span>
      </header>
      <div className="tw-fields">
        <label>
          {t('Server')}
          <input
            inputMode="numeric"
            onChange={(event) =>
              onChange(updateTeam(draft, index, { serverId: Number(event.target.value) || 0 }))
            }
            value={team.serverId || ''}
          />
        </label>
        <label>
          {t('Name')}
          <input
            className="tw-label"
            maxLength={40}
            onChange={(event) => onChange(updateTeam(draft, index, { label: event.target.value }))}
            value={team.label}
          />
        </label>
        <label>
          {t('Trade Shop')}
          <select
            onChange={(event) => {
              const shop = SHOPS[level][Number(event.target.value) - 1];
              if (event.target.value === '') {
                onChange(updateTeam(draft, index, { shopX: null, shopY: null }));
              } else if (shop) {
                onChange(updateTeam(draft, index, { shopX: shop.x, shopY: shop.y }));
              }
            }}
            value={shopChoice}
          >
            <option value="">{t('Not chosen')}</option>
            {SHOPS[level].map((shop, i) => {
              const other = takenBy(shop.x, shop.y);
              const otherTeam = draft.teams[other];
              return (
                <option key={`${shop.x},${shop.y}`} value={i + 1}>
                  {t('Shop {number} · {x}, {y}', { number: i + 1, x: shop.x, y: shop.y })}
                  {otherTeam ? ` — ${teamTitle(otherTeam, other, t)}` : ''}
                </option>
              );
            })}
            {shopChoice === 'typed' && (
              <option disabled value="typed">
                {t('Typed in')}
              </option>
            )}
          </select>
        </label>
        <label>
          {t('Shop X')}
          <input
            inputMode="numeric"
            onChange={(event) =>
              onChange(updateTeam(draft, index, { shopX: numberOrNull(event.target.value) }))
            }
            value={team.shopX ?? ''}
          />
        </label>
        <label>
          {t('Shop Y')}
          <input
            inputMode="numeric"
            onChange={(event) =>
              onChange(updateTeam(draft, index, { shopY: numberOrNull(event.target.value) }))
            }
            value={team.shopY ?? ''}
          />
        </label>
      </div>
      <div className="tw-team-body">
        <TeamMap highlight={new Set()} nameOf={nameOf} seats={seats} />
        {seats.length === 0 ? (
          <p className="empty">{t('Nobody in this team yet.')}</p>
        ) : (
          <div className="table-wrap">
            <TableSearch
              label={t('Find a member')}
              onChange={setQuery}
              shown={shownSeats.length}
              total={seatRows.length}
              unit={t('members')}
              value={query}
            />
            <table className="compact tw-seats">
              <thead>
                <tr>
                  <SortableTh onSort={onSort} sort={sort} sortKey="spot">
                    {t('Spot')}
                  </SortableTh>
                  <SortableTh className="label" onSort={onSort} sort={sort} sortKey="name">
                    {t('Member')}
                  </SortableTh>
                  {!typed && (
                    <SortableTh onSort={onSort} sort={sort} sortKey="tierScore">
                      {t('At the war hour')}
                    </SortableTh>
                  )}
                  <SortableTh numeric onSort={onSort} sort={sort} sortKey="arena">
                    {t('Squad 1 power')}
                  </SortableTh>
                  <SortableTh onSort={onSort} sort={sort} sortKey="leader">
                    {t('Leader')}
                  </SortableTh>
                  <th scope="col">{t('Location')}</th>
                  <th scope="col">
                    <span className="visually-hidden">{t('Remove')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shownSeats.map(({ seat: s }) => {
                  const c = byId.get(s.playerId);
                  return (
                    <tr key={s.playerId}>
                      <td>
                        <select
                          aria-label={t('Spot')}
                          onChange={(event) =>
                            onChange(
                              setSpot(
                                draft,
                                s.playerId,
                                event.target.value === ''
                                  ? null
                                  : (SPOTS[Number(event.target.value)] ?? null),
                              ),
                            )
                          }
                          value={String(
                            SPOTS.findIndex((p) => p.x === s.dx && p.y === s.dy) === -1
                              ? ''
                              : SPOTS.findIndex((p) => p.x === s.dx && p.y === s.dy),
                          )}
                        >
                          <option value="">{t('Standing by')}</option>
                          {SPOTS.map((spot, i) => {
                            const other = holder(spot);
                            return (
                              <option key={`${spot.x},${spot.y}`} value={i}>
                                {spotLabel(spot, t)}
                                {other && other.playerId !== s.playerId
                                  ? ` (${nameOf(other.playerId)})`
                                  : ''}
                              </option>
                            );
                          })}
                        </select>
                      </td>
                      <th className="label" scope="row">
                        {nameOf(s.playerId)}
                        {!typed && c && isI5(c) && <span className="tw-badge">i5</span>}
                      </th>
                      {!typed && (
                        <td className="subtle">
                          {tierLabel(tiers.get(s.playerId) ?? 'unknown', t)}
                        </td>
                      )}
                      <td className="num">
                        {c?.arenaPower == null ? '—' : compact.format(c.arenaPower)}
                      </td>
                      <td>
                        <label>
                          <input
                            checked={s.isLeader}
                            onChange={(event) =>
                              onChange(setLeader(draft, s.playerId, event.target.checked))
                            }
                            type="checkbox"
                          />{' '}
                          {t('Leader')}
                        </label>
                      </td>
                      <td>
                        <code>{spotCoordinate(team, s.dx, s.dy) ?? ''}</code>
                      </td>
                      <td>
                        <button
                          aria-label={t('Take {name} out of the team', {
                            name: nameOf(s.playerId),
                          })}
                          onClick={() => onChange(moveSeat(draft, s.playerId, null))}
                          type="button"
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="tw-toolbar">
        <CopyButton label={t('Copy coordinates')} text={teamText(level, draft, index, nameOf, t)} />
        <button onClick={() => onChange(removeTeam(draft, index))} type="button">
          {t('Remove team')}
        </button>
      </div>
    </article>
  );
}
