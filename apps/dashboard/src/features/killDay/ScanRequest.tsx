import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { formatAge } from '../../lib/freshness';
import { useLanguage, useT } from '../../lib/i18n';
import { readZone } from '../../lib/timezone';
import { useAlertOffer } from './alertOffer';
import { type ScanAnswer, type Target, askForScan } from './killDay';

/** Has the collector read this map now: the marked bases, and every other on it.
 * Whoever asks gets an alert when it is done, so one without alerts is offered them.
 *
 * `other`: a server that neither of ours faces. It can be asked for on the kill day
 * only, waits for our opponents' maps, and a refusal says when to come back (0463). */
export function ScanRequest({
  target,
  on,
  now,
  other = false,
}: { target: Target; on: boolean; now: Date; other?: boolean }) {
  const t = useT();
  const { language } = useLanguage();
  const client = useQueryClient();
  const alerts = useAlertOffer();
  const [refusal, setRefusal] = useState<{ answer: ScanAnswer; retryAt: Date | null } | null>(null);
  const [broken, setBroken] = useState(false);
  const [asking, setAsking] = useState(false);
  const { serverId: server, scanAskedAt: askedAt, scanMine: mine, scanMissed: missed } = target;
  const failed = target.scanRetryAt !== null && target.scanRetryAt > now;
  const open = askedAt !== null && !missed && target.scanRetryAt === null;
  const closed = other && target.startsAt > now;
  const age = askedAt === null ? '' : formatAge(askedAt.toISOString(), now, t);

  const ask = async () => {
    setRefusal(null);
    setBroken(false);
    setAsking(true);
    try {
      const { answer, retryAt } = await askForScan(server);
      if (answer === 'asked' || answer === 'waiting') alerts.offer();
      else setRefusal({ answer, retryAt });
      // The status says whether requests are taken at all, for either kind.
      await Promise.all([
        client.invalidateQueries({ queryKey: ['killDay', 'status'] }),
        other && client.invalidateQueries({ queryKey: ['killDay', 'server', server] }),
      ]);
    } catch {
      setBroken(true);
    } finally {
      setAsking(false);
    }
  };

  const clock = (at: Date) =>
    new Intl.DateTimeFormat(language, {
      ...(closed ? { weekday: 'short', month: 'short', day: 'numeric' } : {}),
      hour: '2-digit',
      minute: '2-digit',
      timeZone: readZone(),
    }).format(at);

  /** Why not, and when to try again. */
  const why = (answer: ScanAnswer, retryAt: Date | null): string | null => {
    const time = retryAt === null ? '' : clock(retryAt);
    switch (answer) {
      case 'closed':
        return t('Another server can be scanned on the kill day only, from {time}.', { time });
      case 'fresh':
        return other
          ? t('This map was scanned less than 15 minutes ago. Ask again at {time}.', { time })
          : t('The map was scanned less than 5 minutes ago.');
      case 'too_soon':
        return t('You asked for a scan a short while ago. You can ask for another at {time}.', {
          time,
        });
      case 'busy':
        return t('Every scan of this hour is taken. The next can be asked for at {time}.', {
          time,
        });
      case 'failed':
        return t('The collector could not scan #{server}. You can ask again at {time}.', {
          server,
          time,
        });
      case 'not_there':
        return other
          ? t('#{server} cannot be scanned.', { server })
          : t('#{server} is no longer a duel opponent.', { server });
      default:
        return null;
    }
  };

  const status = () => {
    if (broken) return t('Could not ask for a scan. Try again.');
    if (closed) return why('closed', target.startsAt);
    // One whose time has come is no longer true.
    if (refusal !== null && (refusal.retryAt === null || refusal.retryAt > now)) {
      const reason = why(refusal.answer, refusal.retryAt);
      if (reason !== null) return reason;
    }
    if (failed) return why('failed', target.scanRetryAt);
    if (open) {
      return [
        mine
          ? t('Scan asked for {age}. The list updates as the map is read.', { age })
          : t('A scan was asked for {age}. Ask too to get an alert when it is done.', { age }),
        other && t('The opponents of CBFW and ACE are read first, so this can take up to an hour.'),
        mine && alerts.told && t('You get an alert when it is done.'),
      ]
        .filter(Boolean)
        .join(' ');
    }
    if (!on) return t('The collector is not taking scan requests right now.');
    return missed ? t('The scan asked for {age} did not happen. Ask again.', { age }) : null;
  };

  return (
    <div className="kill-day__scan">
      <button
        disabled={(open && mine) || closed || failed || !on || asking}
        onClick={() => void ask()}
        type="button"
      >
        {t('Scan #{server} now', { server })}
      </button>
      <span
        aria-live="polite"
        className={broken || refusal?.answer === 'not_there' ? 'error' : 'subtle'}
      >
        {status()}
      </span>
      {alerts.card}
    </div>
  );
}
