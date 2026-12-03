import { Select } from '../../components/ui/Select';
import { type RankPeriod, rankPeriodLastDay } from '../../lib/rankPeriod';
import { type PeriodStatus, periodKey } from './periodRanks';

function day(at: Date): string {
  return at.toISOString().slice(0, 10);
}

function minute(at: Date): string {
  return `${at.toISOString().slice(0, 16).replace('T', ' ')}Z`;
}

/** What the chosen period's answer is worth, in one sentence.
 *
 * Said every time rather than only when something is off: "final" is the
 * thing an officer needs before demoting anybody, and silence reads the same
 * as "not checked". */
function statusLine(period: RankPeriod, status: PeriodStatus): string {
  const lastDay = day(rankPeriodLastDay(period.end));
  switch (status.state) {
    case 'unbuilt':
      return 'Nobody has worked this period out yet — build it under Settings › Rank Rebuild. Ranks are blank until then.';
    case 'running':
      return `Still running until ${lastDay}: worked out ${minute(status.builtAt as Date)}, before all its weekly readings, so these ranks are partial.`;
    case 'partial':
      return `Worked out ${minute(status.builtAt as Date)}, before its last weekly reading (${minute(status.lastReading as Date)}), so that week counts as nothing. Rebuild it under Settings › Rank Rebuild to settle it.`;
    case 'final':
      return `Final — worked out ${minute(status.builtAt as Date)}, after every weekly reading.`;
  }
}

export interface MemberPeriodPickerProps {
  options: readonly RankPeriod[];
  /** The period on screen, as `periodKey` spells it. */
  value: string;
  /** The newest finished period that was built: the default, marked as such. */
  newestFinished: string | null;
  status: PeriodStatus | null;
  onChange: (start: string) => void;
}

/** Which rank period the Members table shows. */
export function MemberPeriodPicker({
  options,
  value,
  newestFinished,
  status,
  onChange,
}: MemberPeriodPickerProps) {
  const period = options.find((entry) => periodKey(entry.start) === value);
  return (
    <div className="member-period">
      <label className="row">
        <span>Ranking period</span>
        <Select onChange={onChange} value={value}>
          {options.map((entry) => {
            const key = periodKey(entry.start);
            return (
              <option key={key} value={key}>
                {day(entry.start)} to {day(rankPeriodLastDay(entry.end))}
                {key === newestFinished ? ' · latest finished' : ''}
                {entry.overridden ? ' (set by hand)' : ''}
                {entry.inProgress ? ' (in progress)' : ''}
              </option>
            );
          })}
        </Select>
      </label>
      {period !== undefined && status !== null && (
        <p className={status.state === 'final' ? 'subtle' : 'empty'}>
          {statusLine(period, status)}
        </p>
      )}
    </div>
  );
}
