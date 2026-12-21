import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { DiscordDirectoryNotice } from '../../components/DiscordDirectory';
import { FreshnessBadge } from '../../components/FreshnessBadge';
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
import { supabase } from '../../lib/supabase';
import { useTrackedServers } from '../../lib/trackedServers';

/** Discord webhooks, and which events go down them.
 *
 * TWO STORES, and the split is the point. A webhook URL is a credential —
 * anybody holding it can post to that channel, as anyone — and `app_settings` is
 * readable by every member (0032 grants it, on purpose, because the dashboard
 * renders from it). So:
 *
 *   notification_channels   the URL. Admin-only, select included.
 *   app_settings            which event goes to which channel NAME. No secret.
 *
 * A member can therefore see that departures are announced without being able to
 * announce one. 44_discord_notifications_test proves both halves.
 *
 * NOTHING HERE POSTS ANYTHING. The collector's `dw-notify` does the sending; this
 * screen writes rows. "Send test" enqueues one message and the worker picks it up
 * on its next pass — up to five minutes. That is deliberate: a button that posted
 * directly from the browser would need the URL in the browser.
 */
interface Channel {
  channel: string;
  webhook_url: string;
  enabled: boolean;
  last_delivered_at: string | null;
  last_error: string | null;
}

interface Route {
  channel: string;
  enabled: boolean;
  /** Only on an event that takes a server pick. Absent or empty: every server. */
  servers?: number[];
}

interface Routing {
  [event: string]: Route | undefined;
}

/** `servers` with one server ticked or unticked, ascending. */
function toggleServer(servers: readonly number[] | undefined, id: number): number[] {
  const current = servers ?? [];
  return current.includes(id)
    ? current.filter((s) => s !== id)
    : [...current, id].sort((a, b) => a - b);
}

/** The events the worker knows how to send. Listed here rather than derived from
 * whatever happens to be in the settings row, so an event the collector does not
 * implement cannot be switched on.
 *
 * ADDING ONE IS THREE LINES, in three files, and they are the three you would
 * expect:
 *
 *   1. an entry here, so an admin can switch it on and pick a channel;
 *   2. a `*_message` in `notify/compose.py`, which decides the words and the
 *      idempotency key that stops it being said twice;
 *   3. a `*_candidates` method in `notify/worker.py` plus its line in the `sources`
 *      tuple in `run_once`.
 *
 * Nothing else changes. The outbox, the retry budget, the delivery and the
 * per-channel error reporting are all event-agnostic, and the switch below is
 * generated from this array rather than written per event.
 *
 * No migration either: the routing lives in one `app_settings` jsonb blob and an
 * absent key reads as off.
 */
const EVENTS: {
  event: string;
  label: string;
  note: string;
  /** Takes a pick of servers, saved as the route's `servers` (2026-12-12). */
  servers?: true;
}[] = [
  {
    event: 'rank_period',
    label: 'Rank period built',
    note: 'Tier counts, why anybody is ungraded, and who changed rank. Once per period per scoring version.',
  },
  {
    event: 'departures',
    label: 'Member left',
    note: 'One message per departure. Only when a complete roster capture confirms it, and only after six hours — a capture still in progress looks exactly like half the alliance leaving.',
  },
  {
    event: 'guides',
    label: 'Guide published',
    note: 'The title, kind and body of a guide, when somebody publishes it. Editing a published guide does not post again; unpublishing and publishing does.',
  },
  {
    event: 'notices',
    label: 'Notice posted',
    note: 'A notice, once it is live — one with a start date next Saturday waits until then. Fixing a typo does not post again; moving the start date does. Switching this on reaches back one week only, so it cannot empty months of standing notices into the channel.',
  },
  {
    event: 'player_claim',
    label: 'Player link requested',
    note: 'One message per member waiting to be linked to a player. No time window, unlike the two above: an old claim is the most overdue one, not the least. Deciding it is what stops it being pending.',
  },
  {
    event: 'schedule_reminder',
    label: 'Calendar reminder',
    note: 'Reminders on schedule entries, at the times each entry asks for. The channel picked here is only the fallback — an entry follows its category’s channel, so one board can announce in its own place. A reminder missed while the collector was off is discarded, not sent late: it would announce something that already happened.',
  },
  {
    event: 'shield_alert',
    label: 'Shield ending',
    note: 'A member who turned it on for their own character, on their account page, is mentioned here an hour and ten minutes before that base’s shield ends (their choice of times). Only while a roster of this alliance holds the character, and only for an account with Discord linked. The shield is as the map last saw it, so a base shielded again since gets an alert it no longer needs; the message says how old the reading is. On the kill day it also mentions them when their base, seen with a shield, is seen twice without it — once per shield, at most every ten minutes. Sent by the database, like calendar reminders.',
  },
  {
    event: 'member_attacked',
    label: 'Member under attack (kill day)',
    note: 'On the kill day only (Saturday 02:00 to Sunday 02:00 UTC): when enemies hit a member’s base, the member is named here and mentioned if their account has Discord linked. A rally on them is told at once, with when it sets off; attacks at most every ten minutes per member, with a count and who hit them. Attacks land seconds after they show on the map, so this says “being hit”, not “coming”. Only what the collector’s map view sees: keep the hive on its screen. Sent by the database, like calendar reminders.',
  },
  {
    event: 'gift_key_expired',
    label: 'Gift Center key expired',
    note: 'When the Gift Center refuses a member’s key, that member is mentioned here with a link to scan the QR again — their codes wait until they do. Only a character linked to an account with Discord linked, only while this alliance still sends it codes (not Left out), and once per expiry. Keys are found expired only when a code is sent with them, so these come in a burst as a new code goes out. Sent by the database, like calendar reminders.',
  },
  {
    event: 'gift_key_expired_officers',
    label: 'Gift Center keys expired — for officers',
    note: 'Every expired key nobody was mentioned for — no site account (an invite-link key), no Discord linked, or the line above switched off — as one list, with the reason beside each name, so an officer can send a new invite link. Waits for 15 quiet minutes after the newest expiry so one code going out makes one message; an expiry an hour old goes out regardless. Only expiries from the last day: switching this on does not post old ones.',
  },
  {
    event: 'new_signup',
    label: 'Someone waiting for access',
    note: 'A Discord sign-in that redeemed no join code, so it can see nothing and no table records it. One message per account, ever — signing in again does not repeat it, and redeeming a code ends it. Carries no name or email: they have not proved they belong here yet.',
  },
  {
    event: 'sync_stalled',
    label: 'Collector stopped checking in',
    note: 'Ten minutes of silence from a collector, and one more message when it comes back. One alarm per outage, not one per check. Only useful if the notifier runs somewhere other than the collector — on the collector’s own machine, whatever kills one kills the other.',
  },
  {
    event: 'disk_high',
    label: 'Database nearly full',
    note: 'The database passed 7.5 GB of its 8 GB disk. Checked once a day, after the retention pass, and repeated each day while it stays over. Deleting rows does not lower the size until the tables are rewritten — see the retention runbook.',
  },
  {
    event: 'data_stalled',
    label: 'Collector seeing no packets',
    note: 'The process is alive and reporting, but two hours have passed without a packet. This is the failure the board cannot show you: the figures simply stop moving while everything on screen still says healthy.',
  },
  {
    event: 'treasure_spots',
    label: 'Large Treasure Spots on the map',
    note: 'Every Large Treasure Spot the sweep can see — the lanterns still hiding one and the spots already open — as a list of the game’s own coordinates (#580[X:456 Y:261]), one message per server whenever the list changes. Tick servers to hear about only those; none ticked means every server the sweep covers. Only while Season 4 is the current season; off-season it sends nothing even when switched on.',
    servers: true,
  },
];

/** What a row's switch and channel add up to, when that is "nothing is sent"
 * for a reason the row does not show at a glance. Null when it posts, or when
 * it is plainly off (no channel, no tick). */
function routeState(route: Route): string | null {
  if (route.enabled && route.channel === '') {
    return 'On, but no channel picked: nothing is sent.';
  }
  if (!route.enabled && route.channel !== '') {
    return `Off: nothing is sent to ${route.channel}.`;
  }
  return null;
}

interface Outbox {
  notification_id: number;
  channel: string;
  event: string;
  title: string;
  created_at: string;
  delivered_at: string | null;
  attempts: number;
  last_error: string | null;
}

async function fetchAll() {
  const [channels, settings, outbox] = await Promise.all([
    supabase
      .from('notification_channels')
      .select('channel, webhook_url, enabled, last_delivered_at, last_error')
      .order('channel'),
    // The alliance being viewed (0199): its own routing, which for any alliance
    // but the primary starts empty rather than inheriting the primary's rooms.
    supabase.rpc('alliance_setting', { p_key: 'discord_notifications' }),
    supabase
      .from('notification_outbox')
      .select(
        'notification_id, channel, event, title, created_at, delivered_at, attempts, last_error',
      )
      .order('created_at', { ascending: false })
      .limit(10),
  ]);
  if (channels.error) {
    throw new Error(`channel query failed: ${channels.error.message}`);
  }
  if (settings.error) {
    throw new Error(`routing query failed: ${settings.error.message}`);
  }
  if (outbox.error) {
    throw new Error(`outbox query failed: ${outbox.error.message}`);
  }
  return {
    channels: (channels.data ?? []) as Channel[],
    routing: ((settings.data ?? {}) as Routing) ?? {},
    outbox: (outbox.data ?? []) as Outbox[],
  };
}

export function NotificationsSetting() {
  const queryClient = useQueryClient();
  const [name, setName] = useState('reports');
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const { data, error, isPending } = useQuery({
    queryKey: ['discord-notifications'],
    queryFn: fetchAll,
  });
  const tracked = useTrackedServers();
  // The alliance's Discord server as the bot read it (0411): channels to pick
  // by name, and which one each webhook posts into.
  const directory = useDiscordDirectory();
  useDirectoryAutoRefresh(directory.data);
  const createWebhook = useCreateDiscordWebhook();
  const refreshDirectory = useRefreshDiscordDirectory();
  const [pick, setPick] = useState('');
  const [pasting, setPasting] = useState(false);
  const [createFailed, setCreateFailed] = useState(false);

  function report(text: string, bad = false): void {
    setFailed(bad);
    setMessage(text);
    void queryClient.invalidateQueries({ queryKey: ['discord-notifications'] });
  }

  // A webhook the bot was asked for lands a moment later: say so once, and
  // reload the channel list it was saved into. Several finished at once (a
  // reopened screen sees the last ten minutes'): the newest one speaks, so a
  // retry that worked is not reported as the failure before it.
  const reported = useRef(new Set<string>());
  const creates = directory.data?.creates;
  useEffect(() => {
    const finished = (creates ?? []).filter(
      (made) => made.done && !reported.current.has(`${made.channel}@${made.sent_at}`),
    );
    const made = newestCreate(finished);
    if (made === null) return;
    for (const each of finished) reported.current.add(`${each.channel}@${each.sent_at}`);
    const where = channelName(directory.data, made.discord_channel);
    setCreateFailed(made.error !== null);
    setFailed(made.error !== null);
    setMessage(
      made.error === null
        ? `Saved ${made.channel}: the bot made its webhook in #${where ?? 'that channel'}. Use Send test to see it post.`
        : `No webhook for ${made.channel}: ${made.error}`,
    );
    void queryClient.invalidateQueries({ queryKey: ['discord-notifications'] });
  }, [creates, directory.data, queryClient]);

  const saveChannel = useMutation({
    mutationFn: async () => {
      const trimmed = url.trim();
      // Checked here as well as by the worker, because the failure otherwise
      // happens five minutes later in a log nobody is reading.
      if (!trimmed.startsWith('https://discord.com/api/webhooks/')) {
        throw new Error(
          'That does not look like a Discord webhook URL. In Discord: channel settings → Integrations → Webhooks → Copy Webhook URL.',
        );
      }
      const { error: saveError } = await supabase
        .from('notification_channels')
        .upsert({ channel: name.trim(), webhook_url: trimmed, enabled: true });
      if (saveError) {
        throw new Error(saveError.message);
      }
    },
    onSuccess: () => {
      setUrl('');
      report(`Saved ${name.trim()}. Nothing has been posted yet — use Send test.`);
      // Which server and channel the new webhook posts into: the first one
      // is what lets the bot list roles and channels at all.
      refreshDirectory.mutate();
    },
    onError: (mutationError: Error) => report(mutationError.message, true),
  });

  const toggleChannel = useMutation({
    mutationFn: async (row: Channel) => {
      const { error: toggleError } = await supabase
        .from('notification_channels')
        .update({ enabled: !row.enabled })
        .eq('channel', row.channel);
      if (toggleError) {
        throw new Error(toggleError.message);
      }
    },
    onSuccess: () => report('Channel updated.'),
    onError: (mutationError: Error) => report(mutationError.message, true),
  });

  const removeChannel = useMutation({
    mutationFn: async (channel: string) => {
      const { error: deleteError } = await supabase
        .from('notification_channels')
        .delete()
        .eq('channel', channel);
      if (deleteError) {
        throw new Error(deleteError.message);
      }
    },
    onSuccess: () =>
      report('Channel removed. The URL is gone — Discord will have to give you a new one.'),
    onError: (mutationError: Error) => report(mutationError.message, true),
  });

  const saveRouting = useMutation({
    mutationFn: async (next: Routing) => {
      // Per alliance since 0199: the primary's lands in app_settings, anybody
      // else's in their own row — the database decides which.
      const { error: routingError } = await supabase.rpc('save_alliance_setting', {
        p_key: 'discord_notifications',
        p_value: next as unknown as never,
      });
      if (routingError) {
        throw new Error(routingError.message);
      }
    },
    onSuccess: () => report('Saved. The collector picks this up on its next pass.'),
    onError: (mutationError: Error) => report(mutationError.message, true),
  });

  // Enqueue, not post. The URL never reaches the browser's outbound requests —
  // `dw-notify` holds it and does the sending.
  const sendTest = useMutation({
    mutationFn: async (channel: string) => {
      const { error: testError } = await supabase.from('notification_outbox').insert({
        channel,
        event: 'test',
        // A ten-minute window: pressing this twice must post once, or somebody
        // unsure whether it worked fills the channel finding out. It used to
        // carry no window at all, which let a channel be tested exactly once,
        // ever — the key outlives delivery, and nobody can delete an outbox row
        // from the site (only insert, 0076), so every later press answered
        // "already queued" for a test long since posted (2026-12-04).
        idempotency_key: `test:${channel}:${Math.floor(Date.now() / 600_000)}`,
        title: 'Dark War dashboard',
        body: `Notifications for **${channel}** are wired up.`,
      });
      if (testError) {
        throw new Error(
          testError.code === '23505'
            ? 'A test for this channel was queued in the last ten minutes. The collector posts it within five minutes; press again after that to send another.'
            : testError.message,
        );
      }
    },
    onSuccess: () => report('Queued. The collector posts it within five minutes.'),
    onError: (mutationError: Error) => report(mutationError.message, true),
  });

  if (isPending) {
    return <p className="empty loading">Loading…</p>;
  }
  if (error) {
    return <p className="error">Could not load the notification settings: {error.message}</p>;
  }

  const channels = data?.channels ?? [];
  const routing = data?.routing ?? {};
  const groups = channelGroups(directory.data);
  const creating = (directory.data?.creates ?? []).some((made) => !made.done);
  const byName = groups.length > 0 && !pasting;

  return (
    <>
      <p className="subtle">
        The collector does the posting, not this page — nothing here sends anything on its own, and
        a queued message goes out within five minutes. The webhook URL is stored where only an admin
        can read it, which is why it is not with the other settings.
      </p>
      <p className="subtle">
        <strong>Per alliance.</strong> The channels and routing below are the ones for the alliance
        you are viewing — switch alliance at the top to set up the other one. Channel names are
        unique across both, so name them apart (for example <code>ace-reports</code>). A newly added
        alliance starts with everything off. Collector alerts (sync or data stalled) follow the
        primary alliance's routing.
      </p>

      {message !== null && <p className={failed ? 'error' : 'empty'}>{message}</p>}

      <h4>Channels</h4>
      {channels.length === 0 ? (
        <p className="empty">
          No channel yet. In Discord: channel settings → Integrations → Webhooks → New Webhook →
          Copy Webhook URL.
        </p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="label" scope="col">
                  Channel
                </th>
                <th className="label" scope="col">
                  Posts into
                </th>
                <th scope="col">On</th>
                <th scope="col">Last delivered</th>
                <th className="label" scope="col">
                  Last error
                </th>
                <th scope="col">&nbsp;</th>
              </tr>
            </thead>
            <tbody>
              {channels.map((row) => (
                <tr key={row.channel}>
                  <td className="label">{row.channel}</td>
                  <td className="label">
                    {(() => {
                      const into = channelName(
                        directory.data,
                        directory.data?.webhooks[row.channel],
                      );
                      return into === null ? <span className="subtle">—</span> : `#${into}`;
                    })()}
                  </td>
                  <td>
                    <input
                      aria-label={`Enable ${row.channel}`}
                      checked={row.enabled}
                      onChange={() => toggleChannel.mutate(row)}
                      type="checkbox"
                    />
                  </td>
                  <td>
                    {/* A dash means never, and never is the state right after
                        pasting a URL — the moment an admin most needs telling. */}
                    {row.last_delivered_at === null ? (
                      <span className="subtle">never</span>
                    ) : (
                      <FreshnessBadge capturedAt={row.last_delivered_at} />
                    )}
                  </td>
                  <td className="label">
                    {row.last_error === null ? <span className="subtle">—</span> : row.last_error}
                  </td>
                  <td>
                    <div className="row">
                      <button onClick={() => sendTest.mutate(row.channel)} type="button">
                        Send test
                      </button>
                      <button onClick={() => removeChannel.mutate(row.channel)} type="button">
                        Remove
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h4>Add or replace a channel</h4>
      {byName ? (
        <>
          <div className="row">
            <div className="field">
              <label htmlFor="discord-channel-pick">Discord channel</label>
              <Select
                id="discord-channel-pick"
                onChange={(id) => {
                  setPick(id);
                  const picked = channelName(directory.data, id);
                  if (picked !== null) setName(suggestedName(picked));
                }}
                value={pick}
              >
                <option value="">Pick a channel…</option>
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
              <label htmlFor="discord-channel-name">Name</label>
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
                        report(
                          `Asking Discord for a webhook in #${channelName(directory.data, pick) ?? 'that channel'}…`,
                        );
                      } else if (result === 'wait') {
                        report('A webhook for this name is already on its way.');
                      } else {
                        report('No Discord bot is set up (runbook: gift-codes).', true);
                      }
                    },
                    onError: (mutationError: Error) => report(mutationError.message, true),
                  },
                )
              }
              type="button"
            >
              {creating ? 'Making…' : 'Make the webhook'}
            </button>
          </div>
          <p className="subtle">
            The bot makes a webhook in that channel and saves it under the name. A name already in
            the list gets the new webhook in place of its old one.
          </p>
          {createFailed && directory.data?.invite_url && (
            <p>
              <a href={directory.data.invite_url} rel="noreferrer" target="_blank">
                Give the bot Manage Webhooks
              </a>{' '}
              <span className="subtle">
                — opens Discord to update the bot's permissions on this server.
              </span>
            </p>
          )}
          <button
            className="link-button switch-link"
            onClick={() => setPasting(true)}
            type="button"
          >
            Paste a webhook URL instead
          </button>
        </>
      ) : (
        <>
          <div className="row">
            <label>
              Name
              <input onChange={(event) => setName(event.target.value)} value={name} />
            </label>
            <label>
              Webhook URL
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
              disabled={saveChannel.isPending || url.trim() === '' || name.trim() === ''}
              onClick={() => saveChannel.mutate()}
              type="button"
            >
              Save
            </button>
          </div>
        </>
      )}
      {directory.data !== undefined && <DiscordDirectoryNotice directory={directory.data} />}

      <h4>What gets announced</h4>
      {/* A list, not a table. As a table the event column was a pinned,
          unwrapped name column (`td.label`) holding a paragraph of notes: it
          grew wider than the screen and the pinned cell covered the On column,
          so an admin could pick a channel but never switch the event on — and
          picking a channel alone saved it switched off (2026-12-04). */}
      <p className="subtle">
        Picking a channel switches the event on. Untick it to keep the channel and stop posting.
      </p>
      <ul className="announce-list">
        {EVENTS.map((entry) => {
          const current = routing[entry.event] ?? { channel: '', enabled: false };
          const state = routeState(current);
          return (
            <li key={entry.event}>
              <div className="announce-list__head">
                <label className="check">
                  <input
                    aria-label={`Announce ${entry.label}`}
                    checked={current.enabled}
                    disabled={saveRouting.isPending}
                    onChange={() =>
                      saveRouting.mutate({
                        ...routing,
                        [entry.event]: { ...current, enabled: !current.enabled },
                      })
                    }
                    type="checkbox"
                  />{' '}
                  <strong>{entry.label}</strong>
                </label>
                <Select
                  aria-label={`Channel for ${entry.label}`}
                  disabled={saveRouting.isPending}
                  onChange={(chosen) =>
                    saveRouting.mutate({
                      ...routing,
                      // Choosing where an event goes is asking for it to go
                      // there; clearing the channel leaves the switch alone.
                      // Spread first so a server pick survives a new channel.
                      [entry.event]: {
                        ...current,
                        channel: chosen,
                        enabled: chosen === '' ? current.enabled : true,
                      },
                    })
                  }
                  value={current.channel}
                >
                  <option value="">— pick a channel —</option>
                  {channels.map((row) => (
                    <option key={row.channel} value={row.channel}>
                      {row.channel}
                    </option>
                  ))}
                </Select>
              </div>
              {state && <p className="announce-list__state">{state}</p>}
              {entry.servers && (
                <fieldset className="announce-list__servers" disabled={saveRouting.isPending}>
                  <legend>
                    Servers{' '}
                    <span className="subtle">
                      {(current.servers ?? []).length === 0
                        ? '— none ticked: every server'
                        : `— only ${(current.servers ?? []).map((s) => `#${s}`).join(', ')}`}
                    </span>
                  </legend>
                  {/* The tracked group, plus anything picked that has since left
                      it, so a pick can always be unticked. */}
                  {[...new Set([...tracked, ...(current.servers ?? [])])]
                    .sort((a, b) => a - b)
                    .map((id) => (
                      <label className="check" key={id}>
                        <input
                          aria-label={`${entry.label} on server ${id}`}
                          checked={(current.servers ?? []).includes(id)}
                          onChange={() =>
                            saveRouting.mutate({
                              ...routing,
                              [entry.event]: {
                                ...current,
                                servers: toggleServer(current.servers, id),
                              },
                            })
                          }
                          type="checkbox"
                        />{' '}
                        #{id}
                      </label>
                    ))}
                </fieldset>
              )}
              <p className="stat-note">{entry.note}</p>
            </li>
          );
        })}
      </ul>

      {/* Why there is no "collector offline" event here: the process that would
          report a dead collector runs on the same machine, so it is dead too. An
          alert that cannot fire in the one case it exists for is worse than none,
          because silence then reads as healthy. */}
      <p className="subtle">
        There is no alert for the collector going quiet. Whatever would send it runs on the same PC,
        so it would be down as well — and an alert that cannot fire when it matters makes silence
        look like health. That one needs something outside this machine.
      </p>

      <h4>Recently queued</h4>
      {(data?.outbox ?? []).length === 0 ? (
        <p className="empty">Nothing queued yet.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th className="label" scope="col">
                  Message
                </th>
                <th scope="col">Queued</th>
                <th scope="col">Sent</th>
                <th className="num" scope="col">
                  Tries
                </th>
                <th className="label" scope="col">
                  Error
                </th>
              </tr>
            </thead>
            <tbody>
              {(data?.outbox ?? []).map((row) => (
                <tr key={row.notification_id}>
                  <td className="label">
                    {row.title}
                    <div className="stat-note">
                      {row.event} → {row.channel}
                    </div>
                  </td>
                  <td>
                    <FreshnessBadge capturedAt={row.created_at} />
                  </td>
                  <td>
                    {row.delivered_at === null ? (
                      <span className="badge badge-missing">queued</span>
                    ) : (
                      <FreshnessBadge capturedAt={row.delivered_at} />
                    )}
                  </td>
                  <td className="num">{row.attempts}</td>
                  <td className="label">
                    {row.last_error === null ? <span className="subtle">—</span> : row.last_error}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
