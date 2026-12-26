import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import { FavouriteButton } from '../../components/FavouriteButton';
import { FavouritesFilter } from '../../components/FavouritesFilter';
import { FreshnessBadge } from '../../components/FreshnessBadge';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { BarCell } from '../../components/ui/BarCell';
import { compactNumber } from '../../lib/compactNumber';
import { formatAge } from '../../lib/freshness';
import { type Translate, useT } from '../../lib/i18n';
import { fieldsOf } from '../../lib/memberFormulas';
import { GAME_RANKS, isAllowed, usePermissions } from '../../lib/permissions';
import { playerHash } from '../../lib/route';
import { supabase } from '../../lib/supabase';
import { type ColumnSpec, arrangeColumns, columnWidth } from '../../lib/tableLayout';
import { TERMS } from '../../lib/terms';
import { type FavouriteKind, useFavourites } from '../../lib/useFavourites';
import { useSession } from '../../lib/useSession';
import { useTableLayout } from '../../lib/useTableLayout';
import { useTableView } from '../../lib/useTableView';

export interface RosterRow {
  /** The rank the GAME reports, from the member list itself (1-5, R5 being the
   * leader). Distinct from both fields below: `assigned_rank` is what an admin
   * typed and is null for most of the roster, and `computed_rank` is what the
   * scoring worked out.
   *
   * The table no longer GROUPS by this — it groups by our decision (see
   * `shownRank`) so the screen reads as the alliance we intend. This is what
   * that decision is compared AGAINST: where the two disagree, the row is
   * marked for the officers who can go and change it in the game. */
  member_rank: number | null;
  /** What an admin set, which wins over anything computed. */
  assigned_rank: string | null;
  /** What the newest period worked out — R1-R3 only, because R4 and R5 are
   * limited seats handed out by hand. */
  computed_rank: string | null;
  /** The score that rank came from. A rank on its own is an assertion; this
   * is what makes it arguable. */
  rank_score: number | null;
  /** 0155: a weekly donation or duel reading in the period that is in force
   * came in under the alliance minimum, so the rank above was stepped down
   * once. False for everyone while the minimums are switched off. */
  below_minimum: boolean | null;
  /** Power at the most recent 02:05 UTC against the same point a day and a
   * week earlier (0051). Null where there is no earlier snapshot to compare
   * with — which is not the same as 0% and must not render as one. */
  growth_1d: number | null;
  growth_7d: number | null;
  growth_1d_at: string | null;
  growth_7d_at: string | null;
  player_id: string;
  current_name: string | null;
  hq_level: number | null;
  power: number | null;
  kills: number | null;
  daily_donation_score: number | null;
  weekly_donation_score: number | null;
  duel_daily_score: number | null;
  duel_weekly_score: number | null;
  duel_round_score: number | null;
  online_state: string | null;
  last_online_at: string | null;
  last_seen_at: string | null;
  /** What they are paying for. Null for every reader below officer, because
   * the view CASE-gates the columns (0092 by way of 0102) — not because the
   * client withheld them. */
  month_card_expires_at: string | null;
  vip_level: number | null;
  vip_expires_at: string | null;
  svip_level: number | null;
}

const numberFormat = new Intl.NumberFormat('ko-KR');
// Same shortening the overview tiles offer — 4.4M rather than 4,400,000 —
// because a described column is usually a score, and a score with seven
// digits is read as a shape rather than a number.
const compactFormat = compactNumber(1);

/** The rank a member holds, in front of their name.
 *
 * In the name cell rather than a column of its own, for the same reason the
 * favourite star is: the name cell is the one pinned to the left, and a
 * column placed before it would slide underneath the pinned name the moment
 * the table scrolls sideways. The CSS above already carries that scar from
 * Arena's rank column.
 *
 * Editable in place for whoever may manage members. A rank is decided by
 * looking at somebody's figures, and those figures are on this row — sending
 * the reader to a settings page to act on what they just read is the kind of
 * separation that stops people bothering.
 *
 * A computed rank shows faded: it is what the last period worked out, not
 * what anybody decided, and the difference is worth seeing at a glance.
 */
function RankBadge({
  row,
  editable,
  onSet,
}: {
  row: RosterRow;
  editable: boolean;
  onSet: (playerId: string, rank: string | null) => void;
}) {
  const t = useT();
  const shown = shownRank(row);
  if (!editable) {
    return shown === null ? null : (
      <span
        className={`rank-badge ${row.assigned_rank === null ? 'rank-badge-computed' : ''}`}
        title={
          row.assigned_rank === null ? t('Worked out from the last period') : t('Set by an admin')
        }
      >
        {shown}
      </span>
    );
  }
  return (
    <select
      aria-label={t('Rank for {name}', { name: row.current_name ?? t('an unnamed member') })}
      className={`rank-badge ${row.assigned_rank === null ? 'rank-badge-computed' : ''}`}
      onChange={(event) => onSet(row.player_id, event.target.value || null)}
      title={
        row.assigned_rank === null
          ? t('Worked out from the last period — choosing here overrides it')
          : t('Set by an admin')
      }
      value={row.assigned_rank ?? ''}
    >
      {/* Blank means "use the computed one", not "no rank". Clearing an
          override has to be possible from the same control that sets it. */}
      <option value="">{row.computed_rank ?? '—'}</option>
      {GAME_RANKS.map((rank) => (
        <option key={rank} value={rank}>
          {rank}
        </option>
      ))}
    </select>
  );
}

/** A signed percentage, coloured by direction.
 *
 * Green up, red down, and a plain dash for "no earlier snapshot" — the
 * colour is never the only carrier, since the sign is right there in the
 * text (NFR-011). Zero gets neither colour: it moved by nothing, which is
 * news of a different kind from moving down.
 */
/** Growth as text, colour and tooltip — three pieces rather than a cell.
 *
 * It used to render its own `<td>`, which is why it could not be one of the
 * declared columns: the table owns the cell now, so a column contributes what goes
 * IN one and what it should be called, not the element itself.
 */
function growthText(value: number | null): string {
  if (value === null) {
    return '—';
  }
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}%`;
}

function growthClass(value: number | null): string {
  if (value === null) {
    return '';
  }
  const rounded = Math.round(value * 10) / 10;
  return rounded > 0 ? 'growth-up' : rounded < 0 ? 'growth-down' : '';
}

/** What it actually compared against. The measurement point is fixed at 02:05 UTC
 * but the collector may not have run then, so the cell names the reading it really
 * used rather than implying yesterday. */
function growthTitle(value: number | null, since: string | null, t: Translate): string | undefined {
  if (value === null) {
    return t('No earlier snapshot to compare against');
  }
  return since === null
    ? undefined
    : t('vs {date}', { date: new Date(since).toISOString().slice(0, 10) });
}

/** When the player was last in the game: `formatLastOnline` (lib/freshness.ts)
 * in the reader's language. An unknown state is a dash, never "offline". */
function lastOnlineText(row: RosterRow, now: Date, t: Translate): string {
  if (row.online_state === null) {
    return '—';
  }
  if (row.online_state === 'online') {
    return t('Online now');
  }
  return row.last_online_at === null ? t('Offline') : formatAge(row.last_online_at, now, t);
}

// Module level so the reference is stable across renders.
// Rank is searchable rather than sortable. It rides inside the name cell
// (see below), so there is no column header to sort by — typing R3 is how
// you get "everyone I would promote".
// game_uid is deliberately absent. It is not on screen any more, and a
// field you can search but cannot see is a way of reading it out one guess
// at a time.
const SEARCH_FIELDS = ['current_name', 'assigned_rank', 'computed_rank'] as const;

/** A subscription date, or a dash. Just the day — the hour a pass expires is not
 * a thing anybody acts on, and it would double the width of the column. */
function subscriptionDate(value: string | null): string {
  return value === null ? '—' : value.slice(0, 10);
}

/** Faded once it has run out. An expired pass is still worth showing — it says
 * they used to pay — but it is not the same fact as a current one, and the date
 * alone makes the reader do the arithmetic. */
function expiryClass(value: string | null): string {
  return value !== null && new Date(value).getTime() < Date.now() ? 'subtle' : '';
}

function formatNumber(value: number | null): string {
  // FR-UI-008: unknown is unknown, never zero.
  return value === null ? '—' : numberFormat.format(value);
}

/** A member formula's value for one row, under the formula's own id.
 *
 * Computed into the row rather than rendered on the fly, so the table's
 * existing sort works on it — a column you cannot sort by is half a column,
 * and the sort machinery reads keys off the row object. */
function withFormulas(rows: RosterRow[], formulas: readonly ComputedColumn[]): RosterRow[] {
  if (formulas.length === 0) {
    return rows;
  }
  return rows.map((row) => {
    const values = fieldsOf(row);
    const extra: Record<string, number | null> = {};
    for (const formula of formulas) {
      extra[formula.id] = formula.evaluate(values);
    }
    // The extra keys are named at runtime by whoever wrote the formula, so
    // they cannot be in RosterRow's type. They ride along untyped and are
    // read back through an index signature at the one place that renders
    // them — which is honest about what they are.
    return { ...row, ...extra } as RosterRow;
  });
}

/** What each in-game rank is called.
 *
 * R5 is the leader and R1 the newest member, which is the game's own ordering and
 * the opposite of the computed tier's — where R3 is the best (see 0087). Two
 * meanings of "R3" in one product is unfortunate and not ours to rename, so the
 * headings say which one this is. Null is the group nobody has decided on.
 */
function rankLabel(rank: string | null, t: Translate): string {
  switch (rank) {
    case null:
      return t('Rank not decided');
    case 'R5':
      return t('R5 · leader');
    case 'R4':
      return t('R4 · officers');
    default:
      return rank;
  }
}

/** The rank the table actually shows: what an admin assigned, or failing that
 * what the last period computed. THE one definition — the sort field, the
 * grouping, the badge and the mismatch check all call this, because the moment
 * two of them derive it separately is the moment they disagree about it. */
export function shownRank(row: RosterRow): string | null {
  return row.assigned_rank ?? row.computed_rank;
}

/** A row with `shownRank` precomputed as a field, so the sort can order by it. */
type ShownRow = RosterRow & { rank_shown: string | null };

interface RankGroup {
  key: string;
  rank: string | null;
  rows: ShownRow[];
}

/** OUR decision disagrees with the game's member list.
 *
 * The point of deciding ranks here is that somebody then goes and sets them
 * in the game; a row where the two differ is exactly the outstanding work.
 * Null on either side is not a disagreement — an unranked decision or an
 * unread roster answer is absence, not conflict.
 */
export function rankMismatch(row: RosterRow): boolean {
  const shown = shownRank(row);
  return row.member_rank !== null && shown !== null && shown !== `R${row.member_rank}`;
}

/** The rows split by OUR rank — what an admin assigned, or failing that what the
 * last period computed — highest first. It used to split by the GAME's rank;
 * grouping by the decision instead is what makes the table read as "here is the
 * alliance as we intend it", with the game's disagreement carried per row by the
 * mismatch marker rather than by the shape of the whole table.
 *
 * SORTING IS PRESERVED INSIDE EACH GROUP. Grouping and sorting would otherwise
 * fight: somebody who sorts by power expects the strongest first, and re-sorting by
 * rank would throw that away. So the sort decides the order within a group and the
 * group decides where the block sits — "the strongest R4s" is then one glance, which
 * neither arrangement alone gives.
 *
 * Members with no decision at all — nothing assigned, nothing computed — fall
 * into a group of their own at the bottom rather than being dropped or lumped
 * in with R1.
 */
function grouped(rows: readonly ShownRow[]): RankGroup[] {
  const byRank = new Map<string, ShownRow[]>();
  const unranked: ShownRow[] = [];
  for (const row of rows) {
    if (row.rank_shown === null) {
      unranked.push(row);
      continue;
    }
    const bucket = byRank.get(row.rank_shown);
    if (bucket === undefined) {
      byRank.set(row.rank_shown, [row]);
    } else {
      bucket.push(row);
    }
  }
  // 'R1' < 'R2' < … < 'R5' alphabetically, so a reversed compare puts the
  // leader's group first.
  const out: RankGroup[] = [...byRank.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([rank, group]) => ({ key: `rank-${rank}`, rank, rows: group }));
  if (unranked.length > 0) {
    out.push({ key: 'rank-none', rank: null, rows: unranked });
  }
  return out;
}

/** What the cells need that the row does not carry. Passed once rather than
 * captured, so a column's renderer is a plain function and stays testable. */
interface CellContext {
  t: Translate;
  now: Date | undefined;
  signedIn: boolean;
  mayRank: boolean;
  isFavourite: (kind: FavouriteKind, id: string | number) => boolean;
  toggleFavourite: (kind: FavouriteKind, id: string | number) => void;
  setRank: (playerId: string, rank: string | null) => void;
  /** The largest power and kills across the WHOLE roster, so a share bar does
   * not rescale when a search narrows the view. */
  maxPower: number;
  maxKills: number;
}

interface BaseColumn extends ColumnSpec {
  /** The key `sortRows` orders by. Every base column is sortable; the id and the
   * sort key differ only where the shown value is not the stored one. */
  sortKey: string;
  /** The header as drawn, where `t(label)` would pick the wrong word. `label`
   * stays the English one the settings screen lists. */
  heading?: (t: Translate) => string;
  className?: string;
  numeric?: boolean;
  cell: (row: RosterRow, context: CellContext) => ReactNode;
  /** Extra class for the cell, when the value decides it — growth is green or red
   * by its sign, which is a property of the reading rather than of the column. */
  cellClassName?: (row: RosterRow) => string;
  cellTitle?: (row: RosterRow, t: Translate) => string | undefined;
}

/** The members table, as data.
 *
 * It was fifteen hand-written `<th>`s and fifteen hand-written `<td>`s, which is
 * why an admin could not reorder or hide anything: there was nothing to reorder.
 * Declaring the columns is what lets `arrangeColumns` do its job, and what lets the
 * next table adopt the same settings screen by declaring its own.
 *
 * The reasoning that sat beside each header has come with it, because that is the
 * part that is expensive to rediscover.
 */
/** This table's key in the shared arrangement. A new table picks its own and
 * needs nothing else. */
export const TABLE_ID = 'members';

/** What the settings screen is allowed to see of this table: identity, nothing
 * else. Exported separately from `BASE_COLUMNS` so the admin form cannot reach a
 * cell renderer — arranging columns is a question about names and order, and a
 * form that could call `cell()` would need a row to call it with. */
export function columnSpecs(): ColumnSpec[] {
  return BASE_COLUMNS.map((column) =>
    column.fixed === true
      ? { id: column.id, label: column.label, fixed: true }
      : { id: column.id, label: column.label },
  );
}

const BASE_COLUMNS: BaseColumn[] = [
  {
    // Sorted on the SHOWN rank, not on `assigned_rank`: 71 of 94 members have no
    // assignment, and sorting the stored column would file all of them at the end
    // regardless of what the last period worked out. R1 < R2 < … < R5
    // alphabetically, so descending puts the leader first.
    //
    // This column renders for officers and admins only (filtered out in the
    // component). That is PRESENTATION, not security — the rank figures are
    // member-readable server-side because the grouping needs them for
    // everyone — but the decision-and-edit surface is officer business, and a
    // member staring at a dropdown they cannot use learns nothing good.
    id: 'rank',
    label: TERMS.rank,
    // R1-R5, not a place on a board: most languages have a different word.
    heading: (t) => t('[activity] Rank'),
    sortKey: 'rank_shown',
    className: 'pin-rank',
    cell: (row, context) => (
      <>
        <RankBadge editable={context.mayRank} onSet={context.setRank} row={row} />
        {/* The game's dissent, in words next to the decision — the colour on
            the row is emphasis, never the only carrier (NFR-011). This is the
            actionable half of the mismatch: what to change it FROM. */}
        {rankMismatch(row) && (
          <span className="rank-mismatch-note subtle">
            {' '}
            {context.t('≠ game R{rank}', { rank: row.member_rank ?? '' })}
          </span>
        )}
      </>
    ),
  },
  {
    // Fixed: the name is how you tell one row from another, and hiding it leaves a
    // grid of figures belonging to nobody. The favourite star lives inside this
    // cell because on a phone this is the one pinned to the left.
    id: 'name',
    label: TERMS.name,
    sortKey: 'current_name',
    className: 'label',
    fixed: true,
    cell: (row, context) => (
      <>
        {context.signedIn && (
          <FavouriteButton
            id={row.player_id}
            isFavourite={context.isFavourite('player', row.player_id)}
            kind="player"
            label={row.current_name ?? context.t('an unnamed member')}
            onToggle={context.toggleFavourite}
          />
        )}
        {/* No uid fallback. Every member here has a name, and printing the game uid
            for one who does not would put an identifier on a page that deliberately
            leaves it off. The row still links, so the player page can say who. */}
        <a href={playerHash(row.player_id)}>{row.current_name ?? context.t('Unnamed')}</a>
      </>
    ),
  },
  {
    id: 'hq_level',
    label: TERMS.hq,
    sortKey: 'hq_level',
    numeric: true,
    cell: (row) => row.hq_level ?? '—',
  },
  {
    id: 'power',
    label: TERMS.power,
    sortKey: 'power',
    numeric: true,
    cell: (row, context) => (
      <span className="figure-bar">
        {formatNumber(row.power)}
        <BarCell max={context.maxPower} value={row.power} />
      </span>
    ),
  },
  {
    id: 'kills',
    label: TERMS.kills,
    sortKey: 'kills',
    numeric: true,
    cell: (row, context) => (
      <span className="figure-bar">
        {formatNumber(row.kills)}
        <BarCell max={context.maxKills} value={row.kills} />
      </span>
    ),
  },
  {
    // `group-start` marks where the donation family begins, and again where the
    // duel family does. Five adjacent figures otherwise invite a comparison that
    // means nothing — a daily donation against a total over four duel rounds.
    id: 'daily_donation_score',
    label: TERMS.dailyDonation,
    sortKey: 'daily_donation_score',
    className: 'group-start',
    numeric: true,
    cell: (row) => formatNumber(row.daily_donation_score),
  },
  {
    // Two donation commands, two columns. The weekly figure is reported by the
    // game, not summed from the daily one.
    id: 'weekly_donation_score',
    label: TERMS.weeklyDonation,
    sortKey: 'weekly_donation_score',
    numeric: true,
    cell: (row) => formatNumber(row.weekly_donation_score),
  },
  {
    // Three boards, three columns. They shared one until 0028, which meant the
    // figure shown depended on which of the three was inserted last.
    id: 'duel_daily_score',
    label: TERMS.duelDaily,
    sortKey: 'duel_daily_score',
    className: 'group-start',
    numeric: true,
    cell: (row) => formatNumber(row.duel_daily_score),
  },
  {
    id: 'duel_weekly_score',
    label: TERMS.duelWeekly,
    sortKey: 'duel_weekly_score',
    numeric: true,
    cell: (row) => formatNumber(row.duel_weekly_score),
  },
  {
    id: 'duel_round_score',
    label: TERMS.duelRound,
    sortKey: 'duel_round_score',
    numeric: true,
    cell: (row) => formatNumber(row.duel_round_score),
  },
  {
    id: 'growth_1d',
    label: 'Growth (1d)',
    sortKey: 'growth_1d',
    numeric: true,
    cell: (row) => growthText(row.growth_1d),
    cellClassName: (row) => growthClass(row.growth_1d),
    cellTitle: (row, t) => growthTitle(row.growth_1d, row.growth_1d_at, t),
  },
  {
    id: 'growth_7d',
    label: 'Growth (1w)',
    sortKey: 'growth_7d',
    numeric: true,
    cell: (row) => growthText(row.growth_7d),
    cellClassName: (row) => growthClass(row.growth_7d),
    cellTitle: (row, t) => growthTitle(row.growth_7d, row.growth_7d_at, t),
  },
  {
    // Two different facts, deliberately side by side: when the player was last in
    // the game, and when we last looked. They were conflated until 0024 — Last Seen
    // was captured_at wearing a name that reads like presence.
    id: 'last_online_at',
    label: TERMS.lastOnline,
    sortKey: 'last_online_at',
    numeric: true,
    cell: (row, context) => lastOnlineText(row, context.now ?? new Date(), context.t),
  },
  {
    id: 'last_seen_at',
    label: TERMS.lastSeen,
    sortKey: 'last_seen_at',
    numeric: true,
    cell: (row, context) => <FreshnessBadge capturedAt={row.last_seen_at} now={context.now} />,
  },
  {
    id: 'rank_score',
    label: 'Rank score',
    sortKey: 'rank_score',
    numeric: true,
    // The dot sits on the SCORE rather than the name because that is the
    // number it explains: the tier beside it has already been stepped down
    // (0155), and without the mark the member reads as having simply scored
    // less than they did.
    cell: (row, { t }) => (
      <>
        {row.below_minimum === true && (
          <span
            aria-label={t('Below the alliance weekly minimum')}
            className="below-minimum"
            title={t('Below the alliance weekly minimum — rank dropped one step')}
          >
            ●
          </span>
        )}
        {row.rank_score === null ? '—' : row.rank_score.toFixed(1)}
      </>
    ),
    cellTitle: (row, t) =>
      row.below_minimum === true
        ? t('{rank} · below the weekly minimum', { rank: row.computed_rank ?? '—' })
        : (row.computed_rank ?? undefined),
  },
  // Officer and above only, and enforced in SQL rather than here (0092). These
  // two are left OUT of the table for anybody the query returned nothing to —
  // see `SUBSCRIPTION_COLUMNS` below.
  {
    id: 'month_card',
    label: 'Monthly pass',
    sortKey: 'month_card_expires_at',
    cell: (row) => subscriptionDate(row.month_card_expires_at),
    cellClassName: (row) => expiryClass(row.month_card_expires_at),
    cellTitle: (row) => row.month_card_expires_at ?? undefined,
  },
  {
    id: 'vip',
    label: 'VIP',
    sortKey: 'vip_level',
    numeric: true,
    // SVIP is a separate ladder, so it rides alongside rather than being added
    // in — "VIP 9 · S2" says two things where "11" would say one wrong one.
    cell: (row) =>
      row.vip_level === null
        ? '—'
        : `${row.vip_level}${row.svip_level ? ` · S${row.svip_level}` : ''}`,
    cellClassName: (row) => expiryClass(row.vip_expires_at),
    cellTitle: (row, t) =>
      row.vip_expires_at === null
        ? undefined
        : t('Until {date}', { date: row.vip_expires_at.slice(0, 10) }),
  },
];

/** The columns that only exist for a reader the database answered. */
const SUBSCRIPTION_COLUMNS = new Set(['month_card', 'vip']);

export interface ComputedColumn {
  id: string;
  label: string;
  compact: boolean;
  evaluate: (values: Record<string, number | null>) => number | null;
}

export function RosterTable({
  rows,
  now,
  columns = [],
}: {
  rows: RosterRow[];
  now?: Date;
  /** Columns an admin described. Empty is the normal case. */
  columns?: readonly ComputedColumn[];
}) {
  const t = useT();
  const { signedIn, isFavourite, toggle, count } = useFavourites();
  const { data: session } = useSession();
  const { data: permissions } = usePermissions();
  const queryClient = useQueryClient();
  const [rankError, setRankError] = useState<string | null>(null);
  const mayRank = isAllowed(permissions?.grants, session?.role, 'members.manage');
  // Whether the rank COLUMN and the mismatch marks render at all: officers and
  // admins, the people who act on rank decisions. Presentation, not security —
  // the figures are member-readable server-side because the grouping below
  // needs them for everyone (see the rank column's comment).
  const seesRank = session?.role === 'officer' || session?.role === 'admin';

  const setRank = useMutation({
    mutationFn: async ({ playerId, rank }: { playerId: string; rank: string | null }) => {
      // Clearing an override is a delete, not a null: the row exists only
      // while somebody has decided something, and its absence is what makes
      // the computed tier take over again.
      if (rank === null) {
        const { error, count: removed } = await supabase
          .from('player_ranks')
          .delete({ count: 'exact' })
          .eq('player_id', playerId);
        if (error) {
          throw new Error(error.message);
        }
        // Nothing to remove is success, not a refusal — the override may
        // already have been absent.
        if (removed === 0) {
          return;
        }
        return;
      }
      // set_by is stamped by a trigger from the session (0059), so it is
      // deliberately not sent.
      const { error, count: written } = await supabase
        .from('player_ranks')
        .upsert({ player_id: playerId, assigned_rank: rank }, { count: 'exact' });
      if (error) {
        throw new Error(error.message);
      }
      if (written === 0) {
        throw new Error(t('Nothing was written. Setting a rank needs "Manage members".'));
      }
    },
    onSuccess: () => {
      setRankError(null);
      void queryClient.invalidateQueries({ queryKey: ['roster'] });
    },
    onError: (error: Error) => setRankError(error.message),
  });
  const [starredOnly, setStarredOnly] = useState(false);
  // Before the search, so the count reads "3 / 8 of my starred members"
  // rather than "3 / 50 of everyone".
  const computed = useMemo(() => withFormulas(rows, columns), [rows, columns]);
  // The rank the cell actually shows, as a field, so the column can be sorted on
  // it. Derived through the one shownRank helper — the badge, the grouping and
  // the mismatch check read the same definition.
  const ranked = useMemo(
    () => computed.map((row) => ({ ...row, rank_shown: shownRank(row) })),
    [computed],
  );
  const visible = useMemo(
    () => (starredOnly ? ranked.filter((row) => isFavourite('player', row.player_id)) : ranked),
    [ranked, starredOnly, isFavourite],
  );
  // RosterPanel asks PostgREST for power desc; say so rather than letting
  // the header claim the rows arrived in no order at all.
  const { query, setQuery, sort, onSort, view, shown, total } = useTableView(
    visible,
    SEARCH_FIELDS,
    { key: 'power', direction: 'desc' },
  );

  if (rows.length === 0) {
    return <p className="empty">{t('No member data yet.')}</p>;
  }
  // The shared arrangement (0-migration: it lives in `app_settings`). Undefined
  // until the query answers, which `arrangeColumns` reads as "no arrangement" and
  // renders the declared order — a beat of the default beats a blank table.
  const layout = useTableLayout(TABLE_ID);
  // Whether the database answered this reader about subscriptions at all. Not a
  // permission check — RLS already made that decision and this cannot override it
  // (0092). It is presentation: a column of dashes for something the reader may
  // never see is noise, and hiding it is the difference between "nobody has a
  // pass" and "this is not for you".
  const showsSubscriptions = useMemo(
    () => rows.some((row) => row.month_card_expires_at !== null || row.vip_level !== null),
    [rows],
  );
  const arranged = useMemo(() => {
    let base = showsSubscriptions
      ? BASE_COLUMNS
      : BASE_COLUMNS.filter((column) => !SUBSCRIPTION_COLUMNS.has(column.id));
    if (!seesRank) {
      base = base.filter((column) => column.id !== 'rank');
    }
    return arrangeColumns(base, layout) as BaseColumn[];
  }, [layout, showsSubscriptions, seesRank]);
  const widthStyle = (id: string) => {
    const width = columnWidth(layout, id);
    return width === undefined ? undefined : { width: `${width}px` };
  };
  const cellContext: CellContext = {
    t,
    now,
    signedIn,
    mayRank,
    isFavourite,
    toggleFavourite: toggle,
    setRank: (playerId, rank) => setRank.mutate({ playerId, rank }),
    maxPower: rows.reduce((top, row) => Math.max(top, row.power ?? 0), 0),
    maxKills: rows.reduce((top, row) => Math.max(top, row.kills ?? 0), 0),
  };

  return (
    <>
      {rankError !== null && (
        <p className="error" role="alert">
          {rankError}
        </p>
      )}
      <TableSearch
        label={t('Search members')}
        unit={t('members')}
        onChange={setQuery}
        shown={shown}
        total={total}
        value={query}
      >
        {signedIn && (
          <FavouritesFilter
            active={starredOnly}
            count={count('player')}
            onChange={setStarredOnly}
          />
        )}
      </TableSearch>
      {/* `pinned-rank` is what shifts the name column right by the rank column's
          width. A marker on the wrapper rather than :nth-child, for the reason
          every other rule in that stylesheet carries: column positions here have
          already moved twice, and the one place that inferred a column from its
          position right-aligned Arena's names against the scores. */}
      {/* `pinned-rank` shifts the name column right by the rank column's width;
          without the rank column (a member's table) that offset would pin the
          name over nothing, so the marker leaves with the column. */}
      <div className={seesRank ? 'table-wrap pinned-rank' : 'table-wrap'} data-tour="members-table">
        <table>
          {/* Widths, when an admin set any. A colgroup rather than a style on every
              cell: one element per column, and the browser applies it to the whole
              column including the group heading rows. */}
          <colgroup>
            {arranged.map((column) => (
              <col key={column.id} style={widthStyle(column.id)} />
            ))}
            {columns.map((column) => (
              <col key={column.id} style={widthStyle(column.id)} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {arranged.map((column) => (
                <SortableTh
                  key={column.id}
                  className={column.className}
                  numeric={column.numeric}
                  onSort={onSort}
                  sort={sort}
                  sortKey={column.sortKey}
                >
                  {column.heading?.(t) ?? t(column.label)}
                </SortableTh>
              ))}
              {columns.map((column) => (
                <SortableTh key={column.id} numeric onSort={onSort} sort={sort} sortKey={column.id}>
                  {column.label}
                </SortableTh>
              ))}
            </tr>
          </thead>
          <tbody>
            {grouped(view).map((group) => (
              <Fragment key={group.key}>
                {/* A heading row per game rank. `scope="colgroup"` so a screen
                    reader announces it as heading the rows beneath rather than as a
                    stray cell, and it spans every column so nothing lines up under
                    it by accident. */}
                <tr className="group-row">
                  <th colSpan={arranged.length + columns.length} scope="colgroup">
                    {/* The cell spans every column, so it scrolls sideways with the
                        table and the label leaves the screen. Sticking the LABEL
                        inside it keeps "R4 · officers" in view while the figures
                        scroll past — the cell cannot stick, because it is the thing
                        being scrolled (see `.group-label`).

                        The span counts the ARRANGED columns, not a fixed number: an
                        admin can hide columns now, and a colSpan that outlived the
                        columns it counted would stretch the heading past the table. */}
                    <span className="group-label">
                      {rankLabel(group.rank, t)}{' '}
                      <span className="subtle">
                        {group.rows.length === 1
                          ? t('{count} member', { count: group.rows.length })
                          : t('{count} members', { count: group.rows.length })}
                      </span>
                    </span>
                  </th>
                </tr>
                {group.rows.map((row) => (
                  <tr
                    key={row.player_id}
                    // The mismatch mark is officer business: it exists so
                    // somebody with the game open can align the game with the
                    // decision, and for anyone else it is just an accusation.
                    className={seesRank && rankMismatch(row) ? 'rank-mismatch' : undefined}
                    title={
                      seesRank && rankMismatch(row)
                        ? t('In-game R{game}, decided {decided} — set it in the game', {
                            game: row.member_rank ?? '',
                            decided: shownRank(row) ?? '',
                          })
                        : undefined
                    }
                  >
                    {arranged.map((column) => (
                      <td
                        className={[
                          column.numeric === true ? 'num' : '',
                          column.className ?? '',
                          column.cellClassName?.(row) ?? '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        key={column.id}
                        title={column.cellTitle?.(row, t)}
                      >
                        {column.cell(row, cellContext)}
                      </td>
                    ))}
                    {columns.map((column) => {
                      const value = (row as unknown as Record<string, unknown>)[column.id];
                      return (
                        <td className="num" key={column.id}>
                          {/* Unknown stays unknown: a formula that read a member's
                          missing duel score has no answer, and a 0 there
                          would rank them below somebody who scored 1. */}
                          {typeof value !== 'number'
                            ? '—'
                            : column.compact
                              ? compactFormat.format(value)
                              : numberFormat.format(Math.round(value))}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {view.length === 0 && <p className="empty">{t('No member matches “{query}”.', { query })}</p>}
    </>
  );
}
