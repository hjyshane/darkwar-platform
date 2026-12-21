import type { ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import type { DiscordPayload } from './discordMessages';

/** A webhook payload drawn the way a Discord channel draws it: the poster's
 *  name, the content line with its mentions, the embed with its colour bar.
 *  Enough of Discord's markdown for what the senders write (bold, italic,
 *  code, links, `<t:…>` times); built as React nodes, never as HTML. */

// One token at a time, earliest match first.
const TOKEN =
  /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))|(<t:(\d+)(?::([tTdDfFR]))?>)|(<@&\d+>)|(<@!?\d+>)|(@everyone|@here)|(_[^_\n]+_|\*[^*\n]+\*)/;

function time(epoch: number, style: string | undefined): string {
  const at = new Date(epoch * 1000);
  if (style === 'R') {
    const minutes = Math.round((at.getTime() - Date.now()) / 60_000);
    const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
    return Math.abs(minutes) < 60
      ? relative.format(minutes, 'minute')
      : relative.format(Math.round(minutes / 60), 'hour');
  }
  return at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** A role mention as Discord shows it: its name when the bot has read the
 *  server (0411), else the last digits of its ID. */
function roleLabel(id: string, roles: Readonly<Record<string, string>>): string {
  const name = roles[id];
  return name === undefined ? `@…${id.slice(-4)}` : `@${name}`;
}

export function renderDiscordText(
  text: string,
  keyPrefix = 'm',
  roles: Readonly<Record<string, string>> = {},
): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  let index = 0;
  while (rest.length > 0) {
    const match = TOKEN.exec(rest);
    if (match === null) {
      out.push(rest);
      break;
    }
    if (match.index > 0) out.push(rest.slice(0, match.index));
    const whole = match[0];
    const key = `${keyPrefix}-${index++}`;
    if (match[1] !== undefined) {
      out.push(<code key={key}>{whole.slice(1, -1)}</code>);
    } else if (match[2] !== undefined) {
      out.push(<strong key={key}>{renderDiscordText(whole.slice(2, -2), key, roles)}</strong>);
    } else if (match[3] !== undefined) {
      const split = whole.indexOf('](');
      out.push(
        <a href={whole.slice(split + 2, -1)} key={key} rel="noreferrer" target="_blank">
          {renderDiscordText(whole.slice(1, split), key, roles)}
        </a>,
      );
    } else if (match[4] !== undefined) {
      out.push(
        <span className="discord-preview__time" key={key}>
          {time(Number(match[5]), match[6])}
        </span>,
      );
    } else if (match[7] !== undefined) {
      out.push(
        <span className="discord-preview__mention" key={key}>
          {roleLabel(whole.slice(3, -1), roles)}
        </span>,
      );
    } else if (match[8] !== undefined) {
      out.push(
        <span className="discord-preview__mention" key={key}>
          @…{whole.replace(/\D/g, '').slice(-4)}
        </span>,
      );
    } else if (match[9] !== undefined) {
      out.push(
        <span className="discord-preview__mention" key={key}>
          {whole}
        </span>,
      );
    } else {
      out.push(<em key={key}>{renderDiscordText(whole.slice(1, -1), key, roles)}</em>);
    }
    rest = rest.slice(match.index + whole.length);
  }
  return out;
}

function lines(
  text: string,
  keyPrefix: string,
  roles: Readonly<Record<string, string>>,
): ReactNode[] {
  return text.split('\n').map((line, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: lines have no identity of their own.
    <span className="discord-preview__line" key={`${keyPrefix}-${index}`}>
      {line === '' ? '\u00a0' : renderDiscordText(line, `${keyPrefix}-${index}`, roles)}
    </span>
  ));
}

export function DiscordPreview({
  payload,
  roleNames = {},
}: {
  payload: DiscordPayload;
  /** Role id → name from the bot's read of the server (0411), when there is one. */
  roleNames?: Readonly<Record<string, string>>;
}) {
  const t = useT();
  const embed = payload.embeds?.[0];
  const allowed = payload.allowed_mentions ?? {};
  const notifies = [
    ...(allowed.parse?.includes('everyone') ? ['@everyone'] : []),
    ...(allowed.roles ?? []).map((role) => roleLabel(role, roleNames)),
    ...(allowed.users?.length ? [t('{count} members', { count: allowed.users.length })] : []),
  ];
  const name = payload.username ?? t('The webhook’s own name');
  return (
    <figure className="discord-preview" aria-label={t('How it will look in Discord')}>
      <div className="discord-preview__head">
        {payload.avatar_url ? (
          <img alt="" className="discord-preview__avatar" src={payload.avatar_url} />
        ) : (
          <span aria-hidden="true" className="discord-preview__avatar">
            {name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span
          className={payload.username ? 'discord-preview__name' : 'discord-preview__name subtle'}
        >
          {name}
        </span>
        <span className="discord-preview__badge">APP</span>
      </div>
      {payload.content !== undefined && (
        <p className="discord-preview__content">{lines(payload.content, 'c', roleNames)}</p>
      )}
      {embed !== undefined && (
        <div
          className="discord-preview__embed"
          style={
            embed.color === undefined
              ? undefined
              : { borderLeftColor: `#${embed.color.toString(16).padStart(6, '0')}` }
          }
        >
          {embed.title !== undefined && (
            <p className="discord-preview__title">
              {renderDiscordText(embed.title, 't', roleNames)}
            </p>
          )}
          {embed.description !== undefined && (
            <p className="discord-preview__body">{lines(embed.description, 'd', roleNames)}</p>
          )}
        </div>
      )}
      <figcaption className="subtle">
        {notifies.length === 0
          ? t('Notifies nobody.')
          : t('Notifies: {who}.', { who: notifies.join(', ') })}
      </figcaption>
    </figure>
  );
}
