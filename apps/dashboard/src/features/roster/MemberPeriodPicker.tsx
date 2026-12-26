import { Select } from '../../components/ui/Select';
import { type Translate, useT } from '../../lib/i18n';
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
function statusLine(period: RankPeriod, status: PeriodStatus, t: Translate): string {
  switch (status.state) {
    case 'unbuilt':
      return t(
        'Nobody has worked this period out yet — build it under Settings › Rank Rebuild. Ranks are blank until then.',
      );
    case 'running':
      return t(
        'Still running until {day}: worked out {built}, before all its weekly readings, so these ranks are partial.',
        { day: day(rankPeriodLastDay(period.end)), built: minute(status.builtAt as Date) },
      );
    case 'partial':
      return t(
        'Worked out {built}, before its last weekly reading ({reading}), so that week counts as nothing. Rebuild it under Settings › Rank Rebuild to settle it.',
        {
          built: minute(status.builtAt as Date),
          reading: minute(status.lastReading as Date),
        },
      );
    case 'final':
      return t('Final — worked out {built}, after every weekly reading.', {
        built: minute(status.builtAt as Date),
      });
  }
}

/** One period as the picker names it: its days, then what sets it apart. */
function periodLabel(period: RankPeriod, isNewestFinished: boolean, t: Translate): string {
  return [
    t('{from} to {to}', { from: day(period.start), to: day(rankPeriodLastDay(period.end)) }),
    isNewestFinished ? ` · ${t('latest finished')}` : '',
    period.overridden ? ` (${t('set by hand')})` : '',
    period.inProgress ? ` (${t('in progress')})` : '',
  ].join('');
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
  const t = useT();
  const period = options.find((entry) => periodKey(entry.start) === value);
  return (
    <div className="member-period">
      <label className="row">
        <span>{t('Ranking period')}</span>
        <Select onChange={onChange} value={value}>
          {options.map((entry) => {
            const key = periodKey(entry.start);
            return (
              <option key={key} value={key}>
                {periodLabel(entry, key === newestFinished, t)}
              </option>
            );
          })}
        </Select>
      </label>
      {period !== undefined && status !== null && (
        <p className={status.state === 'final' ? 'subtle' : 'empty'}>
          {statusLine(period, status, t)}
        </p>
      )}
    </div>
  );
}
