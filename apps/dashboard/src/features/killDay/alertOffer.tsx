import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { useSession } from '../../lib/useSession';
import { PushIntroCard } from '../account/PushIntro';
import { PUSH_QUERY, fetchPushStatus, pushSupport } from '../account/push';

/** Asked no more on this device about alerts for enemy bases. */
const NO_ALERT_KEY = 'dw-push-enemy-no';

function alertsRefused(): boolean {
  try {
    return window.localStorage.getItem(NO_ALERT_KEY) !== null;
  } catch {
    return false;
  }
}

/** Whether an alert about an enemy base would reach this member, and the card that
 * offers to turn alerts on here, for right after they have asked for one. */
export function useAlertOffer() {
  const t = useT();
  const userId = useSession().data?.userId ?? null;
  const { data: push } = useQuery({ queryKey: PUSH_QUERY, queryFn: fetchPushStatus });
  const [open, setOpen] = useState(false);
  return {
    told: push?.on === true && push.muted?.includes('enemy') !== true,
    /** Whether there is anything to offer. */
    offer: () => {
      const due = push != null && !push.on && pushSupport() !== 'none' && !alertsRefused();
      setOpen(due);
      return due;
    },
    card: open && userId !== null && (
      <PushIntroCard
        lead={{
          title: t('Turn on alerts on this device?'),
          text: t(
            'Your phone tells you when a scan you asked for is done, when a base you set an alarm on is seen without its shield, and on the kill day when a marked base moves.',
          ),
        }}
        neverTicked={false}
        onClose={(never) => {
          if (never) {
            try {
              window.localStorage.setItem(NO_ALERT_KEY, '1');
            } catch {
              // It is offered again at the next request; nothing worse.
            }
          }
          setOpen(false);
        }}
        userId={userId}
      />
    ),
  };
}
