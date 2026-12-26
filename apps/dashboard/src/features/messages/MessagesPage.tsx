import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/core';
import { useMayView } from '../../lib/useMayView';
import { WriteMessage } from './WriteMessage';
import {
  type Message,
  TEXT_MAX,
  UNREAD_QUERY,
  boxQuery,
  fetchBox,
  markRead,
  replyTo,
} from './data';

type Tab = 'in' | 'out' | 'write';

/** The account's messages: received, sent, and - for officers - writing one
 * (0419). In-game messages raise no notification on a phone; these are pushed
 * to it, and stay here for 30 days. */
export function MessagesPage() {
  const t = useT();
  const maySend = useMayView('push.send') === true;
  const [tab, setTab] = useState<Tab>('in');
  const tabs: [Tab, string][] = [
    ['in', t('Received')],
    ['out', t('Sent')],
    ...(maySend ? ([['write', t('Write')]] as [Tab, string][]) : []),
  ];
  return (
    <section aria-labelledby="messages-heading">
      <h2 id="messages-heading">{t('Messages')}</h2>
      <p className="subtle">
        {t('Kept for 30 days. Only you and the people a message was sent to can read it.')}
      </p>
      <nav aria-label={t('Messages')} className="tabs">
        {tabs.map(([id, label]) => (
          <button
            aria-current={tab === id ? 'page' : undefined}
            className="tab"
            key={id}
            onClick={() => setTab(id)}
            type="button"
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === 'write' ? <WriteMessage /> : <Box box={tab} key={tab} />}
    </section>
  );
}

function Box({ box }: { box: 'in' | 'out' }) {
  const t = useT();
  const client = useQueryClient();
  const { data, error } = useQuery({
    queryKey: boxQuery(box),
    queryFn: () => fetchBox(box),
    refetchInterval: 60_000,
  });

  // On screen is read: the whole text shows, with nothing left to open. The list
  // keeps its "new" marks until it is next fetched, so they can be seen.
  const unread = box === 'in' ? (data ?? []).filter((m) => m.read_at === null) : [];
  const ids = unread.map((m) => m.message_id).join(' ');
  useEffect(() => {
    if (ids === '') return;
    markRead(ids.split(' ')).then(
      () => client.invalidateQueries({ queryKey: UNREAD_QUERY }),
      () => undefined,
    );
  }, [ids, client]);

  if (error)
    return (
      <p className="error" role="alert">
        {error.message}
      </p>
    );
  if (data === undefined) return <p className="empty loading">{t('Loading…')}</p>;
  if (data.length === 0) return <p className="empty">{t('No messages in the last 30 days.')}</p>;
  return (
    <ul className="messages">
      {data.map((message) => (
        <li key={message.message_id}>
          <div className="message-head">
            <strong>{wordsOf(message, t).title}</strong>
            {box === 'in' && message.read_at === null && (
              <span className="badge badge-fresh">{t('New')}</span>
            )}
          </div>
          <p className="message-body">{wordsOf(message, t).body}</p>
          {message.link !== null && (
            <p>
              <a href={message.link}>{t('Open the page')}</a>
            </p>
          )}
          <p className="subtle">
            {box === 'in'
              ? t('From {name}', { name: message.sender_name })
              : t('To {name}', { name: audienceLabel(message, t) })}{' '}
            · <time dateTime={message.sent_at}>{new Date(message.sent_at).toLocaleString()}</time>
            {box === 'out' && (
              <>
                {' · '}
                {t('read by {read} of {people}', {
                  read: message.people_read ?? 0,
                  people: message.people ?? 0,
                })}
              </>
            )}
          </p>
          {message.may_reply && <Reply message={message} />}
        </li>
      ))}
    </ul>
  );
}

/** A person's message as written; the database's own in the reader's language. */
export function wordsOf(
  message: Pick<Message, 'audience' | 'title' | 'body' | 'sender_name'>,
  t: Translate,
): { title: string; body: string } {
  if (message.audience !== 'sign_in') return { title: message.title, body: message.body };
  return {
    title: t('New sign-in: {name}', { name: message.sender_name }),
    body: t(
      'Your account was opened by scanning a QR in the game. Not you? Press Sign out: every device is signed out within the hour. Never scan a QR somebody sends you.',
    ),
  };
}

function audienceLabel(message: Message, t: Translate): string {
  switch (message.audience) {
    case 'alliance':
      return t('Whole alliance');
    case 'ranks':
      return (message.ranks ?? []).map((rank) => `R${rank}`).join(', ');
    case 'site':
      return t('Everyone on the site (news)');
    default:
      return (message.to_names ?? []).join(', ');
  }
}

function Reply({ message }: { message: Message }) {
  const t = useT();
  const id = useId();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const reply = useMutation({
    mutationFn: () => replyTo(message.message_id, text),
    onSuccess: () => {
      setText('');
      setOpen(false);
      return client.invalidateQueries({ queryKey: boxQuery('out') });
    },
  });
  if (!open) {
    return (
      <p>
        <button onClick={() => setOpen(true)} type="button">
          {t('Reply')}
        </button>{' '}
        {reply.isSuccess && <output>{t('Reply sent.')}</output>}
      </p>
    );
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        reply.mutate();
      }}
    >
      <div className="field">
        <label htmlFor={id}>{t('Reply to {name}', { name: message.sender_name })}</label>
        <textarea
          id={id}
          maxLength={TEXT_MAX}
          onChange={(event) => setText(event.target.value)}
          rows={3}
          value={text}
        />
      </div>
      <p>
        <button className="primary" disabled={reply.isPending || text.trim() === ''} type="submit">
          {t('Send')}
        </button>{' '}
        <button onClick={() => setOpen(false)} type="button">
          {t('Cancel')}
        </button>
      </p>
      {reply.error && (
        <p className="error" role="alert">
          {reply.error.message}
        </p>
      )}
    </form>
  );
}
