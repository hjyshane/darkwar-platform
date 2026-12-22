import { useQuery } from '@tanstack/react-query';
import { useT } from '../../lib/i18n';
import { MESSAGES } from '../../lib/route';
import { UNREAD_QUERY, fetchUnread } from './data';

function useUnread() {
  return useQuery({ queryKey: UNREAD_QUERY, queryFn: fetchUnread, refetchInterval: 60_000 }).data;
}

/** The box, in the header, with how many wait. */
export function MessagesLink() {
  const t = useT();
  const unread = useUnread();
  if (unread == null) return null;
  return (
    <a className="header-link" href={MESSAGES}>
      {unread > 0 ? t('Messages ({count})', { count: unread }) : t('Messages')}
    </a>
  );
}

/** "You have new messages", at the top of every page: on a phone the header's
 * links are behind ⋯, and a member without alerts has no other sign. */
export function MessagesBanner() {
  const t = useT();
  const unread = useUnread();
  if (unread == null || unread === 0) return null;
  return (
    <aside aria-label={t('New messages')} className="reply-alerts">
      <div className="reply-alerts-head">
        <strong>{t('New messages: {count}', { count: unread })}</strong>
        <a href={MESSAGES}>{t('Read')}</a>
      </div>
    </aside>
  );
}
