import { Tabs } from '../../components/ui/Tabs';
import { useT } from '../../lib/i18n';
import { isAllowed, usePermissions } from '../../lib/permissions';
import { replaceHash, useHash } from '../../lib/useHash';
import { useSession } from '../../lib/useSession';
import { DiscordChannelsTab } from './DiscordChannelsTab';
import { DiscordLogTab } from './DiscordLogTab';
import { DiscordMessagesTab } from './DiscordMessagesTab';
import { type DiscordTab, discordHash, discordStateFromHash } from './discordDelivery';

/** Settings › Operations › Discord: everything the alliance's Discord is told,
 *  in one place (2026-12-21). It was two screens — the webhooks, routing and
 *  log under "Discord notifications", the wording under "Discord messages" —
 *  so changing one message meant visiting both, and an officer who could word
 *  a message could not see whether it was even switched on.
 *
 *  Messages   every message: where it goes (an admin changes it, an officer
 *             sees it) and how it reads (`discord.messages`).
 *  Channels   the webhooks. An admin's: a webhook URL is a credential.
 *  Log        what was queued and whether it went. An admin's, as the
 *             outbox's policy is.
 */
export function DiscordSettings() {
  const t = useT();
  const hash = useHash();
  const { data: session } = useSession();
  const { data: permissions } = usePermissions();
  const role = session?.role;
  const isAdmin = role === 'admin';
  const canWord = isAllowed(permissions?.grants, role, 'discord.messages');
  const state = discordStateFromHash(hash);

  const tabs: { id: DiscordTab; label: string }[] = [
    { id: 'messages', label: t('Messages') },
    ...(isAdmin
      ? [
          { id: 'channels' as const, label: t('Channels') },
          { id: 'log' as const, label: t('Log') },
        ]
      : []),
  ];
  const tab = tabs.some((entry) => entry.id === state.tab) ? state.tab : 'messages';

  return (
    <>
      <p className="subtle">
        {t(
          'What the alliance you are viewing tells its Discord: which messages go to which channel, how each one reads and whom it mentions. A blank wording field keeps the message as it has always read. Switch alliance at the top to set up another.',
        )}
      </p>
      {tabs.length > 1 && (
        <Tabs
          className="discord-tabs"
          items={tabs}
          label={t('Discord settings')}
          onChange={(id) => replaceHash(discordHash(id))}
          value={tab}
        />
      )}
      {tab === 'messages' && (
        <DiscordMessagesTab canWord={canWord} isAdmin={isAdmin} message={state.message} />
      )}
      {tab === 'channels' && <DiscordChannelsTab />}
      {tab === 'log' && <DiscordLogTab />}
    </>
  );
}
