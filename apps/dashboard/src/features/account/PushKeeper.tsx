import { useEffect } from 'react';
import { useT } from '../../lib/i18n';
import { useSession } from '../../lib/useSession';
import { renewPush } from './push';

/** Keeps push alerts alive on a device that has them on (push.ts). Draws
 * nothing, and does nothing on a device that has them off. */
export function PushKeeper() {
  const t = useT();
  const userId = useSession().data?.userId ?? null;
  useEffect(() => {
    // Nobody asked for this now, so nobody is told it failed; the account page
    // shows whether alerts are on.
    if (userId !== null) renewPush(t, userId).catch(() => undefined);
  }, [t, userId]);
  return null;
}
