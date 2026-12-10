import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Select } from '../../components/ui/Select';
import {
  rankPeriodLastDay,
  rankPeriodReadingEnds,
  useRecentRankPeriods,
} from '../../lib/rankPeriod';
import { noticeHash } from '../../lib/route';
import { supabase } from '../../lib/supabase';
import { useSession } from '../../lib/useSession';
import { RankReportTable, type ReportRow } from './RankReportTable';
import { type RankNotice, rankNotice } from './rankNotice';

/** Which members changed rank over the last two weeks, and why.
 *
 * The point of this screen is a decision made in the game, not in this app:
 * it says who to promote and who to demote, and the reason has to be legible
 * enough to defend to the person being demoted.
 *
 * There is no scheduler behind it. The period boundaries are fixed — every
 * other Monday 02:00 UTC, or whatever an officer set by hand under "Rank
 * periods" (0316) — and the figures come from observations bounded by those
 * times, so opening this on Wednesday reports exactly what opening it on
 * Monday would have. What a scheduled job would add is a notification, not an
 * answer, and nothing here is currently running at 02:05 to send one.
 *
 * The period is built on open when it has no rows yet. Rebuilding is offered
 * because a capture that syncs late makes the answer better, and the
 * function is idempotent by design.
 */
export interface RankRow {
  player_id: string;
  name: string | null;
  donation_total: number | null;
  duel_total: number | null;
  power_growth: number | null;
  activity_score: number | null;
  offline_hours: number | null;
  tier: string | null;
  tier_reason: string | null;
  /** 0155: the weekly floor cost this member a step. Recorded for everyone,
   * including the officers and newcomers it cannot demote. */
  below_minimum: boolean | null;
  /** Which floors had a read week under them. Under the `both` rule (0378) it
   * can be set with `below_minimum` false: a floor missed alone. */
  minimum_missed: string | null;
  /** 0159: the season building's level as it stood at the END of this period,
   * and the points it moved the score by. Null level means no sighting at or
   * before then — a gap in the sweep, never a penalty. Both are absent from
   * every period scored before version 6, which is why the column hides
   * itself rather than printing a row of dashes. */
  lab_level: number | null;
  lab_adjustment: number | null;
  /** 0328: which duel figure `duel_pct` ranked — the weekly points ('points')
   * or the count of duel days over the weekday floor ('days') — and, under
   * days, how many days were met out of how many were read. Rows scored before
   * 0328 are points with null counts. */
  duel_scoring: string | null;
  duel_days_met: number | null;
  duel_days_read: number | null;
  /** 0329: the share of the period the member was on the roster for, 0 < share
   * <= 1. Below 1 only for a member who joined during a hand-set period and
   * was scored over the rest of it — the percentiles then compared the totals
   * divided by this, while the totals shown are what was read. 1 (or null, on
   * rows scored before 0329) for everyone else. */
  measured_share: number | null;
  /** When this answer was worked out. Shown beside the tier counts: the table
   * redraws identically when a rebuild lands close to the previous one, and
   * without a timestamp "nothing changed" and "nothing happened" look the
   * same — which cost two misread rebuilds on 2026-08-12. */
  computed_at: string;
}

const TIER_ORDER: Record<string, number> = { R1: 1, R2: 2, R3: 3 };

/** The Why column, in the words an officer would use.
 *
 * IT USED TO PRINT 'score' FOR EVERYTHING IT DID NOT RECOGNISE. Only `offline`
 * and the minimums were special-cased, so the two reasons that produce a BLANK
 * tier — an officer who is measured but not ranked (0072), and a newcomer with
 * less than a fortnight of history — both came out as "score" beside an empty
 * rank and an empty figure. On the 2026-08-17 period that was fourteen of
 * ninety-six rows claiming a score nobody had computed.
 *
 * The reasons are matched by PREFIX rather than in full, so rewording the
 * sentence in a later migration degrades to showing the migration's own text
 * instead of silently falling back to "score" again. The scorer's wording is
 * the fallback, never a guess.
 */
export function whyLabel(row: RankRow): string {
  const reason = row.tier_reason ?? '';
  if (reason === 'offline') {
    return `offline ${Math.round(row.offline_hours ?? 0)}h`;
  }
  if (row.below_minimum === true) {
    return withShare(row, `under weekly ${row.minimum_missed ?? 'minimum'}`);
  }
  if (reason.startsWith('not measured')) {
    return 'joined too recently to score';
  }
  if (reason.startsWith('measured but not ranked')) {
    return 'officer — measured, not ranked';
  }
  if (reason.startsWith('nothing was captured')) {
    return 'nothing captured this period';
  }
  const lab = row.lab_adjustment ?? 0;
  if (lab !== 0) {
    return withShare(row, withFloor(row, `score, season building ${lab > 0 ? '+' : ''}${lab}`));
  }
  // 0329 writes its own sentence ("score, over the 90% of the period on the
  // roster"); the share is printed from the column instead, so it reads the
  // same whichever reason came first.
  if (reason.startsWith('score, over the')) {
    return withShare(row, withFloor(row, 'score'));
  }
  return withShare(row, withFloor(row, reason === '' ? 'score' : reason));
}

/** "…, under weekly donation only" when a floor was missed but did not cost a
 * step. Only the `both` rule (0378) produces that row — under `any` a missed
 * floor is always a demotion and is labelled above — and it is the line an
 * officer needs when that member asks why the floor did not move them, or
 * when the alliance wants to warn them before it does. */
function withFloor(row: RankRow, label: string): string {
  if (row.below_minimum === true || row.minimum_missed === null) {
    return label;
  }
  return `${label}, under weekly ${row.minimum_missed} only`;
}

/** "…, 90% of period" after a scored member's label when they joined during a
 * hand-set period and were ranked over the rest of it (0329). The totals in
 * the row are what was read; the rank compared them over this share. */
function withShare(row: RankRow, label: string): string {
  const share = row.measured_share ?? 1;
  if (share >= 1) {
    return label;
  }
  return `${label}, ${Math.round(share * 100)}% of period`;
}

/** What went wrong with Rebuild or Send, in the words an officer can act on.
 *
 * ONE ERROR IS NOT LIKE THE OTHERS. `canceling statement due to statement
 * timeout` says the database ran out of time, not that the answer is wrong or
 * that the officer did anything they should not have — and printing it raw
 * reads as a broken button, which is how it was reported on 2026-09-15.
 * Pressing Rebuild again straight away worked, and wrote the period.
 *
 * It is not a slow query with a hot spot to fix, which is why this is a
 * sentence rather than a migration. `build_rank_period` (0164) is ONE
 * statement doing roughly 650 index probes for 81 members — two per member on
 * `alliance_member_snapshots`, four on `alliance_contribution_snapshots`,
 * three on `player_snapshots` and `season_building_snapshots`. Every one of
 * them measures sub-millisecond against production, including the worst case
 * (the members with no season building at all, whose probe walks their whole
 * history). There is no slack, and the instance the collector writes to all
 * day occasionally takes enough of it to cross the 8 second cap.
 *
 * The statement is rolled back whole, so "nothing was written" is a fact and
 * not a reassurance: a timed-out Rebuild leaves the previous answer standing,
 * and a timed-out Send posts nothing.
 *
 * Matched on the SQLSTATE first (57014 is query_canceled) and on the text only
 * as a fallback, because the code is the part that will not be reworded.
 */
export function rpcFailureMessage(error: { code?: string | null; message: string }): string {
  const timedOut = error.code === '57014' || error.message.includes('statement timeout');
  if (!timedOut) {
    return error.message;
  }
  return (
    'The database ran out of time — it was busy, not broken. Nothing was written, ' +
    'so nothing has changed. Press the button again.'
  );
}

/** The period the Members tab will compare this one against.
 *
 * Mirrors `rank_period_movement` (0100): the newest earlier period that was
 * built under the SAME scoring version. Null when there is none, which is a
 * first assignment rather than a missing figure.
 */
async function fetchPreviousPeriod(periodStart: Date): Promise<Date | null> {
  const at = periodStart.toISOString();
  const current = await supabase
    .from('rank_period_snapshots')
    .select('scoring_version')
    .eq('period_start', at)
    .order('scoring_version', { ascending: false })
    .limit(1);
  if (current.error !== null || current.data.length === 0) {
    return null;
  }
  const version = current.data[0]?.scoring_version;
  if (version === undefined || version === null) {
    // A period built with no version recorded cannot be matched against one,
    // and guessing would compare two different scoring rules — the thing 0100
    // exists to prevent.
    return null;
  }
  const prior = await supabase
    .from('rank_period_snapshots')
    .select('period_start')
    .lt('period_start', at)
    .eq('scoring_version', version)
    .order('period_start', { ascending: false })
    .limit(1);
  if (prior.error !== null || prior.data.length === 0) {
    return null;
  }
  const found = prior.data[0]?.period_start;
  return found === undefined ? null : new Date(found);
}

async function fetchPeriod(periodStart: Date): Promise<RankRow[]> {
  const { data, error } = await supabase
    // The view, not the table. 0071 added `scoring_version` so an old answer
    // can be kept rather than rewritten, which means the table now holds more
    // than one row per member per period — reading it directly shows somebody
    // twice as soon as a period is rebuilt under a new version. The view keeps
    // the newest.
    .from('rank_period_latest')
    .select(
      'player_id, name, donation_total, duel_total, power_growth, activity_score, offline_hours, tier, tier_reason, below_minimum, minimum_missed, lab_level, lab_adjustment, duel_scoring, duel_days_met, duel_days_read, measured_share, computed_at',
    )
    .eq('period_start', periodStart.toISOString())
    .order('activity_score', { ascending: false, nullsFirst: false });
  if (error) {
    throw new Error(`rank period query failed: ${error.message}`);
  }
  return (data ?? []) as RankRow[];
}

function iso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function RankReportSetting() {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // Whether this rebuild also clears hand-set R1-R3 ranks. Component state, not a
  // stored setting: it deletes something a person typed, so it should be a
  // decision made at the moment the button is pressed.
  const [applyToAssigned, setApplyToAssigned] = useState(false);
  // Tier changes, or the whole roster with its score movement. Component state:
  // it is a way of looking at one answer, not a property of the answer.
  const [showAll, setShowAll] = useState(false);

  // The period now in progress and the ones before it, AS THE DATABASE RESOLVES
  // THEM (0316). This screen used to compute the list from its own copy of the
  // grid; a period can now be set by hand, so only SQL knows the answer.
  const periods = useRecentRankPeriods(6);
  const current = periods.data?.[0];

  // Which period the screen is looking at.
  //
  // It used to be `newestClosed` and nothing else, and on a young database that
  // is a screen showing two empty fortnights: every figure read zero and the
  // dates looked stale, because they were. The picker fixed that.
  //
  // THE DEFAULT IS NOW THE PERIOD IN PROGRESS, and that changed for a reason
  // worth writing down. Pressing Build built whatever the screen was pointed
  // at, and the screen pointed at the newest CLOSED period — so on the morning
  // a new fortnight opened, Build rebuilt the old one and the Members tab went
  // on showing the fortnight before that. Nothing was broken and nothing said
  // so: the movement highlights read from the newest period that EXISTS, and
  // the new one had never been created by anybody.
  //
  // Building a period that has not finished gives a partial answer rather than
  // a wrong one, and the screen says so below. A stale answer says nothing.
  const [chosen, setChosen] = useState<string | null>(null);
  const options = periods.data ?? [];
  const viewingPeriod =
    chosen === null ? current : (options.find((p) => p.start.toISOString() === chosen) ?? current);
  // The epoch until the periods load: the report query waits for them, so
  // nothing is ever fetched for it.
  const viewing = viewingPeriod?.start ?? new Date(0);
  const viewingEnd = viewingPeriod?.end ?? new Date(0);
  const inProgress = viewingPeriod?.inProgress === true;

  const report = useQuery({
    queryKey: ['rank-report', viewing.toISOString()],
    enabled: viewingPeriod !== undefined,
    queryFn: async () => {
      // ASKED, NOT CALCULATED. This used to be `viewing - 14 days`, and the
      // Members tab does something else: `rank_period_movement` (0100) takes
      // the most recent EARLIER period carrying the SAME scoring version,
      // because subtracting two periods scored by different rules reports the
      // difference between the rules rather than between the people.
      //
      // With a period missing from the grid or built under an older version —
      // production has both — the two screens then disagree about what
      // "previous" means and show different tables for the same fortnight.
      // That was the bug. One rule, and it is the view's.
      const previousStart = await fetchPreviousPeriod(viewing);
      const [now, before] = await Promise.all([
        fetchPeriod(viewing),
        previousStart === null ? Promise.resolve([]) : fetchPeriod(previousStart),
      ]);
      return { now, before, previousStart };
    },
  });

  // Sending is separate from building on purpose, and manual on purpose. The
  // message names people who were demoted; nobody should learn they dropped a
  // tier because a rebuild happened to run. An officer presses Build, reads the
  // table, and only then decides to post it.
  const announce = useMutation({
    mutationFn: async (periodStart: Date | null) => {
      // The function composes the message server-side and picks the channel
      // from the notification routing. The browser deliberately cannot say what
      // gets posted: 0076 allows a browser to insert only `event = 'test'`, so
      // that nothing can put arbitrary words into the alliance channel over the
      // collector's name. It may say WHICH period (0355); null is the newest
      // finished one, and the function refuses one still running.
      const { data, error } = await supabase.rpc(
        'announce_rank_period',
        periodStart === null ? {} : { p_period_start: periodStart.toISOString() },
      );
      if (error) {
        throw new Error(rpcFailureMessage(error));
      }
      return data as string;
    },
    onSuccess: (outcome) => {
      setFailed(false);
      // The function reports what it decided — queued, already sent, switched
      // off, nothing finished yet. All four are ordinary outcomes and none of
      // them is an error, so they read the same way.
      setMessage(outcome);
    },
    onError: (mutationError: Error) => {
      setFailed(true);
      setMessage(mutationError.message);
    },
  });

  // The full table as a notice DRAFT (2026-12-02), opened on its own page for
  // a read before Post — which also sends it to Discord, as every notice does.
  // A draft rather than a post because the table names every member with their
  // score, and that is worth a second look before the alliance sees it. Member
  // visibility: rank figures are member-only everywhere else, and a public
  // notice would hand them to anybody with the link.
  const { data: session } = useSession();
  const mayPostNotice = session?.role === 'admin';
  const postNotice = useMutation({
    mutationFn: async (notice: RankNotice) => {
      const { data, error } = await supabase
        .from('announcements')
        .insert({
          title: notice.title,
          body: notice.body,
          starts_at: null,
          ends_at: null,
          pinned: false,
          visibility: 'member',
          channels: null,
          published_at: null,
        })
        .select('announcement_id')
        .single();
      if (error) {
        throw new Error(error.message);
      }
      return data.announcement_id;
    },
    onSuccess: (noticeId) => {
      void queryClient.invalidateQueries({ queryKey: ['board', 'announcements'] });
      window.location.hash = noticeHash(noticeId);
    },
    onError: (postError: Error) => {
      setFailed(true);
      setMessage(`Could not make the notice: ${postError.message}`);
    },
  });

  const build = useMutation({
    mutationFn: async (periodStart: Date) => {
      // `rebuild_rank_period`, not `build_rank_period` (0090). The wrapper is
      // the one allowed to touch `player_ranks`, and it only does so when the
      // box below is ticked and the caller may manage members.
      const { error } = await supabase.rpc('rebuild_rank_period', {
        p_period_start: periodStart.toISOString(),
        p_apply_to_assigned: applyToAssigned,
      });
      if (error) {
        throw new Error(rpcFailureMessage(error));
      }
    },
    onSuccess: () => {
      setFailed(false);
      setMessage(
        applyToAssigned
          ? 'Worked out from the captures inside the period, and applied to R1-R3.'
          : 'Worked out from the captures inside the period. Hand-set ranks left alone.',
      );
      // EVERYTHING, not just this screen's own query. A rebuild changes the rank
      // and the score on the members table (`roster`), the movement highlights
      // (`rank-movement`) and every player page — and invalidating only
      // `rank-report` left all of those showing the previous answer until a
      // reload, which reads as "Rebuild did nothing".
      //
      // Coarse on purpose. A rebuild is a rare, deliberate act, and listing the
      // keys that depend on a rank is a list that goes stale the next time
      // somebody adds a screen that reads one.
      void queryClient.invalidateQueries();
    },
    onError: (error: Error) => {
      setFailed(true);
      setMessage(error.message);
    },
  });

  // One reading per week the period has — two for a fortnight, one for a
  // week cut short by a hand-set period, up to four for a long one.
  const readings = rankPeriodReadingEnds(viewing, viewingEnd);
  const lastReading = readings[readings.length - 1];
  const readingsStillDue = readings.filter((at) => at.getTime() > Date.now());

  if (periods.error) {
    return <p className="error">Could not work out the periods: {periods.error.message}</p>;
  }
  if (periods.isPending || report.isPending) {
    return <p className="empty loading">Loading…</p>;
  }
  if (report.error) {
    return <p className="error">Could not load the report: {report.error.message}</p>;
  }

  const now = report.data?.now ?? [];
  const before = report.data?.before ?? [];
  const beforeByPlayer = new Map(before.map((row) => [row.player_id, row]));

  // Only the members whose tier moved. A list of everyone is the roster; the
  // report is the difference.
  const changed = now
    .filter((row) => {
      const was = beforeByPlayer.get(row.player_id)?.tier;
      return was != null && row.tier != null && was !== row.tier;
    })
    .sort((left, right) => {
      const l = TIER_ORDER[left.tier ?? ''] ?? 0;
      const r = TIER_ORDER[right.tier ?? ''] ?? 0;
      return r - l || (right.activity_score ?? 0) - (left.activity_score ?? 0);
    });

  // Everyone, by score. A TIER change is a step over a percentile boundary, so
  // a member can gain fifteen points and still read as "no change" — which is
  // most of the alliance most of the time, and exactly the movement an officer
  // wants to see before deciding anything. The tier list stays the default
  // because it is the list that produces a decision; this one is the evidence
  // behind it.
  const everyone = [...now].sort(
    (left, right) => (right.activity_score ?? -1) - (left.activity_score ?? -1),
  );
  const rows = showAll ? everyone : changed;
  // What the table sorts by: the previous period beside each row, and the
  // figures derived from it, as plain fields.
  const toReport = (row: RankRow): ReportRow => {
    const previous = beforeByPlayer.get(row.player_id);
    const previousScore = previous?.activity_score ?? null;
    const previousTier = previous?.tier ?? null;
    return {
      ...row,
      previous_tier: previousTier,
      tier_order: row.tier === null ? null : (TIER_ORDER[row.tier] ?? null),
      previous_tier_order: previousTier === null ? null : (TIER_ORDER[previousTier] ?? null),
      score_change:
        row.activity_score === null || previousScore === null
          ? null
          : row.activity_score - previousScore,
      why: whyLabel(row),
    };
  };
  const reportRows = rows.map(toReport);

  // The season column appears only for a period the season rule actually
  // touched. Judged on the WHOLE period (`now`), not on the filtered `rows`,
  // so the column does not come and go as the "show everyone" toggle moves.
  //
  // Between seasons — and for every period scored before version 6 — this is
  // a column of dashes that says nothing, and a report an officer has to
  // defend a demotion from is the wrong place for one.
  const showsLab = now.some((row) => row.lab_level !== null || (row.lab_adjustment ?? 0) !== 0);
  // Under days scoring (0328) the duel column that decided the rank is the day
  // count, not the points, so it gets its own column beside them. Judged on
  // the whole period for the same reason as the season column.
  const showsDuelDays = now.some((row) => row.duel_scoring === 'days');

  const counts = now.reduce<Record<string, number>>((acc, row) => {
    const tier = row.tier ?? '—';
    acc[tier] = (acc[tier] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <>
      <label>
        Period
        {/* The periods the database resolves, not free dates. A period
            boundary is a game week boundary — Monday 02:00 UTC — and the
            weekly contribution readings sit two hours before the game
            clears each week. An arbitrary start puts those readings in the
            wrong place and scores everybody at zero. A period set by hand
            under "Rank periods" shows up here marked. */}
        <Select
          onChange={(chosen) => {
            setChosen(chosen);
            // A success or error sentence describes the rebuild of the period
            // it ran on. Left standing while the reader switches periods, it
            // reads as that period's result — which is how a 07-20 success
            // masqueraded as an 08-03 one twice on 2026-08-12.
            setMessage(null);
          }}
          value={viewing.toISOString()}
        >
          {options.map((period) => (
            <option key={period.start.toISOString()} value={period.start.toISOString()}>
              {iso(period.start)} to {iso(rankPeriodLastDay(period.end))}
              {period.overridden ? ' (set by hand)' : ''}
              {period.inProgress ? ' (in progress)' : ''}
            </option>
          ))}
        </Select>
      </label>

      <p className="subtle">
        Period <strong>{iso(viewing)}</strong> to{' '}
        <strong>{iso(rankPeriodLastDay(viewingEnd))}</strong>
        {viewingPeriod?.overridden ? ' — set by hand' : ''}. Contribution and duel{' '}
        {readings.length === 1 ? 'were read once, at ' : 'were read at '}
        {readings.map((at) => `${iso(at)} 00:00Z`).join(', ')} — 22:00 Sunday server time, two hours
        before the game clears each week — and power at the period's own two boundaries.
      </p>

      {inProgress && (
        // Said rather than refused. Building a period that has not finished is
        // a legitimate thing to want — on a young database it is the only
        // period with any captures in it — but its later weekly readings have
        // not happened yet, so part of the contribution figures will be missing
        // and that must not read as somebody having contributed nothing.
        <p className="empty">
          This period is still running.{' '}
          {readingsStillDue.length > 0 && lastReading !== undefined
            ? `Its ${readings.length === 1 ? 'only' : 'last'} weekly reading is on ${iso(lastReading)}, so contribution and duel for ${readingsStillDue.length === 1 ? 'that week are' : 'those weeks are'} not in yet — building it now gives a partial answer, not a wrong one.`
            : 'Every weekly reading has been taken; only power and offline time can still move.'}
          <br />
          {/* Since 2026-12-02 the Members tab and player pages open on the last
              FINISHED period and offer this one in their pickers, so Build here
              no longer moves what they show by default. `player_current_rank`
              (0281) still follows it. Said next to the button because a
              half-read period grades low until it is rebuilt. */}
          The Members tab and player pages stay on the last finished period unless this one is
          picked there; rebuild after it closes on {iso(rankPeriodLastDay(viewingEnd))} to settle
          the final answer.
        </p>
      )}

      {message && <p className={failed ? 'error' : 'empty'}>{message}</p>}

      <div className="row">
        <button disabled={build.isPending} onClick={() => build.mutate(viewing)} type="button">
          {now.length === 0 ? 'Work out this period' : 'Rebuild'}
        </button>
        {/* The period on screen once it has finished (0355); while the
            picker is on the period still running, the newest finished one —
            a running period's later readings are missing, and the function
            refuses it. The label says which, so nobody posts a fortnight
            they were not looking at. */}
        <button
          disabled={announce.isPending}
          onClick={() => announce.mutate(inProgress ? null : viewing)}
          type="button"
        >
          {announce.isPending
            ? 'Sending…'
            : inProgress
              ? 'Send the last finished period to Discord'
              : `Send ${iso(viewing)} to ${iso(rankPeriodLastDay(viewingEnd))} to Discord`}
        </button>
        {/* The whole table as a notice draft. Finished periods only, like the
            Discord message: a running period's table is partial, and a post
            on the board outlives the week it was right in. */}
        {mayPostNotice && now.length > 0 && (
          <button
            disabled={postNotice.isPending || inProgress}
            onClick={() =>
              postNotice.mutate(rankNotice({ start: viewing, end: viewingEnd }, now.map(toReport)))
            }
            title={inProgress ? 'Available once this period has closed' : undefined}
            type="button"
          >
            {postNotice.isPending
              ? 'Making the draft…'
              : inProgress
                ? 'Post table to notices (after it closes)'
                : 'Post table to notices'}
          </button>
        )}
        {/* Off by default, and deliberately not remembered between visits.
            Ticking it DELETES the hand-set rank of everyone the period could
            grade, and there is no undo on this screen — so it has to be a thing
            somebody chose this time, not a setting they turned on in June. */}
        <label className="row">
          <input
            checked={applyToAssigned}
            onChange={(event) => setApplyToAssigned(event.target.checked)}
            type="checkbox"
          />
          <span>
            Overwrite hand-set R1–R3
            <br />
            <span className="subtle">
              Clears the override so the computed rank shows. R4 and R5 are never touched, and
              nobody the period could not grade is cleared.
            </span>
          </span>
        </label>
        {now.length > 0 && (
          <span className="subtle">
            {Object.entries(counts)
              .sort()
              .map(([tier, count]) => `${tier} ${count}`)
              .join(' · ')}
            {/* The newest row's timestamp IS the rebuild's: every row a pass
                writes carries the same computed_at. Without this, a rebuild
                that lands near the previous one redraws the table identically
                and reads as a click that did nothing. */}
            {' · worked out '}
            {new Date(Math.max(...now.map((row) => Date.parse(row.computed_at))))
              .toISOString()
              .slice(0, 16)
              .replace('T', ' ')}
            Z
          </span>
        )}
      </div>

      {now.length > 0 && (
        <div className="row">
          <button
            className={showAll ? '' : 'active'}
            onClick={() => setShowAll(false)}
            type="button"
          >
            Rank changes ({changed.length})
          </button>
          <button
            className={showAll ? 'active' : ''}
            onClick={() => setShowAll(true)}
            type="button"
          >
            Everyone ({everyone.length})
          </button>
        </div>
      )}

      {now.length === 0 ? (
        <p className="empty">
          Nothing worked out for this period yet. Building it reads the captures that fall inside it
          — if the collector did not run near the two week endings, the figures will be short by
          however much it missed.
        </p>
      ) : !showAll && before.length === 0 ? (
        <p className="empty">
          No previous period to compare against, so every rank here is a first assignment rather
          than a change. Everyone still lists this period's scores.
        </p>
      ) : rows.length === 0 ? (
        <p className="empty">Nobody changed rank this period.</p>
      ) : (
        <RankReportTable
          initialSort={
            showAll
              ? { key: 'activity_score', direction: 'desc' }
              : { key: 'tier_order', direction: 'desc' }
          }
          key={showAll ? 'everyone' : 'changed'}
          rows={reportRows}
          showsDuelDays={showsDuelDays}
          showsLab={showsLab}
        />
      )}
    </>
  );
}
