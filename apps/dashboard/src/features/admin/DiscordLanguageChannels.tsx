import { useState } from 'react';
import { FreshnessBadge } from '../../components/FreshnessBadge';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { Select } from '../../components/ui/Select';
import {
  type DiscordDirectory,
  channelGroups,
  channelName,
  suggestedName,
  useCreateDiscordWebhook,
  useRefreshDiscordDirectory,
} from '../../lib/discordDirectory';
import { LANGUAGES, useT } from '../../lib/i18n';
import { type SortState, nextSortKeys, searchRows, sortRows } from '../../lib/tableControls';
import {
  type Channel,
  languageName,
  useAddLanguageWebhook,
  useRemoveChannel,
  useSendLanguageTest,
  useToggleChannel,
} from './discordDelivery';

/** Settings › Operations › Discord, Channels tab: one Discord channel per
 *  language (0468). Every member alert also goes to each, in its language; the
 *  database makes the copies, so there is nothing to set per message. */

interface LanguageRow {
  language: string;
  channel: string;
  posts_into: string | null;
  enabled: boolean;
  last_delivered_at: string | null;
  last_error: string | null;
  source: Channel;
}

export function DiscordLanguageChannels({
  channels,
  directory,
  say,
}: {
  /** Every channel of the alliance; the language ones are listed here. */
  channels: readonly Channel[];
  directory: DiscordDirectory | undefined;
  /** The tab's one status line. */
  say: (text: string, failed?: boolean) => void;
}) {
  const t = useT();
  const toggle = useToggleChannel();
  const remove = useRemoveChannel();
  const sendTest = useSendLanguageTest();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState[]>([]);

  const rows: LanguageRow[] = channels.flatMap((row) =>
    row.language === null
      ? []
      : [
          {
            language: languageName(row.language),
            channel: row.channel,
            posts_into: channelName(directory, directory?.webhooks[row.channel]),
            enabled: row.enabled,
            last_delivered_at: row.last_delivered_at,
            last_error: row.last_error,
            source: row,
          },
        ],
  );
  const shown = sortRows(
    searchRows(rows, query, ['language', 'channel', 'posts_into', 'last_error']),
    sort.length === 0 ? [{ key: 'language', direction: 'asc' }] : sort,
  );
  const onSort = (key: string, additive: boolean) => setSort(nextSortKeys(sort, key, additive));
  const fail = (error: Error) => say(error.message, true);

  const onTest = (row: LanguageRow) =>
    sendTest.mutate(row.source.language ?? '', {
      onSuccess: (result) => {
        if (result === 'sent') {
          say(t('Test sent. It shows up in Discord within a few seconds, marked as a test.'));
        } else if (result === 'wait') {
          say(t('A test of this message went out less than a minute ago.'), true);
        } else {
          say(t('Switch this channel on first.'), true);
        }
      },
      onError: fail,
    });

  const onRemove = (row: LanguageRow) => {
    const question = t(
      'Remove {channel}? Alerts stop being posted in {language}, and its webhook URL cannot be read back.',
      { channel: row.channel, language: row.language },
    );
    if (!window.confirm(question)) return;
    remove.mutate(row.channel, {
      onSuccess: () => say(t('Removed {channel}.', { channel: row.channel })),
      onError: fail,
    });
  };

  return (
    <section aria-labelledby="discord-languages">
      <h4 id="discord-languages">{t('Language channels')}</h4>
      <p className="subtle">
        {t(
          'Pick one channel per language. Every member alert is also posted there in that language, and the English messages stay where they are. Only the English message mentions anybody. Officer and system alerts stay in English only, and text officers write is posted as written.',
        )}
      </p>
      {rows.length > 0 && (
        <>
          <TableSearch
            label={t('Search languages')}
            onChange={setQuery}
            shown={shown.length}
            total={rows.length}
            unit={t('languages')}
            value={query}
          />
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <SortableTh className="label" onSort={onSort} sort={sort} sortKey="language">
                    {t('Language')}
                  </SortableTh>
                  <SortableTh className="label" onSort={onSort} sort={sort} sortKey="channel">
                    {t('Channel')}
                  </SortableTh>
                  <SortableTh className="label" onSort={onSort} sort={sort} sortKey="posts_into">
                    {t('Posts into')}
                  </SortableTh>
                  <SortableTh onSort={onSort} sort={sort} sortKey="enabled">
                    {t('On')}
                  </SortableTh>
                  <SortableTh onSort={onSort} sort={sort} sortKey="last_delivered_at">
                    {t('Last delivered')}
                  </SortableTh>
                  <SortableTh className="label" onSort={onSort} sort={sort} sortKey="last_error">
                    {t('Last error')}
                  </SortableTh>
                  <th scope="col">
                    <span className="visually-hidden">{t('Actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <tr key={row.channel}>
                    <td className="label">{row.language}</td>
                    <td className="label">{row.channel}</td>
                    <td className="label">
                      {row.posts_into === null ? (
                        <span className="subtle">—</span>
                      ) : (
                        `#${row.posts_into}`
                      )}
                    </td>
                    <td>
                      <input
                        aria-label={t('Enable {channel}', { channel: row.channel })}
                        checked={row.enabled}
                        onChange={() =>
                          toggle.mutate(row.source, {
                            onSuccess: () => say(t('Channel updated.')),
                            onError: fail,
                          })
                        }
                        type="checkbox"
                      />
                    </td>
                    <td>
                      {row.last_delivered_at === null ? (
                        <span className="subtle">{t('never')}</span>
                      ) : (
                        <FreshnessBadge capturedAt={row.last_delivered_at} />
                      )}
                    </td>
                    <td className="label">
                      {row.last_error === null ? <span className="subtle">—</span> : row.last_error}
                    </td>
                    <td>
                      <div className="row discord-channel-actions">
                        <button
                          disabled={sendTest.isPending}
                          onClick={() => onTest(row)}
                          type="button"
                        >
                          {t('Send test')}
                        </button>
                        <button onClick={() => onRemove(row)} type="button">
                          {t('Remove')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <AddLanguage channels={channels} directory={directory} say={say} />
    </section>
  );
}

/** The form under the table: a language that has no channel yet, and the
 *  Discord channel for it, made by the bot or pasted as a URL. */
function AddLanguage({
  channels,
  directory,
  say,
}: {
  channels: readonly Channel[];
  directory: DiscordDirectory | undefined;
  say: (text: string, failed?: boolean) => void;
}) {
  const t = useT();
  const create = useCreateDiscordWebhook();
  const paste = useAddLanguageWebhook();
  const refreshDirectory = useRefreshDiscordDirectory();
  const [language, setLanguage] = useState('');
  const [pick, setPick] = useState('');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');

  const taken = new Set(channels.map((row) => row.language));
  const free = LANGUAGES.filter((each) => each.code !== 'en' && !taken.has(each.code));
  if (free.length === 0) {
    return <p className="subtle">{t('Every language has a channel.')}</p>;
  }
  // The language picked may have got its channel since (the bot's answer comes
  // a moment later): the form is then for the next one.
  const chosen = free.some((each) => each.code === language) ? language : '';
  const groups = channelGroups(directory);
  const creating = (directory?.creates ?? []).some((made) => !made.done);

  /** The Discord channel's own name, unless an ordinary channel has it. */
  const nameFor = (id: string, code: string): string => {
    const picked = channelName(directory, id);
    const base = picked === null ? 'alerts' : suggestedName(picked);
    const used = picked === null || channels.some((row) => row.channel === base);
    return used && code !== '' ? `${base}-${code}` : base;
  };
  const clear = () => {
    setLanguage('');
    setPick('');
    setName('');
    setUrl('');
  };

  const onCreate = () =>
    create.mutate(
      { name: name.trim(), discordChannel: pick, language: chosen },
      {
        onSuccess: (result) => {
          if (result === 'sent') {
            say(
              t('Asking Discord for a webhook in #{discord}…', {
                discord: channelName(directory, pick) ?? '?',
              }),
            );
            clear();
          } else if (result === 'wait') {
            say(t('A webhook for this name is already on its way.'));
          } else {
            say(t('No Discord bot is set up (runbook: gift-codes).'), true);
          }
        },
        onError: (error) => say(error.message, true),
      },
    );
  const onPaste = () =>
    paste.mutate(
      { name, url, language: chosen },
      {
        onSuccess: () => {
          say(
            t('Saved {name}. Nothing has been posted yet — use Send test.', { name: name.trim() }),
          );
          clear();
          refreshDirectory.mutate();
        },
        onError: (error) =>
          say(
            error.message === 'not-a-webhook'
              ? t(
                  'That does not look like a Discord webhook URL. In Discord: channel settings → Integrations → Webhooks → Copy Webhook URL.',
                )
              : error.message === 'taken'
                ? t('That name or language already has a channel.')
                : error.message,
            true,
          ),
      },
    );

  return (
    <div className="row">
      <div className="field">
        <label htmlFor="discord-language">{t('Language')}</label>
        <Select
          id="discord-language"
          onChange={(code) => {
            setLanguage(code);
            setName(nameFor(pick, code));
          }}
          value={chosen}
        >
          <option value="">{t('Pick a language…')}</option>
          {free.map((each) => (
            <option key={each.code} value={each.code}>
              {each.name}
            </option>
          ))}
        </Select>
      </div>
      {groups.length > 0 ? (
        <div className="field">
          <label htmlFor="discord-language-pick">{t('Its Discord channel')}</label>
          <Select
            id="discord-language-pick"
            onChange={(id) => {
              setPick(id);
              setName(nameFor(id, chosen));
            }}
            value={pick}
          >
            <option value="">{t('Pick a channel…')}</option>
            {groups.flatMap((group) =>
              group.channels.map((channel) => (
                <option key={channel.id} value={channel.id}>
                  {group.category === null ? '' : `${group.category} › `}#{channel.name}
                </option>
              )),
            )}
          </Select>
        </div>
      ) : (
        <div className="field">
          <label htmlFor="discord-language-url">{t('Its webhook URL')}</label>
          {/* type=password: this is a credential and the screen may be shared. */}
          <input
            autoComplete="off"
            id="discord-language-url"
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://discord.com/api/webhooks/…"
            type="password"
            value={url}
          />
        </div>
      )}
      <div className="field">
        <label htmlFor="discord-language-name">{t('Its name here')}</label>
        <input
          id="discord-language-name"
          onChange={(event) => setName(event.target.value)}
          value={name}
        />
      </div>
      {groups.length > 0 ? (
        <button
          disabled={
            chosen === '' || pick === '' || name.trim() === '' || create.isPending || creating
          }
          onClick={onCreate}
          type="button"
        >
          {creating ? t('Making…') : t('Add the language')}
        </button>
      ) : (
        <button
          disabled={chosen === '' || url.trim() === '' || name.trim() === '' || paste.isPending}
          onClick={onPaste}
          type="button"
        >
          {t('Add the language')}
        </button>
      )}
    </div>
  );
}
