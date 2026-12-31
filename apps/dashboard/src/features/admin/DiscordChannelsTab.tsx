import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { DiscordDirectoryNotice } from '../../components/DiscordDirectory';
import { FreshnessBadge } from '../../components/FreshnessBadge';
import { SortableTh } from '../../components/SortableTh';
import { TableSearch } from '../../components/TableSearch';
import { Select } from '../../components/ui/Select';
import {
  channelGroups,
  channelName,
  newestCreate,
  suggestedName,
  useCreateDiscordWebhook,
  useDirectoryAutoRefresh,
  useDiscordDirectory,
  useRefreshDiscordDirectory,
} from '../../lib/discordDirectory';
import { useT } from '../../lib/i18n';
import { type SortState, nextSortKeys, searchRows, sortRows } from '../../lib/tableControls';
import { DiscordLanguageChannels } from './DiscordLanguageChannels';
import {
  type Channel,
  useDiscordRouting,
  useNotificationChannels,
  useRemoveChannel,
  useSaveWebhook,
  useSendChannelTest,
  useToggleChannel,
  usedBy,
} from './discordDelivery';
import { eventLabel } from './discordText';

/** Settings › Operations › Discord, Channels tab: the alliance's webhooks, an
 *  admin's (a webhook URL is a credential: whoever holds it posts as anyone).
 *  Each says which Discord channel it posts into (0411) and which messages
 *  use it; a new one is picked from the server's channels and made by the
 *  bot, or pasted. */

interface ChannelRow {
  channel: string;
  posts_into: string | null;
  used_by: string;
  used_count: number;
  enabled: boolean;
  last_delivered_at: string | null;
  last_error: string | null;
  source: Channel;
}

export function DiscordChannelsTab() {
  const t = useT();
  const queryClient = useQueryClient();
  const channels = useNotificationChannels(true);
  const routing = useDiscordRouting();
  // The alliance's Discord server as the bot read it (0411): channels to pick
  // by name, and which one each webhook posts into.
  const directory = useDiscordDirectory();
  useDirectoryAutoRefresh(directory.data);
  const refreshDirectory = useRefreshDiscordDirectory();
  const createWebhook = useCreateDiscordWebhook();
  const saveWebhook = useSaveWebhook();
  const toggle = useToggleChannel();
  const remove = useRemoveChannel();
  const sendTest = useSendChannelTest();

  const [status, setStatus] = useState<{ text: string; failed: boolean } | null>(null);
  const [name, setName] = useState('reports');
  const [url, setUrl] = useState('');
  const [pick, setPick] = useState('');
  const [pasting, setPasting] = useState(false);
  const [createFailed, setCreateFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortState[]>([]);

  const say = (text: string, failed = false) => setStatus({ text, failed });

  // A webhook the bot was asked for lands a moment later: say so once, and
  // read the channel list again, which is where it was saved (the directory's
  // own refresh does not reach it). Several finished at once (a reopened screen sees the last ten minutes'):
  // the newest one speaks, so a retry that worked is not reported as the
  // failure before it.
  const reported = useRef(new Set<string>());
  const creates = directory.data?.creates;
  useEffect(() => {
    const finished = (creates ?? []).filter(
      (made) => made.done && !reported.current.has(`${made.channel}@${made.sent_at}`),
    );
    const made = newestCreate(finished);
    if (made === null) return;
    for (const each of finished) reported.current.add(`${each.channel}@${each.sent_at}`);
    const where = channelName(directory.data, made.discord_channel) ?? '?';
    setCreateFailed(made.error !== null);
    setStatus(
      made.error === null
        ? {
            text: t(
              'Saved {name}: the bot made its webhook in #{discord}. Use Send test to see it post.',
              {
                name: made.channel,
                discord: where,
              },
            ),
            failed: false,
          }
        : {
            text: t('No webhook for {name}: {error}', { name: made.channel, error: made.error }),
            failed: true,
          },
    );
    void queryClient.invalidateQueries({ queryKey: ['discord-channels'] });
  }, [creates, directory.data, queryClient, t]);

  if (channels.isPending || routing.isPending) {
    return <p className="empty loading">{t('Loading…')}</p>;
  }
  const failure = channels.error ?? routing.error;
  if (failure) {
    return (
      <p className="error">
        {t('Could not load the Discord channels: {error}', { error: failure.message })}
      </p>
    );
  }

  const all = channels.data ?? [];
  const ordinary = all.filter((row) => row.language === null);
  const rows: ChannelRow[] = ordinary.map((row) => {
    const events = usedBy(routing.data, row.channel);
    return {
      channel: row.channel,
      posts_into: channelName(directory.data, directory.data?.webhooks[row.channel]),
      used_by: events.map((event) => eventLabel(t, event)).join(', '),
      used_count: events.length,
      enabled: row.enabled,
      last_delivered_at: row.last_delivered_at,
      last_error: row.last_error,
      source: row,
    };
  });
  const shown = sortRows(
    searchRows(rows, query, ['channel', 'posts_into', 'used_by', 'last_error']),
    sort.length === 0 ? [{ key: 'channel', direction: 'asc' }] : sort,
  );
  const onSort = (key: string, additive: boolean) => setSort(nextSortKeys(sort, key, additive));

  const groups = channelGroups(directory.data);
  const creating = (directory.data?.creates ?? []).some((made) => !made.done);
  const byName = groups.length > 0 && !pasting;

  const onRemove = (row: ChannelRow) => {
    const events = usedBy(routing.data, row.channel);
    const question = [
      t(
        'Remove {channel}? Its webhook URL is deleted here and cannot be read back: using that Discord channel again needs a new webhook.',
        {
          channel: row.channel,
        },
      ),
      events.length === 0
        ? null
        : t(
            'These messages post into it and send nothing until they get another channel: {messages}.',
            {
              messages: row.used_by,
            },
          ),
    ]
      .filter(Boolean)
      .join('\n\n');
    if (!window.confirm(question)) return;
    remove.mutate(row.channel, {
      onSuccess: () => say(t('Removed {channel}.', { channel: row.channel })),
      onError: (error) => say(error.message, true),
    });
  };

  return (
    <>
      <p className="subtle">
        {t(
          'Each channel is a webhook: anybody holding its URL can post there, so it is stored where only an admin can read it. Channel names are unique across alliances, so name them apart (for example ace-reports). A newly added alliance starts with everything off. Collector alerts follow the primary alliance’s routing.',
        )}
      </p>

      {status !== null && <p className={status.failed ? 'error' : 'empty'}>{status.text}</p>}

      {rows.length === 0 ? (
        <p className="empty">{t('No channel yet. Add one below.')}</p>
      ) : (
        <>
          <TableSearch
            label={t('Search channels')}
            onChange={setQuery}
            shown={shown.length}
            total={rows.length}
            unit={t('channels')}
            value={query}
          />
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <SortableTh className="label" onSort={onSort} sort={sort} sortKey="channel">
                    {t('Channel')}
                  </SortableTh>
                  <SortableTh className="label" onSort={onSort} sort={sort} sortKey="posts_into">
                    {t('Posts into')}
                  </SortableTh>
                  <SortableTh className="label" onSort={onSort} sort={sort} sortKey="used_count">
                    {t('Used by')}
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
                    <td className="label">{row.channel}</td>
                    <td className="label">
                      {row.posts_into === null ? (
                        <span className="subtle">—</span>
                      ) : (
                        `#${row.posts_into}`
                      )}
                    </td>
                    <td className="label">
                      {row.used_count === 0 ? (
                        <span className="subtle">{t('nothing')}</span>
                      ) : (
                        row.used_by
                      )}
                    </td>
                    <td>
                      <input
                        aria-label={t('Enable {channel}', { channel: row.channel })}
                        checked={row.enabled}
                        onChange={() =>
                          toggle.mutate(row.source, {
                            onSuccess: () => say(t('Channel updated.')),
                            onError: (error) => say(error.message, true),
                          })
                        }
                        type="checkbox"
                      />
                    </td>
                    <td>
                      {/* "never" rather than a dash: never is the state right
                          after adding a channel, the moment an admin most
                          needs telling. */}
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
                          onClick={() =>
                            sendTest.mutate(row.channel, {
                              onSuccess: () => say(t('Queued. It is posted within five minutes.')),
                              onError: (error) =>
                                say(
                                  error.message === 'test-queued'
                                    ? t(
                                        'A test for this channel was queued in the last ten minutes. It is posted within five minutes; press again after that to send another.',
                                      )
                                    : error.message,
                                  true,
                                ),
                            })
                          }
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

      <h4>{t('Add or replace a channel')}</h4>
      {byName ? (
        <>
          <div className="row">
            <div className="field">
              <label htmlFor="discord-channel-pick">{t('Discord channel')}</label>
              <Select
                id="discord-channel-pick"
                onChange={(id) => {
                  setPick(id);
                  const picked = channelName(directory.data, id);
                  if (picked !== null) setName(suggestedName(picked));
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
            <div className="field">
              <label htmlFor="discord-channel-name">{t('Name')}</label>
              <input
                id="discord-channel-name"
                onChange={(event) => setName(event.target.value)}
                value={name}
              />
            </div>
            <button
              disabled={pick === '' || name.trim() === '' || createWebhook.isPending || creating}
              onClick={() =>
                createWebhook.mutate(
                  { name: name.trim(), discordChannel: pick },
                  {
                    onSuccess: (result) => {
                      setCreateFailed(false);
                      if (result === 'sent') {
                        say(
                          t('Asking Discord for a webhook in #{discord}…', {
                            discord: channelName(directory.data, pick) ?? '?',
                          }),
                        );
                      } else if (result === 'wait') {
                        say(t('A webhook for this name is already on its way.'));
                      } else {
                        say(t('No Discord bot is set up (runbook: gift-codes).'), true);
                      }
                    },
                    onError: (error) => say(error.message, true),
                  },
                )
              }
              type="button"
            >
              {creating ? t('Making…') : t('Make the webhook')}
            </button>
          </div>
          <p className="subtle">
            {t(
              'The bot makes a webhook in that channel and saves it under the name. A name already in the list gets the new webhook in place of its old one.',
            )}
          </p>
          {createFailed && directory.data?.invite_url && (
            <p>
              <a href={directory.data.invite_url} rel="noreferrer" target="_blank">
                {t('Give the bot Manage Webhooks')}
              </a>{' '}
              <span className="subtle">
                {t('— opens Discord to update the bot’s permissions on this server.')}
              </span>
            </p>
          )}
          <button
            className="link-button switch-link"
            onClick={() => setPasting(true)}
            type="button"
          >
            {t('Paste a webhook URL instead')}
          </button>
        </>
      ) : (
        <>
          <p className="subtle">
            {t(
              'In Discord: channel settings → Integrations → Webhooks → New Webhook → Copy Webhook URL.',
            )}
          </p>
          <div className="row">
            <label>
              {t('Name')}
              <input onChange={(event) => setName(event.target.value)} value={name} />
            </label>
            <label>
              {t('Webhook URL')}
              {/* type=password: this is a credential and the screen may be shared. */}
              <input
                autoComplete="off"
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://discord.com/api/webhooks/…"
                type="password"
                value={url}
              />
            </label>
            <button
              disabled={saveWebhook.isPending || url.trim() === '' || name.trim() === ''}
              onClick={() => {
                // Saving replaces the webhook under a name in use, and a
                // language's channel is not in this list to be replaced (0468).
                if (all.some((row) => row.language !== null && row.channel === name.trim())) {
                  say(t('That name or language already has a channel.'), true);
                  return;
                }
                saveWebhook.mutate(
                  { name, url },
                  {
                    onSuccess: () => {
                      setUrl('');
                      say(
                        t('Saved {name}. Nothing has been posted yet — use Send test.', {
                          name: name.trim(),
                        }),
                      );
                      // Which server and channel the new webhook posts into:
                      // the first one is what lets the bot list roles and
                      // channels at all.
                      refreshDirectory.mutate();
                    },
                    onError: (error) =>
                      say(
                        error.message === 'not-a-webhook'
                          ? t(
                              'That does not look like a Discord webhook URL. In Discord: channel settings → Integrations → Webhooks → Copy Webhook URL.',
                            )
                          : error.message,
                        true,
                      ),
                  },
                );
              }}
              type="button"
            >
              {t('Save')}
            </button>
          </div>
        </>
      )}
      <DiscordLanguageChannels channels={all} directory={directory.data} say={say} />
      {directory.data !== undefined && <DiscordDirectoryNotice directory={directory.data} />}
    </>
  );
}
