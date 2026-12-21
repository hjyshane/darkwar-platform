import { useRef, useState } from 'react';
import { DiscordDirectoryNotice, DiscordRoleSelect } from '../../components/DiscordDirectory';
import {
  type DiscordDirectory,
  pickableRoles,
  roleNames,
  useDirectoryAutoRefresh,
  useDiscordDirectory,
} from '../../lib/discordDirectory';
import { useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/core';
import { DiscordPreview } from './DiscordPreview';
import {
  type CatalogEntry,
  type Draft,
  type SavedSettings,
  type TestResult,
  draftFrom,
  groupCatalog,
  isDefault,
  parseRoles,
  sameDraft,
  useAllianceKey,
  useDiscordCatalog,
  useDiscordMessageSettings,
  useDiscordPreview,
  useSaveDiscordMessage,
  useSendDiscordTest,
} from './discordMessages';

/** Settings › Operations › Discord messages (0410). Officers and admins, by
 *  `discord.messages`. Which channel a message goes to, and the webhooks,
 *  stay under Discord notifications, an admin's. */

function eventLabel(t: Translate, event: string): string {
  const labels: Record<string, string> = {
    notices: t('Notices'),
    guides: t('Guides'),
    rank_period: t('Rank period'),
    departures: t('Departures'),
    treasure_spots: t('Treasure spots'),
    member_attacked: t('Under attack'),
    shield_alert: t('Shield alerts'),
    gift_key_expired: t('Gift key expired'),
    gift_key_expired_officers: t('Gift keys expired (officers)'),
    player_claim: t('Character claims'),
    new_signup: t('New sign-ups'),
    data_stalled: t('Collection stopped'),
    sync_stalled: t('Collector offline'),
    disk_high: t('Database disk'),
  };
  return labels[event] ?? event;
}

function groupLabel(t: Translate, id: string): string {
  const labels: Record<string, string> = {
    posts: t('Posts'),
    reports: t('Reports'),
    members: t('Member alerts'),
    officers: t('Officer alerts'),
    system: t('Collector and database'),
  };
  return labels[id] ?? t('Other');
}

export function DiscordMessagesSetting() {
  const t = useT();
  const catalog = useDiscordCatalog();
  const settings = useDiscordMessageSettings();
  const alliance = useAllianceKey();
  const directory = useDiscordDirectory();
  useDirectoryAutoRefresh(directory.data);
  const [chosen, setChosen] = useState<string | null>(null);

  if (catalog.isPending || settings.isPending) {
    return <p className="empty loading">{t('Loading…')}</p>;
  }
  if (catalog.error || settings.error) {
    return (
      <p className="error">
        {t('Could not load the Discord messages: {error}', {
          error: (catalog.error ?? settings.error)?.message ?? '',
        })}
      </p>
    );
  }

  const groups = groupCatalog(catalog.data);
  const event = chosen ?? groups[0]?.entries[0]?.event ?? null;
  const entry = catalog.data.find((candidate) => candidate.event === event);
  const saved = new Map(settings.data.map((row) => [row.event, row]));

  return (
    <>
      <p className="subtle">
        {t(
          'How each message reads in Discord, whom it mentions, its colour and the name it posts under, for the alliance you are viewing. A blank field keeps the wording the message has always had. Which channel a message goes to is set under Discord notifications. Alarms are worded on their boards.',
        )}
      </p>
      <div className="discord-messages">
        <nav aria-label={t('Discord messages')} className="discord-messages__list">
          {groups.map((group) => (
            <div key={group.id}>
              <h4>{groupLabel(t, group.id)}</h4>
              <ul>
                {group.entries.map((item) => {
                  const custom = saved.get(item.event);
                  return (
                    <li key={item.event}>
                      <button
                        aria-current={item.event === event ? 'true' : undefined}
                        className="discord-messages__pick"
                        onClick={() => setChosen(item.event)}
                        type="button"
                      >
                        <span>{eventLabel(t, item.event)}</span>
                        {custom !== undefined && (
                          <span className="discord-messages__tag">{t('Customised')}</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        {entry !== undefined && (
          // Keyed by the alliance too: the draft is the editor's own state, so
          // switching to an alliance whose settings are cached would otherwise
          // keep showing — and save — the previous alliance's draft.
          <MessageEditor
            directory={directory.data}
            entry={entry}
            key={`${alliance ?? 'primary'}:${entry.event}`}
            saved={saved.get(entry.event)}
          />
        )}
      </div>
    </>
  );
}

function testMessage(t: Translate, result: TestResult): string {
  switch (result) {
    case 'sent':
      return t('Test sent. It shows up in Discord within a few seconds, marked as a test.');
    case 'wait':
      return t('A test of this message went out less than a minute ago.');
    case 'off':
      return t(
        'This message is switched off or has no channel. Turn it on under Discord notifications first.',
      );
    default:
      return t(
        'Its channel has no working webhook. An admin can fix that under Discord notifications.',
      );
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
  const preview = useDiscordPreview(entry.event, draft);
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
      <h3>{label}</h3>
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
            {entry.sender === 'database' && ` ${t('This message offers only those two for now.')}`}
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
          </p>
        </div>
      </div>
    </div>
  );
}
