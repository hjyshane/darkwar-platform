import { useRef, useState } from 'react';
import { DiscordDirectoryNotice, DiscordRoleSelect } from '../../components/DiscordDirectory';
import { FreshnessBadge } from '../../components/FreshnessBadge';
import { Select } from '../../components/ui/Select';
import { useLanguageChannels } from '../../lib/channels';
import {
  type DiscordDirectory,
  channelName,
  pickableRoles,
  roleNames,
  useDirectoryAutoRefresh,
  useDiscordDirectory,
} from '../../lib/discordDirectory';
import { LANGUAGES, useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/core';
import { useTrackedServers } from '../../lib/trackedServers';
import { replaceHash } from '../../lib/useHash';
import { DiscordPreview } from './DiscordPreview';
import {
  type Channel,
  DELIVERY_EVENTS,
  FIXED_WORDING,
  LANGUAGE_EVENTS,
  type Route,
  type Routing,
  SERVER_PICK_EVENTS,
  WORDED_ON_BOARDS,
  discordHash,
  lastQueued,
  routeOf,
  routeProblem,
  toggleServer,
  useDiscordRouting,
  useNotificationChannels,
  useOutbox,
  useSaveRouting,
  withChannel,
  withEnabled,
  withServers,
} from './discordDelivery';
import {
  type CatalogEntry,
  type Draft,
  type MessageItem,
  type SavedSettings,
  type TestResult,
  draftFrom,
  isDefault,
  messageList,
  parseRoles,
  sameDraft,
  useAllianceKey,
  useDiscordCatalog,
  useDiscordMessageSettings,
  useDiscordPreview,
  useSaveDiscordMessage,
  useSendDiscordTest,
} from './discordMessages';
import { deliveryNote, eventLabel, groupLabel } from './discordText';

/** Settings › Operations › Discord, Messages tab: every message the alliance's
 *  Discord can be sent, each with where it goes and how it reads.
 *
 *  WHO CHANGES WHAT. Where a message goes is the routing setting, and
 *  `notification_channels` (whose names it picks from) is an admin's, so an
 *  admin changes delivery and an officer reads it. The wording is
 *  `discord.messages` (0410), officers and admins by default. A reader with
 *  only one of the two gets that half. */
export function DiscordMessagesTab({
  canWord,
  isAdmin,
  message,
}: {
  canWord: boolean;
  isAdmin: boolean;
  message: string | null;
}) {
  const t = useT();
  const catalog = useDiscordCatalog(canWord);
  const settings = useDiscordMessageSettings(canWord);
  const routing = useDiscordRouting();
  const channels = useNotificationChannels(isAdmin);
  const outbox = useOutbox(isAdmin);
  const alliance = useAllianceKey();
  const directory = useDiscordDirectory(canWord || isAdmin);
  useDirectoryAutoRefresh(directory.data);

  const loading = (canWord && (catalog.isPending || settings.isPending)) || routing.isPending;
  if (loading) {
    return <p className="empty loading">{t('Loading…')}</p>;
  }
  const failure = (canWord ? (catalog.error ?? settings.error) : null) ?? routing.error;
  if (failure) {
    return (
      <p className="error">
        {t('Could not load the Discord messages: {error}', { error: failure.message })}
      </p>
    );
  }

  const groups = messageList(canWord ? catalog.data : undefined, DELIVERY_EVENTS);
  const items = groups.flatMap((group) => group.items);
  const item = items.find((candidate) => candidate.event === message) ?? items[0];
  const saved = new Map((settings.data ?? []).map((row) => [row.event, row]));
  const queued = lastQueued(outbox.data ?? []);

  return (
    <div className="discord-messages">
      <nav aria-label={t('Discord messages')} className="discord-messages__list">
        {groups.map((group) => (
          <div key={group.id}>
            <h4>{groupLabel(t, group.id)}</h4>
            <ul>
              {group.items.map((each) => (
                <li key={each.event}>
                  <button
                    aria-current={each.event === item?.event ? 'true' : undefined}
                    className="discord-messages__pick"
                    onClick={() => replaceHash(discordHash('messages', each.event))}
                    type="button"
                  >
                    <span className="discord-messages__name">
                      {eventLabel(t, each.event)}
                      {saved.has(each.event) && (
                        <span className="discord-messages__tag">{t('Customised')}</span>
                      )}
                    </span>
                    {each.routable && (
                      <RouteBadge route={routeOf(routing.data, each.event)} t={t} />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      {item !== undefined && (
        <div className="discord-messages__detail">
          <h3>{eventLabel(t, item.event)}</h3>
          {item.routable && (
            <Delivery
              channels={channels.data ?? []}
              directory={directory.data}
              event={item.event}
              isAdmin={isAdmin}
              lastQueuedAt={queued.get(item.event) ?? null}
              routing={routing.data ?? {}}
            />
          )}
          <Wording
            alliance={alliance}
            canWord={canWord}
            directory={directory.data}
            item={item}
            saved={saved.get(item.event)}
          />
        </div>
      )}
    </div>
  );
}

/** Where a message goes, in a word beside its name: its channel, Off, or
 *  "no channel" when it is on and has none. */
function RouteBadge({ route, t }: { route: Route; t: Translate }) {
  const problem = routeProblem(route);
  if (problem === 'no-channel') {
    return <span className="discord-route discord-route--warn">{t('No channel')}</span>;
  }
  if (!route.enabled) {
    return <span className="discord-route discord-route--off">{t('Off')}</span>;
  }
  return <span className="discord-route discord-route--on">{route.channel}</span>;
}

/** Whether, where and (for treasure spots) about which servers a message is
 *  sent. An admin changes it; anyone else reads it. */
function Delivery({
  event,
  routing,
  channels,
  directory,
  isAdmin,
  lastQueuedAt,
}: {
  event: string;
  routing: Routing;
  channels: readonly Channel[];
  directory: DiscordDirectory | undefined;
  isAdmin: boolean;
  lastQueuedAt: string | null;
}) {
  const t = useT();
  const tracked = useTrackedServers();
  const save = useSaveRouting();
  const [status, setStatus] = useState<{ text: string; failed: boolean } | null>(null);
  const route = routeOf(routing, event);
  const problem = routeProblem(route);
  const label = eventLabel(t, event);
  const note = deliveryNote(t, event);
  const into =
    route.channel === '' ? null : channelName(directory, directory?.webhooks[route.channel]);

  const commit = (next: Routing) =>
    save.mutate(next, {
      onSuccess: () =>
        setStatus({ text: t('Saved. It applies from the next pass.'), failed: false }),
      onError: (error) => setStatus({ text: error.message, failed: true }),
    });

  // The channel list, plus the one saved if the webhook has since gone, so
  // the select can show it and be moved off it.
  // A language's channel gets every alert already (0468), so it is not a choice.
  const names = channels.filter((row) => row.language === null).map((row) => row.channel);
  if (route.channel !== '' && !names.includes(route.channel)) names.push(route.channel);

  return (
    <fieldset className="discord-delivery">
      <legend>{t('Delivery')}</legend>
      {isAdmin ? (
        <div className="discord-delivery__row">
          <label className="check">
            <input
              aria-label={t('Send {message}', { message: label })}
              checked={route.enabled}
              disabled={save.isPending}
              onChange={() => commit(withEnabled(routing, event, !route.enabled))}
              type="checkbox"
            />
            {t('Send it')}
          </label>
          <Select
            aria-label={t('Channel for {message}', { message: label })}
            disabled={save.isPending}
            onChange={(chosen) => commit(withChannel(routing, event, chosen))}
            value={route.channel}
          >
            <option value="">{t('— pick a channel —')}</option>
            {names.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
          {into !== null && <span className="subtle">#{into}</span>}
        </div>
      ) : (
        <p>
          {problem === 'no-channel'
            ? t('On, but no channel is picked, so nothing is sent.')
            : !route.enabled
              ? t('Off.')
              : into === null
                ? t('On, posting to {channel}.', { channel: route.channel })
                : t('On, posting to {channel} (#{discord}).', {
                    channel: route.channel,
                    discord: into,
                  })}{' '}
          <span className="subtle">{t('Only an admin changes where a message goes.')}</span>
        </p>
      )}
      {isAdmin && problem === 'no-channel' && (
        <p className="announce-list__state">
          {t('On, but no channel is picked, so nothing is sent.')}
        </p>
      )}
      {isAdmin && problem === 'off' && (
        <p className="announce-list__state">
          {t('Off: nothing is sent to {channel}.', { channel: route.channel })}
        </p>
      )}
      {SERVER_PICK_EVENTS.has(event) && (
        <fieldset className="announce-list__servers" disabled={!isAdmin || save.isPending}>
          <legend>
            {t('Servers')}{' '}
            <span className="subtle">
              {(route.servers ?? []).length === 0
                ? t('— none ticked: every server')
                : t('— only {servers}', {
                    servers: (route.servers ?? []).map((id) => `#${id}`).join(', '),
                  })}
            </span>
          </legend>
          {/* The tracked group, plus anything picked that has since left it,
              so a pick can always be unticked. */}
          {[...new Set([...tracked, ...(route.servers ?? [])])]
            .sort((a, b) => a - b)
            .map((id) => (
              <label className="check" key={id}>
                <input
                  aria-label={t('{message} on server {server}', { message: label, server: id })}
                  checked={(route.servers ?? []).includes(id)}
                  onChange={() =>
                    commit(withServers(routing, event, toggleServer(route.servers, id)))
                  }
                  type="checkbox"
                />
                #{id}
              </label>
            ))}
        </fieldset>
      )}
      {isAdmin && (
        <p className="subtle">
          {t('Last queued:')}{' '}
          {lastQueuedAt === null ? (
            t('not in the recent log')
          ) : (
            <FreshnessBadge capturedAt={lastQueuedAt} />
          )}
        </p>
      )}
      {note !== null && (
        <details className="discord-delivery__note">
          <summary>{t('When it is sent')}</summary>
          <p className="stat-note">{note}</p>
        </details>
      )}
      {status !== null && (
        <output className={status.failed ? 'error' : 'empty'}>{status.text}</output>
      )}
    </fieldset>
  );
}

/** How a message reads, for a reader who may word it; otherwise where it is
 *  worded, or that it needs the permission. */
function Wording({
  item,
  saved,
  directory,
  canWord,
  alliance,
}: {
  item: MessageItem;
  saved: SavedSettings | undefined;
  directory: DiscordDirectory | undefined;
  canWord: boolean;
  alliance: string | null;
}) {
  const t = useT();
  if (WORDED_ON_BOARDS.has(item.event)) {
    return (
      <p className="subtle">
        {t('Calendar reminders are worded, and mention roles, on each alarm board.')}{' '}
        <a href="#/alarms">{t('Open the alarm boards')}</a>
      </p>
    );
  }
  if (FIXED_WORDING.has(item.event)) {
    return <p className="subtle">{t('The wording of this message is fixed.')}</p>;
  }
  if (!canWord || item.entry === null) {
    return (
      <p className="subtle">
        {t('Changing how a message reads needs the “Word Discord messages” permission.')}
      </p>
    );
  }
  return (
    // Keyed by the alliance too: the draft is the editor's own state, so
    // switching to an alliance whose settings are cached would otherwise
    // keep showing — and save — the previous alliance's draft.
    <MessageEditor
      directory={directory}
      entry={item.entry}
      key={`${alliance ?? 'primary'}:${item.event}`}
      saved={saved}
    />
  );
}

function testMessage(t: Translate, result: TestResult): string {
  switch (result) {
    case 'sent':
      return t('Test sent. It shows up in Discord within a few seconds, marked as a test.');
    case 'wait':
      return t('A test of this message went out less than a minute ago.');
    case 'off':
      return t('This message is switched off or has no channel. Turn it on under Delivery first.');
    default:
      return t('Its channel has no working webhook. An admin can fix that on the Channels tab.');
  }
}

function MessageEditor({
  entry,
  saved,
  directory,
}: {
  entry: CatalogEntry;
  saved: SavedSettings | undefined;
  directory: DiscordDirectory | undefined;
}) {
  const t = useT();
  const roles = pickableRoles(directory);
  const names = roleNames(directory);
  const [pasting, setPasting] = useState(false);
  const initial = draftFrom(saved);
  const [draft, setDraft] = useState<Draft>(initial);
  const [roleText, setRoleText] = useState('');
  const [roleRejected, setRoleRejected] = useState<string[]>([]);
  const [status, setStatus] = useState<{ text: string; failed: boolean } | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const lastField = useRef<'title' | 'body'>('body');

  const save = useSaveDiscordMessage();
  const sendTest = useSendDiscordTest();
  const [language, setLanguage] = useState('en');
  const languages = useLanguageChannels().data ?? [];
  const preview = useDiscordPreview(entry.event, draft, language === 'en' ? null : language);
  const changed = !sameDraft(draft, initial);
  const label = eventLabel(t, entry.event);

  const update = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setStatus(null);
  };

  /** A placeholder at the cursor of the field last typed in. */
  const insert = (name: string) => {
    const token = `{${name}}`;
    const field = lastField.current === 'title' ? titleRef.current : bodyRef.current;
    const key = lastField.current;
    const value = draft[key];
    const start = field?.selectionStart ?? value.length;
    const end = field?.selectionEnd ?? value.length;
    update({ [key]: value.slice(0, start) + token + value.slice(end) });
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const addRoles = () => {
    const { roles, rejected } = parseRoles(roleText);
    update({ roles: [...draft.roles, ...roles.filter((role) => !draft.roles.includes(role))] });
    setRoleRejected(rejected);
    setRoleText(rejected.join(' '));
  };

  const onSave = (next: Draft) =>
    save.mutate(
      { event: entry.event, draft: next },
      {
        onSuccess: () => setStatus({ text: t('Saved.'), failed: false }),
        onError: (error) => setStatus({ text: error.message, failed: true }),
      },
    );

  const onReset = () => {
    if (
      saved !== undefined &&
      !window.confirm(
        t('Put “{message}” back to the wording it has always had, with no mentions or colour?', {
          message: label,
        }),
      )
    ) {
      return;
    }
    setDraft(draftFrom(undefined));
    if (saved !== undefined) onSave(draftFrom(undefined));
  };

  return (
    <div className="discord-messages__editor">
      <div className="discord-messages__columns">
        <div className="discord-messages__fields">
          <label>
            {t('Title')}
            <input
              maxLength={256}
              onChange={(event) => update({ title: event.target.value })}
              onFocus={() => {
                lastField.current = 'title';
              }}
              placeholder={entry.sample_title}
              ref={titleRef}
              value={draft.title}
            />
          </label>
          <label>
            {t('Message')}
            <textarea
              maxLength={4000}
              onChange={(event) => update({ body: event.target.value })}
              onFocus={() => {
                lastField.current = 'body';
              }}
              placeholder={t('Blank: the message as it has always read.')}
              ref={bodyRef}
              rows={7}
              value={draft.body}
            />
          </label>
          <div className="discord-messages__placeholders">
            <span className="subtle">{t('Insert:')}</span>
            {entry.placeholders.map((name) => (
              <button
                className="discord-messages__placeholder"
                key={name}
                onClick={() => insert(name)}
                type="button"
              >
                {`{${name}}`}
              </button>
            ))}
          </div>
          <p className="subtle">
            {t(
              '{title} and {body} are the title and message as the sender writes them, so “🛡 {title}” keeps the wording and adds a shield.',
              { title: '{title}', body: '{body}' },
            )}
          </p>

          <fieldset>
            <legend>{t('Mentions')}</legend>
            <label className="check">
              <input
                checked={draft.everyone}
                onChange={(event) => update({ everyone: event.target.checked })}
                type="checkbox"
              />
              @everyone
            </label>
            {draft.roles.length > 0 && (
              <ul className="discord-messages__roles">
                {draft.roles.map((role) => (
                  <li key={role} title={role}>
                    {names[role] === undefined ? <code>{role}</code> : `@${names[role]}`}
                    <button
                      aria-label={t('Stop mentioning role {role}', { role: names[role] ?? role })}
                      className="link-button"
                      onClick={() => update({ roles: draft.roles.filter((r) => r !== role) })}
                      type="button"
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {roles.length > 0 && (
              <DiscordRoleSelect
                exclude={draft.roles}
                label={t('Add a role')}
                onChange={(role) => {
                  if (role !== '' && !draft.roles.includes(role)) {
                    update({ roles: [...draft.roles, role] });
                  }
                }}
                placeholder={t('Pick a role…')}
                roles={roles}
                value=""
              />
            )}
            {roles.length > 0 && !pasting ? (
              <button
                className="link-button switch-link"
                onClick={() => setPasting(true)}
                type="button"
              >
                {t('Paste a role ID instead')}
              </button>
            ) : (
              <>
                <div className="row">
                  <label>
                    {roles.length > 0 ? t('Paste a role') : t('Add a role')}
                    <input
                      onChange={(event) => setRoleText(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          addRoles();
                        }
                      }}
                      placeholder="<@&123456789012345678>"
                      value={roleText}
                    />
                  </label>
                  <button disabled={roleText.trim() === ''} onClick={addRoles} type="button">
                    {t('Add')}
                  </button>
                </div>
                {roleRejected.length > 0 && (
                  <p className="error">
                    {t('Not a role: {pieces}', { pieces: roleRejected.join(', ') })}
                  </p>
                )}
                <p className="subtle">
                  {t(
                    'To get a role, send {code} in any Discord channel and paste what it posts, or copy the role’s ID with Developer Mode on.',
                    { code: '\\@RoleName' },
                  )}
                </p>
              </>
            )}
            {directory !== undefined && <DiscordDirectoryNotice directory={directory} />}
          </fieldset>

          <fieldset>
            <legend>{t('Look')}</legend>
            <div className="row">
              <label className="check">
                <input
                  checked={draft.color !== null}
                  onChange={(event) => update({ color: event.target.checked ? '#5865f2' : null })}
                  type="checkbox"
                />
                {t('Colour bar')}
              </label>
              {draft.color !== null && (
                <input
                  aria-label={t('Colour')}
                  onChange={(event) => update({ color: event.target.value })}
                  type="color"
                  value={draft.color}
                />
              )}
            </div>
            <label>
              {t('Post as')}
              <input
                maxLength={80}
                onChange={(event) => update({ username: event.target.value })}
                placeholder={t('The webhook’s own name')}
                value={draft.username}
              />
            </label>
            <label>
              {t('Picture (https link)')}
              <input
                onChange={(event) => update({ avatar: event.target.value })}
                placeholder="https://…"
                type="url"
                value={draft.avatar}
              />
            </label>
          </fieldset>

          <div className="row">
            <button
              className="primary"
              disabled={!changed || save.isPending}
              onClick={() => onSave(draft)}
              type="button"
            >
              {t('Save')}
            </button>
            {changed && (
              <button onClick={() => setDraft(initial)} type="button">
                {t('Undo changes')}
              </button>
            )}
            <button
              disabled={(saved === undefined && isDefault(draft)) || save.isPending}
              onClick={onReset}
              type="button"
            >
              {t('Back to the original wording')}
            </button>
            <button
              disabled={sendTest.isPending}
              onClick={() =>
                sendTest.mutate(entry.event, {
                  onSuccess: (result) =>
                    setStatus({ text: testMessage(t, result), failed: result !== 'sent' }),
                  onError: (error) => setStatus({ text: error.message, failed: true }),
                })
              }
              title={
                changed ? t('A test uses the saved settings. Save first to test these.') : undefined
              }
              type="button"
            >
              {t('Send a test')}
            </button>
          </div>
          {status !== null && (
            <output className={status.failed ? 'error' : 'empty'}>{status.text}</output>
          )}
        </div>

        <div className="discord-messages__preview">
          <h4>{t('Preview')}</h4>
          {LANGUAGE_EVENTS.has(entry.event) && languages.length > 0 && (
            <Select aria-label={t('Preview language')} onChange={setLanguage} value={language}>
              {LANGUAGES.filter((each) => each.code === 'en' || languages.includes(each.code)).map(
                (each) => (
                  <option key={each.code} value={each.code}>
                    {each.name}
                  </option>
                ),
              )}
            </Select>
          )}
          {preview.data !== undefined && (
            <DiscordPreview payload={preview.data} roleNames={names} />
          )}
          {preview.isPending && <p className="empty loading">{t('Loading…')}</p>}
          {preview.error && (
            <p className="error">
              {t('Not saved like this: {error}', { error: preview.error.message })}
            </p>
          )}
          <p className="subtle">
            {t('A made-up example, drawn by the same code that posts the real one.')}
            {language !== 'en' &&
              ` ${t('Wording you typed here is posted as written in every language.')}`}
          </p>
        </div>
      </div>
    </div>
  );
}
