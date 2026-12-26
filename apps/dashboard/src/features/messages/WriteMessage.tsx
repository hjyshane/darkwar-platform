import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { useT } from '../../lib/i18n';
import { RecipientPicker } from './RecipientPicker';
import {
  type Audience,
  REACH_QUERY,
  ROSTER_QUERY,
  TEXT_MAX,
  TITLE_MAX,
  fetchReach,
  fetchRecipients,
  isPageLink,
  pageLink,
  reachOf,
  sendMessage,
} from './data';

const RANKS = [5, 4, 3, 2, 1] as const;

/** Write a message: to the alliance, some ranks, chosen members, or - an admin's
 * news - everybody on the site. */
export function WriteMessage() {
  const t = useT();
  const id = useId();
  const client = useQueryClient();
  const reach = useQuery({ queryKey: REACH_QUERY, queryFn: fetchReach });
  const roster = useQuery({ queryKey: ROSTER_QUERY, queryFn: fetchRecipients });
  const [to, setTo] = useState<Audience>('alliance');
  const [ranks, setRanks] = useState<number[]>([5, 4]);
  const [players, setPlayers] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [link, setLink] = useState('');

  const send = useMutation({
    mutationFn: sendMessage,
    onSuccess: () => {
      setTitle('');
      setText('');
      setLink('');
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['messages'] }),
  });

  const problem = reach.error ?? roster.error;
  if (problem)
    return (
      <p className="error" role="alert">
        {problem.message}
      </p>
    );
  if (reach.data == null || roster.data === undefined) {
    return <p className="empty loading">{t('Loading…')}</p>;
  }

  const { people, alerts } = reachOf({ to, ranks, players }, reach.data, roster.data);
  const linkOk = isPageLink(pageLink(link));
  const maySend =
    !send.isPending && people > 0 && title.trim() !== '' && text.trim() !== '' && linkOk;
  const audiences: [Audience, string][] = [
    ['alliance', t('Whole alliance')],
    ['ranks', t('By rank')],
    ['players', t('Chosen members')],
  ];
  if (reach.data.site !== null) audiences.push(['site', t('Everyone on the site (news)')]);

  return (
    <form
      className="message-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (maySend && window.confirm(t('Send this to {count} people now?', { count: people }))) {
          send.mutate({ to, title, text, link, ranks, players });
        }
      }}
    >
      <fieldset className="message-to">
        <legend>{t('Recipients')}</legend>
        {audiences.map(([value, label]) => (
          <button
            aria-pressed={to === value}
            className="filter-chip"
            key={value}
            onClick={() => setTo(value)}
            type="button"
          >
            {label}
          </button>
        ))}
      </fieldset>
      {to === 'ranks' && (
        <fieldset className="message-to">
          <legend>{t('Ranks')}</legend>
          {RANKS.map((rank) => (
            <button
              aria-pressed={ranks.includes(rank)}
              className="filter-chip"
              key={rank}
              onClick={() =>
                setRanks(ranks.includes(rank) ? ranks.filter((r) => r !== rank) : [...ranks, rank])
              }
              type="button"
            >
              R{rank}
            </button>
          ))}
        </fieldset>
      )}
      {to === 'players' && (
        <RecipientPicker chosen={players} onChange={setPlayers} roster={roster.data} />
      )}
      <p className="subtle">
        {t('{people} people get it in their messages; {alerts} of them also as a phone alert.', {
          people,
          alerts,
        })}
      </p>
      <div className="field">
        <label htmlFor={`${id}-title`}>{t('Title')}</label>
        <input
          id={`${id}-title`}
          maxLength={TITLE_MAX}
          onChange={(event) => setTitle(event.target.value)}
          type="text"
          value={title}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-text`}>{t('Message')}</label>
        <textarea
          id={`${id}-text`}
          maxLength={TEXT_MAX}
          onChange={(event) => setText(event.target.value)}
          rows={4}
          value={text}
        />
        <span className="subtle">
          {text.length}/{TEXT_MAX}
        </span>
      </div>
      <div className="field">
        <label htmlFor={`${id}-link`}>{t('Page to open on a tap (optional)')}</label>
        <input
          aria-invalid={!linkOk}
          id={`${id}-link`}
          onChange={(event) => setLink(event.target.value)}
          placeholder="https://cbfw.us/#/calendar"
          type="text"
          value={link}
        />
        {!linkOk && (
          <p className="error" role="alert">
            {t('Paste the address of a page on this site.')}
          </p>
        )}
      </div>
      <p>
        <button className="primary" disabled={!maySend} type="submit">
          {send.isPending ? t('Sending…') : t('Send')}
        </button>
      </p>
      {send.data !== undefined && (
        <output>
          {t('Sent to {people} people, {alerts} of them as a phone alert.', { ...send.data })}
        </output>
      )}
      {send.error && (
        <p className="error" role="alert">
          {send.error.message}
        </p>
      )}
    </form>
  );
}
