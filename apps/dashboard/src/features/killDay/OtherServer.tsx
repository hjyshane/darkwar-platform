import { Fragment, type ReactNode, useState } from 'react';
import { QueryProblem } from '../../components/QueryProblem';
import { useNow } from '../../components/shell/useShellNav';
import { useT } from '../../lib/i18n';
import { ScanRequest } from './ScanRequest';
import { type KillDay, type OtherTarget, parseOtherServer, useOtherServer } from './killDay';

/** The server picked last on this device. */
const SERVER_KEY = 'dw-kill-day-server';

function readServer(): number | null {
  try {
    const id = Number(window.localStorage.getItem(SERVER_KEY));
    return id > 0 ? id : null;
  } catch {
    return null;
  }
}

function saveServer(id: number) {
  try {
    window.localStorage.setItem(SERVER_KEY, `${id}`);
  } catch {
    // Picked anew next time; nothing worse.
  }
}

/** The radar for a server the reader names (0463): the picker, the button for a scan,
 * and its bases once somebody has asked for one. */
export function OtherServer({
  day,
  radar,
}: { day: KillDay; radar: (target: OtherTarget) => ReactNode }) {
  const t = useT();
  const now = useNow(10_000);
  const [saved, setSaved] = useState(readServer);
  // One picked weeks ago may have left the group, or be our own opponent now.
  const picked = saved !== null && day.servers?.includes(saved) ? saved : null;
  const { data, isPending, error, refetch, isFetching } = useOtherServer(picked);
  const target = parseOtherServer(data, day);

  return (
    <>
      <p className="kill-day__picker">
        <label htmlFor="kill-day-server">{t('Your opponent’s server')}</label>
        <select
          id="kill-day-server"
          onChange={(event) => {
            const id = Number(event.target.value);
            saveServer(id);
            setSaved(id);
          }}
          value={picked ?? ''}
        >
          <option disabled value="">
            {t('Choose a server')}
          </option>
          {day.servers?.map((id) => (
            <option key={id} value={id}>
              #{id}
            </option>
          ))}
        </select>
      </p>
      {picked === null ? (
        <p className="empty">
          {t('Choose the server you face in the Alliance Duel to see its bases on the kill day.')}
        </p>
      ) : isPending ? (
        <p className="empty loading">{t('Loading…')}</p>
      ) : error && data === undefined ? (
        <QueryProblem
          onRetry={() => void refetch()}
          retrying={isFetching}
          what={t('the opponent’s bases')}
        />
      ) : target === null ? (
        <p className="empty">{t('#{server} cannot be scanned.', { server: picked })}</p>
      ) : (
        // Both start anew with each server.
        <Fragment key={picked}>
          <ScanRequest now={now} on={day.scanOnRequest} other target={target} />
          {target.asked ? (
            radar(target)
          ) : (
            <p className="empty">
              {t(
                'Ask for a scan on the kill day to see the bases of #{server}. Its list, marks and alarms then work here until the kill day ends.',
                { server: picked },
              )}
            </p>
          )}
        </Fragment>
      )}
    </>
  );
}
