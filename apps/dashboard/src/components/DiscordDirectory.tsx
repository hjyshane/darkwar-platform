import { useId } from 'react';
import {
  type DiscordDirectory,
  type DiscordRole,
  useRefreshDiscordDirectory,
} from '../lib/discordDirectory';
import { useT } from '../lib/i18n';
import type { Translate } from '../lib/i18n/core';
import { FreshnessBadge } from './FreshnessBadge';
import { Select } from './ui/Select';

/** The pieces every screen that picks from the alliance's Discord server
 *  (0411) shares: one line saying what the bot could read, and a role list. */

function problemText(t: Translate, directory: DiscordDirectory): string | null {
  switch (directory.problem) {
    case 'no-bot':
      return t('No Discord bot is set up, so roles and channels cannot be listed.');
    case 'no-webhook':
      return t(
        'Add one Discord channel by pasting its webhook URL. After that the bot lists the server’s roles and channels.',
      );
    case 'not-in-server':
      return t('The bot is not in this alliance’s Discord server, or cannot see it.');
    case 'several-servers':
      return t(
        'This alliance’s webhooks post into more than one Discord server. Keep the channels of one.',
      );
    case 'error':
      return t('Discord could not be read: {error}', { error: directory.error ?? '' });
    default:
      return null;
  }
}

/** "Roles and channels of X, read 5m ago · Refresh", or what is in the way. */
export function DiscordDirectoryNotice({ directory }: { directory: DiscordDirectory }) {
  const t = useT();
  const refresh = useRefreshDiscordDirectory();
  const problem = problemText(t, directory);
  const reading = directory.pending || refresh.isPending;
  return (
    <p className="discord-directory subtle">
      {reading ? (
        t('Reading the Discord server…')
      ) : problem !== null ? (
        <span className={directory.problem === 'error' ? 'error' : undefined}>{problem}</span>
      ) : directory.guild !== null && directory.read_at !== null ? (
        <>
          {t('Roles and channels of {server}, read', {
            server: directory.guild.name ?? t('the Discord server'),
          })}{' '}
          <FreshnessBadge capturedAt={directory.read_at} />
        </>
      ) : null}
      {directory.problem === 'not-in-server' && directory.invite_url !== null && (
        <>
          {' '}
          <a href={directory.invite_url} rel="noreferrer" target="_blank">
            {t('Invite the bot')}
          </a>
        </>
      )}
      {directory.bot && directory.problem !== 'no-webhook' && (
        <>
          {' '}
          <button
            className="link-button switch-link"
            disabled={reading}
            onClick={() => refresh.mutate()}
            type="button"
          >
            {t('Read again')}
          </button>
        </>
      )}
    </p>
  );
}

/** A role from the server, by name. `value` is a role ID or ''. */
export function DiscordRoleSelect({
  roles,
  value,
  onChange,
  placeholder,
  exclude = [],
  id,
  label,
}: {
  roles: readonly DiscordRole[];
  value: string;
  onChange: (roleId: string) => void;
  placeholder: string;
  exclude?: readonly string[];
  id?: string;
  label: string;
}) {
  const ownId = useId();
  const fieldId = id ?? ownId;
  const offered = roles.filter((role) => role.id === value || !exclude.includes(role.id));
  // A role saved before the bot read the server, or since deleted in Discord,
  // stays visible by its ID rather than silently reading as "none".
  const unknown = value !== '' && !roles.some((role) => role.id === value);
  return (
    <div className="field">
      <label htmlFor={fieldId}>{label}</label>
      <Select id={fieldId} onChange={onChange} value={value}>
        <option value="">{placeholder}</option>
        {unknown && <option value={value}>{value}</option>}
        {offered.map((role) => (
          <option key={role.id} value={role.id}>
            @{role.name}
          </option>
        ))}
      </Select>
    </div>
  );
}
